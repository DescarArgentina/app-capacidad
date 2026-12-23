/**
 * D65 en el servidor: el cierre del proyecto no toca las asignaciones cargadas en horas, y bajar las horas del proyecto
 * pasa lo cargado en horas fijas a porcentaje del proyecto (con auditoría).
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarProyecto,
  cerrarProyecto,
  crearColaborador,
  crearProyecto,
  guardarAsignacion,
  listarAsignaciones,
  listarProyectos,
  type EntradaAsignacion,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const pedro = crearColaborador(ctx, { nombre: 'Pedro', areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  const proyecto = crearProyecto(ctx, {
    nombre: 'P1',
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId,
    horasPresupuestadas: 100,
    fechaInicio: HOY,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
  }).id;
  const asignar = (colaboradorId: string, over: Partial<EntradaAsignacion>) =>
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId,
        proyectoId: proyecto,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: 0.5,
        horasAsignadas: null,
        ...over,
      },
      HOY,
    ).id;
  const entradaDelProyecto = (over: Record<string, unknown>) => {
    const p = listarProyectos(ctx.db).find((x) => x.id === proyecto)!;
    return {
      nombre: p.nombre,
      numeroPresupuesto: p.numeroPresupuesto,
      clienteId: p.clienteId,
      areaId: p.areaId,
      subareaId: p.subareaId,
      horasPresupuestadas: p.horasPresupuestadas,
      fechaInicio: p.fechaInicio,
      fechaDeadline: p.fechaDeadline,
      fechaFinReal: p.fechaFinReal,
      pesoPrioridad: p.pesoPrioridad,
      observaciones: p.observaciones,
      ...over,
    };
  };
  const filaDe = (id: string) => listarAsignaciones(ctx.db).find((a) => a.id === id)!;
  return { ctx, juan, pedro, proyecto, asignar, entradaDelProyecto, filaDe };
}

describe('D65: el cierre del proyecto deja la foto de las asignaciones en horas', () => {
  it('las cargadas en horas conservan su fecha "hasta"; las de porcentaje terminan el día del cierre', () => {
    const m = mundo();
    const enHoras = m.asignar(m.juan, { modo: 'horas', pesoDedicacion: null, horasAsignadas: 40, fechaHasta: null });
    const conPorcentaje = m.asignar(m.pedro, {});
    cerrarProyecto(m.ctx, m.proyecto, '2026-03-02');
    expect(m.filaDe(enHoras).fechaHasta).toBeNull();
    expect(m.filaDe(conPorcentaje).fechaHasta).toBe('2026-03-02');
  });
});

describe('D65: cambio de las horas del proyecto', () => {
  it('bajar las horas pasa lo cargado en horas a % del proyecto y lo deja en Auditoría', () => {
    const m = mundo();
    const enHoras = m.asignar(m.juan, { modo: 'horas', pesoDedicacion: null, horasAsignadas: 40, fechaHasta: '2026-06-30' });
    const delPorcentaje = m.asignar(m.pedro, { pesoDedicacion: 0.5 });
    actualizarProyecto(m.ctx, m.proyecto, m.entradaDelProyecto({ horasPresupuestadas: 50 }));

    const a = m.filaDe(enHoras);
    expect(a.modo).toBe('porcentaje');
    expect(a.porcentajeSobre).toBe('proyecto');
    expect(a.horasAsignadas).toBeNull();
    expect(a.pesoDedicacion).toBeCloseTo(0.4, 9); // 40 h de 100 h: la parte no cambia; ahora vale 20 h de 50 h
    // El % de la persona no depende de las horas del proyecto: queda como estaba.
    expect(m.filaDe(delPorcentaje).pesoDedicacion).toBeCloseTo(0.5, 9);

    const detalle = m.ctx.db
      .prepare<[string], { detalle: string }>("SELECT detalle FROM auditoria WHERE entidad = 'asignacion' AND entidad_id = ? ORDER BY id DESC LIMIT 1")
      .get(enHoras)!.detalle;
    expect(detalle).toMatch(/cambiaron las horas del proyecto \(100 h → 50 h\)/);
    expect(detalle).toMatch(/40 h → 20 h/);
  });

  it('la parte del proyecto en horas pasa a porcentaje y se adapta', () => {
    const m = mundo();
    const id = m.asignar(m.juan, { pesoDedicacion: 0.5, topeHorasProyecto: 30 });
    actualizarProyecto(m.ctx, m.proyecto, m.entradaDelProyecto({ horasPresupuestadas: 200 }));
    const a = m.filaDe(id);
    expect(a.topeHorasProyecto).toBeNull();
    expect(a.topePorcentajeProyecto).toBeCloseTo(0.3, 9); // 30 h de 100 h = 30 %; ahora son 60 h de 200 h
  });

  it('sin cambio de horas no se toca nada', () => {
    const m = mundo();
    const id = m.asignar(m.juan, { modo: 'horas', pesoDedicacion: null, horasAsignadas: 40, fechaHasta: '2026-06-30' });
    actualizarProyecto(m.ctx, m.proyecto, m.entradaDelProyecto({ observaciones: 'solo una nota' }));
    expect(m.filaDe(id).modo).toBe('horas');
  });
});
