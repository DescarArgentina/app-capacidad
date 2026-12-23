/**
 * Capa que arma la lista de items y asignaciones a considerar (sección 4).
 *
 * Es la única pieza que sabe de la diferencia entre un proyecto confirmado y una
 * cotización. El motor de cálculo que viene después no distingue: recibe una lista
 * homogénea de items planificables y los procesa todos con la misma lógica. Así hay
 * un solo algoritmo de cálculo, no uno "para cotizaciones".
 */

import type {
  Asignacion,
  Colaborador,
  Cotizacion,
  DatosModelo,
  ISODate,
  Pausa,
  Proyecto,
} from './tipos';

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
  /**
   * Id del proyecto o cotizacion al que pertenece. Es igual a `id` salvo cuando el
   * proyecto tiene varias areas: ahi cada area es un item propio (con su pool, sus horas
   * y su fecha de fin) y todos comparten este id.
   */
  proyectoId: string;
  /** Horas totales (efectivas) del proyecto o cotizacion completo, sumando todas sus areas. */
  horasTotalesProyecto: number;
  /** Id del area (tramo) si es una de varias; `null` en un proyecto de una sola area. */
  tramoId: string | null;
}

/** Id del item que representa a una de las areas de un proyecto o cotizacion con varias. */
export function idDeTramo(padreId: string, tramoId: string): string {
  return `${padreId}#${tramoId}`;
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
export function horasFinalesEstimadasDe(p: Pick<Proyecto, 'horasConsumidas' | 'porcentajeAvance'>): number | null {
  // El dato solo vale si las dos cifras son distintas de cero: con alguna en cero se toman las presupuestadas (D65).
  if (p.horasConsumidas === null || p.porcentajeAvance === null || p.porcentajeAvance <= 0 || p.horasConsumidas <= 0) {
    return null;
  }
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
    proyectoId: p.id,
    horasTotalesProyecto: horasTotalesEfectivas,
    tramoId: null,
  };
}

/**
 * Un item por proyecto, o uno por cada area si el proyecto tiene varias. Las horas que
 * usa el motor en cada area son las suyas: la proyeccion de ESA area si tiene horas
 * consumidas y avance cargados, o su presupuesto mientras no.
 */
function itemsDeProyecto(p: Proyecto): ItemPlanificable[] {
  const tramos = p.tramos ?? [];
  const base = itemDeProyecto(p);
  if (tramos.length < 2) return [base];
  const efectivas = tramos.map((t) => horasFinalesEstimadasDe(t) ?? t.horasPresupuestadas);
  const total = efectivas.reduce((s, h) => s + h, 0);
  return tramos.map((t, i) => ({
    ...base,
    id: idDeTramo(p.id, t.id),
    area: t.area,
    subarea: t.subarea,
    horasTotales: efectivas[i]!,
    horasPresupuestadas: t.horasPresupuestadas,
    porcentajeAvance: t.porcentajeAvance,
    horasConsumidas: t.horasConsumidas,
    horasTotalesProyecto: total,
    tramoId: t.id,
  }));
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
    proyectoId: c.id,
    horasTotalesProyecto: c.horasTotales,
    tramoId: null,
  };
}

function itemsDeCotizacion(c: Cotizacion): ItemPlanificable[] {
  const tramos = c.tramos ?? [];
  const base = itemDeCotizacion(c);
  if (tramos.length < 2) return [base];
  return tramos.map((t) => ({
    ...base,
    id: idDeTramo(c.id, t.id),
    area: t.area,
    subarea: t.subarea,
    horasTotales: t.horasTotales,
    tramoId: t.id,
  }));
}

/**
 * Area (tramo) a la que aporta una asignacion cuando el proyecto o cotizacion tiene
 * varias: la que la asignacion dice representar, o si no el area de la persona, o si
 * tampoco coincide ninguna, la primera. La carga de la asignacion exige elegirla en ese
 * caso, asi que el ultimo recurso solo cubre datos viejos.
 */
export function elegirTramo<T extends { id: string; area: string; subarea: string | null }>(
  tramos: readonly T[],
  asignacion: Pick<Asignacion, 'areaRepresentada' | 'subareaRepresentada'>,
  colaborador: Pick<Colaborador, 'area' | 'subarea'> | undefined,
): T {
  const coincide = (area: string | null | undefined, subarea: string | null | undefined): T | undefined => {
    if (area === null || area === undefined || area === '') return undefined;
    return tramos.find((t) => t.area === area && t.subarea === (subarea ?? null)) ?? tramos.find((t) => t.area === area);
  };
  return (
    coincide(asignacion.areaRepresentada, asignacion.subareaRepresentada) ??
    coincide(colaborador?.area, colaborador?.subarea) ??
    tramos[0]!
  );
}

/**
 * Id del item al que cuelga una asignacion: el proyecto o cotizacion tal cual, o el item
 * de SU area si ese proyecto o cotizacion tiene varias. Lo usan el motor y el Gantt para
 * que las dos vean lo mismo.
 */
export function resolutorDeItemId(
  datos: Pick<DatosModelo, 'proyectos' | 'cotizaciones' | 'colaboradores'>,
): (a: Asignacion) => string | null {
  const colaboradores = new Map(datos.colaboradores.map((c) => [c.id, c]));
  const tramosDeProyecto = new Map(
    datos.proyectos.filter((p) => (p.tramos?.length ?? 0) >= 2).map((p) => [p.id, p.tramos!]),
  );
  const tramosDeCotizacion = new Map(
    datos.cotizaciones.filter((c) => (c.tramos?.length ?? 0) >= 2).map((c) => [c.id, c.tramos!]),
  );
  return (a) => {
    const padreId = a.proyectoId ?? a.cotizacionId;
    if (padreId === null) return null;
    const tramos: readonly { id: string; area: string; subarea: string | null }[] | undefined =
      a.proyectoId !== null ? tramosDeProyecto.get(padreId) : tramosDeCotizacion.get(padreId);
    if (tramos === undefined) return padreId;
    return idDeTramo(padreId, elegirTramo(tramos, a, colaboradores.get(a.colaboradorId)).id);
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
  const items = datos.proyectos.flatMap(itemsDeProyecto);
  const itemIdDe = resolutorDeItemId(datos);
  // Una asignacion a un proyecto con varias areas pasa a colgar del item de SU area.
  const asignaciones: Asignacion[] = datos.asignaciones.map((a) => {
    const itemId = itemIdDe(a);
    return a.proyectoId === null || itemId === a.proyectoId ? a : { ...a, proyectoId: itemId };
  });

  const seleccionadas = new Set(cotizacionesIncluidas);
  const incluidas: string[] = [];

  for (const c of datos.cotizaciones) {
    if (!seleccionadas.has(c.id)) continue;
    if (c.proyectoConvertidoId !== null) continue; // ya vive como proyecto confirmado
    items.push(...itemsDeCotizacion(c));
    incluidas.push(c.id);
    for (const a of datos.asignacionesCotizacion) {
      if (a.cotizacionId !== c.id) continue;
      const itemId = itemIdDe(a);
      asignaciones.push(itemId === a.cotizacionId ? a : { ...a, cotizacionId: itemId });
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
