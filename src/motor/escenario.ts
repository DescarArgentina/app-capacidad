/**
 * Capa que arma la lista de items y asignaciones a considerar (sección 4).
 *
 * Es la única pieza que sabe de la diferencia entre un proyecto confirmado y una
 * cotización. El motor de cálculo que viene después no distingue: recibe una lista
 * homogénea de items planificables y los procesa todos con la misma lógica. Así hay
 * un solo algoritmo de cálculo, no uno "para cotizaciones".
 */

import type { Asignacion, Cotizacion, DatosModelo, ISODate, Proyecto } from './tipos';

export type TipoItem = 'proyecto' | 'cotizacion';

/** Un proyecto confirmado o una cotización, vistos con la misma forma por el motor. */
export interface ItemPlanificable {
  id: string;
  tipo: TipoItem;
  nombre: string;
  numeroPresupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  /** Solo proyectos confirmados terminados. Cierra la ventana de consumo (D20). */
  fechaFinReal: ISODate | null;
  /** Ya normalizado: vacío o cero se convierte en 1 (D11). */
  pesoPrioridad: number;
  /** `true` si el peso venía vacío o en cero y se normalizó a 1. */
  pesoPrioridadNormalizada: boolean;
}

export interface Escenario {
  items: ItemPlanificable[];
  /** Asignaciones directas de los items incluidos (confirmadas y potenciales). */
  asignaciones: Asignacion[];
  /** Ids de las cotizaciones incorporadas. Vacío = escenario sin cotizaciones. */
  cotizacionesIncluidas: string[];
}

/** D11: peso de prioridad vacío o en cero se trata como 1 (peso neutro). */
function normalizarPrioridad(peso: number | null): { valor: number; normalizada: boolean } {
  if (peso === null || peso === 0) return { valor: 1, normalizada: true };
  return { valor: peso, normalizada: false };
}

function itemDeProyecto(p: Proyecto): ItemPlanificable {
  const prioridad = normalizarPrioridad(p.pesoPrioridad);
  return {
    id: p.id,
    tipo: 'proyecto',
    nombre: p.nombre,
    numeroPresupuesto: p.numeroPresupuesto,
    cliente: p.cliente,
    area: p.area,
    subarea: p.subarea,
    horasTotales: p.horasTotales,
    fechaInicio: p.fechaInicio,
    fechaDeadline: p.fechaDeadline,
    fechaFinReal: p.fechaFinReal,
    pesoPrioridad: prioridad.valor,
    pesoPrioridadNormalizada: prioridad.normalizada,
  };
}

function itemDeCotizacion(c: Cotizacion): ItemPlanificable {
  const prioridad = normalizarPrioridad(c.pesoPrioridad);
  return {
    id: c.id,
    tipo: 'cotizacion',
    nombre: c.nombre,
    numeroPresupuesto: c.numeroPresupuesto,
    cliente: c.cliente,
    area: c.area,
    subarea: c.subarea,
    horasTotales: c.horasTotales,
    fechaInicio: c.fechaInicio,
    fechaDeadline: c.fechaDeadline,
    fechaFinReal: null,
    pesoPrioridad: prioridad.valor,
    pesoPrioridadNormalizada: prioridad.normalizada,
  };
}

/**
 * Arma el escenario a calcular.
 *
 * Con `cotizacionesIncluidas` vacío el escenario es exactamente el modelo original:
 * proyectos confirmados + asignaciones confirmadas. Ese es el "modo real" de la
 * sección 4, y la prueba de consistencia de la sección 24.3 verifica que pedirle al
 * motor un escenario con cotización sin ninguna cotización seleccionada dé el mismo
 * resultado, número por número.
 *
 * Las cotizaciones ya convertidas en proyecto se excluyen siempre: sus horas ya viven
 * en el proyecto confirmado y contarlas de nuevo sería duplicarlas.
 */
export function armarEscenario(
  datos: DatosModelo,
  cotizacionesIncluidas: readonly string[] = [],
): Escenario {
  const items = datos.proyectos.map(itemDeProyecto);
  const asignaciones: Asignacion[] = [...datos.asignaciones];

  const seleccionadas = new Set(cotizacionesIncluidas);
  const incluidas: string[] = [];

  for (const c of datos.cotizaciones) {
    if (!seleccionadas.has(c.id)) continue;
    if (c.proyectoConvertidoId !== null) continue; // ya vive como proyecto confirmado
    items.push(itemDeCotizacion(c));
    incluidas.push(c.id);
    for (const a of datos.asignacionesCotizacion) {
      if (a.cotizacionId === c.id) asignaciones.push(a);
    }
  }

  return { items, asignaciones, cotizacionesIncluidas: incluidas };
}

/** Clave del pool al que pertenece un item o un colaborador (sección 8). */
export function claveSubarea(area: string, subarea: string): string {
  return `${area}||${subarea}`;
}

export function claveArea(area: string): string {
  return area;
}
