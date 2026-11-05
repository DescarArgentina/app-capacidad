/**
 * Capa de servidor para la dedicacion de la persona + la parte del proyecto en una misma
 * asignacion (`topePorcentajeProyecto`): se guarda, se lista, se copia al convertir una
 * cotizacion y llega al motor.
 */

import { describe, expect, it } from 'vitest';

import { calcularModoReal } from '../motor/motor';
import {
  convertirCotizacion,
  crearCotizacion,
  crearProyecto,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  type EntradaAsignacion,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const { id: proyectoId } = crearProyecto(ctx, {
    nombre: 'MACA',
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
  return { ctx, areaId, subareaId, juan, proyectoId };
}

const entrada = (m: ReturnType<typeof mundo>, over: Partial<EntradaAsignacion> = {}): EntradaAsignacion => ({
  colaboradorId: m.juan,
  proyectoId: m.proyectoId,
  cotizacionId: null,
  fechaDesde: HOY,
  fechaHasta: null,
  modo: 'porcentaje',
  pesoDedicacion: 0.5,
  horasAsignadas: null,
  ...over,
});

const asignar = (m: ReturnType<typeof mundo>, e: EntradaAsignacion, id?: string) =>
  guardarAsignacion(m.ctx, cargarDatosModelo(m.ctx.db), e, HOY, id);

describe('asignacion con dedicacion de la persona y parte del proyecto a la vez', () => {
  it('guarda los dos valores y los devuelve en el listado', () => {
    const m = mundo();
    asignar(m, entrada(m, { topePorcentajeProyecto: 0.5 }));
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({
      modo: 'porcentaje',
      pesoDedicacion: 0.5,
      porcentajeSobre: 'persona',
      topePorcentajeProyecto: 0.5,
    });
  });

  it('sin parte del proyecto queda en null, como antes', () => {
    const m = mundo();
    asignar(m, entrada(m));
    expect(listarAsignaciones(m.ctx.db)[0]!.topePorcentajeProyecto).toBeNull();
  });

  it('se puede agregar, cambiar y sacar al editar', () => {
    const m = mundo();
    const { id } = asignar(m, entrada(m));
    asignar(m, entrada(m, { topePorcentajeProyecto: 0.3 }), id);
    expect(listarAsignaciones(m.ctx.db)[0]!.topePorcentajeProyecto).toBeCloseTo(0.3, 9);
    asignar(m, entrada(m, { topePorcentajeProyecto: null }), id);
    expect(listarAsignaciones(m.ctx.db)[0]!.topePorcentajeProyecto).toBeNull();
  });

  it('la dedicacion puede ir vacia (exclusiva) o en horas junto con la parte del proyecto', () => {
    const m = mundo();
    asignar(m, entrada(m, { pesoDedicacion: null, topePorcentajeProyecto: 0.2 }));
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({ pesoDedicacion: null, topePorcentajeProyecto: 0.2 });
    asignar(m, entrada(m, { modo: 'horas', pesoDedicacion: null, horasAsignadas: 40, fechaHasta: '2026-03-27', topePorcentajeProyecto: 0.1 }));
    expect(listarAsignaciones(m.ctx.db).some((a) => a.modo === 'horas' && a.topePorcentajeProyecto === 0.1)).toBe(true);
  });

  it('guarda la parte del proyecto en horas y la devuelve en el listado', () => {
    const m = mundo();
    asignar(m, entrada(m, { topeHorasProyecto: 200 }));
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({
      pesoDedicacion: 0.5,
      topePorcentajeProyecto: null,
      topeHorasProyecto: 200,
    });
  });

  it('se puede pasar de porcentaje a horas al editar, y queda solo una de las dos', () => {
    const m = mundo();
    const { id } = asignar(m, entrada(m, { topePorcentajeProyecto: 0.3 }));
    asignar(m, entrada(m, { topeHorasProyecto: 100 }), id);
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({ topePorcentajeProyecto: null, topeHorasProyecto: 100 });
  });

  it('rechaza porcentaje y horas juntos, y horas que hagan pasar al proyecto de sus horas', () => {
    const m = mundo();
    expect(() => asignar(m, entrada(m, { topePorcentajeProyecto: 0.2, topeHorasProyecto: 50 }))).toThrow(ErrorDeValidacion);
    asignar(m, entrada(m, { topeHorasProyecto: 400 }));
    expect(() => asignar(m, entrada(m, { fechaDesde: '2026-02-02', topeHorasProyecto: 51 }))).toThrow(/100 %/);
    asignar(m, entrada(m, { fechaDesde: '2026-02-02', topeHorasProyecto: 50 }));
  });

  it('el motor frena a la persona al llegar a sus horas', () => {
    const m = mundo();
    asignar(m, entrada(m, { topeHorasProyecto: 100 }));
    const r = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY, horizonteSemanas: 30 });
    expect(r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0)).toBeCloseTo(100, 6);
  });

  it('rechaza una parte mayor al 100 % o que haga pasar al proyecto del 100 %', () => {
    const m = mundo();
    expect(() => asignar(m, entrada(m, { topePorcentajeProyecto: 1.2 }))).toThrow(ErrorDeValidacion);
    expect(() => asignar(m, entrada(m, { topePorcentajeProyecto: 0 }))).toThrow(ErrorDeValidacion);
    asignar(m, entrada(m, { topePorcentajeProyecto: 0.8 }));
    expect(() => asignar(m, entrada(m, { fechaDesde: '2026-02-02', topePorcentajeProyecto: 0.3 }))).toThrow(/100 %/);
  });

  it('el motor recibe el valor y la persona deja de aportar al llegar a su parte', () => {
    const m = mundo();
    asignar(m, entrada(m, { topePorcentajeProyecto: 0.5 }));
    const datos = cargarDatosModelo(m.ctx.db);
    expect(datos.asignaciones[0]!.topePorcentajeProyecto).toBe(0.5);
    const r = calcularModoReal(datos, { hoy: HOY, horizonteSemanas: 30 });
    const directas = r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(225, 6); // 50 % de 450 h
  });

  it('convertir una cotizacion copia la parte del proyecto a las asignaciones del proyecto', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, {
      nombre: 'Cot',
      numeroPresupuesto: null,
      clienteId: null,
      areaId: m.areaId,
      subareaId: m.subareaId,
      horasTotales: 450,
      fechaInicio: HOY,
      fechaDeadline: null,
      pesoPrioridad: null,
      estado: 'Activo',
      observaciones: null,
      idHubspot: null,
      fechaCotizada: null,
    });
    asignar(m, entrada(m, { proyectoId: null, cotizacionId: id, topeHorasProyecto: 180 }));
    const { proyectoId } = convertirCotizacion(m.ctx, id);
    const copiada = listarAsignaciones(m.ctx.db).find((a) => a.destinoId === proyectoId)!;
    expect(copiada.topeHorasProyecto).toBe(180);
    expect(copiada.pesoDedicacion).toBe(0.5);
  });
});

describe('asignaciones que quedaron como se cargaban antes: pendientes de actualizar', () => {
  it('una asignacion cargada sin el formulario nuevo figura como pendiente', () => {
    const m = mundo();
    asignar(m, entrada(m));
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(true);
  });

  it('guardada desde el formulario nuevo (actualizada) ya no figura como pendiente', () => {
    const m = mundo();
    asignar(m, entrada(m, { actualizada: true }));
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(false);
  });

  it('editar desde el formulario la actualiza, aunque no tenga parte del proyecto', () => {
    const m = mundo();
    const { id } = asignar(m, entrada(m));
    asignar(m, entrada(m, { pesoDedicacion: 0.4, actualizada: true }), id);
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({ pendienteDeActualizar: false, topePorcentajeProyecto: null });
  });

  it('una edicion en linea (que conserva el estado) no la actualiza, y una actualizada sigue actualizada', () => {
    const m = mundo();
    const { id } = asignar(m, entrada(m));
    asignar(m, entrada(m, { pesoDedicacion: 0.3 }), id); // sin `actualizada`
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(true);
    asignar(m, entrada(m, { pesoDedicacion: 0.3, actualizada: true }), id);
    asignar(m, entrada(m, { pesoDedicacion: 0.2 }), id); // sin `actualizada`: conserva
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(false);
  });

  it('las asignaciones que ya existian en una base vieja quedan pendientes al migrarla', () => {
    const m = mundo();
    asignar(m, entrada(m, { actualizada: true }));
    // Una base anterior no tiene la columna: la migracion la agrega con 0 en todas las filas existentes.
    m.ctx.db.prepare('UPDATE asignacion SET formato_nuevo = 0').run();
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(true);
  });

  it('convertir una cotizacion conserva el estado de cada asignacion copiada', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, {
      nombre: 'Cot2', numeroPresupuesto: null, clienteId: null, areaId: m.areaId, subareaId: m.subareaId,
      horasTotales: 450, fechaInicio: HOY, fechaDeadline: null, pesoPrioridad: null, estado: 'Activo',
      observaciones: null, idHubspot: null, fechaCotizada: null,
    });
    asignar(m, entrada(m, { proyectoId: null, cotizacionId: id, actualizada: true }));
    const { proyectoId } = convertirCotizacion(m.ctx, id);
    expect(listarAsignaciones(m.ctx.db).find((a) => a.destinoId === proyectoId)!.pendienteDeActualizar).toBe(false);
  });
});
