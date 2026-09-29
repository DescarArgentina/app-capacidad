/**
 * Capa de agregación de las vistas (sección 20).
 *
 * Todas las pantallas leen de acá, y esto lee exclusivamente del resultado del motor
 * único: no recalcula capacidad, ocupación ni fechas. Es aritmética de agrupamiento
 * sobre números ya calculados, que es lo que exige la sección 24.5 ("ninguna vista
 * puede tener su propio cálculo paralelo").
 *
 * Criterio de atribución al filtrar por Área / Subárea: las horas se cuentan según
 * QUIÉN las aportó, no según a qué área pertenece el proyecto que las recibió. Es lo
 * coherente con D12 (el pool sale del área de la persona) y con que la capacidad se
 * mide por persona. Así `horas libres = capacidad - ocupadas` cierra exacto para
 * cualquier recorte.
 */

import { diferenciaEnDias, sumarDias, trimestreDe } from './calendario';
import {
  clavePoolDeColaborador,
  partesDeClavePool,
  type ResultadoItem,
  type ResultadoMotor,
  type SemanaDeItem,
} from './motor';
import type { FactorEstacional } from './estacional';
import type { Asignacion, Cotizacion, DatosModelo, ISODate, SemanaISO } from './tipos';

/** Estado de un item a los efectos de los filtros de la sección 20.1. */
export type EstadoItemVista = 'en curso' | 'pausado' | 'terminado' | 'cotizacion';

export interface FiltroVista {
  /** Áreas a incluir. Vacío = todas. */
  areas: string[];
  /** Subáreas a incluir, con clave `area||subarea` (`area||` = sin subárea). Vacío = todas. */
  subareas: string[];
  /** Ids de proyectos y cotizaciones a incluir. Vacío = todos. */
  itemIds: string[];
  /** Estados de item a incluir. Vacío = todos. */
  estados: EstadoItemVista[];
  /** Recorte temporal, inclusive. `null` = sin recorte. */
  desde: SemanaISO | null;
  hasta: SemanaISO | null;
}

export const FILTRO_VACIO: FiltroVista = {
  areas: [],
  subareas: [],
  itemIds: [],
  estados: [],
  desde: null,
  hasta: null,
};

export interface SemanaResumen {
  semana: SemanaISO;
  esFutura: boolean;
  esSemanaActual: boolean;
  /** Capacidad efectiva de las personas que pasan el filtro. */
  capacidadTotal: number;
  /** Capacidad efectiva de TODA la empresa esa semana, sin aplicar el filtro. */
  capacidadSinFiltro: number;
  horasProyectos: number;
  horasCotizaciones: number;
  horasOcupadas: number;
  horasLibres: number;
  /**
   * Objetivo de horas ocupadas de la semana. Sin filtro es el valor tipeado tal cual;
   * con un filtro activo se prorratea segun `proporcionFiltrada` (D22 revisada).
   */
  objetivoHoras: number;
  /** Capacidad filtrada sobre capacidad total. 1 cuando no hay filtro de personas. */
  proporcionFiltrada: number;
  /** `true` si las horas ocupadas quedan por debajo del objetivo de esa semana. */
  bajoObjetivo: boolean;
  /** Cuánto falta de horas ocupadas para llegar al objetivo. 0 si ya se supera. */
  horasFaltantesParaObjetivo: number;
}

export interface KpisResumen {
  /** Capacidad total del período filtrado. */
  capacidadTotal: number;
  horasOcupadas: number;
  /** Capacidad no ocupada: son las horas por vender para llenar la capacidad. */
  horasPorVender: number;
  porcentajeOcupacion: number;
  /** Suma de los objetivos semanales del período. */
  objetivoHoras: number;
  /** Semanas del período que quedan por debajo del objetivo. */
  semanasBajoObjetivo: number;
  semanasConsideradas: number;
  /** Horas que faltan, en todo el período, para alcanzar el objetivo semana a semana. */
  horasFaltantesParaObjetivo: number;
  /**
   * Eficiencia del proyecto filtrado (seguimiento manual de avance, ver
   * `eficienciaProyecto`): solo tiene valor cuando el filtro de Proyecto deja
   * exactamente un proyecto seleccionado. `null` en cualquier otro caso (ninguno,
   * varios, o una cotización).
   */
  eficienciaProyecto: number | null;
}

export interface ResumenSemanal {
  semanaActual: SemanaISO;
  /** Valor tipeado por el usuario, en horas por semana. */
  objetivoHorasSemana: number;
  /** `true` si el filtro recorta personas y por lo tanto el objetivo se prorratea. */
  objetivoProrrateado: boolean;
  semanas: SemanaResumen[];
  kpis: KpisResumen;
}

export interface OpcionFiltro {
  valor: string;
  etiqueta: string;
}

export interface OpcionesDeFiltro {
  areas: OpcionFiltro[];
  subareas: OpcionFiltro[];
  items: Array<
    OpcionFiltro & {
      estado: EstadoItemVista;
      area: string;
      subarea: string | null;
      numeroPresupuesto: string | null;
      nombre: string;
      cliente: string | null;
    }
  >;
}

// ---------------------------------------------------------------------------
// Coincidencia con el filtro
// ---------------------------------------------------------------------------

export function claveSubarea(area: string, subarea: string | null): string {
  return `${area}||${subarea ?? ''}`;
}

function pasaAreaSubarea(
  area: string,
  subarea: string | null,
  filtro: Pick<FiltroVista, 'areas' | 'subareas'>,
): boolean {
  if (filtro.areas.length > 0 && !filtro.areas.includes(area)) return false;
  if (filtro.subareas.length > 0 && !filtro.subareas.includes(claveSubarea(area, subarea))) {
    return false;
  }
  return true;
}

/**
 * "Pausado" (D32) es un estado propio: mientras está pausado no cuenta como "en curso"
 * a los efectos de este filtro. "Cotizacion" sigue existiendo para cuando el escenario
 * sí incorpora cotizaciones (sección 11) — pero no se ofrece como opción en los filtros
 * del Tablero (a pedido del usuario, ver `ESTADOS` en VistaSemanal/VistaDetalleProyectos):
 * esas vistas siempre piden el escenario con `cotizacionesIncluidas: []`, así que ningún
 * item ahí puede tener ese estado.
 */
export function estadoDeItem(item: {
  tipo: 'proyecto' | 'cotizacion';
  fechaFinReal: string | null;
  pausas: readonly { hasta: string | null }[];
}): EstadoItemVista {
  if (item.tipo === 'cotizacion') return 'cotizacion';
  if (item.fechaFinReal !== null) return 'terminado';
  return item.pausas.some((p) => p.hasta === null) ? 'pausado' : 'en curso';
}

function pasaItem(
  item: {
    id: string;
    tipo: 'proyecto' | 'cotizacion';
    fechaFinReal: string | null;
    pausas: readonly { hasta: string | null }[];
  },
  filtro: FiltroVista,
): boolean {
  if (filtro.itemIds.length > 0 && !filtro.itemIds.includes(item.id)) return false;
  if (filtro.estados.length > 0 && !filtro.estados.includes(estadoDeItem(item))) return false;
  return true;
}

function pasaSemana(semana: SemanaISO, filtro: FiltroVista): boolean {
  if (filtro.desde !== null && diferenciaEnDias(filtro.desde, semana) < 0) return false;
  if (filtro.hasta !== null && diferenciaEnDias(semana, filtro.hasta) < 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Resumen semanal (vista 20.1)
// ---------------------------------------------------------------------------

export function resumenSemanal(
  resultado: ResultadoMotor,
  filtro: FiltroVista,
  objetivoHorasSemana: number,
): ResumenSemanal {
  const semanas = resultado.semanas.filter((s) => pasaSemana(s, filtro));
  const indice = new Map(semanas.map((s, i) => [s, i]));

  const capacidad = new Array<number>(semanas.length).fill(0);
  const capacidadSinFiltro = new Array<number>(semanas.length).fill(0);
  // Horas base (sin descontar ausencias, feriados, eficiencia ni factor estacional):
  // solo se usan para el prorrateo del objetivo por Area/Subarea (D22), igual que
  // Power BI (`Horas_Base_Area_Semana`), no para la capacidad real que se muestra.
  const capacidadBase = new Array<number>(semanas.length).fill(0);
  const capacidadBaseSinFiltro = new Array<number>(semanas.length).fill(0);
  const horasProyectos = new Array<number>(semanas.length).fill(0);
  const horasCotizaciones = new Array<number>(semanas.length).fill(0);

  // ---- Capacidad: la filtrada y la total, porque el objetivo se prorratea entre las dos
  for (const colaborador of resultado.colaboradores) {
    const pasa = pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro);
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      capacidadSinFiltro[i]! += s.capacidad.horasEfectivas;
      capacidadBaseSinFiltro[i]! += s.capacidad.horasBase;
      if (pasa) {
        capacidad[i]! += s.capacidad.horasEfectivas;
        capacidadBase[i]! += s.capacidad.horasBase;
      }
    }
  }

  // ---- Horas ocupadas por asignación directa: se atribuyen a quien las aporto
  const itemsPorId = new Map(resultado.items.map((it) => [it.id, it]));
  for (const colaborador of resultado.colaboradores) {
    if (!pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro)) continue;
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      for (const [itemId, horas] of Object.entries(s.horasPorItem)) {
        const item = itemsPorId.get(itemId);
        if (item === undefined || !pasaItem(item, filtro)) continue;
        if (item.tipo === 'cotizacion') horasCotizaciones[i]! += horas;
        else horasProyectos[i]! += horas;
      }
    }
  }

  // ---- Horas de pool: se atribuyen al área / subárea del pool que las aporto (D12)
  for (const item of resultado.items) {
    if (!pasaItem(item, filtro)) continue;
    for (const s of item.porSemana as SemanaDeItem[]) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      for (const [clavePool, horas] of Object.entries(s.horasPoolPorOrigen)) {
        const origen = partesDeClavePool(clavePool);
        if (!pasaAreaSubarea(origen.area, origen.subarea, filtro)) continue;
        if (item.tipo === 'cotizacion') horasCotizaciones[i]! += horas;
        else horasProyectos[i]! += horas;
      }
    }
  }

  const objetivo = Math.max(0, objetivoHorasSemana);
  /** El objetivo solo se prorratea si el filtro recorta personas. */
  const recortaPersonas = filtro.areas.length > 0 || filtro.subareas.length > 0;

  const filas: SemanaResumen[] = semanas.map((semana, i) => {
    const capacidadTotal = capacidad[i]!;
    const sinFiltro = capacidadSinFiltro[i]!;
    const proyectos = horasProyectos[i]!;
    const cotizaciones = horasCotizaciones[i]!;
    const ocupadas = proyectos + cotizaciones;

    // Objetivo global prorrateado a la capacidad BASE de lo filtrado sobre el total
    // (D22 revisada, alineada a Power BI): horas contratadas sin descontar ausencias,
    // feriados, eficiencia ni factor estacional — igual que `Horas_Base_Area_Semana`.
    // Sin filtro de personas la proporcion es 1 y el objetivo queda exactamente en el
    // valor tipeado.
    const baseFiltrada = capacidadBase[i]!;
    const baseSinFiltro = capacidadBaseSinFiltro[i]!;
    const proporcion = !recortaPersonas ? 1 : baseSinFiltro <= 0 ? 0 : baseFiltrada / baseSinFiltro;
    const objetivoSemana = objetivo * proporcion;

    return {
      semana,
      esFutura: diferenciaEnDias(resultado.semanaActual, semana) > 0,
      esSemanaActual: semana === resultado.semanaActual,
      capacidadTotal,
      capacidadSinFiltro: sinFiltro,
      horasProyectos: proyectos,
      horasCotizaciones: cotizaciones,
      horasOcupadas: ocupadas,
      horasLibres: Math.max(0, capacidadTotal - ocupadas),
      objetivoHoras: objetivoSemana,
      proporcionFiltrada: proporcion,
      bajoObjetivo: ocupadas < objetivoSemana,
      horasFaltantesParaObjetivo: Math.max(0, objetivoSemana - ocupadas),
    };
  });

  const suma = (f: (s: SemanaResumen) => number): number => filas.reduce((t, s) => t + f(s), 0);
  const capacidadTotal = suma((s) => s.capacidadTotal);
  const ocupadas = suma((s) => s.horasOcupadas);

  // Eficiencia del proyecto (seccion 23): solo si el filtro deja exactamente un
  // proyecto seleccionado. No se prorratea ni se promedia entre varios a proposito:
  // con mas de uno seleccionado no hay "el proyecto" al que referirse.
  const unicoProyectoFiltrado =
    filtro.itemIds.length === 1 ? resultado.items.find((i) => i.id === filtro.itemIds[0]) : undefined;
  const eficienciaDelFiltro =
    unicoProyectoFiltrado !== undefined ? eficienciaProyecto(unicoProyectoFiltrado) : null;

  return {
    semanaActual: resultado.semanaActual,
    objetivoHorasSemana: objetivo,
    objetivoProrrateado: recortaPersonas,
    semanas: filas,
    kpis: {
      capacidadTotal,
      horasOcupadas: ocupadas,
      horasPorVender: Math.max(0, capacidadTotal - ocupadas),
      porcentajeOcupacion: capacidadTotal <= 0 ? 0 : (ocupadas / capacidadTotal) * 100,
      objetivoHoras: suma((s) => s.objetivoHoras),
      semanasBajoObjetivo: filas.filter((s) => s.bajoObjetivo).length,
      semanasConsideradas: filas.length,
      horasFaltantesParaObjetivo: suma((s) => s.horasFaltantesParaObjetivo),
      eficienciaProyecto: eficienciaDelFiltro,
    },
  };
}

// ---------------------------------------------------------------------------
// Opciones disponibles para armar los desplegables de filtro
// ---------------------------------------------------------------------------

export function opcionesDeFiltro(resultado: ResultadoMotor): OpcionesDeFiltro {
  const areas = new Set<string>();
  const subareas = new Map<string, string>();

  for (const c of resultado.colaboradores) {
    areas.add(c.area);
    if (c.subarea !== null) {
      subareas.set(claveSubarea(c.area, c.subarea), `${c.area} / ${c.subarea}`);
    } else {
      subareas.set(claveSubarea(c.area, null), `${c.area} (sin subarea)`);
    }
  }
  for (const i of resultado.items) {
    areas.add(i.area);
    if (i.subarea !== null) subareas.set(claveSubarea(i.area, i.subarea), `${i.area} / ${i.subarea}`);
  }

  return {
    areas: [...areas].sort((a, b) => a.localeCompare(b, 'es')).map((a) => ({ valor: a, etiqueta: a })),
    subareas: [...subareas]
      .sort((a, b) => a[1].localeCompare(b[1], 'es'))
      .map(([valor, etiqueta]) => ({ valor, etiqueta })),
    items: resultado.items
      .map((i) => ({
        valor: i.id,
        // Numero de presupuesto - Nombre - Cliente (D30): cualquiera de los tres puede
        // faltar (numero de presupuesto es opcional, cliente tambien), se omite el que
        // no este en vez de dejar un guion colgado. Ademas de la etiqueta combinada (para
        // no romper usos existentes) se exponen los tres campos sueltos: la interfaz
        // ahora filtra cada uno por separado (a pedido del usuario).
        etiqueta: [i.numeroPresupuesto, i.nombre, i.cliente].filter((v) => v !== null && v !== '').join(' - '),
        estado: estadoDeItem(i),
        area: i.area,
        subarea: i.subarea,
        numeroPresupuesto: i.numeroPresupuesto,
        nombre: i.nombre,
        cliente: i.cliente,
      }))
      .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')),
  };
}

// ---------------------------------------------------------------------------
// Detalle por proyecto (vista 20.2)
// ---------------------------------------------------------------------------

/**
 * Seguimiento manual de avance (independiente de las asignaciones, D18): una
 * proyeccion simple tipo EVM a partir de horas cargadas a mano, no lo que calcula el
 * motor a partir de quien esta realmente asignado. Ninguna de las dos funciones
 * siguientes participa del calculo de capacidad: solo se usan para mostrar estas
 * columnas informativas.
 *
 * Requiere horas consumidas Y porcentaje de avance (ambos opcionales, sección 23):
 * si falta alguno, no hay con que estimar (`null`, no 0 ni una division por cero).
 */
export function horasFinalesEstimadas(
  item: Pick<ResultadoItem, 'horasConsumidas' | 'porcentajeAvance'>,
): number | null {
  if (item.horasConsumidas === null || item.porcentajeAvance === null || item.porcentajeAvance <= 0) {
    return null;
  }
  return (item.horasConsumidas * 100) / item.porcentajeAvance;
}

/** Eficiencia = horas presupuestadas / horas finales estimadas x 100. Requiere ambas. */
export function eficienciaProyecto(
  item: Pick<ResultadoItem, 'horasPresupuestadas' | 'horasConsumidas' | 'porcentajeAvance'>,
): number | null {
  const finales = horasFinalesEstimadas(item);
  if (item.horasPresupuestadas === null || finales === null || finales <= 0) return null;
  return (item.horasPresupuestadas / finales) * 100;
}

export interface FilaDetalleProyecto {
  id: string;
  nombre: string;
  numeroPresupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  estado: EstadoItemVista;
  horasTotales: number;
  horasAsignadas: number;
  horasSinCubrir: number;
  fechaInicio: SemanaISO;
  fechaDeadline: SemanaISO | null;
  fechaFinReal: SemanaISO | null;
  fechaFinEstimada: SemanaISO | null;
  cumpleDeadline: boolean | null;
  semanasAtraso: number | null;
  horasFaltantesParaDeadline: number;
  /** Seguimiento manual de avance (ver comentario arriba): no confundir con horasAsignadas. */
  horasPresupuestadas: number | null;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
  horasFinalesEstimadas: number | null;
  eficiencia: number | null;
  /** Hs a facturar solicitadas por areas de servicio (columna "Facturacion"). No
   *  participa de ningun calculo del motor. */
  porcentajeFacturacion: number | null;
  facturacionModificadoEn: string | null;
  /** Pausa activa (D32), si la tiene: todavia no se reanudo. */
  pausaActiva: { id: string; desde: ISODate } | null;
}

function pausaActivaDe(item: Pick<ResultadoItem, 'pausas'>): { id: string; desde: ISODate } | null {
  const abierta = item.pausas.find((p) => p.hasta === null);
  return abierta === undefined ? null : { id: abierta.id, desde: abierta.desde };
}

function filaDetalle(item: ResultadoItem): FilaDetalleProyecto {
  return {
    id: item.id,
    nombre: item.nombre,
    numeroPresupuesto: item.numeroPresupuesto,
    cliente: item.cliente,
    area: item.area,
    subarea: item.subarea,
    estado: estadoDeItem(item),
    horasTotales: item.horasTotales,
    horasAsignadas: item.horasAsignadas,
    horasSinCubrir: item.horasSinCubrir,
    fechaInicio: item.fechaInicio,
    fechaDeadline: item.fechaDeadline,
    fechaFinReal: item.fechaFinReal,
    fechaFinEstimada: item.fechaFinEstimada,
    cumpleDeadline: item.cumpleDeadline,
    semanasAtraso: item.semanasAtraso,
    horasFaltantesParaDeadline: item.horasFaltantesParaDeadline,
    horasPresupuestadas: item.horasPresupuestadas,
    porcentajeAvance: item.porcentajeAvance,
    horasConsumidas: item.horasConsumidas,
    horasFinalesEstimadas: horasFinalesEstimadas(item),
    eficiencia: eficienciaProyecto(item),
    porcentajeFacturacion: item.porcentajeFacturacion,
    facturacionModificadoEn: item.facturacionModificadoEn,
    pausaActiva: pausaActivaDe(item),
  };
}

/**
 * Detalle por proyecto (sección 20.2). Solo filtra y traduce lo que el motor único ya
 * calculó (fecha estimada de fin, cumplimiento de deadline, horas faltantes): no
 * recalcula nada, como exige la sección 24.5.
 */
export function detalleProyectos(
  resultado: ResultadoMotor,
  filtro: FiltroVista,
): FilaDetalleProyecto[] {
  // El recorte "Desde/Hasta" de esta vista es por período: se queda con los proyectos
  // cuya fecha de inicio cae dentro del rango (no por semana calculada, como en el
  // resumen semanal). Si el usuario ya eligió uno o varios proyectos puntuales en el
  // filtro de Proyecto, ese recorte por período se ignora — a pedido del usuario, para
  // no dejar "0 resultados" sin explicación cuando el proyecto elegido arrancó fuera
  // del rango vigente.
  const aplicaPeriodo = filtro.itemIds.length === 0;
  return resultado.items
    .filter(
      (i) =>
        pasaAreaSubarea(i.area, i.subarea, filtro) &&
        pasaItem(i, filtro) &&
        (!aplicaPeriodo || pasaSemana(i.fechaInicio, filtro)),
    )
    .map(filaDetalle)
    .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
}

// ---------------------------------------------------------------------------
// Tabla del factor estacional, auditable (sección 9 y 20.2)
// ---------------------------------------------------------------------------

/**
 * Filtra la tabla de factores estacionales por Área/Subárea. No recalcula el factor:
 * lo toma tal cual lo dejó el motor (sección 24.5).
 */
export function tablaFactoresEstacionales(
  resultado: ResultadoMotor,
  filtro: FiltroVista,
): FactorEstacional[] {
  return [...resultado.factoresEstacionales]
    // La fila agregada de toda la empresa vive en el resumen trimestral (20.5), como
    // pivot Área x Trimestre; acá no se mezcla con las filas de Área/Subárea real.
    .filter((f) => !f.esTotalEmpresa && pasaAreaSubarea(f.area, f.subarea, filtro))
    .sort(
      (a, b) =>
        a.area.localeCompare(b.area, 'es') ||
        (a.subarea ?? '').localeCompare(b.subarea ?? '', 'es') ||
        a.numeroTrimestre - b.numeroTrimestre,
    );
}

// ---------------------------------------------------------------------------
// Resumen trimestral (vista 20.5)
// ---------------------------------------------------------------------------

export interface FilaTrimestre {
  /** Clave estable, ej. "2026-Q3". */
  clave: string;
  anio: number;
  numeroTrimestre: number;
  /** `true` si es el trimestre en el que cae la semana en curso. */
  esActual: boolean;
  capacidadTotal: number;
  horasOcupadas: number;
  horasLibres: number;
  /** Objetivo trimestral (propio, D22 revisada a nivel trimestre), prorrateado si el filtro recorta personas. */
  objetivoHoras: number;
  /** Cuantas semanas de este trimestre entraron en la suma (a pedido del usuario, para
   * poder distinguir un trimestre completo de uno recortado por el filtro de fechas o
   * por el borde del horizonte de proyeccion, y no mostrarlo como si fuera una caida
   * real de capacidad). */
  semanas: number;
}

export interface ResumenTrimestral {
  trimestres: FilaTrimestre[];
  numeroTrimestreActual: number;
  objetivoHorasTrimestre: number;
  /** `true` si el filtro recorta personas y por lo tanto el objetivo se prorratea. */
  objetivoProrrateado: boolean;
}

/** Una fila del pivot Área × Trimestre (una por Área, más la fila de toda la empresa). */
export interface FilaPivotFactor {
  area: string;
  esTotalEmpresa: boolean;
  /** Factor aplicado por número de trimestre (1 a 4). `null` = sin historia todavía. */
  porTrimestre: Record<number, number | null>;
}

/**
 * Resumen trimestral (sección 20.5): agrupa por trimestre fiscal (D8 revisado: arranca
 * en septiembre, no en enero) la misma capacidad y ocupación que calcula el motor único
 * semana a semana. No recalcula nada: solo suma lo que ya está calculado (sección 24.5).
 */
export function resumenTrimestral(
  resultado: ResultadoMotor,
  filtro: FiltroVista,
  objetivoHorasTrimestre: number,
): ResumenTrimestral {
  const semanas = resultado.semanas.filter((s) => pasaSemana(s, filtro));
  const indice = new Map(semanas.map((s, i) => [s, i]));

  const capacidad = new Array<number>(semanas.length).fill(0);
  const ocupadas = new Array<number>(semanas.length).fill(0);
  // Horas base (sin descontar ausencias, feriados, eficiencia ni factor estacional):
  // solo se usan para prorratear el objetivo por Area/Subarea (D22), igual que en el
  // resumen semanal — no para la capacidad real que se muestra.
  const capacidadBase = new Array<number>(semanas.length).fill(0);
  const capacidadBaseSinFiltro = new Array<number>(semanas.length).fill(0);

  // Capacidad: personas que pasan el filtro de Área/Subárea (igual que 20.1).
  for (const colaborador of resultado.colaboradores) {
    const pasa = pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro);
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      capacidadBaseSinFiltro[i]! += s.capacidad.horasBase;
      if (pasa) {
        capacidad[i]! += s.capacidad.horasEfectivas;
        capacidadBase[i]! += s.capacidad.horasBase;
      }
    }
  }

  // Horas ocupadas por asignación directa, atribuidas a quien las aportó.
  const itemsPorId = new Map(resultado.items.map((it) => [it.id, it]));
  for (const colaborador of resultado.colaboradores) {
    if (!pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro)) continue;
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      for (const [itemId, horas] of Object.entries(s.horasPorItem)) {
        const item = itemsPorId.get(itemId);
        if (item !== undefined && pasaItem(item, filtro)) ocupadas[i]! += horas;
      }
    }
  }

  // Horas de pool, atribuidas al Área/Subárea de origen (D12).
  for (const item of resultado.items) {
    if (!pasaItem(item, filtro)) continue;
    for (const s of item.porSemana as SemanaDeItem[]) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      for (const [clavePool, horas] of Object.entries(s.horasPoolPorOrigen)) {
        const origen = partesDeClavePool(clavePool);
        if (pasaAreaSubarea(origen.area, origen.subarea, filtro)) ocupadas[i]! += horas;
      }
    }
  }

  const porTrimestre = new Map<
    string,
    {
      anio: number;
      numero: number;
      capacidad: number;
      ocupadas: number;
      base: number;
      baseSinFiltro: number;
      semanas: number;
    }
  >();
  for (const [i, semana] of semanas.entries()) {
    const t = trimestreDe(semana);
    let acc = porTrimestre.get(t.clave);
    if (acc === undefined) {
      acc = { anio: t.anio, numero: t.numero, capacidad: 0, ocupadas: 0, base: 0, baseSinFiltro: 0, semanas: 0 };
      porTrimestre.set(t.clave, acc);
    }
    acc.capacidad += capacidad[i]!;
    acc.ocupadas += ocupadas[i]!;
    acc.base += capacidadBase[i]!;
    acc.baseSinFiltro += capacidadBaseSinFiltro[i]!;
    acc.semanas += 1;
  }

  const actual = trimestreDe(resultado.semanaActual);
  const objetivo = Math.max(0, objetivoHorasTrimestre);
  /** El objetivo solo se prorratea si el filtro recorta personas (igual que en 20.1). */
  const recortaPersonas = filtro.areas.length > 0 || filtro.subareas.length > 0;

  const trimestres: FilaTrimestre[] = [...porTrimestre.entries()]
    .map(([clave, acc]) => {
      const proporcion = !recortaPersonas ? 1 : acc.baseSinFiltro <= 0 ? 0 : acc.base / acc.baseSinFiltro;
      return {
        clave,
        anio: acc.anio,
        numeroTrimestre: acc.numero,
        esActual: clave === actual.clave,
        capacidadTotal: acc.capacidad,
        horasOcupadas: acc.ocupadas,
        horasLibres: Math.max(0, acc.capacidad - acc.ocupadas),
        objetivoHoras: objetivo * proporcion,
        semanas: acc.semanas,
      };
    })
    .sort((a, b) => a.clave.localeCompare(b.clave));

  return {
    trimestres,
    numeroTrimestreActual: actual.numero,
    objetivoHorasTrimestre: objetivo,
    objetivoProrrateado: recortaPersonas,
  };
}

/**
 * Pivot del factor estacional: una fila por Área (más la fila de toda la empresa) y
 * una columna por número de trimestre (sección 20.5). Solo reorganiza en una matriz
 * lo que el motor único ya calculó por Área/Subárea y trimestre (sección 24.5); no
 * recalcula el factor. Usa el nivel de Área (sin desglosar por Subárea), igual que el
 * tablero de referencia.
 */
export function pivotFactorEstacionalPorArea(resultado: ResultadoMotor): FilaPivotFactor[] {
  const porArea = new Map<string, FilaPivotFactor>();

  for (const f of resultado.factoresEstacionales) {
    // Nivel de Área: filas con subarea = null (el agregado "toda el área"), más la
    // fila especial de toda la empresa.
    if (f.subarea !== null) continue;

    let fila = porArea.get(f.area);
    if (fila === undefined) {
      fila = { area: f.area, esTotalEmpresa: f.esTotalEmpresa, porTrimestre: {} };
      porArea.set(f.area, fila);
    }
    fila.porTrimestre[f.numeroTrimestre] = f.factor;
  }

  const filas = [...porArea.values()];
  // El total de la empresa siempre al final, como en el tablero de referencia.
  filas.sort((a, b) => {
    if (a.esTotalEmpresa !== b.esTotalEmpresa) return a.esTotalEmpresa ? 1 : -1;
    return a.area.localeCompare(b.area, 'es');
  });
  return filas;
}

// ---------------------------------------------------------------------------
// Gantt por colaborador (vista 20.4)
// ---------------------------------------------------------------------------

/**
 * Estado de una barra del Gantt (sección 20.4). Cuatro categorías, igual al tablero
 * de referencia: en curso, en curso - atrasado, en curso - en plazo, terminado.
 * Se deriva de lo que el motor único ya calculó para el proyecto (`fechaFinReal` y
 * `cumpleDeadline`); no es un cálculo nuevo.
 */
export type EstadoGantt = 'en curso' | 'en curso - atrasado' | 'en curso - en plazo' | 'terminado';

export function estadoGantt(item: Pick<ResultadoItem, 'fechaFinReal' | 'cumpleDeadline'>): EstadoGantt {
  if (item.fechaFinReal !== null) return 'terminado';
  if (item.cumpleDeadline === true) return 'en curso - en plazo';
  if (item.cumpleDeadline === false) return 'en curso - atrasado';
  return 'en curso'; // sin fecha limite cargada: no hay con que juzgar el plazo
}

export interface FilaGantt {
  colaboradorId: string;
  colaborador: string;
  area: string;
  subarea: string | null;
  itemId: string;
  nombre: string;
  /** Inicio de la barra: lo más tarde entre el inicio de la asignación y el del proyecto. */
  fechaInicio: ISODate;
  /** Fin de la barra: fecha real si ya cerró, si no la estimada por el motor. */
  fechaFin: ISODate;
  estado: EstadoGantt;
  /** Tramos pausados (D32) dentro de [fechaInicio, fechaFin], para pintarlos distinto en la barra. */
  pausas: { desde: ISODate; hasta: ISODate }[];
}

/** Pausas del item recortadas a la ventana [desde, hasta] de una barra del Gantt. */
function pausasEnRango(
  pausas: readonly { desde: ISODate; hasta: ISODate | null }[],
  desde: ISODate,
  hasta: ISODate,
): { desde: ISODate; hasta: ISODate }[] {
  const tramos: { desde: ISODate; hasta: ISODate }[] = [];
  for (const p of pausas) {
    const pausaHasta = p.hasta ?? hasta; // sigue pausado: abarca lo que queda de la barra
    const recorteDesde = p.desde > desde ? p.desde : desde;
    const recorteHasta = pausaHasta < hasta ? pausaHasta : hasta;
    if (recorteDesde < recorteHasta) tramos.push({ desde: recorteDesde, hasta: recorteHasta });
  }
  return tramos;
}

export interface FiltroGantt {
  areas: string[];
  subareas: string[];
  /** Ids de colaborador a incluir. Vacío = todos (sección 20.4: selección múltiple). */
  colaboradorIds: string[];
}

export const FILTRO_GANTT_VACIO: FiltroGantt = { areas: [], subareas: [], colaboradorIds: [] };

/**
 * Una fila por cada asignación directa confirmada, para dibujar el Gantt de la
 * sección 20.4. Toma las fechas de la asignación y del proyecto tal cual las calculó
 * el motor único (fechaFinReal / fechaFinEstimada); no recalcula nada (sección 24.5).
 */
export function filasGantt(
  datos: DatosModelo,
  resultado: ResultadoMotor,
  filtro: FiltroGantt,
): FilaGantt[] {
  const itemsPorId = new Map(resultado.items.map((i) => [i.id, i]));
  const colaboradoresPorId = new Map(datos.colaboradores.map((c) => [c.id, c]));

  const pasaColaborador = (id: string, area: string, subarea: string | null): boolean => {
    if (filtro.colaboradorIds.length > 0 && !filtro.colaboradorIds.includes(id)) return false;
    return pasaAreaSubarea(area, subarea, filtro);
  };

  const filas: FilaGantt[] = [];
  for (const asignacion of datos.asignaciones as readonly Asignacion[]) {
    if (asignacion.proyectoId === null) continue; // el Gantt muestra proyectos reales
    const colaborador = colaboradoresPorId.get(asignacion.colaboradorId);
    const item = itemsPorId.get(asignacion.proyectoId);
    if (colaborador === undefined || item === undefined) continue;
    if (!pasaColaborador(colaborador.id, colaborador.area, colaborador.subarea)) continue;

    const fechaInicio =
      diferenciaEnDias(asignacion.fechaDesde, item.fechaInicio) > 0 ? asignacion.fechaDesde : item.fechaInicio;
    const fechaFin =
      // La fecha de corte de ESTA asignación (cuando está cargada) es el dato mas
      // especifico: una persona puede tener varias asignaciones al mismo proyecto en
      // el tiempo (por ejemplo, una fase de baja prioridad seguida de una exclusiva,
      // D18), y cada tramo tiene que cerrar donde realmente cerro, no donde termina
      // el proyecto en general.
      asignacion.fechaHasta ??
      item.fechaFinReal ??
      item.fechaFinEstimada ??
      item.fechaDeadline ??
      // Ultimo respaldo: una semana de barra visible, para no dejar una fecha de fin
      // sin ningun dato con que calcularla (evita una barra de ancho cero o invalida).
      sumarDias(fechaInicio, 7);

    filas.push({
      colaboradorId: colaborador.id,
      colaborador: colaborador.nombre,
      area: colaborador.area,
      subarea: colaborador.subarea,
      itemId: item.id,
      nombre: item.nombre,
      fechaInicio,
      fechaFin,
      estado: estadoGantt(item),
      pausas: pausasEnRango(item.pausas, fechaInicio, fechaFin),
    });
  }

  return filas.sort(
    (a, b) => a.colaborador.localeCompare(b.colaborador, 'es') || a.fechaInicio.localeCompare(b.fechaInicio),
  );
}

/** Persona que le aporta horas al pool que cubre un item, en la semana consultada. */
export interface FilaPoolContribuyente {
  colaboradorId: string;
  colaborador: string;
  horas: number;
}

/** Otro item (proyecto o cotización) que esa misma semana también se cubre con el mismo pool. */
export interface FilaPoolProyecto {
  itemId: string;
  nombre: string;
  tipo: 'proyecto' | 'cotizacion';
  horas: number;
}

export interface FilaSoloPool {
  itemId: string;
  nombre: string;
  area: string;
  subarea: string | null;
  contribuyentes: FilaPoolContribuyente[];
  proyectos: FilaPoolProyecto[];
}

/**
 * Items sin ninguna asignación directa en todo el horizonte (`soloPool`, sección
 * 20.4): no tienen barra propia en el Gantt porque no hay una persona puntual a la
 * que atribuírsela. En cambio, para la semana actual, se puede mostrar quién le está
 * aportando horas al pool que los cubre, y qué otros proyectos/cotizaciones comparten
 * ese mismo pool esa semana — a pedido del usuario, sin inventar una barra continua
 * que el reparto semana a semana del pool no sostiene (D12).
 */
export function proyectosSoloPool(resultado: ResultadoMotor, filtro: FiltroGantt): FilaSoloPool[] {
  const semana = resultado.semanaActual;

  const contribuyentesPorClave = new Map<string, FilaPoolContribuyente[]>();
  for (const colaborador of resultado.colaboradores) {
    const s = colaborador.porSemana.find((s) => s.semana === semana);
    if (s === undefined || s.horasAlPool <= 0) continue;
    const clave = clavePoolDeColaborador(colaborador.area, colaborador.subarea);
    const lista = contribuyentesPorClave.get(clave) ?? [];
    lista.push({ colaboradorId: colaborador.id, colaborador: colaborador.nombre, horas: s.horasAlPool });
    contribuyentesPorClave.set(clave, lista);
  }

  const proyectosPorClave = new Map<string, FilaPoolProyecto[]>();
  for (const item of resultado.items) {
    const s = item.porSemana.find((s) => s.semana === semana);
    if (s === undefined) continue;
    for (const [clave, horas] of Object.entries(s.horasPoolPorOrigen)) {
      if (horas <= 0) continue;
      const lista = proyectosPorClave.get(clave) ?? [];
      lista.push({ itemId: item.id, nombre: item.nombre, tipo: item.tipo, horas });
      proyectosPorClave.set(clave, lista);
    }
  }

  return resultado.items
    .filter((item) => item.soloPool && pasaAreaSubarea(item.area, item.subarea, filtro))
    .map((item) => {
      const s = item.porSemana.find((s) => s.semana === semana);
      const claves = s === undefined ? [] : Object.keys(s.horasPoolPorOrigen);

      const contribuyentes = new Map<string, FilaPoolContribuyente>();
      for (const clave of claves) {
        for (const c of contribuyentesPorClave.get(clave) ?? []) contribuyentes.set(c.colaboradorId, c);
      }

      const proyectos = new Map<string, FilaPoolProyecto>();
      for (const clave of claves) {
        for (const p of proyectosPorClave.get(clave) ?? []) {
          if (p.itemId === item.id) continue;
          const existente = proyectos.get(p.itemId);
          proyectos.set(p.itemId, existente === undefined ? p : { ...p, horas: existente.horas + p.horas });
        }
      }

      return {
        itemId: item.id,
        nombre: item.nombre,
        area: item.area,
        subarea: item.subarea,
        contribuyentes: [...contribuyentes.values()].sort((a, b) => b.horas - a.horas),
        proyectos: [...proyectos.values()].sort((a, b) => b.horas - a.horas),
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// ---------------------------------------------------------------------------
// Dashboard de Cotizaciones (secciones 11, 12, 14, 15, 16 y 20.3)
//
// Pestaña separada del Tablero: nunca afecta el cálculo de los proyectos reales
// (esa vista siempre se pide con `cotizacionesIncluidas: []`). Lo que hace acá es
// comparar dos resultados ya calculados por el motor — el real y el que incorpora
// las cotizaciones tildadas por el usuario — usando siempre los proyectos reales
// como base de capacidad disponible: la cotización compite por lo que sobra, igual
// que competiría un proyecto nuevo (secciones 4, 8 y 8.1). No hay probabilidad de
// ingreso ponderando nada: todas las cotizaciones se tratan por igual (a pedido del
// usuario, revierte la sección 15 del documento original).
// ---------------------------------------------------------------------------

export interface FilaCotizacion {
  id: string;
  nombre: string;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  /** Estado de negocio cargado en el panel de datos (Cotizada, Aprobada, etc.). */
  estado: string;
  /** `true` si está tildada: incorporada al `resultado` recibido. */
  seleccionada: boolean;
  /**
   * Los siguientes campos solo existen para una cotización seleccionada: son los que
   * calculó el motor al incorporarla. Para una no seleccionada quedan en `null` en vez
   * de inventarse un valor (sección 24.5): todavía no forma parte de ningún escenario.
   */
  horasAsignadas: number | null;
  fechaFinEstimada: ISODate | null;
  cumpleDeadline: boolean | null;
  semanasAtraso: number | null;
  horasFaltantesParaDeadline: number | null;
}

/**
 * Cotizaciones disponibles para tildar e incorporar al escenario (sección 14). Las ya
 * convertidas en proyecto (sección 13) no aparecen acá: pasaron a ser un proyecto real
 * y ya se cuentan ahí, incluirlas de nuevo las contaría dos veces.
 */
export function filasCotizaciones(
  datos: DatosModelo,
  resultado: ResultadoMotor,
  idsSeleccionadas: readonly string[],
  filtro: FiltroVista,
): FilaCotizacion[] {
  const seleccionadas = new Set(idsSeleccionadas);
  const itemsPorId = new Map(resultado.items.map((i) => [i.id, i]));
  return (datos.cotizaciones as readonly Cotizacion[])
    .filter(
      (c) =>
        c.proyectoConvertidoId === null &&
        pasaAreaSubarea(c.area, c.subarea, filtro) &&
        pasaSemana(c.fechaInicio, filtro),
    )
    .map((c) => {
      const item = itemsPorId.get(c.id);
      return {
        id: c.id,
        nombre: c.nombre,
        cliente: c.cliente,
        area: c.area,
        subarea: c.subarea,
        horasTotales: c.horasTotales,
        fechaInicio: c.fechaInicio,
        fechaDeadline: c.fechaDeadline,
        estado: c.estado,
        seleccionada: seleccionadas.has(c.id),
        horasAsignadas: item?.horasAsignadas ?? null,
        fechaFinEstimada: item?.fechaFinEstimada ?? null,
        cumpleDeadline: item?.cumpleDeadline ?? null,
        semanasAtraso: item?.semanasAtraso ?? null,
        horasFaltantesParaDeadline: item?.horasFaltantesParaDeadline ?? null,
      };
    })
    .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
}

export interface FilaImpactoProyecto {
  id: string;
  nombre: string;
  area: string;
  subarea: string | null;
  fechaFinEstimadaSinCotizaciones: ISODate | null;
  fechaFinEstimadaConCotizaciones: ISODate | null;
  /**
   * Días de diferencia entre ambas fechas (positivo = se atrasa al incorporar las
   * cotizaciones). `null` cuando no es comparable: alguna de las dos no llega dentro
   * del horizonte calculado.
   */
  diasDeDiferencia: number | null;
}

/**
 * Impacto de las cotizaciones seleccionadas en la fecha de fin de los proyectos reales
 * todavía en curso (sección 11). Un proyecto ya cerrado (`fechaFinReal` cargada, D20)
 * no puede verse afectado por una cotización nueva, así que no se incluye.
 */
export function impactoEnProyectosReales(
  resultadoSinCotizaciones: ResultadoMotor,
  resultadoConCotizaciones: ResultadoMotor,
): FilaImpactoProyecto[] {
  const conPorId = new Map(resultadoConCotizaciones.items.map((i) => [i.id, i]));
  return resultadoSinCotizaciones.items
    .filter((i) => i.tipo === 'proyecto' && i.fechaFinReal === null)
    .map((sin) => {
      const con = conPorId.get(sin.id);
      const finSin = sin.fechaFinEstimada;
      const finCon = con?.fechaFinEstimada ?? null;
      return {
        id: sin.id,
        nombre: sin.nombre,
        area: sin.area,
        subarea: sin.subarea,
        fechaFinEstimadaSinCotizaciones: finSin,
        fechaFinEstimadaConCotizaciones: finCon,
        diasDeDiferencia: finSin !== null && finCon !== null ? diferenciaEnDias(finSin, finCon) : null,
      };
    })
    .sort((a, b) => (b.diasDeDiferencia ?? 0) - (a.diasDeDiferencia ?? 0));
}

