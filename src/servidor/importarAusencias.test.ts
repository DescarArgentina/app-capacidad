/**
 * Importacion de ausencias y horas extra desde Excel: plantilla, vista previa (no escribe) y confirmacion
 * (sin duplicar ni pisar nada en silencio).
 */

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { crearAusencia, crearColaborador, listarAusencias } from './crud';
import { analizarAusencias, generarPlantillaAusencias, importarAusencias, type DecisionGrupo } from './importarAusencias';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const ENCABEZADOS = ['Fecha', 'Nombre_Persona', 'Horas_Vacaciones', 'Horas_Enfermedad', 'Horas_Estudio', 'Horas_Otros', 'Horas_Extra_Semana'];

async function excel(filas: unknown[][], encabezados: string[] = ENCABEZADOS, nombreHoja = 'Ausencias'): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet(nombreHoja);
  hoja.addRow(encabezados);
  for (const f of filas) hoja.addRow(f);
  return Buffer.from(await libro.xlsx.writeBuffer());
}

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx); // Juan
  const ana = crearColaborador(ctx, { nombre: 'Ana Pérez', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  const cargadas = () => listarAusencias(ctx.db);
  return { ctx, juan, ana, cargadas };
}

const decisionDe = (g: { colaboradorId: string; semana: string; filas: Array<{ horasPorTipo: Record<string, number>; horasExtra: number }> }, extra: Partial<DecisionGrupo> = {}): DecisionGrupo => ({
  colaboradorId: g.colaboradorId,
  semana: g.semana,
  filas: g.filas.map((f) => ({ horasPorTipo: f.horasPorTipo, horasExtra: f.horasExtra })),
  ...extra,
});

describe('plantilla', () => {
  it('trae los encabezados exactos en la fila 1 y una hoja de instrucciones', async () => {
    const m = mundo();
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load((await generarPlantillaAusencias(m.ctx.db)) as unknown as ArrayBuffer);
    const hoja = libro.getWorksheet('Ausencias')!;
    expect((hoja.getRow(1).values as unknown[]).slice(1)).toEqual(ENCABEZADOS);
    expect(hoja.rowCount).toBe(1); // sin filas de ejemplo que se puedan importar por error
    expect(libro.getWorksheet('Instrucciones')).toBeDefined();
  });

  it('la plantilla vacia no se puede importar y lo dice', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await generarPlantillaAusencias(m.ctx.db));
    expect(a.grupos).toHaveLength(0);
    expect(a.problemas.map((p) => p.mensaje).join(' ')).toMatch(/no tiene filas/);
  });
});

describe('vista previa (no escribe)', () => {
  it('lee las filas, ancla la fecha al lunes y no distingue mayusculas ni tildes en el nombre', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        [new Date(Date.UTC(2026, 2, 4)), 'ana perez', 16, null, null, null, 4], // miercoles 04/03/2026
        ['2026-03-11', 'JUAN', null, 8, null, null, null],
      ]),
    );
    expect(a.problemas).toEqual([]);
    expect(a.grupos).toHaveLength(2);
    const ana = a.grupos.find((g) => g.colaborador === 'Ana Pérez')!;
    expect(ana.semana).toBe('2026-03-02');
    expect(ana.filas[0]).toMatchObject({ fila: 2, horasPorTipo: { vacaciones: 16 }, horasExtra: 4 });
    expect(a.grupos.find((g) => g.colaborador === 'Juan')!.semana).toBe('2026-03-09');
    expect(m.cargadas()).toHaveLength(0); // no escribio nada
  });

  it('acepta fechas dd/mm/aaaa y numeros con horas decimales', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await excel([['04/03/2026', 'Juan', 7.5, null, null, null, null]]));
    expect(a.grupos[0]!.filas[0]!.horasPorTipo).toEqual({ vacaciones: 7.5 });
  });

  it('marca cada fila invalida con su numero de fila y no la incluye', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        ['2026-03-04', 'Persona Inexistente', 8, null, null, null, null], // fila 2
        ['99/99/2026', 'Juan', 8, null, null, null, null], // fila 3
        ['2026-03-04', 'Juan', -8, null, null, null, null], // fila 4
        ['2026-03-04', 'Juan', null, null, null, null, null], // fila 5: sin horas
        ['2026-03-04', 'Juan', 'abc', null, null, null, null], // fila 6
        [null, 'Juan', 8, null, null, null, null], // fila 7: sin fecha
        ['2026-03-04', 'Ana Pérez', 8, null, null, null, null], // fila 8: la unica valida
      ]),
    );
    expect(a.grupos).toHaveLength(1);
    expect(a.problemas.map((p) => p.fila)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(a.problemas[0]!.mensaje).toMatch(/Persona Inexistente/);
    expect(a.problemas[2]!.mensaje).toMatch(/negativas/);
    expect(a.problemas[3]!.mensaje).toMatch(/no tiene horas/);
  });

  it('una columna Horas_ que no es un tipo de ausencia conocido es un problema del archivo', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([['2026-03-04', 'Juan', 8, 'x']], ['Fecha', 'Nombre_Persona', 'Horas_Vacaciones', 'Horas_Licenciaa']),
    );
    expect(a.problemas.some((p) => p.fila === null && /Horas_Licenciaa/.test(p.mensaje))).toBe(true);
  });

  it('sin la columna Fecha o Nombre_Persona no se puede importar', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await excel([['Juan', 8]], ['Nombre_Persona', 'Horas_Vacaciones']));
    expect(a.grupos).toHaveLength(0);
    expect(a.problemas.map((p) => p.mensaje).join(' ')).toMatch(/Fecha/);
  });

  it('un archivo que no es un Excel da un error legible', async () => {
    const m = mundo();
    await expect(analizarAusencias(m.ctx.db, Buffer.from('esto no es un excel'))).rejects.toThrow(/Excel/);
  });

  it('detecta la persona y semana repetidas dentro del Excel (dos fechas de la misma semana)', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        ['2026-03-03', 'Juan', 8, null, null, null, null], // martes
        ['2026-03-05', 'Juan', null, 8, null, null, 2], // jueves de la misma semana
        ['2026-03-10', 'Juan', 8, null, null, null, null], // otra semana
      ]),
    );
    const repetida = a.grupos.find((g) => g.repetida)!;
    expect(repetida.filas.map((f) => f.fila)).toEqual([2, 3]);
    expect(a.grupos.find((g) => !g.repetida)!.semana).toBe('2026-03-09');
  });

  it('muestra lo que ya hay cargado para esa persona y semana', async () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-02', horasPorTipo: { vacaciones: 16 }, horasExtra: 0 });
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', null, 8, null, null, null]]));
    expect(a.grupos[0]!.existente).toMatchObject({ horasPorTipo: { vacaciones: 16 }, horasExtra: 0 });
  });
});

describe('confirmacion', () => {
  it('carga las semanas nuevas', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', 16, null, null, null, 4]]));
    const r = importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g)));
    expect(r).toMatchObject({ nuevas: 1, reemplazadas: 0, sumadas: 0, omitidas: 0, errores: [] });
    expect(m.cargadas()).toHaveLength(1);
  });

  it('semana ya cargada: omitir no toca nada, y es lo que pasa si no se elige', async () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-02', horasPorTipo: { vacaciones: 16 }, horasExtra: 0 });
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', 8, null, null, null, 2]]));
    const r = importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g)));
    expect(r.omitidas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
    expect(m.cargadas()[0]!.horasPorTipo).toEqual({ vacaciones: 16 });
  });

  it('semana ya cargada: reemplazar pisa las horas de esa semana (no las suma) y no duplica la fila', async () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-02', horasPorTipo: { vacaciones: 16 }, horasExtra: 1 });
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', null, 8, null, null, 2]]));
    const r = importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g, { existente: 'reemplazar' })));
    expect(r.reemplazadas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
    expect(m.cargadas()[0]).toMatchObject({ horasPorTipo: { enfermedad: 8 }, horasExtra: 2 });
  });

  it('semana ya cargada: sumar agrega las horas de cada tipo y las extra a lo que ya hay', async () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-02', horasPorTipo: { vacaciones: 16 }, horasExtra: 1 });
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', 8, 4, null, null, 2]]));
    const r = importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g, { existente: 'sumar' })));
    expect(r.sumadas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
    expect(m.cargadas()[0]).toMatchObject({ horasPorTipo: { vacaciones: 24, enfermedad: 4 }, horasExtra: 3 });
  });

  it('repetida en el Excel: sumar junta las filas en una sola ausencia; omitir no carga ninguna', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        ['2026-03-03', 'Juan', 8, null, null, null, null],
        ['2026-03-05', 'Juan', 8, 4, null, null, 2],
      ]),
    );
    const g = a.grupos[0]!;
    const omitida = importarAusencias(m.ctx, [decisionDe(g, { repetida: 'omitir' })]);
    expect(omitida.omitidas).toBe(1);
    expect(m.cargadas()).toHaveLength(0);
    const sumada = importarAusencias(m.ctx, [decisionDe(g, { repetida: 'sumar' })]);
    expect(sumada.nuevas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
    expect(m.cargadas()[0]).toMatchObject({ horasPorTipo: { vacaciones: 16, enfermedad: 4 }, horasExtra: 2 });
  });

  it('repetida sin elegir sumar u omitir: no se carga y se avisa', async () => {
    const m = mundo();
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        ['2026-03-03', 'Juan', 8, null, null, null, null],
        ['2026-03-05', 'Juan', 8, null, null, null, null],
      ]),
    );
    const r = importarAusencias(m.ctx, [decisionDe(a.grupos[0]!)]);
    expect(r.nuevas).toBe(0);
    expect(r.errores.join(' ')).toMatch(/sumar u omitir/);
    expect(m.cargadas()).toHaveLength(0);
  });

  it('repetida y ademas ya cargada: primero se juntan las filas y despues se aplica lo elegido para la semana', async () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-02', horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
    const a = await analizarAusencias(
      m.ctx.db,
      await excel([
        ['2026-03-03', 'Juan', 4, null, null, null, null],
        ['2026-03-05', 'Juan', 4, null, null, null, null],
      ]),
    );
    importarAusencias(m.ctx, [decisionDe(a.grupos[0]!, { repetida: 'sumar', existente: 'sumar' })]);
    expect(m.cargadas()).toHaveLength(1);
    expect(m.cargadas()[0]!.horasPorTipo).toEqual({ vacaciones: 16 });
  });

  it('importar dos veces el mismo Excel no duplica nada: la segunda vez todo figura como ya cargado', async () => {
    const m = mundo();
    const archivo = await excel([
      ['2026-03-04', 'Juan', 8, null, null, null, null],
      ['2026-03-11', 'Ana Pérez', null, null, null, null, 4],
    ]);
    const primera = await analizarAusencias(m.ctx.db, archivo);
    importarAusencias(m.ctx, primera.grupos.map((g) => decisionDe(g)));
    const segunda = await analizarAusencias(m.ctx.db, archivo);
    expect(segunda.grupos.every((g) => g.existente !== null)).toBe(true);
    const r = importarAusencias(m.ctx, segunda.grupos.map((g) => decisionDe(g)));
    expect(r).toMatchObject({ nuevas: 0, omitidas: 2 });
    expect(m.cargadas()).toHaveLength(2);
  });

  it('si mientras tanto alguien cargo esa semana, se trata como ya cargada (no se duplica)', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', 8, null, null, null, null]]));
    expect(a.grupos[0]!.existente).toBeNull();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-04', horasPorTipo: { estudio: 2 }, horasExtra: 0 });
    const r = importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g)));
    expect(r.omitidas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
  });

  it('el servidor vuelve a validar: horas negativas o vacias no se guardan y no frenan a las demas', () => {
    const m = mundo();
    const r = importarAusencias(m.ctx, [
      { colaboradorId: m.juan, semana: '2026-03-02', filas: [{ horasPorTipo: { vacaciones: -8 }, horasExtra: 0 }] },
      { colaboradorId: m.ana, semana: '2026-03-02', filas: [{ horasPorTipo: {}, horasExtra: 0 }] },
      { colaboradorId: m.ana, semana: '2026-03-09', filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }] },
    ]);
    expect(r.errores).toHaveLength(2);
    expect(r.nuevas).toBe(1);
    expect(m.cargadas()).toHaveLength(1);
  });

  it('deja rastro en la auditoria: una fila por ausencia y un resumen de la importacion', async () => {
    const m = mundo();
    const a = await analizarAusencias(m.ctx.db, await excel([['2026-03-04', 'Juan', 8, null, null, null, null]]));
    importarAusencias(m.ctx, a.grupos.map((g) => decisionDe(g)));
    const filas = m.ctx.db
      .prepare<[], { accion: string; detalle: string | null }>("SELECT accion, detalle FROM auditoria WHERE entidad = 'ausencia' ORDER BY id")
      .all();
    expect(filas.map((f) => f.accion)).toEqual(['alta', 'importacion']);
    expect(filas[0]!.detalle).toMatch(/Juan/);
    expect(filas[1]!.detalle).toMatch(/1 nuevas/);
  });
});
