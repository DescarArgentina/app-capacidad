/**
 * Capa que arma la lista de items y asignaciones a considerar (sección 4).
 *
 * Es la única pieza que sabe de la diferencia entre un proyecto confirmado y una
 * cotización. El motor de cálculo que viene después no distingue: recibe una lista
 * homogénea de items planificables y los procesa todos con la misma lógica. Así hay
 * un solo algoritmo de cálculo, no uno "para cotizaciones".
 */

import type { Asignacion, Cotizacion, DatosModelo, ISODate, Pausa, Proyecto } from './tipos';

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
  /** Seguimiento manual de avance (solo proyectos; `null` en cotizaciones). No participa
   *  de ningún cálculo del motor — ver comentario en `Proyecto`. */
  horasPresupuestadas: number | null;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
  /** Facturacion (solo proyectos; `null` en cotizaciones, igual que el resto del
   *  seguimiento manual). No participa de ningun calculo del motor. */
  porcentajeFacturacion: number | null;
  facturacionModificadoEn: string | null;
  /** Historial de pausas (D32; solo proyectos, siempre vacio en cotizaciones). */
  pausas: readonly Pausa[];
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

/**
 * Hs Finales Estimadas (seguimiento manual de avance, independiente de las
 * asignaciones): horasConsumidas x100/porcentajeAvance. Requiere las dos; si falta
 * alguna, no hay con que proyectar (`null`, no una division por cero).
 */
function horasFinalesEstimadasDe(p: Pick<Proyecto, 'horasConsumidas' | 'porcentajeAvance'>): number | null {
  if (p.horasConsumidas === null || p.porcentajeAvance === null || p.porcentajeAvance <= 0) return null;
  return (p.horasConsumidas * 100) / p.porcentajeAvance;
}

function itemDeProyecto(p: Proyecto): ItemPlanificable {
  const prioridad = normalizarPrioridad(p.pesoPrioridad);
  // El motor reparte capacidad contra esta cifra (D12, D18, D20, fecha estimada de
  // fin...): mientras no haya avance Y horas consumidas cargados, sigue siendo el
  // presupuesto tipeado. En cuanto ambos existen, pasa a ser la proyeccion real de
  // "Hs Finales Estimadas" en vez del presupuesto original (decision explicita del
  // usuario: el seguimiento de avance reemplaza el presupuesto como base de calculo).
  const horasTotalesEfectivas = horasFinalesEstimadasDe(p) ?? p.horasPresupuestadas;
  return {
    id: p.id,
    tipo: 'proyecto',
    nombre: p.nombre,
    numeroPresupuesto: p.numeroPresupuesto,
    cliente: p.cliente,
    area: p.area,
    subarea: p.subarea,
    horasTotales: horasTotalesEfectivas,
    fechaInicio: p.fechaInicio,
    fechaDeadline: p.fechaDeadline,
    fechaFinReal: p.fechaFinReal,
    pesoPrioridad: prioridad.valor,
    pesoPrioridadNormalizada: prioridad.normalizada,
    horasPresupuestadas: p.horasPresupuestadas,
    porcentajeAvance: p.porcentajeAvance,
    horasConsumidas: p.horasConsumidas,
    porcentajeFacturacion: p.porcentajeFacturacion,
    facturacionModificadoEn: p.facturacionModificadoEn,
    pausas: p.pausas,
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
    horasPresupuestadas: null,
    porcentajeAvance: null,
    horasConsumidas: null,
    porcentajeFacturacion: null,
    facturacionModificadoEn: null,
    pausas: [],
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
