/**
 * D54: el horizonte de proyección ya no es un parámetro. Si no se le fija uno, el motor proyecta hasta que todos los items
 * terminan, más un margen, con un tope de seguridad. Como el cálculo avanza siempre hacia adelante, el horizonte no
 * cambia ninguna fecha ni ninguna hora: solo cuánto se calcula.
 */

import { describe, expect, it } from 'vitest';

import { diferenciaEnDias, finDelTrimestreSiguiente, lunesDe, trimestreDe } from './calendario';
import { calcularConCotizaciones, calcularModoReal, TOPE_HORIZONTE_SEMANAS } from './motor';
import { asignacion, colaborador, datos, HOY, proyecto, semana } from './testUtils';

const finDe = (r: ReturnType<typeof calcularModoReal>, id: string) => r.items.find((i) => i.id === id)!.fechaFinEstimada;
const ultimaSemana = (r: ReturnType<typeof calcularModoReal>) => r.semanas[r.semanas.length - 1]!;
/** Lo que se espera como última semana: la del último trabajo, completada hasta el fin del trimestre siguiente. */
const esperadaDespuesDe = (fecha: string) => lunesDe(finDelTrimestreSiguiente(lunesDe(fecha)));

describe('D54: horizonte automático', () => {
  // 450 h con Juan solo (45 h por semana): termina en unas 10 semanas.
  const corto = () =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 450 })],
      asignaciones: [asignacion('a', 'juan', 'A', { pesoDedicacion: 1 })],
    });

  it('proyecta hasta el fin del trimestre siguiente al último trabajo, no un número fijo de semanas', () => {
    const r = calcularModoReal(corto(), { hoy: HOY });
    const fin = finDe(r, 'A')!;
    expect(fin).not.toBeNull();
    expect(ultimaSemana(r)).toBe(esperadaDespuesDe(fin));
    // El trimestre siguiente queda entero: la última semana es el último lunes de ese trimestre.
    expect(trimestreDe(ultimaSemana(r)).numero).not.toBe(trimestreDe(fin).numero);
    expect(r.semanas.length).toBeLessThan(60);
  });

  it('da las mismas fechas y las mismas horas que con un horizonte larguísimo fijado a mano', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana')],
      proyectos: [
        proyecto('A', { horasPresupuestadas: 900 }),
        proyecto('B', { horasPresupuestadas: 300, fechaInicio: semana(3) }),
        proyecto('C', { horasPresupuestadas: 5000 }),
      ],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.6 }),
        asignacion('a2', 'juan', 'B', { pesoDedicacion: 0.4 }),
        asignacion('a3', 'ana', 'C', { pesoDedicacion: 0.5 }),
      ],
    });
    const auto = calcularModoReal(d, { hoy: HOY });
    const fijo = calcularModoReal(d, { hoy: HOY, horizonteSemanas: TOPE_HORIZONTE_SEMANAS });
    for (const i of auto.items) {
      const j = fijo.items.find((x) => x.id === i.id)!;
      expect(i.fechaFinEstimada).toBe(j.fechaFinEstimada);
      expect(i.semanasAtraso).toBe(j.semanasAtraso);
      // Las semanas calculadas coinciden una por una con las del horizonte largo.
      for (const s of i.porSemana) {
        const t = j.porSemana.find((x) => x.semana === s.semana)!;
        expect(s.horasTotales).toBeCloseTo(t.horasTotales, 9);
      }
    }
  });

  it('un proyecto que tarda más de 52 semanas igual termina: antes figuraba "no llega"', () => {
    // 1.500 h con Juan al 40 % (18 h por semana): unas 83 semanas, más de las 52 que antes se proyectaban.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1500 })],
      asignaciones: [asignacion('a', 'juan', 'A', { pesoDedicacion: 0.4 })], // 18 h por semana: ~83 semanas
    });
    expect(finDe(calcularModoReal(d, { hoy: HOY, horizonteSemanas: 52 }), 'A')).toBeNull();
    const auto = calcularModoReal(d, { hoy: HOY });
    expect(finDe(auto, 'A')).not.toBeNull();
    expect(ultimaSemana(auto)).toBe(esperadaDespuesDe(finDe(auto, 'A')!));
  });

  it('un proyecto sin nadie que lo trabaje no obliga a proyectar hasta el tope', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 450 }), proyecto('Huerfano', { area: 'Otra', subarea: null, horasPresupuestadas: 500 })],
      asignaciones: [asignacion('a', 'juan', 'A', { pesoDedicacion: 1 })],
    });
    const r = calcularModoReal(d, { hoy: HOY });
    expect(finDe(r, 'Huerfano')).toBeNull();
    expect(finDe(r, 'A')).not.toBeNull();
    expect(r.semanas.length).toBeLessThan(40);
    expect(r.avisos.some((a) => a.includes('no llega a cubrir'))).toBe(true);
  });

  it('un proyecto que avanza pero no termina en 5 años queda sin fecha de fin y se calcula hasta el tope', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 100_000 })],
      asignaciones: [asignacion('a', 'juan', 'A', { pesoDedicacion: 0.5 })],
    });
    const r = calcularModoReal(d, { hoy: HOY });
    expect(finDe(r, 'A')).toBeNull();
    const futuras = r.semanas.filter((s) => diferenciaEnDias(HOY, s) >= 0).length;
    expect(futuras).toBeGreaterThan(TOPE_HORIZONTE_SEMANAS - 2);
    expect(futuras).toBeLessThanOrEqual(TOPE_HORIZONTE_SEMANAS + 1);
  });

  it('un proyecto que recibe horas un tiempo y después se queda sin nadie no pierde lo ya repartido por cortar el horizonte', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { area: 'Otra', subarea: null, horasPresupuestadas: 5000 }), proyecto('B', { horasPresupuestadas: 90 })], // A no tiene pool: solo recibe lo directo
      asignaciones: [
        asignacion('a', 'juan', 'A', { pesoDedicacion: 0.5, fechaHasta: semana(30) }), // se corta a las 30 semanas
        asignacion('b', 'juan', 'B', { pesoDedicacion: 0.5 }), // B termina enseguida
      ],
    });
    const auto = calcularModoReal(d, { hoy: HOY });
    const fijo = calcularModoReal(d, { hoy: HOY, horizonteSemanas: TOPE_HORIZONTE_SEMANAS });
    const a = (r: typeof auto) => r.items.find((i) => i.id === 'A')!;
    expect(a(auto).fechaFinEstimada).toBeNull();
    expect(a(auto).horasAsignadas).toBeCloseTo(a(fijo).horasAsignadas, 9);
    expect(a(auto).horasSinCubrir).toBeCloseTo(a(fijo).horasSinCubrir, 9);
  });

  it('sin ningún proyecto calcula igual, con el mínimo', () => {
    const r = calcularModoReal(datos({ colaboradores: [colaborador('juan')] }), { hoy: HOY });
    expect(r.items).toEqual([]);
    expect(ultimaSemana(r)).toBe(esperadaDespuesDe(HOY)); // sin trabajo: hasta el fin del trimestre siguiente al actual
  });

  it('un proyecto que arranca dentro de un año se calcula entero', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 450, fechaInicio: semana(60) })],
      asignaciones: [asignacion('a', 'juan', 'A', { pesoDedicacion: 1, fechaDesde: semana(60) })],
    });
    const r = calcularModoReal(d, { hoy: HOY });
    expect(finDe(r, 'A')).not.toBeNull();
    expect(diferenciaEnDias(semana(60), finDe(r, 'A')!)).toBeGreaterThan(0);
  });

  it('el escenario con cotizaciones también es automático y respeta lo fijado a mano', () => {
    const d = corto();
    const r = calcularConCotizaciones(d, [], { hoy: HOY });
    expect(finDe(r, 'A')).toBe(finDe(calcularModoReal(d, { hoy: HOY }), 'A'));
    expect(calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 }).semanas.length).toBeLessThan(
      calcularModoReal(d, { hoy: HOY, horizonteSemanas: 12 }).semanas.length,
    );
  });

  it('el fin del trimestre siguiente respeta el año fiscal (Q1 = set-nov, Q2 = dic-feb, Q3 = mar-may, Q4 = jun-ago)', () => {
    expect(finDelTrimestreSiguiente('2026-11-16')).toBe('2027-02-28'); // Q1 -> fin de Q2
    expect(finDelTrimestreSiguiente('2026-12-01')).toBe('2027-05-31'); // Q2 -> fin de Q3
    expect(finDelTrimestreSiguiente('2027-04-15')).toBe('2027-08-31'); // Q3 -> fin de Q4
    expect(finDelTrimestreSiguiente('2026-07-10')).toBe('2026-11-30'); // Q4 -> fin del Q1 del año fiscal siguiente
    expect(finDelTrimestreSiguiente('2027-02-28')).toBe('2027-05-31'); // último día de Q2
  });

  it('es determinista: mismos datos, mismo resultado', () => {
    const a = calcularModoReal(corto(), { hoy: HOY });
    const b = calcularModoReal(corto(), { hoy: HOY });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
