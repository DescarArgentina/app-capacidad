import { describe, expect, it } from 'vitest';

import {
  calcularCapacidadSemanal,
  claveAusencia,
  diasActivosEnSemana,
  fraccionActivaEnSemana,
  horasBaseSemana,
  horasFeriadoSemana,
  horasNetasSemana,
  indexarAusencias,
  indexarExcepciones,
} from './capacidad';
import { PARAMETROS_INICIALES, type Colaborador, type Parametros } from './tipos';

const SEMANA = '2026-09-07'; // lunes
const SEMANA_ACTUAL = '2026-09-07';

const parametros: Parametros = { ...PARAMETROS_INICIALES, eficienciaBase: 1 };

function colaborador(over: Partial<Colaborador> = {}): Colaborador {
  return {
    id: 'c1',
    nombre: 'Juan',
    area: 'Simulacion',
    subarea: null,
    horasPorSemana: 45, // jornada habitual: lunes a viernes, 9 h por dia (D6)
    fechaAlta: '2020-01-01',
    fechaBaja: null,
    ...over,
  };
}

function capacidad(args: {
  colaborador?: Colaborador;
  semana?: string;
  horasAusencia?: number;
  horasExtra?: number;
  horasExcepcion?: number;
  parametros?: Parametros;
  semanaActual?: string;
  factorEstacional?: number;
  sinRegistroDeAusencia?: boolean;
}) {
  const tieneRegistro =
    !args.sinRegistroDeAusencia &&
    (args.horasAusencia !== undefined || args.horasExtra !== undefined);
  return calcularCapacidadSemanal({
    colaborador: args.colaborador ?? colaborador(),
    semana: args.semana ?? SEMANA,
    ausencia: tieneRegistro
      ? { horasAusencia: args.horasAusencia ?? 0, horasExtra: args.horasExtra ?? 0 }
      : undefined,
    horasExcepcion: args.horasExcepcion ?? 0,
    parametros: args.parametros ?? parametros,
    semanaActual: args.semanaActual ?? SEMANA_ACTUAL,
    factorEstacional: args.factorEstacional ?? 1,
  });
}

describe('indices de ausencias y excepciones', () => {
  it('suma todos los tipos de ausencia, sea cual sea la cantidad de columnas', () => {
    const indice = indexarAusencias([
      {
        colaboradorId: 'c1',
        semana: '2026-09-10', // jueves: se ancla al lunes de su semana
        horasPorTipo: { vacaciones: 9, enfermedad: 4.5, estudio: 0, otros: 2 },
        horasExtra: 0,
      },
    ]);
    expect(indice.get(claveAusencia('c1', SEMANA))).toEqual({
      horasAusencia: 15.5,
      horasExtra: 0,
    });
  });

  it('acumula varias filas de la misma persona y semana en lugar de pisarlas', () => {
    const indice = indexarAusencias([
      { colaboradorId: 'c1', semana: SEMANA, horasPorTipo: { vacaciones: 9 }, horasExtra: 0 },
      { colaboradorId: 'c1', semana: SEMANA, horasPorTipo: { enfermedad: 9 }, horasExtra: 4 },
    ]);
    expect(indice.get(claveAusencia('c1', SEMANA))).toEqual({
      horasAusencia: 18,
      horasExtra: 4,
    });
  });

  it('suma las excepciones que caen en la misma semana', () => {
    const indice = indexarExcepciones([
      { semana: SEMANA, motivo: 'Feriado nacional', horasADescontar: 9 },
      { semana: '2026-09-09', motivo: 'Corte de luz', horasADescontar: 4 },
    ]);
    expect(indice.get(SEMANA)).toBe(13);
  });
});

describe('vigencia del colaborador (alta y baja logica)', () => {
  it('prorratea la semana de ingreso por dias habiles', () => {
    const c = colaborador({ fechaAlta: '2026-09-09' }); // miercoles
    expect(diasActivosEnSemana(c, SEMANA)).toEqual(['2026-09-09', '2026-09-10', '2026-09-11']);
    expect(fraccionActivaEnSemana(c, SEMANA)).toBeCloseTo(0.6, 10);
    expect(horasBaseSemana(c, SEMANA)).toBeCloseTo(27, 10); // 45 x 0.6
  });

  it('prorratea la semana de egreso por dias habiles', () => {
    const c = colaborador({ fechaBaja: '2026-09-08' }); // martes
    expect(fraccionActivaEnSemana(c, SEMANA)).toBeCloseTo(0.4, 10);
    expect(horasBaseSemana(c, SEMANA)).toBeCloseTo(18, 10);
  });

  it('da capacidad cero fuera del rango de vigencia, sin numeros negativos', () => {
    const c = colaborador({ fechaAlta: '2026-10-01' });
    expect(horasBaseSemana(c, SEMANA)).toBe(0);
    expect(capacidad({ colaborador: c }).horasEfectivas).toBe(0);
  });
});

describe('horas de feriado escaladas por jornada (D14)', () => {
  it('a jornada estandar descuenta las horas tal cual', () => {
    const c = colaborador({ horasPorSemana: 45 });
    expect(horasFeriadoSemana(c, SEMANA, 9, parametros)).toBeCloseTo(9, 10);
  });

  it('un part-time de 20 h/semana pierde 4 h por un feriado de 9 h, no 9 h', () => {
    const c = colaborador({ horasPorSemana: 20 });
    expect(horasFeriadoSemana(c, SEMANA, 9, parametros)).toBeCloseTo(4, 10);
  });

  it('escala tambien por la fraccion de vigencia en la semana', () => {
    const c = colaborador({ horasPorSemana: 45, fechaAlta: '2026-09-09' }); // 3/5 de la semana
    expect(horasFeriadoSemana(c, SEMANA, 9, parametros)).toBeCloseTo(5.4, 10);
  });

  it('sin feriado cargado no descuenta nada', () => {
    expect(horasFeriadoSemana(colaborador(), SEMANA, 0, parametros)).toBe(0);
  });
});

describe('formula de capacidad efectiva (D7)', () => {
  it('sin descuentos devuelve la jornada completa', () => {
    expect(capacidad({}).horasEfectivas).toBeCloseTo(45, 10);
  });

  it('resta las ausencias en horas', () => {
    const d = capacidad({ horasAusencia: 18 });
    expect(d.horasNetas).toBeCloseTo(27, 10);
    expect(d.horasEfectivas).toBeCloseTo(27, 10);
  });

  it('suma las horas extra: un sabado trabajado agrega capacidad a esa semana (D6)', () => {
    const d = capacidad({ horasExtra: 9 });
    expect(d.horasNetas).toBeCloseTo(54, 10);
  });

  it('aplica los descuentos en el orden acordado: (base - aus - feriado + extra) x eficiencia', () => {
    const d = capacidad({
      horasAusencia: 9,
      horasExtra: 4,
      horasExcepcion: 9,
      parametros: { ...parametros, eficienciaBase: 0.9 },
    });
    // (45 - 9 - 9 + 4) = 31 netas; 31 x 0.9 = 27.9
    expect(d.horasNetas).toBeCloseTo(31, 10);
    expect(d.horasEfectivas).toBeCloseTo(27.9, 10);
  });

  it('nunca devuelve capacidad negativa aunque los descuentos excedan la base', () => {
    const d = capacidad({ horasAusencia: 100 });
    expect(d.horasNetas).toBe(0);
    expect(d.horasEfectivas).toBe(0);
  });

  it('los descuentos van sobre horas, no sobre porcentajes: la eficiencia no altera la ausencia', () => {
    const conEficiencia = capacidad({
      horasAusencia: 9,
      parametros: { ...parametros, eficienciaBase: 0.5 },
    });
    expect(conEficiencia.horasNetas).toBeCloseTo(36, 10); // la ausencia se resta a valor pleno
    expect(conEficiencia.horasEfectivas).toBeCloseTo(18, 10);
  });
});

describe('factor estacional: cuando se aplica y cuando no (D15, seccion 9)', () => {
  const futura = '2026-11-02'; // lunes posterior a la semana en curso

  it('no se aplica a semanas transcurridas: usan sus datos reales', () => {
    const d = capacidad({ semana: '2026-08-31', factorEstacional: 0.8, sinRegistroDeAusencia: true });
    expect(d.esFutura).toBe(false);
    expect(d.factorEstacionalAplicado).toBe(false);
    expect(d.horasEfectivas).toBeCloseTo(45, 10);
  });

  it('no se aplica a la semana en curso', () => {
    const d = capacidad({ semana: SEMANA_ACTUAL, factorEstacional: 0.8, sinRegistroDeAusencia: true });
    expect(d.esFutura).toBe(false);
    expect(d.factorEstacionalAplicado).toBe(false);
  });

  it('se aplica a una semana futura sin datos cargados', () => {
    const d = capacidad({ semana: futura, factorEstacional: 0.8, sinRegistroDeAusencia: true });
    expect(d.esFutura).toBe(true);
    expect(d.factorEstacionalAplicado).toBe(true);
    expect(d.horasEfectivas).toBeCloseTo(36, 10); // 45 x 0.8
  });

  it('NO se aplica a una semana futura que ya tiene ausencias cargadas: no descuenta dos veces', () => {
    const d = capacidad({ semana: futura, horasAusencia: 18, factorEstacional: 0.8 });
    expect(d.tieneDatosCargados).toBe(true);
    expect(d.factorEstacionalAplicado).toBe(false);
    expect(d.horasEfectivas).toBeCloseTo(27, 10); // el dato concreto le gana a la estimacion
  });

  it('SI se aplica a una semana futura con feriado cargado pero sin ausencia (D15 revisado)', () => {
    // Un feriado es un dato fijo y conocido de antemano, distinto de una ausencia real: no
    // alcanza para suprimir el factor estacional, que sigue proyectando si ademas hay una
    // licencia esa semana. Calculo esperado: (45 - 9) x 1 (eficiencia) x 0.8 (factor) = 28.8.
    const d = capacidad({
      semana: futura,
      horasExcepcion: 9,
      factorEstacional: 0.8,
      sinRegistroDeAusencia: true,
    });
    expect(d.tieneDatosCargados).toBe(false);
    expect(d.factorEstacionalAplicado).toBe(true);
    expect(d.horasEfectivas).toBeCloseTo(28.8, 10); // (45 - 9) x 0.8
  });

  it('NO se aplica a una semana futura con ausencia real cargada, feriado o no', () => {
    // Calculo esperado: (45 - 9 feriado - 5 ausencia) x 1 (eficiencia) x 1 (factor NO se
    // aplica, hay ausencia real) = 31.
    const d = capacidad({ semana: futura, horasExcepcion: 9, horasAusencia: 5, factorEstacional: 0.8 });
    expect(d.tieneDatosCargados).toBe(true);
    expect(d.factorEstacionalAplicado).toBe(false);
    expect(d.horasEfectivas).toBeCloseTo(31, 10); // 45 - 9 - 5, sin factor encima
  });
});

describe('trazabilidad del detalle', () => {
  it('expone cada termino de la formula para poder auditar el numero', () => {
    const d = capacidad({
      colaborador: colaborador({ horasPorSemana: 20 }),
      horasAusencia: 4,
      horasExtra: 2,
      horasExcepcion: 9,
      parametros: { ...parametros, eficienciaBase: 0.9 },
    });
    expect(d).toMatchObject({
      colaboradorId: 'c1',
      semana: SEMANA,
      horasNominales: 20,
      fraccionActiva: 1,
      horasBase: 20,
      horasAusencia: 4,
      horasExtra: 2,
      eficienciaBase: 0.9,
    });
    expect(d.horasFeriado).toBeCloseTo(4, 10); // 9 x 20/45
    expect(d.horasNetas).toBeCloseTo(14, 10); // 20 - 4 - 4 + 2
    expect(d.horasEfectivas).toBeCloseTo(12.6, 10);
    expect(d.diasActivos).toHaveLength(5);
  });
});

describe('equivalencia horas <-> porcentaje segun capacidad real (seccion 6)', () => {
  it('el mismo 50 % vale distinta cantidad de horas en semanas distintas', () => {
    const semanaPlena = capacidad({ horasAusencia: 5 }); // 40 h
    const semanaConVacaciones = capacidad({ horasAusencia: 15 }); // 30 h
    expect(semanaPlena.horasNetas * 0.5).toBeCloseTo(20, 10);
    expect(semanaConVacaciones.horasNetas * 0.5).toBeCloseTo(15, 10);
  });

  it('no existe una equivalencia fija tipo "50 % = 80 h" para cualquier semana', () => {
    const a = capacidad({ horasAusencia: 0 }).horasEfectivas;
    const b = capacidad({ horasAusencia: 9 }).horasEfectivas;
    expect(a).not.toBeCloseTo(b, 5);
  });
});

describe('determinismo (seccion 4: funcion pura)', () => {
  it('los mismos datos de entrada dan siempre el mismo resultado', () => {
    const args = { horasAusencia: 7, horasExtra: 3, horasExcepcion: 9 };
    expect(capacidad(args)).toEqual(capacidad(args));
  });
});
