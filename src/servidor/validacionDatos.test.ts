/**
 * VALIDACION DE REQUISITOS (QA independiente) - seccion 23 (persistencia, usuarios y auditoria),
 * integridad de datos y migraciones, y los puntos 24.2 / 24.6 del checklist.
 *
 * Trazabilidad contra `docs/especificacion-original.md` (secciones 13, 21, 23, 24) y las decisiones
 * posteriores de `DECISIONES.md` (D2, D26, D32, D35, D37, D40, que prevalecen sobre la especificacion).
 *
 * Convenciones:
 *  - Todas las pruebas usan bases EN MEMORIA o archivos temporales del sistema (se borran al final).
 *    Las pruebas de migracion copian un respaldo de `datos/_respaldos` a la carpeta temporal y trabajan
 *    sobre la copia: nunca se abre en escritura un archivo de `datos/`. Si el respaldo no existe en la
 *    maquina donde corre la suite, esa prueba se saltea.
 *  - `it.fails(...)` marca un HALLAZGO: el requisito dice una cosa y el sistema hace otra. Ese
 *    test queda en verde mientras el defecto exista; el dia que se corrija pasa a rojo y hay
 *    que cambiarlo por `it(...)`. No se toco el codigo de produccion.
 */

import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ESTADO_COTIZACION_ACTIVO, ESTADO_COTIZACION_INACTIVO, ESTADO_COTIZACION_PROYECTO_EN_CURSO } from '../motor/tipos';
import * as crud from './crud';
import { abrirBase, migrarEstadosDeCotizacion, USUARIO_SISTEMA, type BaseDatos } from './db';
import { cargarDatosModelo } from './repositorio';

const HOY = '2026-03-02';

// ---------------------------------------------------------------------------
// Escenario comun
// ---------------------------------------------------------------------------

interface Mundo {
  db: BaseDatos;
  ctx: { db: BaseDatos; usuarioId: string };
  usuarioId: string;
  areaId: string;
  subareaId: string;
  area2Id: string;
  beto: string;
  carla: string;
}

function mundo(): Mundo {
  const db = abrirBase({ enMemoria: true });
  const usuarioId = crud.crearUsuario(db, 'Laura QA').id;
  const ctx = { db, usuarioId };
  const areaId = crud.crearArea(ctx, 'Simulacion').id;
  const subareaId = crud.crearSubarea(ctx, areaId, 'Procesos').id;
  const area2Id = crud.crearArea(ctx, 'Diseno').id;
  const beto = crud.crearColaborador(ctx, { nombre: 'Beto', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  const carla = crud.crearColaborador(ctx, { nombre: 'Carla', areaId, subareaId, horasPorSemana: 40, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  return { db, ctx, usuarioId, areaId, subareaId, area2Id, beto, carla };
}

const entradaProyecto = (m: Mundo, nombre: string, extra: Partial<crud.EntradaProyecto> = {}): crud.EntradaProyecto => ({
  nombre, numeroPresupuesto: null, clienteId: null, areaId: m.areaId, subareaId: m.subareaId, horasPresupuestadas: 100,
  fechaInicio: '2026-01-05', fechaDeadline: null, fechaFinReal: null, pesoPrioridad: null, observaciones: null, ...extra,
});

const entradaCotizacion = (m: Mundo, nombre: string, extra: Partial<crud.EntradaCotizacion> = {}): crud.EntradaCotizacion => ({
  nombre, numeroPresupuesto: null, clienteId: null, areaId: m.areaId, subareaId: m.subareaId, horasTotales: 50,
  fechaInicio: '2026-03-02', fechaDeadline: null, pesoPrioridad: null, estado: ESTADO_COTIZACION_ACTIVO, observaciones: null, ...extra,
});

const asignar = (
  m: Mundo,
  destino: { proyectoId?: string; cotizacionId?: string },
  colaboradorId: string,
  peso: number | null,
  extra: Partial<crud.EntradaAsignacion> = {},
) =>
  crud.guardarAsignacion(
    m.ctx,
    cargarDatosModelo(m.db),
    {
      colaboradorId, proyectoId: destino.proyectoId ?? null, cotizacionId: destino.cotizacionId ?? null, fechaDesde: '2026-03-02',
      fechaHasta: null, modo: 'porcentaje', pesoDedicacion: peso, horasAsignadas: null, ...extra,
    },
    HOY,
  );

const auditoria = (db: BaseDatos) => crud.listarAuditoria(db).slice().reverse(); // de la mas vieja a la mas nueva

// ===========================================================================
// 23 - Auditoria: quien, que y cuando, para todas las entidades
// ===========================================================================

describe('S23 - auditoria (log) de altas, ediciones y bajas, con usuario y detalle legible', () => {
  it('23-01: cada alta/edicion/baja de cada entidad deja una fila con el usuario que actuo, la fecha y un detalle no vacio', () => {
    const m = mundo();
    const { ctx, db } = m;
    const antes = auditoria(db).length;

    // area / subarea
    const area = crud.crearArea(ctx, 'Temporal').id;
    const sub = crud.crearSubarea(ctx, area, 'TS').id;
    crud.actualizarArea(ctx, area, 'Temporal 2');
    crud.actualizarSubarea(ctx, sub, 'TS 2');
    crud.borrarSubarea(ctx, sub);
    crud.borrarArea(ctx, area);
    // colaborador
    const col = crud.crearColaborador(ctx, { nombre: 'Dana', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 40, fechaAlta: '2025-01-06', fechaBaja: null }).id;
    crud.actualizarColaborador(ctx, col, { nombre: 'Dana', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 36, fechaAlta: '2025-01-06', fechaBaja: null });
    crud.darDeBajaColaborador(ctx, col, '2026-12-31');
    // cliente
    const cli = crud.crearCliente(ctx, { nombre: 'ACME', fechaAlta: '2026-01-01', fechaBaja: null }).id;
    crud.actualizarCliente(ctx, cli, { nombre: 'ACME SA', fechaAlta: '2026-01-01', fechaBaja: null });
    crud.darDeBajaCliente(ctx, cli, '2026-06-30');
    // ausencia
    const aus = crud.crearAusencia(ctx, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 }).id;
    crud.actualizarAusencia(ctx, aus, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { vacaciones: 18 }, horasExtra: 0 });
    crud.borrarAusencia(ctx, aus);
    // excepcion / feriado
    const exc = crud.crearExcepcion(ctx, { fecha: '2026-02-23', motivo: 'Carnaval', horasADescontar: 9 }).id;
    crud.actualizarExcepcion(ctx, exc, { fecha: '2026-02-23', motivo: 'Carnaval', horasADescontar: 18 });
    crud.borrarExcepcion(ctx, exc);
    // proyecto (una y varias areas)
    const p1 = crud.crearProyecto(ctx, entradaProyecto(m, 'P1')).id;
    crud.actualizarProyecto(ctx, p1, entradaProyecto(m, 'P1', { horasPresupuestadas: 120 }));
    crud.actualizarSeguimientoProyecto(ctx, p1, { porcentajeAvance: 10, horasConsumidas: 12 });
    crud.cerrarProyecto(ctx, p1, '2026-02-27');
    const pm = crud.crearProyecto(ctx, entradaProyecto(m, 'PM', { areas: [{ areaId: m.areaId, subareaId: m.subareaId, horas: 60 }, { areaId: m.area2Id, subareaId: null, horas: 40 }] })).id;
    crud.pausarProyecto(ctx, pm, '2026-02-02');
    crud.reanudarProyecto(ctx, pm, '2026-02-20');
    crud.borrarProyecto(ctx, crud.crearProyecto(ctx, entradaProyecto(m, 'P-borrar')).id);
    // asignacion
    const pa = crud.crearProyecto(ctx, entradaProyecto(m, 'PA', { fechaInicio: '2026-03-02' })).id;
    const asi = asignar(m, { proyectoId: pa }, m.beto, 0.5).id;
    crud.guardarAsignacion(ctx, cargarDatosModelo(db), { colaboradorId: m.beto, proyectoId: pa, cotizacionId: null, fechaDesde: '2026-03-02', fechaHasta: '2026-12-31', modo: 'porcentaje', pesoDedicacion: 0.4, horasAsignadas: null }, HOY, asi);
    crud.borrarAsignacion(ctx, asi);
    // cotizacion (una y varias areas)
    const cot = crud.crearCotizacion(ctx, entradaCotizacion(m, 'Cot1', { idHubspot: '123' })).id;
    crud.actualizarCotizacion(ctx, cot, entradaCotizacion(m, 'Cot1', { idHubspot: '123', horasTotales: 70 }));
    crud.actualizarCotizacion(ctx, cot, entradaCotizacion(m, 'Cot1', { idHubspot: '123', horasTotales: 70, areas: [{ areaId: m.areaId, subareaId: m.subareaId, horas: 50 }, { areaId: m.area2Id, subareaId: null, horas: 20 }] }));
    crud.convertirCotizacion(ctx, cot);
    crud.revertirConversion(ctx, cot);
    crud.borrarCotizacion(ctx, cot);
    // parametros
    crud.actualizarParametro(ctx, 'objetivo_horas_semana', { valor: 700 });

    const nuevas = auditoria(db).slice(antes);
    const pares = new Set(nuevas.map((x) => `${x.entidad}/${x.accion}`));
    const esperados = [
      'area/alta', 'area/edicion', 'area/baja', 'subarea/alta', 'subarea/edicion', 'subarea/baja',
      'colaborador/alta', 'colaborador/edicion', 'colaborador/baja',
      'cliente/alta', 'cliente/edicion', 'cliente/baja',
      'ausencia/alta', 'ausencia/edicion', 'ausencia/baja',
      'excepcion_semanal/alta', 'excepcion_semanal/edicion', 'excepcion_semanal/baja',
      'proyecto/alta', 'proyecto/edicion', 'proyecto/baja',
      'asignacion/alta', 'asignacion/edicion', 'asignacion/baja',
      'cotizacion/alta', 'cotizacion/edicion', 'cotizacion/baja', 'cotizacion/conversion',
      'parametro/edicion',
    ];
    for (const e of esperados) expect(pares.has(e), `falta la fila de auditoría ${e}`).toBe(true);

    for (const x of nuevas) {
      expect(x.usuarioId, `${x.entidad}/${x.accion}`).toBe(m.usuarioId);
      expect(x.usuarioNombre).toBe('Laura QA');
      expect(Number.isNaN(new Date(x.fecha).getTime()), `fecha de ${x.entidad}/${x.accion}`).toBe(false);
      expect((x.detalle ?? '').trim().length, `detalle de ${x.entidad}/${x.accion}`).toBeGreaterThan(0);
    }
    // El detalle de una edicion dice QUE cambio ("campo: antes -> despues").
    const edicionAsignacion = nuevas.find((x) => x.entidad === 'asignacion' && x.accion === 'edicion');
    expect(edicionAsignacion?.detalle).toMatch(/Peso de dedicación: 0,5 -> 0,4/);
    expect(edicionAsignacion?.detalle).toMatch(/Fecha hasta: \(vacío\) -> 2026-12-31/);
    const edicionProyecto = nuevas.find((x) => x.entidad === 'proyecto' && /Horas presupuestadas/.test(x.detalle ?? ''));
    expect(edicionProyecto?.detalle).toMatch(/Horas presupuestadas: 100 -> 120/);
    const edicionAreas = nuevas.find((x) => /Áreas: /.test(x.detalle ?? '') && x.entidad === 'cotizacion');
    expect(edicionAreas?.detalle).toMatch(/Diseno \(20 h\)/);
  });

  it('23-02: la baja de un colaborador y su reactivacion tambien quedan registradas ("Se quito la fecha de baja")', () => {
    const m = mundo();
    crud.darDeBajaColaborador(m.ctx, m.carla, '2026-12-31');
    crud.reactivarColaborador(m.ctx, m.carla);
    const filas = auditoria(m.db).filter((x) => x.entidadId === m.carla);
    expect(filas.map((x) => `${x.accion}: ${x.detalle}`)).toEqual([
      'alta: Carla',
      'baja: Carla, baja el 2026-12-31.',
      'edicion: Se quitó la fecha de baja.',
    ]);
  });

  it('23-03: abrir "Editar" y guardar sin tocar nada NO ensucia la auditoria (decision documentada en db.ts::registrarAuditoria)', () => {
    const m = mundo();
    const antes = crud.listarAuditoria(m.db).length;
    crud.actualizarColaborador(m.ctx, m.beto, { nombre: 'Beto', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null });
    expect(crud.listarAuditoria(m.db).length).toBe(antes);
  });

  it('23-04: todas las entidades tienen creado_por/creado_en/modificado_por/modificado_en; el alta los completa con el usuario y la edicion completa modificado_*', () => {
    const m = mundo();
    const p = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P1')).id;
    const cot = crud.crearCotizacion(m.ctx, entradaCotizacion(m, 'Cot1')).id;
    const asi = asignar(m, { proyectoId: p }, m.beto, 0.3).id;
    const aus = crud.crearAusencia(m.ctx, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { otros: 2 }, horasExtra: 0 }).id;
    const exc = crud.crearExcepcion(m.ctx, { fecha: '2026-02-23', motivo: 'Feriado', horasADescontar: 9 }).id;
    const cli = crud.crearCliente(m.ctx, { nombre: 'C1', fechaAlta: '2026-01-01', fechaBaja: null }).id;

    const tablas: Array<[string, string, string]> = [
      ['area', 'id', m.areaId], ['subarea', 'id', m.subareaId], ['colaborador', 'id', m.beto], ['cliente', 'id', cli],
      ['ausencia', 'id', aus], ['excepcion_semanal', 'id', exc], ['proyecto', 'id', p], ['cotizacion', 'id', cot],
      ['asignacion', 'id', asi], ['parametro', 'clave', 'objetivo_horas_semana'],
    ];
    for (const [tabla] of tablas) {
      const cols = (m.db.prepare(`PRAGMA table_info(${tabla})`).all() as Array<{ name: string }>).map((c) => c.name);
      for (const c of ['creado_por', 'creado_en', 'modificado_por', 'modificado_en']) expect(cols, `${tabla}.${c}`).toContain(c);
    }
    // Alta: creado_por = usuario que actuo (excepto el parametro sembrado por el sistema).
    for (const [tabla, pk, id] of tablas) {
      if (tabla === 'parametro') continue;
      const fila = m.db.prepare(`SELECT creado_por, creado_en, modificado_por, modificado_en FROM ${tabla} WHERE ${pk} = ?`).get(id) as Record<string, string | null>;
      expect(fila['creado_por'], `${tabla}.creado_por`).toBe(m.usuarioId);
      expect(fila['creado_en'], `${tabla}.creado_en`).toBeTruthy();
      expect(fila['modificado_por'], `${tabla}.modificado_por (recien creada)`).toBeNull();
    }
    // Edicion: modificado_por / modificado_en.
    crud.actualizarArea(m.ctx, m.areaId, 'Simulacion 2');
    crud.actualizarSubarea(m.ctx, m.subareaId, 'Procesos 2');
    crud.actualizarColaborador(m.ctx, m.beto, { nombre: 'Beto', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 40, fechaAlta: '2025-01-06', fechaBaja: null });
    crud.actualizarCliente(m.ctx, cli, { nombre: 'C1b', fechaAlta: '2026-01-01', fechaBaja: null });
    crud.actualizarAusencia(m.ctx, aus, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { otros: 3 }, horasExtra: 0 });
    crud.actualizarExcepcion(m.ctx, exc, { fecha: '2026-02-23', motivo: 'Feriado', horasADescontar: 4 });
    crud.actualizarProyecto(m.ctx, p, entradaProyecto(m, 'P1', { horasPresupuestadas: 150 }));
    crud.actualizarCotizacion(m.ctx, cot, entradaCotizacion(m, 'Cot1', { horasTotales: 60 }));
    asignar(m, { proyectoId: p }, m.beto, 0.3); // otra asignacion
    crud.guardarAsignacion(m.ctx, cargarDatosModelo(m.db), { colaboradorId: m.beto, proyectoId: p, cotizacionId: null, fechaDesde: '2026-03-02', fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.2, horasAsignadas: null }, HOY, asi);
    crud.actualizarParametro(m.ctx, 'objetivo_horas_semana', { valor: 650 });
    for (const [tabla, pk, id] of tablas) {
      const fila = m.db.prepare(`SELECT modificado_por, modificado_en FROM ${tabla} WHERE ${pk} = ?`).get(id) as Record<string, string | null>;
      expect(fila['modificado_por'], `${tabla}.modificado_por`).toBe(m.usuarioId);
      expect(fila['modificado_en'], `${tabla}.modificado_en`).toBeTruthy();
    }
  });

  it('23-05: sin usuario (o con uno que no existe) el cambio se atribuye al usuario de sistema en vez de fallar: no hay escritura anonima', () => {
    const m = mundo();
    expect(crud.resolverUsuario(m.db, undefined)).toBe(USUARIO_SISTEMA);
    expect(crud.resolverUsuario(m.db, 'no-existe')).toBe(USUARIO_SISTEMA);
    expect(crud.resolverUsuario(m.db, m.usuarioId)).toBe(m.usuarioId);
    // Los usuarios de sistema no se ofrecen en el selector.
    expect(crud.listarUsuarios(m.db).map((u) => u.nombre)).toEqual(['Laura QA']);
  });
});

// ===========================================================================
// 23 - Control de version optimista (modificadoEn)
// ===========================================================================

describe('S23 - control de version optimista: dos personas editando el mismo registro', () => {
  const VIEJO = '1999-01-01T00:00:00.000Z';

  it('23-06: un modificadoEn desactualizado tira ErrorDeConflicto (409) y NO pisa el cambio ajeno, en las 8 entidades editables', () => {
    const m = mundo();
    const { ctx, db } = m;
    const col = crud.crearColaborador(ctx, { nombre: 'Dana', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 40, fechaAlta: '2025-01-06', fechaBaja: null }).id;
    const cli = crud.crearCliente(ctx, { nombre: 'C2', fechaAlta: '2026-01-01', fechaBaja: null }).id;
    const aus = crud.crearAusencia(ctx, { colaboradorId: col, fecha: '2026-05-04', horasPorTipo: { otros: 1 }, horasExtra: 0 }).id;
    const exc = crud.crearExcepcion(ctx, { fecha: '2026-05-25', motivo: 'Feriado', horasADescontar: 9 }).id;
    const p = crud.crearProyecto(ctx, entradaProyecto(m, 'P5')).id;
    const asi = asignar(m, { proyectoId: p }, col, 0.1).id;
    const cot = crud.crearCotizacion(ctx, entradaCotizacion(m, 'Cot5')).id;

    const intentos: Array<[string, () => void]> = [
      ['colaborador', () => crud.actualizarColaborador(ctx, col, { nombre: 'Dana', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 10, fechaAlta: '2025-01-06', fechaBaja: null }, VIEJO)],
      ['cliente', () => crud.actualizarCliente(ctx, cli, { nombre: 'C2b', fechaAlta: '2026-01-01', fechaBaja: null }, VIEJO)],
      ['ausencia', () => crud.actualizarAusencia(ctx, aus, { colaboradorId: col, fecha: '2026-05-04', horasPorTipo: { otros: 9 }, horasExtra: 0 }, VIEJO)],
      ['excepcion', () => crud.actualizarExcepcion(ctx, exc, { fecha: '2026-05-25', motivo: 'Otro', horasADescontar: 9 }, VIEJO)],
      ['proyecto', () => crud.actualizarProyecto(ctx, p, entradaProyecto(m, 'P5', { observaciones: 'pisado' }), VIEJO)],
      ['asignacion', () => crud.guardarAsignacion(ctx, cargarDatosModelo(db), { colaboradorId: col, proyectoId: p, cotizacionId: null, fechaDesde: '2026-03-02', fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.9, horasAsignadas: null }, HOY, asi, VIEJO)],
      ['cotizacion', () => crud.actualizarCotizacion(ctx, cot, entradaCotizacion(m, 'Cot5', { observaciones: 'pisado' }), VIEJO)],
      ['parametro', () => crud.actualizarParametro(ctx, 'objetivo_horas_semana', { valor: 1 }, VIEJO)],
    ];
    for (const [nombre, intento] of intentos) {
      expect(intento, nombre).toThrow(crud.ErrorDeConflicto);
    }
    // Nada se piso.
    expect((db.prepare('SELECT horas_por_semana AS h FROM colaborador WHERE id = ?').get(col) as { h: number }).h).toBe(40);
    expect((db.prepare('SELECT peso_dedicacion AS v FROM asignacion WHERE id = ?').get(asi) as { v: number }).v).toBe(0.1);
    expect((db.prepare("SELECT valor FROM parametro WHERE clave = 'objetivo_horas_semana'").get() as { valor: number }).valor).toBe(680);
  });

  it('23-07: "null" como version esperada significa "nunca se habia editado": si ya fue editada, tambien es conflicto; con la version vigente se guarda', () => {
    const m = mundo();
    crud.actualizarColaborador(m.ctx, m.beto, { nombre: 'Beto', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 41, fechaAlta: '2025-01-06', fechaBaja: null });
    const entrada = { nombre: 'Beto', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 42, fechaAlta: '2025-01-06', fechaBaja: null };
    expect(() => crud.actualizarColaborador(m.ctx, m.beto, entrada, null)).toThrow(crud.ErrorDeConflicto);
    const vigente = (crud.listarColaboradores(m.db).find((c) => c.id === m.beto) as crud.ColaboradorListado).modificadoEn;
    expect(() => crud.actualizarColaborador(m.ctx, m.beto, entrada, vigente)).not.toThrow();
  });

  it('23-08: editar un registro que ya no existe da error de validacion, no de conflicto', () => {
    const m = mundo();
    const entrada = { nombre: 'X', areaId: m.areaId, subareaId: m.subareaId, horasPorSemana: 40, fechaAlta: '2025-01-06', fechaBaja: null };
    expect(() => crud.actualizarColaborador(m.ctx, 'no-existe', entrada, VIEJO)).toThrow(crud.ErrorDeValidacion);
  });
});

// ===========================================================================
// 21/23 - Baja logica de colaboradores
// ===========================================================================

describe('S21/S23 - baja logica de colaboradores: nunca borrado fisico', () => {
  it('23-09: darDeBaja completa fecha_baja y conserva la fila, sus asignaciones y sus ausencias; el modulo no ofrece ninguna funcion para borrar colaboradores', () => {
    const m = mundo();
    const p = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P1')).id;
    asignar(m, { proyectoId: p }, m.beto, 0.4);
    crud.crearAusencia(m.ctx, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { otros: 2 }, horasExtra: 0 });
    // La baja exige que sus asignaciones terminen ese dia o antes.
    m.db.prepare("UPDATE asignacion SET fecha_hasta = '2026-12-31' WHERE colaborador_id = ?").run(m.beto);
    crud.darDeBajaColaborador(m.ctx, m.beto, '2026-12-31');
    const fila = m.db.prepare('SELECT nombre, fecha_baja FROM colaborador WHERE id = ?').get(m.beto) as { nombre: string; fecha_baja: string };
    expect(fila).toEqual({ nombre: 'Beto', fecha_baja: '2026-12-31' });
    expect((m.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE colaborador_id = ?').get(m.beto) as { n: number }).n).toBe(1);
    expect((m.db.prepare('SELECT COUNT(*) AS n FROM ausencia WHERE colaborador_id = ?').get(m.beto) as { n: number }).n).toBe(1);
    expect(Object.keys(crud).filter((k) => /^(borrar|eliminar|delete)/i.test(k) && /colaborador/i.test(k))).toEqual([]);
    // Y la base misma lo impide mientras tenga asignaciones o ausencias (clave foranea).
    expect(() => m.db.prepare('DELETE FROM colaborador WHERE id = ?').run(m.beto)).toThrow(/FOREIGN KEY/);
  });

  it('23-10: no se puede asignar a alguien a un proyecto en un rango posterior a su fecha de baja (21); reactivar lo vuelve a habilitar', () => {
    const m = mundo();
    const p = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P1')).id;
    crud.darDeBajaColaborador(m.ctx, m.carla, '2026-03-01');
    expect(() => asignar(m, { proyectoId: p }, m.carla, 0.5)).toThrow(crud.ErrorDeValidacion);
    crud.reactivarColaborador(m.ctx, m.carla);
    expect(() => asignar(m, { proyectoId: p }, m.carla, 0.5)).not.toThrow();
  });

  it('23-11: la fecha de baja no puede ser anterior al alta', () => {
    const m = mundo();
    expect(() => crud.darDeBajaColaborador(m.ctx, m.beto, '2024-01-01')).toThrow(crud.ErrorDeValidacion);
  });
});

// ===========================================================================
// 23 / 24.6 - HALLAZGOS de trazabilidad y de reglas
// ===========================================================================

describe('S23 / 13 / 24.6 - hallazgos', () => {
  // La seccion 13 y 24.6 exigen que una asignacion potencial que generaria sobreasignacion real
  // se rechace al convertir. `convertirCotizacion` copia con INSERT directo, sin validarAsignacion.
  it('H-01 (CORREGIDO): convertir una cotizacion cuyas asignaciones dejarian a una persona por encima del 100 % real tiene que rechazar la conversion completa (13, 7.1, 24.6)', () => {
    const m = mundo();
    const p1 = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P1', { fechaInicio: '2026-03-02', fechaDeadline: '2026-08-31' })).id;
    // La cotizacion se carga primero (Beto todavia esta libre) y despues Beto toma el 80 % en un proyecto real.
    const cot = crud.crearCotizacion(m.ctx, entradaCotizacion(m, 'Cot', { fechaDeadline: '2026-08-31' })).id;
    asignar(m, { cotizacionId: cot }, m.beto, 0.7);
    asignar(m, { proyectoId: p1 }, m.beto, 0.8);
    expect(() => crud.convertirCotizacion(m.ctx, cot)).toThrow(crud.ErrorDeValidacion);
    // y no se creo nada: la cotizacion sigue sin convertir
    expect(crud.listarCotizaciones(m.ctx.db).find((c) => c.id === cot)!.proyectoConvertidoId).toBeNull();
  });

  it('H-01b: contraste: la misma asignacion de 0,7 cargada a mano sobre el proyecto SI es rechazada por el panel', () => {
    const m = mundo();
    const p1 = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P1', { fechaInicio: '2026-03-02', fechaDeadline: '2026-08-31' })).id;
    const p2 = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P2', { fechaInicio: '2026-03-02', fechaDeadline: '2026-08-31' })).id;
    asignar(m, { proyectoId: p1 }, m.beto, 0.8);
    expect(() => asignar(m, { proyectoId: p2 }, m.beto, 0.7)).toThrow(crud.ErrorDeValidacion);
  });

  it('H-02 (CORREGIDO): convertir una cotizacion cuyo nombre ya existe como proyecto tiene que dar un error de validacion legible (hoy sale la excepcion cruda "UNIQUE constraint failed: proyecto.nombre", que el servidor devuelve como 500)', () => {
    const m = mundo();
    crud.crearProyecto(m.ctx, entradaProyecto(m, 'Repetido'));
    const cot = crud.crearCotizacion(m.ctx, entradaCotizacion(m, 'Repetido')).id;
    expect(() => crud.convertirCotizacion(m.ctx, cot)).toThrow(crud.ErrorDeValidacion);
  });

  it('H-03 (CORREGIDO): borrar una cotizacion que tiene asignaciones potenciales borra esas asignaciones sin dejar ninguna fila de auditoria propia (solo queda "cotizacion/baja"): cualquier escritura tiene que dejar rastro', () => {
    const m = mundo();
    const cot = crud.crearCotizacion(m.ctx, entradaCotizacion(m, 'Cot1')).id;
    const asi = asignar(m, { cotizacionId: cot }, m.beto, 0.5).id;
    crud.borrarCotizacion(m.ctx, cot);
    expect((m.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE id = ?').get(asi) as { n: number }).n).toBe(0); // se borro
    const bajas = auditoria(m.db).filter((x) => x.entidad === 'asignacion' && x.accion === 'baja' && x.entidadId === asi);
    expect(bajas).toHaveLength(1);
  });

  it('H-04 (CORREGIDO): pausar un proyecto borra su fecha limite (D32) pero la auditoria no registra cual era: el valor anterior se pierde sin rastro', () => {
    const m = mundo();
    const p = crud.crearProyecto(m.ctx, entradaProyecto(m, 'P3', { fechaDeadline: '2026-09-30' })).id;
    crud.pausarProyecto(m.ctx, p, '2026-02-02');
    const filas = auditoria(m.db).filter((x) => x.entidadId === p && /pausado/.test(x.detalle ?? ''));
    expect(filas).toHaveLength(1);
    expect(filas[0]?.detalle).toMatch(/2026-09-30/);
  });

  it('H-05 (CORREGIDO): el detalle de auditoria del ALTA de una ausencia ("Semana 2026-02-02.") no dice de que colaborador es ni cuantas horas: no se puede leer en la pantalla de Auditoria', () => {
    const m = mundo();
    crud.crearAusencia(m.ctx, { colaboradorId: m.beto, fecha: '2026-02-04', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 });
    const alta = auditoria(m.db).find((x) => x.entidad === 'ausencia' && x.accion === 'alta');
    expect(alta?.detalle).toMatch(/Beto/);
  });

  it('H-06 (CORREGIDO): el parametro "eficiencia base" (citado en la seccion 21) no existe en una base nueva, asi que no se pueden editar desde el panel hasta que se importe el Excel; el motor usa valores por omision ocultos', () => {
    const m = mundo();
    expect(() => crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 0.8 })).not.toThrow();
  });
});

// ===========================================================================
// Integridad y migraciones
// ===========================================================================

describe('Integridad y migraciones', () => {
  let carpeta = '';
  beforeAll(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'qa-migracion-'));
  });
  afterAll(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  const raiz = fileURLToPath(new URL('../../', import.meta.url));

  function describirEsquema(db: BaseDatos) {
    const tablas = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const columnas = new Set<string>();
    const claves = new Set<string>();
    const indices = new Set<string>();
    for (const t of tablas) {
      for (const c of db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>) {
        columnas.add(`${t}.${c.name}|${c.type}|nn=${c.notnull}|d=${c.dflt_value}|pk=${c.pk}`);
      }
      for (const k of db.prepare(`PRAGMA foreign_key_list(${t})`).all() as Array<{ from: string; table: string; to: string; on_delete: string }>) {
        claves.add(`${t}.${k.from}->${k.table}.${k.to}/${k.on_delete}`);
      }
      for (const i of db.prepare(`PRAGMA index_list(${t})`).all() as Array<{ name: string; unique: number; origin: string }>) {
        if (i.origin === 'pk') continue;
        const cols = (db.prepare(`PRAGMA index_info(${i.name})`).all() as Array<{ name: string | null }>).map((c) => c.name ?? '(expr)');
        indices.add(`${t}.${i.name}|unique=${i.unique}|${cols.join(',')}`);
      }
    }
    return { tablas, columnas, claves, indices };
  }

  const huellaDeTablas = (db: BaseDatos): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) {
      out[name] = JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all());
    }
    return out;
  };

  it('I-01: una base nueva pasa integrity_check y foreign_key_check, y abrirla otra vez (misma ruta) no cambia ni el esquema ni los datos', () => {
    const ruta = join(carpeta, 'nueva.db');
    const a = abrirBase({ ruta });
    expect(a.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    expect(a.pragma('foreign_key_check')).toEqual([]);
    const huella = huellaDeTablas(a);
    const esquema = describirEsquema(a);
    a.close();
    const b = abrirBase({ ruta });
    expect(huellaDeTablas(b)).toEqual(huella);
    const e2 = describirEsquema(b);
    expect([...e2.columnas]).toEqual([...esquema.columnas]);
    expect([...e2.indices]).toEqual([...esquema.indices]);
    b.close();
  });

  it('I-02: la migracion de estados de cotizacion mapea los 8 viejos a los 3 nuevos, es idempotente y retira el catalogo viejo', () => {
    const m = mundo();
    const { db } = m;
    const viejos = ['Borrador', 'En analisis', 'Cotizada', 'Probable', 'Aprobada', 'Rechazada', 'Cancelada', 'Convertida en proyecto'];
    for (const [i, nombre] of viejos.entries()) db.prepare('INSERT OR IGNORE INTO estado_cotizacion (nombre, orden, es_terminal) VALUES (?, ?, 0)').run(nombre, i);
    const ids = new Map<string, string>();
    for (const nombre of viejos) {
      const id = crud.crearCotizacion(m.ctx, entradaCotizacion(m, `Cot ${nombre}`)).id;
      db.prepare('UPDATE cotizacion SET estado = ? WHERE id = ?').run(nombre, id);
      ids.set(nombre, id);
    }
    // Una "convertida" de verdad (con proyecto asociado) que todavia tiene el estado viejo "Aprobada".
    const proyectoId = crud.crearProyecto(m.ctx, entradaProyecto(m, 'Proy convertido')).id;
    const conProyecto = crud.crearCotizacion(m.ctx, entradaCotizacion(m, 'Cot con proyecto')).id;
    db.prepare("UPDATE cotizacion SET estado = 'Aprobada', proyecto_convertido_id = ? WHERE id = ?").run(proyectoId, conProyecto);

    migrarEstadosDeCotizacion(db);
    const estadoDe = (id: string): string => (db.prepare('SELECT estado FROM cotizacion WHERE id = ?').get(id) as { estado: string }).estado;
    for (const n of ['Borrador', 'En analisis', 'Cotizada', 'Probable', 'Aprobada']) expect(estadoDe(ids.get(n)!), n).toBe(ESTADO_COTIZACION_ACTIVO);
    for (const n of ['Rechazada', 'Cancelada']) expect(estadoDe(ids.get(n)!), n).toBe(ESTADO_COTIZACION_INACTIVO);
    expect(estadoDe(conProyecto)).toBe(ESTADO_COTIZACION_PROYECTO_EN_CURSO);
    expect((db.prepare('SELECT nombre FROM estado_cotizacion ORDER BY orden').all() as Array<{ nombre: string }>).map((x) => x.nombre)).toEqual([
      ESTADO_COTIZACION_ACTIVO, ESTADO_COTIZACION_INACTIVO, ESTADO_COTIZACION_PROYECTO_EN_CURSO,
    ]);
    // La que decia "Convertida en proyecto" pero NO tiene proyecto asociado, vuelve a Activo (no se inventa una conversion).
    expect(estadoDe(ids.get('Convertida en proyecto')!)).toBe(ESTADO_COTIZACION_ACTIVO);

    const antes = JSON.stringify(db.prepare('SELECT id, estado FROM cotizacion ORDER BY id').all());
    migrarEstadosDeCotizacion(db);
    migrarEstadosDeCotizacion(db);
    expect(JSON.stringify(db.prepare('SELECT id, estado FROM cotizacion ORDER BY id').all())).toBe(antes);
  });

  // Respaldos reales (se trabaja siempre sobre una COPIA en la carpeta temporal).
  const respaldos = [
    'capacidad_20260915_110046.db',
    'capacidad_antes-de-cambios_20261103_165131.db',
    'capacidad_antes-de-pruebas-de-pantalla_20261104_105756.db',
  ];
  const TABLAS_DE_NEGOCIO: Array<[string]> = [
    ['colaborador'], ['proyecto'], ['asignacion'], ['ausencia'], ['cotizacion'], ['excepcion_semanal'], ['ausencia_detalle'],
  ];
  // Columnas "huerfanas" que una base vieja conserva y una nueva no tiene (D33 y migraciones aditivas).
  const COLUMNAS_LEGADO = new Set(['proyecto.cliente', 'cotizacion.cliente', 'cotizacion.probabilidad_ingreso', 'proyecto.horas_presupuestadas']);

  it.each(respaldos)(
    'I-03: migrar una copia del respaldo %s no pierde ni cambia ninguna fila de negocio, mapea los estados, es idempotente y deja el mismo esquema que una base nueva',
    (nombre) => {
      const origen = join(raiz, 'datos', '_respaldos', nombre);
      if (!existsSync(origen)) return; // el respaldo no esta en esta maquina: se saltea
      const copia = join(carpeta, `copia-${nombre}`);
      copyFileSync(origen, copia);
      if (existsSync(`${origen}-wal`) && statSync(`${origen}-wal`).size > 0) copyFileSync(`${origen}-wal`, `${copia}-wal`);

      // Foto de las filas ANTES de migrar (solo las columnas que ya existian en el respaldo).
      const previo = new Database(copia, { fileMustExist: true });
      expect(previo.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      const columnasPrevias = new Map<string, string[]>();
      const filasPrevias = new Map<string, string[]>();
      for (const [tabla] of TABLAS_DE_NEGOCIO) {
        const existe = previo.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(tabla) !== undefined;
        if (!existe) continue;
        const cols = (previo.prepare(`PRAGMA table_info(${tabla})`).all() as Array<{ name: string }>)
          .map((c) => c.name)
          .filter((c) => !(tabla === 'cotizacion' && c === 'estado')); // el estado cambia a proposito (se prueba aparte)
        columnasPrevias.set(tabla, cols);
        const filas = previo.prepare(`SELECT * FROM ${tabla}`).all() as Array<Record<string, unknown>>;
        filasPrevias.set(tabla, filas.map((fila) => JSON.stringify(cols.map((c) => fila[c]))).sort());
      }
      const estadosPrevios = previo.prepare('SELECT id, estado, proyecto_convertido_id AS conv FROM cotizacion').all() as Array<{ id: string; estado: string; conv: string | null }>;
      previo.close();

      const db1 = abrirBase({ ruta: copia });
      for (const [tabla] of TABLAS_DE_NEGOCIO) {
        const previas = filasPrevias.get(tabla);
        const cols = columnasPrevias.get(tabla);
        if (previas === undefined || cols === undefined) continue;
        const filas = db1.prepare(`SELECT * FROM ${tabla}`).all() as Array<Record<string, unknown>>;
        expect(filas.length, `cantidad de filas de ${tabla}`).toBe(previas.length);
        const ahora = filas.map((fila) => JSON.stringify(cols.map((c) => fila[c]))).sort();
        expect(ahora, `contenido de ${tabla}`).toEqual(previas);
      }
      // Estados: convertida => "Proyecto en curso"; Rechazada/Cancelada => Inactivo; los 3 nuevos se respetan; el resto => Activo.
      const NUEVOS = [ESTADO_COTIZACION_ACTIVO, ESTADO_COTIZACION_INACTIVO, ESTADO_COTIZACION_PROYECTO_EN_CURSO];
      for (const e of estadosPrevios) {
        const esperado =
          e.conv !== null
            ? ESTADO_COTIZACION_PROYECTO_EN_CURSO
            : ['Rechazada', 'Cancelada'].includes(e.estado)
              ? ESTADO_COTIZACION_INACTIVO
              : NUEVOS.includes(e.estado)
                ? e.estado
                : ESTADO_COTIZACION_ACTIVO;
        const real = (db1.prepare('SELECT estado FROM cotizacion WHERE id = ?').get(e.id) as { estado: string }).estado;
        expect(real, `estado de la cotización ${e.id} (era ${e.estado})`).toBe(esperado);
      }
      expect(db1.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      expect(db1.pragma('foreign_key_check')).toEqual([]);
      const huella1 = huellaDeTablas(db1);
      const esquema1 = describirEsquema(db1);
      db1.close();

      // Segunda apertura: nada cambia (idempotente).
      const db2 = abrirBase({ ruta: copia });
      expect(huellaDeTablas(db2)).toEqual(huella1);
      const esquema2 = describirEsquema(db2);
      expect([...esquema2.columnas]).toEqual([...esquema1.columnas]);
      db2.close();

      // El esquema de la base migrada contiene TODO lo de una base nueva (tablas, columnas, claves foraneas e indices).
      const nueva = abrirBase({ enMemoria: true });
      const esquemaNuevo = describirEsquema(nueva);
      for (const tabla of esquemaNuevo.tablas) expect(esquema2.tablas, `tabla ${tabla}`).toContain(tabla);
      for (const c of esquemaNuevo.columnas) expect(esquema2.columnas.has(c), `columna ${c}`).toBe(true);
      for (const k of esquemaNuevo.claves) expect(esquema2.claves.has(k), `clave foranea ${k}`).toBe(true);
      for (const i of esquemaNuevo.indices) expect(esquema2.indices.has(i), `indice ${i}`).toBe(true);
      // ... y lo unico que le sobra son las columnas huerfanas conocidas (sin ninguna tabla ni indice de mas).
      for (const t of esquema2.tablas) expect(esquemaNuevo.tablas, `tabla de más ${t}`).toContain(t);
      for (const i of esquema2.indices) expect(esquemaNuevo.indices.has(i), `indice de más ${i}`).toBe(true);
      const sobrantes = [...esquema2.columnas].filter((c) => !esquemaNuevo.columnas.has(c)).map((c) => c.split('|')[0]!);
      for (const s of sobrantes) expect(COLUMNAS_LEGADO.has(s), `columna sobrante no documentada: ${s}`).toBe(true);
    },
  );
});

// ===========================================================================
// 24.2 - terminologia: nada de "simular / simulacion" en interfaz, tablas, variables ni mensajes
// ===========================================================================

describe('24.2 - terminologia prohibida ("simular" / "simulacion") en el codigo, el esquema y la interfaz', () => {
  const raiz = fileURLToPath(new URL('../../', import.meta.url));

  function archivos(dir: string, acumulado: string[] = []): string[] {
    for (const nombre of readdirSync(dir)) {
      const ruta = join(dir, nombre);
      if (statSync(ruta).isDirectory()) archivos(ruta, acumulado);
      else acumulado.push(ruta);
    }
    return acumulado;
  }

  it('24.2-a: ningun archivo de src/ (que no sea de prueba), ni public/, ni el esquema SQL contiene la palabra; "Simulacion" con mayuscula es el NOMBRE DE UN AREA de la empresa y no cuenta', () => {
    const buscados = [
      ...archivos(join(raiz, 'src')).filter((r) => /\.(ts|tsx|sql|css)$/.test(r) && !/\.test\.ts$/.test(r)),
      ...archivos(join(raiz, 'public')).filter((r) => /\.(html|css|js)$/.test(r)),
      join(raiz, 'index.html'),
    ];
    // Minuscula inicial y como palabra completa (asi no cuenta "disimula"); mas "Simular"/"Simulado" con mayuscula.
    const prohibida = /\bsimul(ar|ado|ada|ando|e|es|a|an|aci[oó]n|aciones)\b|\bSimular\b|\bSimulado\b/;
    const hallazgos: string[] = [];
    for (const ruta of buscados) {
      const texto = readFileSync(ruta, 'utf8');
      texto.split(/\r?\n/).forEach((linea, i) => {
        if (prohibida.test(linea) && !/prohibid|24\.2/i.test(linea)) hallazgos.push(`${ruta.slice(raiz.length)}:${i + 1}: ${linea.trim().slice(0, 100)}`);
      });
    }
    expect(hallazgos).toEqual([]);
  });

  it('24.2-b: ningun nombre de tabla, columna o indice de la base contiene "simul"', () => {
    const db = abrirBase({ enMemoria: true });
    const nombres = (db.prepare("SELECT name FROM sqlite_master").all() as Array<{ name: string }>).map((x) => x.name);
    for (const t of nombres.filter((n) => !n.startsWith('sqlite_'))) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>;
      for (const c of cols) expect(c.name.toLowerCase()).not.toContain('simul');
    }
    expect(nombres.filter((n) => n.toLowerCase().includes('simul'))).toEqual([]);
  });
});
