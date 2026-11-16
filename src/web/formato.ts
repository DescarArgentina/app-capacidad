/**
 * Formato de fechas y números para mostrar en pantalla (a pedido del usuario): fechas
 * dd/mm/aaaa y números al estilo es-AR (coma decimal, punto de miles), siempre igual en
 * toda la interfaz.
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

const formatosNumero = new Map<number, Intl.NumberFormat>();

/** Número es-AR con hasta `decimales` decimales ("8,5", "1.234,6"). Sin decimales sobrantes: "8", no "8,0". */
export function formatearNumero(valor: number, decimales = 1): string {
  let formato = formatosNumero.get(decimales);
  if (formato === undefined) {
    formato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: decimales });
    formatosNumero.set(decimales, formato);
  }
  return formato.format(valor);
}

/** `dd/mm/aaaa hh:mm` (hora local) de un instante ISO ("2026-11-06T11:48:00Z"); lo que no se entiende se devuelve tal cual. */
export function formatearFechaHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dos = (n: number): string => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

/** "1 nueva", "2 nuevas": la cantidad con la palabra en singular o plural según corresponda. */
export function cantidadConNombre(cantidad: number, singular: string, plural: string): string {
  return `${formatearNumero(cantidad, 0)} ${cantidad === 1 ? singular : plural}`;
}

/** Porcentaje es-AR ("98,8 %"); `—` si no hay valor. El número ya viene en escala 0 a 100. */
export function formatearPorcentaje(valor: number | null | undefined, decimales = 1): string {
  return valor === null || valor === undefined ? '—' : `${formatearNumero(valor, decimales)} %`;
}

/** Horas es-AR ("1.234 h" con `conUnidad`); `—` si no hay valor. */
export function formatearHoras(valor: number | null | undefined, decimales = 0, conUnidad = false): string {
  if (valor === null || valor === undefined) return '—';
  return conUnidad ? `${formatearNumero(valor, decimales)} h` : formatearNumero(valor, decimales);
}

/** Separador único entre área y subárea en toda la interfaz ("Simulacion / Procesos"). */
export function etiquetaArea(area: string, subarea: string | null | undefined): string {
  return subarea ? `${area} / ${subarea}` : area;
}

/**
 * Pasa a formato de pantalla un mensaje que armó el servidor: las fechas ISO a
 * dd/mm/aaaa y los decimales con punto que van seguidos de "%" o de "h" a coma. Solo toca
 * esos dos patrones (una fecha completa con mes y día válidos, y un número pegado a la
 * unidad), así que es seguro aplicarlo a cualquier texto sin cambiarle el sentido.
 */
export function formatearMensaje(texto: string): string {
  return texto
    .replace(
      /(?<![\w-])(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\w-])/g,
      (_, anio: string, mes: string, dia: string) => `${dia}/${mes}/${anio}`,
    )
    .replace(/(\d)\.(\d+)(?=\s?(?:%|h\b))/g, '$1,$2');
}

/**
 * Saca las referencias internas a decisiones ("(D6, D14)", "(D22)") y a secciones de la
 * especificación ("(seccion 20.5)") de un texto cargado en la base: son notas para quien
 * programa, no para quien usa la pantalla.
 */
export function quitarReferenciasInternas(texto: string): string {
  return texto
    .replace(/\s*\(\s*D\d+(?:\s*(?:,|y)\s*D\d+)*\s*\)/g, '')
    .replace(/\s*\(\s*secci(?:ón|on|ones)\s+\d+(?:\.\d+)*(?:\s*(?:,|y|a)\s*\d+(?:\.\d+)*)*\s*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;])/g, '$1')
    .trim();
}

/**
 * `true` si el colaborador todavía no está dado de baja a `hoy`: sin fecha de baja, o con
 * una fecha de baja futura (sigue trabajando hasta ese día). Solo queda afuera quien ya
 * está de baja hoy o antes.
 */
export function colaboradorVigente(c: { fechaBaja: string | null }, hoy: string): boolean {
  return c.fechaBaja === null || c.fechaBaja > hoy;
}

/** La fecha de baja de quien todavía trabaja pero ya la tiene cargada (posterior a `hoy`); `null` si no tiene. */
export function bajaFutura(c: { fechaBaja: string | null }, hoy: string): string | null {
  return c.fechaBaja !== null && c.fechaBaja > hoy ? c.fechaBaja : null;
}

/**
 * Fecha que se sugiere al reanudar un proyecto pausado: hoy, salvo que la pausa empiece
 * después (pausa futura), porque no se puede reanudar antes de que la pausa empiece.
 */
export function fechaSugeridaDeReanudacion(hoy: string, desdePausa: string | null | undefined): string {
  return desdePausa !== null && desdePausa !== undefined && desdePausa > hoy ? desdePausa : hoy;
}
