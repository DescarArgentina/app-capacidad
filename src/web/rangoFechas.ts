/**
 * Rango de fechas (Desde/Hasta) compartido entre todas las pantallas que filtran por
 * periodo (Tablero y Cotizaciones), a pedido del usuario: cambiarlo en una pantalla se
 * ve reflejado en las demas, y se recuerda entre visitas (no se restablece solo a "hoy"
 * en cada pantalla ni al recargar la pagina) hasta que alguien lo vuelva a cambiar.
 */

export interface RangoFechas {
  desde: string | null;
  hasta: string | null;
}

const CLAVE = 'capacidad.rangoFechas';

export function leerRangoFechasGuardado(): RangoFechas | null {
  try {
    const crudo = localStorage.getItem(CLAVE);
    if (crudo === null) return null;
    const datos = JSON.parse(crudo) as Partial<RangoFechas>;
    if (datos.desde !== null && typeof datos.desde !== 'string') return null;
    if (datos.hasta !== null && typeof datos.hasta !== 'string') return null;
    return { desde: datos.desde ?? null, hasta: datos.hasta ?? null };
  } catch {
    return null;
  }
}

export function guardarRangoFechas(rango: RangoFechas): void {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(rango));
  } catch {
    // Sin localStorage (modo privado, cuota agotada): no persiste, pero no rompe la app.
  }
}

export function mismoRango(a: RangoFechas, b: RangoFechas): boolean {
  return a.desde === b.desde && a.hasta === b.hasta;
}
