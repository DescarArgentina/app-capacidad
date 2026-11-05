/**
 * Correcciones de la validacion completa (2026-11-05): rangos de parametros, ausencias vacias, nombres
 * repetidos sin distinguir mayusculas, baja de colaboradores, rastro de auditoria y conversion de
 * cotizaciones con datos inconsistentes.
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarParametro,
  borrarCotizacion,
  convertirCotizacion,
  crearAusencia,
  crearAsignacionesEnLote,
  crearCliente,
  crearColaborador,
  crearCotizacion,
  crearProyecto,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  pausarProyecto,
  revertirConversion,
  type EntradaAsignacion,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const nuevoProyecto = (nombre: string, over: Record<string, unknown> = {}): string =>
    crearProyecto(ctx, {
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
      ...over,
    }).id;
  const nuevaCotizacion = (nombre: string): string =>
    crearCotizacion(ctx, {
      nombre,
      numeroPresupuesto: null,
      clienteId: null,
      areaId,
      subareaId,
      horasTotales: 450,
      fechaInicio: HOY,
      fechaDeadline: null,
      pesoPrioridad: null,
      estado: 'Activo',
      observaciones: null,
      idHubspot: null,
      fechaCotizada: null,
    }).id;
  const asignar = (over: Partial<EntradaAsignacion>, id?: string) =>
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId: juan,
        proyectoId: null,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: 0.5,
        horasAsignadas: null,
        ...over,
      },
      HOY,
      id,
    );
  const auditoria = () =>
    ctx.db
      .prepare<[], { entidad: string; accion: string; detalle: string | null }>(
        'SELECT entidad, accion, detalle FROM auditoria ORDER BY id',
      )
      .all();
  return { ctx, areaId, subareaId, juan, nuevoProyecto, nuevaCotizacion, asignar, auditoria };
}

describe('parametros: rangos validos', () => {
  const rechaza = (clave: string, valor: number) => {
    const m = mundo();
    expect(() => actualizarParametro(m.ctx, clave, { valor })).toThrow(ErrorDeValidacion);
  };
  const acepta = (clave: string, valor: number) => {
    const m = mundo();
    expect(() => actualizarParametro(m.ctx, clave, { valor })).not.toThrow();
  };

  it('la eficiencia base va de mas de 0 a 1 (0,8 = 80 %)', () => {
    for (const v of [0, -1, 1.2, 80, Number.NaN]) rechaza('eficiencia_base', v);
    for (const v of [0.8, 1, 0.01]) acepta('eficiencia_base', v);
  });

  it('la jornada semanal tiene que ser mayor que 0', () => {
    rechaza('jornada_estandar_semanal', 0);
    rechaza('jornada_estandar_semanal', -45);
    acepta('jornada_estandar_semanal', 40);
  });

  it('los objetivos de horas no pueden ser negativos (0 vale)', () => {
    rechaza('objetivo_horas_semana', -5);
    rechaza('objetivo_horas_trimestre', -1);
    acepta('objetivo_horas_semana', 0);
    acepta('objetivo_horas_trimestre', 11500);
  });

  it('el horizonte es un numero entero de semanas mayor que 0', () => {
    rechaza('horizonte_semanas', 10.5);
    rechaza('horizonte_semanas', 0);
    rechaza('horizonte_semanas', -3);
    acepta('horizonte_semanas', 50);
  });

  it('una base nueva ya trae eficiencia base y horizonte para poder editarlos', () => {
    const m = mundo();
    const claves = m.ctx.db.prepare<[], { clave: string }>('SELECT clave FROM parametro').all().map((p) => p.clave);
    expect(claves).toEqual(expect.arrayContaining(['eficiencia_base', 'horizonte_semanas']));
  });
});

describe('ausencias', () => {
  it('no se guarda una ausencia sin horas, ni con horas negativas', () => {
    const m = mundo();
    expect(() => crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-02-02', horasPorTipo: {}, horasExtra: 0 })).toThrow(
      /no tiene horas/,
    );
    expect(() =>
      crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-02-02', horasPorTipo: { vacaciones: 0 }, horasExtra: 0 }),
    ).toThrow(ErrorDeValidacion);
    expect(() =>
      crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-02-02', horasPorTipo: { vacaciones: -8 }, horasExtra: 0 }),
    ).toThrow(ErrorDeValidacion);
  });

  it('con horas se guarda, y la auditoria dice de quien es y cuantas horas', () => {
    const m = mundo();
    crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-02-02', horasPorTipo: { vacaciones: 8 }, horasExtra: 2 });
    const alta = m.auditoria().find((a) => a.entidad === 'ausencia' && a.accion === 'alta');
    expect(alta?.detalle).toMatch(/Juan/);
    expect(alta?.detalle).toMatch(/vacaciones 8 h/);
    expect(alta?.detalle).toMatch(/horas extra 2 h/);
  });
});

describe('nombres repetidos sin distinguir mayusculas ni tildes', () => {
  it('clientes: "akron" y "Akrón" chocan con "AKRON"', () => {
    const m = mundo();
    crearCliente(m.ctx, { nombre: 'AKRON', fechaAlta: HOY, fechaBaja: null });
    expect(() => crearCliente(m.ctx, { nombre: 'akron', fechaAlta: HOY, fechaBaja: null })).toThrow(/Ya existe un cliente/);
    expect(() => crearCliente(m.ctx, { nombre: '  Akrón ', fechaAlta: HOY, fechaBaja: null })).toThrow(/Ya existe un cliente/);
    expect(() => crearCliente(m.ctx, { nombre: 'Otro', fechaAlta: HOY, fechaBaja: null })).not.toThrow();
  });

  it('colaboradores y proyectos tambien', () => {
    const m = mundo();
    expect(() =>
      crearColaborador(m.ctx, { nombre: 'JUAN', areaId: m.areaId, subareaId: null, horasPorSemana: 45, fechaAlta: HOY, fechaBaja: null }),
    ).toThrow(/Ya existe un colaborador/);
    m.nuevoProyecto('MACA');
    expect(() => m.nuevoProyecto('maca')).toThrow(/Ya existe un proyecto/);
  });
});

describe('baja de colaboradores: la asignacion no puede pasar de la fecha de baja', () => {
  const conBaja = () => {
    const m = mundo();
    const id = crearColaborador(m.ctx, {
      nombre: 'Ana',
      areaId: m.areaId,
      subareaId: m.subareaId,
      horasPorSemana: 45,
      fechaAlta: '2025-01-06',
      fechaBaja: '2026-03-31',
    }).id;
    return { ...m, ana: id, p: m.nuevoProyecto('P') };
  };

  it('termina el dia de la baja o antes: se guarda', () => {
    const m = conBaja();
    expect(() => m.asignar({ colaboradorId: m.ana, proyectoId: m.p, fechaHasta: '2026-03-31' })).not.toThrow();
    expect(() => m.asignar({ colaboradorId: m.ana, proyectoId: m.p, fechaDesde: '2026-02-02', fechaHasta: '2026-03-02', pesoDedicacion: 0.2 })).not.toThrow();
  });

  it('termina despues de la baja, o no tiene fin: se rechaza y explica que completar', () => {
    const m = conBaja();
    expect(() => m.asignar({ colaboradorId: m.ana, proyectoId: m.p, fechaHasta: '2026-04-15' })).toThrow(/fecha de baja 2026-03-31/);
    expect(() => m.asignar({ colaboradorId: m.ana, proyectoId: m.p, fechaHasta: null })).toThrow(/Fecha hasta/);
  });

  it('empieza despues de la baja: se rechaza (como antes)', () => {
    const m = conBaja();
    expect(() => m.asignar({ colaboradorId: m.ana, proyectoId: m.p, fechaDesde: '2026-04-06', fechaHasta: '2026-04-30' })).toThrow(
      /anterior al inicio/,
    );
  });

  it('un colaborador sin baja sigue pudiendo tener asignaciones abiertas', () => {
    const m = conBaja();
    expect(() => m.asignar({ proyectoId: m.p })).not.toThrow();
  });
});

describe('asignaciones creadas con el atajo de colaboradores al armar un proyecto', () => {
  it('no nacen pendientes de actualizar', () => {
    const m = mundo();
    const p = m.nuevoProyecto('P');
    crearAsignacionesEnLote(m.ctx, { proyectoId: p, colaboradorIds: [m.juan], fechaDesde: HOY }, HOY);
    expect(listarAsignaciones(m.ctx.db)[0]!.pendienteDeActualizar).toBe(false);
  });
});

describe('conversion de cotizaciones', () => {
  it('rechaza convertir si ya hay un proyecto con ese nombre, con un mensaje legible', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('MACA');
    m.nuevoProyecto('MACA');
    expect(() => convertirCotizacion(m.ctx, q, HOY)).toThrow(/Ya existe un proyecto llamado "MACA"/);
  });

  it('rechaza la conversion completa y dice que corregir cuando una asignacion dejaria a alguien sobreasignado', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.asignar({ cotizacionId: q, pesoDedicacion: 0.5 }); // Juan todavia esta libre: se guarda
    const real = m.nuevoProyecto('Real');
    m.asignar({ proyectoId: real, pesoDedicacion: 0.8 }); // despues toma el 80 % en un proyecto real
    expect.assertions(4);
    try {
      convertirCotizacion(m.ctx, q, HOY);
    } catch (e) {
      expect(e).toBeInstanceOf(ErrorDeValidacion);
      expect((e as ErrorDeValidacion).errores.join(' ')).toMatch(/Juan/);
    }
    // no se creo nada: sigue sin convertir y el proyecto nuevo no existe
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto').get()).toEqual({ n: 1 });
    expect(m.ctx.db.prepare('SELECT proyecto_convertido_id AS p FROM cotizacion').get()).toEqual({ p: null });
  });

  it('con asignaciones que si entran, convierte sin problema', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.asignar({ cotizacionId: q, pesoDedicacion: 0.5 });
    expect(convertirCotizacion(m.ctx, q, HOY).asignacionesCopiadas).toBe(1);
  });
});

describe('proyectos cerrados no cuentan para la sobreasignacion de las asignaciones nuevas', () => {
  it('despues del fin real de un proyecto, la persona queda libre para otro', () => {
    const m = mundo();
    const viejo = m.nuevoProyecto('Viejo', { fechaFinReal: '2026-01-30' });
    m.asignar({ proyectoId: viejo, pesoDedicacion: 0.8 }); // abierta: sigue "vigente" en los datos
    const nuevo = m.nuevoProyecto('Nuevo', { fechaInicio: '2026-03-02' });
    expect(() => m.asignar({ proyectoId: nuevo, fechaDesde: '2026-03-02', pesoDedicacion: 0.8 })).not.toThrow();
  });
});

describe('rastro de auditoria de lo que se borra o se quita', () => {
  it('borrar una cotizacion con asignaciones deja una baja por cada asignacion', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.asignar({ cotizacionId: q });
    borrarCotizacion(m.ctx, q);
    const bajas = m.auditoria().filter((a) => a.entidad === 'asignacion' && a.accion === 'baja');
    expect(bajas).toHaveLength(1);
    expect(bajas[0]!.detalle).toMatch(/Juan -> Cot/);
    expect(m.auditoria().find((a) => a.entidad === 'cotizacion' && a.accion === 'baja')?.detalle).toMatch(/1 asignacion/);
  });

  it('revertir una conversion deja una baja por cada asignacion del proyecto borrado', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.asignar({ cotizacionId: q });
    convertirCotizacion(m.ctx, q, HOY);
    revertirConversion(m.ctx, q);
    expect(m.auditoria().filter((a) => a.entidad === 'asignacion' && a.accion === 'baja')).toHaveLength(1);
  });

  it('pausar un proyecto con fecha limite guarda cual era la fecha que se quita', () => {
    const m = mundo();
    const p = m.nuevoProyecto('P', { fechaDeadline: '2026-06-30' });
    pausarProyecto(m.ctx, p, '2026-02-02');
    expect(m.auditoria().find((a) => a.detalle?.includes('pausado'))?.detalle).toMatch(/era 2026-06-30/);
  });
});
