/**
 * Salida del informe en Excel y PDF. Todos parten del mismo `Informe` ya armado:
 * aca no se calcula nada, solo se dibuja.
 */

// ExcelJS y PDFKit se cargan recien al generar un informe (import dinamico mas abajo): leerlas del disco de red
// al arrancar costaba decenas de segundos y solo se usan al exportar.
import type ExcelJS from 'exceljs';
import type PDFDocument from 'pdfkit';

import { graficoAPng, type GraficoInforme } from './informeGraficos';
import type { Celda, Informe, TablaInforme } from './informeSemanal';

export type FormatoInforme = 'pdf' | 'xlsx';

export const FORMATOS_INFORME: readonly FormatoInforme[] = ['pdf', 'xlsx'];

export const TIPO_MIME: Record<FormatoInforme, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function texto(c: Celda): string {
  if (c === null) return '';
  if (typeof c === 'number') return c.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  return c;
}

export async function generarInforme(informe: Informe, formato: FormatoInforme): Promise<Buffer> {
  if (formato === 'xlsx') return generarExcel(informe);
  return generarPdf(informe);
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

function nombreHoja(titulo: string): string {
  return titulo.replace(/[\\/*?:[\]]/g, '-').slice(0, 31);
}

async function generarExcel(informe: Informe): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Analisis de Capacidad';
  libro.created = new Date();

  informe.secciones.forEach((t, indice) => {
    if (indice === 1 && informe.graficos.length > 0) agregarHojaDeGraficos(libro, informe.graficos);
    const hoja = libro.addWorksheet(nombreHoja(t.titulo));
    const titulo = hoja.addRow([t.titulo]);
    titulo.font = { bold: true, size: 13 };
    hoja.addRow([`Informe del ${informe.hoy}`]);
    if (t.nota !== undefined) hoja.addRow([t.nota]);
    hoja.addRow([]);
    const encabezado = hoja.addRow(t.columnas);
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.alignment = { vertical: 'middle', wrapText: true };
    encabezado.eachCell((celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F6F9F' } };
    });
    for (const fila of t.filas) hoja.addRow(fila);

    t.columnas.forEach((nombre, i) => {
      const columna = hoja.getColumn(i + 1);
      const largo = Math.max(nombre.length, ...t.filas.map((f) => texto(f[i] ?? null).length));
      columna.width = Math.min(Math.max(largo + 2, 10), 60);
      if (t.filas.some((f) => typeof f[i] === 'number')) columna.numFmt = '#,##0.0#';
    });
    hoja.views = [{ state: 'frozen', ySplit: encabezado.number }];
  });

  return Buffer.from(await libro.xlsx.writeBuffer());
}

function agregarHojaDeGraficos(libro: ExcelJS.Workbook, graficos: readonly GraficoInforme[]): void {
  const hoja = libro.addWorksheet('Graficos');
  hoja.addRow(['Graficos del Tablero']).font = { bold: true, size: 13 };
  let fila = 3;
  for (const g of graficos) {
    const imagen = libro.addImage({ buffer: graficoAPng(g) as unknown as ExcelJS.Buffer, extension: 'png' });
    hoja.addImage(imagen, { tl: { col: 0, row: fila - 1 }, ext: { width: g.ancho, height: g.alto } });
    fila += Math.ceil(g.alto / 20) + 2; // ~20 px por fila de hoja
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const TAMANO_LETRA = 7;
const RELLENO = 3;

function pesosDeColumnas(t: TablaInforme): number[] {
  return t.columnas.map((c, i) => {
    const largo = Math.max(c.length * 0.8, ...t.filas.map((f) => texto(f[i] ?? null).length));
    return Math.min(Math.max(largo, 6), 34);
  });
}

function dibujarTabla(doc: PDFKit.PDFDocument, t: TablaInforme, yInicial: number): number {
  const margen = doc.page.margins.left;
  const ancho = doc.page.width - margen - doc.page.margins.right;
  const pesos = pesosDeColumnas(t);
  const total = pesos.reduce((a, b) => a + b, 0);
  const anchos = pesos.map((p) => (p / total) * ancho);
  const limiteInferior = doc.page.height - doc.page.margins.bottom;

  const altoDeFila = (celdas: string[], negrita: boolean): number => {
    doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(TAMANO_LETRA);
    const alto = Math.max(
      ...celdas.map((c, i) => doc.heightOfString(c, { width: anchos[i]! - 2 * RELLENO })),
    );
    return alto + 2 * RELLENO;
  };

  const dibujarFila = (celdas: string[], y: number, negrita: boolean, alto: number): void => {
    let x = margen;
    celdas.forEach((c, i) => {
      const w = anchos[i]!;
      if (negrita) doc.rect(x, y, w, alto).fillAndStroke('#2F6F9F', '#BFBFBF');
      else doc.rect(x, y, w, alto).stroke('#BFBFBF');
      doc
        .fillColor(negrita ? '#FFFFFF' : '#1C2530')
        .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(TAMANO_LETRA)
        .text(c, x + RELLENO, y + RELLENO, { width: w - 2 * RELLENO });
      x += w;
    });
    doc.fillColor('#000000');
  };

  let y = yInicial;
  const encabezado = t.columnas;
  const altoEncabezado = altoDeFila(encabezado, true);
  if (y + altoEncabezado > limiteInferior) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  dibujarFila(encabezado, y, true, altoEncabezado);
  y += altoEncabezado;

  for (const fila of t.filas) {
    const celdas = t.columnas.map((_, i) => texto(fila[i] ?? null));
    const alto = altoDeFila(celdas, false);
    if (y + alto > limiteInferior) {
      doc.addPage();
      y = doc.page.margins.top;
      dibujarFila(encabezado, y, true, altoEncabezado);
      y += altoEncabezado;
    }
    dibujarFila(celdas, y, false, alto);
    y += alto;
  }
  return y;
}

/** Cada grafico a ancho de pagina, cuidando que no quede cortado entre dos paginas. */
function dibujarGraficosPdf(doc: PDFKit.PDFDocument, graficos: readonly GraficoInforme[]): void {
  const anchoUtil = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#000000').text('Graficos del Tablero');
  doc.moveDown(0.5);
  for (const g of graficos) {
    const ancho = Math.min(anchoUtil, g.ancho);
    const alto = (g.alto * ancho) / g.ancho;
    if (doc.y + alto > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const y = doc.y;
    doc.image(graficoAPng(g), doc.page.margins.left, y, { width: ancho });
    doc.y = y + alto + 10;
    doc.x = doc.page.margins.left;
  }
}

async function generarPdf(informe: Informe): Promise<Buffer> {
  const { default: PDFDocument } = await import('pdfkit');
  return new Promise((resolver, rechazar) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, info: { Title: informe.titulo } });
    const trozos: Buffer[] = [];
    doc.on('data', (t: Buffer) => trozos.push(t));
    doc.on('end', () => resolver(Buffer.concat(trozos)));
    doc.on('error', rechazar);

    doc.font('Helvetica-Bold').fontSize(16).text(informe.titulo);
    doc.font('Helvetica').fontSize(9).fillColor('#5B6675').text(`Informe del ${informe.hoy}`).fillColor('#000000');

    informe.secciones.forEach((t, indice) => {
      if (indice === 1 && informe.graficos.length > 0) dibujarGraficosPdf(doc, informe.graficos);
      if (doc.y > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(12).text(t.titulo);
      if (t.nota !== undefined) doc.font('Helvetica-Oblique').fontSize(8).text(t.nota);
      doc.moveDown(0.3);
      if (t.filas.length === 0) {
        doc.font('Helvetica').fontSize(8).text('Sin filas.');
        return;
      }
      const yFinal = dibujarTabla(doc, t, doc.y);
      doc.y = yFinal;
      doc.x = doc.page.margins.left;
    });
    doc.end();
  });
}
