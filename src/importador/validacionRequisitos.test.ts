/**
 * VALIDACION DE REQUISITOS (QA independiente) - seccion 22 (importacion desde Excel) y punto 24.6.
 *
 * Trazabilidad contra `docs/especificacion-original.md` (secciones 22, 23 y 24.6) y las decisiones
 * posteriores de `DECISIONES.md` (D3, D18, D19, D37, que prevalecen sobre la especificacion).
 * Hasta ahora el importador no tenia ninguna prueba automatizada propia.
 *
 * Convenciones:
 *  - Cada prueba arma su propio .xlsx chico en una carpeta temporal del sistema (se borra al final)
 *    y una base SQLite EN MEMORIA: nunca se toca `datos/capacidad.db`.
 *  - La estructura de las hojas replica la del archivo real (titulo en la fila 1, ayudas en las
 *    filas 2 y 3, encabezados reales en la fila 4; `Parametros` con encabezados en la fila 3).
 *  - Los hallazgos de la validacion inicial (marcados antes con `it.fails` y "(HALLAZGO)") ya
 *    estan corregidos en el importador y figuran como pruebas normales, con "(CORREGIDO)".
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { calcularModoReal } from '../motor/motor';
import {
  actualizarParametro,
  crearArea,
  crearCliente,
  crearColaborador,
  crearExcepcion,
  crearProyecto,
  crearSubarea,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
} from '../servidor/crud';
import { abrirBase, USUARIO_IMPORTACION, USUARIO_SISTEMA, type BaseDatos } from '../servidor/db';
import { cargarDatosModelo } from '../servidor/repositorio';
import { aplicarImportacion } from './aplicar';
import { analizarImportacion, resumir, separarArea, type PlanImportacion } from './importador';

// ---------------------------------------------------------------------------
// Armado de planillas de prueba
// ---------------------------------------------------------------------------

type Fila = unknown[];
interface Planilla {
  colaboradores: Fila[];
  ausencias: Fila[];
  excepciones: Fila[];
  proyectos: Fila[];
  cotizaciones: Fila[];
  asignaciones: Fila[];
  parametros: Fila[];
}

const f = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

/** Planilla valida de referencia: 4 personas, 3 proyectos, 1 cotizacion, 3 asignaciones. */
function planillaBase(): Planilla {
  return {
    colaboradores: [
      ['Ana', 'Diseño', 45, f('2025-01-06'), null],
      ['Beto', 'Simulacion - Procesos', 45, f('2025-01-06'), null],
      ['Carla', 'Simulacion - Análisis Estructural', 40, f('2025-01-06'), null],
      ['Dario', 'Deplm', 45, f('2024-01-01'), f('2026-03-02')],
    ],
    // Fecha, Nombre_Persona, Vacaciones, Enfermedad, Estudio, Otros, Extra
    ausencias: [
      [f('2026-02-02'), 'Ana', 9, 0, 0, 0, 0],
      [f('2026-02-09'), 'Beto', 0, 4.5, 0, 0, 3],
    ],
    excepciones: [[f('2026-02-23'), 'Feriado carnaval', 9]],
    proyectos: [
      ['P1 Proc', 'Simulacion - Procesos', 100, f('2026-01-05'), f('2026-06-30'), null, 2, ''],
      ['P2 AE', 'Simulacion - Análisis Estructural', 200, f('2026-02-02'), null, null, null, 'nota de aclaracion'],
      ['P3 Diseno', 'Diseño', 80, f('2026-01-12'), null, null, 1, ''],
    ],
    cotizaciones: [['Cot A', 'Simulacion - Procesos', 50, f('2026-03-02'), null, 1]],
    // Nombre_Persona, Nombre_Proyecto, Fecha_Desde, Fecha_Hasta, Peso_Dedicacion
    asignaciones: [
      ['Beto', 'P1 Proc', f('2026-01-05'), null, 0.5],
      ['Beto', 'P2 AE', null, null, 0.3], // sin Fecha_Desde: se deriva (D19)
      ['Carla', 'P2 AE', f('2026-02-02'), null, null], // sin peso: dedicacion exclusiva (D18)
    ],
    parametros: [
      ['punto_de_equilibrio_horas', 680, 'Horas minimas'],
      ['eficiencia_inicial', 0.8, 'Eficiencia'],
      ['horizonte_semanas', 50, 'Horizonte'],
    ],
  };
}

function hoja(wb: ExcelJS.Workbook, nombre: string, encabezados: string[], filas: Fila[], filaEncabezados = 4): void {
  const ws = wb.addWorksheet(nombre);
  ws.getCell(1, 1).value = `Titulo de ${nombre}`;
  ws.getCell(2, 1).value = 'Texto de ayuda con espacios y puntuacion, no es un encabezado.';
  if (filaEncabezados === 4) ws.getCell(3, 1).value = 'Otra linea de ayuda, tampoco.';
  encabezados.forEach((e, i) => {
    ws.getCell(filaEncabezados, i + 1).value = e;
  });
  filas.forEach((fila, r) =>
    fila.forEach((valor, c) => {
      if (valor !== null && valor !== undefined) {
        ws.getCell(filaEncabezados + 1 + r, c + 1).value = valor as ExcelJS.CellValue;
      }
    }),
  );
}

let carpeta = '';
let contador = 0;

beforeAll(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'qa-importador-'));
});
afterAll(() => {
  rmSync(carpeta, { recursive: true, force: true });
});

async function escribirPlanilla(p: Planilla): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('INSTRUCTIVO').getCell(1, 1).value = 'Documentacion, no se importa';
  hoja(wb, 'Colaboradores', ['Nombre_Persona', 'Area', 'Horas_Por_Semana', 'Fecha_Alta', 'Fecha_Baja'], p.colaboradores);
  hoja(
    wb,
    'Ausencias',
    ['Fecha', 'Nombre_Persona', 'Horas_Vacaciones', 'Horas_Enfermedad', 'Horas_Estudio', 'Horas_Otros', 'Horas_Extra_Semana'],
    p.ausencias,
  );
  hoja(wb, 'Excepciones_Semanales', ['Fecha', 'Motivo', 'Horas_A_Descontar'], p.excepciones);
  hoja(
    wb,
    'Proyectos',
    ['Nombre_Proyecto', 'Area', 'Horas_Totales', 'Fecha_Inicio', 'Fecha_Deadline', 'Fecha_Fin_Real', 'Peso_Prioridad', 'Aclaracion hs'],
    p.proyectos,
  );
  hoja(
    wb,
    'Proyectos_Cotizacion',
    ['Nombre_Proyecto', 'Area', 'Horas_Totales', 'Fecha_Inicio', 'Fecha_Deadline', 'Peso_Prioridad'],
    p.cotizaciones,
  );
  hoja(
    wb,
    'Asignaciones_Proyecto',
    ['Nombre_Persona', 'Nombre_Proyecto', 'Fecha_Desde', 'Fecha_Hasta', 'Peso_Dedicacion'],
    p.asignaciones,
  );
  hoja(wb, 'Parametros', ['parametro', 'valor', 'descripcion'], p.parametros, 3);
  contador += 1;
  const ruta = join(carpeta, `planilla-${contador}.xlsx`);
  await wb.xlsx.writeFile(ruta);
  return ruta;
}

async function analizar(modificar: (p: Planilla) => void = () => undefined): Promise<PlanImportacion> {
  const p = planillaBase();
  modificar(p);
  return analizarImportacion(await escribirPlanilla(p));
}

const errores = (plan: PlanImportacion) => plan.problemas.filter((x) => x.gravedad === 'error');
const avisos = (plan: PlanImportacion) => plan.problemas.filter((x) => x.gravedad === 'aviso');

const cuenta = (db: BaseDatos, tabla: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get() as { n: number }).n;

// ===========================================================================
// 22 - Mapeo de hojas y columnas, vista previa, resumen
// ===========================================================================

describe('S22 - mapeo de hojas y columnas, vista previa y resumen', () => {
  it('22-01: mapea cada hoja y columna de la tabla de la seccion 22 (encabezados en la fila 4, Parametros en la 3)', async () => {
    const plan = await analizar();
    expect(errores(plan)).toEqual([]);
    expect(plan.hojasEncontradas).toContain('INSTRUCTIVO'); // se lee pero no se importa
    expect(plan.colaboradores).toHaveLength(4);
    expect(plan.colaboradores[3]).toMatchObject({
      nombre: 'Dario', area: 'Deplm', subarea: null, horasPorSemana: 45, fechaAlta: '2024-01-01', fechaBaja: '2026-03-02',
    });
    // Ausencias: columnas Horas_* = tipos (en minuscula), Horas_Extra_Semana aparte.
    expect(plan.ausencias[0]).toMatchObject({ nombrePersona: 'Ana', semana: '2026-02-02', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 });
    expect(plan.ausencias[1]).toMatchObject({ nombrePersona: 'Beto', horasPorTipo: { enfermedad: 4.5 }, horasExtra: 3 });
    expect(plan.excepciones[0]).toMatchObject({ semana: '2026-02-23', motivo: 'Feriado carnaval', horasADescontar: 9 });
    expect(plan.proyectos[0]).toMatchObject({
      nombre: 'P1 Proc', area: 'Simulacion', subarea: 'Procesos', horasTotales: 100, fechaInicio: '2026-01-05',
      fechaDeadline: '2026-06-30', fechaFinReal: null, pesoPrioridad: 2,
    });
    expect(plan.proyectos[1]?.observaciones).toBe('nota de aclaracion'); // columna extra "Aclaracion hs"
    expect(plan.cotizaciones[0]).toMatchObject({ nombre: 'Cot A', horasTotales: 50, pesoPrioridad: 1, estado: 'Activo' });
    expect(plan.asignaciones[0]).toMatchObject({ nombrePersona: 'Beto', nombreProyecto: 'P1 Proc', fechaDesde: '2026-01-05', fechaHasta: null, pesoDedicacion: 0.5 });
    // Parametros: se traducen las claves del Excel a las internas.
    const claves = Object.fromEntries(plan.parametros.map((p) => [p.clave, p.valor]));
    expect(claves).toMatchObject({ objetivo_ocupacion: 0.8, eficiencia_base: 0.8 });
    // Los puntos de equilibrio en horas del Excel viejo ya no se importan (D55): el objetivo es un porcentaje.
    expect(claves).not.toHaveProperty('objetivo_horas_semana');
    expect(avisos(plan).some((a) => /objetivo/i.test(a.mensaje) && /D55/.test(a.mensaje))).toBe(true);
    // El horizonte ya no es un parametro (D54): un Excel viejo que lo traiga se ignora.
    expect(claves).not.toHaveProperty('horizonte_semanas');
    expect(avisos(plan).some((a) => /horizonte/i.test(a.mensaje) && /D54/.test(a.mensaje))).toBe(true);
  });

  it('22-02: la cantidad de columnas de tipo de ausencia puede variar (una columna Horas_* nueva se acepta como tipo nuevo)', async () => {
    const p = planillaBase();
    const ruta = await escribirPlanilla(p);
    // Se reescribe la hoja con una columna extra Horas_Capacitacion.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(ruta);
    const ws = wb.getWorksheet('Ausencias')!;
    ws.getCell(4, 8).value = 'Horas_Capacitacion';
    ws.getCell(5, 8).value = 6;
    const ruta2 = join(carpeta, 'ausencias-extra.xlsx');
    await wb.xlsx.writeFile(ruta2);
    const plan = await analizarImportacion(ruta2);
    expect(errores(plan)).toEqual([]);
    expect(plan.ausencias[0]?.horasPorTipo).toMatchObject({ vacaciones: 9, capacitacion: 6 });
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    expect((db.prepare("SELECT etiqueta FROM tipo_ausencia WHERE clave = 'capacitacion'").get() as { etiqueta: string }).etiqueta).toBe('Capacitacion');
  });

  it('22-03: la separacion Area/Subarea se PROPONE en el plan, antes de escribir nada, con el texto original y las filas afectadas', async () => {
    const plan = await analizar();
    const porTexto = new Map(plan.separaciones.map((s) => [s.textoOriginal, s]));
    expect(porTexto.get('Simulacion - Procesos')).toMatchObject({ area: 'Simulacion', subarea: 'Procesos', ocurrencias: 3 });
    expect(porTexto.get('Simulacion - Procesos')?.hojas).toEqual(['Colaboradores', 'Proyectos', 'Proyectos_Cotizacion']);
    expect(porTexto.get('Simulacion - Análisis Estructural')).toMatchObject({ area: 'Simulacion', subarea: 'Análisis Estructural' });
    expect(porTexto.get('Diseño')).toMatchObject({ area: 'Diseño', subarea: null });
    // analizar no escribe: el plan es solo datos, sin base de por medio.
    expect(separarArea('Simulacion - Procesos')).toEqual({ area: 'Simulacion', subarea: 'Procesos' });
    expect(separarArea('Diseño')).toEqual({ area: 'Diseño', subarea: null });
    expect(separarArea('Simulacion-Procesos')).toEqual({ area: 'Simulacion-Procesos', subarea: null }); // solo el patron "Texto - Texto"
  });

  it('22-04: resumen de filas por hoja, y la lista de problemas distingue errores de avisos (con hoja, fila y campo)', async () => {
    const plan = await analizar((p) => {
      p.proyectos[0]![2] = -5;
    });
    const resumen = resumir(plan);
    expect(Object.fromEntries(resumen.porHoja.map((h) => [h.hoja, h.filas]))).toMatchObject({
      Colaboradores: 4, Ausencias: 2, Excepciones_Semanales: 1, Proyectos: 2, Proyectos_Cotizacion: 1, Asignaciones_Proyecto: 3,
    });
    expect(resumen.errores).toBeGreaterThan(0);
    const e = errores(plan).find((x) => x.campo === 'Horas_Totales');
    expect(e).toMatchObject({ hoja: 'Proyectos', fila: 5, gravedad: 'error' });
  });

  it('22-05: aplicarImportacion se NIEGA a escribir si el plan tiene errores (no se importa a medias)', async () => {
    const plan = await analizar((p) => {
      p.proyectos[0]![2] = -5;
    });
    const db = abrirBase({ enMemoria: true });
    expect(() => aplicarImportacion(db, plan, { modo: 'reemplazar' })).toThrow(/error/i);
    expect(cuenta(db, 'proyecto')).toBe(0);
    expect(cuenta(db, 'colaborador')).toBe(0);
  });
});

// ===========================================================================
// 22 - Validaciones antes de guardar (filas con problemas)
// ===========================================================================

describe('S22 - validaciones: lista de filas con problemas', () => {
  const casos: Array<[string, (p: Planilla) => void, RegExp]> = [
    ['fecha de texto no interpretable', (p) => { p.proyectos[1]![3] = 'abc'; }, /fecha/i],
    ['horas totales negativas', (p) => { p.proyectos[0]![2] = -5; }, /mayor que cero/i],
    ['horas totales en cero', (p) => { p.proyectos[0]![2] = 0; }, /mayor que cero/i],
    ['horas por semana negativas', (p) => { p.colaboradores[0]![2] = -3; }, /mayor que cero/i],
    ['horas de ausencia negativas', (p) => { p.ausencias[0]![2] = -2; }, /negativo/i],
    ['horas extra negativas', (p) => { p.ausencias[1]![6] = -1; }, /negativo/i],
    ['horas a descontar negativas', (p) => { p.excepciones[0]![2] = -1; }, /negativo/i],
    ['area de proyecto inexistente entre las areas de Colaboradores', (p) => { p.proyectos[0]![1] = 'Marketing'; }, /no existe entre las areas/i],
    ['persona inexistente en Ausencias', (p) => { p.ausencias[0]![1] = 'Zoe'; }, /no existe en la hoja Colaboradores/i],
    ['persona inexistente en Asignaciones', (p) => { p.asignaciones[0]![0] = 'Zoe'; }, /no existe en la hoja Colaboradores/i],
    ['proyecto inexistente en Asignaciones', (p) => { p.asignaciones[0]![1] = 'PX'; }, /no existe en la hoja Proyectos/i],
    ['Fecha_Hasta anterior a Fecha_Desde', (p) => { p.asignaciones[0]![3] = f('2026-01-01'); }, /anterior a Fecha_Desde/i],
    ['Fecha_Deadline anterior a Fecha_Inicio', (p) => { p.proyectos[0]![4] = f('2025-12-01'); }, /anterior a Fecha_Inicio/i],
    ['Fecha_Fin_Real anterior a Fecha_Inicio', (p) => { p.proyectos[0]![5] = f('2025-12-01'); }, /anterior a Fecha_Inicio/i],
    ['Fecha_Baja anterior a Fecha_Alta', (p) => { p.colaboradores[3]![4] = f('2023-01-01'); }, /anterior a Fecha_Alta/i],
    ['persona dada de baja: asignacion que empieza despues de la baja', (p) => { p.asignaciones.push(['Dario', 'P1 Proc', f('2026-04-06'), null, null]); }, /fecha de baja/i],
    ['peso de dedicacion fuera de la escala 0 a 1', (p) => { p.asignaciones[0]![4] = 1.5; }, /escala 0 a 1/i],
    ['peso de dedicacion negativo', (p) => { p.asignaciones[0]![4] = -0.1; }, /negativo/i],
    ['clave natural duplicada (persona)', (p) => { p.colaboradores.push(['Ana', 'Diseño', 45, f('2025-01-06'), null]); }, /duplicada/i],
    ['clave natural duplicada (proyecto)', (p) => { p.proyectos.push(['P1 Proc', 'Simulacion - Procesos', 10, f('2026-01-05'), null, null, null, '']); }, /duplicada/i],
    ['clave natural duplicada (persona + proyecto + desde)', (p) => { p.asignaciones.push(['Beto', 'P1 Proc', f('2026-01-05'), null, 0.1]); }, /duplicada/i],
    ['texto no numerico en una columna numerica', (p) => { p.proyectos[0]![2] = 'mucho'; }, /numero/i],
    ['nombre con otra capitalizacion no coincide ("beto")', (p) => { p.asignaciones[0]![0] = 'beto'; }, /no existe en la hoja Colaboradores/i],
  ];

  it.each(casos)('22-06: %s => error en la lista de problemas (no se importa)', async (_nombre, modificar, patron) => {
    const plan = await analizar(modificar);
    const lista = errores(plan);
    expect(lista.length).toBeGreaterThan(0);
    expect(lista.some((e) => patron.test(e.mensaje))).toBe(true);
    for (const e of lista) expect(e.hoja).not.toBe(''); // siempre se puede ubicar la hoja
  });

  it('22-06b: una asignacion de una persona dada de baja tiene que terminar ese dia o antes, igual que en el panel (validarAsignacion)', async () => {
    // Dario tiene baja el 2026-03-02.
    const abierta = await analizar((p) => { p.asignaciones.push(['Dario', 'P1 Proc', f('2026-02-02'), null, 0.1]); });
    const e = errores(abierta).find((x) => x.hoja === 'Asignaciones_Proyecto' && x.campo === 'Fecha_Hasta');
    expect(e?.mensaje).toMatch(/fecha de baja 2026-03-02.*terminar ese día o antes/);
    const pasada = await analizar((p) => { p.asignaciones.push(['Dario', 'P1 Proc', f('2026-02-02'), f('2026-03-09'), 0.1]); });
    expect(errores(pasada).some((x) => x.campo === 'Fecha_Hasta')).toBe(true);
    const justa = await analizar((p) => { p.asignaciones.push(['Dario', 'P1 Proc', f('2026-02-02'), f('2026-03-02'), 0.1]); });
    expect(errores(justa)).toEqual([]);
    // El mismo error no aparece repetido en la lista.
    expect(errores(abierta).filter((x) => x.fila === e?.fila && /terminar ese día/.test(x.mensaje))).toHaveLength(1);
  });

  it('22-07: 0,7 + 0,7 de la misma persona en la misma semana => error de sobreasignacion confirmada (7.1); 0,5 + 0,5 es valido', async () => {
    // P1 tiene que seguir en marcha cuando empieza P2: una asignacion abierta dura hasta el fin estimado de su proyecto (N-1).
    const mala = await analizar((p) => { p.proyectos[0]![2] = 5000; p.asignaciones[0]![4] = 0.7; p.asignaciones[1]![4] = 0.7; });
    const e = errores(mala).find((x) => /Sobreasignacion confirmada/.test(x.mensaje));
    expect(e).toBeDefined();
    expect(e?.mensaje).toMatch(/140 %/);
    expect(e?.mensaje).toMatch(/Excede en 40 puntos/);
    const buena = await analizar((p) => { p.asignaciones[0]![4] = 0.5; p.asignaciones[1]![4] = 0.5; });
    expect(errores(buena)).toEqual([]);
  });

  it('22-08: dos filas de ausencia de la misma persona y semana: iguales => aviso (se cuenta una vez); distintas => error (nunca se elige en silencio)', async () => {
    const iguales = await analizar((p) => { p.ausencias.push([f('2026-02-02'), 'Ana', 9, 0, 0, 0, 0]); });
    expect(errores(iguales)).toEqual([]);
    expect(avisos(iguales).some((a) => /duplicada/i.test(a.mensaje))).toBe(true);
    const distintas = await analizar((p) => { p.ausencias.push([f('2026-02-02'), 'Ana', 18, 0, 0, 0, 0]); });
    expect(errores(distintas).some((e) => /duplicada/i.test(e.mensaje))).toBe(true);
  });

  it('22-09: asignacion sin Fecha_Desde => se toma la Fecha_Inicio del proyecto, con aviso y marcada como derivada (D19)', async () => {
    const plan = await analizar();
    const derivada = plan.asignaciones.find((a) => a.fechaDerivada);
    expect(derivada).toMatchObject({ nombrePersona: 'Beto', nombreProyecto: 'P2 AE', fechaDesde: '2026-02-02' });
    expect(avisos(plan).some((a) => a.campo === 'Fecha_Desde' && /D19/.test(a.mensaje))).toBe(true);
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    expect(cuenta(db, 'asignacion')).toBe(3);
    expect((db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE fecha_derivada = 1').get() as { n: number }).n).toBe(1);
  });
});

// ===========================================================================
// 22 - Claves naturales: actualizar u omitir, nunca duplicar
// ===========================================================================

describe('S22 - claves naturales: actualizar u omitir, nunca duplicar', () => {
  const TABLAS = ['colaborador', 'ausencia', 'excepcion_semanal', 'proyecto', 'cotizacion', 'asignacion', 'area', 'subarea', 'parametro'];

  it('22-10: importar tres veces (reemplazar, actualizar, omitir) deja exactamente las mismas cantidades: nunca duplica', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    const r1 = aplicarImportacion(db, plan, { modo: 'reemplazar' });
    expect(r1.creados).toMatchObject({ colaborador: 4, ausencia: 2, excepcion_semanal: 1, proyecto: 3, cotizacion: 1, asignacion: 3 });
    const antes = Object.fromEntries(TABLAS.map((t) => [t, cuenta(db, t)]));
    const r2 = aplicarImportacion(db, plan, { modo: 'actualizar' });
    expect(r2.creados).toEqual({});
    const r3 = aplicarImportacion(db, plan, { modo: 'omitir' });
    expect(r3.creados).toEqual({});
    expect(r3.omitidos).toMatchObject({ colaborador: 4, ausencia: 2, proyecto: 3, cotizacion: 1, asignacion: 3 });
    expect(Object.fromEntries(TABLAS.map((t) => [t, cuenta(db, t)]))).toEqual(antes);
  });

  it('22-11: modo "omitir" no toca ningun valor ya existente (aunque el Excel diga otra cosa)', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare("UPDATE proyecto SET horas_totales = 5 WHERE nombre = 'P3 Diseno'").run();
    db.prepare('UPDATE colaborador SET horas_por_semana = 10').run();
    aplicarImportacion(db, plan, { modo: 'omitir' });
    expect((db.prepare("SELECT horas_totales AS h FROM proyecto WHERE nombre = 'P3 Diseno'").get() as { h: number }).h).toBe(5);
    expect((db.prepare('SELECT MIN(horas_por_semana) AS h FROM colaborador').get() as { h: number }).h).toBe(10);
  });

  it('22-12: modo "actualizar" sobreescribe colaboradores, ausencias, excepciones, proyectos y parametros existentes', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare("UPDATE proyecto SET horas_totales = 5 WHERE nombre = 'P3 Diseno'").run();
    db.prepare('UPDATE colaborador SET horas_por_semana = 10').run();
    db.prepare('UPDATE excepcion_semanal SET horas_a_descontar = 1').run();
    aplicarImportacion(db, plan, { modo: 'actualizar' });
    expect((db.prepare("SELECT horas_totales AS h FROM proyecto WHERE nombre = 'P3 Diseno'").get() as { h: number }).h).toBe(80);
    expect((db.prepare("SELECT horas_por_semana AS h FROM colaborador WHERE nombre = 'Ana'").get() as { h: number }).h).toBe(45);
    expect((db.prepare('SELECT horas_a_descontar AS h FROM excepcion_semanal').get() as { h: number }).h).toBe(9);
  });

  it('22-13 (CORREGIDO): modo "actualizar" actualiza tambien asignaciones y cotizaciones existentes, y el resumen informa lo que hizo', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare('UPDATE cotizacion SET horas_totales = 7777').run();
    db.prepare('UPDATE asignacion SET peso_dedicacion = 0.123 WHERE peso_dedicacion IS NOT NULL').run();
    const r = aplicarImportacion(db, plan, { modo: 'actualizar' });
    expect(r.actualizados).toMatchObject({ cotizacion: 1, asignacion: 3 }); // lo que informa
    expect((db.prepare('SELECT horas_totales AS h FROM cotizacion').get() as { h: number }).h).toBe(50); // lo que hizo
    const pesos = db.prepare('SELECT peso_dedicacion AS p FROM asignacion ORDER BY peso_dedicacion').all();
    expect(pesos).toEqual([{ p: null }, { p: 0.3 }, { p: 0.5 }]);
  });

  it('22-13b: modo "actualizar" no toca el estado de la cotizacion ni informa como actualizado lo que no esta en el Excel; "omitir" no toca asignaciones ni cotizaciones', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare("UPDATE cotizacion SET estado = 'Inactivo', horas_totales = 7777").run();
    db.prepare('UPDATE asignacion SET peso_dedicacion = 0.123 WHERE peso_dedicacion IS NOT NULL').run();
    const omitir = aplicarImportacion(db, plan, { modo: 'omitir' });
    expect(omitir.actualizados).toEqual({});
    expect(omitir.omitidos).toMatchObject({ cotizacion: 1, asignacion: 3 });
    expect((db.prepare('SELECT horas_totales AS h FROM cotizacion').get() as { h: number }).h).toBe(7777);
    const actualizar = aplicarImportacion(db, plan, { modo: 'actualizar' });
    expect(actualizar.omitidos).toEqual({});
    expect((db.prepare('SELECT estado AS e, horas_totales AS h FROM cotizacion').get() as { e: string; h: number })).toEqual({ e: 'Inactivo', h: 50 });
  });

  it('22-13c: modo "actualizar" deja una asignacion editada con el formulario nuevo (en horas, con topes) coherente con lo que dice el Excel', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare(
      "UPDATE asignacion SET modo = 'horas', peso_dedicacion = NULL, horas_asignadas = 100, formato_nuevo = 1, porcentaje_sobre = 'persona', tope_horas_proyecto = 50 WHERE peso_dedicacion = 0.5",
    ).run();
    aplicarImportacion(db, plan, { modo: 'actualizar' });
    const fila = db.prepare('SELECT modo, peso_dedicacion AS p, horas_asignadas AS h, tope_horas_proyecto AS t, formato_nuevo AS n FROM asignacion WHERE peso_dedicacion = 0.5').get();
    expect(fila).toEqual({ modo: 'porcentaje', p: 0.5, h: null, t: null, n: 0 });
  });
});

// ===========================================================================
// 22 / 21 - asignaciones importadas quedan "pendientes de actualizar"
// ===========================================================================

describe('S22 - asignaciones importadas: pendientes de actualizar (formato_nuevo = 0)', () => {
  it('22-14: toda asignacion importada queda con formato_nuevo = 0 y la lista la marca como pendiente; al editarla con el formulario nuevo deja de estarlo', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    expect(db.prepare('SELECT DISTINCT formato_nuevo AS v FROM asignacion').all()).toEqual([{ v: 0 }]);
    const lista = listarAsignaciones(db);
    expect(lista).toHaveLength(3);
    expect(lista.every((a) => a.pendienteDeActualizar)).toBe(true);

    const a = lista[0]!;
    guardarAsignacion(
      { db, usuarioId: USUARIO_SISTEMA },
      cargarDatosModelo(db),
      {
        colaboradorId: a.colaboradorId, proyectoId: a.destinoId, cotizacionId: null, fechaDesde: a.fechaDesde, fechaHasta: a.fechaHasta,
        modo: a.modo, pesoDedicacion: a.pesoDedicacion, horasAsignadas: a.horasAsignadas, actualizada: true,
      },
      '2026-03-02',
      a.id,
    );
    const despues = listarAsignaciones(db);
    expect(despues.find((x) => x.id === a.id)?.pendienteDeActualizar).toBe(false);
    expect(despues.filter((x) => x.id !== a.id).every((x) => x.pendienteDeActualizar)).toBe(true);
  });
});

// ===========================================================================
// 23 - trazabilidad de lo importado
// ===========================================================================

describe('S23 - trazabilidad de lo que escribe la importacion', () => {
  it('22-15: lo creado por la importacion queda atribuido al usuario "importacion" (columnas creado_por/creado_en) y con una fila de auditoria legible', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    for (const tabla of ['colaborador', 'ausencia', 'excepcion_semanal', 'proyecto', 'cotizacion', 'asignacion', 'area', 'subarea', 'parametro']) {
      const malas = db.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE creado_por IS NOT '${USUARIO_IMPORTACION}' OR creado_en IS NULL`).get() as { n: number };
      expect(malas.n, tabla).toBe(0);
    }
    const filas = db.prepare("SELECT entidad, accion, usuario_id, detalle FROM auditoria WHERE entidad = 'asignacion'").all() as Array<{
      entidad: string; accion: string; usuario_id: string; detalle: string;
    }>;
    expect(filas).toHaveLength(3);
    expect(filas.every((x) => x.accion === 'importacion' && x.usuario_id === USUARIO_IMPORTACION)).toBe(true);
    expect(filas.some((x) => /Beto -> P2 AE/.test(x.detalle) && /derivada/i.test(x.detalle))).toBe(true);
  });

  it('22-16 (CORREGIDO): el modo "actualizar" deja rastro de lo que modifica en proyectos, excepciones, parametros, asignaciones y cotizaciones', async () => {
    const plan = await analizar();
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, plan, { modo: 'reemplazar' });
    db.prepare("UPDATE proyecto SET horas_totales = 5 WHERE nombre = 'P3 Diseno'").run();
    const ultimo = (db.prepare('SELECT MAX(id) AS m FROM auditoria').get() as { m: number }).m;
    aplicarImportacion(db, plan, { modo: 'actualizar' });
    const nuevas = db.prepare('SELECT entidad FROM auditoria WHERE id > ?').all(ultimo) as Array<{ entidad: string }>;
    const entidades = new Set(nuevas.map((x) => x.entidad));
    for (const entidad of ['proyecto', 'excepcion_semanal', 'parametro', 'asignacion', 'cotizacion', 'colaborador', 'ausencia']) {
      expect(entidades.has(entidad), entidad).toBe(true);
    }
  });

  it('22-16b: las areas y subareas que crea la importacion quedan en la auditoria', async () => {
    const db = abrirBase({ enMemoria: true });
    aplicarImportacion(db, await analizar(), { modo: 'reemplazar' });
    const filas = db.prepare("SELECT entidad, accion, usuario_id AS u, detalle FROM auditoria WHERE entidad IN ('area', 'subarea')").all() as Array<{
      entidad: string; accion: string; u: string; detalle: string;
    }>;
    expect(filas.filter((x) => x.entidad === 'area')).toHaveLength(cuenta(db, 'area'));
    expect(filas.filter((x) => x.entidad === 'subarea')).toHaveLength(cuenta(db, 'subarea'));
    expect(filas.every((x) => x.accion === 'importacion' && x.u === USUARIO_IMPORTACION)).toBe(true);
    expect(filas.some((x) => /Simulacion - Procesos/.test(x.detalle))).toBe(true);
  });

  it('22-17 (CORREGIDO): el modo "reemplazar" no destruye la auditoria existente (la trazabilidad de la seccion 23 se conserva)', async () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Diseño');
    crearColaborador(ctx, { nombre: 'Zeta', areaId, subareaId: null, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
    const antes = cuenta(db, 'auditoria'); // 2 filas: alta de area y alta de colaborador
    expect(antes).toBe(2);
    aplicarImportacion(db, await analizar(), { modo: 'reemplazar' });
    expect((db.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'alta'").get() as { n: number }).n).toBe(2);
  });

  it('22-18 (CORREGIDO): el modo "reemplazar" funciona aunque haya un proyecto pausado (limpia proyecto_pausa en el orden correcto)', async () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Diseño');
    const { id } = crearProyecto(ctx, {
      nombre: 'PanelP', numeroPresupuesto: null, clienteId: null, areaId, subareaId: null, horasPresupuestadas: 50,
      fechaInicio: '2026-01-05', fechaDeadline: null, fechaFinReal: null, pesoPrioridad: null, observaciones: null,
    });
    const plan = await analizar();
    db.prepare("INSERT INTO proyecto_pausa (id, proyecto_id, fecha_desde, creado_por, creado_en) VALUES ('x', ?, '2026-02-02', 'sistema', '2026-02-02')").run(id);
    expect(() => aplicarImportacion(db, plan, { modo: 'reemplazar' })).not.toThrow();
    expect(cuenta(db, 'proyecto_pausa')).toBe(0);
    expect(cuenta(db, 'proyecto')).toBe(3);
  });

  it('22-18b: el modo "reemplazar" conserva clientes y parametros editados por el usuario, y toma del Excel los que seguian con el valor de fabrica', async () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    crearCliente(ctx, { nombre: 'Cliente Uno', fechaAlta: '2026-01-01', fechaBaja: null });
    actualizarParametro(ctx, 'objetivo_ocupacion', { valor: 0.7 }); // lo edita el usuario desde la aplicacion
    aplicarImportacion(db, await analizar(), { modo: 'reemplazar' });
    expect(cuenta(db, 'cliente')).toBe(1);
    const valor = (clave: string) => (db.prepare('SELECT valor FROM parametro WHERE clave = ?').get(clave) as { valor: number }).valor;
    expect(valor('objetivo_ocupacion')).toBe(0.7); // editado: no se pisa (lo que agrega la importacion es 0,8)
    expect(valor('eficiencia_base')).toBe(0.8); // de fabrica (1): toma el del Excel
    expect(db.prepare("SELECT COUNT(*) AS n FROM parametro WHERE clave = 'horizonte_semanas'").get()).toEqual({ n: 0 }); // se ignora (D54)
    // Una segunda reimportacion sigue tomando los valores del Excel que antes vinieron del Excel.
    const plan2 = await analizar((p) => { p.parametros[1] = ['eficiencia_inicial', 0.9, 'Eficiencia']; });
    aplicarImportacion(db, plan2, { modo: 'reemplazar' });
    expect(valor('eficiencia_base')).toBe(0.9);
    expect(valor('objetivo_ocupacion')).toBe(0.7);
  });
});

describe('S22 - respaldo automatico antes de reemplazar', () => {
  it('22-19: sobre una base en archivo, "reemplazar" deja un respaldo consistente en _respaldos ANTES de borrar, y avisa su ruta', async () => {
    const dir = mkdtempSync(join(carpeta, 'base-'));
    const rutaBase = join(dir, 'capacidad.db');
    const db = abrirBase({ ruta: rutaBase });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Diseño');
    crearColaborador(ctx, { nombre: 'Zeta', areaId, subareaId: null, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
    const r = aplicarImportacion(db, await analizar(), { modo: 'reemplazar' });
    db.close();

    expect(r.respaldo).not.toBeNull();
    expect(r.respaldo).toMatch(/_respaldos[\\/]capacidad_antes-de-reemplazar_\d{8}_\d{6}\.db$/);
    expect(existsSync(r.respaldo!)).toBe(true);
    // El respaldo tiene lo que habia ANTES (Zeta, sin los datos del Excel)...
    const copia = new Database(r.respaldo!, { readonly: true });
    expect((copia.prepare('SELECT COUNT(*) AS n FROM colaborador WHERE nombre = ?').get('Zeta') as { n: number }).n).toBe(1);
    expect((copia.prepare('SELECT COUNT(*) AS n FROM colaborador WHERE nombre = ?').get('Ana') as { n: number }).n).toBe(0);
    copia.close();
    // ... y la base ya tiene lo nuevo.
    const actual = new Database(rutaBase, { readonly: true });
    expect((actual.prepare('SELECT COUNT(*) AS n FROM colaborador WHERE nombre = ?').get('Zeta') as { n: number }).n).toBe(0);
    expect((actual.prepare('SELECT COUNT(*) AS n FROM colaborador WHERE nombre = ?').get('Ana') as { n: number }).n).toBe(1);
    actual.close();
  });

  it('22-19b: "actualizar" y "omitir" no hacen respaldo; una base en memoria tampoco', async () => {
    const dir = mkdtempSync(join(carpeta, 'base-'));
    const db = abrirBase({ ruta: join(dir, 'capacidad.db') });
    const plan = await analizar();
    expect(aplicarImportacion(db, plan, { modo: 'actualizar' }).respaldo).toBeNull();
    expect(aplicarImportacion(db, plan, { modo: 'omitir' }).respaldo).toBeNull();
    db.close();
    expect(existsSync(join(dir, '_respaldos'))).toBe(false);
    expect(aplicarImportacion(abrirBase({ enMemoria: true }), plan, { modo: 'reemplazar' }).respaldo).toBeNull();
  });
});

// ===========================================================================
// 24.6 - el importador aplica las mismas validaciones que el panel
// ===========================================================================

describe('24.6 - lo que el panel rechazaria no debe poder entrar por la importacion', () => {
  it('24.6-a: la baja anterior al alta, las horas <= 0, el hasta < desde y la persona dada de baja se rechazan en AMBOS caminos (panel e importador)', async () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Diseño');
    // Panel
    expect(() =>
      crearColaborador(ctx, { nombre: 'X', areaId, subareaId: null, horasPorSemana: -1, fechaAlta: '2025-01-06', fechaBaja: null }),
    ).toThrow(ErrorDeValidacion);
    expect(() =>
      crearColaborador(ctx, { nombre: 'X', areaId, subareaId: null, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: '2024-01-01' }),
    ).toThrow(ErrorDeValidacion);
    // Importador (mismos casos)
    expect(errores(await analizar((p) => { p.colaboradores[0]![2] = -1; })).length).toBeGreaterThan(0);
    expect(errores(await analizar((p) => { p.colaboradores[3]![4] = f('2023-01-01'); })).length).toBeGreaterThan(0);
  });

  it('24.6-b (CORREGIDO): una fecha de texto imposible ("99/99/2026") en Fecha_Alta figura como error de esa fila (hoja, fila y campo) y la fila no entra al plan', async () => {
    const plan = await analizar((p) => { p.colaboradores[0]![3] = '99/99/2026'; });
    const e = errores(plan).find((x) => x.hoja === 'Colaboradores' && x.campo === 'Fecha_Alta');
    expect(e).toMatchObject({ fila: 5, gravedad: 'error' });
    expect(plan.colaboradores.map((c) => c.nombre)).not.toContain('Ana');
  });

  it('24.6-b2: ... y si pasara, el dato malo deja inutilizable al motor para TODAS las vistas (consecuencia verificada)', async () => {
    const plan = await analizar((p) => { p.colaboradores[0]![3] = '99/99/2026'; });
    const db = abrirBase({ enMemoria: true });
    let escribio = false;
    try {
      aplicarImportacion(db, plan, { modo: 'reemplazar' });
      escribio = true;
    } catch {
      // salida segura: el importador se nego a escribir el dato malo
    }
    if (escribio) expect(() => calcularModoReal(cargarDatosModelo(db), { hoy: '2026-03-01' })).toThrow(/Fecha inexistente/);
  });

  it('24.6-c (CORREGIDO): una fecha de texto imposible ("31/02/2026") se reporta como problema de la fila, sin abortar el analisis con una excepcion', async () => {
    const plan = await analizar((p) => { p.proyectos[0]![3] = '31/02/2026'; });
    expect(errores(plan).some((e) => e.hoja === 'Proyectos' && e.fila === 5 && e.campo === 'Fecha_Inicio')).toBe(true);
  });

  it.each(['99/99/2026', '31/02/2026', '2026-13-45', '29/02/2027', '31/04/2026'])(
    '24.6-c2: la fecha de texto imposible "%s" en una asignacion, un proyecto o una ausencia se reporta como error y no entra a la base',
    async (texto) => {
      const plan = await analizar((p) => {
        p.asignaciones[0]![2] = texto;
        p.proyectos[2]![4] = texto;
        p.ausencias[0]![0] = texto;
      });
      const e = errores(plan);
      expect(e.some((x) => x.hoja === 'Asignaciones_Proyecto' && x.campo === 'Fecha_Desde')).toBe(true);
      expect(e.some((x) => x.hoja === 'Proyectos' && x.campo === 'Fecha_Deadline')).toBe(true);
      expect(e.some((x) => x.hoja === 'Ausencias' && x.campo === 'Fecha')).toBe(true);
      const db = abrirBase({ enMemoria: true });
      expect(() => aplicarImportacion(db, plan, { modo: 'reemplazar' })).toThrow(/error/i);
      expect(cuenta(db, 'colaborador')).toBe(0);
    },
  );

  it('24.6-c3: una fecha de texto valida (29/02 de un anio bisiesto) se sigue aceptando', async () => {
    const plan = await analizar((p) => { p.colaboradores[0]![3] = '29/02/2024'; });
    expect(errores(plan)).toEqual([]);
    expect(plan.colaboradores[0]?.fechaAlta).toBe('2024-02-29');
  });

  it('24.6-d (CORREGIDO): una fila vacia en medio de una hoja no hace perder las filas siguientes', async () => {
    const plan = await analizar((p) => {
      p.colaboradores = [
        ['Ana', 'Diseño', 45, f('2025-01-06'), null],
        [null, null, null, null, null],
        ['Beto', 'Simulacion - Procesos', 45, f('2025-01-06'), null],
        ['Carla', 'Simulacion - Análisis Estructural', 40, f('2025-01-06'), null],
        ['Dario', 'Deplm', 45, f('2024-01-01'), f('2026-03-02')],
      ];
    });
    expect(plan.colaboradores.map((c) => c.nombre)).toEqual(['Ana', 'Beto', 'Carla', 'Dario']);
    // El numero de fila sigue siendo el del Excel (la fila vacia ocupa la 6).
    expect(plan.colaboradores.map((c) => c.fila)).toEqual([5, 7, 8, 9]);
  });

  it('24.6-d2: varias filas vacias seguidas al medio de una hoja no pierden las filas siguientes', async () => {
    const plan = await analizar((p) => {
      p.proyectos = [
        ['P1 Proc', 'Simulacion - Procesos', 100, f('2026-01-05'), f('2026-06-30'), null, 2, ''],
        [null, null, null, null, null, null, null, null],
        [null, null, null, null, null, null, null, null],
        ['P3 Diseno', 'Diseño', 80, f('2026-01-12'), null, null, 1, 'ultima columna'],
      ];
      p.asignaciones = [];
    });
    expect(plan.proyectos.map((x) => x.nombre)).toEqual(['P1 Proc', 'P3 Diseno']);
    expect(plan.proyectos[1]?.observaciones).toBe('ultima columna');
  });

  it('24.6-e: el panel rechaza un feriado con 0 horas y uno en sabado: contraste con el importador (ver los hallazgos siguientes)', () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    expect(() => crearExcepcion(ctx, { fecha: '2026-02-23', motivo: 'Feriado', horasADescontar: 0 })).toThrow(ErrorDeValidacion);
    expect(() => crearExcepcion(ctx, { fecha: '2026-02-28', motivo: 'Feriado', horasADescontar: 9 })).toThrow(ErrorDeValidacion);
    expect(() => crearExcepcion(ctx, { fecha: '2026-02-23', motivo: 'Feriado', horasADescontar: 9 })).not.toThrow();
  });

  it('24.6-f (CORREGIDO): una excepcion/feriado con Horas_A_Descontar = 0 se rechaza en la importacion igual que en el panel', async () => {
    const plan = await analizar((p) => { p.excepciones[0]![2] = 0; });
    expect(errores(plan).some((e) => e.hoja === 'Excepciones_Semanales' && e.campo === 'Horas_A_Descontar' && /cero/.test(e.mensaje))).toBe(true);
    expect(plan.excepciones).toHaveLength(0);
  });

  it.each([['sabado', '2026-02-28'], ['domingo', '2026-03-01']])(
    '24.6-g (CORREGIDO): una excepcion/feriado que cae %s se rechaza en la importacion igual que en el panel',
    async (_dia, iso) => {
      const plan = await analizar((p) => { p.excepciones[0]![0] = f(iso); });
      expect(errores(plan).some((e) => e.hoja === 'Excepciones_Semanales' && e.campo === 'Fecha' && /sabado o domingo/.test(e.mensaje))).toBe(true);
      expect(plan.excepciones).toHaveLength(0);
    },
  );

  it('24.6-h (CORREGIDO): la sobreasignacion (7.1) se detecta aunque la fecha limite del proyecto sea anterior al inicio de la asignacion (misma logica de cierre efectivo que el panel)', async () => {
    const plan = await analizar((p) => {
      p.proyectos[0]![4] = f('2026-01-30'); // P1 vence antes de que empiece la asignacion
      p.asignaciones = [
        ['Beto', 'P1 Proc', f('2026-03-02'), null, 0.7],
        ['Beto', 'P2 AE', f('2026-03-02'), null, 0.7],
      ];
    });
    expect(errores(plan).some((e) => /Sobreasignacion/.test(e.mensaje))).toBe(true);
  });

  it('24.6-h2: ... el panel SI la rechaza en ese mismo escenario (contraste del hallazgo anterior)', () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Simulacion');
    const { id: subareaId } = crearSubarea(ctx, areaId, 'Procesos');
    const { id: beto } = crearColaborador(ctx, { nombre: 'Beto', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
    const proyecto = (nombre: string, fechaDeadline: string | null) =>
      crearProyecto(ctx, {
        // Horas de sobra: una asignacion abierta dura hasta el fin estimado de su proyecto (N-1), que tiene que ser posterior a marzo.
        nombre, numeroPresupuesto: null, clienteId: null, areaId, subareaId, horasPresupuestadas: 5000,
        fechaInicio: '2026-01-05', fechaDeadline, fechaFinReal: null, pesoPrioridad: null, observaciones: null,
      }).id;
    const p1 = proyecto('P1', '2026-01-30');
    const p2 = proyecto('P2', null);
    const base = { colaboradorId: beto, cotizacionId: null, fechaDesde: '2026-03-02', fechaHasta: null, modo: 'porcentaje' as const, horasAsignadas: null };
    guardarAsignacion(ctx, cargarDatosModelo(db), { ...base, proyectoId: p1, pesoDedicacion: 0.7 }, '2026-03-01');
    expect(() => guardarAsignacion(ctx, cargarDatosModelo(db), { ...base, proyectoId: p2, pesoDedicacion: 0.7 }, '2026-03-01')).toThrow(ErrorDeValidacion);
  });

  it('24.6-i (CORREGIDO): al importar sobre una base con datos (modo omitir/actualizar), la sobreasignacion (7.1) se evalua contra las asignaciones que YA existen y no se importa nada', async () => {
    const db = abrirBase({ enMemoria: true });
    const ctx = { db, usuarioId: USUARIO_SISTEMA };
    const { id: areaId } = crearArea(ctx, 'Simulacion');
    const { id: subareaId } = crearSubarea(ctx, areaId, 'Procesos');
    const { id: beto } = crearColaborador(ctx, { nombre: 'Beto', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
    const { id: pExistente } = crearProyecto(ctx, {
      nombre: 'PExistente', numeroPresupuesto: null, clienteId: null, areaId, subareaId, horasPresupuestadas: 500,
      fechaInicio: '2026-01-05', fechaDeadline: null, fechaFinReal: null, pesoPrioridad: null, observaciones: null,
    });
    guardarAsignacion(
      ctx, cargarDatosModelo(db),
      { colaboradorId: beto, proyectoId: pExistente, cotizacionId: null, fechaDesde: '2026-01-05', fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.8, horasAsignadas: null },
      '2026-03-01',
    );
    // El Excel trae a Beto con 0,5 + 0,3 (valido por si solo); sumado al 0,8 existente da 160 %.
    const plan = await analizar();
    let importoIgual = false;
    try {
      aplicarImportacion(db, plan, { modo: 'omitir' });
      importoIgual = true;
    } catch {
      importoIgual = false;
    }
    const suma = (db.prepare("SELECT SUM(peso_dedicacion) AS s FROM asignacion a JOIN colaborador c ON c.id = a.colaborador_id WHERE c.nombre = 'Beto'").get() as { s: number }).s;
    expect(importoIgual && suma > 1).toBe(false);
  });

  it.each(['omitir', 'actualizar'] as const)(
    '24.6-i2: modo "%s" contra una base con asignaciones: se cancela con el detalle de la sobreasignacion y no queda nada a medias; sin choque, importa normal',
    async (modo) => {
      const preparar = () => {
        const db = abrirBase({ enMemoria: true });
        const ctx = { db, usuarioId: USUARIO_SISTEMA };
        const { id: areaId } = crearArea(ctx, 'Simulacion');
        const { id: subareaId } = crearSubarea(ctx, areaId, 'Procesos');
        const { id: beto } = crearColaborador(ctx, { nombre: 'Beto', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
        const { id: pExistente } = crearProyecto(ctx, {
          nombre: 'PExistente', numeroPresupuesto: null, clienteId: null, areaId, subareaId, horasPresupuestadas: 500,
          fechaInicio: '2026-01-05', fechaDeadline: null, fechaFinReal: null, pesoPrioridad: null, observaciones: null,
        });
        return { db, ctx, beto, pExistente };
      };
      const asignarExistente = (b: ReturnType<typeof preparar>, peso: number) =>
        guardarAsignacion(
          b.ctx, cargarDatosModelo(b.db),
          { colaboradorId: b.beto, proyectoId: b.pExistente, cotizacionId: null, fechaDesde: '2026-01-05', fechaHasta: null, modo: 'porcentaje', pesoDedicacion: peso, horasAsignadas: null },
          '2026-03-01',
        );
      const plan = await analizar();

      const choque = preparar();
      asignarExistente(choque, 0.8);
      expect(() => aplicarImportacion(choque.db, plan, { modo })).toThrow(/Sobreasignacion confirmada.*Beto.*160 %/);
      expect(cuenta(choque.db, 'proyecto')).toBe(1); // solo el que ya estaba: se deshizo todo
      expect(cuenta(choque.db, 'asignacion')).toBe(1);
      expect(cuenta(choque.db, 'colaborador')).toBe(1);

      const sinChoque = preparar();
      asignarExistente(sinChoque, 0.2); // 0,2 + 0,5 + 0,3 = 1,00: justo en el limite, es valido
      expect(() => aplicarImportacion(sinChoque.db, plan, { modo })).not.toThrow();
      expect(cuenta(sinChoque.db, 'asignacion')).toBe(4);
    },
  );

  it('24.6-j: subarea inexistente en un proyecto (typo "Proceso") se avisa en la lista (no es un error bloqueante, pero tampoco pasa sin decir nada)', async () => {
    const plan = await analizar((p) => { p.proyectos[0]![1] = 'Simulacion - Proceso'; });
    expect(errores(plan)).toEqual([]);
    expect(avisos(plan).some((a) => a.campo === 'Area' && /no tiene colaboradores/i.test(a.mensaje))).toBe(true);
  });
});
