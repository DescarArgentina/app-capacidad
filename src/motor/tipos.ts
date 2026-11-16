/**
 * Tipos del dominio para el motor unico de calculo (seccion 4 del documento).
 *
 * Terminologia: prohibido usar "simular" / "simulacion" (secciones 3 y 24.2).
 * Se usa "escenario con cotizacion" / "proyeccion con cotizacion incorporada".
 */

/** Fecha en formato `YYYY-MM-DD`. Siempre se interpreta en UTC (ver calendario.ts). */
export type ISODate = string;

/** Lunes de una semana, en formato `YYYY-MM-DD`. Es la clave de todo periodo semanal. */
export type SemanaISO = ISODate;

// ---------------------------------------------------------------------------
// Maestros
// ---------------------------------------------------------------------------

export interface Colaborador {
  id: string;
  nombre: string;
  /** Area y subarea son campos separados y estructurados (seccion 5). */
  area: string;
  /** Opcional: un colaborador puede tener Area sin Subarea (seccion 5). */
  subarea: string | null;
  horasPorSemana: number;
  fechaAlta: ISODate;
  /** Baja logica: se completa la fecha, nunca se borra el registro (seccion 21). */
  fechaBaja: ISODate | null;
}

/**
 * Ausencia de un colaborador en una semana. La cantidad de tipos de ausencia puede
 * variar (seccion 22), por eso se guarda como mapa tipo -> horas en lugar de columnas fijas.
 */
export interface Ausencia {
  colaboradorId: string;
  semana: SemanaISO;
  /** Ej.: `{ vacaciones: 18, enfermedad: 9 }`. */
  horasPorTipo: Record<string, number>;
  /** Horas extra de la semana. Suman capacidad (ej.: un sabado trabajado, ver D6). */
  horasExtra: number;
}

/** Feriado o excepcion que aplica a todos los colaboradores activos (seccion 21). */
export interface ExcepcionSemanal {
  semana: SemanaISO;
  motivo: string;
  /** Horas a descontar, expresadas en la jornada estandar. Se escalan por jornada (D14). */
  horasADescontar: number;
}

// ---------------------------------------------------------------------------
// Proyectos confirmados y cotizaciones
// ---------------------------------------------------------------------------

/**
 * Pausa de un proyecto (D32): mientras esta pausado, el proyecto no consume capacidad
 * ni cuenta atraso de deadline (es "como si estuviera terminado"), y al reanudarse
 * retoma exactamente con las horas que le quedaban pendientes, sin perder nada. Un
 * proyecto puede pausarse y reanudarse varias veces: `hasta` es `null` mientras la
 * pausa sigue activa (todavia no se reanudo).
 */
export interface Pausa {
  id: string;
  desde: ISODate;
  hasta: ISODate | null;
}

/**
 * Una de las areas de un proyecto con varias areas. Cada area reparte la capacidad libre
 * de SU area/subarea (pool) contra SUS horas, igual que si fuera un proyecto chico propio;
 * todas comparten fechas, prioridad y pausas del proyecto. Las horas presupuestadas de
 * todas las areas suman siempre el presupuesto total del proyecto.
 */
export interface TramoArea {
  id: string;
  area: string;
  subarea: string | null;
  horasPresupuestadas: number;
  /** Seguimiento manual de ESTA area (escala 0 a 100). Ver `Proyecto.porcentajeAvance`. */
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
}

/** Area de una cotizacion con varias areas (el equivalente de `TramoArea`, sin seguimiento). */
export interface TramoCotizacion {
  id: string;
  area: string;
  subarea: string | null;
  horasTotales: number;
}

export interface Proyecto {
  id: string;
  nombre: string;
  /** Numero de presupuesto interno. Opcional: puede cargarse mas adelante sin que deje de ser el mismo proyecto. */
  numeroPresupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  /**
   * Presupuesto inicial en horas, tipeado al crear el proyecto (antes se llamaba
   * "horas totales"). Es fijo: no cambia con el avance ni las horas consumidas — se
   * usa tal cual para calcular la Eficiencia, y como presupuesto de trabajo del motor
   * mientras no haya seguimiento de avance cargado (ver `itemDeProyecto` en escenario.ts).
   */
  horasPresupuestadas: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  /** Si esta cargada, el proyecto esta cerrado y no consume capacidad despues de esa fecha. */
  fechaFinReal: ISODate | null;
  /** Vacio o cero se trata como 1 (peso neutro), ver D11. */
  pesoPrioridad: number | null;
  /**
   * Seguimiento manual de avance (independiente del reparto de capacidad por
   * asignaciones, D18). Ninguno de los dos participa del calculo del motor
   * directamente: alimentan "Hs Finales Estimadas" (horasConsumidas x100/porcentajeAvance),
   * que SI reemplaza el presupuesto como base de calculo una vez que ambos estan
   * cargados (ver `itemDeProyecto`). Opcionales: mientras falte alguno, se sigue
   * usando `horasPresupuestadas`.
   */
  porcentajeAvance: number | null; // escala 0 a 100, no 0 a 1
  horasConsumidas: number | null;
  /**
   * Hs a facturar solicitadas por areas de servicio, en % (0 a 100). Al igual que
   * porcentajeAvance/horasConsumidas, no participa de ningun calculo del motor: es
   * puramente informativo (Detalle por proyecto, columna "Facturacion").
   */
  porcentajeFacturacion: number | null;
  /** Cuando cambio por ultima vez `porcentajeFacturacion` (no cuando se guardo el
   *  formulario de seguimiento en general). `null` si nunca se cargo. */
  facturacionModificadoEn: string | null;
  /** Historial de pausas (D32). Vacio si nunca se pauso. Ver `Pausa`. */
  pausas: readonly Pausa[];
  /**
   * Solo si el proyecto tiene 2 o mas areas. Con una sola area (todos los proyectos de
   * siempre) queda vacio o ausente y valen `area`/`subarea` y el seguimiento de arriba.
   * Con varias, `area`/`subarea` son las de la primera y el seguimiento vive en cada tramo.
   */
  tramos?: readonly TramoArea[];
}

export const ESTADO_COTIZACION_ACTIVO = 'Activo';
export const ESTADO_COTIZACION_INACTIVO = 'Inactivo';
export const ESTADO_COTIZACION_PROYECTO_EN_CURSO = 'Proyecto en curso';

export type EstadoCotizacion =
  | typeof ESTADO_COTIZACION_ACTIVO
  | typeof ESTADO_COTIZACION_INACTIVO
  | typeof ESTADO_COTIZACION_PROYECTO_EN_CURSO
  | (string & {});

/** Proyecto potencial todavia no confirmado (seccion 1). */
export interface Cotizacion {
  id: string;
  nombre: string;
  /** Numero de presupuesto interno. Opcional: puede cargarse mas adelante sin que deje de ser la misma cotizacion. */
  numeroPresupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  /** Fecha limite / fecha estimada de entrega solicitada por el cliente. */
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  estado: EstadoCotizacion;
  observaciones: string | null;
  /** ID de HubSpot (solo digitos, unico). Informativo: el motor no lo usa. */
  idHubspot?: string | null;
  /** Fecha en que se cotizo. Solo registro: el motor no la usa. */
  fechaCotizada?: ISODate | null;
  /** Id del proyecto creado al convertirla (seccion 13). */
  proyectoConvertidoId: string | null;
  /** Solo con 2 o mas areas; ver `Proyecto.tramos`. */
  tramos?: readonly TramoCotizacion[];
}

// ---------------------------------------------------------------------------
// Asignaciones
// ---------------------------------------------------------------------------

/** Forma en que el usuario cargo la dedicacion (seccion 6). No cambia el resultado. */
export type ModoDedicacion = 'porcentaje' | 'horas';

/**
 * Asignacion colaborador <-> proyecto o colaborador <-> cotizacion.
 * Tiene vigencia temporal, para poder representar cambios de dedicacion a lo largo
 * del tiempo (seccion 5). Puede haber varias del mismo colaborador al mismo proyecto
 * en distintos periodos.
 */
export interface Asignacion {
  id: string;
  colaboradorId: string;
  /** Exactamente uno de `proyectoId` / `cotizacionId` viene cargado. */
  proyectoId: string | null;
  cotizacionId: string | null;
  fechaDesde: ISODate;
  /** Abierta si es null: se extiende mientras el proyecto siga activo. */
  fechaHasta: ISODate | null;
  modo: ModoDedicacion;
  /** Si `modo === 'porcentaje'`: peso de dedicacion (0..100+). */
  pesoDedicacion: number | null;
  /**
   * Si `modo === 'horas'`: horas totales asignadas para todo el rango de vigencia. Con fecha "hasta" se convierten a
   * porcentaje con la capacidad de la persona en ese período; SIN fecha "hasta" la asignación queda sin peso (reparte
   * como una dedicación exclusiva) y termina al consumir esas horas (D53).
   */
  horasAsignadas: number | null;
  /**
   * Solo con `modo === 'porcentaje'`. `'persona'` (lo de siempre): el porcentaje es de
   * la capacidad de la persona. `'proyecto'`: el porcentaje es de las horas totales del
   * proyecto (o cotizacion), y el motor lo pasa a horas igual que una asignacion en horas.
   */
  porcentajeSobre?: 'persona' | 'proyecto';
  /**
   * Tope de la parte del proyecto (o cotizacion) que le toca a esta persona, como fraccion
   * de las horas totales (0 a 1). Se combina con la dedicacion de la persona (% u horas, o
   * exclusiva): la persona aporta a su ritmo hasta cubrir `tope x horas totales` y, al
   * llegar, deja de aportar y su tiempo queda libre. `null`/ausente = sin tope.
   */
  topePorcentajeProyecto?: number | null;
  /**
   * Lo mismo que `topePorcentajeProyecto` pero en horas fijas del proyecto (por ejemplo 400 h),
   * que no cambian si cambian las horas del proyecto. Una u otra, nunca las dos.
   */
  topeHorasProyecto?: number | null;
  /**
   * Area que "representa" la persona dentro de un proyecto con varias areas: aporta su
   * capacidad a ese tramo. Si falta, se usa el area de la persona.
   */
  areaRepresentada?: string | null;
  subareaRepresentada?: string | null;
}

// ---------------------------------------------------------------------------
// Parametros generales del modelo (seccion 21)
// ---------------------------------------------------------------------------

export interface Parametros {
  /** Factor de eficiencia base aplicado a las horas netas (D7). */
  eficienciaBase: number;
  /** Jornada semanal estandar, usada para escalar feriados por jornada (D6/D14). */
  jornadaEstandarSemanal: number;
  /**
   * Objetivo de horas ocupadas por semana (seccion 20.1, D22 revisada). Es un valor
   * absoluto en horas, tipeable por el usuario. Al filtrar un Area o Subarea se
   * prorratea en proporcion a la capacidad de lo filtrado sobre la capacidad total.
   */
  objetivoHorasSemana: number;
  /**
   * Objetivo de horas ocupadas por trimestre fiscal (seccion 20.5, a pedido del
   * usuario): un valor propio, independiente del semanal (no se deriva multiplicando
   * por la cantidad de semanas). Mismo criterio de prorrateo por Area/Subarea que el
   * semanal, pero calculado a nivel trimestre.
   */
  objetivoHorasTrimestre: number;
}

/**
 * Valores iniciales. Los definitivos salen de la hoja `Parametros` del Excel de origen
 * (pendiente P1: el archivo real todavia no fue provisto).
 */
export const PARAMETROS_INICIALES: Parametros = {
  eficienciaBase: 1,
  jornadaEstandarSemanal: 45,
  objetivoHorasSemana: 680,
  objetivoHorasTrimestre: 8840,
};

// ---------------------------------------------------------------------------
// Conjunto de datos de entrada del motor
// ---------------------------------------------------------------------------

/**
 * Foto completa e inmutable de los datos con los que calcula el motor.
 * El motor es una funcion pura sobre esta estructura: mismos datos -> mismo resultado,
 * sin estado global oculto (seccion 4, recomendacion de diseno).
 */
export interface DatosModelo {
  colaboradores: readonly Colaborador[];
  ausencias: readonly Ausencia[];
  excepciones: readonly ExcepcionSemanal[];
  /** Proyectos CONFIRMADOS. Modelo original: el motor solo los lee (seccion 3). */
  proyectos: readonly Proyecto[];
  /** Asignaciones CONFIRMADAS (`proyectoId` cargado). */
  asignaciones: readonly Asignacion[];
  cotizaciones: readonly Cotizacion[];
  /** Asignaciones potenciales de cotizaciones (`cotizacionId` cargado). */
  asignacionesCotizacion: readonly Asignacion[];
  parametros: Parametros;
}
