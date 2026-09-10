/**
 * Factor estacional (seccion 9). Lo calcula el sistema; NUNCA se carga a mano.
 *
 * Implementa D8:
 *  - Agregacion por Area / Subarea y numero de trimestre (1..4), para poder proyectar
 *    "los terceros trimestres suelen tener mas licencias" sobre un tercer trimestre futuro.
 *  - Se compara, en las semanas ya transcurridas, las horas efectivamente disponibles
 *    (netas de licencias, ausencias, feriados y horas extra) contra las horas base teoricas.
 *  - El resultado se pondera contra el neutro 1.00 segun cuanta historia haya:
 *
 *        factor = (n x factor_historico + k x 1.00) / (n + k)
 *
 *    con `n` = semanas de historia de ese Area/Subarea y trimestre, y `k` configurable
 *    en Parametros (valor inicial 8 semanas).
 *  - Todo queda auditable: se expone el factor crudo, el `n`, el `k` y las semanas usadas
 *    (seccion 9, ultimo punto).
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
  type IndiceExcepciones,
} from './capacidad';
import type { Colaborador, DatosModelo, SemanaISO } from './tipos';

export const FACTOR_NEUTRO = 1;

export interface FactorEstacional {
  area: string;
  /** `null` = el factor agregado de toda el area, usado como respaldo. */
  subarea: string | null;
  /** 1 a 4. */
  numeroTrimestre: number;
  /** Cociente crudo `horas netas / horas base` del historial. */
  factorHistorico: number;
  /** Semanas de historia que respaldan el factor. */
  n: number;
  /** Ponderacion usada (parametro `kEstacional`). */
  k: number;
  /** Factor finalmente aplicable, ya ponderado contra el neutro. */
  factor: number;
  horasBaseHistoricas: number;
  horasNetasHistoricas: number;
  semanasUsadas: SemanaISO[];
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
 */
export function calcularFactoresEstacionales(
  datos: DatosModelo,
  semanaActual: SemanaISO,
  indices: { ausencias: IndiceAusencias; excepciones: IndiceExcepciones },
): TablaFactoresEstacionales {
  const acumuladores = new Map<string, Acumulador>();
  const k = Math.max(0, datos.parametros.kEstacional);
  const semanaTope = lunesDe(semanaActual);

  const inicioHistoria = primeraSemanaConHistoria(datos);
  if (inicioHistoria === null) return new Map();

  const semanas = semanasEntre(inicioHistoria, semanaTope).filter(
    (s) => diferenciaEnDias(s, semanaTope) > 0,
  );

  for (const semana of semanas) {
    const numeroTrimestre = numeroTrimestreDe(semana);
    const horasExcepcion = indices.excepciones.get(semana) ?? 0;

    for (const colaborador of datos.colaboradores) {
      if (!estaActivoEnSemana(colaborador, semana)) continue;

      const horasBase = horasBaseSemana(colaborador, semana);
      if (horasBase <= 0) continue;

      const ausencia = indices.ausencias.get(claveAusencia(colaborador.id, semana));
      const horasNetas = horasNetasSemana(
        colaborador,
        semana,
        ausencia,
        horasExcepcion,
        datos.parametros,
      );

      // Se acumula en la clave especifica (area + subarea) y tambien a nivel area,
      // para tener un factor de respaldo cuando una subarea todavia no tiene historia propia.
      acumular(acumuladores, colaborador.area, colaborador.subarea, numeroTrimestre, semana, horasBase, horasNetas);
      if (colaborador.subarea !== null) {
        acumular(acumuladores, colaborador.area, null, numeroTrimestre, semana, horasBase, horasNetas);
      }
    }
  }

  const tabla = new Map<string, FactorEstacional>();
  for (const [clave, acc] of acumuladores) {
    const n = acc.semanas.size;
    const factorHistorico = acc.horasBase > 0 ? acc.horasNetas / acc.horasBase : FACTOR_NEUTRO;
    const factor = n + k > 0 ? (n * factorHistorico + k * FACTOR_NEUTRO) / (n + k) : FACTOR_NEUTRO;
    tabla.set(clave, {
      area: acc.area,
      subarea: acc.subarea,
      numeroTrimestre: acc.numeroTrimestre,
      factorHistorico,
      n,
      k,
      factor,
      horasBaseHistoricas: acc.horasBase,
      horasNetasHistoricas: acc.horasNetas,
      semanasUsadas: [...acc.semanas].sort(),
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
