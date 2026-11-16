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

import { diferenciaEnDias, lunesDe, sumarDias, trimestreDe } from './calendario';
import {
  clavePoolDeColaborador,
  partesDeClavePool,
  type AlertaSobreasignacion,
  type ResultadoItem,
  type ResultadoMotor,
  type SemanaDeItem,
} from './motor';
import { FACTOR_NEUTRO, type FactorEstacional } from './estacional';
import { resolutorDeItemId } from './escenario';
import {
  ESTADO_COTIZACION_ACTIVO,
  type Asignacion,
  type Cotizacion,
  type DatosModelo,
  type ISODate,
  type SemanaISO,
} from './tipos';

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
      /** Todas las areas del proyecto (una sola en los de siempre). */
      areas: Array<{ area: string; subarea: string | null }>;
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
    /** Proyecto o cotizacion al que pertenece (distinto de `id` en una de varias areas). */
    proyectoId?: string;
    tipo: 'proyecto' | 'cotizacion';
    fechaFinReal: string | null;
    pausas: readonly { hasta: string | null }[];
  },
  filtro: FiltroVista,
): boolean {
  if (filtro.itemIds.length > 0 && !filtro.itemIds.includes(item.proyectoId ?? item.id)) return false;
  if (filtro.estados.length > 0 && !filtro.estados.includes(estadoDeItem(item))) return false;
  return true;
}

/**
 * Criterio ÚNICO del rango Desde / Hasta en todas las vistas (decisión del usuario, 2026-11-16: "todo por fecha exacta"):
 * una semana entra si su fecha de inicio (el lunes) está entre Desde y Hasta, comparada tal cual, sin redondear a semanas.
 */
function pasaSemana(semana: SemanaISO, filtro: FiltroVista): boolean {
  if (filtro.desde !== null && diferenciaEnDias(filtro.desde, semana) < 0) return false;
  if (filtro.hasta !== null && diferenciaEnDias(semana, filtro.hasta) < 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Proyectos con varias areas: agrupar los items de un mismo proyecto
// ---------------------------------------------------------------------------

/** Nombre a mostrar de un item: el del proyecto, y el area si es una de varias. */
export function nombreVisibleDeItem(item: {
  nombre: string;
  tramoId: string | null;
  area: string;
  subarea: string | null;
}): string {
  if (item.tramoId === null) return item.nombre;
  return `${item.nombre} (${item.area}${item.subarea !== null ? ` / ${item.subarea}` : ''})`;
}

function agruparPorProyecto<T extends { proyectoId: string }>(items: readonly T[]): Map<string, T[]> {
  const grupos = new Map<string, T[]>();
  for (const i of items) {
    const lista = grupos.get(i.proyectoId);
    if (lista === undefined) grupos.set(i.proyectoId, [i]);
    else lista.push(i);
  }
  return grupos;
}

/**
 * Fecha de fin de un proyecto con varias areas: termina cuando termina la ultima de
 * ellas. Si alguna no llega dentro del horizonte calculado, el proyecto tampoco.
 */
function finDeGrupo(items: readonly { fechaFinEstimada: ISODate | null }[]): ISODate | null {
  let fin: ISODate | null = null;
  for (const i of items) {
    if (i.fechaFinEstimada === null) return null;
    if (fin === null || i.fechaFinEstimada > fin) fin = i.fechaFinEstimada;
  }
  return fin;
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
  const itemsDelUnicoProyecto =
    filtro.itemIds.length === 1 ? resultado.items.filter((i) => i.proyectoId === filtro.itemIds[0]) : [];
  // Un proyecto de varias areas se mide solo con las areas que pasan el filtro de Area.
  const tramosConsiderados = itemsDelUnicoProyecto.some((i) => i.tramoId !== null)
    ? itemsDelUnicoProyecto.filter((i) => pasaAreaSubarea(i.area, i.subarea, filtro))
    : itemsDelUnicoProyecto;
  const eficienciaDelFiltro = tramosConsiderados.length > 0 ? seguimientoDeGrupo(tramosConsiderados).eficiencia : null;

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
      subareas.set(claveSubarea(c.area, null), `${c.area} (sin subárea)`);
    }
  }
  for (const i of resultado.items) {
    areas.add(i.area);
    if (i.subarea !== null) subareas.set(claveSubarea(i.area, i.subarea), `${i.area} / ${i.subarea}`);
    // Un proyecto sin subárea también tiene que poder encontrarse (a pedido del usuario,
    // 2026-11-12): antes la opción "(sin subarea)" solo existía si alguna PERSONA del área no
    // tenía subárea, y en un área donde todas las personas tienen una, esos proyectos no
    // aparecían filtrando por Subárea. No pisa la etiqueta que ya se armó con las personas.
    else if (!subareas.has(claveSubarea(i.area, null))) {
      subareas.set(claveSubarea(i.area, null), `${i.area} (sin subárea)`);
    }
  }

  return {
    areas: [...areas].sort((a, b) => a.localeCompare(b, 'es')).map((a) => ({ valor: a, etiqueta: a })),
    subareas: [...subareas]
      .sort((a, b) => a[1].localeCompare(b[1], 'es'))
      .map(([valor, etiqueta]) => ({ valor, etiqueta })),
    items: [...agruparPorProyecto(resultado.items).values()]
      .map((tramos) => {
        const i = tramos[0]!;
        return {
          ...i,
          areas: tramos.map((t) => ({ area: t.area, subarea: t.subarea })),
        };
      })
      .map((i) => ({
        valor: i.proyectoId,
        // Numero de presupuesto - Nombre - Cliente (D30): cualquiera de los tres puede
        // faltar (numero de presupuesto es opcional, cliente tambien), se omite el que
        // no este en vez de dejar un guion colgado. Ademas de la etiqueta combinada (para
        // no romper usos existentes) se exponen los tres campos sueltos: la interfaz
        // ahora filtra cada uno por separado (a pedido del usuario).
        etiqueta: [i.numeroPresupuesto, i.nombre, i.cliente].filter((v) => v !== null && v !== '').join(' - '),
        estado: estadoDeItem(i),
        area: i.area,
        subarea: i.subarea,
        areas: i.areas,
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
  /** Areas que muestra esta fila: todas las del proyecto, o solo las que pasan el filtro de Area. */
  areas: Array<{ area: string; subarea: string | null }>;
  /** `true` si el proyecto tiene varias areas (aunque el filtro deje mostrar solo una). */
  esMultiarea: boolean;
  /** Cuantas areas tiene el proyecto en total. */
  cantidadAreas: number;
  /**
   * Id del area cuyo seguimiento muestra la fila, cuando el filtro deja una sola area de un
   * proyecto con varias: ahi la edicion es de ESA area. `null` en el resto de los casos.
   */
  tramoId: string | null;
}

function pausaActivaDe(item: Pick<ResultadoItem, 'pausas'>): { id: string; desde: ISODate } | null {
  const abierta = item.pausas.find((p) => p.hasta === null);
  return abierta === undefined ? null : { id: abierta.id, desde: abierta.desde };
}

function filaDetalle(item: ResultadoItem): Omit<FilaDetalleProyecto, 'areas' | 'esMultiarea' | 'cantidadAreas' | 'tramoId'> {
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
  const cantidadDeAreas = new Map<string, number>();
  for (const i of resultado.items) cantidadDeAreas.set(i.proyectoId, (cantidadDeAreas.get(i.proyectoId) ?? 0) + 1);

  // El filtro de Area/Subarea recorta las areas de cada proyecto; la fila suma solo las que pasan.
  const pasan = resultado.items.filter(
    (i) =>
      pasaAreaSubarea(i.area, i.subarea, filtro) &&
      pasaItem(i, filtro) &&
      (!aplicaPeriodo || pasaSemana(i.fechaInicio, filtro)),
  );
  return [...agruparPorProyecto(pasan).values()]
    .map((grupo) => filaDetalleDeGrupo(grupo, cantidadDeAreas.get(grupo[0]!.proyectoId) ?? 1))
    .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
}

interface SeguimientoDeGrupo {
  horasPresupuestadas: number | null;
  horasConsumidas: number | null;
  porcentajeAvance: number | null;
  horasFinalesEstimadas: number | null;
  eficiencia: number | null;
}

/**
 * Seguimiento de un proyecto sumando sus areas (o de una sola si el filtro deja una):
 *  - presupuestadas y consumidas: la suma;
 *  - avance: el de cada area ponderado por la parte del presupuesto que le toca;
 *  - horas finales estimadas: la suma de las de cada area (la proyeccion de la que la
 *    tiene, o el presupuesto de la que todavia no cargo datos) — son las mismas horas que
 *    usa el motor para repartir capacidad;
 *  - eficiencia: presupuestadas / finales estimadas.
 * Con un solo item da exactamente lo de siempre.
 */
function seguimientoDeGrupo(items: readonly ResultadoItem[]): SeguimientoDeGrupo {
  if (items.length === 1) {
    const i = items[0]!;
    return {
      horasPresupuestadas: i.horasPresupuestadas,
      horasConsumidas: i.horasConsumidas,
      porcentajeAvance: i.porcentajeAvance,
      horasFinalesEstimadas: horasFinalesEstimadas(i),
      eficiencia: eficienciaProyecto(i),
    };
  }
  const presupuestadas = items.reduce((s, i) => s + (i.horasPresupuestadas ?? 0), 0);
  const hayConsumidas = items.some((i) => i.horasConsumidas !== null);
  const hayAvance = items.some((i) => i.porcentajeAvance !== null);
  const hayProyeccion = items.some((i) => horasFinalesEstimadas(i) !== null);
  const finales = hayProyeccion
    ? items.reduce((s, i) => s + (horasFinalesEstimadas(i) ?? i.horasPresupuestadas ?? 0), 0)
    : null;
  return {
    horasPresupuestadas: presupuestadas,
    horasConsumidas: hayConsumidas ? items.reduce((s, i) => s + (i.horasConsumidas ?? 0), 0) : null,
    // Un area que todavia no cargo avance cuenta como 0 %: es lo que se sabe de ella.
    porcentajeAvance:
      hayAvance && presupuestadas > 0
        ? items.reduce((s, i) => s + (i.porcentajeAvance ?? 0) * (i.horasPresupuestadas ?? 0), 0) / presupuestadas
        : null,
    horasFinalesEstimadas: finales,
    eficiencia: finales !== null && finales > 0 ? (presupuestadas / finales) * 100 : null,
  };
}

/** Cumplimiento de la fecha limite de un proyecto con varias areas: cumple si cumplen todas. */
function cumplimientoDeGrupo(grupo: readonly ResultadoItem[]): { cumple: boolean | null; atraso: number | null } {
  const primero = grupo[0]!;
  if (grupo.length === 1 || primero.fechaDeadline === null) {
    return { cumple: primero.cumpleDeadline, atraso: primero.semanasAtraso };
  }
  // Cerrado: la fecha real es una sola para todas las areas.
  if (primero.fechaFinReal !== null) return { cumple: primero.cumpleDeadline, atraso: primero.semanasAtraso };
  const cumple = grupo.every((i) => i.cumpleDeadline === true);
  if (cumple) return { cumple: true, atraso: 0 };
  return {
    cumple: false,
    atraso: grupo.some((i) => i.semanasAtraso === null) ? null : Math.max(...grupo.map((i) => i.semanasAtraso ?? 0)),
  };
}

function filaDetalleDeGrupo(grupo: readonly ResultadoItem[], cantidadAreas: number): FilaDetalleProyecto {
  const primero = grupo[0]!;
  if (primero.tramoId === null) {
    const f = filaDetalle(primero);
    return { ...f, areas: [{ area: f.area, subarea: f.subarea }], esMultiarea: false, cantidadAreas: 1, tramoId: null };
  }
  const seguimiento = seguimientoDeGrupo(grupo);
  const cumplimiento = cumplimientoDeGrupo(grupo);
  const suma = (campo: 'horasTotales' | 'horasAsignadas' | 'horasSinCubrir' | 'horasFaltantesParaDeadline'): number =>
    grupo.reduce((s, i) => s + i[campo], 0);
  return {
    id: primero.proyectoId,
    nombre: primero.nombre,
    numeroPresupuesto: primero.numeroPresupuesto,
    cliente: primero.cliente,
    area: primero.area,
    subarea: primero.subarea,
    estado: estadoDeItem(primero),
    horasTotales: suma('horasTotales'),
    horasAsignadas: suma('horasAsignadas'),
    horasSinCubrir: suma('horasSinCubrir'),
    fechaInicio: primero.fechaInicio,
    fechaDeadline: primero.fechaDeadline,
    fechaFinReal: primero.fechaFinReal,
    fechaFinEstimada: grupo.length === 1 ? primero.fechaFinEstimada : finDeGrupo(grupo),
    cumpleDeadline: cumplimiento.cumple,
    semanasAtraso: cumplimiento.atraso,
    horasFaltantesParaDeadline: suma('horasFaltantesParaDeadline'),
    horasPresupuestadas: seguimiento.horasPresupuestadas,
    porcentajeAvance: seguimiento.porcentajeAvance,
    horasConsumidas: seguimiento.horasConsumidas,
    horasFinalesEstimadas: seguimiento.horasFinalesEstimadas,
    eficiencia: seguimiento.eficiencia,
    porcentajeFacturacion: primero.porcentajeFacturacion,
    facturacionModificadoEn: primero.facturacionModificadoEn,
    pausaActiva: pausaActivaDe(primero),
    areas: grupo.map((i) => ({ area: i.area, subarea: i.subarea })),
    esMultiarea: true,
    cantidadAreas,
    tramoId: grupo.length === 1 ? primero.tramoId : null,
  };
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
  // En un proyecto con varias areas la barra es de la persona en el area que representa.
  const itemIdDe = resolutorDeItemId(datos);

  const pasaColaborador = (id: string, area: string, subarea: string | null): boolean => {
    if (filtro.colaboradorIds.length > 0 && !filtro.colaboradorIds.includes(id)) return false;
    return pasaAreaSubarea(area, subarea, filtro);
  };

  const filas: FilaGantt[] = [];
  for (const asignacion of datos.asignaciones as readonly Asignacion[]) {
    if (asignacion.proyectoId === null) continue; // el Gantt muestra proyectos reales
    const colaborador = colaboradoresPorId.get(asignacion.colaboradorId);
    const item = itemsPorId.get(itemIdDe(asignacion) ?? asignacion.proyectoId);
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
      nombre: nombreVisibleDeItem(item),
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
      lista.push({ itemId: item.id, nombre: nombreVisibleDeItem(item), tipo: item.tipo, horas });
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
        nombre: nombreVisibleDeItem(item),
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
  /** Estado cargado en el panel de datos. Esta lista solo trae las "Activo". */
  estado: string;
  /** Todas las areas de la cotizacion (una sola en las de siempre). */
  areas: Array<{ area: string; subarea: string | null }>;
  /** ID de HubSpot (informativo). */
  idHubspot: string | null;
  /** Fecha en que se cotizo (solo registro). */
  fechaCotizada: ISODate | null;
  /** `true` si está tildada: incorporada al `resultado` recibido. */
  seleccionada: boolean;
  /** `true` si no pasa el filtro de Área / Subárea / período y está en el listado solo porque está tildada. */
  fueraDelFiltro: boolean;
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
 * Cotizaciones disponibles para tildar e incorporar al escenario (sección 14). Solo las
 * "Activo": las Inactivas y las "Proyecto en curso" (ya convertidas en proyecto, sección
 * 13) quedan como historial en Datos. Las convertidas pasaron a ser un proyecto real y ya
 * se cuentan ahí, incluirlas de nuevo las contaría dos veces.
 */
export function filasCotizaciones(
  datos: DatosModelo,
  resultado: ResultadoMotor,
  idsSeleccionadas: readonly string[],
  filtro: FiltroVista,
): FilaCotizacion[] {
  const seleccionadas = new Set(idsSeleccionadas);
  const itemsPorCotizacion = agruparPorProyecto(resultado.items);
  const areasDe = (c: Cotizacion): Array<{ area: string; subarea: string | null }> =>
    (c.tramos?.length ?? 0) >= 2
      ? c.tramos!.map((t) => ({ area: t.area, subarea: t.subarea }))
      : [{ area: c.area, subarea: c.subarea }];
  return (datos.cotizaciones as readonly Cotizacion[])
    .filter(
      (c) =>
        c.proyectoConvertidoId === null &&
        c.estado === ESTADO_COTIZACION_ACTIVO &&
        // Una cotización tildada queda en el listado aunque el filtro de Área, Subárea o período
        // la dejaría afuera (a pedido del usuario, 2026-11-12): si no, la selección parecía
        // perderse y no había forma de verla ni de destildarla.
        (seleccionadas.has(c.id) ||
          // Con varias areas pasa si alguna de ellas pasa el filtro.
          (areasDe(c).some((a) => pasaAreaSubarea(a.area, a.subarea, filtro)) && pasaSemana(c.fechaInicio, filtro))),
    )
    .map((c) => {
      const items = itemsPorCotizacion.get(c.id) ?? [];
      const unico = items.length === 1 ? items[0]! : undefined;
      const cumplimiento = items.length > 1 ? cumplimientoDeGrupo(items) : undefined;
      return {
        id: c.id,
        nombre: c.nombre,
        cliente: c.cliente,
        area: c.area,
        subarea: c.subarea,
        areas: areasDe(c),
        horasTotales: c.horasTotales,
        fechaInicio: c.fechaInicio,
        fechaDeadline: c.fechaDeadline,
        estado: c.estado,
        idHubspot: c.idHubspot ?? null,
        fechaCotizada: c.fechaCotizada ?? null,
        seleccionada: seleccionadas.has(c.id),
        fueraDelFiltro: !(
          areasDe(c).some((a) => pasaAreaSubarea(a.area, a.subarea, filtro)) && pasaSemana(c.fechaInicio, filtro)
        ),
        horasAsignadas: items.length === 0 ? null : items.reduce((s, i) => s + i.horasAsignadas, 0),
        fechaFinEstimada: items.length === 0 ? null : unico !== undefined ? unico.fechaFinEstimada : finDeGrupo(items),
        cumpleDeadline: unico !== undefined ? unico.cumpleDeadline : (cumplimiento?.cumple ?? null),
        semanasAtraso: unico !== undefined ? unico.semanasAtraso : (cumplimiento?.atraso ?? null),
        horasFaltantesParaDeadline:
          items.length === 0 ? null : items.reduce((s, i) => s + i.horasFaltantesParaDeadline, 0),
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
  const conPorProyecto = agruparPorProyecto(resultadoConCotizaciones.items);
  const sinPorProyecto = agruparPorProyecto(
    resultadoSinCotizaciones.items.filter((i) => i.tipo === 'proyecto' && i.fechaFinReal === null),
  );
  return [...sinPorProyecto.values()]
    .map((gruposSin) => {
      const sin = gruposSin[0]!;
      const gruposCon = conPorProyecto.get(sin.proyectoId);
      const finSin = finDeGrupo(gruposSin);
      const finCon = gruposCon === undefined ? null : finDeGrupo(gruposCon);
      return {
        id: sin.proyectoId,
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

// ---------------------------------------------------------------------------
// Pestaña de Cotizaciones: impacto por colaborador (sección 12), alertas de
// sobreasignación (7.2), impacto por área / subárea (16) y déficit (20.3)
//
// Igual que lo de arriba, solo compara dos resultados ya calculados por el motor (el real
// y el que incorpora las cotizaciones tildadas): no hay un cálculo de capacidad,
// ocupación ni fechas propio (sección 24.5).
// ---------------------------------------------------------------------------

/** Tolerancia para decidir que la demanda de una persona cambió entre los dos escenarios. */
const EPS_DEMANDA = 1e-9;

/** Días entre dos lunes consecutivos: sirve para unir semanas seguidas en un solo período. */
const DIAS_ENTRE_SEMANAS = 7;

export interface FilaImpactoColaborador {
  colaboradorId: string;
  colaborador: string;
  area: string;
  subarea: string | null;
  /** Cotizaciones tildadas que le piden horas a esta persona. */
  cotizaciones: string[];
  /** Primera y última semana en que las cotizaciones tildadas le cambian la demanda. */
  desde: SemanaISO;
  hasta: SemanaISO;
  semanas: number;
  /** Ocupación (demanda sobre su capacidad de la semana) en %, solo con proyectos reales. */
  ocupacionRealPromedio: number;
  ocupacionRealPico: number;
  /** Lo mismo, con las cotizaciones tildadas incorporadas. Puede pasar de 100 (sección 7.2). */
  ocupacionConCotizacionPromedio: number;
  ocupacionConCotizacionPico: number;
  /** Semana en que la ocupación con cotización llega a su pico. */
  semanaPico: SemanaISO;
  semanasSobreasignadasReal: number;
  semanasSobreasignadas: number;
  /** `true` si alguna de esas semanas quedaría por encima del 100 % de su capacidad. */
  quedaSobreasignado: boolean;
}

/**
 * Impacto individual de las cotizaciones tildadas sobre cada colaborador nombrado en ellas
 * (sección 12), exacto por persona y no un promedio de área. Para cada persona compara, semana
 * a semana, su demanda real contra su demanda con las cotizaciones incorporadas (la `demanda`
 * que calcula el motor: fracción de su capacidad de esa semana que le piden las asignaciones
 * directas). Se mira solo en las semanas en que la cotización que lo involucra está activa
 * (desde su inicio hasta su fecha estimada de fin) y le cambia la demanda: así un promedio no se
 * diluye con semanas en que la persona no tiene nada que ver con la cotización, ni se cuenta lo
 * que cambia después de que la cotización terminó (cuando otro proyecto absorbe su parte).
 * Quien no cambia en ninguna semana no aparece.
 */
export function impactoPorColaborador(
  resultadoSinCotizaciones: ResultadoMotor,
  resultadoConCotizaciones: ResultadoMotor,
): FilaImpactoColaborador[] {
  const realPorColaborador = new Map(
    resultadoSinCotizaciones.colaboradores.map((c) => [c.id, new Map(c.porSemana.map((s) => [s.semana, s]))]),
  );
  const cotizaciones = new Map(
    resultadoConCotizaciones.items.filter((i) => i.tipo === 'cotizacion').map((i) => [i.id, i]),
  );
  const ultimaSemana = resultadoConCotizaciones.semanas[resultadoConCotizaciones.semanas.length - 1];

  const filas: FilaImpactoColaborador[] = [];
  for (const c of resultadoConCotizaciones.colaboradores) {
    // Cotizaciones tildadas que le piden horas a esta persona, y las semanas en que cada una está activa.
    const involucradas = new Map<string, { desde: SemanaISO; hasta: SemanaISO }>();
    for (const s of c.porSemana) {
      for (const itemId of Object.keys(s.horasPorItem)) {
        const cotizacion = cotizaciones.get(itemId);
        if (cotizacion === undefined || involucradas.has(itemId) || ultimaSemana === undefined) continue;
        involucradas.set(itemId, {
          desde: lunesDe(cotizacion.fechaInicio),
          hasta: cotizacion.fechaFinEstimada === null ? ultimaSemana : lunesDe(cotizacion.fechaFinEstimada),
        });
      }
    }
    if (involucradas.size === 0) continue;
    const vigentes = [...involucradas.values()];

    const real = realPorColaborador.get(c.id);
    const tocadas: Array<{ semana: SemanaISO; real: number; con: number; sobreReal: boolean; sobreCon: boolean }> = [];
    for (const s of c.porSemana) {
      if (!vigentes.some((v) => s.semana >= v.desde && s.semana <= v.hasta)) continue;
      const antes = real?.get(s.semana);
      const demandaReal = antes?.demanda ?? 0;
      if (Math.abs(s.demanda - demandaReal) <= EPS_DEMANDA) continue;
      tocadas.push({
        semana: s.semana,
        real: demandaReal * 100,
        con: s.demanda * 100,
        sobreReal: antes?.sobreasignado ?? false,
        sobreCon: s.sobreasignado,
      });
    }
    if (tocadas.length === 0) continue;
    const nombresDeCotizaciones = new Set([...involucradas.keys()].map((id) => cotizaciones.get(id)!.nombre));

    const promedio = (valores: number[]): number => valores.reduce((t, v) => t + v, 0) / valores.length;
    const pico = tocadas.reduce((mejor, t) => (t.con > mejor.con ? t : mejor), tocadas[0]!);
    filas.push({
      colaboradorId: c.id,
      colaborador: c.nombre,
      area: c.area,
      subarea: c.subarea,
      cotizaciones: [...nombresDeCotizaciones].sort((a, b) => a.localeCompare(b, 'es')),
      desde: tocadas[0]!.semana,
      hasta: tocadas[tocadas.length - 1]!.semana,
      semanas: tocadas.length,
      ocupacionRealPromedio: promedio(tocadas.map((t) => t.real)),
      ocupacionRealPico: Math.max(...tocadas.map((t) => t.real)),
      ocupacionConCotizacionPromedio: promedio(tocadas.map((t) => t.con)),
      ocupacionConCotizacionPico: pico.con,
      semanaPico: pico.semana,
      semanasSobreasignadasReal: tocadas.filter((t) => t.sobreReal).length,
      semanasSobreasignadas: tocadas.filter((t) => t.sobreCon).length,
      quedaSobreasignado: tocadas.some((t) => t.sobreCon),
    });
  }

  return filas.sort(
    (a, b) =>
      Number(b.quedaSobreasignado) - Number(a.quedaSobreasignado) ||
      b.ocupacionConCotizacionPico - a.ocupacionConCotizacionPico ||
      a.colaborador.localeCompare(b.colaborador, 'es'),
  );
}

/** Semanas seguidas de sobreasignación de una persona, para mostrarlas como un solo período. */
export interface PeriodoSobreasignacion {
  desde: SemanaISO;
  hasta: SemanaISO;
  semanas: number;
  /** Ocupación pedida en la semana más cargada del período, en %. Puede pasar de 100. */
  picoPorcentaje: number;
  picoExcesoPuntos: number;
  semanaPico: SemanaISO;
  /** Lo que compite por la persona en esa semana pico. */
  items: AlertaSobreasignacion['items'];
}

export interface AlertaColaborador {
  colaboradorId: string;
  nombre: string;
  area: string;
  subarea: string | null;
  semanasSobreasignadas: number;
  picoPorcentaje: number;
  picoExcesoPuntos: number;
  periodos: PeriodoSobreasignacion[];
}

export interface AlertasSobreasignacion {
  /** Semanas en que alguna cotización tildada compite por la persona: lo que provoca incorporarlas. */
  porCotizacion: AlertaColaborador[];
  /** Semanas que ya estaban sobreasignadas con solo proyectos reales: no dependen de la selección. */
  yaExistentes: AlertaColaborador[];
}

/**
 * Agrupa por persona las alertas de sobreasignación (sección 7.2) que calculó el motor, en vez
 * de dejar una fila por semana: cada persona con sus períodos de semanas seguidas, el pico y lo
 * que compite por ella. No oculta ni recorta ninguna: cada semana sobreasignada queda en
 * exactamente un período. Separa las que involucran a una cotización de las que ya existían sin
 * ninguna (esas no las provoca la selección, pero tampoco se esconden).
 */
export function alertasPorColaborador(resultado: ResultadoMotor): AlertasSobreasignacion {
  const colaboradores = new Map(resultado.colaboradores.map((c) => [c.id, c]));

  const agrupar = (alertas: readonly AlertaSobreasignacion[]): AlertaColaborador[] => {
    const porPersona = new Map<string, AlertaSobreasignacion[]>();
    for (const a of alertas) {
      const lista = porPersona.get(a.colaboradorId);
      if (lista === undefined) porPersona.set(a.colaboradorId, [a]);
      else lista.push(a);
    }

    const filas: AlertaColaborador[] = [];
    for (const [colaboradorId, delaPersona] of porPersona) {
      const ordenadas = [...delaPersona].sort((a, b) => a.semana.localeCompare(b.semana));
      const periodos: PeriodoSobreasignacion[] = [];
      let grupo: AlertaSobreasignacion[] = [];
      const cerrar = (): void => {
        if (grupo.length === 0) return;
        const pico = grupo.reduce((mejor, a) => (a.porcentaje > mejor.porcentaje ? a : mejor), grupo[0]!);
        periodos.push({
          desde: grupo[0]!.semana,
          hasta: grupo[grupo.length - 1]!.semana,
          semanas: grupo.length,
          picoPorcentaje: pico.porcentaje,
          picoExcesoPuntos: pico.excesoPuntos,
          semanaPico: pico.semana,
          items: pico.items,
        });
        grupo = [];
      };
      for (const a of ordenadas) {
        const ultima = grupo[grupo.length - 1];
        if (ultima !== undefined && diferenciaEnDias(ultima.semana, a.semana) !== DIAS_ENTRE_SEMANAS) cerrar();
        grupo.push(a);
      }
      cerrar();

      const persona = colaboradores.get(colaboradorId);
      const pico = periodos.reduce((mejor, p) => (p.picoPorcentaje > mejor.picoPorcentaje ? p : mejor), periodos[0]!);
      filas.push({
        colaboradorId,
        nombre: ordenadas[0]!.nombre,
        area: persona?.area ?? '',
        subarea: persona?.subarea ?? null,
        semanasSobreasignadas: ordenadas.length,
        picoPorcentaje: pico.picoPorcentaje,
        picoExcesoPuntos: pico.picoExcesoPuntos,
        periodos,
      });
    }
    return filas.sort((a, b) => b.picoPorcentaje - a.picoPorcentaje || a.nombre.localeCompare(b.nombre, 'es'));
  };

  const involucraCotizacion = (a: AlertaSobreasignacion): boolean => a.items.some((i) => i.tipo === 'cotizacion');
  return {
    porCotizacion: agrupar(resultado.alertasSobreasignacion.filter(involucraCotizacion)),
    yaExistentes: agrupar(resultado.alertasSobreasignacion.filter((a) => !involucraCotizacion(a))),
  };
}

/**
 * Avisos del motor que aparecen por incorporar las cotizaciones: los del escenario con
 * cotización menos los que ya salían en el real (se descuenta uno por uno, no por texto, por si
 * un mismo aviso se repite).
 */
export function avisosNuevos(
  resultadoSinCotizaciones: ResultadoMotor,
  resultadoConCotizaciones: ResultadoMotor,
): string[] {
  const yaExistentes = new Map<string, number>();
  for (const a of resultadoSinCotizaciones.avisos) yaExistentes.set(a, (yaExistentes.get(a) ?? 0) + 1);
  return resultadoConCotizaciones.avisos.filter((a) => {
    const restantes = yaExistentes.get(a) ?? 0;
    if (restantes <= 0) return true;
    yaExistentes.set(a, restantes - 1);
    return false;
  });
}

export interface DeficitCotizaciones {
  /** Horas de las cotizaciones tildadas, sumando todas sus áreas. */
  horasPedidas: number;
  /** Las que el motor llega a repartirles dentro del horizonte calculado. */
  horasCubiertas: number;
  /**
   * Las que no llegan a cubrirse dentro del horizonte calculado: es la capacidad que habría
   * que sumar para absorberlas (déficit, sección 16, "horas extra necesarias" de 20.3).
   */
  horasSinCubrir: number;
  /** Horas que faltarían para llegar a la fecha límite de cada cotización (suma de todas). */
  horasFaltantesParaDeadline: number;
}

/** Déficit de las cotizaciones tildadas: lo que ya calculó el motor en cada una, sumado. */
export function deficitDeCotizaciones(resultadoConCotizaciones: ResultadoMotor): DeficitCotizaciones {
  const items = resultadoConCotizaciones.items.filter((i) => i.tipo === 'cotizacion');
  const suma = (f: (i: ResultadoItem) => number): number => items.reduce((t, i) => t + f(i), 0);
  return {
    horasPedidas: suma((i) => i.horasTotales),
    horasCubiertas: suma((i) => i.horasAsignadas),
    horasSinCubrir: suma((i) => i.horasSinCubrir),
    horasFaltantesParaDeadline: suma((i) => i.horasFaltantesParaDeadline),
  };
}

export interface PeriodoDeCotizaciones {
  desde: SemanaISO;
  hasta: SemanaISO;
}

/**
 * Semanas en que están activas las cotizaciones tildadas: desde el inicio de la primera hasta la
 * semana en que termina la última (fecha estimada de fin del motor). Si alguna no llega a
 * terminar dentro del horizonte, hasta la última semana calculada. `null` sin cotizaciones.
 */
export function periodoDeCotizaciones(resultadoConCotizaciones: ResultadoMotor): PeriodoDeCotizaciones | null {
  const items = resultadoConCotizaciones.items.filter((i) => i.tipo === 'cotizacion');
  const ultimaSemana = resultadoConCotizaciones.semanas[resultadoConCotizaciones.semanas.length - 1];
  if (items.length === 0 || ultimaSemana === undefined) return null;
  const desde = lunesDe(items.reduce((min, i) => (i.fechaInicio < min ? i.fechaInicio : min), items[0]!.fechaInicio));
  let hasta: SemanaISO = desde;
  for (const i of items) {
    const fin = i.fechaFinEstimada === null ? ultimaSemana : lunesDe(i.fechaFinEstimada);
    if (fin > hasta) hasta = fin;
  }
  return { desde, hasta };
}

export interface FilaImpactoArea {
  area: string;
  subarea: string | null;
  /** Capacidad efectiva de las personas del área / subárea en el período de las cotizaciones. */
  capacidadTotal: number;
  horasOcupadasReales: number;
  horasOcupadasConCotizacion: number;
  /** De las ocupadas con cotización, las que son de las cotizaciones tildadas. */
  horasDeCotizacion: number;
  horasLibresConCotizacion: number;
  /** Horas de las cotizaciones tildadas que son de esta área / subárea (la parte que le toca). */
  horasPedidas: number;
  /** De esas, las que no llegan a cubrirse dentro del horizonte: el déficit del área. */
  horasSinCubrir: number;
}

interface UnidadDeArea {
  area: string;
  subarea: string | null;
  /**
   * `area`: abarca a toda el área (parte de una cotización que es del área sin subárea).
   * `exacto`: solo esa subárea (o, con subárea nula, las personas del área sin subárea).
   */
  alcance: 'area' | 'exacto';
}

/**
 * Impacto de las cotizaciones tildadas por área / subárea (sección 16, sección 8 a nivel
 * agregado): capacidad, ocupadas reales, ocupadas con cotización, libres con cotización y horas
 * que faltarían, siempre con `resumenSemanal` filtrado por esa área sobre el resultado del motor
 * y en el período en que las cotizaciones están activas. "Afectada" es el área de cada parte de
 * una cotización, más las áreas de las personas que le aportan horas (por asignación directa o
 * por el pool, D12), aunque la cotización sea de otra área.
 */
export function impactoPorArea(
  resultadoSinCotizaciones: ResultadoMotor,
  resultadoConCotizaciones: ResultadoMotor,
): FilaImpactoArea[] {
  const periodo = periodoDeCotizaciones(resultadoConCotizaciones);
  if (periodo === null) return [];
  const cotizaciones = resultadoConCotizaciones.items.filter((i) => i.tipo === 'cotizacion');
  const idsCotizaciones = new Set(cotizaciones.map((i) => i.id));

  const unidades = new Map<string, UnidadDeArea>();
  const cubierta = (area: string, subarea: string | null): boolean =>
    [...unidades.values()].some((u) => u.area === area && (u.alcance === 'area' || u.subarea === subarea));
  const agregar = (unidad: UnidadDeArea): void => {
    const clave = claveSubarea(unidad.area, unidad.subarea);
    if (!unidades.has(clave)) unidades.set(clave, unidad);
  };

  for (const i of cotizaciones) {
    agregar({ area: i.area, subarea: i.subarea, alcance: i.subarea === null ? 'area' : 'exacto' });
  }
  for (const c of resultadoConCotizaciones.colaboradores) {
    const aporta = c.porSemana.some((s) => Object.keys(s.horasPorItem).some((id) => idsCotizaciones.has(id)));
    if (aporta && !cubierta(c.area, c.subarea)) agregar({ area: c.area, subarea: c.subarea, alcance: 'exacto' });
  }
  for (const i of cotizaciones) {
    for (const s of i.porSemana as SemanaDeItem[]) {
      for (const [clavePool, horas] of Object.entries(s.horasPoolPorOrigen)) {
        if (horas <= 0) continue;
        const origen = partesDeClavePool(clavePool);
        if (!cubierta(origen.area, origen.subarea)) agregar({ ...origen, alcance: 'exacto' });
      }
    }
  }

  return [...unidades.values()]
    .map((u): FilaImpactoArea => {
      const filtro: FiltroVista = {
        ...FILTRO_VACIO,
        areas: u.alcance === 'area' ? [u.area] : [],
        subareas: u.alcance === 'area' ? [] : [claveSubarea(u.area, u.subarea)],
        desde: periodo.desde,
        hasta: periodo.hasta,
      };
      const real = resumenSemanal(resultadoSinCotizaciones, filtro, 0);
      const con = resumenSemanal(resultadoConCotizaciones, filtro, 0);
      const suyas = cotizaciones.filter((i) => i.area === u.area && i.subarea === u.subarea);
      return {
        area: u.area,
        subarea: u.subarea,
        capacidadTotal: con.kpis.capacidadTotal,
        horasOcupadasReales: real.kpis.horasOcupadas,
        horasOcupadasConCotizacion: con.kpis.horasOcupadas,
        horasDeCotizacion: con.semanas.reduce((t, s) => t + s.horasCotizaciones, 0),
        horasLibresConCotizacion: con.kpis.horasPorVender,
        horasPedidas: suyas.reduce((t, i) => t + i.horasTotales, 0),
        horasSinCubrir: suyas.reduce((t, i) => t + i.horasSinCubrir, 0),
      };
    })
    .sort((a, b) => a.area.localeCompare(b.area, 'es') || (a.subarea ?? '').localeCompare(b.subarea ?? '', 'es'));
}

// ---------------------------------------------------------------------------
// Factor estacional auditable (secciones 9 y 20.2)
// ---------------------------------------------------------------------------

export interface FilaAuditoriaFactor {
  area: string;
  subarea: string | null;
  numeroTrimestre: number;
  /** Factor que se aplica a las semanas futuras de ese trimestre (1 = 100 %). */
  factor: number;
  /** Semanas de historia que respaldan el factor (`n`). 0 = todavía sin historia. */
  semanasDeHistoria: number;
  horasBase: number;
  horasNetas: number;
  primeraSemana: SemanaISO | null;
  ultimaSemana: SemanaISO | null;
  /**
   * `true` si esa subárea todavía no tiene historia propia en ese trimestre y el motor aplica
   * el factor del área (o el neutro, si el área tampoco la tiene).
   */
  usaFactorDelArea: boolean;
}

/**
 * Tabla auditable del factor estacional (sección 9): por área / subárea y trimestre fiscal, el
 * factor que calculó el motor y la base histórica con la que lo calculó (semanas, horas base
 * y horas netas). Cada área / subárea figura con sus cuatro trimestres: donde todavía no hay
 * historia se ve explícito (0 semanas, factor neutro o el del área) en vez de quedar sin fila.
 * No recalcula nada: toma lo que dejó el motor (sección 24.5).
 */
export function auditoriaFactorEstacional(resultado: ResultadoMotor, filtro: FiltroVista): FilaAuditoriaFactor[] {
  const calculados = tablaFactoresEstacionales(resultado, filtro);
  const delArea = new Map(
    resultado.factoresEstacionales
      .filter((f) => !f.esTotalEmpresa && f.subarea === null)
      .map((f) => [`${f.area}|${f.numeroTrimestre}`, f] as const),
  );

  const unidades = new Map<string, { area: string; subarea: string | null }>();
  for (const f of calculados) unidades.set(claveSubarea(f.area, f.subarea), { area: f.area, subarea: f.subarea });

  const filas: FilaAuditoriaFactor[] = [];
  for (const u of unidades.values()) {
    for (const numeroTrimestre of [1, 2, 3, 4]) {
      const f = calculados.find(
        (x) => x.area === u.area && x.subarea === u.subarea && x.numeroTrimestre === numeroTrimestre,
      );
      if (f !== undefined) {
        filas.push({
          area: f.area,
          subarea: f.subarea,
          numeroTrimestre,
          factor: f.factor,
          semanasDeHistoria: f.n,
          horasBase: f.horasBaseHistoricas,
          horasNetas: f.horasNetasHistoricas,
          primeraSemana: f.semanasUsadas[0] ?? null,
          ultimaSemana: f.semanasUsadas[f.semanasUsadas.length - 1] ?? null,
          usaFactorDelArea: false,
        });
        continue;
      }
      // Sin historia propia: una subárea hereda el factor de su área; un área, el neutro.
      const heredado = u.subarea === null ? undefined : delArea.get(`${u.area}|${numeroTrimestre}`);
      filas.push({
        area: u.area,
        subarea: u.subarea,
        numeroTrimestre,
        factor: heredado?.factor ?? FACTOR_NEUTRO,
        semanasDeHistoria: 0,
        horasBase: 0,
        horasNetas: 0,
        primeraSemana: null,
        ultimaSemana: null,
        usaFactorDelArea: u.subarea !== null,
      });
    }
  }
  return filas.sort(
    (a, b) =>
      a.area.localeCompare(b.area, 'es') ||
      (a.subarea ?? '').localeCompare(b.subarea ?? '', 'es') ||
      a.numeroTrimestre - b.numeroTrimestre,
  );
}

