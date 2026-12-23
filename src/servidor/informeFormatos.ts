/**
 * Salida del informe en Excel y PDF. Todos parten del mismo `Informe` ya armado:
 * aca no se calcula nada, solo se dibuja.
 */

// ExcelJS y PDFKit se cargan recien al generar un informe (import dinamico mas abajo): leerlas del disco de red
// al arrancar costaba decenas de segundos y solo se usan al exportar.
import type ExcelJS from 'exceljs';
import type PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { graficoAPng, type GraficoInforme } from './informeGraficos';
import { fechaLegible, type Celda, type Informe, type TablaInforme } from './informeSemanal';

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

/**
 * Datos del encabezado de las plantillas de DESCAR (pedido del usuario, 2026-12-22, D62): el informe es de toda la
 * app, no de un proyecto, así que "Proyecto" y "Cliente" son fijos; el responsable es quien lo exporta ("Automático"
 * en el de los lunes) y la revisión es el número de informe.
 */
export interface DatosDelDocumento {
  responsable: string;
  revision: number;
}

export const CLIENTE_DEL_INFORME = 'DESCAR Argentina';

const AQUI = dirname(fileURLToPath(import.meta.url));
const rutaPlantilla = (nombre: string): string => resolve(AQUI, 'plantillas', nombre);
const leerPlantilla = (nombre: string): Buffer => readFileSync(rutaPlantilla(nombre));

export async function generarInforme(
  informe: Informe,
  formato: FormatoInforme,
  documento: DatosDelDocumento = { responsable: 'Sistema', revision: 1 },
): Promise<Buffer> {
  if (formato === 'xlsx') return generarExcel(informe, documento);
  return generarPdf(informe, documento);
}

// ---------------------------------------------------------------------------
// Excel (sobre la plantilla de DESCAR: encabezado con el banner y los datos del documento)
// ---------------------------------------------------------------------------

function nombreHoja(titulo: string): string {
  return titulo.replace(/[\\/*?:[\]]/g, '-').slice(0, 31);
}

const FILAS_DE_ENCABEZADO = 12;
const COLUMNAS_DE_ENCABEZADO = 18;
/** Primera columna de las tablas (C): la B de la plantilla es muy angosta; C, D y E son las anchas, para el texto. */
const PRIMERA_COLUMNA_DE_TABLA = 3;
const PRIMERA_FILA_DE_TABLA = 14;

/** Copia el encabezado de la plantilla (celdas, estilos, combinadas, anchos, alturas, vista e imágenes) a otra hoja. */
function copiarEncabezado(origen: ExcelJS.Worksheet, destino: ExcelJS.Worksheet, libro: ExcelJS.Workbook): void {
  for (let c = 1; c <= COLUMNAS_DE_ENCABEZADO; c++) {
    const ancho = origen.getColumn(c).width;
    if (ancho !== undefined) destino.getColumn(c).width = ancho;
  }
  for (let r = 1; r <= FILAS_DE_ENCABEZADO; r++) {
    const filaOrigen = origen.getRow(r);
    if (filaOrigen.height !== undefined) destino.getRow(r).height = filaOrigen.height;
    for (let c = 1; c <= COLUMNAS_DE_ENCABEZADO; c++) {
      const celdaOrigen = filaOrigen.getCell(c);
      const celdaDestino = destino.getCell(r, c);
      celdaDestino.value = celdaOrigen.value;
      celdaDestino.style = JSON.parse(JSON.stringify(celdaOrigen.style)) as Partial<ExcelJS.Style>;
    }
  }
  for (const rango of (origen.model.merges ?? []) as string[]) destino.mergeCells(rango);
  destino.views = [{ showGridLines: false, zoomScale: 70, zoomScaleNormal: 70, state: 'normal' }];
  for (const imagen of origen.getImages()) {
    destino.addImage(imagen.imageId as unknown as number, imagen.range as ExcelJS.ImageRange);
  }
}

function completarEncabezado(hoja: ExcelJS.Worksheet, informe: Informe, documento: DatosDelDocumento, titulo: string): void {
  hoja.getCell('D6').value = informe.titulo;
  hoja.getCell('D7').value = CLIENTE_DEL_INFORME;
  hoja.getCell('D8').value = fechaLegible(informe.hoy);
  hoja.getCell('D9').value = documento.revision;
  hoja.getCell('D9').alignment = { horizontal: 'left', vertical: 'middle' };
  hoja.getCell('B10').value = `${titulo}\nResponsable: ${documento.responsable}`;
  hoja.getCell('B10').alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
}

async function generarExcel(informe: Informe, documento: DatosDelDocumento): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(leerPlantilla('informe.xlsx') as unknown as ExcelJS.Buffer);
  const plantilla = libro.worksheets[0]!;
  libro.creator = 'Analisis de Capacidad';
  libro.created = new Date();

  let primera = true;
  const nuevaHoja = (titulo: string): ExcelJS.Worksheet => {
    let hoja: ExcelJS.Worksheet;
    if (primera) {
      hoja = plantilla;
      hoja.name = nombreHoja(titulo);
      primera = false;
    } else {
      hoja = libro.addWorksheet(nombreHoja(titulo));
      copiarEncabezado(plantilla, hoja, libro);
    }
    completarEncabezado(hoja, informe, documento, titulo);
    return hoja;
  };

  informe.secciones.forEach((t, indice) => {
    if (indice === 1 && informe.graficos.length > 0) agregarHojaDeGraficos(libro, informe.graficos, nuevaHoja);
    const hoja = nuevaHoja(t.titulo);
    let numeroDeFila = PRIMERA_FILA_DE_TABLA;
    if (t.nota !== undefined) {
      hoja.getCell(numeroDeFila, PRIMERA_COLUMNA_DE_TABLA).value = t.nota;
      hoja.getCell(numeroDeFila, PRIMERA_COLUMNA_DE_TABLA).font = { italic: true };
      numeroDeFila += 2;
    }
    t.columnas.forEach((nombre, i) => {
      const celda = hoja.getCell(numeroDeFila, PRIMERA_COLUMNA_DE_TABLA + i);
      celda.value = nombre;
      celda.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      celda.alignment = { vertical: 'middle', wrapText: true };
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F6F9F' } };
    });
    const filaDeEncabezado = numeroDeFila;
    for (const fila of t.filas) {
      numeroDeFila++;
      fila.forEach((valor, i) => {
        const celda = hoja.getCell(numeroDeFila, PRIMERA_COLUMNA_DE_TABLA + i);
        celda.value = valor;
        celda.alignment = { vertical: 'top', wrapText: true };
        if (typeof valor === 'number') celda.numFmt = '#,##0.0#';
      });
    }
    if (t.filas.length === 0) hoja.getCell(filaDeEncabezado + 1, PRIMERA_COLUMNA_DE_TABLA).value = 'Sin filas.';
  });

  return Buffer.from(await libro.xlsx.writeBuffer());
}

function agregarHojaDeGraficos(
  libro: ExcelJS.Workbook,
  graficos: readonly GraficoInforme[],
  nuevaHoja: (titulo: string) => ExcelJS.Worksheet,
): void {
  const hoja = nuevaHoja('Graficos del Tablero');
  let fila = PRIMERA_FILA_DE_TABLA;
  for (const g of graficos) {
    const imagen = libro.addImage({ buffer: graficoAPng(g) as unknown as ExcelJS.Buffer, extension: 'png' });
    hoja.addImage(imagen, { tl: { col: PRIMERA_COLUMNA_DE_TABLA - 1, row: fila - 1 }, ext: { width: g.ancho, height: g.alto } });
    fila += Math.ceil(g.alto / 20) + 2; // ~20 px por fila de hoja
  }
}

// ---------------------------------------------------------------------------
// PDF (con el diseño de la plantilla de Word de DESCAR: portada, índice y páginas con el fondo de la plantilla)
// ---------------------------------------------------------------------------

const TAMANO_LETRA = 7;
const RELLENO = 3;

function pesosDeColumnas(t: TablaInforme): number[] {
  return t.columnas.map((c, i) => {
    const largo = Math.max(c.length * 0.95, ...t.filas.map((f) => texto(f[i] ?? null).length));
    return Math.min(Math.max(largo, 8), 34);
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

// Colores de los estilos de la plantilla de Word: Título 1F4F70, Título 1 365F91, Subtítulo y Título 2 4F81BD.
const AZUL_TITULO = '#1F4F70';
const AZUL = '#365F91';
const AZUL_CLARO = '#4F81BD';
const GRIS = '#5B6675';
const ANCHO_A4 = 595.28;
const ALTO_A4 = 841.89;
// Medidas tomadas del PDF de la plantilla de Word (A4): texto entre x = 57 y x = 541; el arte de arriba termina cerca de y = 75
// y el pie (sitio y sellos) empieza cerca de y = 787.
const MARGEN_LATERAL = 57;
const MARGEN_DERECHO = 54;
const MARGEN_SUPERIOR = 80;
const MARGEN_INFERIOR = 64;
const AZUL_PORTADA = '#17365D';

type Fondo = 'portada' | 'contenido';

/** Cada grafico a ancho de pagina, cuidando que no quede cortado entre dos paginas. */
function dibujarGraficosPdf(doc: PDFKit.PDFDocument, graficos: readonly GraficoInforme[], alAgregarPagina: () => void): void {
  const anchoUtil = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  alAgregarPagina();
  doc.font('Helvetica-Bold').fontSize(13).fillColor(AZUL_CLARO).text('Graficos del Tablero').fillColor('#000000');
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

async function generarPdf(informe: Informe, documento: DatosDelDocumento): Promise<Buffer> {
  const { default: PDFDocument } = await import('pdfkit');
  const portada = leerPlantilla('portada.jpg');
  const fondo = leerPlantilla('fondo.png');
  return new Promise((resolver, rechazar) => {
    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      autoFirstPage: false,
      margins: { top: MARGEN_SUPERIOR, bottom: MARGEN_INFERIOR, left: MARGEN_LATERAL, right: MARGEN_DERECHO },
      info: { Title: informe.titulo, Author: documento.responsable },
    });
    const trozos: Buffer[] = [];
    doc.on('data', (t: Buffer) => trozos.push(t));
    doc.on('end', () => resolver(Buffer.concat(trozos)));
    doc.on('error', rechazar);

    // Lo que se dibuja al crear cada página: la portada tiene su propio fondo; el resto (índice y contenido) usa el fondo de
    // la plantilla, igual que las páginas del Word.
    let fondoActual: Fondo = 'portada';
    doc.on('pageAdded', () => {
      doc.image(fondoActual === 'portada' ? portada : fondo, 0, 0, { width: ANCHO_A4, height: ALTO_A4 });
      doc.fillColor('#000000');
      doc.x = MARGEN_LATERAL;
      doc.y = MARGEN_SUPERIOR;
    });

    // Página 1: portada, como la de la plantilla de Word: título en negrita con línea debajo, subtítulos en cursiva y, abajo,
    // fecha y responsable.
    doc.addPage();
    const anchoUtil = ANCHO_A4 - MARGEN_LATERAL - MARGEN_DERECHO;
    doc.font('Helvetica-Bold').fontSize(34).fillColor(AZUL_PORTADA).text('ANÁLISIS DE CAPACIDAD', MARGEN_LATERAL, 188, { width: anchoUtil, align: 'center' });
    doc.moveTo(MARGEN_LATERAL, 243).lineTo(ANCHO_A4 - MARGEN_DERECHO, 243).lineWidth(1).strokeColor(AZUL_CLARO).stroke();
    doc.font('Helvetica-Oblique').fontSize(20).fillColor(AZUL_CLARO);
    doc.text(CLIENTE_DEL_INFORME, MARGEN_LATERAL, 362, { width: anchoUtil, align: 'center' });
    doc.text('Informe semanal de capacidad y cotizaciones', MARGEN_LATERAL, 396, { width: anchoUtil, align: 'center' });
    doc.fontSize(9);
    const dato = (etiqueta: string, valor: string, y: number): void => {
      doc.text(`${etiqueta} ${valor}`, MARGEN_LATERAL, y, { width: anchoUtil, align: 'center', characterSpacing: 1 });
    };
    // La fecha es la del momento en que se exporta (no la de la semana del informe).
    const ahora = new Date();
    const fechaDeExportacion = fechaLegible(`${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`);
    dato('Fecha:', fechaDeExportacion, 726);
    dato('Responsable:', documento.responsable, 750);
    doc.fillColor('#000000');

    // Página 2: índice (se completa al final, cuando se sabe en qué página cae cada sección).
    fondoActual = 'contenido';
    doc.addPage();
    const paginaDelIndice = doc.bufferedPageRange().count - 1;

    doc.addPage();
    const paginasDeSecciones: Array<{ titulo: string; pagina: number }> = [];
    const registrar = (titulo: string): void => {
      // Destino con nombre: el índice enlaza acá.
      doc.addNamedDestination(`seccion-${paginasDeSecciones.length}`);
      paginasDeSecciones.push({ titulo, pagina: doc.bufferedPageRange().count });
    };
    const nuevaPaginaDeContenido = (): void => {
      doc.addPage();
      registrar('Graficos del Tablero');
    };

    informe.secciones.forEach((t, indice) => {
      if (indice === 1 && informe.graficos.length > 0) {
        dibujarGraficosPdf(doc, informe.graficos, nuevaPaginaDeContenido);
      }
      if (doc.y > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();
      if (indice > 0) doc.moveDown(0.8);
      registrar(t.titulo);
      doc.font('Helvetica-Bold').fontSize(13).fillColor(AZUL_CLARO).text(t.titulo).fillColor('#000000');
      if (t.nota !== undefined) doc.font('Helvetica-Oblique').fontSize(8).fillColor(AZUL_CLARO).text(t.nota).fillColor('#000000');
      doc.moveDown(0.3);
      if (t.filas.length === 0) {
        doc.font('Helvetica').fontSize(8).text('Sin filas.');
        return;
      }
      const yFinal = dibujarTabla(doc, t, doc.y);
      doc.y = yFinal;
      doc.x = doc.page.margins.left;
    });

    // Índice (con puntos guía) y número de página abajo a la derecha, ahora que se conoce el total.
    doc.switchToPage(paginaDelIndice);
    doc.font('Helvetica-Bold').fontSize(16).fillColor(AZUL).text('Índice', MARGEN_LATERAL, 106);
    let yEntrada = 140;
    for (const [indiceSeccion, s] of paginasDeSecciones.entries()) {
      const x = MARGEN_LATERAL + 12;
      const xFin = ANCHO_A4 - MARGEN_DERECHO;
      doc.font('Helvetica').fontSize(10).fillColor('#000000');
      const ancho = doc.widthOfString(s.titulo);
      const numero = String(s.pagina);
      const anchoNumero = doc.widthOfString(numero);
      doc.text(s.titulo, x, yEntrada, { lineBreak: false });
      const anchoPunto = doc.widthOfString('.');
      const puntos = Math.max(0, Math.floor((xFin - anchoNumero - 4 - (x + ancho + 4)) / anchoPunto));
      doc.text('.'.repeat(puntos), x + ancho + 4, yEntrada, { lineBreak: false });
      doc.text(numero, xFin - anchoNumero, yEntrada, { lineBreak: false });
      // Toda la línea del índice lleva al título correspondiente.
      doc.goTo(x, yEntrada - 2, xFin - x, 14, `seccion-${indiceSeccion}`);
      yEntrada += 20;
    }
    const total = doc.bufferedPageRange().count;
    for (let i = 1; i < total; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(10).fillColor('#000000')
        .text(String(i + 1), ANCHO_A4 - MARGEN_DERECHO - 40, 794, { width: 40, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
