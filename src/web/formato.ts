/**
 * Formato de fechas para mostrar en pantalla: dd/mm/aaaa (a pedido del usuario).
 *
 * Las fechas se guardan y viajan siempre como ISO `YYYY-MM-DD` (el motor y la base de
 * datos no cambian): esto solo formatea lo que se muestra como texto en las tablas.
 * Los campos `<input type="date">` no se tocan: el navegador ya los muestra en el
 * formato local del sistema operativo.
 */

/** Convierte `YYYY-MM-DD` a `DD/MM/AAAA`. Cualquier otra cosa se devuelve tal cual. */
export function formatearFecha(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (m === null) return iso;
  const [, anio, mes, dia] = m;
  return `${dia}/${mes}/${anio}`;
}

/** Igual que `formatearFecha`, pero devuelve `porOmision` (por defecto "—") si es null/vacio. */
export function formatearFechaOSino(iso: string | null | undefined, porOmision = '—'): string {
  if (iso === null || iso === undefined || iso === '') return porOmision;
  return formatearFecha(iso);
}
