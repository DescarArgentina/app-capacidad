/**
 * Capacidad efectiva por colaborador y por semana.
 *
 * Implementa la formula acordada en D7:
 *
 *   capacidad_efectiva = ( horas_base
 *                          - horas_ausencia
 *                          - horas_feriado
 *                          + horas_extra )
 *                        x eficiencia_base
 *                        x factor_estacional      <- solo semanas futuras sin ausencia cargada
 *
 * y ademas:
 *  - D6: dias habiles lunes a viernes; los sabados trabajados entran como horas extra.
 *  - D14: las horas de un feriado se escalan segun la jornada semanal de cada persona
 *         respecto de la jornada estandar (un part-time no pierde 9 h por un feriado de 9 h).
 *  - D15 (revisado a pedido del usuario): el factor estacional se aplica solo a semanas
 *         futuras que todavia NO tienen una AUSENCIA cargada, para no descontar dos veces
 *         lo mismo. Un feriado cargado ya no alcanza para suprimirlo: es un dato distinto,
 *         fijo y conocido de antemano (se descuenta exacto en su semana, ver D14), que no
 *         dice nada sobre si ademas hay una ausencia real esa semana.
 *  - Los descuentos se aplican siempre sobre horas, nunca sobre porcentajes.
 */

import {
  diasHabilesDeSemanaEn,
  DIAS_HABILES_POR_SEMANA,
  diferenciaEnDias,
  fraccionHabilDeSemana,
  lunesDe,
} from './calendario';
import type {
  Ausencia,
  Colaborador,
  ExcepcionSemanal,
  ISODate,
  Parametros,
  SemanaISO,
} from './tipos';

// ---------------------------------------------------------------------------
// Indices de busqueda
// ---------------------------------------------------------------------------

export interface AusenciaSemanal {
  horasAusencia: number;
  horasExtra: number;
}

export type IndiceAusencias = ReadonlyMap<string, AusenciaSemanal>;
export type IndiceExcepciones = ReadonlyMap<SemanaISO, number>;

export function claveAusencia(colaboradorId: string, semana: SemanaISO): string {
  return `${colaboradorId}|${semana}`;
}

/**
 * Agrupa las ausencias por colaborador y semana, sumando todos los tipos de ausencia.
 * Varias filas para el mismo colaborador y semana se acumulan (no se pisan).
 */
export function indexarAusencias(ausencias: readonly Ausencia[]): IndiceAusencias {
  const indice = new Map<string, AusenciaSemanal>();
  for (const a of ausencias) {
    const clave = claveAusencia(a.colaboradorId, lunesDe(a.semana));
    const horasAusencia = Object.values(a.horasPorTipo).reduce(
      (total, h) => total + (Number.isFinite(h) ? h : 0),
      0,
    );
    const previo = indice.get(clave);
    indice.set(clave, {
      horasAusencia: (previo?.horasAusencia ?? 0) + horasAusencia,
      horasExtra: (previo?.horasExtra ?? 0) + (Number.isFinite(a.horasExtra) ? a.horasExtra : 0),
    });
  }
  return indice;
}

/** Suma las horas a descontar de todas las excepciones que caen en la misma semana. */
export function indexarExcepciones(excepciones: readonly ExcepcionSemanal[]): IndiceExcepciones {
  const indice = new Map<SemanaISO, number>();
  for (const e of excepciones) {
    const semana = lunesDe(e.semana);
    indice.set(semana, (indice.get(semana) ?? 0) + (Number.isFinite(e.horasADescontar) ? e.horasADescontar : 0));
  }
  return indice;
}

// ---------------------------------------------------------------------------
// Vigencia del colaborador
// ---------------------------------------------------------------------------

/**
 * Dias habiles de la semana en los que el colaborador esta vigente, segun su
 * fecha de alta y su fecha de baja logica. Se usa para prorratear la semana de
 * ingreso y la semana de egreso (D5).
 */
export function diasActivosEnSemana(colaborador: Colaborador, semana: SemanaISO): ISODate[] {
  return diasHabilesDeSemanaEn(semana, {
    desde: colaborador.fechaAlta,
    hasta: colaborador.fechaBaja,
  });
}

export function estaActivoEnSemana(colaborador: Colaborador, semana: SemanaISO): boolean {
  return diasActivosEnSemana(colaborador, semana).length > 0;
}

/** Fraccion de la semana en la que el colaborador esta vigente (0 .. 1). */
export function fraccionActivaEnSemana(colaborador: Colaborador, semana: SemanaISO): number {
  return fraccionHabilDeSemana(semana, {
    desde: colaborador.fechaAlta,
    hasta: colaborador.fechaBaja,
  });
}

// ---------------------------------------------------------------------------
// Horas base y horas netas (sin eficiencia ni factor estacional)
// ---------------------------------------------------------------------------

/** Horas teoricas de la persona en la semana, sin ningun descuento, ya prorrateadas por vigencia. */
export function horasBaseSemana(colaborador: Colaborador, semana: SemanaISO): number {
  return colaborador.horasPorSemana * fraccionActivaEnSemana(colaborador, semana);
}

/**
 * Horas de feriado que le corresponden a esta persona en esta semana.
 * Se escalan por su jornada semanal respecto de la estandar (D14) y por su fraccion
 * de vigencia en la semana.
 */
export function horasFeriadoSemana(
  colaborador: Colaborador,
  semana: SemanaISO,
  horasExcepcion: number,
  parametros: Parametros,
): number {
  if (horasExcepcion <= 0) return 0;
  const jornadaEstandar = parametros.jornadaEstandarSemanal;
  const escala = jornadaEstandar > 0 ? colaborador.horasPorSemana / jornadaEstandar : 1;
  return horasExcepcion * escala * fraccionActivaEnSemana(colaborador, semana);
}

/**
 * Horas realmente disponibles antes de eficiencia y factor estacional.
 * Nunca negativas: si los descuentos exceden la base, la capacidad es 0, no un numero negativo.
 */
export function horasNetasSemana(
  colaborador: Colaborador,
  semana: SemanaISO,
  ausencia: AusenciaSemanal | undefined,
  horasExcepcion: number,
  parametros: Parametros,
): number {
  const base = horasBaseSemana(colaborador, semana);
  const feriado = horasFeriadoSemana(colaborador, semana, horasExcepcion, parametros);
  const netas = base - (ausencia?.horasAusencia ?? 0) - feriado + (ausencia?.horasExtra ?? 0);
  return Math.max(0, netas);
}

// ---------------------------------------------------------------------------
// Capacidad efectiva
// ---------------------------------------------------------------------------

export interface DetalleCapacidadSemanal {
  colaboradorId: string;
  semana: SemanaISO;
  /** Horas por semana cargadas en el maestro de colaboradores. */
  horasNominales: number;
  /** Fraccion de la semana en la que la persona esta vigente (alta / baja). */
  fraccionActiva: number;
  /** `horasNominales x fraccionActiva`. Es la base teorica, sin descuentos. */
  horasBase: number;
  horasAusencia: number;
  horasFeriado: number;
  horasExtra: number;
  /** Horas disponibles reales antes de eficiencia y factor estacional. */
  horasNetas: number;
  eficienciaBase: number;
  factorEstacional: number;
  factorEstacionalAplicado: boolean;
  /**
   * `true` si la semana ya tiene una ausencia real cargada para esta persona. Un feriado
   * cargado NO cuenta (revision de D15, ver mas abajo): es un dato distinto, conocido de
   * antemano, y no dice nada sobre si ademas hay una ausencia esa semana.
   */
  tieneDatosCargados: boolean;
  /** `true` si la semana es posterior a la semana en curso. */
  esFutura: boolean;
  /** Resultado final de la formula de D7. */
  horasEfectivas: number;
  /** Dias habiles de la semana en los que la persona esta vigente. */
  diasActivos: readonly ISODate[];
}

export interface ArgsCapacidadSemanal {
  colaborador: Colaborador;
  semana: SemanaISO;
  ausencia: AusenciaSemanal | undefined;
  horasExcepcion: number;
  parametros: Parametros;
  /** Lunes de la semana en curso. Las semanas anteriores y la actual usan datos reales. */
  semanaActual: SemanaISO;
  /** Factor calculado para el area/subarea y trimestre de la semana. 1 = neutro. */
  factorEstacional: number;
}

export function calcularCapacidadSemanal(args: ArgsCapacidadSemanal): DetalleCapacidadSemanal {
  const { colaborador, parametros, horasExcepcion, ausencia } = args;
  const semana = lunesDe(args.semana);
  const semanaActual = lunesDe(args.semanaActual);

  const diasActivos = diasActivosEnSemana(colaborador, semana);
  const fraccionActiva = diasActivos.length / DIAS_HABILES_POR_SEMANA;
  const horasBase = colaborador.horasPorSemana * fraccionActiva;
  const horasFeriado = horasFeriadoSemana(colaborador, semana, horasExcepcion, parametros);
  const horasAusencia = ausencia?.horasAusencia ?? 0;
  const horasExtra = ausencia?.horasExtra ?? 0;
  const horasNetas = Math.max(0, horasBase - horasAusencia - horasFeriado + horasExtra);

  // La semana en curso cuenta como transcurrida: usa sus datos reales, sin factor estacional
  // (seccion 9: "los periodos ya transcurridos se calculan siempre con sus datos reales").
  const esFutura = diferenciaEnDias(semanaActual, semana) > 0;
  // Revision de D15 (a pedido del usuario): un feriado cargado NO alcanza para suprimir el
  // factor estacional. El feriado es un dato fijo y conocido de antemano (ya se descuenta
  // exacto arriba, en `horasFeriado`); no dice nada sobre si ademas hay una ausencia real
  // esa semana, que es justamente lo que el factor estacional proyecta. Solo una ausencia
  // real cargada evita "descontar dos veces lo mismo".
  const tieneDatosCargados = ausencia !== undefined;
  const factorEstacionalAplicado = esFutura && !tieneDatosCargados;
  const factorEstacional = args.factorEstacional;

  const horasEfectivas =
    horasNetas * parametros.eficienciaBase * (factorEstacionalAplicado ? factorEstacional : 1);

  return {
    colaboradorId: colaborador.id,
    semana,
    horasNominales: colaborador.horasPorSemana,
    fraccionActiva,
    horasBase,
    horasAusencia,
    horasFeriado,
    horasExtra,
    horasNetas,
    eficienciaBase: parametros.eficienciaBase,
    factorEstacional,
    factorEstacionalAplicado,
    tieneDatosCargados,
    esFutura,
    horasEfectivas,
    diasActivos,
  };
}
