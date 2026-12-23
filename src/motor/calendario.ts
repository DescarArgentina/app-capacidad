/**
 * Calendario laboral y aritmetica de semanas.
 *
 * Decisiones que implementa (ver DECISIONES.md):
 *  - D5: el motor trabaja en semanas, pero prorratea la primera y la ultima semana
 *        por dias habiles reales, y devuelve fechas exactas al dia.
 *  - D6: dias habiles = lunes a viernes. Los sabados trabajados NO son un sexto dia
 *        habil: entran como horas extra de la semana.
 *
 * Todas las fechas se manejan como `YYYY-MM-DD` interpretadas en UTC, para que el
 * resultado no dependa de la zona horaria ni del horario de verano de la maquina.
 */

import type { ISODate, SemanaISO } from './tipos';

export const DIAS_HABILES_POR_SEMANA = 5;

const MS_POR_DIA = 86_400_000;
const RE_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Memoria de fechas ya validadas (texto -> milisegundos UTC) y de los textos de los días ya generados (milisegundos -> texto).
 * El motor convierte las mismas fechas millones de veces por corrida: validar el formato y construir el `Date` cada vez era
 * más de la mitad del tiempo de cálculo. Solo acelera: el resultado es exactamente el mismo.
 */
const MILIS_POR_TEXTO = new Map<string, number>();
const TEXTO_POR_MILIS = new Map<number, string>();
const MAXIMO_EN_MEMORIA = 100_000;

/** Milisegundos UTC (medianoche) de `YYYY-MM-DD`; valida el formato y que el día exista, igual que siempre. */
function milisDe(iso: ISODate): number {
  const guardado = MILIS_POR_TEXTO.get(iso);
  if (guardado !== undefined) return guardado;
  if (!RE_ISO.test(iso)) {
    throw new Error(`Fecha inválida: "${iso}". Se espera el formato YYYY-MM-DD.`);
  }
  const anio = Number(iso.slice(0, 4));
  const mes = Number(iso.slice(5, 7));
  const dia = Number(iso.slice(8, 10));
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (
    d.getUTCFullYear() !== anio ||
    d.getUTCMonth() !== mes - 1 ||
    d.getUTCDate() !== dia
  ) {
    throw new Error(`Fecha inexistente en el calendario: "${iso}".`);
  }
  if (MILIS_POR_TEXTO.size >= MAXIMO_EN_MEMORIA) MILIS_POR_TEXTO.clear();
  const milis = d.getTime();
  MILIS_POR_TEXTO.set(iso, milis);
  return milis;
}

/** Convierte `YYYY-MM-DD` a un `Date` a medianoche UTC. */
export function aFecha(iso: ISODate): Date {
  return new Date(milisDe(iso));
}

/** `true` si el texto tiene formato `YYYY-MM-DD` y el dia existe en el calendario (no acepta 2026-02-31). */
export function esFechaReal(iso: string): boolean {
  try {
    aFecha(iso);
    return true;
  } catch {
    return false;
  }
}

/** Convierte un `Date` a `YYYY-MM-DD` usando sus componentes UTC. */
export function aISO(d: Date): ISODate {
  const anio = String(d.getUTCFullYear()).padStart(4, '0');
  const mes = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(d.getUTCDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

export function sumarDias(iso: ISODate, dias: number): ISODate {
  const milis = milisDe(iso) + dias * MS_POR_DIA;
  // Solo se guarda el texto de un día exacto (con una cantidad de días no entera el `Date` ya no cae en medianoche).
  if (!Number.isInteger(dias)) return aISO(new Date(milis));
  const guardado = TEXTO_POR_MILIS.get(milis);
  if (guardado !== undefined) return guardado;
  const texto = aISO(new Date(milis));
  if (TEXTO_POR_MILIS.size >= MAXIMO_EN_MEMORIA) TEXTO_POR_MILIS.clear();
  TEXTO_POR_MILIS.set(milis, texto);
  return texto;
}

/** Cantidad de dias calendario de `desde` a `hasta` (negativa si `hasta` es anterior). */
export function diferenciaEnDias(desde: ISODate, hasta: ISODate): number {
  return Math.round((milisDe(hasta) - milisDe(desde)) / MS_POR_DIA);
}

/** 1 = lunes ... 7 = domingo (numeracion ISO). */
export function diaDeSemanaISO(iso: ISODate): number {
  const dow = new Date(milisDe(iso)).getUTCDay(); // 0 = domingo
  return dow === 0 ? 7 : dow;
}

/** Lunes de la semana a la que pertenece la fecha. */
export function lunesDe(iso: ISODate): SemanaISO {
  return sumarDias(iso, -(diaDeSemanaISO(iso) - 1));
}

/** Viernes (ultimo dia habil) de la semana a la que pertenece la fecha. */
export function viernesDe(iso: ISODate): ISODate {
  return sumarDias(lunesDe(iso), DIAS_HABILES_POR_SEMANA - 1);
}

/** Domingo (ultimo dia calendario) de la semana. */
export function domingoDe(iso: ISODate): ISODate {
  return sumarDias(lunesDe(iso), 6);
}

/** Lunes a viernes son habiles; sabado y domingo no (D6). */
export function esDiaHabil(iso: ISODate): boolean {
  return diaDeSemanaISO(iso) <= DIAS_HABILES_POR_SEMANA;
}

/** Lista de lunes, en orden, desde la semana de `desde` hasta la semana de `hasta`. */
export function semanasEntre(desde: ISODate, hasta: ISODate): SemanaISO[] {
  const primera = lunesDe(desde);
  const ultima = lunesDe(hasta);
  if (diferenciaEnDias(primera, ultima) < 0) return [];
  const semanas: SemanaISO[] = [];
  for (let s = primera; diferenciaEnDias(s, ultima) >= 0; s = sumarDias(s, 7)) {
    semanas.push(s);
  }
  return semanas;
}

/** `n` semanas consecutivas empezando en la semana de `desde`. */
export function semanasDesde(desde: ISODate, cantidad: number): SemanaISO[] {
  const primera = lunesDe(desde);
  return Array.from({ length: Math.max(0, cantidad) }, (_, i) => sumarDias(primera, i * 7));
}

// ---------------------------------------------------------------------------
// Interseccion de rangos y prorrateo de semanas parciales (D5)
// ---------------------------------------------------------------------------

/** Rango de fechas inclusivo. `null` en un extremo significa "abierto". */
export interface Rango {
  desde: ISODate | null;
  hasta: ISODate | null;
}

function maxFecha(a: ISODate, b: ISODate): ISODate {
  return diferenciaEnDias(a, b) > 0 ? b : a;
}

function minFecha(a: ISODate, b: ISODate): ISODate {
  return diferenciaEnDias(a, b) < 0 ? b : a;
}

/**
 * Dias habiles (lunes a viernes) de una semana que caen dentro de `rango`.
 * Devuelve la lista de fechas, en orden.
 */
export function diasHabilesDeSemanaEn(semana: SemanaISO, rango: Rango): ISODate[] {
  const lunes = lunesDe(semana);
  const viernes = sumarDias(lunes, DIAS_HABILES_POR_SEMANA - 1);

  const inicio = rango.desde ? maxFecha(lunes, rango.desde) : lunes;
  const fin = rango.hasta ? minFecha(viernes, rango.hasta) : viernes;
  if (diferenciaEnDias(inicio, fin) < 0) return [];

  const dias: ISODate[] = [];
  for (let d = inicio; diferenciaEnDias(d, fin) >= 0; d = sumarDias(d, 1)) {
    if (esDiaHabil(d)) dias.push(d);
  }
  return dias;
}

/**
 * Fraccion de la semana cubierta por `rango`, medida en dias habiles: 0 .. 1.
 *
 * Es el mecanismo del prorrateo de la seccion 10: un proyecto que arranca miercoles
 * cubre 3 de los 5 dias habiles de su primera semana, o sea 0.6 de esa semana.
 */
export function fraccionHabilDeSemana(semana: SemanaISO, rango: Rango): number {
  return diasHabilesDeSemanaEn(semana, rango).length / DIAS_HABILES_POR_SEMANA;
}

/** `true` si el rango toca al menos un dia habil de la semana. */
export function rangoTocaSemana(semana: SemanaISO, rango: Rango): boolean {
  return diasHabilesDeSemanaEn(semana, rango).length > 0;
}

/**
 * Resta una lista de intervalos (p.ej. pausas de un proyecto) de un rango base,
 * devolviendo los tramos que quedan activos, en orden (D32).
 *
 * Los intervalos a restar pueden venir en cualquier orden, superponerse entre si, o
 * caer parcial o totalmente fuera del rango base: no hace falta recortarlos de
 * antemano. Un intervalo con `hasta: null` corta el rango base ahi mismo — todo lo
 * que sigue queda excluido —, que es el caso de una pausa todavia activa, sin fecha
 * de reanudacion cargada.
 *
 * `base.desde` tiene que estar definido (los items siempre tienen fecha de inicio).
 */
export function restarIntervalos(base: Rango, exclusiones: readonly Rango[]): Rango[] {
  const desdeBase = base.desde;
  if (desdeBase === null) {
    throw new Error('restarIntervalos requiere un rango base con "desde" definido.');
  }

  const relevantes = exclusiones.filter((e) => {
    // Afuera si arranca despues de que termino el rango base...
    if (base.hasta !== null && diferenciaEnDias(base.hasta, e.desde ?? desdeBase) > 0) return false;
    // ...o si termino antes de que arrancara.
    if (e.hasta !== null && diferenciaEnDias(e.hasta, desdeBase) > 0) return false;
    return true;
  });
  const ordenadas = [...relevantes].sort((a, b) =>
    diferenciaEnDias(b.desde ?? desdeBase, a.desde ?? desdeBase),
  );

  const resultado: Rango[] = [];
  let cursor: ISODate | null = desdeBase;

  for (const excl of ordenadas) {
    if (cursor === null) break;
    const inicioExcl = excl.desde === null ? desdeBase : maxFecha(cursor, excl.desde);
    if (diferenciaEnDias(cursor, inicioExcl) > 0) {
      resultado.push({ desde: cursor, hasta: sumarDias(inicioExcl, -1) });
    }
    if (excl.hasta === null) {
      cursor = null;
    } else {
      const siguiente = sumarDias(excl.hasta, 1);
      if (diferenciaEnDias(cursor, siguiente) > 0) cursor = siguiente;
    }
  }

  if (cursor !== null && (base.hasta === null || diferenciaEnDias(cursor, base.hasta) >= 0)) {
    resultado.push({ desde: cursor, hasta: base.hasta });
  }

  return resultado;
}

// ---------------------------------------------------------------------------
// Fecha exacta de finalizacion dentro de una semana (seccion 10, D5)
// ---------------------------------------------------------------------------

/**
 * Traduce "se necesito la fraccion `proporcion` de los dias habiles disponibles de esta
 * semana" a una fecha exacta al dia.
 *
 * `diasDisponibles` son los dias habiles de la semana en los que efectivamente se pudo
 * trabajar (ya recortados por la vigencia del proyecto). Se toma el dia en el que se
 * agota el trabajo: con `proporcion = 0.5` sobre 4 dias disponibles, la tarea termina
 * dentro del 2do de esos dias, y la fecha devuelta es ese dia.
 *
 * Se devuelve `null` si la semana no tenia ningun dia habil disponible.
 */
export function diaDeCorteEnSemana(
  diasDisponibles: readonly ISODate[],
  proporcion: number,
): ISODate | null {
  if (diasDisponibles.length === 0) return null;
  const prop = Math.min(Math.max(proporcion, 0), 1);
  // `ceil` porque un trabajo que ocupa "1.2 dias" termina durante el 2do dia,
  // no al cerrar el 1ro. Piso en 1 para que una proporcion > 0 nunca caiga antes
  // del primer dia disponible.
  // La tolerancia absorbe el error de punto flotante: con horas que son exactamente k días de capacidad, `prop * dias` puede dar
  // 3,0000000000000004 y el `ceil` correría el fin un día (H-REDONDEO, D64).
  const indice = Math.max(1, Math.ceil(prop * diasDisponibles.length - 1e-9)) - 1;
  return diasDisponibles[Math.min(indice, diasDisponibles.length - 1)]!;
}

// ---------------------------------------------------------------------------
// Trimestres (base del factor estacional, D8)
// ---------------------------------------------------------------------------

export interface Trimestre {
  /** Año fiscal: el que termina, no el que arranca (ver trimestreDe). */
  anio: number;
  /** 1 a 4. */
  numero: number;
  /** Clave estable `2026-Q3`, para agrupar un trimestre concreto. */
  clave: string;
}

/**
 * Año fiscal DESCAR (a pedido del usuario, alineado al reporte de Power BI de origen):
 * arranca en septiembre, no en enero. Q1 = set-oct-nov, Q2 = dic-ene-feb, Q3 = mar-abr-may,
 * Q4 = jun-jul-ago. El año fiscal se nombra por el año en que termina (agosto): septiembre
 * a diciembre de 2025 y enero a agosto de 2026 son todos del año fiscal 2026.
 */
export function trimestreDe(iso: ISODate): Trimestre {
  const d = aFecha(iso);
  const mes = d.getUTCMonth(); // 0 = enero ... 11 = diciembre
  const anio = mes >= 8 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
  const numero = Math.floor(((mes - 8 + 12) % 12) / 3) + 1;
  return { anio, numero, clave: `${anio}-Q${numero}` };
}

/**
 * Numero de trimestre (1..4) sin el anio. El factor estacional se calcula por numero de
 * trimestre para poder proyectar, por ejemplo, "los terceros trimestres suelen tener
 * mas licencias" hacia un tercer trimestre futuro (seccion 9).
 */
export function numeroTrimestreDe(iso: ISODate): number {
  return trimestreDe(iso).numero;
}

const MES_DE_INICIO_POR_TRIMESTRE = [8, 11, 2, 5]; // set, dic, mar, jun (0-indexado)

/** Primer y último día de un trimestre fiscal. */
function limitesDeTrimestre(anio: number, numero: number): { inicio: ISODate; fin: ISODate } {
  const mesInicio = MES_DE_INICIO_POR_TRIMESTRE[numero - 1];
  if (mesInicio === undefined) throw new Error(`Número de trimestre inválido: ${numero}.`);
  const anioInicio = numero === 1 || numero === 2 ? anio - 1 : anio;
  return {
    inicio: aISO(new Date(Date.UTC(anioInicio, mesInicio, 1))),
    fin: aISO(new Date(Date.UTC(anioInicio, mesInicio + 3, 0))), // ultimo dia del 3er mes
  };
}

/** Último día del trimestre fiscal que sigue al de la fecha dada (el Q4 de un año fiscal sigue con el Q1 del próximo). */
export function finDelTrimestreSiguiente(iso: ISODate): ISODate {
  const t = trimestreDe(iso);
  return t.numero === 4 ? limitesDeTrimestre(t.anio + 1, 1).fin : limitesDeTrimestre(t.anio, t.numero + 1).fin;
}

/**
 * Cuantas semanas (lunes) le corresponden a un trimestre fiscal dado, si estuviera
 * completo. Sirve para saber si un `FilaTrimestre` ya calculado quedo recortado por un
 * filtro de fechas o por el borde del horizonte de proyeccion, y no mostrarlo como si
 * fuera una caida real de capacidad (seccion 20.5, a pedido del usuario).
 */
export function semanasEnTrimestre(anio: number, numero: number): number {
  const { inicio, fin } = limitesDeTrimestre(anio, numero);
  let primerLunes = lunesDe(inicio);
  if (diferenciaEnDias(primerLunes, inicio) > 0) primerLunes = sumarDias(primerLunes, 7);
  const ultimoLunes = lunesDe(fin);
  return diferenciaEnDias(primerLunes, ultimoLunes) / 7 + 1;
}
