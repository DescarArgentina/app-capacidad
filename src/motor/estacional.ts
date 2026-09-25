/**
 * Factor estacional (seccion 9). Lo calcula el sistema; NUNCA se carga a mano.
 *
 * Implementa D8 (revisado a pedido del usuario, sin ponderacion, y revisado de nuevo para
 * excluir los feriados del historico — ver mas abajo):
 *  - Agregacion por Area / Subarea y numero de trimestre (1..4), para poder proyectar
 *    "los terceros trimestres suelen tener mas licencias" sobre un tercer trimestre futuro.
 *  - Se compara, en las semanas ya transcurridas, las horas efectivamente disponibles
 *    (netas de licencias, ausencias y horas extra — los feriados NO participan, ver abajo)
 *    contra las horas base teoricas.
 *  - El factor aplicable es directamente ese cociente historico, sin importar cuantas
 *    semanas de historia (`n`) lo respalden. Si todavia no hay ninguna semana de
 *    historia, el factor es el neutro 1.00 (no hay dato con el que calcular otra cosa).
 *  - Todo queda auditable: se expone el `n` y las semanas usadas (seccion 9, ultimo punto).
 *
 * La eficiencia base no participa del calculo porque se cancela al ser un cociente
 * (aparece igual en el numerador y en el denominador).
 */

import { diferenciaEnDias, lunesDe, numeroTrimestreDe, semanasEntre } from './calendario';
import {
  claveAusencia,
  estaActivoEnSemana,
  horasBaseSemana,
  horasNetasSemana,
  type IndiceAusencias,
} from './capacidad';
import type { Colaborador, DatosModelo, SemanaISO } from './tipos';

export const FACTOR_NEUTRO = 1;

/**
 * Etiqueta de la fila agregada de toda la empresa (todas las áreas juntas), para el
 * resumen trimestral (sección 20.5). No es un Área real: nunca aparece en los
 * desplegables de filtro por Área (`opcionesDeFiltro` la excluye explícitamente).
 */
export const AREA_TOTAL_EMPRESA = 'Total empresa';

export interface FactorEstacional {
  area: string;
  /** `null` = el factor agregado de toda el area, usado como respaldo. */
  subarea: string | null;
  /** 1 a 4. */
  numeroTrimestre: number;
  /** Cociente crudo `horas netas / horas base` del historial. Es el factor aplicable. */
  factorHistorico: number;
  /** Semanas de historia que respaldan el factor. */
  n: number;
  /** Factor finalmente aplicable: igual a `factorHistorico`, o el neutro 1.00 sin historia. */
  factor: number;
  horasBaseHistoricas: number;
  horasNetasHistoricas: number;
  semanasUsadas: SemanaISO[];
  /** `true` únicamente en la fila agregada de toda la empresa (ver `AREA_TOTAL_EMPRESA`). */
  esTotalEmpresa: boolean;
}

export type TablaFactoresEstacionales = ReadonlyMap<string, FactorEstacional>;

export function claveFactor(area: string, subarea: string | null, numeroTrimestre: number): string {
  return `${area}|${subarea ?? ''}|T${numeroTrimestre}`;
}

interface Acumulador {
  area: string;
  subarea: string | null;
  numeroTrimestre: number;
  horasBase: number;
  horasNetas: number;
  semanas: Set<SemanaISO>;
}

/**
 * Calcula la tabla de factores estacionales a partir de todo el historial disponible.
 *
 * Solo mira semanas **anteriores** a la semana en curso: las semanas transcurridas son las
 * unicas que tienen datos reales con los que medir el patron.
 *
 * No recibe las excepciones (feriados): son un dato fijo y conocido de antemano, que ya se
 * descuenta exacto en su semana especifica en otra parte del motor, y no deben deformar el
 * patron de ausencias reales que este factor intenta proyectar (revision de D8/D15).
 */
export function calcularFactoresEstacionales(
  datos: DatosModelo,
  semanaActual: SemanaISO,
  indices: { ausencias: IndiceAusencias },
): TablaFactoresEstacionales {
  const acumuladores = new Map<string, Acumulador>();
  const semanaTope = lunesDe(semanaActual);

  const inicioHistoria = primeraSemanaConHistoria(datos);
  if (inicioHistoria === null) return new Map();

  const semanas = semanasEntre(inicioHistoria, semanaTope).filter(
    (s) => diferenciaEnDias(s, semanaTope) > 0,
  );

  for (const semana of semanas) {
    const numeroTrimestre = numeroTrimestreDe(semana);

    for (const colaborador of datos.colaboradores) {
      if (!estaActivoEnSemana(colaborador, semana)) continue;

      const horasBase = horasBaseSemana(colaborador, semana);
      if (horasBase <= 0) continue;

      const ausencia = indices.ausencias.get(claveAusencia(colaborador.id, semana));
      // Los feriados quedan afuera del cociente historico (a pedido del usuario, revision
      // de D8/D15): son un dato fijo y conocido de antemano, que ya se descuenta exacto en
      // su semana especifica (`horasFeriadoSemana`, mas abajo en el motor). Si entraran aca
      // tambien, su efecto puntual de una semana se untaria sobre todas las semanas del
      // trimestre, deformando el patron que el factor intenta capturar (el de ausencias
      // reales, que si es incierto y vale la pena proyectar).
      const horasNetas = horasNetasSemana(colaborador, semana, ausencia, 0, datos.parametros);

      // Se acumula en la clave especifica (area + subarea) y tambien a nivel area,
      // para tener un factor de respaldo cuando una subarea todavia no tiene historia propia.
      acumular(acumuladores, colaborador.area, colaborador.subarea, numeroTrimestre, semana, horasBase, horasNetas);
      if (colaborador.subarea !== null) {
        acumular(acumuladores, colaborador.area, null, numeroTrimestre, semana, horasBase, horasNetas);
      }
      // Y tambien al agregado de toda la empresa (seccion 20.5).
      acumular(acumuladores, AREA_TOTAL_EMPRESA, null, numeroTrimestre, semana, horasBase, horasNetas);
    }
  }

  const tabla = new Map<string, FactorEstacional>();
  for (const [clave, acc] of acumuladores) {
    const n = acc.semanas.size;
    // Sin ponderacion (a pedido del usuario): el factor aplicable es el cociente
    // historico tal cual, sin importar cuantas semanas de historia lo respalden. Sin
    // ninguna semana de historia (n = 0) no hay cociente que calcular: neutro 1.00.
    const factorHistorico = n > 0 && acc.horasBase > 0 ? acc.horasNetas / acc.horasBase : FACTOR_NEUTRO;
    tabla.set(clave, {
      area: acc.area,
      subarea: acc.subarea,
      numeroTrimestre: acc.numeroTrimestre,
      factorHistorico,
      n,
      factor: factorHistorico,
      horasBaseHistoricas: acc.horasBase,
      horasNetasHistoricas: acc.horasNetas,
      semanasUsadas: [...acc.semanas].sort(),
      esTotalEmpresa: acc.area === AREA_TOTAL_EMPRESA,
    });
  }
  return tabla;
}

function acumular(
  acumuladores: Map<string, Acumulador>,
  area: string,
  subarea: string | null,
  numeroTrimestre: number,
  semana: SemanaISO,
  horasBase: number,
  horasNetas: number,
): void {
  const clave = claveFactor(area, subarea, numeroTrimestre);
  let acc = acumuladores.get(clave);
  if (acc === undefined) {
    acc = { area, subarea, numeroTrimestre, horasBase: 0, horasNetas: 0, semanas: new Set() };
    acumuladores.set(clave, acc);
  }
  acc.horasBase += horasBase;
  acc.horasNetas += horasNetas;
  acc.semanas.add(semana);
}

/** Semana mas antigua con datos: la primera alta de un colaborador o la ausencia mas vieja. */
function primeraSemanaConHistoria(datos: DatosModelo): SemanaISO | null {
  const candidatas: SemanaISO[] = [];
  for (const c of datos.colaboradores) candidatas.push(lunesDe(c.fechaAlta));
  for (const a of datos.ausencias) candidatas.push(lunesDe(a.semana));
  for (const e of datos.excepciones) candidatas.push(lunesDe(e.semana));
  if (candidatas.length === 0) return null;
  return candidatas.reduce((min, s) => (diferenciaEnDias(s, min) > 0 ? s : min));
}

/**
 * Busca el factor aplicable a un colaborador en una semana.
 *
 * Cadena de respaldo: area + subarea -> area -> neutro 1.00. Asi una subarea nueva sin
 * historia propia hereda el patron de su area antes de caer al neutro.
 */
export function buscarFactorEstacional(
  tabla: TablaFactoresEstacionales,
  colaborador: Pick<Colaborador, 'area' | 'subarea'>,
  semana: SemanaISO,
): FactorEstacional | null {
  const numeroTrimestre = numeroTrimestreDe(semana);
  if (colaborador.subarea !== null) {
    const especifico = tabla.get(claveFactor(colaborador.area, colaborador.subarea, numeroTrimestre));
    if (especifico !== undefined && especifico.n > 0) return especifico;
  }
  return tabla.get(claveFactor(colaborador.area, null, numeroTrimestre)) ?? null;
}

/** Igual que `buscarFactorEstacional`, pero devuelve directamente el numero a aplicar. */
export function factorEstacionalAplicable(
  tabla: TablaFactoresEstacionales,
  colaborador: Pick<Colaborador, 'area' | 'subarea'>,
  semana: SemanaISO,
): number {
  return buscarFactorEstacional(tabla, colaborador, semana)?.factor ?? FACTOR_NEUTRO;
}
