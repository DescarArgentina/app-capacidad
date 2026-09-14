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

import { diferenciaEnDias } from './calendario';
import { partesDeClavePool, type ResultadoItem, type ResultadoMotor, type SemanaDeItem } from './motor';
import type { FactorEstacional } from './estacional';
import type { SemanaISO } from './tipos';

/** Estado de un item a los efectos de los filtros de la sección 20.1. */
export type EstadoItemVista = 'en curso' | 'terminado' | 'cotizacion';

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
  items: Array<OpcionFiltro & { estado: EstadoItemVista; area: string; subarea: string | null }>;
}

// ---------------------------------------------------------------------------
// Coincidencia con el filtro
// ---------------------------------------------------------------------------

export function claveSubarea(area: string, subarea: string | null): string {
  return `${area}||${subarea ?? ''}`;
}

function pasaAreaSubarea(area: string, subarea: string | null, filtro: FiltroVista): boolean {
  if (filtro.areas.length > 0 && !filtro.areas.includes(area)) return false;
  if (filtro.subareas.length > 0 && !filtro.subareas.includes(claveSubarea(area, subarea))) {
    return false;
  }
  return true;
}

export function estadoDeItem(item: {
  tipo: 'proyecto' | 'cotizacion';
  fechaFinReal: string | null;
}): EstadoItemVista {
  if (item.tipo === 'cotizacion') return 'cotizacion';
  return item.fechaFinReal === null ? 'en curso' : 'terminado';
}

function pasaItem(
  item: { id: string; tipo: 'proyecto' | 'cotizacion'; fechaFinReal: string | null },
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
  const horasProyectos = new Array<number>(semanas.length).fill(0);
  const horasCotizaciones = new Array<number>(semanas.length).fill(0);

  // ---- Capacidad: la filtrada y la total, porque el objetivo se prorratea entre las dos
  for (const colaborador of resultado.colaboradores) {
    const pasa = pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro);
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      capacidadSinFiltro[i]! += s.capacidad.horasEfectivas;
      if (pasa) capacidad[i]! += s.capacidad.horasEfectivas;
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

    // Objetivo global prorrateado a la capacidad de lo filtrado sobre el total
    // (D22 revisada). Sin filtro de personas la proporcion es 1 y el objetivo queda
    // exactamente en el valor tipeado.
    const proporcion = !recortaPersonas ? 1 : sinFiltro <= 0 ? 0 : capacidadTotal / sinFiltro;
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
        etiqueta: i.nombre,
        estado: estadoDeItem(i),
        area: i.area,
        subarea: i.subarea,
      }))
      .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')),
  };
}

// ---------------------------------------------------------------------------
// Detalle por proyecto (vista 20.2)
// ---------------------------------------------------------------------------

export interface FilaDetalleProyecto {
  id: string;
  nombre: string;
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
}

function filaDetalle(item: ResultadoItem): FilaDetalleProyecto {
  return {
    id: item.id,
    nombre: item.nombre,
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
  return resultado.items
    // El recorte "Desde/Hasta" de esta vista es por período: se queda con los
    // proyectos cuya fecha de inicio cae dentro del rango (no por semana calculada,
    // como en el resumen semanal).
    .filter(
      (i) => pasaAreaSubarea(i.area, i.subarea, filtro) && pasaItem(i, filtro) && pasaSemana(i.fechaInicio, filtro),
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
    .filter((f) => pasaAreaSubarea(f.area, f.subarea, filtro))
    .sort(
      (a, b) =>
        a.area.localeCompare(b.area, 'es') ||
        (a.subarea ?? '').localeCompare(b.subarea ?? '', 'es') ||
        a.numeroTrimestre - b.numeroTrimestre,
    );
}
