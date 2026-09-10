import { describe, expect, it } from 'vitest';

import { indexarAusencias, indexarExcepciones } from './capacidad';
import {
  buscarFactorEstacional,
  calcularFactoresEstacionales,
  claveFactor,
  factorEstacionalAplicable,
} from './estacional';
import { PARAMETROS_INICIALES, type Ausencia, type Colaborador, type DatosModelo } from './tipos';

/** Lunes del primer trimestre de 2025, todos con historia disponible. */
const SEMANAS_T1 = ['2025-01-06', '2025-01-13', '2025-01-20', '2025-01-27'];
const SEMANA_ACTUAL = '2025-02-03';

function datos(over: Partial<DatosModelo> = {}): DatosModelo {
  const juan: Colaborador = {
    id: 'c1',
    nombre: 'Juan',
    area: 'Simulacion',
    subarea: null,
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
  };
  return {
    colaboradores: [juan],
    ausencias: [],
    excepciones: [],
    proyectos: [],
    asignaciones: [],
    cotizaciones: [],
    asignacionesCotizacion: [],
    parametros: { ...PARAMETROS_INICIALES, kEstacional: 8 },
    ...over,
  };
}

function factores(d: DatosModelo, semanaActual = SEMANA_ACTUAL) {
  return calcularFactoresEstacionales(d, semanaActual, {
    ausencias: indexarAusencias(d.ausencias),
    excepciones: indexarExcepciones(d.excepciones),
  });
}

describe('formula de ponderacion (D8)', () => {
  it('sin ninguna ausencia el patron historico es 1.00 y el factor tambien', () => {
    const tabla = factores(datos());
    const f = tabla.get(claveFactor('Simulacion', null, 1));
    expect(f).toBeDefined();
    expect(f!.n).toBe(4);
    expect(f!.factorHistorico).toBeCloseTo(1, 10);
    expect(f!.factor).toBeCloseTo(1, 10);
  });

  it('mezcla el patron historico con el neutro segun (n x hist + k x 1) / (n + k)', () => {
    // Una semana entera de vacaciones sobre 4 semanas de historia:
    // base = 4 x 45 = 180; netas = 135 -> historico = 0,75; n = 4; k = 8
    // factor = (4 x 0,75 + 8 x 1) / 12 = 11 / 12 = 0,916666...
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-01-20', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;

    expect(f.horasBaseHistoricas).toBeCloseTo(180, 10);
    expect(f.horasNetasHistoricas).toBeCloseTo(135, 10);
    expect(f.factorHistorico).toBeCloseTo(0.75, 10);
    expect(f.n).toBe(4);
    expect(f.k).toBe(8);
    expect(f.factor).toBeCloseTo(11 / 12, 10);
  });

  it('con poca historia el factor queda pegado al neutro; con mucha, al patron real', () => {
    const semanaMala = (semana: string): Ausencia => ({
      colaboradorId: 'c1',
      semana,
      horasPorTipo: { vacaciones: 22.5 }, // media semana
      horasExtra: 0,
    });

    const pocaHistoria = factores(
      datos({ ausencias: [semanaMala('2025-01-06')] }),
      '2025-01-13',
    ).get(claveFactor('Simulacion', null, 1))!;
    // n = 1, historico = 0,5 -> factor = (1 x 0,5 + 8) / 9 = 0,9444...
    expect(pocaHistoria.n).toBe(1);
    expect(pocaHistoria.factor).toBeCloseTo(8.5 / 9, 10);

    const muchaHistoria = factores(
      datos({ ausencias: SEMANAS_T1.map(semanaMala) }),
      SEMANA_ACTUAL,
    ).get(claveFactor('Simulacion', null, 1))!;
    // n = 4, historico = 0,5 -> factor = (4 x 0,5 + 8) / 12 = 0,8333...
    expect(muchaHistoria.factor).toBeCloseTo(10 / 12, 10);
    expect(muchaHistoria.factor).toBeLessThan(pocaHistoria.factor);
  });

  it('k configurable: k = 0 usa el patron historico crudo', () => {
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-01-20', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ];
    const d = datos({ ausencias });
    const f = factores({ ...d, parametros: { ...d.parametros, kEstacional: 0 } }).get(
      claveFactor('Simulacion', null, 1),
    )!;
    expect(f.factor).toBeCloseTo(0.75, 10);
  });

  it('las horas extra pueden llevar el patron por encima de 1.00', () => {
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-01-20', horasPorTipo: {}, horasExtra: 9 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;
    expect(f.factorHistorico).toBeGreaterThan(1);
    expect(f.factor).toBeGreaterThan(1);
  });
});

describe('agregacion y alcance', () => {
  it('solo mira semanas transcurridas: la semana en curso y las futuras no son historia', () => {
    const ausencias: Ausencia[] = [
      // Esta ausencia cae en la semana en curso: no debe entrar al historial.
      { colaboradorId: 'c1', semana: SEMANA_ACTUAL, horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;
    expect(f.n).toBe(4);
    expect(f.factorHistorico).toBeCloseTo(1, 10);
  });

  it('separa por numero de trimestre, no mezcla T1 con T4', () => {
    const d = datos({
      colaboradores: [
        {
          id: 'c1',
          nombre: 'Juan',
          area: 'Simulacion',
          subarea: null,
          horasPorSemana: 45,
          fechaAlta: '2024-12-02',
          fechaBaja: null,
        },
      ],
      ausencias: [
        { colaboradorId: 'c1', semana: '2024-12-09', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
      ],
    });
    const tabla = factores(d);
    const t4 = tabla.get(claveFactor('Simulacion', null, 4))!;
    const t1 = tabla.get(claveFactor('Simulacion', null, 1))!;
    expect(t4.factorHistorico).toBeLessThan(1);
    expect(t1.factorHistorico).toBeCloseTo(1, 10);
  });

  it('mantiene el factor por subarea y ademas el agregado del area', () => {
    const d = datos({
      colaboradores: [
        {
          id: 'c1',
          nombre: 'Juan',
          area: 'Simulacion',
          subarea: 'Procesos',
          horasPorSemana: 45,
          fechaAlta: '2025-01-06',
          fechaBaja: null,
        },
        {
          id: 'c2',
          nombre: 'Pedro',
          area: 'Simulacion',
          subarea: 'Estructuras',
          horasPorSemana: 45,
          fechaAlta: '2025-01-06',
          fechaBaja: null,
        },
      ],
      ausencias: SEMANAS_T1.map((semana) => ({
        colaboradorId: 'c1',
        semana,
        horasPorTipo: { vacaciones: 45 },
        horasExtra: 0,
      })),
    });
    const tabla = factores(d);

    expect(tabla.get(claveFactor('Simulacion', 'Procesos', 1))!.factorHistorico).toBeCloseTo(0, 10);
    expect(tabla.get(claveFactor('Simulacion', 'Estructuras', 1))!.factorHistorico).toBeCloseTo(1, 10);
    // El agregado del area suma horas de ambas subareas (seccion 5: siempre sumando horas).
    expect(tabla.get(claveFactor('Simulacion', null, 1))!.factorHistorico).toBeCloseTo(0.5, 10);
  });

  it('ignora colaboradores no vigentes en la semana', () => {
    const d = datos({
      colaboradores: [
        {
          id: 'c1',
          nombre: 'Juan',
          area: 'Simulacion',
          subarea: null,
          horasPorSemana: 45,
          fechaAlta: '2025-01-06',
          fechaBaja: '2025-01-16', // se va a mitad del T1
        },
      ],
    });
    const f = factores(d).get(claveFactor('Simulacion', null, 1))!;
    expect(f.n).toBe(2); // solo las dos semanas en las que estuvo vigente
  });

  it('devuelve una tabla vacia cuando no hay ningun dato', () => {
    expect(factores(datos({ colaboradores: [] })).size).toBe(0);
  });
});

describe('busqueda con cadena de respaldo', () => {
  const d = datos({
    colaboradores: [
      {
        id: 'c1',
        nombre: 'Juan',
        area: 'Simulacion',
        subarea: 'Procesos',
        horasPorSemana: 45,
        fechaAlta: '2025-01-06',
        fechaBaja: null,
      },
    ],
    ausencias: [
      { colaboradorId: 'c1', semana: '2025-01-20', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ],
  });

  it('usa el factor de la subarea cuando tiene historia propia', () => {
    const tabla = factores(d);
    const f = buscarFactorEstacional(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-02-02');
    expect(f!.subarea).toBe('Procesos');
    expect(f!.factorHistorico).toBeCloseTo(0.75, 10);
  });

  it('cae al factor del area cuando la subarea no tiene historia', () => {
    const tabla = factores(d);
    const f = buscarFactorEstacional(tabla, { area: 'Simulacion', subarea: 'Nueva' }, '2026-02-02');
    expect(f!.subarea).toBeNull();
  });

  it('cae al neutro 1.00 cuando el area no tiene historia', () => {
    const tabla = factores(d);
    expect(buscarFactorEstacional(tabla, { area: 'Ensayos', subarea: null }, '2026-02-02')).toBeNull();
    expect(factorEstacionalAplicable(tabla, { area: 'Ensayos', subarea: null }, '2026-02-02')).toBe(1);
  });

  it('elige el trimestre segun la semana consultada', () => {
    const tabla = factores(d);
    // T1 tiene historia; T3 no.
    expect(
      factorEstacionalAplicable(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-02-02'),
    ).toBeCloseTo(11 / 12, 10);
    expect(
      factorEstacionalAplicable(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-08-03'),
    ).toBe(1);
  });
});

describe('auditabilidad (seccion 9, ultimo punto)', () => {
  it('expone el factor crudo, el n, el k y las semanas usadas', () => {
    const f = factores(datos()).get(claveFactor('Simulacion', null, 1))!;
    expect(f.semanasUsadas).toEqual(SEMANAS_T1);
    expect(f).toMatchObject({ area: 'Simulacion', subarea: null, numeroTrimestre: 1, n: 4, k: 8 });
    expect(f.horasBaseHistoricas).toBeCloseTo(180, 10);
  });
});
