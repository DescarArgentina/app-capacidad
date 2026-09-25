import { describe, expect, it } from 'vitest';

import { indexarAusencias } from './capacidad';
import {
  buscarFactorEstacional,
  calcularFactoresEstacionales,
  claveFactor,
  factorEstacionalAplicable,
} from './estacional';
import { PARAMETROS_INICIALES, type Ausencia, type Colaborador, type DatosModelo } from './tipos';

/**
 * Lunes del primer trimestre FISCAL (D8 revisado: arranca en septiembre, no en enero),
 * todos con historia disponible.
 */
const SEMANAS_T1 = ['2025-09-01', '2025-09-08', '2025-09-15', '2025-09-22'];
const SEMANA_ACTUAL = '2025-09-29';

function datos(over: Partial<DatosModelo> = {}): DatosModelo {
  const juan: Colaborador = {
    id: 'c1',
    nombre: 'Juan',
    area: 'Simulacion',
    subarea: null,
    horasPorSemana: 45,
    fechaAlta: '2025-09-01',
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
    parametros: { ...PARAMETROS_INICIALES },
    ...over,
  };
}

function factores(d: DatosModelo, semanaActual = SEMANA_ACTUAL) {
  return calcularFactoresEstacionales(d, semanaActual, {
    ausencias: indexarAusencias(d.ausencias),
  });
}

describe('factor estacional sin ponderacion (D8 revisado): el factor es el historico crudo', () => {
  it('sin ninguna ausencia el patron historico es 1.00 y el factor tambien', () => {
    const tabla = factores(datos());
    const f = tabla.get(claveFactor('Simulacion', null, 1));
    expect(f).toBeDefined();
    expect(f!.n).toBe(4);
    expect(f!.factorHistorico).toBeCloseTo(1, 10);
    expect(f!.factor).toBeCloseTo(1, 10);
  });

  it('el factor aplicable es exactamente el cociente historico, sin importar cuanta historia haya', () => {
    // Una semana entera de vacaciones sobre 4 semanas de historia:
    // base = 4 x 45 = 180; netas = 135 -> historico = 0,75
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-09-15', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;

    expect(f.horasBaseHistoricas).toBeCloseTo(180, 10);
    expect(f.horasNetasHistoricas).toBeCloseTo(135, 10);
    expect(f.factorHistorico).toBeCloseTo(0.75, 10);
    expect(f.n).toBe(4);
    expect(f.factor).toBeCloseTo(0.75, 10); // igual al historico: sin ponderacion
  });

  it('con poca historia o con mucha, el factor es siempre el mismo cociente medido, sin acercarse al neutro', () => {
    const semanaMala = (semana: string): Ausencia => ({
      colaboradorId: 'c1',
      semana,
      horasPorTipo: { vacaciones: 22.5 }, // media semana
      horasExtra: 0,
    });

    const pocaHistoria = factores(
      datos({ ausencias: [semanaMala('2025-09-01')] }),
      '2025-09-08',
    ).get(claveFactor('Simulacion', null, 1))!;
    expect(pocaHistoria.n).toBe(1);
    expect(pocaHistoria.factor).toBeCloseTo(0.5, 10);

    const muchaHistoria = factores(
      datos({ ausencias: SEMANAS_T1.map(semanaMala) }),
      SEMANA_ACTUAL,
    ).get(claveFactor('Simulacion', null, 1))!;
    expect(muchaHistoria.n).toBe(4);
    expect(muchaHistoria.factor).toBeCloseTo(0.5, 10);
    // Con 1 semana de historia o con 4, el patron medido da lo mismo (0,5): no hay
    // ponderacion que acerque el numero con poca historia hacia el neutro.
    expect(muchaHistoria.factor).toBeCloseTo(pocaHistoria.factor, 10);
  });

  it('sin ninguna semana de historia (n = 0), el factor es el neutro 1.00', () => {
    // Un area sin ningun colaborador activo en el pasado no tiene con que calcular
    // un cociente: el resultado es simplemente "no hay dato", no un 0.
    const d = datos({
      colaboradores: [
        {
          id: 'c1',
          nombre: 'Juan',
          area: 'Simulacion',
          subarea: null,
          horasPorSemana: 45,
          fechaAlta: SEMANA_ACTUAL, // arranca justo la semana en curso: cero historia
          fechaBaja: null,
        },
      ],
    });
    expect(factores(d).size).toBe(0);
    expect(factorEstacionalAplicable(factores(d), { area: 'Simulacion', subarea: null }, '2025-06-01')).toBe(1);
  });

  it('las horas extra pueden llevar el patron por encima de 1.00', () => {
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-09-15', horasPorTipo: {}, horasExtra: 9 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;
    expect(f.factorHistorico).toBeGreaterThan(1);
    expect(f.factor).toBeGreaterThan(1);
  });
});

describe('los feriados no participan del calculo historico (revision de D8/D15, a pedido del usuario)', () => {
  it('un feriado cargado en el historico NO baja el factor: se descuenta exacto en su semana, no se unta en todo el trimestre', () => {
    // 4 semanas de T1, una de ellas con un feriado de 9 h (sin ninguna ausencia real).
    // base = 4 x 45 = 180. Si el feriado participara del cociente, netas = 180 - 9 = 171
    // y el factor daria 171/180 = 0.95. Excluyendolo (el fix), netas = 180 y factor = 1.00.
    const d = datos({ excepciones: [{ semana: '2025-09-15', motivo: 'Feriado de prueba', horasADescontar: 9 }] });
    const f = factores(d).get(claveFactor('Simulacion', null, 1))!;
    expect(f.horasBaseHistoricas).toBeCloseTo(180, 10);
    expect(f.horasNetasHistoricas).toBeCloseTo(180, 10); // el feriado NO resta aca
    expect(f.factorHistorico).toBeCloseTo(1, 10);
    expect(f.factor).toBeCloseTo(1, 10);
  });

  it('a diferencia del feriado, una ausencia real de la misma magnitud SI baja el factor', () => {
    // Mismo escenario que arriba pero con una ausencia real de 9 h en vez de un feriado:
    // netas = 180 - 9 = 171; factor = 171/180 = 0.95. Confirma que el fix distingue
    // correctamente "feriado" (excluido) de "ausencia" (incluido, es el patron a proyectar).
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-09-15', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 },
    ];
    const f = factores(datos({ ausencias })).get(claveFactor('Simulacion', null, 1))!;
    expect(f.horasNetasHistoricas).toBeCloseTo(171, 10);
    expect(f.factorHistorico).toBeCloseTo(0.95, 10);
  });

  it('un feriado y una ausencia en la misma semana historica: el factor solo refleja la ausencia', () => {
    // base = 180. Ausencia real de 5 h + feriado de 9 h en la misma semana: el feriado se
    // ignora para el historico, solo la ausencia entra al cociente. netas = 180 - 5 = 175;
    // factor = 175/180 = 0.9722...
    const ausencias: Ausencia[] = [
      { colaboradorId: 'c1', semana: '2025-09-15', horasPorTipo: { vacaciones: 5 }, horasExtra: 0 },
    ];
    const excepciones = [{ semana: '2025-09-15', motivo: 'Feriado de prueba', horasADescontar: 9 }];
    const f = factores(datos({ ausencias, excepciones })).get(claveFactor('Simulacion', null, 1))!;
    expect(f.horasNetasHistoricas).toBeCloseTo(175, 10);
    expect(f.factorHistorico).toBeCloseTo(175 / 180, 10);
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
          fechaAlta: '2025-08-18', // T4 fiscal (jun-jul-ago)
          fechaBaja: null,
        },
      ],
      ausencias: [
        { colaboradorId: 'c1', semana: '2025-08-25', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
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
          fechaAlta: '2025-09-01',
          fechaBaja: null,
        },
        {
          id: 'c2',
          nombre: 'Pedro',
          area: 'Simulacion',
          subarea: 'Estructuras',
          horasPorSemana: 45,
          fechaAlta: '2025-09-01',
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

  it('acumula tambien un agregado de toda la empresa (seccion 20.5)', () => {
    const d = datos({
      colaboradores: [
        {
          id: 'c1', nombre: 'Juan', area: 'Simulacion', subarea: null,
          horasPorSemana: 45, fechaAlta: '2025-09-01', fechaBaja: null,
        },
        {
          id: 'c2', nombre: 'Ana', area: 'Diseño', subarea: null,
          horasPorSemana: 45, fechaAlta: '2025-09-01', fechaBaja: null,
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
    const total = tabla.get(claveFactor('Total empresa', null, 1))!;
    expect(total).toBeDefined();
    expect(total.esTotalEmpresa).toBe(true);
    // Juan (0 % neto) + Ana (100 % neto) = 50 % combinado.
    expect(total.factorHistorico).toBeCloseTo(0.5, 10);

    // Las filas normales no quedan marcadas como total de empresa.
    expect(tabla.get(claveFactor('Simulacion', null, 1))!.esTotalEmpresa).toBe(false);
    expect(tabla.get(claveFactor('Diseño', null, 1))!.esTotalEmpresa).toBe(false);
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
          fechaAlta: '2025-09-01',
          fechaBaja: '2025-09-10', // se va a mitad del T1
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
        fechaAlta: '2025-09-01',
        fechaBaja: null,
      },
    ],
    ausencias: [
      { colaboradorId: 'c1', semana: '2025-09-15', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 },
    ],
  });

  it('usa el factor de la subarea cuando tiene historia propia', () => {
    const tabla = factores(d);
    // 2026-10-15 cae en T1 fiscal (set-oct-nov): mismo trimestre que la historia cargada.
    const f = buscarFactorEstacional(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-10-15');
    expect(f!.subarea).toBe('Procesos');
    expect(f!.factorHistorico).toBeCloseTo(0.75, 10);
  });

  it('cae al factor del area cuando la subarea no tiene historia', () => {
    const tabla = factores(d);
    const f = buscarFactorEstacional(tabla, { area: 'Simulacion', subarea: 'Nueva' }, '2026-10-15');
    expect(f!.subarea).toBeNull();
  });

  it('cae al neutro 1.00 cuando el area no tiene historia', () => {
    const tabla = factores(d);
    expect(buscarFactorEstacional(tabla, { area: 'Ensayos', subarea: null }, '2026-10-15')).toBeNull();
    expect(factorEstacionalAplicable(tabla, { area: 'Ensayos', subarea: null }, '2026-10-15')).toBe(1);
  });

  it('elige el trimestre segun la semana consultada', () => {
    const tabla = factores(d);
    // T1 fiscal (set-oct-nov) tiene historia; T3 fiscal (mar-abr-may) no.
    expect(
      factorEstacionalAplicable(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-10-15'),
    ).toBeCloseTo(0.75, 10);
    expect(
      factorEstacionalAplicable(tabla, { area: 'Simulacion', subarea: 'Procesos' }, '2026-04-15'),
    ).toBe(1);
  });
});

describe('auditabilidad (seccion 9, ultimo punto)', () => {
  it('expone el factor crudo, el n y las semanas usadas', () => {
    const f = factores(datos()).get(claveFactor('Simulacion', null, 1))!;
    expect(f.semanasUsadas).toEqual(SEMANAS_T1);
    expect(f).toMatchObject({ area: 'Simulacion', subarea: null, numeroTrimestre: 1, n: 4 });
    expect(f.horasBaseHistoricas).toBeCloseTo(180, 10);
  });
});
