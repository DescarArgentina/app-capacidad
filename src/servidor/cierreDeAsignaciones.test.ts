/**
 * Al cerrar un proyecto (pedido del usuario, 2026-12-22, D61), sus asignaciones abiertas o que terminan después de la
 * fecha de fin real pasan a terminar ese día. Las que empiezan después del cierre no se tocan.
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarProyecto,
  cerrarProyecto,
  crearProyecto,
  guardarAsignacion,
  listarAsignaciones,
  type EntradaAsignacion,
  type EntradaProyecto,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const entradaProyecto = (nombre: string): EntradaProyecto => ({
    nombre,
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId,
    horasPresupuestadas: 450,
    fechaInicio: HOY,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
  });
  const proyecto = (nombre: string): string => crearProyecto(ctx, entradaProyecto(nombre)).id;
  const asignar = (proyectoId: string, over: Partial<EntradaAsignacion> = {}): string =>
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId: juan,
        proyectoId,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: 0.3,
        horasAsignadas: null,
        ...over,
      },
      HOY,
    ).id;
  const hasta = (id: string): string | null => listarAsignaciones(ctx.db).find((a) => a.id === id)!.fechaHasta;
  const auditoria = () =>
    ctx.db
      .prepare<[], { entidad: string; detalle: string | null }>('SELECT entidad, detalle FROM auditoria ORDER BY id')
      .all();
  return { ctx, entradaProyecto, proyecto, asignar, hasta, auditoria };
}

describe('cerrar un proyecto termina sus asignaciones (D61)', () => {
  it('una asignación abierta termina el día del cierre', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const a = m.asignar(p);
    cerrarProyecto(m.ctx, p, '2026-02-13');
    expect(m.hasta(a)).toBe('2026-02-13');
  });

  it('una asignación que termina después del cierre se acorta; la que termina antes no se toca', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const despues = m.asignar(p, { fechaHasta: '2026-04-30', pesoDedicacion: 0.2 });
    const antes = m.asignar(p, { fechaHasta: '2026-01-30', pesoDedicacion: 0.2 });
    cerrarProyecto(m.ctx, p, '2026-02-13');
    expect(m.hasta(despues)).toBe('2026-02-13');
    expect(m.hasta(antes)).toBe('2026-01-30');
  });

  it('una asignación que empieza después del cierre no se toca (supuesto a confirmar)', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const futura = m.asignar(p, { fechaDesde: '2026-03-02' });
    cerrarProyecto(m.ctx, p, '2026-02-13');
    expect(m.hasta(futura)).toBeNull();
  });

  it('no toca las asignaciones de otros proyectos', () => {
    const m = mundo();
    const p1 = m.proyecto('P1');
    const p2 = m.proyecto('P2');
    const deP2 = m.asignar(p2, { pesoDedicacion: 0.3 });
    m.asignar(p1, { pesoDedicacion: 0.3 });
    cerrarProyecto(m.ctx, p1, '2026-02-13');
    expect(m.hasta(deP2)).toBeNull();
  });

  it('deja una fila de auditoría por asignación y lo anota en el cierre', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    m.asignar(p);
    const antes = m.auditoria().length;
    cerrarProyecto(m.ctx, p, '2026-02-13');
    const nuevas = m.auditoria().slice(antes);
    expect(nuevas.some((f) => f.entidad === 'asignacion' && f.detalle?.includes('terminó al cerrarse el proyecto'))).toBe(true);
    expect(nuevas.some((f) => f.entidad === 'proyecto' && f.detalle?.includes('Terminaron ese día 1 asignación'))).toBe(true);
  });

  it('cerrar desde el formulario de edición (fecha de fin real) hace lo mismo', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const a = m.asignar(p);
    actualizarProyecto(m.ctx, p, { ...m.entradaProyecto('P1'), fechaFinReal: '2026-02-13' });
    expect(m.hasta(a)).toBe('2026-02-13');
  });

  it('editar otro dato de un proyecto ya cerrado no vuelve a tocar las asignaciones', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const a = m.asignar(p, { fechaHasta: '2026-02-06' });
    cerrarProyecto(m.ctx, p, '2026-02-13');
    actualizarProyecto(m.ctx, p, { ...m.entradaProyecto('P1'), fechaFinReal: '2026-02-13', observaciones: 'x' });
    expect(m.hasta(a)).toBe('2026-02-06');
  });

  it('no cambia el resultado del motor (ya recortaba por el fin real)', async () => {
    const { calcularModoReal } = await import('../motor/motor');
    const m = mundo();
    const p = m.proyecto('P1');
    m.asignar(p);
    cerrarProyecto(m.ctx, p, '2026-02-13');
    const abierta = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY });
    // Mismo cálculo con la asignación abierta a mano: se reabre la fecha hasta directamente en la base.
    m.ctx.db.prepare('UPDATE asignacion SET fecha_hasta = NULL').run();
    const original = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY });
    expect(abierta.items.map((i) => [i.id, i.fechaFinEstimada, i.horasAsignadas])).toEqual(
      original.items.map((i) => [i.id, i.fechaFinEstimada, i.horasAsignadas]),
    );
  });
});

describe('reabrir un proyecto y asignaciones posteriores al cierre (D61)', () => {
  const reabrir = (m: ReturnType<typeof mundo>, p: string, reabrirAsignaciones: boolean) =>
    actualizarProyecto(m.ctx, p, { ...m.entradaProyecto('P1'), fechaFinReal: null, reabrirAsignaciones });

  it('al reabrir con la opción, cada asignación recupera la fecha hasta que tenía', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const abierta = m.asignar(p, { pesoDedicacion: 0.2 });
    const conHasta = m.asignar(p, { fechaHasta: '2026-04-30', pesoDedicacion: 0.2 });
    const previa = m.asignar(p, { fechaHasta: '2026-02-13', pesoDedicacion: 0.2 });
    cerrarProyecto(m.ctx, p, '2026-02-13');
    reabrir(m, p, true);
    expect(m.hasta(abierta)).toBeNull();
    expect(m.hasta(conHasta)).toBe('2026-04-30');
    // La que ya terminaba ese día por su cuenta no se cerró por el cierre: no se toca.
    expect(m.hasta(previa)).toBe('2026-02-13');
  });

  it('al reabrir sin la opción, las asignaciones quedan como están', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const a = m.asignar(p);
    cerrarProyecto(m.ctx, p, '2026-02-13');
    reabrir(m, p, false);
    expect(m.hasta(a)).toBe('2026-02-13');
  });

  it('no deja cargar una asignación que empieza después del cierre, pero sí cerrar el proyecto', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    cerrarProyecto(m.ctx, p, '2026-02-13');
    expect(() => m.asignar(p, { fechaDesde: '2026-03-02' })).toThrow(/no sería contemplada/);
    expect(() => m.asignar(p, { fechaDesde: '2026-02-02' })).not.toThrow();
  });

  it('cerrar con una asignación que ya empieza después deja cerrar y no la toca', () => {
    const m = mundo();
    const p = m.proyecto('P1');
    const futura = m.asignar(p, { fechaDesde: '2026-03-02' });
    expect(() => cerrarProyecto(m.ctx, p, '2026-02-13')).not.toThrow();
    expect(m.hasta(futura)).toBeNull();
  });
});
