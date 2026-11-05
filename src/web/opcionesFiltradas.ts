/**
 * Recorta las opciones de un filtro según los OTROS filtros ya activos, para que se
 * sincronicen entre sí (a pedido del usuario): si se filtra Área, el desplegable de
 * Subárea solo debería ofrecer subáreas de esa Área; si además se filtra Estado del
 * proyecto, los desplegables de N° de presupuesto / Nombre / Cliente solo deberían
 * ofrecer proyectos en ese estado (y de esa Área/Subárea) — y esos tres, a su vez, se
 * recortan entre sí (elegir un Cliente angosta los Nombres y N° disponibles, y
 * viceversa). El propio Área no se recorta por nada: es el filtro "más ancho" de la
 * cadena.
 *
 * Puramente de presentación: no cambia qué datos calcula el motor, solo qué opciones
 * se muestran para elegir y qué `itemIds` se termina mandando al servidor.
 * `contexto.opciones` ya trae todo lo necesario (área, subárea, estado, N° de
 * presupuesto, nombre y cliente por item) sin tener que pedirle nada nuevo al servidor.
 */

import { claveSubarea, type FiltroVista, type OpcionesDeFiltro } from '../motor/vistas';

export function subareasFiltradas(
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas'>,
): OpcionesDeFiltro['subareas'] {
  if (filtro.areas.length === 0) return opciones.subareas;
  const prefijos = filtro.areas.map((a) => claveSubarea(a, null));
  return opciones.subareas.filter((s) => prefijos.some((p) => s.valor.startsWith(p)));
}

/** Items que pasan Área / Subárea / Estado (sin aplicar todavía N°, Nombre o Cliente). */
export function itemsFiltrados(
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
): OpcionesDeFiltro['items'] {
  return opciones.items.filter((i) => {
    // Un proyecto con varias areas pasa si alguna de ellas pasa el filtro.
    if (filtro.areas.length > 0 && !i.areas.some((a) => filtro.areas.includes(a.area))) return false;
    if (
      filtro.subareas.length > 0 &&
      !i.areas.some((a) => filtro.subareas.includes(claveSubarea(a.area, a.subarea)))
    ) {
      return false;
    }
    if (filtro.estados.length > 0 && !filtro.estados.includes(i.estado)) return false;
    return true;
  });
}

/**
 * Los tres filtros que reemplazan al viejo selector único de "Proyecto" (a pedido del
 * usuario): en vez de elegir un item ya armado con "N° - Nombre - Cliente" concatenado,
 * se elige cada atributo por separado.
 */
export interface FiltroProyecto {
  numerosPresupuesto: string[];
  nombres: string[];
  clientes: string[];
}

export const FILTRO_PROYECTO_VACIO: FiltroProyecto = {
  numerosPresupuesto: [],
  nombres: [],
  clientes: [],
};

type ItemOpcion = OpcionesDeFiltro['items'][number];
type CampoProyecto = keyof FiltroProyecto;

const CAMPO_ITEM: Record<CampoProyecto, 'numeroPresupuesto' | 'nombre' | 'cliente'> = {
  numerosPresupuesto: 'numeroPresupuesto',
  nombres: 'nombre',
  clientes: 'cliente',
};

function pasaFiltroProyecto(item: ItemOpcion, filtro: FiltroProyecto, omitir?: CampoProyecto): boolean {
  for (const campo of Object.keys(CAMPO_ITEM) as CampoProyecto[]) {
    if (campo === omitir) continue;
    const seleccionados = filtro[campo];
    if (seleccionados.length === 0) continue;
    const valor = item[CAMPO_ITEM[campo]];
    if (valor === null || !seleccionados.includes(valor)) return false;
  }
  return true;
}

function opcionesUnicas(items: ItemOpcion[], campo: CampoProyecto): Array<{ valor: string; etiqueta: string }> {
  const clave = CAMPO_ITEM[campo];
  const vistos = new Set<string>();
  const resultado: Array<{ valor: string; etiqueta: string }> = [];
  for (const i of items) {
    const valor = i[clave];
    if (valor === null || valor === '' || vistos.has(valor)) continue;
    vistos.add(valor);
    resultado.push({ valor, etiqueta: valor });
  }
  return resultado.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));
}

function opcionesDeCampo(
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
  filtroProyecto: FiltroProyecto,
  campo: CampoProyecto,
): Array<{ valor: string; etiqueta: string }> {
  const base = itemsFiltrados(opciones, filtro).filter((i) => pasaFiltroProyecto(i, filtroProyecto, campo));
  return opcionesUnicas(base, campo);
}

export const numerosPresupuestoFiltrados = (
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
  filtroProyecto: FiltroProyecto,
): Array<{ valor: string; etiqueta: string }> => opcionesDeCampo(opciones, filtro, filtroProyecto, 'numerosPresupuesto');

export const nombresFiltrados = (
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
  filtroProyecto: FiltroProyecto,
): Array<{ valor: string; etiqueta: string }> => opcionesDeCampo(opciones, filtro, filtroProyecto, 'nombres');

export const clientesFiltrados = (
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
  filtroProyecto: FiltroProyecto,
): Array<{ valor: string; etiqueta: string }> => opcionesDeCampo(opciones, filtro, filtroProyecto, 'clientes');

/**
 * Los `itemIds` efectivos a mandarle al servidor: vacio (sin restriccion) si ninguno de
 * los tres filtros de proyecto esta activo, o los ids de los items que pasan los tres
 * (ademas de Área/Subárea/Estado) en caso contrario.
 */
export function itemIdsPorFiltroProyecto(
  opciones: OpcionesDeFiltro,
  filtro: Pick<FiltroVista, 'areas' | 'subareas' | 'estados'>,
  filtroProyecto: FiltroProyecto,
): string[] {
  if (
    filtroProyecto.numerosPresupuesto.length === 0 &&
    filtroProyecto.nombres.length === 0 &&
    filtroProyecto.clientes.length === 0
  ) {
    return [];
  }
  return itemsFiltrados(opciones, filtro)
    .filter((i) => pasaFiltroProyecto(i, filtroProyecto))
    .map((i) => i.valor);
}
