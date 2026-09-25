/**
 * Conversion de cotizacion -> proyecto y su reversion (seccion 13, a pedido del
 * usuario). Sin tests previos para estas dos funciones: se agregan aca.
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarSeguimientoProyecto,
  cerrarProyecto,
  convertirCotizacion,
  crearCotizacion,
  crearColaborador,
  ErrorDeValidacion,
  guardarAsignacion,
  pausarProyecto,
  revertirConversion,
  type EntradaCotizacion,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function entradaCotizacion(over: Partial<EntradaCotizacion> = {}, areaId = ''): EntradaCotizacion {
  return {
    nombre: 'Cotizacion de prueba',
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId: null,
    horasTotales: 45,
    fechaInicio: HOY,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Cotizada',
    observaciones: null,
    ...over,
  };
}

describe('convertirCotizacion / revertirConversion', () => {
  it('revertir una conversion sin cambios posteriores borra el proyecto y vuelve la cotizacion a Borrador', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    guardarAsignacion(
      ctx,
      datos,
      {
        colaboradorId,
        proyectoId: null,
        cotizacionId,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: null,
        horasAsignadas: null,
      },
      HOY,
    );

    const { proyectoId } = convertirCotizacion(ctx, cotizacionId);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto').get()).toEqual({ n: 1 });

    revertirConversion(ctx, cotizacionId);

    const cotizacion = ctx.db
      .prepare('SELECT estado, proyecto_convertido_id FROM cotizacion WHERE id = ?')
      .get(cotizacionId) as { estado: string; proyecto_convertido_id: string | null };
    expect(cotizacion.estado).toBe('Borrador');
    expect(cotizacion.proyecto_convertido_id).toBeNull();
    expect(ctx.db.prepare('SELECT id FROM proyecto WHERE id = ?').get(proyectoId)).toBeUndefined();
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE proyecto_id = ?').get(proyectoId)).toEqual({
      n: 0,
    });
    // La asignacion potencial de la cotizacion original sigue intacta.
    expect(
      ctx.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE cotizacion_id = ?').get(cotizacionId),
    ).toEqual({ n: 1 });
  });

  it('rechaza revertir si el proyecto ya tiene mas asignaciones que las copiadas al convertir', () => {
    const ctx = baseDePrueba();
    const { areaId, subareaId } = sembrarColaborador(ctx);
    const { id: colaborador2 } = crearColaborador(ctx, {
      nombre: 'Colaborador 2',
      areaId,
      subareaId,
      horasPorSemana: 45,
      fechaAlta: '2025-01-06',
      fechaBaja: null,
    });
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    const { proyectoId } = convertirCotizacion(ctx, cotizacionId);

    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId: colaborador2,
        proyectoId,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: null,
        horasAsignadas: null,
      },
      HOY,
    );

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(ErrorDeValidacion);
  });

  it('rechaza revertir si el proyecto ya esta cerrado', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    cerrarProyecto(ctx, proyectoId, HOY);

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/cerrado/);
  });

  it('rechaza revertir si el proyecto ya tiene seguimiento de avance cargado', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeAvance: 10 });

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/seguimiento de avance/);
  });

  it('rechaza revertir si el proyecto ya tuvo una pausa', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    pausarProyecto(ctx, proyectoId, HOY);

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/pausa/);
  });

  it('rechaza revertir una cotizacion que nunca fue convertida', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/no fue convertida/);
  });
});
