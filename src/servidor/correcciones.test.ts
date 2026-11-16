/**
 * Correcciones de la validacion completa (2026-11-05): rangos de parametros, ausencias vacias, nombres
 * repetidos sin distinguir mayusculas, baja de colaboradores, rastro de auditoria y conversion de
 * cotizaciones con datos inconsistentes.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  actualizarParametro,
  borrarCotizacion,
  borrarProyecto,
  convertirCotizacion,
  crearAusencia,
  crearAsignacionesEnLote,
  crearCliente,
  crearColaborador,
  crearCotizacion,
  crearProyecto,
  crearUsuario,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  listarAuditoria,
  pausarProyecto,
  revertirConversion,
  volverAVincularProyecto,
  type EntradaAsignacion,
} from './crud';
import { abrirBase, USUARIO_SISTEMA } from './db';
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

  it('el objetivo de ocupacion va de 0 a 100 % (0 y 1 valen); los objetivos en horas ya no existen (D55)', () => {
    for (const v of [-0.1, 1.01, 80, Number.NaN]) rechaza('objetivo_ocupacion', v);
    for (const v of [0, 0.8, 1]) acepta('objetivo_ocupacion', v);
    rechaza('objetivo_horas_semana', 680);
    rechaza('objetivo_horas_trimestre', 11500);
  });

  it('el horizonte ya no es un parametro (D54): no existe para editar', () => {
    rechaza('horizonte_semanas', 50);
  });

  it('una base que todavia trae el horizonte y los objetivos en horas los pierde al abrirse y arranca con el objetivo en 80 % (D54, D55)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'capacidad-test-'));
    const ruta = join(dir, 'prueba.db');
    try {
      const antes = abrirBase({ ruta });
      antes
        .prepare(
          "INSERT INTO parametro (clave, valor, descripcion, creado_por, creado_en) VALUES ('horizonte_semanas', 52, 'x', ?, '2026-01-01'), ('objetivo_horas_semana', 680, 'x', ?, '2026-01-01'), ('objetivo_horas_trimestre', 8840, 'x', ?, '2026-01-01')",
        )
        .run(USUARIO_SISTEMA, USUARIO_SISTEMA, USUARIO_SISTEMA);
      antes.close();
      const despues = abrirBase({ ruta });
      const valores = new Map(
        despues.prepare<[], { clave: string; valor: number }>('SELECT clave, valor FROM parametro').all().map((p) => [p.clave, p.valor]),
      );
      despues.close();
      for (const vieja of ['horizonte_semanas', 'objetivo_horas_semana', 'objetivo_horas_trimestre']) expect(valores.has(vieja)).toBe(false);
      expect(valores.get('objetivo_ocupacion')).toBe(0.8);
      expect([...valores.keys()]).toEqual(expect.arrayContaining(['eficiencia_base', 'jornada_estandar_semanal']));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('una base nueva ya trae la eficiencia base y el objetivo de ocupacion para poder editarlos, y no trae horizonte ni objetivos en horas', () => {
    const m = mundo();
    const claves = m.ctx.db.prepare<[], { clave: string }>('SELECT clave FROM parametro').all().map((p) => p.clave);
    expect(claves).toContain('eficiencia_base');
    expect(claves).not.toContain('horizonte_semanas');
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

describe('nombres repetidos: criterio exacto (sin falsos positivos ni negativos)', () => {
  const colaborador = (m: ReturnType<typeof mundo>, nombre: string) =>
    crearColaborador(m.ctx, { nombre, areaId: m.areaId, subareaId: null, horasPorSemana: 45, fechaAlta: HOY, fechaBaja: null });

  it('espacios de mas y otra capitalizacion cuentan como el mismo nombre', () => {
    const m = mundo();
    colaborador(m, 'Zeta Prueba');
    expect(() => colaborador(m, 'Zeta  Prueba')).toThrow(/Ya existe un colaborador/);
    expect(() => colaborador(m, '  zeta prueba  ')).toThrow(/Ya existe un colaborador/);
    expect(() => colaborador(m, 'ZETA PRUEBA')).toThrow(/Ya existe un colaborador/);
    expect(() => colaborador(m, 'Zéta Prueba')).toThrow(/Ya existe un colaborador/);
  });

  it('nombres distintos que solo se parecen NO se rechazan (Jose / Josse, Ross / Ros)', () => {
    const m = mundo();
    colaborador(m, 'Jose');
    colaborador(m, 'Ross');
    expect(() => colaborador(m, 'Josse')).not.toThrow();
    expect(() => colaborador(m, 'Ros')).not.toThrow();
    expect(() => colaborador(m, 'Sosa')).not.toThrow();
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
    expect(m.auditoria().find((a) => a.entidad === 'cotizacion' && a.accion === 'baja')?.detalle).toMatch(/1 asignación/);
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

describe('fechas imposibles, usuarios repetidos y borrados con relacion (validacion completa, 2026-11-06)', () => {
  it('una fecha que no existe en el calendario se rechaza con mensaje claro, sin error interno', () => {
    const m = mundo();
    expect(() => m.nuevoProyecto('Imposible', { fechaInicio: '2026-02-31' })).toThrow(/no es una fecha válida/);
    expect(() => m.nuevoProyecto('Imposible', { fechaDeadline: '2026-13-01' })).toThrow(/no es una fecha válida/);
    expect(() => m.asignar({ proyectoId: m.nuevoProyecto('P'), fechaHasta: '2026-04-31' })).toThrow(/no es una fecha válida/);
  });

  it('la fecha cotizada tambien se valida', () => {
    const m = mundo();
    expect(() =>
      crearCotizacion(m.ctx, {
        nombre: 'Q',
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
        fechaCotizada: '2026-02-30',
      }),
    ).toThrow(/Fecha cotizada no es una fecha válida/);
  });

  it('el mismo usuario con otra capitalizacion o espacios de mas es el mismo usuario', () => {
    const m = mundo();
    const a = crearUsuario(m.ctx.db, 'qa ui3').id;
    expect(crearUsuario(m.ctx.db, 'QA UI3').id).toBe(a);
    expect(crearUsuario(m.ctx.db, '  qa   ui3 ').id).toBe(a);
    expect(crearUsuario(m.ctx.db, 'qa ui4').id).not.toBe(a);
  });

  it('un proyecto nacido de una cotizacion se puede borrar como cualquier otro: la cotizacion queda Inactiva y sin proyecto, y queda registro', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    convertirCotizacion(m.ctx, q, HOY);
    const proyectoId = cargarDatosModelo(m.ctx.db).proyectos.find((p) => p.nombre === 'Cot')!.id;
    const antes = listarAuditoria(m.ctx.db).length;

    borrarProyecto(m.ctx, proyectoId);

    const datos = cargarDatosModelo(m.ctx.db);
    expect(datos.proyectos.find((p) => p.id === proyectoId)).toBeUndefined();
    const cot = datos.cotizaciones.find((c) => c.id === q)!;
    expect(cot.estado).toBe('Inactivo');
    expect(cot.proyectoConvertidoId).toBeNull();

    const nuevas = listarAuditoria(m.ctx.db).slice(0, listarAuditoria(m.ctx.db).length - antes);
    const baja = nuevas.find((f) => f.entidad === 'proyecto' && f.accion === 'baja');
    expect(baja?.detalle).toMatch(/Cot.*eliminado.*nació de la cotización "Cot"/);
    const edicion = nuevas.find((f) => f.entidad === 'cotizacion' && f.accion === 'edicion');
    expect(edicion?.detalle).toMatch(/Se eliminó el proyecto "Cot".*Inactiva y sin proyecto/);
  });

  it('borrar el proyecto de una conversion no toca ID HubSpot, fecha cotizada ni N° de presupuesto de la cotizacion; deshacer la vuelve a vincular', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.ctx.db
      .prepare("UPDATE cotizacion SET id_hubspot = '555', fecha_cotizada = '2026-10-01', numero_presupuesto = 'P-77' WHERE id = ?")
      .run(q);
    convertirCotizacion(m.ctx, q, HOY);
    const original = cargarDatosModelo(m.ctx.db).proyectos.find((p) => p.nombre === 'Cot')!;
    expect(original.numeroPresupuesto).toBe('P-77');

    const { cotizacionOrigenId } = borrarProyecto(m.ctx, original.id);
    expect(cotizacionOrigenId).toBe(q);
    const fila = () =>
      m.ctx.db
        .prepare<[string], Record<string, unknown>>(
          'SELECT estado, proyecto_convertido_id, id_hubspot, fecha_cotizada, numero_presupuesto FROM cotizacion WHERE id = ?',
        )
        .get(q);
    expect(fila()).toEqual({
      estado: 'Inactivo',
      proyecto_convertido_id: null,
      id_hubspot: '555',
      fecha_cotizada: '2026-10-01',
      numero_presupuesto: 'P-77',
    });

    // "Deshacer": el proyecto vuelve (id nuevo, con su N° de presupuesto) y se vuelve a vincular.
    const nuevoId = m.nuevoProyecto('Cot', { numeroPresupuesto: 'P-77' });
    expect(nuevoId).not.toBe(original.id);
    volverAVincularProyecto(m.ctx, nuevoId, q);
    expect(fila()).toEqual({
      estado: 'Proyecto en curso',
      proyecto_convertido_id: nuevoId,
      id_hubspot: '555',
      fecha_cotizada: '2026-10-01',
      numero_presupuesto: 'P-77',
    });
    // Y la conversion se puede revertir como cualquier otra.
    expect(() => revertirConversion(m.ctx, q)).not.toThrow();
    expect(fila()).toMatchObject({ estado: 'Activo', proyecto_convertido_id: null, id_hubspot: '555' });
  });

  it('volver a vincular se rechaza si la cotizacion ya cambio desde el borrado (no cambia nada)', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    convertirCotizacion(m.ctx, q, HOY);
    const id = cargarDatosModelo(m.ctx.db).proyectos.find((p) => p.nombre === 'Cot')!.id;
    borrarProyecto(m.ctx, id);
    const nuevo = m.nuevoProyecto('Cot');
    // Alguien la paso a Activo mientras tanto.
    m.ctx.db.prepare("UPDATE cotizacion SET estado = 'Activo' WHERE id = ?").run(q);
    expect(() => volverAVincularProyecto(m.ctx, nuevo, q)).toThrow(/ya no está como quedó/);
    expect(() => volverAVincularProyecto(m.ctx, 'no-existe', q)).toThrow(/proyecto no existe/);
    expect(() => volverAVincularProyecto(m.ctx, nuevo, 'no-existe')).toThrow(/cotización no existe/);
    const cot = cargarDatosModelo(m.ctx.db).cotizaciones.find((c) => c.id === q)!;
    expect(cot.proyectoConvertidoId).toBeNull();
    expect(cot.estado).toBe('Activo');
  });

  it('un proyecto nacido de una cotizacion con asignaciones cargadas se rechaza igual que cualquier otro (primero las asignaciones)', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    m.asignar({ cotizacionId: q });
    convertirCotizacion(m.ctx, q, HOY);
    const proyectoId = cargarDatosModelo(m.ctx.db).proyectos.find((p) => p.nombre === 'Cot')!.id;
    expect(() => borrarProyecto(m.ctx, proyectoId)).toThrow(/asignación/);
    // Nada cambio: la cotizacion sigue convertida.
    const cot = cargarDatosModelo(m.ctx.db).cotizaciones.find((c) => c.id === q)!;
    expect(cot.proyectoConvertidoId).toBe(proyectoId);
  });

  it('no se puede asignar gente a una cotizacion inactiva ni a una ya convertida', () => {
    const m = mundo();
    const q = m.nuevaCotizacion('Cot');
    convertirCotizacion(m.ctx, q, HOY);
    expect(() => m.asignar({ cotizacionId: q })).toThrow(/ya se convirtió en proyecto/);
    const inactiva = m.nuevaCotizacion('Perdida');
    const datos = cargarDatosModelo(m.ctx.db);
    const cot = datos.cotizaciones.find((c) => c.id === inactiva)!;
    expect(cot.estado).toBe('Activo');
    m.ctx.db.prepare("UPDATE cotizacion SET estado = 'Inactivo' WHERE id = ?").run(inactiva);
    expect(() => m.asignar({ cotizacionId: inactiva })).toThrow(/está inactivo/);
  });
});
