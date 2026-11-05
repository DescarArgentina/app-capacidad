/**
 * Proyectos y cotizaciones con varias areas: cada area reparte la capacidad libre de SU
 * area/subarea contra SUS horas (como un proyecto chico propio) y todas comparten
 * fechas, prioridad y pausas. Una asignacion aporta al area que "representa".
 *
 * Colaborador de referencia: 45 h/semana, sin ausencias, eficiencia 1.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias, viernesDe } from './calendario';
import { armarEscenario, elegirTramo, idDeTramo } from './escenario';
import { calcularConCotizaciones, calcularModoReal } from './motor';
import type { Proyecto, TramoArea } from './tipos';
import { asignacion, asignacionCotizacion, colaborador, cotizacion, datos, proyecto, semanaDeColaborador } from './testUtils';

const W1 = '2026-01-05';
const OPCIONES = { hoy: W1, horizonteSemanas: 20 };

const tramo = (id: string, area: string, subarea: string | null, horas: number, over: Partial<TramoArea> = {}): TramoArea => ({
  id,
  area,
  subarea,
  horasPresupuestadas: horas,
  porcentajeAvance: null,
  horasConsumidas: null,
  ...over,
});

function proyectoDosAreas(over: Partial<Proyecto> = {}, d = 90, s = 45): Proyecto {
  return proyecto('p1', {
    area: 'Diseño',
    subarea: null,
    horasPresupuestadas: d + s,
    tramos: [tramo('d', 'Diseño', null, d), tramo('s', 'Simulacion', 'Procesos', s)],
    ...over,
  });
}

const diseñador = (id = 'cD') => colaborador(id, { area: 'Diseño', subarea: null });
const simulador = (id = 'cS') => colaborador(id, { area: 'Simulacion', subarea: 'Procesos' });

describe('varias areas: un item por area, con su propio pool', () => {
  it('cada area se cubre con la capacidad libre de SU area, no la de la otra', () => {
    const d = datos({ colaboradores: [diseñador(), simulador()], proyectos: [proyectoDosAreas()] });
    const r = calcularModoReal(d, OPCIONES);

    const diseño = r.items.find((i) => i.id === idDeTramo('p1', 'd'))!;
    const sim = r.items.find((i) => i.id === idDeTramo('p1', 's'))!;
    expect(r.items).toHaveLength(2);
    expect(diseño.horasAsignadas).toBe(90); // 45 h/semana de la unica persona de Diseño
    expect(sim.horasAsignadas).toBe(45);
    // Diseño necesita dos semanas; Simulacion una: terminan en fechas distintas.
    expect(sim.fechaFinEstimada).toBe(viernesDe(W1));
    expect(diseño.fechaFinEstimada).toBe(viernesDe(sumarDias(W1, 7)));
  });

  it('todos los items de un proyecto comparten proyectoId y el total del proyecto', () => {
    const d = datos({ colaboradores: [diseñador(), simulador()], proyectos: [proyectoDosAreas()] });
    const r = calcularModoReal(d, OPCIONES);
    for (const i of r.items) {
      expect(i.proyectoId).toBe('p1');
      expect(i.horasTotalesProyecto).toBe(135);
    }
    expect(r.items.map((i) => i.tramoId).sort()).toEqual(['d', 's']);
  });

  it('un area sin nadie que la cubra no avanza, y la otra no le presta capacidad', () => {
    const d = datos({ colaboradores: [simulador()], proyectos: [proyectoDosAreas()] });
    const r = calcularModoReal(d, OPCIONES);
    expect(r.items.find((i) => i.tramoId === 'd')!.horasAsignadas).toBe(0);
    expect(r.items.find((i) => i.tramoId === 's')!.horasAsignadas).toBe(45);
  });

  it('el reparto del pool de cada area sigue las mismas reglas de prioridad que antes', () => {
    // Un segundo proyecto de una sola area (Diseño) compite por el pool de Diseño.
    const d = datos({
      colaboradores: [diseñador()],
      proyectos: [
        proyectoDosAreas({ pesoPrioridad: 1 }, 90, 45),
        proyecto('otro', { area: 'Diseño', subarea: null, horasPresupuestadas: 90, pesoPrioridad: 1 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    const primeraSemana = (id: string) => r.items.find((i) => i.id === id)!.porSemana[0]!.horasPool;
    // 45 h libres de Diseño repartidas por igual entre el area Diseño del proyecto y "otro".
    expect(primeraSemana(idDeTramo('p1', 'd'))).toBeCloseTo(22.5, 6);
    expect(primeraSemana('otro')).toBeCloseTo(22.5, 6);
  });
});

describe('varias areas: la asignacion aporta al area que representa', () => {
  it('sin elegir area, la persona aporta a la de su propia area', () => {
    const d = datos({
      colaboradores: [diseñador('cD'), simulador('cS')],
      proyectos: [proyectoDosAreas()],
      asignaciones: [asignacion('a1', 'cS', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeColaborador(r, 'cS', W1)!.horasPorItem).toEqual({ [idDeTramo('p1', 's')]: 45 });
    expect(r.items.find((i) => i.tramoId === 's')!.soloPool).toBe(false);
    expect(r.items.find((i) => i.tramoId === 'd')!.soloPool).toBe(true);
  });

  it('una persona de otra area elige a cual representa: su capacidad se suma a esa area', () => {
    const d = datos({
      colaboradores: [colaborador('cG', { area: 'Gestion', subarea: null })],
      proyectos: [proyectoDosAreas()],
      asignaciones: [asignacion('a1', 'cG', 'p1', { areaRepresentada: 'Simulacion', subareaRepresentada: 'Procesos' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeColaborador(r, 'cG', W1)!.horasPorItem).toEqual({ [idDeTramo('p1', 's')]: 45 });
    expect(r.items.find((i) => i.tramoId === 's')!.horasAsignadas).toBe(45);
    expect(r.items.find((i) => i.tramoId === 'd')!.horasAsignadas).toBe(0);
  });

  it('puede representar solo el area, sin subarea, y cae en el tramo de esa area', () => {
    const d = datos({
      colaboradores: [colaborador('cG', { area: 'Gestion', subarea: null })],
      proyectos: [proyectoDosAreas()],
      asignaciones: [asignacion('a1', 'cG', 'p1', { areaRepresentada: 'Simulacion' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeColaborador(r, 'cG', W1)!.horasPorItem).toEqual({ [idDeTramo('p1', 's')]: 45 });
  });

  it('mientras alguien esta asignado a mano a un area, esa area deja de consumir el pool', () => {
    const d = datos({
      colaboradores: [diseñador('cD'), simulador('cS'), colaborador('cG', { area: 'Gestion', subarea: null })],
      proyectos: [proyectoDosAreas({}, 90, 90)],
      asignaciones: [asignacion('a1', 'cG', 'p1', { areaRepresentada: 'Diseño' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const diseño = r.items.find((i) => i.tramoId === 'd')!;
    expect(diseño.porSemana[0]!.horasDirectas).toBe(45);
    expect(diseño.porSemana[0]!.horasPool).toBe(0); // tiene asignacion directa: no usa el pool
    // El pool de Diseño (cD) queda libre; Simulacion sigue usando el suyo.
    expect(r.items.find((i) => i.tramoId === 's')!.porSemana[0]!.horasPool).toBe(45);
    expect(semanaDeColaborador(r, 'cD', W1)!.horasAlPool).toBe(45);
  });

  it('elegirTramo: coincidencia exacta, luego solo area, luego area de la persona, luego la primera', () => {
    const tramos = [tramo('a', 'Diseño', null, 1), tramo('b', 'Simulacion', 'Procesos', 1), tramo('c', 'Simulacion', 'FEM', 1)];
    expect(elegirTramo(tramos, { areaRepresentada: 'Simulacion', subareaRepresentada: 'FEM' }, undefined).id).toBe('c');
    expect(elegirTramo(tramos, { areaRepresentada: 'Simulacion', subareaRepresentada: null }, undefined).id).toBe('b');
    expect(elegirTramo(tramos, {}, { area: 'Diseño', subarea: null }).id).toBe('a');
    expect(elegirTramo(tramos, {}, { area: 'Otra', subarea: null }).id).toBe('a');
  });
});

describe('varias areas: horas estimadas por area (seguimiento propio de cada una)', () => {
  it('cada area usa su proyeccion si tiene consumidas y avance, o su presupuesto si no (1400 h en total)', () => {
    const p = proyecto('p1', {
      area: 'Diseño',
      subarea: null,
      horasPresupuestadas: 1000,
      tramos: [
        tramo('d', 'Diseño', null, 600, { horasConsumidas: 100, porcentajeAvance: 10 }), // 1000 h estimadas
        tramo('s', 'Simulacion', 'Procesos', 400, { horasConsumidas: 400, porcentajeAvance: 100 }), // 400 h
      ],
    });
    const r = calcularModoReal(datos({ colaboradores: [diseñador(), simulador()], proyectos: [p] }), OPCIONES);
    expect(r.items.find((i) => i.tramoId === 'd')!.horasTotales).toBe(1000);
    expect(r.items.find((i) => i.tramoId === 's')!.horasTotales).toBe(400);
    expect(r.items[0]!.horasTotalesProyecto).toBe(1400);
  });

  it('un area sin datos de seguimiento usa su presupuesto aunque la otra ya tenga proyeccion', () => {
    const p = proyecto('p1', {
      area: 'Diseño',
      subarea: null,
      horasPresupuestadas: 1000,
      tramos: [
        tramo('d', 'Diseño', null, 600, { horasConsumidas: 100, porcentajeAvance: 10 }),
        tramo('s', 'Simulacion', 'Procesos', 400), // sin datos
      ],
    });
    const r = calcularModoReal(datos({ colaboradores: [diseñador(), simulador()], proyectos: [p] }), OPCIONES);
    expect(r.items.find((i) => i.tramoId === 'd')!.horasTotales).toBe(1000);
    expect(r.items.find((i) => i.tramoId === 's')!.horasTotales).toBe(400);
  });
});

describe('proyectos de una sola area no cambian', () => {
  it('un proyecto sin tramos, o con un solo tramo, da exactamente lo mismo que siempre', () => {
    const base = datos({
      colaboradores: [simulador()],
      proyectos: [proyecto('p1', { horasPresupuestadas: 100 })],
      asignaciones: [asignacion('a1', 'cS', 'p1', { pesoDedicacion: 0.5 })],
    });
    const conUnTramo = datos({
      colaboradores: [simulador()],
      proyectos: [proyecto('p1', { horasPresupuestadas: 100, tramos: [tramo('x', 'Simulacion', 'Procesos', 100)] })],
      asignaciones: [asignacion('a1', 'cS', 'p1', { pesoDedicacion: 0.5 })],
    });
    expect(calcularModoReal(conUnTramo, OPCIONES)).toEqual(calcularModoReal(base, OPCIONES));
    expect(calcularModoReal(base, OPCIONES).items[0]!.id).toBe('p1');
  });

  it('el escenario con cotizacion sin cotizaciones sigue dando lo mismo que el modo real', () => {
    const d = datos({
      colaboradores: [diseñador(), simulador()],
      proyectos: [proyectoDosAreas()],
      asignaciones: [asignacion('a1', 'cS', 'p1', { pesoDedicacion: 0.5 })],
    });
    expect(JSON.stringify(calcularConCotizaciones(d, [], OPCIONES))).toBe(JSON.stringify(calcularModoReal(d, OPCIONES)));
  });
});

describe('porcentaje del proyecto (proyecto -> persona)', () => {
  const finDeSemana5 = sumarDias(W1, 4 * 7 + 4);

  it('el 20 % de un proyecto de 1000 h equivale a cargar 200 h a la persona', () => {
    const base = {
      colaboradores: [diseñador('cD')],
      proyectos: [proyectoDosAreas({}, 600, 400)],
    };
    const comoPorcentaje = calcularModoReal(
      datos({
        ...base,
        asignaciones: [
          asignacion('a1', 'cD', 'p1', { fechaHasta: finDeSemana5, pesoDedicacion: 0.2, porcentajeSobre: 'proyecto' }),
        ],
      }),
      OPCIONES,
    );
    const comoHoras = calcularModoReal(
      datos({
        ...base,
        asignaciones: [
          asignacion('a1', 'cD', 'p1', { fechaHasta: finDeSemana5, modo: 'horas', horasAsignadas: 200, pesoDedicacion: null }),
        ],
      }),
      OPCIONES,
    );
    expect(comoPorcentaje.items.map((i) => i.porSemana)).toEqual(comoHoras.items.map((i) => i.porSemana));
    const directas = comoPorcentaje.items.find((i) => i.tramoId === 'd')!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(200, 6);
  });

  it('el porcentaje del proyecto se mide sobre las horas del proyecto ENTERO, no las de un area', () => {
    const d = datos({
      colaboradores: [diseñador('cD')],
      proyectos: [proyectoDosAreas({}, 600, 400)],
      asignaciones: [asignacion('a1', 'cD', 'p1', { fechaHasta: finDeSemana5, pesoDedicacion: 0.1, porcentajeSobre: 'proyecto' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const directas = r.items.find((i) => i.tramoId === 'd')!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(100, 6); // 10 % de 1000 h (no de las 600 h de Diseño)
  });

  it('usa las horas estimadas del proyecto cuando hay seguimiento cargado', () => {
    const p = proyecto('p1', {
      area: 'Diseño',
      subarea: null,
      horasPresupuestadas: 1000,
      tramos: [
        tramo('d', 'Diseño', null, 600, { horasConsumidas: 100, porcentajeAvance: 10 }), // 1000 h
        tramo('s', 'Simulacion', 'Procesos', 400), // 400 h
      ],
    });
    const d = datos({
      colaboradores: [diseñador('cD')],
      proyectos: [p],
      asignaciones: [asignacion('a1', 'cD', 'p1', { fechaHasta: finDeSemana5, pesoDedicacion: 0.1, porcentajeSobre: 'proyecto' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const directas = r.items.find((i) => i.tramoId === 'd')!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(140, 6); // 10 % de 1400 h
  });

  it('en un proyecto de una sola area, el porcentaje del proyecto es sobre sus horas', () => {
    const d = datos({
      colaboradores: [simulador()],
      proyectos: [proyecto('p1', { horasPresupuestadas: 500 })],
      asignaciones: [asignacion('a1', 'cS', 'p1', { fechaHasta: finDeSemana5, pesoDedicacion: 0.2, porcentajeSobre: 'proyecto' })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const directas = r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(100, 6);
  });

  it('un porcentaje de la persona (lo de siempre) no se ve afectado por el campo nuevo', () => {
    const sin = datos({
      colaboradores: [simulador()],
      proyectos: [proyecto('p1', { horasPresupuestadas: 500 })],
      asignaciones: [asignacion('a1', 'cS', 'p1', { pesoDedicacion: 0.4 })],
    });
    const con = datos({
      colaboradores: [simulador()],
      proyectos: [proyecto('p1', { horasPresupuestadas: 500 })],
      asignaciones: [asignacion('a1', 'cS', 'p1', { pesoDedicacion: 0.4, porcentajeSobre: 'persona' })],
    });
    expect(calcularModoReal(con, OPCIONES)).toEqual(calcularModoReal(sin, OPCIONES));
  });
});

describe('cotizaciones con varias areas', () => {
  it('cada area de la cotizacion es un item propio y la asignacion va a la que representa', () => {
    const c = cotizacion('q1', {
      area: 'Diseño',
      subarea: null,
      horasTotales: 135,
      tramos: [
        { id: 'a', area: 'Diseño', subarea: null, horasTotales: 90 },
        { id: 'b', area: 'Simulacion', subarea: 'Procesos', horasTotales: 45 },
      ],
    });
    const d = datos({
      colaboradores: [diseñador('cD'), simulador('cS'), colaborador('cG', { area: 'Gestion', subarea: null })],
      cotizaciones: [c],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'cG', 'q1', { areaRepresentada: 'Diseño' })],
    });
    const r = calcularConCotizaciones(d, ['q1'], OPCIONES);
    expect(r.items.map((i) => i.id).sort()).toEqual([idDeTramo('q1', 'a'), idDeTramo('q1', 'b')]);
    expect(r.items.every((i) => i.proyectoId === 'q1')).toBe(true);
    expect(semanaDeColaborador(r, 'cG', W1)!.horasPorItem).toEqual({ [idDeTramo('q1', 'a')]: 45 });
    expect(r.items.find((i) => i.tramoId === 'b')!.horasAsignadas).toBe(45); // la cubre el pool de Simulacion
  });

  it('una cotizacion de una sola area no cambia', () => {
    const d = datos({ colaboradores: [simulador()], cotizaciones: [cotizacion('q1')] });
    const r = calcularConCotizaciones(d, ['q1'], OPCIONES);
    expect(r.items.map((i) => i.id)).toEqual(['q1']);
    expect(armarEscenario(d, ['q1']).items[0]!.proyectoId).toBe('q1');
  });
});
