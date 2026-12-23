/**
 * Decisiones del usuario sobre los hallazgos N-1 a N-3 de la revisión independiente del motor (2026-11-16):
 *
 *  N-1  Una asignación sin fecha "hasta" cuenta hasta el fin real de su proyecto o, si no cerró, hasta su fin estimado
 *       (nunca hasta la fecha límite), y cada asignación se cierra con lo suyo: el resultado de la validación de
 *       sobreasignación (7.1) no depende de cuál se cargó antes.
 *  N-2  Al convertir horas a porcentaje no cuentan los días en que la persona todavía no está (antes de su alta) o ya no
 *       está (después de su baja).
 *  N-3  Una cotización es un modelo paralelo: cuando concluye, su parte liberada no se reparte entre las asignaciones de
 *       proyectos reales (D18 vale solo entre proyectos), así que nunca los adelanta.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias } from './calendario';
import { calcularConCotizaciones, calcularModoReal } from './motor';
import { validarSobreasignacion, type AsignacionPropuesta } from './reglas';
import {
  asignacion,
  asignacionCotizacion,
  colaborador,
  cotizacion,
  datos,
  HOY,
  proyecto,
  semana,
  semanaDeItem,
} from './testUtils';

const propuesta = (over: Partial<AsignacionPropuesta> = {}): AsignacionPropuesta => ({
  colaboradorId: 'juan',
  proyectoId: 'B',
  cotizacionId: null,
  fechaDesde: HOY,
  fechaHasta: null,
  modo: 'porcentaje',
  pesoDedicacion: 0.7,
  horasAsignadas: null,
  ...over,
});

describe('N-1: una asignación abierta dura hasta el fin estimado (o real) de su proyecto', () => {
  // A (45 h) con Juan al 70 % termina en la segunda semana; no hay nada abierto después.
  const base = (extra: Parameters<typeof datos>[0] = {}) =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 45 }), proyecto('B', { horasPresupuestadas: 1000, fechaInicio: semana(8) })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7 })],
      ...extra,
    });

  it('después de que A terminó, otra asignación del 70 % no sobreasigna', () => {
    expect(validarSobreasignacion(base(), propuesta({ fechaDesde: semana(8) }), HOY)).toEqual([]);
  });

  it('mientras A sigue en marcha, la misma asignación sí sobreasigna', () => {
    // B ya tiene que estar en curso esa semana: un proyecto que todavia no empezo no le pide nada a la persona (D65).
    const enCurso = base({ proyectos: [proyecto('A', { horasPresupuestadas: 45 }), proyecto('B', { horasPresupuestadas: 1000 })] });
    const v = validarSobreasignacion(enCurso, propuesta({ fechaDesde: semana(0), fechaHasta: semana(0) }), HOY);
    expect(v.length).toBeGreaterThan(0);
    expect(v[0]!.porcentajeTotal).toBeCloseTo(140, 6);
  });

  it('no usa la fecha límite: aunque A tenga una límite lejana, cuenta hasta cuando termina de verdad', () => {
    const d = base({
      proyectos: [
        proyecto('A', { horasPresupuestadas: 45, fechaDeadline: '2027-12-31' }),
        proyecto('B', { horasPresupuestadas: 1000, fechaInicio: semana(8) }),
      ],
    });
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(8) }), HOY)).toEqual([]);
  });

  it('un proyecto cerrado cuenta hasta su fin real', () => {
    const d = base({
      proyectos: [
        proyecto('A', { horasPresupuestadas: 1000, fechaFinReal: semana(2) }),
        proyecto('B', { horasPresupuestadas: 1000, fechaInicio: semana(8) }),
      ],
    });
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(8) }), HOY)).toEqual([]);
    const bEnCurso = { ...d, proyectos: [d.proyectos[0]!, proyecto('B', { horasPresupuestadas: 1000 })] };
    expect(validarSobreasignacion(bEnCurso, propuesta({ fechaDesde: semana(1), fechaHasta: semana(1) }), HOY).length).toBeGreaterThan(0);
  });

  it('el resultado no depende de cuál de las dos asignaciones abiertas se carga primero', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { horasPorSemana: 20 })],
      proyectos: [proyecto('A', { horasPresupuestadas: 400 }), proyecto('B', { horasPresupuestadas: 400 })],
    });
    const enA = asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.6 });
    const enB = asignacion('a2', 'juan', 'B', { pesoDedicacion: 0.6 });
    const comoPropuesta = (a: typeof enA): AsignacionPropuesta => ({
      colaboradorId: a.colaboradorId, proyectoId: a.proyectoId, cotizacionId: null, fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta, modo: 'porcentaje', pesoDedicacion: a.pesoDedicacion, horasAsignadas: null,
    });
    const resumen = (v: ReturnType<typeof validarSobreasignacion>) => v.map((x) => [x.semana, Math.round(x.porcentajeTotal)]);
    const bDespuesDeA = validarSobreasignacion({ ...d, asignaciones: [enA] }, comoPropuesta(enB), HOY);
    const aDespuesDeB = validarSobreasignacion({ ...d, asignaciones: [enB] }, comoPropuesta(enA), HOY);
    expect(bDespuesDeA.length).toBeGreaterThan(0); // 60 % + 60 % sobreasigna
    expect(resumen(bDespuesDeA)).toEqual(resumen(aDespuesDeB));
  });
});

describe('N-2: las horas pasadas a porcentaje no cuentan los días en que la persona no está', () => {
  it('persona que entra el miércoles: 18 h en la semana de ingreso son el 67 % de sus 27 h, no el 40 % de 45 h', () => {
    const d = datos({
      colaboradores: [colaborador('ana', { fechaAlta: '2026-01-07' })],
      proyectos: [proyecto('p1', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'ana', 'p1', { modo: 'horas', horasAsignadas: 18, fechaHasta: '2026-01-09' })],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 4 });
    expect(semanaDeItem(r, 'p1', semana(0))!.horasDirectas).toBeCloseTo(18, 6);
  });

  it('persona que se va el martes: 18 h hasta el viernes son todo lo que tiene esa semana (2 días)', () => {
    const d = datos({
      colaboradores: [colaborador('ana', { fechaBaja: '2026-01-06' })],
      proyectos: [proyecto('p1', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'ana', 'p1', { modo: 'horas', horasAsignadas: 18, fechaHasta: '2026-01-09' })],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 4 });
    expect(semanaDeItem(r, 'p1', semana(0))!.horasDirectas).toBeCloseTo(18, 6);
  });

  it('la validación de guardado usa la misma cuenta: 67 % + 40 % se pasa del 100 %, con los días no vigentes el 40 % no alcanzaba', () => {
    const d = datos({
      colaboradores: [colaborador('ana', { fechaAlta: '2026-01-07' })],
      proyectos: [proyecto('p1', { horasPresupuestadas: 1000 }), proyecto('p2', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'ana', 'p1', { modo: 'horas', horasAsignadas: 18, fechaHasta: '2026-01-09' })],
    });
    const v = validarSobreasignacion(
      d,
      propuesta({ colaboradorId: 'ana', proyectoId: 'p2', pesoDedicacion: 0.4, fechaHasta: '2026-01-09' }),
      HOY,
    );
    expect(v).toHaveLength(1);
    expect(v[0]!.porcentajeTotal).toBeCloseTo((18 / 27) * 100 + 40, 4);
  });
});

describe('N-3: una cotización nunca modifica a los proyectos reales (modelo paralelo)', () => {
  const mundo = () =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 45 })],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7 })],
    });

  it('cuando la cotización concluye, el proyecto real recibe lo mismo que sin ella (antes se llevaba toda la capacidad)', () => {
    const real = calcularModoReal(mundo(), { hoy: HOY, horizonteSemanas: 12 });
    const con = calcularConCotizaciones(mundo(), ['Q'], { hoy: HOY, horizonteSemanas: 12 });
    const ultima = semana(10);
    expect(semanaDeItem(con, 'A', ultima)!.horasDirectas).toBeCloseTo(semanaDeItem(real, 'A', ultima)!.horasDirectas, 6);
    expect(semanaDeItem(con, 'A', ultima)!.horasDirectas).toBeCloseTo(22.5, 6);
  });

  it('en ninguna semana el proyecto real recibe más horas con la cotización que sin ella', () => {
    const real = calcularModoReal(mundo(), { hoy: HOY, horizonteSemanas: 12 });
    const con = calcularConCotizaciones(mundo(), ['Q'], { hoy: HOY, horizonteSemanas: 12 });
    for (let n = 0; n < 12; n++) {
      expect(semanaDeItem(con, 'A', semana(n))!.horasDirectas).toBeLessThanOrEqual(semanaDeItem(real, 'A', semana(n))!.horasDirectas + 1e-9);
    }
  });

  it('entre proyectos reales (D65): al concluir uno, el que queda conserva su % (no absorbe el del otro)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 20 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 }),
        asignacion('a2', 'juan', 'B', { pesoDedicacion: 0.5 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 });
    expect(semanaDeItem(r, 'A', semana(0))!.horasDirectas).toBeCloseTo(22.5, 6);
    expect(semanaDeItem(r, 'A', semana(5))!.horasDirectas).toBeCloseTo(22.5, 6);
  });
});

// ===========================================================================
// D53 - dedicación en horas SIN fecha "hasta": consume las primeras horas disponibles de la persona
// ===========================================================================

describe('D53: una asignación en horas sin fecha "hasta" consume sus horas día a día, sin depender del horizonte', () => {
  const dirigidas = (r: ReturnType<typeof calcularModoReal>, item: string, n: number): number =>
    semanaDeItem(r, item, semana(n))?.horasDirectas ?? 0;

  it('sola: usa todo el tiempo de la persona (45 h por semana) hasta completar las 90 h, con cualquier horizonte', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 90 })],
    });
    for (const horizonteSemanas of [4, 6, 12, 52]) {
      const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas });
      expect(dirigidas(r, 'A', 0)).toBeCloseTo(45, 6);
      expect(dirigidas(r, 'A', 1)).toBeCloseTo(45, 6);
      expect(dirigidas(r, 'A', 2)).toBeCloseTo(0, 6);
      expect(r.alertasSobreasignacion).toEqual([]);
    }
  });

  it('respeta el porcentaje que la persona ya tiene en otro proyecto: toma el resto y, al terminar, el otro sigue igual', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 }),
        asignacion('a2', 'juan', 'B', { modo: 'horas', horasAsignadas: 100 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 12 });
    for (let n = 0; n < 4; n++) expect(dirigidas(r, 'B', n)).toBeCloseTo(22.5, 6); // la otra mitad de su tiempo
    expect(dirigidas(r, 'B', 4)).toBeCloseTo(10, 6); // las 10 h que faltaban para las 100
    expect(dirigidas(r, 'B', 5)).toBeCloseTo(0, 6);
    // El 50 % definido de A no cambia nunca: al terminar B no se reescala hacia arriba.
    for (let n = 0; n < 8; n++) expect(dirigidas(r, 'A', n)).toBeCloseTo(22.5, 6);
  });

  it('con otra asignación sin porcentaje, se reparten en partes iguales; cuando una termina, la otra toma todo', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A'), // sin porcentaje
        asignacion('a2', 'juan', 'B', { modo: 'horas', horasAsignadas: 45 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 12 });
    expect(dirigidas(r, 'A', 0)).toBeCloseTo(22.5, 6);
    expect(dirigidas(r, 'B', 0)).toBeCloseTo(22.5, 6);
    expect(dirigidas(r, 'A', 1)).toBeCloseTo(22.5, 6);
    expect(dirigidas(r, 'B', 1)).toBeCloseTo(22.5, 6); // 45 h cumplidas al cierre de la semana 1
    expect(dirigidas(r, 'B', 2)).toBeCloseTo(0, 6);
    expect(dirigidas(r, 'A', 2)).toBeCloseTo(45, 6);
  });

  it('si además tiene un tope de horas del proyecto menor, manda el menor', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 100, topeHorasProyecto: 40 })],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 8 });
    expect(dirigidas(r, 'A', 0)).toBeCloseTo(40, 6);
    expect(dirigidas(r, 'A', 1)).toBeCloseTo(0, 6);
  });

  it('el % del proyecto sin fecha "hasta" (carga vieja) se trata igual: son horas (10 % de 400 h = 40 h)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 400 })],
      asignaciones: [asignacion('a', 'juan', 'A', { modo: 'porcentaje', porcentajeSobre: 'proyecto', pesoDedicacion: 0.1 })],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 8 });
    expect(dirigidas(r, 'A', 0)).toBeCloseTo(40, 6);
    expect(dirigidas(r, 'A', 1)).toBeCloseTo(0, 6);
  });

  it('con fecha "hasta" nada cambia: se convierte a porcentaje con la capacidad de ese período', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { horasPorSemana: 20 })],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 10, fechaHasta: sumarDias(HOY, 11) })],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 8 });
    expect(dirigidas(r, 'A', 0)).toBeCloseTo(5, 6); // 10 h repartidas en las dos semanas del rango
    expect(dirigidas(r, 'A', 1)).toBeCloseTo(5, 6);
  });

  it('en una cotización también: consume sus horas y termina sola', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
      asignacionesCotizacion: [asignacionCotizacion('x', 'juan', 'Q', { modo: 'horas', horasAsignadas: 60 })],
    });
    const r = calcularConCotizaciones(d, ['Q'], { hoy: HOY, horizonteSemanas: 8 });
    expect(dirigidas(r, 'Q', 0)).toBeCloseTo(45, 6);
    expect(dirigidas(r, 'Q', 1)).toBeCloseTo(15, 6);
    expect(dirigidas(r, 'Q', 2)).toBeCloseTo(0, 6);
  });

  it('la validación de guardado no la cuenta como porcentaje: nunca sobreasigna por sí sola', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 1 })],
    });
    expect(
      validarSobreasignacion(d, propuesta({ proyectoId: 'B', modo: 'horas', pesoDedicacion: null, horasAsignadas: 100 }), HOY),
    ).toEqual([]);
  });

  it('y una asignación abierta en horas que ya existe tampoco suma a otra propuesta', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { modo: 'horas', horasAsignadas: 500 })],
    });
    expect(validarSobreasignacion(d, propuesta({ proyectoId: 'B', pesoDedicacion: 0.9 }), HOY)).toEqual([]);
  });
});
