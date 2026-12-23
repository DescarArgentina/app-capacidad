/**
 * Graficos del informe, dibujados como SVG (texto puro, sin dependencias de dibujo) y
 * convertidos a imagen solo al momento de armar el PDF o el Excel. Colores: los
 * mismos de la aplicacion.
 */

import { Resvg } from '@resvg/resvg-js';

export interface GraficoInforme {
  titulo: string;
  svg: string;
  /** Tamano logico del grafico, en pixeles. */
  ancho: number;
  alto: number;
}

export const COLORES = {
  ocupado: '#2f6f9f',
  libre: '#dfe3e8',
  objetivo: '#c0392b',
  bien: '#2f6b4f',
  mal: '#c47a7a',
  texto: '#1c2530',
  tenue: '#5b6675',
  rejilla: '#e6e9ed',
} as const;

const FUENTE = 'Arial, Helvetica, sans-serif';

const escapar = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const numero = (n: number, decimales = 0): string => n.toLocaleString('es-AR', { maximumFractionDigits: decimales });

const recortar = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

/** Maximo "redondo" por encima de `max` y un paso cómodo para las marcas del eje. */
export function escalaDelEje(max: number): { tope: number; paso: number } {
  if (!(max > 0)) return { tope: 1, paso: 0.25 };
  const exponente = Math.floor(Math.log10(max));
  const base = 10 ** exponente;
  for (const m of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) {
    const paso = (m * base) / 4;
    const tope = paso * 4;
    if (tope >= max - 1e-9) return { tope, paso };
  }
  return { tope: 10 * base, paso: (10 * base) / 4 };
}

interface SerieApilada {
  nombre: string;
  color: string;
  valores: number[];
}

export function graficoBarrasApiladas(opciones: {
  titulo: string;
  categorias: string[];
  series: SerieApilada[];
  linea?: { nombre: string; color: string; valores: number[] };
  unidad: string;
  /** Cada cuantas categorias se escribe la etiqueta del eje X. */
  etiquetaCada?: number;
  ancho?: number;
  alto?: number;
}): GraficoInforme {
  const ancho = opciones.ancho ?? 860;
  const alto = opciones.alto ?? 340;
  const m = { izq: 64, der: 20, arr: 56, aba: 46 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const n = opciones.categorias.length;
  const totales = opciones.categorias.map((_, i) => opciones.series.reduce((s, serie) => s + (serie.valores[i] ?? 0), 0));
  const maximo = Math.max(0, ...totales, ...(opciones.linea?.valores ?? [0]));
  const { tope, paso } = escalaDelEje(maximo);
  const y = (v: number): number => m.arr + h - (v / tope) * h;
  const anchoCategoria = n === 0 ? w : w / n;
  const anchoBarra = Math.max(2, anchoCategoria * 0.7);
  const cada = opciones.etiquetaCada ?? Math.max(1, Math.ceil(n / 12));

  const partes: string[] = [];
  partes.push(`<text x="${m.izq}" y="22" font-size="16" font-weight="bold" fill="${COLORES.texto}">${escapar(opciones.titulo)}</text>`);

  // leyenda
  let xLeyenda = m.izq;
  const elementosLeyenda = [
    ...opciones.series.map((s) => ({ nombre: s.nombre, color: s.color, linea: false })),
    ...(opciones.linea ? [{ nombre: opciones.linea.nombre, color: opciones.linea.color, linea: true }] : []),
  ];
  for (const e of elementosLeyenda) {
    partes.push(
      e.linea
        ? `<line x1="${xLeyenda}" y1="40" x2="${xLeyenda + 16}" y2="40" stroke="${e.color}" stroke-width="2.5"/>`
        : `<rect x="${xLeyenda}" y="34" width="14" height="12" fill="${e.color}"/>`,
    );
    partes.push(`<text x="${xLeyenda + 22}" y="45" font-size="12" fill="${COLORES.tenue}">${escapar(e.nombre)}</text>`);
    xLeyenda += 30 + e.nombre.length * 6.6;
  }

  // rejilla y eje Y
  for (let v = 0; v <= tope + 1e-9; v += paso) {
    const yy = y(v);
    partes.push(`<line x1="${m.izq}" y1="${yy}" x2="${m.izq + w}" y2="${yy}" stroke="${COLORES.rejilla}" stroke-width="1"/>`);
    partes.push(`<text x="${m.izq - 8}" y="${yy + 4}" font-size="11" text-anchor="end" fill="${COLORES.tenue}">${numero(v, paso < 1 ? 1 : 0)}</text>`);
  }
  partes.push(`<text x="14" y="${m.arr + h / 2}" font-size="11" fill="${COLORES.tenue}" transform="rotate(-90 14 ${m.arr + h / 2})" text-anchor="middle">${escapar(opciones.unidad)}</text>`);

  // barras apiladas
  opciones.categorias.forEach((categoria, i) => {
    const x = m.izq + i * anchoCategoria + (anchoCategoria - anchoBarra) / 2;
    let acumulado = 0;
    for (const serie of opciones.series) {
      const valor = Math.max(0, serie.valores[i] ?? 0);
      if (valor > 0) {
        const yTop = y(acumulado + valor);
        const alturaBarra = y(acumulado) - yTop;
        partes.push(`<rect x="${x.toFixed(2)}" y="${yTop.toFixed(2)}" width="${anchoBarra.toFixed(2)}" height="${alturaBarra.toFixed(2)}" fill="${serie.color}"/>`);
      }
      acumulado += valor;
    }
    if (i % cada === 0) {
      partes.push(`<text x="${(x + anchoBarra / 2).toFixed(2)}" y="${m.arr + h + 16}" font-size="10.5" text-anchor="middle" fill="${COLORES.tenue}">${escapar(categoria)}</text>`);
    }
  });

  // linea (objetivo)
  if (opciones.linea !== undefined && n > 0) {
    const puntos = opciones.linea.valores
      .map((v, i) => `${(m.izq + i * anchoCategoria + anchoCategoria / 2).toFixed(2)},${y(v).toFixed(2)}`)
      .join(' ');
    partes.push(`<polyline points="${puntos}" fill="none" stroke="${opciones.linea.color}" stroke-width="2.5" stroke-linejoin="round"/>`);
  }

  partes.push(`<line x1="${m.izq}" y1="${m.arr + h}" x2="${m.izq + w}" y2="${m.arr + h}" stroke="${COLORES.tenue}" stroke-width="1"/>`);
  return envolver(opciones.titulo, partes, ancho, alto);
}

/** Rotula el eje X con textos en diagonal, para que entren nombres largos de proyecto. */
const rotulo = (x: number, y: number, texto: string): string =>
  `<text x="${x.toFixed(2)}" y="${y}" font-size="11" text-anchor="end" fill="${COLORES.texto}" transform="rotate(-45 ${x.toFixed(2)} ${y})">${escapar(texto)}</text>`;

/** Una barra vertical por elemento (por ejemplo, la eficiencia de cada proyecto). */
export function graficoBarrasVerticales(opciones: {
  titulo: string;
  barras: Array<{ etiqueta: string; valor: number; color: string }>;
  /** Linea horizontal de referencia (por ejemplo el 100 %). */
  referencia?: { valor: number; etiqueta: string };
  sufijo: string;
  ancho?: number;
  alto?: number;
}): GraficoInforme {
  const ancho = opciones.ancho ?? 860;
  const alto = opciones.alto ?? 440;
  const m = { izq: 58, der: 24, arr: 56, aba: 170 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const n = opciones.barras.length;
  const maximo = Math.max(0, ...opciones.barras.map((b) => b.valor), opciones.referencia?.valor ?? 0);
  const { tope, paso } = escalaDelEje(maximo);
  const y = (v: number): number => m.arr + h - (Math.max(0, v) / tope) * h;
  const anchoCategoria = n === 0 ? w : w / n;
  const anchoBarra = Math.max(4, Math.min(46, anchoCategoria * 0.62));

  const partes: string[] = [];
  partes.push(`<text x="${m.izq}" y="22" font-size="16" font-weight="bold" fill="${COLORES.texto}">${escapar(opciones.titulo)}</text>`);
  for (let v = 0; v <= tope + 1e-9; v += paso) {
    partes.push(`<line x1="${m.izq}" y1="${y(v)}" x2="${m.izq + w}" y2="${y(v)}" stroke="${COLORES.rejilla}" stroke-width="1"/>`);
    partes.push(`<text x="${m.izq - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${COLORES.tenue}">${numero(v)}${opciones.sufijo}</text>`);
  }
  opciones.barras.forEach((b, i) => {
    const x = m.izq + i * anchoCategoria + (anchoCategoria - anchoBarra) / 2;
    const yTop = y(b.valor);
    partes.push(`<rect x="${x.toFixed(2)}" y="${yTop.toFixed(2)}" width="${anchoBarra.toFixed(2)}" height="${Math.max(1, m.arr + h - yTop).toFixed(2)}" fill="${b.color}"/>`);
    partes.push(`<text x="${(x + anchoBarra / 2).toFixed(2)}" y="${(yTop - 5).toFixed(2)}" font-size="10.5" text-anchor="middle" fill="${COLORES.tenue}">${numero(b.valor, 0)}${opciones.sufijo}</text>`);
    partes.push(rotulo(x + anchoBarra / 2 + 4, m.arr + h + 14, recortar(b.etiqueta, 30)));
  });
  if (opciones.referencia !== undefined) {
    const yr = y(opciones.referencia.valor);
    partes.push(`<line x1="${m.izq}" y1="${yr}" x2="${m.izq + w}" y2="${yr}" stroke="${COLORES.objetivo}" stroke-width="2" stroke-dasharray="5 4"/>`);
    partes.push(`<text x="${m.izq + w}" y="${yr - 5}" font-size="11" text-anchor="end" fill="${COLORES.objetivo}">${escapar(opciones.referencia.etiqueta)}</text>`);
  }
  partes.push(`<line x1="${m.izq}" y1="${m.arr + h}" x2="${m.izq + w}" y2="${m.arr + h}" stroke="${COLORES.tenue}" stroke-width="1"/>`);
  return envolver(opciones.titulo, partes, ancho, alto);
}

/** Barras verticales agrupadas: varias series una al lado de la otra dentro de cada categoria. */
export function graficoBarrasAgrupadas(opciones: {
  titulo: string;
  categorias: string[];
  series: SerieApilada[];
  sufijo: string;
  ancho?: number;
  alto?: number;
}): GraficoInforme {
  const ancho = opciones.ancho ?? 860;
  const alto = opciones.alto ?? 380;
  const m = { izq: 58, der: 24, arr: 62, aba: 54 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const n = opciones.categorias.length;
  const k = Math.max(1, opciones.series.length);
  const maximo = Math.max(0, ...opciones.series.flatMap((s) => s.valores));
  const { tope, paso } = escalaDelEje(maximo);
  const y = (v: number): number => m.arr + h - (Math.max(0, v) / tope) * h;
  const anchoGrupo = n === 0 ? w : w / n;
  const anchoBarra = Math.max(3, Math.min(34, (anchoGrupo * 0.8) / k));

  const partes: string[] = [];
  partes.push(`<text x="${m.izq}" y="22" font-size="16" font-weight="bold" fill="${COLORES.texto}">${escapar(opciones.titulo)}</text>`);
  let xLeyenda = m.izq;
  for (const s of opciones.series) {
    partes.push(`<rect x="${xLeyenda}" y="34" width="14" height="12" fill="${s.color}"/>`);
    partes.push(`<text x="${xLeyenda + 22}" y="45" font-size="12" fill="${COLORES.tenue}">${escapar(s.nombre)}</text>`);
    xLeyenda += 34 + s.nombre.length * 6.6;
  }
  for (let v = 0; v <= tope + 1e-9; v += paso) {
    partes.push(`<line x1="${m.izq}" y1="${y(v)}" x2="${m.izq + w}" y2="${y(v)}" stroke="${COLORES.rejilla}" stroke-width="1"/>`);
    partes.push(`<text x="${m.izq - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${COLORES.tenue}">${numero(v)}${opciones.sufijo}</text>`);
  }
  opciones.categorias.forEach((categoria, i) => {
    const x0 = m.izq + i * anchoGrupo + (anchoGrupo - anchoBarra * k) / 2;
    opciones.series.forEach((serie, j) => {
      const valor = serie.valores[i] ?? 0;
      const x = x0 + j * anchoBarra;
      const yTop = y(valor);
      partes.push(`<rect x="${x.toFixed(2)}" y="${yTop.toFixed(2)}" width="${(anchoBarra - 1).toFixed(2)}" height="${Math.max(valor > 0 ? 1 : 0, m.arr + h - yTop).toFixed(2)}" fill="${serie.color}"/>`);
      partes.push(`<text x="${(x + (anchoBarra - 1) / 2).toFixed(2)}" y="${(yTop - 4).toFixed(2)}" font-size="9.5" text-anchor="middle" fill="${COLORES.tenue}">${numero(valor, 0)}</text>`);
    });
    partes.push(`<text x="${(m.izq + i * anchoGrupo + anchoGrupo / 2).toFixed(2)}" y="${m.arr + h + 18}" font-size="11.5" text-anchor="middle" fill="${COLORES.texto}">${escapar(recortar(categoria, 16))}</text>`);
  });
  partes.push(`<line x1="${m.izq}" y1="${m.arr + h}" x2="${m.izq + w}" y2="${m.arr + h}" stroke="${COLORES.tenue}" stroke-width="1"/>`);
  return envolver(opciones.titulo, partes, ancho, alto);
}

function envolver(titulo: string, partes: string[], ancho: number, alto: number): GraficoInforme {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}" font-family="${FUENTE}">` +
    `<rect width="${ancho}" height="${alto}" fill="#ffffff"/>${partes.join('')}</svg>`;
  return { titulo, svg, ancho, alto };
}

/** Imagen PNG del grafico, al doble de resolucion para que se vea nitida al imprimir. */
export function graficoAPng(g: GraficoInforme): Buffer {
  const resvg = new Resvg(g.svg, { fitTo: { mode: 'width', value: g.ancho * 4 }, font: { loadSystemFonts: true, defaultFontFamily: 'Arial' } });
  return Buffer.from(resvg.render().asPng());
}
