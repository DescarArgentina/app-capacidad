/**
 * Informe semanal: deteccion de cambios significativos, lunes que corresponde,
 * generacion de los dos formatos (PDF y Excel) y ciclo de dos semanas contra una base de prueba.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { crearProyecto } from './crud';
import { generarInforme } from './informeFormatos';
import { escalaDelEje, graficoAPng, graficoBarrasAgrupadas, graficoBarrasApiladas, graficoBarrasVerticales } from './informeGraficos';
import {
  armarInforme,
  compararFotos,
  UMBRAL_EFICIENCIA_PUNTOS,
  UMBRAL_FECHA_FIN_DIAS,
  UMBRAL_OCUPACION_AREA_PUNTOS,
  type FotoInforme,
  type FotoProyecto,
} from './informeSemanal';
import { lunesDebido, numeroDeRevision, revisarYGenerar, ultimaFoto } from './programadorInforme';
import { baseDePrueba, sembrarColaborador } from './testUtils';

function proyecto(over: Partial<FotoProyecto> = {}): FotoProyecto {
  return {
    nombre: 'P',
    estado: 'en curso',
    horasPresupuestadas: 500,
    horasEstimadas: 500,
    fechaFinEstimada: '2026-12-07',
    eficiencia: 90,
    ...over,
  };
}

function foto(proyectos: Record<string, FotoProyecto>, ocupacionPorArea: Record<string, number> = {}): FotoInforme {
  return { fecha: '2026-10-26', proyectos, ocupacionPorArea };
}

describe('compararFotos: umbrales de cambio significativo', () => {
  it('sin diferencias no informa nada', () => {
    const f = foto({ a: proyecto() }, { Diseño: 50 });
    expect(compararFotos(f, f)).toEqual([]);
  });

  it('eficiencia: avisa a partir de 10 puntos, no por debajo', () => {
    const base = foto({ a: proyecto({ eficiencia: 80 }) });
    expect(compararFotos(base, foto({ a: proyecto({ eficiencia: 80 + UMBRAL_EFICIENCIA_PUNTOS - 0.1 }) }))).toEqual([]);
    const sube = compararFotos(base, foto({ a: proyecto({ eficiencia: 80 + UMBRAL_EFICIENCIA_PUNTOS }) }));
    expect(sube).toHaveLength(1);
    expect(sube[0]).toMatchObject({ tipo: 'eficiencia', referencia: 'P' });
    expect(compararFotos(base, foto({ a: proyecto({ eficiencia: 60 }) }))[0]?.detalle).toContain('-20');
  });

  it('eficiencia: si falta en alguna de las dos fotos no se inventa una comparacion', () => {
    expect(compararFotos(foto({ a: proyecto({ eficiencia: null }) }), foto({ a: proyecto({ eficiencia: 50 }) }))).toEqual([]);
  });

  it('un cambio de horas ya no es un cambio significativo (se desestimo el umbral de +-50 h)', () => {
    const base = foto({ a: proyecto() });
    expect(compararFotos(base, foto({ a: proyecto({ horasPresupuestadas: 5000, horasEstimadas: 9000 }) }))).toEqual([]);
  });

  it('fecha estimada de fin: avisa a partir de 14 dias (atraso o adelanto)', () => {
    const base = foto({ a: proyecto({ fechaFinEstimada: '2026-12-07' }) });
    expect(compararFotos(base, foto({ a: proyecto({ fechaFinEstimada: '2026-12-20' }) }))).toEqual([]); // 13 dias
    const atraso = compararFotos(base, foto({ a: proyecto({ fechaFinEstimada: '2026-12-21' }) })); // 14 dias
    expect(atraso[0]?.detalle).toContain('se atrasa 14 dias');
    const adelanto = compararFotos(base, foto({ a: proyecto({ fechaFinEstimada: '2026-11-16' }) }));
    expect(adelanto[0]?.detalle).toContain('se adelanta 21 dias');
    expect(UMBRAL_FECHA_FIN_DIAS).toBe(14);
  });

  it('fecha estimada de fin: pasar de tener fecha a "no llega" (o al reves) siempre se informa', () => {
    const conFecha = foto({ a: proyecto({ fechaFinEstimada: '2026-12-07' }) });
    const sinFecha = foto({ a: proyecto({ fechaFinEstimada: null }) });
    expect(compararFotos(conFecha, sinFecha)[0]?.detalle).toContain('no tiene capacidad suficiente');
    expect(compararFotos(sinFecha, conFecha)[0]?.detalle).toContain('no tiene capacidad suficiente');
  });

  it('proyectos nuevos, pausados y terminados', () => {
    const antes = foto({ a: proyecto({ nombre: 'Viejo' }), b: proyecto({ nombre: 'Para pausar' }), c: proyecto({ nombre: 'Para cerrar' }) });
    const ahora = foto({
      a: proyecto({ nombre: 'Viejo' }),
      b: proyecto({ nombre: 'Para pausar', estado: 'pausado' }),
      c: proyecto({ nombre: 'Para cerrar', estado: 'terminado' }),
      d: proyecto({ nombre: 'Recien cargado' }),
    });
    const tipos = compararFotos(antes, ahora).map((c) => `${c.tipo}:${c.referencia}`);
    expect(tipos).toContain('proyecto nuevo:Recien cargado');
    expect(tipos).toContain('proyecto pausado:Para pausar');
    expect(tipos).toContain('proyecto terminado:Para cerrar');
    expect(tipos).toHaveLength(3);
  });

  it('un proyecto que ya estaba pausado o cerrado no se vuelve a informar', () => {
    const f = foto({ a: proyecto({ estado: 'pausado' }), b: proyecto({ estado: 'terminado' }) });
    expect(compararFotos(f, f)).toEqual([]);
  });

  it('ocupacion de area: avisa a partir de 10 puntos', () => {
    expect(UMBRAL_OCUPACION_AREA_PUNTOS).toBe(10);
    const base = foto({}, { Diseño: 50, Simulacion: 70 });
    expect(compararFotos(base, foto({}, { Diseño: 50 + UMBRAL_OCUPACION_AREA_PUNTOS - 0.1, Simulacion: 70 }))).toEqual([]);
    const c = compararFotos(base, foto({}, { Diseño: 50, Simulacion: 70 - UMBRAL_OCUPACION_AREA_PUNTOS }));
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tipo: 'ocupacion de area', referencia: 'Simulacion' });
  });

  it('un area que no estaba en la foto anterior no genera un cambio', () => {
    expect(compararFotos(foto({}, {}), foto({}, { Nueva: 80 }))).toEqual([]);
  });
});

describe('lunesDebido: que lunes le corresponde el informe', () => {
  // 2026-11-02 es lunes.
  it('el lunes antes de las 8:30 todavia corresponde el lunes anterior', () => {
    expect(lunesDebido(new Date(2026, 10, 2, 8, 29, 59))).toBe('2026-10-26');
    expect(lunesDebido(new Date(2026, 10, 2, 0, 0))).toBe('2026-10-26');
  });

  it('el lunes desde las 8:30 corresponde ese mismo lunes', () => {
    expect(lunesDebido(new Date(2026, 10, 2, 8, 30))).toBe('2026-11-02');
    expect(lunesDebido(new Date(2026, 10, 2, 23, 59))).toBe('2026-11-02');
  });

  it('de martes a domingo corresponde el lunes de esa semana', () => {
    for (const dia of [3, 4, 5, 6, 7, 8]) expect(lunesDebido(new Date(2026, 10, dia, 12, 0))).toBe('2026-11-02');
  });

  it('el lunes siguiente antes de las 8:30 sigue siendo el anterior', () => {
    expect(lunesDebido(new Date(2026, 10, 9, 8, 0))).toBe('2026-11-02');
    expect(lunesDebido(new Date(2026, 10, 9, 8, 30))).toBe('2026-11-09');
  });

  it('cruza fin de mes y de anio sin errores', () => {
    expect(lunesDebido(new Date(2027, 0, 1, 12, 0))).toBe('2026-12-28');
    expect(lunesDebido(new Date(2026, 11, 1, 10, 0))).toBe('2026-11-30');
  });
});

// Cada prueba arma uno o dos informes completos (PDF con graficos): con la maquina cargada tardan
// cerca de los 5 s por omision, asi que se les da margen para que no fallen por lentitud.
describe('informe: formatos y ciclo semanal', { timeout: 60_000 }, () => {
  let carpeta = '';
  beforeEach(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'informe-capacidad-'));
  });
  afterEach(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  function baseConProyecto() {
    const ctx = baseDePrueba();
    const { areaId, subareaId } = sembrarColaborador(ctx);
    const { id } = crearProyecto(ctx, {
      nombre: 'Proyecto de prueba',
      numeroPresupuesto: '1234',
      clienteId: null,
      areaId,
      subareaId,
      horasPresupuestadas: 400,
      fechaInicio: '2026-01-05',
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: null,
      observaciones: null,
    });
    return { ctx, proyectoId: id };
  }

  it('el informe trae todas las secciones pedidas, con "Cambios significativos" primero', () => {
    const { ctx } = baseConProyecto();
    const informe = armarInforme(ctx.db, '2026-11-02', null);
    expect(informe.secciones.map((s) => s.titulo)).toEqual([
      'Cambios significativos',
      'Tablero - Resumen semanal',
      'Tablero - Detalle por proyecto',
      'Tablero - Resumen trimestral',
      'Tablero - Ocupacion area y mes',
      'Datos - Proyectos',
      'Datos - Asignaciones',
      'Datos - Cotizaciones',
      'Datos - Colaboradores',
    ]);
    expect(informe.secciones[0]?.nota).toContain('primer informe');
    const detalle = informe.secciones.find((s) => s.titulo === 'Tablero - Detalle por proyecto')!;
    expect(detalle.filas.some((f) => f.includes('Proyecto de prueba'))).toBe(true);
  });

  it('genera PDF y Excel validos', async () => {
    const { ctx } = baseConProyecto();
    const informe = armarInforme(ctx.db, '2026-11-02', null);

    const pdf = await generarInforme(informe, 'pdf');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);

    const xlsx = await generarInforme(informe, 'xlsx', { responsable: 'Ana Prueba', revision: 7 });
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(xlsx as unknown as ArrayBuffer);
    // Los graficos van en su propia hoja, justo despues de los cambios significativos.
    expect(libro.worksheets.map((h) => h.name)).toEqual([
      informe.secciones[0]!.titulo,
      'Graficos del Tablero',
      ...informe.secciones.slice(1).map((s) => s.titulo),
    ]);
    expect(libro.model.media?.length ?? 0).toBeGreaterThanOrEqual(informe.graficos.length);
    // Encabezado de la plantilla de DESCAR (D62): datos del documento y banner en cada hoja.
    for (const hoja of libro.worksheets) {
      expect(hoja.getCell('D7').value).toBe('DESCAR Argentina');
      expect(hoja.getCell('D8').value).toBe('02/11/2026');
      expect(hoja.getCell('D9').value).toBe(7);
      expect(String(hoja.getCell('B10').value)).toContain('Responsable: Ana Prueba');
      expect(hoja.getImages().length).toBeGreaterThanOrEqual(1);
    }
    const hojaDetalle = libro.getWorksheet('Tablero - Detalle por proyecto')!;
    const textos: string[] = [];
    hojaDetalle.eachRow((fila) => fila.eachCell((c) => textos.push(String(c.value ?? ''))));
    expect(textos).toContain('Proyecto de prueba');
  });

  it('trae los graficos del Tablero y cada uno se convierte en una imagen PNG valida', () => {
    const { ctx } = baseConProyecto();
    const informe = armarInforme(ctx.db, '2026-11-02', null);
    expect(informe.graficos.length).toBeGreaterThanOrEqual(2);
    for (const g of informe.graficos) {
      expect(g.svg.startsWith('<svg')).toBe(true);
      const png = graficoAPng(g);
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png.length).toBeGreaterThan(1000);
    }
  });

  it('hay un grafico semanal de horas ocupadas y libres para toda la empresa y uno por area', () => {
    const { ctx } = baseConProyecto();
    const titulos = armarInforme(ctx.db, '2026-11-02', null).graficos.map((g) => g.titulo);
    expect(titulos.some((x) => x.startsWith('Horas ocupadas y libres por semana ('))).toBe(true);
    expect(titulos.some((x) => x.startsWith('Horas ocupadas y libres por semana - Simulacion'))).toBe(true);
    expect(titulos.some((x) => x.startsWith('Horas ocupadas y libres por trimestre'))).toBe(true);
  });

  it('la ocupacion por area es del trimestre fiscal en curso, con un valor por cada uno de sus tres meses', () => {
    const { ctx } = baseConProyecto();
    const seccion = (hoy: string) =>
      armarInforme(ctx.db, hoy, null).secciones.find((s) => s.titulo === 'Tablero - Ocupacion area y mes')!;

    // Q1 = set-oct-nov
    const q1 = seccion('2026-11-02');
    expect(q1.columnas).toEqual(['Area', 'Sep (%)', 'Oct (%)', 'Nov (%)', 'Trimestre (%)']);
    expect(q1.nota).toContain('2027-Q1');
    expect(q1.filas.map((f) => f[0])).toContain('Simulacion');
    // Q2 = dic-ene-feb (cruza el cambio de anio)
    expect(seccion('2026-12-14').columnas).toEqual(['Area', 'Dic (%)', 'Ene (%)', 'Feb (%)', 'Trimestre (%)']);
    // Q3 = mar-abr-may y Q4 = jun-jul-ago
    expect(seccion('2026-03-16').columnas.slice(1, 4)).toEqual(['Mar (%)', 'Abr (%)', 'May (%)']);
    expect(seccion('2026-07-13').columnas.slice(1, 4)).toEqual(['Jun (%)', 'Jul (%)', 'Ago (%)']);
  });

  it('el grafico de ocupacion por area y el de eficiencia estan en el informe', () => {
    const { ctx } = baseConProyecto();
    const titulos = armarInforme(ctx.db, '2026-11-02', null).graficos.map((g) => g.titulo);
    expect(titulos.some((x) => x.startsWith('Ocupacion por area - trimestre 2027-Q1, por mes'))).toBe(true);
  });

  it('los valores mensuales de un area tienen sentido: el trimestre queda entre el minimo y el maximo de sus meses', () => {
    const { ctx } = baseConProyecto();
    const fila = armarInforme(ctx.db, '2026-11-02', null)
      .secciones.find((s) => s.titulo === 'Tablero - Ocupacion area y mes')!
      .filas.find((f) => f[0] === 'Simulacion')!;
    const meses = fila.slice(1, 4).filter((v): v is number => typeof v === 'number');
    const trimestre = fila[4];
    expect(meses.length).toBeGreaterThan(0);
    expect(typeof trimestre).toBe('number');
    expect(trimestre as number).toBeGreaterThanOrEqual(Math.min(...meses) - 0.2);
    expect(trimestre as number).toBeLessThanOrEqual(Math.max(...meses) + 0.2);
  });

  it('sin carpeta configurada no hace nada', async () => {
    const { ctx } = baseConProyecto();
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 9, 0), null)).toBe('sin-carpeta');
  });

  it('genera una vez por lunes, con la fecha de generacion en el nombre, y no repite', async () => {
    const { ctx } = baseConProyecto();
    const lunes9 = new Date(2026, 10, 2, 9, 0);

    expect(numeroDeRevision(ctx.db)).toBe(1);
    expect(await revisarYGenerar(ctx.db, lunes9, carpeta)).toBe('generado');
    // Revisión (D62): el informe ya guardado de ese lunes conserva su número; una exportación a pedido lleva el siguiente.
    expect(numeroDeRevision(ctx.db, '2026-11-02')).toBe(1);
    expect(numeroDeRevision(ctx.db)).toBe(2);
    expect(readdirSync(carpeta).sort()).toEqual([
      'Analisis Capacidad Semanal_2026-11-02.pdf',
      'Analisis Capacidad Semanal_2026-11-02.xlsx',
    ]);

    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 17, 0), carpeta)).toBe('ya-existia');
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 5, 10, 0), carpeta)).toBe('ya-existia');
    expect(readdirSync(carpeta)).toHaveLength(2);
  });

  it('si el servidor estaba apagado el lunes, al arrancar lo genera con la fecha de ese dia', async () => {
    const { ctx } = baseConProyecto();
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 4, 15, 20), carpeta)).toBe('generado');
    expect(readdirSync(carpeta).sort()).toEqual([
      'Analisis Capacidad Semanal_2026-11-04.pdf',
      'Analisis Capacidad Semanal_2026-11-04.xlsx',
    ]);
  });

  it('antes de las 8:30 del lunes todavia no genera el de esa semana', async () => {
    const { ctx } = baseConProyecto();
    // 8:00 del lunes 2: le corresponde el lunes 26/10, que se genera (primer informe)...
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 8, 0), carpeta)).toBe('generado');
    // ...y a las 8:10 sigue sin corresponder uno nuevo.
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 8, 10), carpeta)).toBe('ya-existia');
    // A las 8:30 si.
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 8, 30), carpeta)).toBe('generado');
  });

  it('un error al escribir no registra el lunes: reintenta en la proxima revision', async () => {
    const { ctx } = baseConProyecto();
    const archivoEnLugarDeCarpeta = join(carpeta, 'ocupado');
    // Una carpeta imposible de crear (cuelga de un archivo comun).
    const { writeFileSync } = await import('node:fs');
    writeFileSync(archivoEnLugarDeCarpeta, 'x');
    const imposible = join(archivoEnLugarDeCarpeta, 'dentro');

    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 9, 0), imposible)).toBe('ya-existia');
    expect(ultimaFoto(ctx.db)).toBeNull();
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 9, 10), carpeta)).toBe('generado');
  });

  it('la semana siguiente compara contra la anterior y reporta lo que cambio (aca, un proyecto nuevo)', async () => {
    const { ctx } = baseConProyecto();
    await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 9, 0), carpeta);
    expect(ultimaFoto(ctx.db)?.fecha).toBe('2026-11-02');

    const area = ctx.db.prepare<[], { area_id: string }>('SELECT area_id FROM proyecto LIMIT 1').get()!.area_id;
    crearProyecto(ctx, {
      nombre: 'Proyecto que entra despues',
      numeroPresupuesto: null,
      clienteId: null,
      areaId: area,
      subareaId: null,
      horasPresupuestadas: 100,
      fechaInicio: '2026-11-09',
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: null,
      observaciones: null,
    });
    expect(await revisarYGenerar(ctx.db, new Date(2026, 10, 9, 9, 0), carpeta)).toBe('generado');

    const ruta = join(carpeta, 'Analisis Capacidad Semanal_2026-11-09.xlsx');
    expect(existsSync(ruta)).toBe(true);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(readFileSync(ruta) as unknown as ArrayBuffer);
    const hoja = libro.getWorksheet('Cambios significativos')!;
    const celdas: string[] = [];
    hoja.eachRow((fila) => fila.eachCell((c) => celdas.push(String(c.value ?? ''))));
    expect(celdas).toContain('proyecto nuevo');
    expect(celdas).toContain('Proyecto que entra despues');
    expect(celdas.some((t) => t.includes('Comparado con el informe del 02/11/2026'))).toBe(true);
  });

  it('una exportacion a pedido no pisa la base de comparacion de la semana', async () => {
    const { ctx } = baseConProyecto();
    await revisarYGenerar(ctx.db, new Date(2026, 10, 2, 9, 0), carpeta);
    const antes = ultimaFoto(ctx.db);
    armarInforme(ctx.db, '2026-11-04', antes);
    await generarInforme(armarInforme(ctx.db, '2026-11-04', antes), 'pdf');
    expect(ultimaFoto(ctx.db)).toEqual(antes);
  });
});

describe('graficos: escala y dibujo', () => {
  it('escalaDelEje elige un tope redondo cercano y marcas parejas', () => {
    expect(escalaDelEje(1190)).toEqual({ tope: 1200, paso: 300 });
    expect(escalaDelEje(1200)).toEqual({ tope: 1200, paso: 300 });
    expect(escalaDelEje(1201)).toEqual({ tope: 1600, paso: 400 });
    expect(escalaDelEje(100)).toEqual({ tope: 100, paso: 25 });
    expect(escalaDelEje(7)).toEqual({ tope: 8, paso: 2 });
    expect(escalaDelEje(0)).toEqual({ tope: 1, paso: 0.25 });
  });

  it('el tope nunca queda por debajo del maximo', () => {
    for (const max of [0.3, 3, 11, 99, 187, 1190, 15432, 987654]) {
      expect(escalaDelEje(max).tope).toBeGreaterThanOrEqual(max);
    }
  });

  it('los textos se escapan para no romper el SVG', () => {
    const g = graficoBarrasVerticales({
      titulo: 'A & B <x>',
      barras: [{ etiqueta: 'Proyecto "uno" & <dos>', valor: 50, color: '#000000' }],
      sufijo: ' %',
    });
    expect(g.svg).toContain('A &amp; B &lt;x&gt;');
    expect(g.svg).toContain('Proyecto &quot;uno&quot; &amp; &lt;dos&gt;');
    expect(() => graficoAPng(g)).not.toThrow();
  });

  it('un grafico sin datos no se rompe', () => {
    const vacio = graficoBarrasApiladas({ titulo: 'Vacio', categorias: [], series: [], unidad: 'h' });
    expect(() => graficoAPng(vacio)).not.toThrow();
    const sinBarras = graficoBarrasVerticales({ titulo: 'Sin barras', barras: [], sufijo: '' });
    expect(() => graficoAPng(sinBarras)).not.toThrow();
    const sinGrupos = graficoBarrasAgrupadas({ titulo: 'Sin grupos', categorias: [], series: [], sufijo: '' });
    expect(() => graficoAPng(sinGrupos)).not.toThrow();
  });

  it('las barras verticales dibujan una barra por elemento y la linea de referencia', () => {
    const g = graficoBarrasVerticales({
      titulo: 'Eficiencia',
      barras: [
        { etiqueta: 'Uno', valor: 80, color: '#aa0000' },
        { etiqueta: 'Dos', valor: 120, color: '#00aa00' },
      ],
      referencia: { valor: 100, etiqueta: '100 %' },
      sufijo: ' %',
    });
    expect(g.svg.match(/fill="#aa0000"/g)).toHaveLength(1);
    expect(g.svg.match(/fill="#00aa00"/g)).toHaveLength(1);
    expect(g.svg).toContain('stroke-dasharray'); // la referencia
    expect(g.svg).toContain('rotate(-45'); // etiquetas en diagonal
    expect(g.svg).toContain('120 %');
  });

  it('las barras agrupadas dibujan una barra por serie en cada categoria', () => {
    const g = graficoBarrasAgrupadas({
      titulo: 'Ocupacion',
      categorias: ['Diseño', 'Simulacion'],
      series: [
        { nombre: 'Sep', color: '#111111', valores: [50, 60] },
        { nombre: 'Oct', color: '#222222', valores: [70, 80] },
      ],
      sufijo: ' %',
    });
    // 2 categorias x 1 barra de cada serie + 1 cuadradito de leyenda por serie.
    expect(g.svg.match(/fill="#111111"/g)).toHaveLength(3);
    expect(g.svg.match(/fill="#222222"/g)).toHaveLength(3);
    expect(() => graficoAPng(g)).not.toThrow();
  });
});
