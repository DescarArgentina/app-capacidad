/**
 * Columnas de la tabla "Detalle por proyecto" que el usuario puede mostrar u ocultar
 * (a pedido del usuario), y la regla de cuáles se pueden ocultar.
 *
 * Reglas (validaciones):
 *  - "Proyecto" no se puede ocultar: es lo que identifica a cada fila. Con eso la tabla
 *    nunca queda sin columnas ni con filas que no se sabe de qué proyecto son.
 *  - Lo que se guarda en el navegador son las columnas OCULTAS (no las visibles): una
 *    columna que se agregue más adelante aparece sola, sin que nadie tenga que activarla.
 *  - Lo guardado se revisa al leerlo: claves que ya no existen, tipos raros o JSON roto
 *    se ignoran (se vuelve a mostrar todo), y "Proyecto" nunca queda oculta aunque el
 *    dato guardado lo diga.
 *
 * Es solo presentación: ninguna columna oculta cambia lo que calcula el motor ni lo que
 * se guarda al editar.
 */

export const COLUMNAS_DETALLE = [
  { clave: 'numeroPresupuesto', etiqueta: 'N° Presupuesto' },
  { clave: 'nombre', etiqueta: 'Proyecto' },
  { clave: 'cliente', etiqueta: 'Cliente' },
  { clave: 'horasPresupuestadas', etiqueta: 'Hs Presupuestadas' },
  { clave: 'horasConsumidas', etiqueta: 'Hs Consumidas' },
  { clave: 'porcentajeAvance', etiqueta: '% Avance' },
  { clave: 'eficiencia', etiqueta: 'Eficiencia' },
  { clave: 'horasFinalesEstimadas', etiqueta: 'Hs Finales Estimadas' },
  { clave: 'semanasAtraso', etiqueta: 'Semanas Atraso' },
  { clave: 'fechaFinEstimada', etiqueta: 'Fecha Estimada Fin' },
  { clave: 'porcentajeFacturacion', etiqueta: 'Facturación' },
  { clave: 'fechaDeadline', etiqueta: 'Fecha Límite' },
  { clave: 'cumpleDeadline', etiqueta: 'Cumple Fecha Límite' },
  { clave: 'horasFaltantesParaDeadline', etiqueta: 'Hs Extra' },
  { clave: 'estado', etiqueta: 'Estado Proyecto' },
  { clave: 'area', etiqueta: 'Área' },
  { clave: 'acciones', etiqueta: 'Acciones' },
] as const;

export type ClaveColumna = (typeof COLUMNAS_DETALLE)[number]['clave'];

/** La única columna que no se puede ocultar. */
export const COLUMNA_OBLIGATORIA: ClaveColumna = 'nombre';

const CLAVES_VALIDAS: ReadonlySet<string> = new Set(COLUMNAS_DETALLE.map((c) => c.clave));

export function esObligatoria(clave: string): boolean {
  return clave === COLUMNA_OBLIGATORIA;
}

/**
 * Deja solo lo que es una columna oculta válida: sin repetidas, sin claves desconocidas
 * y sin la columna obligatoria. Devuelve siempre un conjunto nuevo.
 */
export function normalizarColumnasOcultas(crudo: unknown): Set<ClaveColumna> {
  const resultado = new Set<ClaveColumna>();
  if (!Array.isArray(crudo)) return resultado;
  for (const c of crudo) {
    if (typeof c === 'string' && CLAVES_VALIDAS.has(c) && !esObligatoria(c)) resultado.add(c as ClaveColumna);
  }
  return resultado;
}

/**
 * Muestra u oculta una columna. Si es la obligatoria, no cambia nada (la pantalla ya la
 * deshabilita; esto es la red de seguridad).
 */
export function alternarColumna(ocultas: ReadonlySet<ClaveColumna>, clave: ClaveColumna): Set<ClaveColumna> {
  const nuevo = new Set(ocultas);
  if (esObligatoria(clave)) return nuevo;
  if (nuevo.has(clave)) nuevo.delete(clave);
  else nuevo.add(clave);
  return nuevo;
}

/** Cuántas columnas se ven con este conjunto de ocultas. */
export function cantidadVisibles(ocultas: ReadonlySet<ClaveColumna>): number {
  return COLUMNAS_DETALLE.length - ocultas.size;
}

const CLAVE_ALMACEN = 'capacidad.detalleProyectos.columnasOcultas';

/** Lo mínimo que se usa de `localStorage` (para poder probarlo sin navegador). */
export interface Almacen {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
}

function almacenDelNavegador(): Almacen | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Acceso bloqueado (modo privado, política del navegador): se trabaja sin recordar.
    return null;
  }
}

export function leerColumnasOcultas(almacen: Almacen | null = almacenDelNavegador()): Set<ClaveColumna> {
  try {
    const crudo = almacen?.getItem(CLAVE_ALMACEN);
    if (crudo === null || crudo === undefined) return new Set();
    return normalizarColumnasOcultas(JSON.parse(crudo));
  } catch {
    return new Set();
  }
}

export function guardarColumnasOcultas(
  ocultas: ReadonlySet<ClaveColumna>,
  almacen: Almacen | null = almacenDelNavegador(),
): void {
  try {
    almacen?.setItem(CLAVE_ALMACEN, JSON.stringify([...ocultas]));
  } catch {
    // Sin localStorage (cuota agotada, modo privado): no se recuerda, pero no rompe la pantalla.
  }
}
