/**
 * Capa de servidor para proyectos y cotizaciones con varias areas, asignaciones que
 * representan un area, y asignaciones como porcentaje del proyecto (con sus topes).
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarCotizacion,
  actualizarProyecto,
  actualizarSeguimientoProyecto,
  borrarProyecto,
  convertirCotizacion,
  crearArea,
  crearColaborador,
  crearCotizacion,
  crearProyecto,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  listarCotizaciones,
  listarProyectos,
  revertirConversion,
  type EntradaAsignacion,
  type EntradaCotizacion,
  type EntradaProyecto,
} from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId: sim, subareaId: procesos, colaboradorId: juan } = sembrarColaborador(ctx);
  const { id: dis } = crearArea(ctx, 'Diseño');
  const { id: ges } = crearArea(ctx, 'Gestion');
  const nuevo = (nombre: string, areaId: string, subareaId: string | null = null): string =>
    crearColaborador(ctx, { nombre, areaId, subareaId, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null }).id;
  const ana = nuevo('Ana', dis);
  const gus = nuevo('Gus', ges);
  return { ctx, sim, procesos, dis, ges, juan, ana, gus };
}

function entradaProyecto(m: ReturnType<typeof mundo>, over: Partial<EntradaProyecto> = {}): EntradaProyecto {
  return {
    nombre: 'MACA',
    numeroPresupuesto: null,
    clienteId: null,
    areaId: m.dis,
    subareaId: null,
    horasPresupuestadas: 1000,
    fechaInicio: HOY,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
    areas: [
      { areaId: m.dis, subareaId: null, horas: 600 },
      { areaId: m.sim, subareaId: m.procesos, horas: 400 },
    ],
    ...over,
  };
}

function entradaAsignacion(m: ReturnType<typeof mundo>, colaboradorId: string, proyectoId: string, over: Partial<EntradaAsignacion> = {}): EntradaAsignacion {
  void m;
  return {
    colaboradorId,
    proyectoId,
    cotizacionId: null,
    fechaDesde: HOY,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: null,
    horasAsignadas: null,
    ...over,
  };
}

const asignar = (m: ReturnType<typeof mundo>, entrada: EntradaAsignacion, id?: string) =>
  guardarAsignacion(m.ctx, cargarDatosModelo(m.ctx.db), entrada, HOY, id);

describe('proyectos con varias areas: alta y validaciones', () => {
  it('guarda las areas, suma las horas y toma la primera como area del proyecto', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.horasPresupuestadas).toBe(1000);
    expect(p.areaId).toBe(m.dis);
    expect(p.areas.map((a) => [a.area, a.subarea, a.horas])).toEqual([
      ['Diseño', null, 600],
      ['Simulacion', 'Procesos', 400],
    ]);
    expect(p.areas.every((a) => a.tramoId !== null)).toBe(true);
    const modelo = cargarDatosModelo(m.ctx.db).proyectos.find((x) => x.id === id)!;
    expect(modelo.tramos).toHaveLength(2);
  });

  it('las horas de las areas tienen que sumar exactamente las del proyecto', () => {
    const m = mundo();
    expect(() => crearProyecto(m.ctx, entradaProyecto(m, { horasPresupuestadas: 1000, areas: [
      { areaId: m.dis, subareaId: null, horas: 600 },
      { areaId: m.sim, subareaId: m.procesos, horas: 300 },
    ] }))).toThrow(/suman 900 h y tienen que sumar exactamente/);
  });

  it('rechaza areas repetidas, horas en cero y subareas de otra area', () => {
    const m = mundo();
    const dos = (a: object, b: object) => entradaProyecto(m, { areas: [a, b] as EntradaProyecto['areas'] });
    expect(() => crearProyecto(m.ctx, dos({ areaId: m.dis, subareaId: null, horas: 500 }, { areaId: m.dis, subareaId: null, horas: 500 }))).toThrow(/repetida/);
    expect(() => crearProyecto(m.ctx, dos({ areaId: m.dis, subareaId: null, horas: 1000 }, { areaId: m.sim, subareaId: null, horas: 0 }))).toThrow(/mayores que cero/);
    expect(() => crearProyecto(m.ctx, dos({ areaId: m.dis, subareaId: m.procesos, horas: 500 }, { areaId: m.sim, subareaId: null, horas: 500 }))).toThrow(/no pertenece/);
  });

  it('una sola area en la lista es un proyecto comun: no crea filas de areas', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m, { areas: [{ areaId: m.dis, subareaId: null, horas: 1000 }] }));
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto_area').get()).toEqual({ n: 0 });
    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.areas).toHaveLength(1);
    expect(p.areas[0]!.tramoId).toBeNull();
  });

  it('sin la lista de areas (como siempre) es un proyecto de una area', () => {
    const m = mundo();
    const { areas: _quitada, ...sin } = entradaProyecto(m);
    const { id } = crearProyecto(m.ctx, sin);
    expect(listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas).toHaveLength(1);
  });
});

describe('proyectos con varias areas: edicion', () => {
  it('pasar de una a varias areas lleva el seguimiento del proyecto al area que ya era suya', () => {
    const m = mundo();
    const { areas: _a, ...simple } = entradaProyecto(m, { horasPresupuestadas: 1000 });
    const { id } = crearProyecto(m.ctx, simple);
    actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 25, horasConsumidas: 200 });

    actualizarProyecto(m.ctx, id, entradaProyecto(m));

    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.areas[0]).toMatchObject({ area: 'Diseño', porcentajeAvance: 25, horasConsumidas: 200 });
    expect(p.areas[1]).toMatchObject({ area: 'Simulacion', porcentajeAvance: null, horasConsumidas: null });
    expect(m.ctx.db.prepare('SELECT porcentaje_avance AS a, horas_consumidas AS c FROM proyecto WHERE id = ?').get(id)).toEqual({ a: null, c: null });
  });

  it('cambiar las horas de las areas conserva el seguimiento de las que siguen, y suma las nuevas', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const [tDis] = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: tDis!.tramoId!, porcentajeAvance: 10, horasConsumidas: 100 });
    const antes = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas.map((a) => a.tramoId);

    actualizarProyecto(m.ctx, id, entradaProyecto(m, {
      horasPresupuestadas: 1200,
      areas: [
        { areaId: m.dis, subareaId: null, horas: 700 },
        { areaId: m.sim, subareaId: m.procesos, horas: 300 },
        { areaId: m.ges, subareaId: null, horas: 200 },
      ],
    }));

    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.areas.map((a) => a.horas)).toEqual([700, 300, 200]);
    expect(p.areas[0]).toMatchObject({ tramoId: antes[0], porcentajeAvance: 10, horasConsumidas: 100 }); // mismo area, mismos datos
    expect(p.areas[1]!.tramoId).toBe(antes[1]);
    expect(p.horasPresupuestadas).toBe(1200);
  });

  it('volver a una sola area devuelve su seguimiento al proyecto y borra el resto', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const [tDis] = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: tDis!.tramoId!, porcentajeAvance: 40, horasConsumidas: 240 });

    actualizarProyecto(m.ctx, id, entradaProyecto(m, { horasPresupuestadas: 600, areas: [{ areaId: m.dis, subareaId: null, horas: 600 }] }));

    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.areas).toHaveLength(1);
    expect(p.areas[0]).toMatchObject({ tramoId: null, porcentajeAvance: 40, horasConsumidas: 240, horas: 600 });
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto_area').get()).toEqual({ n: 0 });
  });

  it('editar un proyecto con varias areas sin mandar la lista conserva las que tiene', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const { areas: _a, ...sinLista } = entradaProyecto(m, { nombre: 'MACA renombrado', horasPresupuestadas: 5 });
    actualizarProyecto(m.ctx, id, sinLista);
    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.nombre).toBe('MACA renombrado');
    expect(p.areas).toHaveLength(2);
    expect(p.horasPresupuestadas).toBe(1000); // manda la suma de las areas, no el valor suelto
  });

  it('no se puede sacar un area que alguna asignacion dice representar', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));
    expect(() =>
      actualizarProyecto(m.ctx, id, entradaProyecto(m, { areas: [{ areaId: m.dis, subareaId: null, horas: 600 }, { areaId: m.ges, subareaId: null, horas: 400 }] })),
    ).toThrow(/Gus está asignado representando a Simulacion/);
  });

  it('borrar el proyecto borra tambien sus areas', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    borrarProyecto(m.ctx, id);
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto_area').get()).toEqual({ n: 0 });
  });
});

describe('seguimiento por area y del proyecto entero', () => {
  function proyectoConAreas() {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const areas = () => listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    return { m, id, areas };
  }

  it('con un area elegida cambia solo esa', () => {
    const { m, id, areas } = proyectoConAreas();
    const [dis, sim] = areas();
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: dis!.tramoId!, porcentajeAvance: 10, horasConsumidas: 100 });
    expect(areas()[0]).toMatchObject({ porcentajeAvance: 10, horasConsumidas: 100 });
    expect(areas()[1]).toMatchObject({ porcentajeAvance: null, horasConsumidas: null });
    void sim;
  });

  it('sin area elegida (proyecto entero): el avance es el mismo en todas y las horas consumidas se reparten segun el presupuesto', () => {
    const { m, id, areas } = proyectoConAreas();
    actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 50, horasConsumidas: 500 });
    expect(areas().map((a) => a.porcentajeAvance)).toEqual([50, 50]);
    expect(areas().map((a) => a.horasConsumidas)).toEqual([300, 200]); // 60 % / 40 %
  });

  it('las horas presupuestadas del proyecto entero se escalan en proporcion y siguen sumando justo', () => {
    const { m, id, areas } = proyectoConAreas();
    actualizarSeguimientoProyecto(m.ctx, id, { horasPresupuestadas: 1500 });
    expect(areas().map((a) => a.horas)).toEqual([900, 600]);
    expect(listarProyectos(m.ctx.db).find((x) => x.id === id)!.horasPresupuestadas).toBe(1500);
    actualizarSeguimientoProyecto(m.ctx, id, { horasPresupuestadas: 1001 });
    const horas = areas().map((a) => a.horas);
    expect(horas.reduce((s, h) => s + h, 0)).toBeCloseTo(1001, 9);
  });

  it('las horas presupuestadas de un area puntual cambian el total del proyecto', () => {
    const { m, id, areas } = proyectoConAreas();
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: areas()[1]!.tramoId!, horasPresupuestadas: 500 });
    expect(areas().map((a) => a.horas)).toEqual([600, 500]);
    expect(listarProyectos(m.ctx.db).find((x) => x.id === id)!.horasPresupuestadas).toBe(1100);
  });

  it('la fecha limite y la facturacion siguen siendo del proyecto', () => {
    const { m, id } = proyectoConAreas();
    actualizarSeguimientoProyecto(m.ctx, id, { fechaDeadline: '2026-06-30', porcentajeFacturacion: 30 });
    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.fechaDeadline).toBe('2026-06-30');
    expect(cargarDatosModelo(m.ctx.db).proyectos.find((x) => x.id === id)!.porcentajeFacturacion).toBe(30);
  });

  it('rechaza un area que no es del proyecto, valores fuera de rango y proyectos de una sola area con area elegida', () => {
    const { m, id } = proyectoConAreas();
    expect(() => actualizarSeguimientoProyecto(m.ctx, id, { tramoId: 'no-existe', porcentajeAvance: 10 })).toThrow(/no pertenece/);
    expect(() => actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 120 })).toThrow(/0 a 100/);
    expect(() => actualizarSeguimientoProyecto(m.ctx, id, { horasConsumidas: -1 })).toThrow(ErrorDeValidacion);

    const { areas: _a, ...simple } = entradaProyecto(m, { nombre: 'Simple' });
    const { id: idSimple } = crearProyecto(m.ctx, simple);
    expect(() => actualizarSeguimientoProyecto(m.ctx, idSimple, { tramoId: 'x', porcentajeAvance: 10 })).toThrow(/una sola área/);
  });

  it('todo el cambio es atomico: si algo falla no queda a medias', () => {
    const { m, id, areas } = proyectoConAreas();
    expect(() => actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 10, horasPresupuestadas: 0 })).toThrow();
    expect(areas().map((a) => a.porcentajeAvance)).toEqual([null, null]);
  });
});

describe('asignaciones en proyectos con varias areas', () => {
  it('una persona de otra area tiene que elegir a cual representa', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    expect(() => asignar(m, entradaAsignacion(m, m.gus, id))).toThrow(/Gus es de Gestion.*elegí cuál representa/);
  });

  it('con un area valida queda guardada y se lista con el area que representa', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));
    const a = listarAsignaciones(m.ctx.db)[0]!;
    expect(a).toMatchObject({ area: 'Gestion', areaRepresentada: 'Simulacion', subareaRepresentada: 'Procesos' });
    expect(cargarDatosModelo(m.ctx.db).asignaciones[0]).toMatchObject({ areaRepresentada: 'Simulacion', subareaRepresentada: 'Procesos' });
  });

  it('rechaza representar un area que el proyecto no tiene', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    expect(() => asignar(m, entradaAsignacion(m, m.ana, id, { areaRepresentadaId: m.ges }))).toThrow(/no es una de las áreas/);
  });

  it('una persona cuya area esta en el proyecto no necesita elegir nada', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    expect(() => asignar(m, entradaAsignacion(m, m.ana, id))).not.toThrow();
    expect(listarAsignaciones(m.ctx.db)[0]!.areaRepresentadaId).toBeNull();
  });

  it('en un proyecto de una sola area el area representada no se guarda', () => {
    const m = mundo();
    const { areas: _a, ...simple } = entradaProyecto(m);
    const { id } = crearProyecto(m.ctx, simple);
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim }));
    expect(listarAsignaciones(m.ctx.db)[0]!.areaRepresentadaId).toBeNull();
  });

  it('editar la asignacion puede cambiar el area que representa', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const { id: asignacionId } = asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.dis }), asignacionId);
    expect(listarAsignaciones(m.ctx.db)[0]).toMatchObject({ areaRepresentada: 'Diseño', subareaRepresentada: null });
  });
});

describe('porcentaje del proyecto y topes de horas', () => {
  it('se guarda como porcentaje del proyecto y vuelve igual al listar', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 0.3, porcentajeSobre: 'proyecto' }));
    const a = listarAsignaciones(m.ctx.db)[0]!;
    expect(a).toMatchObject({ modo: 'porcentaje', pesoDedicacion: 0.3, porcentajeSobre: 'proyecto' });
    expect(cargarDatosModelo(m.ctx.db).asignaciones[0]!.porcentajeSobre).toBe('proyecto');
  });

  it('lo de siempre sigue siendo porcentaje de la persona', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 0.3 }));
    expect(listarAsignaciones(m.ctx.db)[0]!.porcentajeSobre).toBe('persona');
  });

  it('el porcentaje del proyecto es obligatorio y no se combina con horas', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    expect(() => asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: null, porcentajeSobre: 'proyecto' }))).toThrow(/obligatorio/);
    expect(() => asignar(m, entradaAsignacion(m, m.ana, id, { modo: 'horas', horasAsignadas: 100, porcentajeSobre: 'proyecto' }))).toThrow(/solo se carga como porcentaje/);
  });

  it('el 100 % de las horas del proyecto no se puede pasar: bloquea al guardar', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m)); // 1000 h
    asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 0.6, porcentajeSobre: 'proyecto' }));
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { pesoDedicacion: 0.5, porcentajeSobre: 'proyecto' }))).toThrow(
      /sumarían 1100\.0 h, el 110 %/,
    );
    // Justo el 100 % si entra.
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { pesoDedicacion: 0.4, porcentajeSobre: 'proyecto' }))).not.toThrow();
  });

  it('las horas cargadas a la persona tambien cuentan contra el total del proyecto', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.ana, id, { modo: 'horas', horasAsignadas: 700 }));
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { pesoDedicacion: 0.4, porcentajeSobre: 'proyecto' }))).toThrow(/no pueden superar el 100 %/);
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { pesoDedicacion: 0.3, porcentajeSobre: 'proyecto' }))).not.toThrow();
  });

  it('editar una asignacion no se cuenta a si misma dos veces', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const { id: asignacionId } = asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 0.9, porcentajeSobre: 'proyecto' }));
    expect(() => asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 1, porcentajeSobre: 'proyecto' }), asignacionId)).not.toThrow();
  });

  it('el porcentaje de la persona (sin horas fijas) no cuenta para el tope del proyecto', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 0.9 }));
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { pesoDedicacion: 1, porcentajeSobre: 'proyecto' }))).not.toThrow();
  });

  it('el tope usa las horas estimadas del proyecto cuando hay seguimiento cargado', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const [dis] = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: dis!.tramoId!, porcentajeAvance: 10, horasConsumidas: 100 }); // Diseño: 1000 h estimadas, total 1400
    asignar(m, entradaAsignacion(m, m.ana, id, { pesoDedicacion: 1, porcentajeSobre: 'proyecto' })); // 1400 h: justo
    expect(() => asignar(m, entradaAsignacion(m, m.juan, id, { modo: 'horas', horasAsignadas: 1 }))).toThrow(/no pueden superar el 100 %/);
  });

  it('en una cotizacion el tope tambien bloquea (decision del usuario)', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, {
      nombre: 'Cot', numeroPresupuesto: null, clienteId: null, areaId: m.dis, subareaId: null, horasTotales: 100,
      fechaInicio: HOY, fechaDeadline: null, pesoPrioridad: null, estado: 'Activo', observaciones: null,
    });
    asignar(m, { ...entradaAsignacion(m, m.ana, ''), proyectoId: null, cotizacionId: id, modo: 'horas', horasAsignadas: 80 });
    expect(() =>
      asignar(m, { ...entradaAsignacion(m, m.juan, ''), proyectoId: null, cotizacionId: id, modo: 'horas', horasAsignadas: 80 }),
    ).toThrow(/no pueden superar el 100 %/);
  });
});

describe('cotizaciones con varias areas y su conversion', () => {
  const entradaCot = (m: ReturnType<typeof mundo>, over: Partial<EntradaCotizacion> = {}): EntradaCotizacion => ({
    nombre: 'Cot MACA', numeroPresupuesto: null, clienteId: null, areaId: m.dis, subareaId: null, horasTotales: 500,
    fechaInicio: HOY, fechaDeadline: null, pesoPrioridad: null, estado: 'Activo', observaciones: null,
    areas: [
      { areaId: m.dis, subareaId: null, horas: 300 },
      { areaId: m.sim, subareaId: m.procesos, horas: 200 },
    ],
    ...over,
  });

  it('guarda las areas con sus horas y valida que sumen el total', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, entradaCot(m));
    const c = listarCotizaciones(m.ctx.db).find((x) => x.id === id)!;
    expect(c.areas.map((a) => [a.area, a.horas])).toEqual([['Diseño', 300], ['Simulacion', 200]]);
    expect(c.horasTotales).toBe(500);
    expect(() => crearCotizacion(m.ctx, entradaCot(m, { nombre: 'Mala', horasTotales: 999 }))).toThrow(/tienen que sumar exactamente/);
  });

  it('editar sin mandar la lista conserva las areas; mandar una sola la vuelve comun', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, entradaCot(m));
    const { areas: _a, ...sinLista } = entradaCot(m, { nombre: 'Cot renombrada' });
    actualizarCotizacion(m.ctx, id, sinLista);
    expect(listarCotizaciones(m.ctx.db)[0]!.areas).toHaveLength(2);
    actualizarCotizacion(m.ctx, id, entradaCot(m, { areas: [{ areaId: m.dis, subareaId: null, horas: 500 }] }));
    expect(listarCotizaciones(m.ctx.db)[0]!.areas).toHaveLength(1);
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM cotizacion_area').get()).toEqual({ n: 0 });
  });

  it('convertir copia las areas al proyecto y las asignaciones con su area representada y su porcentaje del proyecto', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, entradaCot(m));
    asignar(m, { ...entradaAsignacion(m, m.gus, ''), proyectoId: null, cotizacionId: id, areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos, pesoDedicacion: 0.2, porcentajeSobre: 'proyecto' });

    const { proyectoId } = convertirCotizacion(m.ctx, id);

    const p = listarProyectos(m.ctx.db).find((x) => x.id === proyectoId)!;
    expect(p.areas.map((a) => [a.area, a.horas])).toEqual([['Diseño', 300], ['Simulacion', 200]]);
    expect(p.horasPresupuestadas).toBe(500);
    const copiada = listarAsignaciones(m.ctx.db).find((a) => a.destinoId === proyectoId)!;
    expect(copiada).toMatchObject({ areaRepresentada: 'Simulacion', subareaRepresentada: 'Procesos', porcentajeSobre: 'proyecto', pesoDedicacion: 0.2 });
  });

  it('revertir la conversion borra el proyecto y sus areas', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, entradaCot(m));
    convertirCotizacion(m.ctx, id);
    revertirConversion(m.ctx, id);
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto_area').get()).toEqual({ n: 0 });
    expect(listarCotizaciones(m.ctx.db)[0]!.areas).toHaveLength(2); // las de la cotizacion siguen
  });
});

describe('el motor ve lo que se guardo', () => {
  it('un proyecto con varias areas reparte cada area con el pool de su area', async () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m, { horasPresupuestadas: 135, areas: [
      { areaId: m.dis, subareaId: null, horas: 90 },
      { areaId: m.sim, subareaId: m.procesos, horas: 45 },
    ] }));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));
    const { calcularModoReal } = await import('../motor/motor');
    const r = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY, horizonteSemanas: 10 });
    expect(r.items).toHaveLength(2);
    expect(r.items.every((i) => i.proyectoId === id)).toBe(true);
    const sim = r.items.find((i) => i.area === 'Simulacion')!;
    expect(sim.porSemana[0]!.horasDirectas).toBe(45); // Gus, de Gestion, aporta a Simulacion
  });
});

describe('Detalle por proyecto: avance y horas consumidas ponderados por area (de punta a punta)', () => {
  // Proyecto de 100 h repartido 50 % / 50 %: lo que se carga por area llega ponderado al total.
  const detalleDe = async (m: ReturnType<typeof mundo>, id: string, areas: string[] = []) => {
    const { calcularModoReal } = await import('../motor/motor');
    const { detalleProyectos, FILTRO_VACIO } = await import('../motor/vistas');
    const r = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY, horizonteSemanas: 10 });
    return detalleProyectos(r, { ...FILTRO_VACIO, areas }).filter((f) => f.id === id);
  };
  const proyectoCien = (m: ReturnType<typeof mundo>) =>
    crearProyecto(m.ctx, entradaProyecto(m, { horasPresupuestadas: 100, areas: [
      { areaId: m.dis, subareaId: null, horas: 50 },
      { areaId: m.sim, subareaId: m.procesos, horas: 50 },
    ] })).id;

  it('10 % en un area que es la mitad del proyecto = 5 % del total; filtrando el area se ve su 10 %', async () => {
    const m = mundo();
    const id = proyectoCien(m);
    const dis = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas.find((a) => a.area === 'Diseño')!;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: dis.tramoId!, porcentajeAvance: 10, horasConsumidas: 5 });

    const [total] = await detalleDe(m, id);
    expect(total!.porcentajeAvance).toBeCloseTo(5, 9);
    expect(total!.horasConsumidas).toBe(5);
    expect(total!.horasPresupuestadas).toBe(100);

    const [soloDiseño] = await detalleDe(m, id, ['Diseño']);
    expect(soloDiseño!.porcentajeAvance).toBe(10);
    expect(soloDiseño!.horasConsumidas).toBe(5);
    expect(soloDiseño!.horasPresupuestadas).toBe(50);

    // La otra area todavia no cargo nada: no hay avance ni horas propias.
    const [soloSimulacion] = await detalleDe(m, id, ['Simulacion']);
    expect(soloSimulacion!.porcentajeAvance).toBeNull();
    expect(soloSimulacion!.horasConsumidas).toBeNull();
  });

  it('cuando las dos areas cargan avance, el total es el promedio ponderado por su parte del presupuesto', async () => {
    const m = mundo();
    const id = proyectoCien(m);
    const areas = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: areas.find((a) => a.area === 'Diseño')!.tramoId!, porcentajeAvance: 10, horasConsumidas: 5 });
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: areas.find((a) => a.area === 'Simulacion')!.tramoId!, porcentajeAvance: 40, horasConsumidas: 20 });

    const [total] = await detalleDe(m, id);
    expect(total!.porcentajeAvance).toBeCloseTo(25, 9); // 10 % de 50 h + 40 % de 50 h = 25 de 100
    expect(total!.horasConsumidas).toBe(25);
  });

  it('con partes desiguales (30 / 70) cada area pesa lo que le toca del presupuesto', async () => {
    const m = mundo();
    const id = crearProyecto(m.ctx, entradaProyecto(m, { horasPresupuestadas: 100, areas: [
      { areaId: m.dis, subareaId: null, horas: 30 },
      { areaId: m.sim, subareaId: m.procesos, horas: 70 },
    ] })).id;
    const areas = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: areas.find((a) => a.area === 'Diseño')!.tramoId!, porcentajeAvance: 100 });
    const [total] = await detalleDe(m, id);
    expect(total!.porcentajeAvance).toBeCloseTo(30, 9); // el area chica terminada = 30 % del proyecto
  });
});

describe('volver de varias areas a una sola (casos que se vieron probando en pantalla)', () => {
  it('con la lista vacia (como la manda la pantalla) el area que queda conserva su avance y sus horas consumidas', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    const [dis] = listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas;
    actualizarSeguimientoProyecto(m.ctx, id, { tramoId: dis!.tramoId!, porcentajeAvance: 50, horasConsumidas: 300 });

    actualizarProyecto(m.ctx, id, entradaProyecto(m, { areaId: m.dis, subareaId: null, horasPresupuestadas: 600, areas: [] }));

    const p = listarProyectos(m.ctx.db).find((x) => x.id === id)!;
    expect(p.areas).toHaveLength(1);
    expect(p.areas[0]).toMatchObject({ tramoId: null, porcentajeAvance: 50, horasConsumidas: 300, horas: 600 });
  });

  it('no deja pasar a una sola area si una persona representa otra: avisa y no cambia nada', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));

    expect(() =>
      actualizarProyecto(m.ctx, id, entradaProyecto(m, { areaId: m.dis, subareaId: null, horasPresupuestadas: 1000, areas: [] })),
    ).toThrow(/Gus está asignado representando a Simulacion/);
    expect(listarProyectos(m.ctx.db).find((x) => x.id === id)!.areas).toHaveLength(2);
  });

  it('si la unica area que queda es la que la persona representa, si se puede', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    asignar(m, entradaAsignacion(m, m.gus, id, { areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos }));

    expect(() =>
      actualizarProyecto(m.ctx, id, entradaProyecto(m, { areaId: m.sim, subareaId: m.procesos, horasPresupuestadas: 400, areas: [] })),
    ).not.toThrow();
    // Ya no hay varias areas: la asignacion deja de "representar" una.
    expect(listarAsignaciones(m.ctx.db)[0]!.areaRepresentadaId).toBeNull();
  });

  it('lo mismo en una cotizacion', () => {
    const m = mundo();
    const { id } = crearCotizacion(m.ctx, {
      nombre: 'Cot', numeroPresupuesto: null, clienteId: null, areaId: m.dis, subareaId: null, horasTotales: 500,
      fechaInicio: HOY, fechaDeadline: null, pesoPrioridad: null, estado: 'Activo', observaciones: null,
      areas: [{ areaId: m.dis, subareaId: null, horas: 300 }, { areaId: m.sim, subareaId: m.procesos, horas: 200 }],
    });
    asignar(m, { ...entradaAsignacion(m, m.gus, ''), proyectoId: null, cotizacionId: id, areaRepresentadaId: m.sim, subareaRepresentadaId: m.procesos });
    expect(() =>
      actualizarCotizacion(m.ctx, id, {
        nombre: 'Cot', numeroPresupuesto: null, clienteId: null, areaId: m.dis, subareaId: null, horasTotales: 500,
        fechaInicio: HOY, fechaDeadline: null, pesoPrioridad: null, estado: 'Activo', observaciones: null, areas: [],
      }),
    ).toThrow(/Gus está asignado representando a Simulacion/);
  });

  it('la auditoria cuenta de verdad que paso con las areas (no "(vacio)")', () => {
    const m = mundo();
    const { id } = crearProyecto(m.ctx, entradaProyecto(m));
    actualizarProyecto(m.ctx, id, entradaProyecto(m, { areaId: m.dis, subareaId: null, horasPresupuestadas: 600, areas: [] }));
    const detalle = (m.ctx.db
      .prepare("SELECT detalle FROM auditoria WHERE entidad = 'proyecto' AND entidad_id = ? AND accion = 'edicion' ORDER BY fecha DESC")
      .get(id) as { detalle: string }).detalle;
    expect(detalle).toContain('Áreas: Diseño (600 h) + Simulacion / Procesos (400 h) -> Diseño');
    expect(detalle).not.toContain('vacio');
  });

  it('un proyecto de una sola area que solo cambia de nombre no menciona las areas en la auditoria', () => {
    const m = mundo();
    const { areas: _a, ...simple } = entradaProyecto(m);
    const { id } = crearProyecto(m.ctx, simple);
    actualizarProyecto(m.ctx, id, { ...simple, nombre: 'Otro nombre' });
    const detalle = (m.ctx.db
      .prepare("SELECT detalle FROM auditoria WHERE entidad = 'proyecto' AND entidad_id = ? AND accion = 'edicion'")
      .get(id) as { detalle: string }).detalle;
    expect(detalle).toContain('Nombre');
    expect(detalle).not.toContain('Areas');
  });
});
