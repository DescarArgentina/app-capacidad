/**
 * Lectura genérica de una planilla de Excel.
 *
 * El archivo de origen no tiene los encabezados en la fila 1: cada hoja arranca con
 * un título combinado y dos filas de textos de ayuda, y los encabezados reales están
 * más abajo (fila 4 en la mayoría de las hojas, fila 3 en `Parametros`). Por eso la
 * fila de encabezados se **detecta**, no se asume.
 */

// Solo tipos: la libreria se carga recien en `leerPlanilla` (import dinamico), asi el servidor no la lee al arrancar.
import type ExcelJS from 'exceljs';

import { aFecha, aISO } from '../motor/calendario';
import type { ISODate } from '../motor/tipos';

export interface CeldaUbicada {
  hoja: string;
  fila: number;
  columna: string;
}

/** Una fila de datos ya asociada a sus encabezados. */
export interface FilaPlanilla {
  hoja: string;
  /** Número de fila en el Excel, para poder señalarle al usuario dónde está el problema. */
  fila: number;
  valores: Record<string, ExcelJS.CellValue>;
}

export interface HojaPlanilla {
  nombre: string;
  filaEncabezados: number;
  encabezados: string[];
  filas: FilaPlanilla[];
}

/** Texto plano de una celda, sea texto, texto enriquecido, fórmula o número. */
export function textoDeCelda(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return aISO(v);
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((t) => t.text).join('').trim();
    }
    if ('text' in v) return String(v.text).trim();
    if ('result' in v) {
      const r = (v as { result?: unknown }).result;
      return r === null || r === undefined ? '' : String(r).trim();
    }
    if ('error' in v) return `#${String((v as { error: unknown }).error)}`;
    return '';
  }
  return String(v).trim();
}

export function celdaVacia(v: ExcelJS.CellValue): boolean {
  return textoDeCelda(v) === '';
}

/**
 * Número de una celda. Acepta el número directo, el resultado de una fórmula y el
 * texto numérico con coma decimal (habitual en configuración regional en español).
 * Devuelve `null` si la celda está vacía, y `undefined` si tiene algo que no es número.
 */
export function numeroDeCelda(v: ExcelJS.CellValue): number | null | undefined {
  if (celdaVacia(v)) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null && 'result' in v) {
    const r = (v as { result?: unknown }).result;
    if (typeof r === 'number') return r;
  }
  const texto = textoDeCelda(v).replace(/\s/g, '').replace(',', '.');
  if (/^-?\d+(\.\d+)?$/.test(texto)) return Number(texto);
  return undefined;
}

/** Devuelve la fecha si existe en el calendario, y `undefined` si no (`2026-02-31`, `2026-13-45`). */
function fechaSiExiste(iso: ISODate): ISODate | undefined {
  try {
    aFecha(iso);
    return iso;
  } catch {
    return undefined;
  }
}

/**
 * Fecha de una celda como `YYYY-MM-DD`. Acepta el tipo fecha nativo de Excel y el
 * texto `dd/mm/aaaa` o `aaaa-mm-dd`. Devuelve `null` si está vacía, y `undefined`
 * si tiene algo que no se puede interpretar como fecha, incluidos los días que no
 * existen (`31/02/2026`): el motor no puede trabajar con una fecha imposible.
 */
export function fechaDeCelda(v: ExcelJS.CellValue): ISODate | null | undefined {
  if (celdaVacia(v)) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : aISO(v);
  if (typeof v === 'object' && v !== null && 'result' in v) {
    const r = (v as { result?: unknown }).result;
    if (r instanceof Date) return Number.isNaN(r.getTime()) ? undefined : aISO(r);
  }
  const texto = textoDeCelda(v);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (iso) return fechaSiExiste(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const latino = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(texto);
  if (latino) {
    const dia = latino[1]!.padStart(2, '0');
    const mes = latino[2]!.padStart(2, '0');
    return fechaSiExiste(`${latino[3]}-${mes}-${dia}`);
  }
  return undefined;
}

/** Un encabezado técnico es una sola palabra, sin espacios ni puntuación de frase. */
function pareceEncabezado(s: string): boolean {
  return s.length >= 3 && s.length <= 40 && /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ_][A-Za-zÁÉÍÓÚÜÑáéíóúüñ_0-9]*$/.test(s);
}

/**
 * Elige como fila de encabezados la que tenga más celdas con forma de nombre técnico
 * dentro de las primeras filas de la hoja.
 */
function detectarFilaEncabezados(ws: ExcelJS.Worksheet): number {
  let mejorFila = 1;
  let mejorPuntaje = -1;
  const tope = Math.min(12, ws.rowCount);
  for (let r = 1; r <= tope; r += 1) {
    const fila = ws.getRow(r);
    let puntaje = 0;
    for (let c = 1; c <= ws.columnCount; c += 1) {
      const s = textoDeCelda(fila.getCell(c).value);
      if (s !== '' && pareceEncabezado(s)) puntaje += 1;
    }
    if (puntaje > mejorPuntaje) {
      mejorPuntaje = puntaje;
      mejorFila = r;
    }
  }
  return mejorFila;
}

export function leerHoja(ws: ExcelJS.Worksheet): HojaPlanilla {
  const filaEncabezados = detectarFilaEncabezados(ws);
  const columnas: Array<{ col: number; nombre: string }> = [];
  // `rowCount` / `columnCount` llegan hasta la última fila / columna con datos; las
  // versiones `actual*` solo cuentan las que no están vacías y harían perder lo que
  // viene después de una fila o columna en blanco.
  for (let c = 1; c <= ws.columnCount; c += 1) {
    const nombre = textoDeCelda(ws.getRow(filaEncabezados).getCell(c).value);
    if (nombre !== '') columnas.push({ col: c, nombre });
  }

  const filas: FilaPlanilla[] = [];
  for (let r = filaEncabezados + 1; r <= ws.rowCount; r += 1) {
    const filaExcel = ws.getRow(r);
    const valores: Record<string, ExcelJS.CellValue> = {};
    let vacia = true;
    for (const { col, nombre } of columnas) {
      const valor = filaExcel.getCell(col).value;
      valores[nombre] = valor;
      if (!celdaVacia(valor)) vacia = false;
    }
    if (!vacia) filas.push({ hoja: ws.name, fila: r, valores });
  }

  return {
    nombre: ws.name,
    filaEncabezados,
    encabezados: columnas.map((c) => c.nombre),
    filas,
  };
}

export type Planilla = ReadonlyMap<string, HojaPlanilla>;

export async function leerPlanilla(ruta: string): Promise<Planilla> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(ruta);
  const hojas = new Map<string, HojaPlanilla>();
  for (const ws of wb.worksheets) hojas.set(ws.name, leerHoja(ws));
  return hojas;
}
