/** Qué se muestra de la referencia (el id) de cada fila de la Auditoría: solo lo que una persona puede leer. */

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `true` si el id es un código interno (UUID): no le dice nada a quien usa la pantalla. */
export function esUuid(id: string): boolean {
  return PATRON_UUID.test(id);
}

/**
 * La referencia legible de una fila: el nombre del parámetro (su id es la clave técnica,
 * ej. "objetivo_horas_semana") o el id mismo si no es un código interno. `null` si no hay
 * nada legible para mostrar (los UUID no se muestran).
 */
export function referenciaLegible(
  entidad: string,
  entidadId: string,
  etiquetasParametro: Readonly<Record<string, string>>,
): string | null {
  if (entidad === 'parametro' && etiquetasParametro[entidadId] !== undefined) return etiquetasParametro[entidadId]!;
  return esUuid(entidadId) ? null : entidadId;
}
