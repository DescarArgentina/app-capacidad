/**
 * Dedicacion de la persona + parte del proyecto, a la vez en una misma asignacion.
 *
 * La persona aporta cada semana su % de tiempo (o sus horas, o todo lo libre si es
 * exclusiva) pero solo hasta cubrir `parte del proyecto x horas totales`; al llegar deja
 * de aportar y su tiempo queda libre.
 *
 * Colaborador de referencia: 45 h/semana (9 h por dia), sin ausencias, eficiencia 1.
 */

import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal } from './motor';
import { validarAsignacion, type AsignacionPropuesta } from './reglas';
import { asignacion, asignacionCotizacion, colaborador, cotizacion, datos, proyecto, semana, semanaDeColaborador, semanaDeItem, W1 } from './testUtils';

const OPCIONES = { hoy: W1, horizonteSemanas: 30 };

/** Horas directas que recibio el item en la semana `n` (0 = la primera). */
const directasEn = (r: ReturnType<typeof calcularModoReal>, itemId: string, n: number): number =>
  semanaDeItem(r, itemId, semana(n))!.horasDirectas;

describe('dedicacion + parte del proyecto en la misma asignacion', () => {
  it('50 % del tiempo y 50 % del proyecto: aporta a su ritmo hasta cubrir su parte y deja de aportar', () => {
    // 450 h de proyecto; le tocan 225 h; a 22,5 h por semana (50 % de 45 h) son 10 semanas.
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.5 })],
      }),
      OPCIONES,
    );
    for (let n = 0; n < 10; n++) expect(directasEn(r, 'p1', n)).toBeCloseTo(22.5, 6);
    expect(directasEn(r, 'p1', 10)).toBeCloseTo(0, 6);
    const directas = r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(225, 6);
  });

  it('sin la parte del proyecto, la misma asignacion sigue aportando (control)', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5 })],
      }),
      OPCIONES,
    );
    for (let n = 0; n < 20; n++) expect(directasEn(r, 'p1', n)).toBeCloseTo(22.5, 6);
    expect(r.items[0]!.horasSinCubrir).toBeCloseTo(0, 6);
  });

  it('al llegar al tope su tiempo queda libre: aparece como horas al pool, no como horas en asignaciones', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.5 })],
      }),
      OPCIONES,
    );
    const antes = semanaDeColaborador(r, 'c1', semana(9))!;
    expect(antes.horasEnAsignaciones).toBeCloseTo(22.5, 6);
    expect(antes.horasAlPool).toBeCloseTo(22.5, 6);
    const despues = semanaDeColaborador(r, 'c1', semana(10))!;
    expect(despues.horasEnAsignaciones).toBeCloseTo(0, 6);
    expect(despues.horasAlPool).toBeCloseTo(45, 6);
  });

  it('lo que le falta al proyecto despues del tope lo cubre el pool del area (otra persona sin asignar)', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1'), colaborador('c2')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.5 })],
      }),
      OPCIONES,
    );
    // Semanas 1 a 10: solo la asignada (22,5 h). Desde la 11, el item queda sin asignacion
    // activa y lo cubre el pool de las dos personas (90 h por semana): faltan 225 h.
    expect(directasEn(r, 'p1', 10)).toBeCloseTo(0, 6);
    expect(semanaDeItem(r, 'p1', semana(10))!.horasPool).toBeCloseTo(90, 6);
    expect(semanaDeItem(r, 'p1', semana(11))!.horasPool).toBeCloseTo(90, 6);
    expect(semanaDeItem(r, 'p1', semana(12))!.horasPool).toBeCloseTo(45, 6);
    expect(r.items[0]!.horasSinCubrir).toBeCloseTo(0, 6);
  });

  it('el tope se corta a mitad de semana, dia por dia', () => {
    // Exclusiva (9 h por dia): el 100 h de tope se llena en la tercera semana, dia 2 (9 + 1).
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 1000 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { topePorcentajeProyecto: 0.1 })],
      }),
      OPCIONES,
    );
    expect(directasEn(r, 'p1', 0)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 1)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 2)).toBeCloseTo(10, 6);
    expect(directasEn(r, 'p1', 3)).toBeCloseTo(0, 6);
  });

  it('exclusiva con tope: se lleva todo su tiempo libre hasta cubrir su parte', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { topePorcentajeProyecto: 0.2 })], // 90 h
      }),
      OPCIONES,
    );
    expect(directasEn(r, 'p1', 0)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 1)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 2)).toBeCloseTo(0, 6);
  });

  it('cargada en horas, la parte del proyecto tambien la limita', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [
          asignacion('a1', 'c1', 'p1', {
            modo: 'horas',
            horasAsignadas: 200,
            pesoDedicacion: null,
            fechaHasta: '2026-03-27',
            topePorcentajeProyecto: 0.1, // 45 h
          }),
        ],
      }),
      OPCIONES,
    );
    const directas = r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(45, 6);
  });

  it('un tope mayor a lo que alcanza a aportar no cambia nada', () => {
    const base = {
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
    };
    const conTope = calcularModoReal(
      datos({ ...base, asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 1 })] }),
      OPCIONES,
    );
    const sinTope = calcularModoReal(
      datos({ ...base, asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5 })] }),
      OPCIONES,
    );
    expect(conTope.items.map((i) => i.porSemana)).toEqual(sinTope.items.map((i) => i.porSemana));
    expect(conTope.items[0]!.fechaFinEstimada).toBe(sinTope.items[0]!.fechaFinEstimada);
  });

  it('con dos personas, cada una se frena en su parte y la otra sigue', () => {
    // 900 h: a c1 le tocan 225 h (25 %), a c2 450 h (50 %); las dos al 100 % de su tiempo.
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1'), colaborador('c2')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 900 })],
        asignaciones: [
          asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.25 }),
          asignacion('a2', 'c2', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.5 }),
        ],
      }),
      OPCIONES,
    );
    expect(semanaDeColaborador(r, 'c1', semana(9))!.horasEnAsignaciones).toBeCloseTo(22.5, 6);
    expect(semanaDeColaborador(r, 'c1', semana(10))!.horasEnAsignaciones).toBeCloseTo(0, 6);
    expect(semanaDeColaborador(r, 'c2', semana(19))!.horasEnAsignaciones).toBeCloseTo(22.5, 6);
    expect(semanaDeColaborador(r, 'c2', semana(20))!.horasEnAsignaciones).toBeCloseTo(0, 6);
  });

  it('la parte se mide sobre las horas del proyecto entero y se recalcula con las horas estimadas', () => {
    // 10 % de 1400 h estimadas (consumidas 100 h al 10 % de avance en un proyecto de 1000 h) = 140 h.
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 1000, horasConsumidas: 140, porcentajeAvance: 10 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { topePorcentajeProyecto: 0.1 })],
      }),
      OPCIONES,
    );
    const directas = r.items[0]!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(140, 6);
  });

  it('en una cotizacion tambien frena en su parte', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      cotizaciones: [cotizacion('q1', { horasTotales: 450 })],
      asignacionesCotizacion: [asignacionCotizacion('a1', 'c1', 'q1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.2 })],
    });
    const r = calcularConCotizaciones(d, ['q1'], OPCIONES);
    const directas = r.items.find((i) => i.id === 'q1')!.porSemana.reduce((t, s) => t + s.horasDirectas, 0);
    expect(directas).toBeCloseTo(90, 6);
  });
});

describe('parte del proyecto cargada en horas', () => {
  it('50 % del tiempo y 225 h del proyecto: aporta 22,5 h por semana hasta cubrir las 225 h', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5, topeHorasProyecto: 225 })],
      }),
      OPCIONES,
    );
    for (let n = 0; n < 10; n++) expect(directasEn(r, 'p1', n)).toBeCloseTo(22.5, 6);
    expect(directasEn(r, 'p1', 10)).toBeCloseTo(0, 6);
  });

  it('las horas son fijas: si cambian las horas del proyecto, siguen siendo las mismas', () => {
    const conHoras = (horasProyecto: number) =>
      calcularModoReal(
        datos({
          colaboradores: [colaborador('c1')],
          proyectos: [proyecto('p1', { horasPresupuestadas: horasProyecto })],
          asignaciones: [asignacion('a1', 'c1', 'p1', { topeHorasProyecto: 100 })],
        }),
        OPCIONES,
      ).items[0]!.porSemana.reduce((s, x) => s + x.horasDirectas, 0);
    expect(conHoras(450)).toBeCloseTo(100, 6);
    expect(conHoras(900)).toBeCloseTo(100, 6);
  });

  it('exclusiva con horas del proyecto: se lleva todo su tiempo libre hasta cubrirlas', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { topeHorasProyecto: 90 })],
      }),
      OPCIONES,
    );
    expect(directasEn(r, 'p1', 0)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 1)).toBeCloseTo(45, 6);
    expect(directasEn(r, 'p1', 2)).toBeCloseTo(0, 6);
  });
});

describe('validacion de la parte del proyecto', () => {
  const propuesta = (over: Partial<AsignacionPropuesta> = {}): AsignacionPropuesta => ({
    colaboradorId: 'c1',
    proyectoId: 'p1',
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: 0.5,
    horasAsignadas: null,
    ...over,
  });
  const base = () =>
    datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
    });

  it('acepta dedicacion + parte del proyecto', () => {
    expect(validarAsignacion(base(), propuesta({ topePorcentajeProyecto: 0.5 }), W1).valido).toBe(true);
  });

  it('rechaza una parte de 0 o negativa, y una mayor al 100 %', () => {
    expect(validarAsignacion(base(), propuesta({ topePorcentajeProyecto: 0 }), W1).valido).toBe(false);
    expect(validarAsignacion(base(), propuesta({ topePorcentajeProyecto: -0.1 }), W1).valido).toBe(false);
    const r = validarAsignacion(base(), propuesta({ topePorcentajeProyecto: 1.5 }), W1);
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toContain('100 %');
  });

  it('las partes de todas las personas de un proyecto no pueden pasar del 100 %', () => {
    const d = base();
    d.asignaciones = [asignacion('a1', 'c2', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.7 })];
    const r = validarAsignacion(d, propuesta({ topePorcentajeProyecto: 0.4 }), W1);
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toContain('100 %');
    expect(validarAsignacion(d, propuesta({ topePorcentajeProyecto: 0.3 }), W1).valido).toBe(true);
  });

  it('las partes en horas de todas las personas no pueden pasar de las horas del proyecto', () => {
    const d = base();
    d.asignaciones = [asignacion('a1', 'c2', 'p1', { pesoDedicacion: 0.5, topeHorasProyecto: 300 })];
    const r = validarAsignacion(d, propuesta({ topeHorasProyecto: 200 }), W1);
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toContain('100 %');
    expect(validarAsignacion(d, propuesta({ topeHorasProyecto: 150 }), W1).valido).toBe(true);
  });

  it('las partes en horas y en porcentaje se suman entre si', () => {
    const d = base();
    d.asignaciones = [asignacion('a1', 'c2', 'p1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.5 })]; // 225 h
    expect(validarAsignacion(d, propuesta({ topeHorasProyecto: 226 }), W1).valido).toBe(false);
    expect(validarAsignacion(d, propuesta({ topeHorasProyecto: 225 }), W1).valido).toBe(true);
  });

  it('una sola persona no puede tener mas horas que el proyecto', () => {
    expect(validarAsignacion(base(), propuesta({ topeHorasProyecto: 451 }), W1).valido).toBe(false);
  });

  it('no se cargan la parte en porcentaje y en horas a la vez, ni horas en cero', () => {
    const ambas = validarAsignacion(base(), propuesta({ topePorcentajeProyecto: 0.2, topeHorasProyecto: 50 }), W1);
    expect(ambas.valido).toBe(false);
    expect(ambas.errores.join(' ')).toContain('no en las dos');
    expect(validarAsignacion(base(), propuesta({ topeHorasProyecto: 0 }), W1).valido).toBe(false);
  });

  it('en una cotizacion pasarse del 100 % tambien bloquea (decision del usuario)', () => {
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      cotizaciones: [cotizacion('q1', { horasTotales: 450 })],
      asignacionesCotizacion: [asignacionCotizacion('a1', 'c2', 'q1', { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.7 })],
    });
    const r = validarAsignacion(
      d,
      propuesta({ proyectoId: null, cotizacionId: 'q1', topePorcentajeProyecto: 0.5 }),
      W1,
    );
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toContain('100 %');
  });
});

describe('el tiempo de la persona se libera al terminar el proyecto (ya sin parte del proyecto)', () => {
  const libre = (r: ReturnType<typeof calcularModoReal>, n: number) => semanaDeColaborador(r, 'c1', semana(n))!;

  it('desde la fecha estimada de fin en adelante, su tiempo vuelve al pool y no figura en el proyecto', () => {
    // 450 h al 50 % de 45 h/semana = 22,5 h por semana: se cubren en 20 semanas.
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5 })],
      }),
      OPCIONES,
    );
    expect(r.items[0]!.fechaFinEstimada).toBe('2026-05-22'); // viernes de la semana 20
    expect(libre(r, 19).horasEnAsignaciones).toBeCloseTo(22.5, 6);
    expect(libre(r, 20).horasEnAsignaciones).toBeCloseTo(0, 6);
    expect(libre(r, 20).horasAlPool).toBeCloseTo(45, 6);
    expect(libre(r, 25).horasEnAsignaciones).toBeCloseTo(0, 6);
  });

  it('con fecha de fin real, desde ese dia su tiempo queda libre aunque el proyecto no haya consumido todas sus horas', () => {
    const finReal = '2026-01-30'; // viernes de la semana 4
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450, fechaFinReal: finReal })],
        asignaciones: [asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.5 })],
      }),
      { hoy: '2026-02-16', horizonteSemanas: 30 },
    );
    expect(libre(r, 3).horasEnAsignaciones).toBeCloseTo(22.5, 6); // ultima semana del proyecto
    expect(libre(r, 4).horasEnAsignaciones).toBeCloseTo(0, 6);
    expect(libre(r, 4).horasAlPool).toBeCloseTo(45, 6);
    expect(r.items[0]!.horasAsignadas).toBeCloseTo(90, 6); // lo que se trabajo de verdad
  });

  it('el dia siguiente al fin real ya no se descuenta capacidad a la persona', () => {
    const r = calcularModoReal(
      datos({
        colaboradores: [colaborador('c1')],
        proyectos: [proyecto('p1', { horasPresupuestadas: 450, fechaFinReal: '2026-01-07' })], // miercoles
        asignaciones: [asignacion('a1', 'c1', 'p1')],
      }),
      { hoy: '2026-02-16', horizonteSemanas: 30 },
    );
    // Lunes a miercoles (3 dias de 9 h) en el proyecto; jueves y viernes libres.
    expect(libre(r, 0).horasEnAsignaciones).toBeCloseTo(27, 6);
    expect(libre(r, 0).horasAlPool).toBeCloseTo(18, 6);
  });
});

describe('la redistribucion de una asignacion concluida no oculta una sobreasignacion (D18 + seccion 19)', () => {
  // Una asignacion vieja de 0,1 que ya agoto sus horas, una real de 0,8 y una de cotizacion de 0,4: las dos que
  // siguen suman 1,2. Antes, al concluir la vieja, el motor las achicaba a 100 % y la alerta desaparecia.
  const escenario = (conVieja: boolean) =>
    datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('real', { horasPresupuestadas: 9000 }),
        ...(conVieja ? [proyecto('vieja', { horasPresupuestadas: 18 })] : []),
      ],
      cotizaciones: [cotizacion('cot', { horasTotales: 9000 })],
      asignaciones: [
        asignacion('a1', 'c1', 'real', { pesoDedicacion: 0.8 }),
        ...(conVieja ? [asignacion('a0', 'c1', 'vieja', { pesoDedicacion: 0.1 })] : []),
      ],
      asignacionesCotizacion: [asignacionCotizacion('a2', 'c1', 'cot', { pesoDedicacion: 0.4 })],
    });

  it('sin la asignacion vieja la sobreasignacion es de 120 % todas las semanas', () => {
    const r = calcularConCotizaciones(escenario(false), ['cot'], { hoy: W1, horizonteSemanas: 10 });
    for (const n of [0, 3, 6, 8]) {
      const s = semanaDeColaborador(r, 'c1', semana(n))!;
      expect(s.demanda).toBeCloseTo(1.2, 6);
      expect(s.sobreasignado).toBe(true);
    }
  });

  it('con la asignacion vieja: 130 % mientras esta activa y, cuando concluye, sigue en 120 % (no se achica a 100 %)', () => {
    const r = calcularConCotizaciones(escenario(true), ['cot'], { hoy: W1, horizonteSemanas: 12 });
    expect(semanaDeColaborador(r, 'c1', semana(0))!.demanda).toBeCloseTo(1.3, 6);
    for (const n of [7, 8, 10]) {
      const s = semanaDeColaborador(r, 'c1', semana(n))!;
      expect(s.demanda).toBeCloseTo(1.2, 6);
      expect(s.sobreasignado).toBe(true);
    }
  });

  it('lo que ya funcionaba sigue igual: si las que quedan suman menos de 1, se reparten hasta 100 %', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('a', { horasPresupuestadas: 9000 }), proyecto('b', { horasPresupuestadas: 9000 }), proyecto('vieja', { horasPresupuestadas: 18 })],
      asignaciones: [
        asignacion('a1', 'c1', 'a', { pesoDedicacion: 0.3 }),
        asignacion('a2', 'c1', 'b', { pesoDedicacion: 0.2 }),
        asignacion('a0', 'c1', 'vieja', { pesoDedicacion: 0.5 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: W1, horizonteSemanas: 10 });
    expect(semanaDeColaborador(r, 'c1', semana(6))!.horasEnAsignaciones).toBeCloseTo(45, 6); // 0,6 + 0,4 de 45 h
  });
});
