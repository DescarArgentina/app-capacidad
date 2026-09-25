/**
 * Plan de pruebas (docs/test-plan.md) - Categoria A: factores individuales.
 *
 * Cada factor se prueba aislado (el resto en su valor neutro) contra la formula D7
 * de capacidad.ts:
 *
 *   horas_base    = horasPorSemana x fraccionActivaEnSemana
 *   horas_feriado = horasExcepcion x (horasPorSemana / jornadaEstandar) x fraccionActiva
 *   horas_netas   = max(0, horas_base - horas_ausencia - horas_feriado + horas_extra)
 *   horas_efectivas = horas_netas x eficienciaBase x factorEstacional*
 *   (* solo si esFutura && !tieneDatosCargados, D15)
 *
 * Los valores esperados de este archivo se calculan a mano en cada comentario, nunca
 * copiando lo que devuelve `calcularCapacidadSemanal`.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias } from './calendario';
import {
  calcularCapacidadSemanal,
  claveAusencia,
  horasFeriadoSemana,
  indexarAusencias,
  indexarExcepciones,
  type ArgsCapacidadSemanal,
} from './capacidad';
import {
  calcularFactoresEstacionales,
  factorEstacionalAplicable,
  FACTOR_NEUTRO,
} from './estacional';
import { calcularModoReal } from './motor';
import { asignacion, ausencia, colaborador, datos, excepcion, parametros, proyecto } from './testUtils';
import type { Ausencia, ExcepcionSemanal } from './tipos';

const SEMANA = '2026-09-07'; // lunes, sin cruzar trimestre ni fin de ano

/** Atajo: capacidad de un colaborador de referencia (45 h/semana) en `SEMANA`. */
function capacidadDeReferencia(over: Partial<ArgsCapacidadSemanal> = {}) {
  return calcularCapacidadSemanal({
    colaborador: colaborador('c1'),
    semana: SEMANA,
    ausencia: undefined,
    horasExcepcion: 0,
    parametros: parametros(),
    semanaActual: SEMANA, // semana en curso: nunca aplica factor estacional
    factorEstacional: 1,
    ...over,
  });
}

describe('A - capacidad base (jornada)', () => {
  it('A-01: jornada completa (45 h), sin descuentos', () => {
    // horasNetas = 45; horasEfectivas = 45 x 1 x 1 = 45
    const r = capacidadDeReferencia({});
    expect(r.horasBase).toBe(45);
    expect(r.horasEfectivas).toBe(45);
  });

  it('A-02: jornada parcial (20 h)', () => {
    // horasEfectivas = 20
    const r = capacidadDeReferencia({ colaborador: colaborador('c1', { horasPorSemana: 20 }) });
    expect(r.horasBase).toBe(20);
    expect(r.horasEfectivas).toBe(20);
  });

  it('A-03: horasPorSemana = 0 (colaborador sin jornada cargada)', () => {
    // horasEfectivas = 0, sin division por cero ni error
    const r = capacidadDeReferencia({ colaborador: colaborador('c1', { horasPorSemana: 0 }) });
    expect(r.horasEfectivas).toBe(0);
  });
});

describe('A - eficiencia', () => {
  it('A-04: eficiencia 100%', () => {
    const r = capacidadDeReferencia({ parametros: parametros({ eficienciaBase: 1 }) });
    expect(r.horasEfectivas).toBe(45);
  });

  it('A-05: eficiencia 50%', () => {
    // 45 x 0.5 = 22.5
    const r = capacidadDeReferencia({ parametros: parametros({ eficienciaBase: 0.5 }) });
    expect(r.horasEfectivas).toBeCloseTo(22.5, 9);
  });

  it('A-06: eficiencia 0%', () => {
    const r = capacidadDeReferencia({ parametros: parametros({ eficienciaBase: 0 }) });
    expect(r.horasEfectivas).toBe(0);
  });

  it('A-07: eficiencia > 100% (150%) no se limita a 1 en el motor', () => {
    // 45 x 1.5 = 67.5 - el motor no clampea; la validacion de este rango (si debiera
    // existir) es responsabilidad de la capa de guardado, no de este calculo puro.
    const r = capacidadDeReferencia({ parametros: parametros({ eficienciaBase: 1.5 }) });
    expect(r.horasEfectivas).toBeCloseTo(67.5, 9);
  });

  it('A-08: eficiencia negativa produce horasEfectivas negativas (sin clamp final)', () => {
    // horasNetas se clampea a >=0 (45), pero horasEfectivas = 45 x (-0.5) = -22.5:
    // el clamp de horasNetasSemana no protege el resultado final contra una
    // eficiencia negativa. Se deja documentado el comportamiento actual, sin
    // clasificarlo como bug (la validacion de rango de este parametro es un tema de
    // Categoria E, pendiente de revisar en crud.ts).
    const r = capacidadDeReferencia({ parametros: parametros({ eficienciaBase: -0.5 }) });
    expect(r.horasNetas).toBe(45);
    expect(r.horasEfectivas).toBeCloseTo(-22.5, 9);
  });
});

describe('A - factor estacional', () => {
  // Colaborador dado de alta exactamente la semana de la historia (H) y "hoy" una
  // semana despues: asi `inicioHistoria` = H y hay EXACTAMENTE una semana de
  // historial en toda la tabla, sin importar cuantos anios lleve activo en otros
  // escenarios - evita que semanas sin ausencia de otros anios diluyan el cociente.
  function tablaConUnaSemanaDeHistoria(args: {
    semanaHistorica: string;
    horasAusencia?: number;
    horasExtra?: number;
  }) {
    const hoy = sumarDias(args.semanaHistorica, 7);
    const c = colaborador('c1', { fechaAlta: args.semanaHistorica });
    const ausencias: Ausencia[] =
      args.horasAusencia !== undefined || args.horasExtra !== undefined
        ? [
            {
              colaboradorId: 'c1',
              semana: args.semanaHistorica,
              horasPorTipo: { vacaciones: args.horasAusencia ?? 0 },
              horasExtra: args.horasExtra ?? 0,
            },
          ]
        : [];
    const d = datos({ colaboradores: [c], ausencias });
    const indices = { ausencias: indexarAusencias(d.ausencias) };
    return { tabla: calcularFactoresEstacionales(d, hoy, indices), colaborador: c, hoy };
  }

  it('A-09..A-12: cada trimestre fiscal guarda su propio factor, sin mezclarse entre si', () => {
    // Q1 (set-oct-nov): 1 dia de ausencia -> 36/45 = 0.80
    // Q2 (dic-ene-feb): sin ausencia -> 45/45 = 1.00
    // Q3 (mar-abr-may): 2 dias de ausencia -> 27/45 = 0.60
    // Q4 (jun-jul-ago): jornada completa + 9h extra -> 54/45 = 1.20
    const semanas = {
      q1: '2025-09-15',
      q2: '2025-12-15',
      q3: '2026-03-16',
      q4: '2026-06-15',
    };
    const hoy = '2026-09-07'; // posterior a las 4 semanas de historia

    const c = colaborador('c1', { fechaAlta: '2025-01-01' });
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: semanas.q1, horasPorTipo: { vacaciones: 9 }, horasExtra: 0 },
      { colaboradorId: 'c1', semana: semanas.q3, horasPorTipo: { vacaciones: 18 }, horasExtra: 0 },
      { colaboradorId: 'c1', semana: semanas.q4, horasPorTipo: {}, horasExtra: 9 },
    ];
    // fechaAlta 2025-01-01 aporta muchas semanas sin ausencia de "relleno" en cada
    // trimestre; para que el cociente de cada trimestre de arriba (Q1=0.80, Q3=0.60,
    // Q4=1.20) no se diluya, se usa una fechaAlta pegada a la semana de cada prueba
    // en su lugar (ver siguiente sub-test). Este test solo confirma que las 4 claves
    // quedan separadas (una por trimestre) y no comparten acumulador.
    const d = datos({ colaboradores: [c], ausencias });
    const indices = { ausencias: indexarAusencias(d.ausencias) };
    const tabla = calcularFactoresEstacionales(d, hoy, indices);

    const claves = new Set([...tabla.values()].filter((f) => !f.esTotalEmpresa).map((f) => f.numeroTrimestre));
    expect(claves).toEqual(new Set([1, 2, 3, 4]));
  });

  it('A-13: sin ningun historial, el factor es el neutro 1.00 (regla confirmada #1)', () => {
    // Sin ausencias ni excepciones cargadas y fechaAlta = hoy: no hay ninguna semana
    // de historia (inicioHistoria === hoy, filtrada por "estrictamente antes de hoy").
    const c = colaborador('c1', { fechaAlta: '2026-09-07' });
    const sinHistoria = calcularFactoresEstacionales(datos({ colaboradores: [c] }), '2026-09-07', {
      ausencias: indexarAusencias([]),
    });
    expect(factorEstacionalAplicable(sinHistoria, c, '2027-09-06')).toBe(FACTOR_NEUTRO);
  });

  it('A-14: factor estacional < 1 (ausencia parcial en la unica semana de historia)', () => {
    const semanaHistorica = '2025-09-15'; // Q1
    const semanaFutura = sumarDias(semanaHistorica, 364); // Q1, 52 semanas despues
    // horasNetas historicas = 45 - 9 = 36; factor = 36/45 = 0.80
    const { tabla, colaborador: c, hoy } = tablaConUnaSemanaDeHistoria({
      semanaHistorica,
      horasAusencia: 9,
    });
    const factor = factorEstacionalAplicable(tabla, c, semanaFutura);
    expect(factor).toBeCloseTo(0.8, 9);

    const capacidadFutura = calcularCapacidadSemanal({
      colaborador: c,
      semana: semanaFutura,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros(),
      semanaActual: hoy,
      factorEstacional: factor,
    });
    // horasEfectivas = 45 x 1 x 0.80 = 36
    expect(capacidadFutura.horasEfectivas).toBeCloseTo(36, 9);
  });

  it('A-15: factor estacional > 1 (la unica semana de historia tuvo horas extra)', () => {
    const semanaHistorica = '2026-06-15'; // Q4
    const semanaFutura = sumarDias(semanaHistorica, 364);
    // horasNetas historicas = 45 + 9 = 54; factor = 54/45 = 1.20
    const { tabla, colaborador: c, hoy } = tablaConUnaSemanaDeHistoria({
      semanaHistorica,
      horasExtra: 9,
    });
    const factor = factorEstacionalAplicable(tabla, c, semanaFutura);
    expect(factor).toBeCloseTo(1.2, 9);

    const capacidadFutura = calcularCapacidadSemanal({
      colaborador: c,
      semana: semanaFutura,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros(),
      semanaActual: hoy,
      factorEstacional: factor,
    });
    // horasEfectivas = 45 x 1 x 1.20 = 54
    expect(capacidadFutura.horasEfectivas).toBeCloseTo(54, 9);
  });

  it('A-16: factor estacional = 0 (ausencia total en la unica semana de historia)', () => {
    const semanaHistorica = '2025-12-15'; // Q2
    const semanaFutura = sumarDias(semanaHistorica, 364);
    // horasNetas historicas = 45 - 45 = 0; factor = 0/45 = 0
    const { tabla, colaborador: c, hoy } = tablaConUnaSemanaDeHistoria({
      semanaHistorica,
      horasAusencia: 45,
    });
    const factor = factorEstacionalAplicable(tabla, c, semanaFutura);
    expect(factor).toBe(0);

    const capacidadFutura = calcularCapacidadSemanal({
      colaborador: c,
      semana: semanaFutura,
      ausencia: undefined,
      horasExcepcion: 0,
      parametros: parametros(),
      semanaActual: hoy,
      factorEstacional: factor,
    });
    expect(capacidadFutura.horasEfectivas).toBe(0);
  });
});

describe('A - ausencias', () => {
  it('A-17: ausencia de la jornada completa (45 h en una semana de 45 h)', () => {
    const r = capacidadDeReferencia({ ausencia: { horasAusencia: 45, horasExtra: 0 } });
    expect(r.horasNetas).toBe(0);
    expect(r.horasEfectivas).toBe(0);
  });

  it('A-18: ausencia parcial (9 h de 45 h)', () => {
    // 45 - 9 = 36
    const r = capacidadDeReferencia({ ausencia: { horasAusencia: 9, horasExtra: 0 } });
    expect(r.horasEfectivas).toBe(36);
  });

  it('A-20: dos filas de ausencia de la misma persona y semana se ACUMULAN, no se pisan', () => {
    // 9 (vacaciones) + 4.5 (enfermedad) = 13.5 h de ausencia acumuladas
    const indice = indexarAusencias([
      { colaboradorId: 'c1', semana: SEMANA, horasPorTipo: { vacaciones: 9 }, horasExtra: 0 },
      { colaboradorId: 'c1', semana: SEMANA, horasPorTipo: { enfermedad: 4.5 }, horasExtra: 2 },
    ]);
    expect(indice.get(claveAusencia('c1', SEMANA))).toEqual({ horasAusencia: 13.5, horasExtra: 2 });
  });

  it('A-21: ausencia + feriado dentro de lo disponible en la semana', () => {
    // netas = 45 - 18 (ausencia) - 9 (feriado, jornada completa: escala 1) = 18
    const r = capacidadDeReferencia({
      ausencia: { horasAusencia: 18, horasExtra: 0 },
      horasExcepcion: 9,
    });
    expect(r.horasNetas).toBe(18);
    expect(r.horasEfectivas).toBe(18);
  });

  it('A-22a: hoy sin aviso, ausencia + feriado que superan la base solo clampean a 0 (pin del comportamiento actual)', () => {
    // 40 (ausencia) + 9 (feriado) = 49 > 45 (base): netas = max(0, 45-40-9) = 0, sin
    // ningun aviso (DetalleCapacidadSemanal no tiene ningun campo de aviso).
    const r = capacidadDeReferencia({
      ausencia: { horasAusencia: 40, horasExtra: 0 },
      horasExcepcion: 9,
    });
    expect(r.horasNetas).toBe(0);
  });

  it('A-22b (BUG-003, corregido): el motor avisa cuando ausencia + feriado superan la base semanal', () => {
    // Regla confirmada #5 del usuario: "no deberia poder restarse mas de 45hs que son
    // las normales... deberia avisar que estas restando en esa semana mas hs de las
    // que podes". Escenario: 40 h de ausencia + 9 h de feriado = 49 h > 45 h base.
    // Fix aplicado en motor.ts (calcular()): se agrega un aviso cuando
    // horasAusencia + horasFeriado > horasBase para un colaborador en una semana.
    const semanaISO = '2026-01-05';
    const d = datos({
      colaboradores: [colaborador('c1')],
      ausencias: [ausencia('c1', semanaISO, { vacaciones: 40 })],
      excepciones: [excepcion(semanaISO, 9)],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, { hoy: semanaISO, horizonteSemanas: 2 });
    expect(r.avisos.some((a) => /mas de las|más de las/i.test(a))).toBe(true);
  });

  it('A-19: ausencia que cubre exactamente toda la jornada, semana tras semana, nunca deja capacidad', () => {
    const semanas = ['2026-09-07', '2026-09-14', '2026-09-21'];
    for (const semana of semanas) {
      const r = calcularCapacidadSemanal({
        colaborador: colaborador('c1'),
        semana,
        ausencia: { horasAusencia: 45, horasExtra: 0 },
        horasExcepcion: 0,
        parametros: parametros(),
        semanaActual: semana,
        factorEstacional: 1,
      });
      expect(r.horasEfectivas).toBe(0);
    }
  });
});

describe('A - feriados', () => {
  it('A-23: el feriado se escala por jornada (D14): part-time de 20 h con jornada estandar de 45 h', () => {
    // horas_feriado = 9 x (20/45) = 4.0
    const h = horasFeriadoSemana(colaborador('c1', { horasPorSemana: 20 }), SEMANA, 9, parametros());
    expect(h).toBeCloseTo(4, 9);
  });

  it('A-24: jornada estandar en 0 no divide por cero (escala cae a 1)', () => {
    const h = horasFeriadoSemana(
      colaborador('c1', { horasPorSemana: 20 }),
      SEMANA,
      9,
      parametros({ jornadaEstandarSemanal: 0 }),
    );
    // escala = jornadaEstandar > 0 ? ... : 1 -> horas_feriado = 9 x 1 = 9
    expect(h).toBe(9);
  });
});

describe('A - horas extra', () => {
  it('A-26: las horas extra se suman a netas ANTES de aplicar eficiencia (no despues)', () => {
    // netas = 45 + 9 = 54; efectivas = 54 x 0.5 = 27 (NO 45x0.5+9 = 31.5)
    const r = capacidadDeReferencia({
      ausencia: { horasAusencia: 0, horasExtra: 9 },
      parametros: parametros({ eficienciaBase: 0.5 }),
    });
    expect(r.horasNetas).toBe(54);
    expect(r.horasEfectivas).toBe(27);
  });

  it('A-27: horas extra cargadas en una semana FUTURA desactivan el factor estacional de esa semana (D15)', () => {
    // Cargar una fila de ausencia (aunque sea solo con horasExtra) para una semana
    // futura marca esa semana como "con datos cargados": tieneDatosCargados=true =>
    // factorEstacionalAplicado=false, sin importar que haya factor historico (0.8)
    // disponible para ese trimestre. horasEfectivas = (45+9) x 1 x 1 = 54, NO x0.8.
    const semanaActual = '2026-01-05';
    const semanaFutura = '2026-01-12'; // futura respecto de semanaActual
    const r = calcularCapacidadSemanal({
      colaborador: colaborador('c1'),
      semana: semanaFutura,
      ausencia: { horasAusencia: 0, horasExtra: 9 },
      horasExcepcion: 0,
      parametros: parametros(),
      semanaActual,
      factorEstacional: 0.8, // historico disponible, pero no deberia aplicarse
    });
    expect(r.esFutura).toBe(true);
    expect(r.tieneDatosCargados).toBe(true);
    expect(r.factorEstacionalAplicado).toBe(false);
    expect(r.horasEfectivas).toBe(54);
  });

  it('A-28: las horas extra no tienen tope superior', () => {
    // netas = 45 + 100 = 145, sin ningun clamp maximo
    const r = capacidadDeReferencia({ ausencia: { horasAusencia: 0, horasExtra: 100 } });
    expect(r.horasNetas).toBe(145);
    expect(r.horasEfectivas).toBe(145);
  });
});

// Confirma que las excepciones (feriados) tambien se acumulan si dos filas caen en
// la misma semana (mismo criterio de acumulacion que las ausencias, A-20).
describe('A - acumulacion de excepciones en la misma semana', () => {
  it('suma las excepciones que caen en la misma semana en lugar de pisarlas', () => {
    const excepciones: ExcepcionSemanal[] = [
      { semana: SEMANA, motivo: 'Feriado nacional', horasADescontar: 9 },
      { semana: SEMANA, motivo: 'Feriado provincial', horasADescontar: 4.5 },
    ];
    const indice = indexarExcepciones(excepciones);
    expect(indice.get(SEMANA)).toBe(13.5);
  });
});
