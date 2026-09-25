/**
 * Plan de pruebas (docs/test-plan.md) - Categoria B: combinacion de factores.
 *
 * Formula D7 (capacidad.ts):
 *   horas_netas     = max(0, horas_base - horas_ausencia - horas_feriado + horas_extra)
 *   horas_efectivas = horas_netas x eficienciaBase x factorEstacional*
 *   (* solo si esFutura && !tieneDatosCargados, D15)
 */

import { describe, expect, it } from 'vitest';

import { calcularCapacidadSemanal } from './capacidad';
import { colaborador, parametros } from './testUtils';

const SEMANA_ACTUAL = '2026-09-07';
const SEMANA_FUTURA = '2026-09-14';

describe('B - combinacion de factores', () => {
  it('B-01a: base + ausencia + feriado + horas extra + eficiencia, todos juntos (semana en curso)', () => {
    // netas = 45 - 9 (ausencia) - 9 (feriado, jornada completa: escala 1) + 5 (extra) = 32
    // efectivas = 32 x 0.8 x 1 (semana en curso: nunca aplica factor estacional) = 25.6
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_ACTUAL,
      ausencia: { horasAusencia: 9, horasExtra: 5 },
      horasExcepcion: 9,
      parametros: parametros({ eficienciaBase: 0.8 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 1,
    });
    expect(r.horasNetas).toBe(32);
    expect(r.horasEfectivas).toBeCloseTo(25.6, 9);
  });

  it('B-01b: base + eficiencia + horas extra + factor estacional (semana futura sin ausencia/feriado esa semana)', () => {
    // No se carga ausencia ni feriado en SEMANA_FUTURA (si se cargara, tieneDatosCargados
    // pasaria a true y desactivaria el factor - ver A-27): netas = 45 + 5 = 50
    // efectivas = 50 x 0.8 x 0.9 = 36
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_FUTURA,
      ausencia: { horasAusencia: 0, horasExtra: 5 },
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 0.8 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 0.9,
    });
    // OJO: pasar `ausencia` (aunque horasAusencia sea 0) ya marca tieneDatosCargados=true
    // (ver A-27). Para que el factor SI se aplique hay que dejar `ausencia: undefined`
    // cuando la unica novedad de la semana es horasExtra en cero explicito... pero aca
    // se necesitan las 5h extra, que solo se cargan a traves de `ausencia`. Este combo
    // exacto (extra + estacional) es, en la practica, irrealizable por D15: se deja
    // documentado que el resultado real NO aplica el factor (confirma el hallazgo de A-27).
    // netas = 45 + 5 = 50; efectivas = 50 x 0.8 x 1 (factor NO aplicado) = 40
    expect(r.tieneDatosCargados).toBe(true);
    expect(r.factorEstacionalAplicado).toBe(false);
    expect(r.horasEfectivas).toBe(40);

    // Para ver el factor estacional realmente aplicado, se necesita una semana futura
    // SIN ninguna fila de ausencia/excepcion (extra en 0 vía "sin dato", no vía "dato
    // en cero"): netas = 45 (sin extra) x 0.8 x 0.9 = 32.4
    const sinDatosCargados = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_FUTURA,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 0.8 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 0.9,
    });
    expect(sinDatosCargados.tieneDatosCargados).toBe(false);
    expect(sinDatosCargados.factorEstacionalAplicado).toBe(true);
    expect(sinDatosCargados.horasEfectivas).toBeCloseTo(32.4, 9);
  });

  it('B-02: el orden de aplicacion NO es (base x eficiencia) - ausencia, sino (base-ausencia-feriado+extra) x eficiencia', () => {
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_ACTUAL,
      ausencia: { horasAusencia: 9, horasExtra: 0 },
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 0.5 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 1,
    });
    const ordenCorrecto = (45 - 9) * 0.5; // 18
    const ordenIncorrecto = 45 * 0.5 - 9; // 13.5 - si se aplicara eficiencia antes
    expect(r.horasEfectivas).toBeCloseTo(ordenCorrecto, 9);
    expect(r.horasEfectivas).not.toBeCloseTo(ordenIncorrecto, 9);
  });

  it('B-03: eficiencia baja amplifica el efecto de una carga grande de horas extra', () => {
    // netas = 45 + 54 = 99; efectivas = 99 x 0.2 = 19.8
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_ACTUAL,
      ausencia: { horasAusencia: 0, horasExtra: 54 },
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 0.2 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 1,
    });
    expect(r.horasNetas).toBe(99);
    expect(r.horasEfectivas).toBeCloseTo(19.8, 9);
  });

  it('B-04: ausencia parcial x factor estacional < 1 (semana futura, sin otro dato cargado esa semana)', () => {
    // netas (sin ausencia esa semana futura) = 45; efectivas = 45 x 1 x 0.7 = 31.5
    // (la ausencia real que respalda el 0.7 historico vive en el PASADO, no en esta
    // semana futura - cargarla aca anularia el factor, ver B-01b)
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_FUTURA,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 1 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 0.7,
    });
    expect(r.horasEfectivas).toBeCloseTo(31.5, 9);
  });

  it('B-05: el resultado interno nunca redondea (fracciones largas se preservan)', () => {
    // eficiencia 1/7 sobre 45h -> 6.428571428571428..., un valor que ningun
    // toFixed/round interno dejaria intacto
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: SEMANA_ACTUAL,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros({ eficienciaBase: 1 / 7 }),
      semanaActual: SEMANA_ACTUAL,
      factorEstacional: 1,
    });
    expect(r.horasEfectivas).toBe(45 * (1 / 7)); // exactamente el resultado crudo de JS (netas x eficiencia), sin redondear
    expect(Number.isInteger(r.horasEfectivas * 1e6)).toBe(false); // sigue teniendo ruido decimal
  });
});
