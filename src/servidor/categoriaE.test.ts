/**
 * Plan de pruebas (docs/test-plan.md) - Categoria E: validacion de entradas y errores.
 *
 * Primera cobertura de tests para src/servidor (antes de esta categoria, los 305 tests
 * existentes eran todos de src/motor). Cada test abre su propia base en memoria.
 */

import { describe, expect, it, vi } from 'vitest';

import { lunesDe } from '../motor/calendario';
import {
  actualizarExcepcion,
  actualizarProyecto,
  actualizarSeguimientoProyecto,
  borrarProyecto,
  crearCotizacion,
  crearExcepcion,
  crearProyecto,
  ErrorDeConflicto,
  ErrorDeValidacion,
  guardarAsignacion,
  type EntradaAsignacion,
  type EntradaCotizacion,
  type EntradaProyecto,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function entradaProyecto(over: Partial<EntradaProyecto> = {}, areaId = ''): EntradaProyecto {
  return {
    nombre: 'Proyecto de prueba',
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId: null,
    horasPresupuestadas: 45,
    fechaInicio: HOY,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
    ...over,
  };
}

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

function entradaAsignacion(over: Partial<EntradaAsignacion> = {}): EntradaAsignacion {
  return {
    colaboradorId: '',
    proyectoId: null,
    cotizacionId: null,
    fechaDesde: HOY,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: null,
    horasAsignadas: null,
    ...over,
  };
}

describe('E - validacion de entradas y errores', () => {
  it('E-01: horasPresupuestadas nula/negativa/cero se rechazan al crear un proyecto', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    expect(() => crearProyecto(ctx, entradaProyecto({ horasPresupuestadas: -5 }, areaId))).toThrow(
      ErrorDeValidacion,
    );
    expect(() => crearProyecto(ctx, entradaProyecto({ horasPresupuestadas: 0 }, areaId))).toThrow(
      ErrorDeValidacion,
    );
  });

  it('E-01b: fecha limite o fecha de fin real anterior a la fecha de inicio se rechazan, al crear y al editar', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const fechaInicio = '2026-02-10';
    const unDiaAntes = '2026-02-09';

    // Al crear.
    expect(() =>
      crearProyecto(ctx, entradaProyecto({ fechaInicio, fechaDeadline: unDiaAntes }, areaId)),
    ).toThrow(ErrorDeValidacion);
    expect(() =>
      crearProyecto(ctx, entradaProyecto({ fechaInicio, fechaFinReal: unDiaAntes }, areaId)),
    ).toThrow(ErrorDeValidacion);

    // La misma fecha que el inicio SI se acepta (limite inclusive, no estrictamente posterior).
    const { id: proyectoId } = crearProyecto(
      ctx,
      entradaProyecto({ fechaInicio, fechaDeadline: fechaInicio }, areaId),
    );

    // Al editar.
    expect(() =>
      actualizarProyecto(ctx, proyectoId, entradaProyecto({ fechaInicio, fechaDeadline: unDiaAntes }, areaId)),
    ).toThrow(ErrorDeValidacion);
    expect(() =>
      actualizarProyecto(ctx, proyectoId, entradaProyecto({ fechaInicio, fechaFinReal: unDiaAntes }, areaId)),
    ).toThrow(ErrorDeValidacion);
  });

  it('E-02: fechaHasta anterior a fechaDesde en una asignacion se rechaza', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    expect(() =>
      guardarAsignacion(
        ctx,
        datos,
        entradaAsignacion({ colaboradorId, proyectoId, fechaDesde: '2026-02-01', fechaHasta: '2026-01-01' }),
        HOY,
      ),
    ).toThrow(ErrorDeValidacion);
  });

  it('E-03: colaboradorId inexistente se rechaza con un mensaje claro, sin crash', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    expect(() =>
      guardarAsignacion(ctx, datos, entradaAsignacion({ colaboradorId: 'no-existe', proyectoId }), HOY),
    ).toThrow(/El colaborador indicado no existe/);
  });

  it('E-04: asignacion a un colaborador dado de baja, con fecha posterior a la baja, se rechaza', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx, { fechaBaja: '2025-06-01' });
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    expect(() =>
      guardarAsignacion(
        ctx,
        datos,
        entradaAsignacion({ colaboradorId, proyectoId, fechaDesde: '2025-07-01' }),
        HOY,
      ),
    ).toThrow(/fecha de baja/);
  });

  it('E-05: pesoDedicacion fuera de [0,1] en modo porcentaje se rechaza', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    expect(() =>
      guardarAsignacion(ctx, datos, entradaAsignacion({ colaboradorId, proyectoId, pesoDedicacion: 1.5 }), HOY),
    ).toThrow(/escala 0 a 1/);
    expect(() =>
      guardarAsignacion(ctx, datos, entradaAsignacion({ colaboradorId, proyectoId, pesoDedicacion: -0.1 }), HOY),
    ).toThrow(ErrorDeValidacion);
  });

  it('E-07a: pesoPrioridad negativo en un PROYECTO ya se rechaza (regresion, no bug)', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    expect(() => crearProyecto(ctx, entradaProyecto({ pesoPrioridad: -10 }, areaId))).toThrow(ErrorDeValidacion);
  });

  it('E-07b (BUG-001, corregido): pesoPrioridad negativo en una COTIZACION se rechaza igual que en un proyecto', () => {
    // Fix aplicado: validarCotizacion (crud.ts) ahora llama a validarHorasPositivas
    // para pesoPrioridad, igual que ya hacia validarProyecto.
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    expect(() => crearCotizacion(ctx, entradaCotizacion({ pesoPrioridad: -10 }, areaId))).toThrow(
      ErrorDeValidacion,
    );
  });

  it('E-09: una asignacion sin proyecto NI cotizacion (o con ambos) se rechaza', () => {
    const ctx = baseDePrueba();
    const { colaboradorId } = sembrarColaborador(ctx);
    const datos = cargarDatosModelo(ctx.db);
    expect(() =>
      guardarAsignacion(ctx, datos, entradaAsignacion({ colaboradorId, proyectoId: null, cotizacionId: null }), HOY),
    ).toThrow(/proyecto o de una cotizacion/);
  });

  it('E-10: no se puede borrar un proyecto que tiene asignaciones cargadas', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    guardarAsignacion(ctx, datos, entradaAsignacion({ colaboradorId, proyectoId }), HOY);
    expect(() => borrarProyecto(ctx, proyectoId)).toThrow(ErrorDeValidacion);
  });

  it('E-11: editar con un modificadoEn desactualizado tira conflicto en lugar de pisar el cambio', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    // Primera edicion, "a ciegas" (sin chequear version): la deja con un modificado_en real.
    actualizarProyecto(ctx, proyectoId, entradaProyecto({ nombre: 'Version 2' }, areaId));
    // Segunda edicion, pretendiendo que la version vista era la ORIGINAL (null): ya no
    // coincide con la real, asi que tiene que fallar con conflicto, no pisar en silencio.
    expect(() =>
      actualizarProyecto(ctx, proyectoId, entradaProyecto({ nombre: 'Version 3 (conflicto)' }, areaId), null),
    ).toThrow(ErrorDeConflicto);
  });
});

/** Lee las dos columnas de facturacion directo de la base, para no depender de otra capa. */
function filaFacturacion(ctx: { db: import('better-sqlite3').Database }, proyectoId: string) {
  return ctx.db
    .prepare('SELECT porcentaje_facturacion AS pct, facturacion_modificado_en AS modificadoEn FROM proyecto WHERE id = ?')
    .get(proyectoId) as { pct: number | null; modificadoEn: string | null };
}

describe('E - Facturacion (Detalle por proyecto, columna "Facturacion")', () => {
  it('E-12: un valor negativo o mayor a 100 se rechaza', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    expect(() => actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: -1 })).toThrow(
      ErrorDeValidacion,
    );
    expect(() => actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 101 })).toThrow(
      ErrorDeValidacion,
    );
  });

  it('E-13: 0 y 100 son valores validos (limites inclusive)', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 0 });
    expect(filaFacturacion(ctx, proyectoId).pct).toBe(0);
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 100 });
    expect(filaFacturacion(ctx, proyectoId).pct).toBe(100);
  });

  it('E-14: cargar un valor por primera vez marca facturacion_modificado_en', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    expect(filaFacturacion(ctx, proyectoId).modificadoEn).toBeNull();

    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });

    const fila = filaFacturacion(ctx, proyectoId);
    expect(fila.pct).toBe(50);
    expect(fila.modificadoEn).not.toBeNull();
  });

  it('E-15: editar otro campo de seguimiento sin tocar facturacion NO actualiza facturacion_modificado_en', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });
    const modificadoEnOriginal = filaFacturacion(ctx, proyectoId).modificadoEn;

    // No incluye porcentajeFacturacion en los cambios: el valor actual (50) se mantiene
    // igual, asi que no es un cambio real de facturacion.
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeAvance: 20 });

    const fila = filaFacturacion(ctx, proyectoId);
    expect(fila.pct).toBe(50); // no se toco
    expect(fila.modificadoEn).toBe(modificadoEnOriginal); // tampoco su fecha de cambio
  });

  it('E-16: volver a guardar el mismo valor de facturacion NO actualiza facturacion_modificado_en', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });
    const modificadoEnOriginal = filaFacturacion(ctx, proyectoId).modificadoEn;

    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });

    expect(filaFacturacion(ctx, proyectoId).modificadoEn).toBe(modificadoEnOriginal);
  });

  it('E-17: cambiar el valor de facturacion a otro distinto SI actualiza facturacion_modificado_en', () => {
    // Reloj controlado (en vez de dos llamadas seguidas de verdad): dos `ahora()`
    // sincronicas podrian caer en el mismo milisegundo y dar el mismo string aunque el
    // codigo si haya vuelto a llamar a `ahora()` — con esto queda determinista.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-05T10:00:00.000Z'));
    try {
      const ctx = baseDePrueba();
      const { areaId } = sembrarColaborador(ctx);
      const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
      actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });
      const modificadoEnOriginal = filaFacturacion(ctx, proyectoId).modificadoEn;

      vi.setSystemTime(new Date('2026-01-05T10:00:01.000Z'));
      actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 60 });

      const fila = filaFacturacion(ctx, proyectoId);
      expect(fila.pct).toBe(60);
      expect(fila.modificadoEn).not.toBeNull();
      expect(fila.modificadoEn).not.toBe(modificadoEnOriginal);
    } finally {
      vi.useRealTimers();
    }
  });

  it('E-18: volver a dejarlo vacio (null) tambien cuenta como cambio', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: 50 });

    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeFacturacion: null });

    const fila = filaFacturacion(ctx, proyectoId);
    expect(fila.pct).toBeNull();
    expect(fila.modificadoEn).not.toBeNull();
  });
});

describe('A-25 (BUG-002, corregido): feriado cargado en sabado o domingo', () => {
  it('se rechaza un feriado cuya fecha cae sabado', () => {
    // Fix aplicado: crearExcepcion valida el dia de semana antes de colapsar a lunes.
    const ctx = baseDePrueba();
    const sabado = '2026-01-10';
    expect(() => crearExcepcion(ctx, { fecha: sabado, motivo: 'Feriado', horasADescontar: 9 })).toThrow(
      ErrorDeValidacion,
    );
  });

  it('se rechaza un feriado cuya fecha cae domingo', () => {
    const ctx = baseDePrueba();
    const domingo = '2026-01-11';
    expect(() => crearExcepcion(ctx, { fecha: domingo, motivo: 'Feriado', horasADescontar: 9 })).toThrow(
      /sabado o domingo/,
    );
  });

  it('un feriado en dia habil se sigue aceptando sin problema (no es una regresion)', () => {
    const ctx = baseDePrueba();
    const lunes = '2026-01-05';
    const { id } = crearExcepcion(ctx, { fecha: lunes, motivo: 'Feriado', horasADescontar: 9 });
    const fila = ctx.db.prepare('SELECT semana FROM excepcion_semanal WHERE id = ?').get(id) as { semana: string };
    expect(fila.semana).toBe(lunesDe(lunes));
  });

  it('lo mismo aplica a actualizarExcepcion: ahora valida el dia de semana antes de colapsar a lunes', () => {
    const ctx = baseDePrueba();
    const { id } = crearExcepcion(ctx, { fecha: '2026-01-05', motivo: 'Feriado', horasADescontar: 9 });
    const domingo = '2026-01-18';
    expect(() =>
      actualizarExcepcion(ctx, id, { fecha: domingo, motivo: 'Feriado', horasADescontar: 9 }),
    ).toThrow(/sabado o domingo/);
  });
});
