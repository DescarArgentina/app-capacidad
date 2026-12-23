/**
 * D65 (pedido del usuario, 2026-12-23): validación 7.1 con los proyectos en curso, sin redistribución entre
 * asignaciones con %, horas a % sobre toda la ventana, cierre que deja la "foto" y avance con consumidas en cero.
 */

import { describe, expect, it } from 'vitest';

import { cambiosPorCambioDeHoras, totalEfectivoDeAreas } from './cambioDeHoras';
import { horasFinalesEstimadasDe } from './escenario';
import { calcularModoReal } from './motor';
import { validarSobreasignacion, type AsignacionPropuesta } from './reglas';
import { horasFinalesEstimadas } from './vistas';
import { asignacion, colaborador, datos, HOY, proyecto, semana, semanaDeColaborador, semanaDeItem } from './testUtils';

const propuesta = (over: Partial<AsignacionPropuesta> = {}): AsignacionPropuesta => ({
  colaboradorId: 'juan',
  proyectoId: 'B',
  cotizacionId: null,
  fechaDesde: HOY,
  fechaHasta: semana(3),
  modo: 'porcentaje',
  pesoDedicacion: 0.7,
  horasAsignadas: null,
  ...over,
});

describe('D65 - 1: la validación del 100 % solo cuenta proyectos en curso esos días', () => {
  const base = (extra: Parameters<typeof datos>[0] = {}) =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7 })],
      ...extra,
    });

  it('control: con los dos proyectos en curso, 70 % + 70 % se rechaza', () => {
    expect(validarSobreasignacion(base(), propuesta(), HOY).length).toBeGreaterThan(0);
  });

  it('un proyecto que todavía no empezó no le pide nada a la persona esas semanas', () => {
    const d = base({
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000, fechaInicio: semana(8) })],
    });
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(0), fechaHasta: semana(3) }), HOY)).toEqual([]);
    // Pero cuando B ya empezó y A sigue en marcha, sí sobreasigna.
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(8), fechaHasta: semana(9) }), HOY).length).toBeGreaterThan(0);
  });

  it('un proyecto pausado esas semanas no compite', () => {
    const d = base({
      proyectos: [
        proyecto('A', { horasPresupuestadas: 1000, pausas: [{ id: 'p1', desde: semana(1), hasta: semana(5) }] }),
        proyecto('B', { horasPresupuestadas: 1000 }),
      ],
    });
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(2), fechaHasta: semana(3) }), HOY)).toEqual([]);
    expect(validarSobreasignacion(d, propuesta({ fechaDesde: semana(0), fechaHasta: semana(0) }), HOY).length).toBeGreaterThan(0);
  });
});

describe('D65 - 2: sin redistribuir entre asignaciones con %; solo las sin porcentaje usan lo sobrante', () => {
  it('cuando termina una con %, la otra con % conserva el suyo y la sin porcentaje se lleva lo que queda', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('A', { horasPresupuestadas: 18 }), // termina en la semana 0 a 40 %
        proyecto('B', { horasPresupuestadas: 1000 }),
        proyecto('C', { horasPresupuestadas: 1000 }),
      ],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.4 }),
        asignacion('a2', 'juan', 'B', { pesoDedicacion: 0.3 }),
        asignacion('a3', 'juan', 'C'), // sin porcentaje
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 });
    // Semana 0: A 40 % (18 h), B 30 % (13,5 h), C el 30 % que queda (13,5 h).
    expect(semanaDeItem(r, 'B', semana(0))!.horasDirectas).toBeCloseTo(13.5, 6);
    expect(semanaDeItem(r, 'C', semana(0))!.horasDirectas).toBeCloseTo(13.5, 6);
    // Semana 2, con A terminado: B sigue en 30 % (13,5 h) y C pasa a usar el 70 % sobrante (31,5 h), no se reparte a B.
    expect(semanaDeItem(r, 'B', semana(2))!.horasDirectas).toBeCloseTo(13.5, 6);
    expect(semanaDeItem(r, 'C', semana(2))!.horasDirectas).toBeCloseTo(31.5, 6);
    expect(semanaDeColaborador(r, 'juan', semana(2))!.horasAlPool).toBeCloseTo(0, 6);
  });

  it('la sin porcentaje NO queda en 0 h cuando termina una con %', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 18 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.4 }), asignacion('a2', 'juan', 'B')],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 });
    expect(semanaDeItem(r, 'B', semana(0))!.horasDirectas).toBeCloseTo(27, 6);
    expect(semanaDeItem(r, 'B', semana(2))!.horasDirectas).toBeCloseTo(45, 6);
  });
});

describe('D65 - 3: horas a porcentaje sobre toda la ventana, sin depender del horizonte', () => {
  it('con una asignación de 20 semanas, las primeras semanas dan lo mismo con horizonte corto o largo', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 5000 })],
      // 450 h repartidas en toda su ventana de 20 semanas (la capacidad real descuenta feriados).
      asignaciones: [asignacion('a1', 'juan', 'A', { modo: 'horas', horasAsignadas: 450, fechaHasta: semana(19) })],
    });
    const largo = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 30 });
    const referencia = semanaDeItem(largo, 'A', semana(0))!.horasDirectas;
    expect(referencia).toBeGreaterThan(20);
    expect(referencia).toBeLessThan(25);
    for (const horizonteSemanas of [4, 8]) {
      const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas });
      expect(semanaDeItem(r, 'A', semana(0))!.horasDirectas).toBeCloseTo(referencia, 9);
      expect(semanaDeItem(r, 'A', semana(3))!.horasDirectas).toBeCloseTo(referencia, 9);
    }
  });
});

describe('D65 - 4: al cerrar el proyecto queda la "foto"', () => {
  it('el porcentaje de una asignación en horas no cambia hacia atrás porque el proyecto cierre antes', () => {
    const asignaciones = [asignacion('a1', 'juan', 'A', { modo: 'horas', horasAsignadas: 450, fechaHasta: semana(19) })];
    const abierto = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 5000 })],
      asignaciones,
    });
    const cerrado = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 5000, fechaFinReal: semana(4) })],
      asignaciones,
    });
    const ra = calcularModoReal(abierto, { hoy: HOY, horizonteSemanas: 30 });
    const rc = calcularModoReal(cerrado, { hoy: HOY, horizonteSemanas: 30 });
    for (const n of [0, 1, 2, 3]) {
      expect(semanaDeItem(rc, 'A', semana(n))!.horasDirectas).toBeCloseTo(semanaDeItem(ra, 'A', semana(n))!.horasDirectas, 9);
    }
    expect(semanaDeColaborador(rc, 'juan', semana(0))!.demanda).toBeCloseTo(semanaDeColaborador(ra, 'juan', semana(0))!.demanda, 9);
    expect(rc.alertasSobreasignacion).toEqual([]);
  });
});

describe('D65 - 5: avance y horas consumidas, las dos distintas de cero', () => {
  it('con horas consumidas en cero o avance en cero se toman las presupuestadas', () => {
    expect(horasFinalesEstimadasDe({ horasConsumidas: 0, porcentajeAvance: 40 })).toBeNull();
    expect(horasFinalesEstimadasDe({ horasConsumidas: 30, porcentajeAvance: 0 })).toBeNull();
    expect(horasFinalesEstimadasDe({ horasConsumidas: 30, porcentajeAvance: 60 })).toBeCloseTo(50, 9);
    expect(horasFinalesEstimadas({ horasConsumidas: 0, porcentajeAvance: 40 })).toBeNull();
  });

  it('el motor usa las presupuestadas, no 0 h', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 90, horasConsumidas: 0, porcentajeAvance: 40 })],
      asignaciones: [asignacion('a1', 'juan', 'A')],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 });
    const item = r.items.find((i) => i.id === 'A')!;
    expect(item.horasTotales).toBeCloseTo(90, 9);
    expect(item.fechaFinEstimada).not.toBeNull();
  });
});

describe('D65 - 6: cambio de las horas del proyecto', () => {
  const base = { modo: 'porcentaje' as const, porcentajeSobre: 'persona' as const, pesoDedicacion: null, horasAsignadas: null, topePorcentajeProyecto: null, topeHorasProyecto: null };

  it('las horas fijas pasan a % del proyecto con el total de antes y se adaptan al total nuevo', () => {
    const cambios = cambiosPorCambioDeHoras(
      [{ id: 'a', ...base, modo: 'horas', horasAsignadas: 40 }, { id: 'b', ...base, topeHorasProyecto: 20 }, { id: 'c', ...base, pesoDedicacion: 0.5 }],
      100,
      50,
    );
    expect(cambios.map((c) => c.asignacionId)).toEqual(['a', 'b']);
    const a = cambios[0]!;
    expect(a.horasPersona).toEqual({ antes: 40, despues: 20 });
    expect(a.nuevaCarga).toMatchObject({ modo: 'porcentaje', porcentajeSobre: 'proyecto', horasAsignadas: null });
    expect(a.nuevaCarga!.pesoDedicacion).toBeCloseTo(0.4, 9);
    const b = cambios[1]!;
    expect(b.parteDelProyecto).toEqual({ antes: 20, despues: 10 });
    expect(b.nuevaCarga).toMatchObject({ topeHorasProyecto: null });
    expect(b.nuevaCarga!.topePorcentajeProyecto).toBeCloseTo(0.2, 9);
  });

  it('si el total no cambia no hay nada que avisar', () => {
    expect(cambiosPorCambioDeHoras([{ id: 'a', ...base, modo: 'horas', horasAsignadas: 40 }], 100, 100)).toEqual([]);
  });

  it('el total efectivo usa la proyección solo si avance y consumidas son distintos de cero', () => {
    expect(totalEfectivoDeAreas([{ horas: 100, porcentajeAvance: 50, horasConsumidas: 30 }, { horas: 20, porcentajeAvance: 40, horasConsumidas: 0 }])).toBeCloseTo(80, 9);
  });
});
