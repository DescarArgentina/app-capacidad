/**
 * Dos porcentajes distintos (D63, sección 8.1), pedido del usuario 2026-12-23:
 * - Persona → proyecto: % del tiempo de cada persona. Una persona no puede pasar del 100 % entre todos sus proyectos
 *   (7.1), pero varias personas en un mismo proyecto SÍ pueden sumar más del 100 % (70 % + 70 %).
 * - Proyecto → persona: parte de las horas del proyecto. Entre todas las personas no puede pasar del 100 %.
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarProyecto,
  crearAsignacionesEnLote,
  crearColaborador,
  crearProyecto,
  guardarAsignacion,
  pausarProyecto,
  reanudarProyecto,
  type EntradaAsignacion,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const pedro = crearColaborador(ctx, { nombre: 'Pedro', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  const proyecto = (nombre: string): string =>
    crearProyecto(ctx, {
      nombre,
      numeroPresupuesto: null,
      clienteId: null,
      areaId,
      subareaId,
      horasPresupuestadas: 1000,
      fechaInicio: HOY,
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: null,
      observaciones: null,
    }).id;
  const asignar = (colaboradorId: string, proyectoId: string, over: Partial<EntradaAsignacion> = {}) =>
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId,
        proyectoId,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: '2026-06-30',
        modo: 'porcentaje',
        pesoDedicacion: 0.7,
        horasAsignadas: null,
        ...over,
      },
      HOY,
    );
  return { ctx, juan, pedro, proyecto, asignar };
}

describe('suma por destino (D63)', () => {
  it('dos personas al 70 % en el mismo proyecto (140 % combinado) es válido', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    expect(() => m.asignar(m.juan, p)).not.toThrow();
    expect(() => m.asignar(m.pedro, p)).not.toThrow();
  });

  it('una misma persona no puede pasar del 100 % entre sus proyectos (7.1)', () => {
    const m = mundo();
    m.asignar(m.juan, m.proyecto('P1'), { pesoDedicacion: 0.6 });
    expect(() => m.asignar(m.juan, m.proyecto('P2'), { pesoDedicacion: 0.9 })).toThrow(/150/);
  });

  it('las partes del proyecto de las personas no pueden pasar del 100 %', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    m.asignar(m.juan, p, { pesoDedicacion: 0.3, topePorcentajeProyecto: 0.6 });
    expect(() => m.asignar(m.pedro, p, { pesoDedicacion: 0.3, topePorcentajeProyecto: 0.6 })).toThrow(/100 %/);
    expect(() => m.asignar(m.pedro, p, { pesoDedicacion: 0.3, topePorcentajeProyecto: 0.4 })).not.toThrow();
  });

  it('70 % de dedicación cada una con partes que suman 100 %: válido', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    m.asignar(m.juan, p, { pesoDedicacion: 0.7, topePorcentajeProyecto: 0.5 });
    expect(() => m.asignar(m.pedro, p, { pesoDedicacion: 0.7, topePorcentajeProyecto: 0.5 })).not.toThrow();
  });
});

describe('fin real con pausa y lote (hallazgos de la auditoría, D63)', () => {
  it('las pausas de un proyecto no se pisan, pero puede haber varias en períodos distintos', () => {
    const m = mundo();
    const p = m.proyecto('PP');
    pausarProyecto(m.ctx, p, '2026-02-01');
    expect(() => pausarProyecto(m.ctx, p, '2026-02-10')).toThrow(/ya está pausado/);
    reanudarProyecto(m.ctx, p, '2026-02-20');
    expect(() => pausarProyecto(m.ctx, p, '2026-02-10')).toThrow(/no puede empezar antes/);
    expect(() => pausarProyecto(m.ctx, p, '2026-03-01')).not.toThrow();
  });

  it('un proyecto pausado no se puede guardar con fecha de fin real', () => {
    const m = mundo();
    const p = m.proyecto('PP');
    pausarProyecto(m.ctx, p, '2026-02-01');
    const fila = m.ctx.db.prepare('SELECT * FROM proyecto WHERE id = ?').get(p) as Record<string, unknown>;
    const entrada = {
      nombre: 'PP',
      numeroPresupuesto: null,
      clienteId: null,
      areaId: fila['area_id'] as string,
      subareaId: (fila['subarea_id'] as string | null) ?? null,
      horasPresupuestadas: 1000,
      fechaInicio: HOY,
      fechaDeadline: null,
      fechaFinReal: '2026-03-01',
      pesoPrioridad: null,
      observaciones: null,
    };
    expect(() => actualizarProyecto(m.ctx, p, entrada)).toThrow(/pausado/);
  });

  it('una persona repetida en el lote se carga una sola vez', () => {
    const m = mundo();
    const p = m.proyecto('PL');
    const r = crearAsignacionesEnLote(m.ctx, { proyectoId: p, colaboradorIds: [m.juan, m.juan], fechaDesde: HOY }, HOY);
    expect(r.creadas).toBe(1);
  });
});
