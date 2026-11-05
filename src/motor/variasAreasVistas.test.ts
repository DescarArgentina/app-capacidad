/**
 * Vistas con proyectos de varias areas: sin filtro de Area el proyecto es una sola fila
 * con las areas sumadas; filtrando un Area se ve solo esa parte, con su propio seguimiento
 * y su propia eficiencia.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias } from './calendario';
import { calcularConCotizaciones, calcularModoReal } from './motor';
import type { Proyecto, TramoArea } from './tipos';
import { asignacion, asignacionCotizacion, colaborador, cotizacion, datos, proyecto } from './testUtils';
import {
  detalleProyectos,
  FILTRO_GANTT_VACIO,
  FILTRO_VACIO,
  filasCotizaciones,
  filasGantt,
  impactoEnProyectosReales,
  opcionesDeFiltro,
  resumenSemanal,
} from './vistas';

const W1 = '2026-01-05';
const OPCIONES = { hoy: W1, horizonteSemanas: 80 };

const tramo = (id: string, area: string, subarea: string | null, horas: number, over: Partial<TramoArea> = {}): TramoArea => ({
  id,
  area,
  subarea,
  horasPresupuestadas: horas,
  porcentajeAvance: null,
  horasConsumidas: null,
  ...over,
});

const diseñador = colaborador('cD', { area: 'Diseño', subarea: null });
const simulador = colaborador('cS', { area: 'Simulacion', subarea: 'Procesos' });

/** El ejemplo del usuario: 600 h Diseño (100 h consumidas al 10 %) + 400 h Simulacion (400 h al 100 %). */
function maca(over: Partial<Proyecto> = {}): Proyecto {
  return proyecto('p1', {
    nombre: 'MACA',
    area: 'Diseño',
    subarea: null,
    horasPresupuestadas: 1000,
    tramos: [
      tramo('d', 'Diseño', null, 600, { horasConsumidas: 100, porcentajeAvance: 10 }),
      tramo('s', 'Simulacion', 'Procesos', 400, { horasConsumidas: 400, porcentajeAvance: 100 }),
    ],
    ...over,
  });
}

function resultadoDe(p: Proyecto, extra: Parameters<typeof datos>[0] = {}) {
  const d = datos({ colaboradores: [diseñador, simulador], proyectos: [p], ...extra });
  return { d, r: calcularModoReal(d, OPCIONES) };
}

describe('detalleProyectos con varias areas', () => {
  it('sin filtro: una sola fila por proyecto, con las areas sumadas', () => {
    const { r } = resultadoDe(maca());
    const filas = detalleProyectos(r, FILTRO_VACIO);
    expect(filas).toHaveLength(1);
    const f = filas[0]!;
    expect(f.id).toBe('p1');
    expect(f.nombre).toBe('MACA');
    expect(f.esMultiarea).toBe(true);
    expect(f.cantidadAreas).toBe(2);
    expect(f.areas).toEqual([
      { area: 'Diseño', subarea: null },
      { area: 'Simulacion', subarea: 'Procesos' },
    ]);
    expect(f.tramoId).toBeNull();
    expect(f.horasPresupuestadas).toBe(1000);
    expect(f.horasConsumidas).toBe(500);
    expect(f.porcentajeAvance).toBeCloseTo(46, 9); // 10 % de 600 h + 100 % de 400 h = 460 de 1000
    expect(f.horasFinalesEstimadas).toBeCloseTo(1400, 9); // 1000 (Diseño) + 400 (Simulacion)
    expect(f.eficiencia).toBeCloseTo((1000 / 1400) * 100, 9);
    expect(f.horasTotales).toBeCloseTo(1400, 9); // lo mismo que usa el motor para repartir capacidad
  });

  it('filtrando por Diseño: solo sus horas, su avance y su eficiencia', () => {
    const { r } = resultadoDe(maca());
    const f = detalleProyectos(r, { ...FILTRO_VACIO, areas: ['Diseño'] })[0]!;
    expect(detalleProyectos(r, { ...FILTRO_VACIO, areas: ['Diseño'] })).toHaveLength(1);
    expect(f.areas).toEqual([{ area: 'Diseño', subarea: null }]);
    expect(f.tramoId).toBe('d');
    expect(f.esMultiarea).toBe(true);
    expect(f.cantidadAreas).toBe(2);
    expect(f.horasPresupuestadas).toBe(600);
    expect(f.horasConsumidas).toBe(100);
    expect(f.porcentajeAvance).toBe(10);
    expect(f.horasFinalesEstimadas).toBeCloseTo(1000, 9);
    expect(f.eficiencia).toBeCloseTo(60, 9); // 600 / 1000
  });

  it('filtrando por la otra area: su propia parte', () => {
    const { r } = resultadoDe(maca());
    const f = detalleProyectos(r, { ...FILTRO_VACIO, areas: ['Simulacion'] })[0]!;
    expect(f.tramoId).toBe('s');
    expect(f.horasPresupuestadas).toBe(400);
    expect(f.horasConsumidas).toBe(400);
    expect(f.porcentajeAvance).toBe(100);
    expect(f.eficiencia).toBeCloseTo(100, 9);
  });

  it('filtrando por subarea tambien recorta las areas del proyecto', () => {
    const { r } = resultadoDe(maca());
    const f = detalleProyectos(r, { ...FILTRO_VACIO, subareas: ['Simulacion||Procesos'] })[0]!;
    expect(f.tramoId).toBe('s');
  });

  it('filtrando por un area que el proyecto no tiene, el proyecto no aparece', () => {
    const { r } = resultadoDe(maca());
    expect(detalleProyectos(r, { ...FILTRO_VACIO, areas: ['Gestion'] })).toEqual([]);
  });

  it('el filtro de Proyecto (por id) trae el proyecto con todas sus areas', () => {
    const { r } = resultadoDe(maca());
    const filas = detalleProyectos(r, { ...FILTRO_VACIO, itemIds: ['p1'] });
    expect(filas).toHaveLength(1);
    expect(filas[0]!.areas).toHaveLength(2);
  });

  it('un area sin datos de seguimiento cuenta con su presupuesto y 0 % de avance', () => {
    const p = maca({
      tramos: [
        tramo('d', 'Diseño', null, 600, { horasConsumidas: 100, porcentajeAvance: 10 }),
        tramo('s', 'Simulacion', 'Procesos', 400), // todavia sin cargar nada
      ],
    });
    const f = detalleProyectos(resultadoDe(p).r, FILTRO_VACIO)[0]!;
    expect(f.horasConsumidas).toBe(100);
    expect(f.porcentajeAvance).toBeCloseTo(6, 9); // 10 % de 600 h de 1000
    expect(f.horasFinalesEstimadas).toBeCloseTo(1400, 9); // 1000 + el presupuesto de la que no cargo
    expect(f.eficiencia).toBeCloseTo((1000 / 1400) * 100, 9);
  });

  it('sin ningun dato de seguimiento no inventa nada: queda todo en null (como siempre)', () => {
    const p = maca({ tramos: [tramo('d', 'Diseño', null, 600), tramo('s', 'Simulacion', 'Procesos', 400)] });
    const f = detalleProyectos(resultadoDe(p).r, FILTRO_VACIO)[0]!;
    expect(f.horasConsumidas).toBeNull();
    expect(f.porcentajeAvance).toBeNull();
    expect(f.horasFinalesEstimadas).toBeNull();
    expect(f.eficiencia).toBeNull();
    expect(f.horasPresupuestadas).toBe(1000);
  });

  it('un proyecto de una sola area no cambia: mismos campos de siempre y una sola area', () => {
    const p = proyecto('solo', { horasPresupuestadas: 100, porcentajeAvance: 50, horasConsumidas: 40 });
    const f = detalleProyectos(resultadoDe(p).r, FILTRO_VACIO)[0]!;
    expect(f.esMultiarea).toBe(false);
    expect(f.cantidadAreas).toBe(1);
    expect(f.tramoId).toBeNull();
    expect(f.areas).toEqual([{ area: 'Simulacion', subarea: 'Procesos' }]);
    expect(f.horasFinalesEstimadas).toBeCloseTo(80, 9);
    expect(f.eficiencia).toBeCloseTo(125, 9);
  });

  it('fecha de fin: termina cuando termina la ultima area; si una no llega, el proyecto tampoco', () => {
    const p = maca({ tramos: [tramo('d', 'Diseño', null, 90), tramo('s', 'Simulacion', 'Procesos', 45)], horasPresupuestadas: 135 });
    const f = detalleProyectos(resultadoDe(p).r, FILTRO_VACIO)[0]!;
    // Simulacion termina la primera semana, Diseño la segunda: el proyecto, la segunda.
    expect(f.fechaFinEstimada).toBe(sumarDias(W1, 7 + 4));

    const sinDiseño = resultadoDe(p, { colaboradores: [simulador] });
    expect(detalleProyectos(sinDiseño.r, FILTRO_VACIO)[0]!.fechaFinEstimada).toBeNull();
  });

  it('fecha limite: cumple solo si cumplen todas las areas', () => {
    const p = maca({
      fechaDeadline: sumarDias(W1, 4), // fin de la primera semana
      tramos: [tramo('d', 'Diseño', null, 90), tramo('s', 'Simulacion', 'Procesos', 45)],
      horasPresupuestadas: 135,
    });
    const f = detalleProyectos(resultadoDe(p).r, FILTRO_VACIO)[0]!;
    expect(f.cumpleDeadline).toBe(false); // Diseño llega una semana tarde
    expect(f.semanasAtraso).toBe(1);
    // Solo Simulacion si cumple.
    expect(detalleProyectos(resultadoDe(p).r, { ...FILTRO_VACIO, areas: ['Simulacion'] })[0]!.cumpleDeadline).toBe(true);
  });
});

describe('otras vistas con varias areas', () => {
  it('opcionesDeFiltro: una opcion por proyecto con todas sus areas', () => {
    const { r } = resultadoDe(maca());
    const opciones = opcionesDeFiltro(r);
    expect(opciones.items).toHaveLength(1);
    expect(opciones.items[0]!.valor).toBe('p1');
    expect(opciones.items[0]!.areas.map((a) => a.area)).toEqual(['Diseño', 'Simulacion']);
    expect(opciones.areas.map((a) => a.valor)).toEqual(['Diseño', 'Simulacion']);
  });

  it('resumenSemanal: la eficiencia del proyecto filtrado suma las areas, o es la del area si se filtra una', () => {
    const { r } = resultadoDe(maca());
    expect(resumenSemanal(r, { ...FILTRO_VACIO, itemIds: ['p1'] }, 680).kpis.eficienciaProyecto).toBeCloseTo((1000 / 1400) * 100, 9);
    expect(
      resumenSemanal(r, { ...FILTRO_VACIO, itemIds: ['p1'], areas: ['Diseño'] }, 680).kpis.eficienciaProyecto,
    ).toBeCloseTo(60, 9);
  });

  it('resumenSemanal: el filtro por id de proyecto incluye las horas de todas sus areas', () => {
    const p = maca({ tramos: [tramo('d', 'Diseño', null, 90), tramo('s', 'Simulacion', 'Procesos', 45)], horasPresupuestadas: 135 });
    const { r } = resultadoDe(p, {
      asignaciones: [asignacion('a1', 'cS', 'p1'), asignacion('a2', 'cD', 'p1')],
    });
    const semana1 = resumenSemanal(r, { ...FILTRO_VACIO, itemIds: ['p1'] }, 680).semanas[0]!;
    expect(semana1.horasProyectos).toBe(90);
    // Solo las personas de Simulacion: 45 h.
    expect(resumenSemanal(r, { ...FILTRO_VACIO, itemIds: ['p1'], areas: ['Simulacion'] }, 680).semanas[0]!.horasProyectos).toBe(45);
  });

  it('Gantt: la barra de la persona sale del area que representa, con el nombre del proyecto y el area', () => {
    const gestion = colaborador('cG', { area: 'Gestion', subarea: null });
    const { d, r } = resultadoDe(maca({ tramos: [tramo('d', 'Diseño', null, 90), tramo('s', 'Simulacion', 'Procesos', 45)], horasPresupuestadas: 135 }), {
      colaboradores: [diseñador, simulador, gestion],
      asignaciones: [asignacion('a1', 'cG', 'p1', { areaRepresentada: 'Simulacion', subareaRepresentada: 'Procesos' })],
    });
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.nombre).toBe('MACA (Simulacion / Procesos)');
  });

  it('impacto de cotizaciones: la fecha de un proyecto con varias areas es la de su ultima area', () => {
    const p = maca({ tramos: [tramo('d', 'Diseño', null, 90), tramo('s', 'Simulacion', 'Procesos', 45)], horasPresupuestadas: 135 });
    const q = cotizacion('q1', { area: 'Diseño', subarea: null, horasTotales: 450 });
    const d = datos({ colaboradores: [diseñador, simulador], proyectos: [p], cotizaciones: [q] });
    const sin = calcularConCotizaciones(d, [], OPCIONES);
    const con = calcularConCotizaciones(d, ['q1'], OPCIONES);
    const impacto = impactoEnProyectosReales(sin, con);
    expect(impacto).toHaveLength(1);
    expect(impacto[0]!.id).toBe('p1');
    expect(impacto[0]!.fechaFinEstimadaSinCotizaciones).toBe(sumarDias(W1, 7 + 4));
    // La cotizacion le compite el pool a Diseño: el proyecto termina mas tarde.
    expect(impacto[0]!.diasDeDiferencia).toBeGreaterThan(0);
  });
});

describe('cotizaciones con varias areas en la pestaña Cotizaciones', () => {
  const q = cotizacion('q1', {
    area: 'Diseño',
    subarea: null,
    horasTotales: 135,
    tramos: [
      { id: 'a', area: 'Diseño', subarea: null, horasTotales: 90 },
      { id: 'b', area: 'Simulacion', subarea: 'Procesos', horasTotales: 45 },
    ],
  });

  it('una sola fila con todas las areas, y las horas asignadas sumadas si esta tildada', () => {
    const d = datos({ colaboradores: [diseñador, simulador], cotizaciones: [q], asignacionesCotizacion: [asignacionCotizacion('x', 'cS', 'q1')] });
    const r = calcularConCotizaciones(d, ['q1'], OPCIONES);
    const filas = filasCotizaciones(d, r, ['q1'], FILTRO_VACIO);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.areas.map((a) => a.area)).toEqual(['Diseño', 'Simulacion']);
    expect(filas[0]!.seleccionada).toBe(true);
    expect(filas[0]!.horasAsignadas).toBe(135);
    expect(filas[0]!.fechaFinEstimada).toBe(sumarDias(W1, 7 + 4));
  });

  it('sin tildar no trae campos calculados', () => {
    const d = datos({ colaboradores: [diseñador, simulador], cotizaciones: [q] });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const fila = filasCotizaciones(d, r, [], FILTRO_VACIO)[0]!;
    expect(fila.horasAsignadas).toBeNull();
    expect(fila.fechaFinEstimada).toBeNull();
    expect(fila.cumpleDeadline).toBeNull();
  });

  it('el filtro de Area la deja pasar si alguna de sus areas coincide', () => {
    const d = datos({ colaboradores: [diseñador, simulador], cotizaciones: [q] });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    expect(filasCotizaciones(d, r, [], { ...FILTRO_VACIO, areas: ['Simulacion'] })).toHaveLength(1);
    expect(filasCotizaciones(d, r, [], { ...FILTRO_VACIO, areas: ['Gestion'] })).toHaveLength(0);
  });
});
