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
import { partesDeClavePool, type ResultadoMotor, type SemanaDeItem } from './motor';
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
  horasProyectos: number;
  horasCotizaciones: number;
  horasOcupadas: number;
  horasLibres: number;
  /** Umbral de la semana: porcentaje aplicado a la capacidad TOTAL, sin restar lo ocupado. */
  puntoEquilibrioHoras: number;
  /** `true` si las horas ocupadas quedan por debajo del umbral de esa semana. */
  bajoEquilibrio: boolean;
  /** Cuánto falta de horas ocupadas para llegar al umbral. 0 si ya se supera. */
  horasFaltantesParaEquilibrio: number;
}

export interface KpisResumen {
  /** Capacidad total del período filtrado. */
  capacidadTotal: number;
  horasOcupadas: number;
  /** Capacidad no ocupada: son las horas por vender para llenar la capacidad. */
  horasPorVender: number;
  porcentajeOcupacion: number;
  /** Suma de los umbrales semanales del período. */
  puntoEquilibrioHoras: number;
  /** Semanas del período que quedan por debajo del umbral. */
  semanasBajoEquilibrio: number;
  semanasConsideradas: number;
}

export interface ResumenSemanal {
  semanaActual: SemanaISO;
  puntoEquilibrioPorcentaje: number;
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
  puntoEquilibrioPorcentaje: number,
): ResumenSemanal {
  const semanas = resultado.semanas.filter((s) => pasaSemana(s, filtro));
  const indice = new Map(semanas.map((s, i) => [s, i]));

  const capacidad = new Array<number>(semanas.length).fill(0);
  const horasProyectos = new Array<number>(semanas.length).fill(0);
  const horasCotizaciones = new Array<number>(semanas.length).fill(0);

  // ---- Capacidad: personas que pasan el filtro de Área / Subárea
  for (const colaborador of resultado.colaboradores) {
    if (!pasaAreaSubarea(colaborador.area, colaborador.subarea, filtro)) continue;
    for (const s of colaborador.porSemana) {
      const i = indice.get(s.semana);
      if (i === undefined) continue;
      capacidad[i]! += s.capacidad.horasEfectivas;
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

  const factor = Math.max(0, puntoEquilibrioPorcentaje) / 100;
  const filas: SemanaResumen[] = semanas.map((semana, i) => {
    const capacidadTotal = capacidad[i]!;
    const proyectos = horasProyectos[i]!;
    const cotizaciones = horasCotizaciones[i]!;
    const ocupadas = proyectos + cotizaciones;
    // El umbral se calcula sobre la capacidad TOTAL de la semana, sin descontar lo
    // ocupado (D22, confirmado por el usuario).
    const umbral = capacidadTotal * factor;
    return {
      semana,
      esFutura: diferenciaEnDias(resultado.semanaActual, semana) > 0,
      esSemanaActual: semana === resultado.semanaActual,
      capacidadTotal,
      horasProyectos: proyectos,
      horasCotizaciones: cotizaciones,
      horasOcupadas: ocupadas,
      horasLibres: Math.max(0, capacidadTotal - ocupadas),
      puntoEquilibrioHoras: umbral,
      bajoEquilibrio: ocupadas < umbral,
      horasFaltantesParaEquilibrio: Math.max(0, umbral - ocupadas),
    };
  });

  const suma = (f: (s: SemanaResumen) => number): number => filas.reduce((t, s) => t + f(s), 0);
  const capacidadTotal = suma((s) => s.capacidadTotal);
  const ocupadas = suma((s) => s.horasOcupadas);

  return {
    semanaActual: resultado.semanaActual,
    puntoEquilibrioPorcentaje,
    semanas: filas,
    kpis: {
      capacidadTotal,
      horasOcupadas: ocupadas,
      horasPorVender: Math.max(0, capacidadTotal - ocupadas),
      porcentajeOcupacion: capacidadTotal <= 0 ? 0 : (ocupadas / capacidadTotal) * 100,
      puntoEquilibrioHoras: suma((s) => s.puntoEquilibrioHoras),
      semanasBajoEquilibrio: filas.filter((s) => s.bajoEquilibrio).length,
      semanasConsideradas: filas.length,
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
