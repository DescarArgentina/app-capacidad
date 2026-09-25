import { describe, expect, it } from 'vitest';

import { armarEscenario } from './escenario';
import {
  calcular,
  calcularConCotizaciones,
  calcularModoReal,
  repartirPorPrioridad,
  type ResultadoMotor,
} from './motor';
import {
  PARAMETROS_INICIALES,
  type Asignacion,
  type Colaborador,
  type Cotizacion,
  type DatosModelo,
  type Proyecto,
} from './tipos';

// Semanas de referencia (todas arrancan lunes).
const W1 = '2026-01-05';
const W2 = '2026-01-12';
const W3 = '2026-01-19';
const HOY = W1; // la semana en curso: usa datos reales, sin factor estacional

const OPCIONES = { hoy: HOY, horizonteSemanas: 4 };

function colaborador(id: string, over: Partial<Colaborador> = {}): Colaborador {
  return {
    id,
    nombre: id,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPorSemana: 45, // 9 h por dia, lunes a viernes (D6)
    fechaAlta: '2025-01-06',
    fechaBaja: null,
    ...over,
  };
}

function proyecto(id: string, over: Partial<Proyecto> = {}): Proyecto {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPresupuestadas: 45,
    fechaInicio: W1,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    porcentajeAvance: null,
    horasConsumidas: null,
    porcentajeFacturacion: null,
    facturacionModificadoEn: null,
    pausas: [],
    ...over,
  };
}

function asignacion(id: string, colaboradorId: string, proyectoId: string, over: Partial<Asignacion> = {}): Asignacion {
  return {
    id,
    colaboradorId,
    proyectoId,
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: null, // sin peso = dedicacion exclusiva (D18)
    horasAsignadas: null,
    ...over,
  };
}

function datos(over: Partial<DatosModelo> = {}): DatosModelo {
  return {
    colaboradores: [],
    ausencias: [],
    excepciones: [],
    proyectos: [],
    asignaciones: [],
    cotizaciones: [],
    asignacionesCotizacion: [],
    // Eficiencia 1 para que los numeros del test sean legibles a mano.
    parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 1 },
    ...over,
  };
}

function semanaDeItem(r: ResultadoMotor, itemId: string, semana: string) {
  const item = r.items.find((i) => i.id === itemId);
  expect(item, `no se encontro el item ${itemId}`).toBeDefined();
  return item!.porSemana.find((s) => s.semana === semana);
}

function semanaDeColaborador(r: ResultadoMotor, colaboradorId: string, semana: string) {
  const c = r.colaboradores.find((x) => x.id === colaboradorId);
  expect(c, `no se encontro el colaborador ${colaboradorId}`).toBeDefined();
  return c!.porSemana.find((s) => s.semana === semana);
}

// ===========================================================================
// Seccion 24.3: la prueba de consistencia obligatoria
// ===========================================================================

describe('prueba de consistencia obligatoria (secciones 4 y 24.3)', () => {
  const base = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    proyectos: [
      proyecto('p1', { horasPresupuestadas: 200, pesoPrioridad: 60 }),
      proyecto('p2', { horasPresupuestadas: 200, pesoPrioridad: 20 }),
    ],
    asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.5 })],
    cotizaciones: [
      {
        id: 'c1',
        nombre: 'Cotizacion nueva',
        numeroPresupuesto: null,
        cliente: null,
        area: 'Simulacion',
        subarea: 'Procesos',
        horasTotales: 150,
        fechaInicio: W1,
        fechaDeadline: null,
        pesoPrioridad: 40,
        estado: 'Cotizada',
        observaciones: null,
        proyectoConvertidoId: null,
      } satisfies Cotizacion,
    ],
  });

  it('el escenario con cotizacion SIN cotizaciones seleccionadas da identico al modo real', () => {
    const real = calcularModoReal(base, OPCIONES);
    const conCotizacionVacia = calcularConCotizaciones(base, [], OPCIONES);
    expect(conCotizacionVacia).toEqual(real);
  });

  it('la prueba anterior no es vacua: incorporar la cotizacion SI cambia el resultado', () => {
    const real = calcularModoReal(base, OPCIONES);
    const conCotizacion = calcularConCotizaciones(base, ['c1'], OPCIONES);
    expect(conCotizacion).not.toEqual(real);
    expect(conCotizacion.items.some((i) => i.tipo === 'cotizacion')).toBe(true);
    expect(real.items.some((i) => i.tipo === 'cotizacion')).toBe(false);
  });

  it('la cotizacion no altera el modelo original: los datos de entrada quedan intactos', () => {
    const copia = structuredClone(base);
    calcularConCotizaciones(base, ['c1'], OPCIONES);
    expect(base).toEqual(copia);
  });

  it('el motor es deterministico: dos corridas iguales dan el mismo resultado', () => {
    expect(calcularConCotizaciones(base, ['c1'], OPCIONES)).toEqual(
      calcularConCotizaciones(base, ['c1'], OPCIONES),
    );
  });

  it('una cotizacion ya convertida en proyecto no se cuenta dos veces', () => {
    const conConvertida = datos({
      ...base,
      cotizaciones: [{ ...base.cotizaciones[0]!, proyectoConvertidoId: 'p1' }],
    });
    const escenario = armarEscenario(conConvertida, ['c1']);
    expect(escenario.items.some((i) => i.tipo === 'cotizacion')).toBe(false);
    expect(escenario.cotizacionesIncluidas).toEqual([]);
  });
});

// ===========================================================================
// Reparto de asignaciones directas (secciones 6, 8, 8.1 y D18)
// ===========================================================================

describe('asignacion sin peso = dedicacion exclusiva (D18)', () => {
  it('una sola asignacion sin peso se lleva el 100 % y no deja nada al pool', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'p1', W1)!.horasPool).toBeCloseTo(0, 9);
    const juan = semanaDeColaborador(r, 'juan', W1)!;
    expect(juan.horasAlPool).toBeCloseTo(0, 9);
    expect(juan.ocupacion).toBeCloseTo(1, 9);
    expect(juan.sobreasignado).toBe(false);
  });

  it('dos asignaciones sin peso se reparten en partes iguales', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 }), proyecto('p2', { horasPresupuestadas: 450 })],
      asignaciones: [asignacion('a1', 'juan', 'p1'), asignacion('a2', 'juan', 'p2')],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeColaborador(r, 'juan', W1)!.horasAlPool).toBeCloseTo(0, 9);
  });

  it('tres asignaciones sin peso se reparten en tercios', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 450 }),
        proyecto('p2', { horasPresupuestadas: 450 }),
        proyecto('p3', { horasPresupuestadas: 450 }),
      ],
      asignaciones: [
        asignacion('a1', 'juan', 'p1'),
        asignacion('a2', 'juan', 'p2'),
        asignacion('a3', 'juan', 'p3'),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    for (const p of ['p1', 'p2', 'p3']) {
      expect(semanaDeItem(r, p, W1)!.horasDirectas).toBeCloseTo(15, 9);
    }
  });
});

describe('asignacion con peso explicito: el resto va al pool (D18)', () => {
  it('una sola asignacion al 50 % reserva la mitad y libera la otra mitad', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.5 })],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    const juan = semanaDeColaborador(r, 'juan', W1)!;
    expect(juan.horasAlPool).toBeCloseTo(22.5, 9);
    expect(juan.demanda).toBeCloseTo(0.5, 9);
    expect(juan.sobreasignado).toBe(false);
  });

  it('las horas liberadas alimentan a otro proyecto de la misma subarea via pool', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 450 }),
        proyecto('pool', { horasPresupuestadas: 450 }), // sin asignacion directa
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.5 })],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'pool', W1)!.horasPool).toBeCloseTo(22.5, 9);
  });

  it('un peso explicito y uno sin peso: el vacio se lleva solo lo que sobro', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 }), proyecto('p2', { horasPresupuestadas: 450 })],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.3 }),
        asignacion('a2', 'juan', 'p2'),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(13.5, 9); // 30 %
    expect(semanaDeItem(r, 'p2', W1)!.horasDirectas).toBeCloseTo(31.5, 9); // 70 %
    expect(semanaDeColaborador(r, 'juan', W1)!.horasAlPool).toBeCloseTo(0, 9);
  });

  it('un peso chico que nunca compartio con nadie sigue liberando el resto al pool', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.01 })],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(0.45, 9); // 1 % de 45 h
    expect(semanaDeColaborador(r, 'juan', W1)!.horasAlPool).toBeCloseTo(44.55, 9);
  });
});

describe('la sobreviviente de un peso compartido se lleva todo cuando la otra concluye (D18, caso Shapecorp/PRODISMO)', () => {
  it('agota una asignacion y la otra pasa de su peso chico al 100 % desde la semana siguiente', () => {
    const d = datos({
      colaboradores: [colaborador('alejandro')],
      proyectos: [
        proyecto('prodismo', { horasPresupuestadas: 20 }),
        proyecto('shapecorp', { horasPresupuestadas: 4500 }),
      ],
      asignaciones: [
        asignacion('a1', 'alejandro', 'prodismo', { pesoDedicacion: 0.99 }),
        asignacion('a2', 'alejandro', 'shapecorp', { pesoDedicacion: 0.01 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 4 });

    // Semana 1: prodismo agota sus 20 h (le sobraban dias de la semana para hacerlo).
    expect(semanaDeItem(r, 'prodismo', W1)!.horasAcumuladas).toBeCloseTo(20, 9);
    // Semana 2: prodismo ya no tiene nada para consumir.
    expect(semanaDeItem(r, 'prodismo', W2)!.horasTotales).toBeCloseTo(0, 9);

    // Semana 2 completa: shapecorp (1 % declarado) pasa a llevarse el 100 % de
    // alejandro, no solo su 1 %, porque prodismo (con quien compartia) ya concluyo.
    const shapecorpW2 = semanaDeItem(r, 'shapecorp', W2)!;
    expect(shapecorpW2.horasDirectas).toBeCloseTo(45, 9);
    const alejandroW2 = semanaDeColaborador(r, 'alejandro', W2)!;
    expect(alejandroW2.horasAlPool).toBeCloseTo(0, 9);
    expect(alejandroW2.demanda).toBeCloseTo(1, 9);
    expect(alejandroW2.sobreasignado).toBe(false);
  });

  it('si la sobreviviente no tiene peso (dedicacion exclusiva), el motor ya la cubre solo: no hace falta la regla', () => {
    const d = datos({
      colaboradores: [colaborador('alejandro')],
      proyectos: [
        proyecto('prodismo', { horasPresupuestadas: 20 }),
        proyecto('shapecorp', { horasPresupuestadas: 4500 }),
      ],
      asignaciones: [
        asignacion('a1', 'alejandro', 'prodismo', { pesoDedicacion: 0.99 }),
        asignacion('a2', 'alejandro', 'shapecorp'), // sin peso = exclusiva
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 4 });

    const shapecorpW2 = semanaDeItem(r, 'shapecorp', W2)!;
    expect(shapecorpW2.horasDirectas).toBeCloseTo(45, 9);
    expect(semanaDeColaborador(r, 'alejandro', W2)!.horasAlPool).toBeCloseTo(0, 9);
  });

  it('generaliza a N: si quedan 2 activas de 3, se reparten lo liberado proporcional a su propio peso', () => {
    const d = datos({
      colaboradores: [colaborador('martina')],
      proyectos: [
        proyecto('pA', { horasPresupuestadas: 10 }), // concluye rapido
        proyecto('pB', { horasPresupuestadas: 4500 }),
        proyecto('pC', { horasPresupuestadas: 4500 }),
      ],
      asignaciones: [
        asignacion('a1', 'martina', 'pA', { pesoDedicacion: 0.5 }),
        asignacion('a2', 'martina', 'pB', { pesoDedicacion: 0.3 }),
        asignacion('a3', 'martina', 'pC', { pesoDedicacion: 0.2 }),
      ],
    });
    const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 4 });

    // Semana 1: pA agota sus 10 h.
    expect(semanaDeItem(r, 'pA', W1)!.horasAcumuladas).toBeCloseTo(10, 9);
    expect(semanaDeItem(r, 'pA', W2)!.horasTotales).toBeCloseTo(0, 9);

    // Semana 2: el 50 % liberado por pA se reparte entre pB y pC proporcional a su
    // propio peso (0,3 y 0,2 -> quedan en 0,6 y 0,4 del total de martina), nada al pool.
    const pBW2 = semanaDeItem(r, 'pB', W2)!;
    const pCW2 = semanaDeItem(r, 'pC', W2)!;
    expect(pBW2.horasDirectas).toBeCloseTo(45 * 0.6, 9);
    expect(pCW2.horasDirectas).toBeCloseTo(45 * 0.4, 9);
    const martinaW2 = semanaDeColaborador(r, 'martina', W2)!;
    expect(martinaW2.horasAlPool).toBeCloseTo(0, 9);
    expect(martinaW2.demanda).toBeCloseTo(1, 9);
    expect(martinaW2.sobreasignado).toBe(false);
  });
});

describe('varias personas en un mismo proyecto NO es sobreasignacion (seccion 8.1)', () => {
  it('tres personas al 0,33 dan el 33 % de la capacidad de cada una, y a cada una le quedan 0,67', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro'), colaborador('ana')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 })],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.33 }),
        asignacion('a2', 'pedro', 'p1', { pesoDedicacion: 0.33 }),
        asignacion('a3', 'ana', 'p1', { pesoDedicacion: 0.33 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    // El proyecto recibe el 33 % de las 45 h de cada una de las tres personas.
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(3 * 45 * 0.33, 9);

    for (const persona of ['juan', 'pedro', 'ana']) {
      const s = semanaDeColaborador(r, persona, W1)!;
      expect(s.demanda).toBeCloseTo(0.33, 9);
      expect(s.horasAlPool).toBeCloseTo(45 * 0.67, 9);
      expect(s.sobreasignado).toBe(false);
    }
    expect(r.alertasSobreasignacion).toHaveLength(0);
  });

  it('la suma de los porcentajes de distintas personas puede pasar de 100 sin alertar', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 })],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.7 }),
        asignacion('a2', 'pedro', 'p1', { pesoDedicacion: 0.7 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    // 70 % + 70 % = 140 % combinado entre dos personas: es valido (seccion 8.1).
    expect(r.alertasSobreasignacion).toHaveLength(0);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(2 * 45 * 0.7, 9);
  });
});

describe('sobreasignacion en un escenario con cotizacion (seccion 7.2)', () => {
  it('muestra el exceso sin recortarlo, y reparte proporcionalmente las horas reales', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.7 })],
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cotizacion', numeroPresupuesto: null, cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 4500, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          estado: 'Cotizada', observaciones: null, proyectoConvertidoId: null,
        },
      ],
      asignacionesCotizacion: [
        {
          id: 'ac1', colaboradorId: 'juan', proyectoId: null, cotizacionId: 'c1',
          fechaDesde: W1, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.7, horasAsignadas: null,
        },
      ],
    });
    const r = calcularConCotizaciones(d, ['c1'], OPCIONES);

    const juan = semanaDeColaborador(r, 'juan', W1)!;
    expect(juan.demanda).toBeCloseTo(1.4, 9);
    expect(juan.sobreasignado).toBe(true);
    expect(juan.excesoPuntos).toBeCloseTo(40, 6);

    const alerta = r.alertasSobreasignacion.find((a) => a.semana === W1);
    expect(alerta).toBeDefined();
    expect(alerta!.porcentaje).toBeCloseTo(140, 6);
    expect(alerta!.excesoPuntos).toBeCloseTo(40, 6);
    expect(alerta!.items).toHaveLength(2);

    // Las horas reales no pueden pasar de la capacidad de la persona: 45 h repartidas 50/50.
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'c1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(juan.horasEnAsignaciones).toBeCloseTo(45, 9);
    expect(juan.horasAlPool).toBeCloseTo(0, 9);
  });
});

// ===========================================================================
// Pool: reparto por prioridad y redistribucion (seccion 8)
// ===========================================================================

describe('reparto del pool por prioridad', () => {
  it('reparte en proporcion al peso de prioridad', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 4500, pesoPrioridad: 60 }),
        proyecto('p2', { horasPresupuestadas: 4500, pesoPrioridad: 20 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasPool).toBeCloseTo(45 * (60 / 80), 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasPool).toBeCloseTo(45 * (20 / 80), 9);
  });

  it('sin peso de prioridad reparte en partes iguales (D11)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 }), proyecto('p2', { horasPresupuestadas: 4500 })],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasPool).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasPool).toBeCloseTo(22.5, 9);
  });

  it('redistribuye el sobrante cuando un proyecto cubre sus horas antes', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('chico', { horasPresupuestadas: 5, pesoPrioridad: 90 }),
        proyecto('grande', { horasPresupuestadas: 4500, pesoPrioridad: 10 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    // El chico solo necesita 5 h; las 40 h restantes van al grande, no se pierden.
    expect(semanaDeItem(r, 'chico', W1)!.horasPool).toBeCloseTo(5, 9);
    expect(semanaDeItem(r, 'grande', W1)!.horasPool).toBeCloseTo(40, 9);
  });

  it('un proyecto de otra subarea no toca el pool de esta subarea', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { subarea: 'Procesos' })],
      proyectos: [
        proyecto('propio', { subarea: 'Procesos', horasPresupuestadas: 4500 }),
        proyecto('ajeno', { subarea: 'Analisis Estructural', horasPresupuestadas: 4500 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'propio', W1)!.horasPool).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'ajeno', W1)).toBeDefined();
    expect(semanaDeItem(r, 'ajeno', W1)!.horasPool).toBeCloseTo(0, 9);
  });

  it('las horas de una persona salen del pool de SU area, no del area del proyecto (D12)', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { area: 'Diseño', subarea: null })],
      proyectos: [
        // Proyecto de otra area, con Juan asignado directamente.
        proyecto('cruzado', { area: 'Simulacion', subarea: 'Procesos', horasPresupuestadas: 4500 }),
        // Proyecto del area de Juan, sin asignacion directa.
        proyecto('propio', { area: 'Diseño', subarea: null, horasPresupuestadas: 4500 }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'cruzado', { pesoDedicacion: 0.6 })],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'cruzado', W1)!.horasDirectas).toBeCloseTo(27, 9); // 60 % de 45
    // El 40 % restante alimenta el pool de Diseño, el area de Juan.
    expect(semanaDeItem(r, 'propio', W1)!.horasPool).toBeCloseTo(18, 9);
  });
});

describe('repartirPorPrioridad (unidad)', () => {
  it('reparte proporcionalmente cuando nadie se satura', () => {
    const { repartido, sobrante } = repartirPorPrioridad(100, [
      { id: 'a', peso: 3, necesidad: 1000 },
      { id: 'b', peso: 1, necesidad: 1000 },
    ]);
    expect(repartido.get('a')).toBeCloseTo(75, 9);
    expect(repartido.get('b')).toBeCloseTo(25, 9);
    expect(sobrante).toBe(0);
  });

  it('nunca le da a nadie mas de lo que necesita, y devuelve el sobrante', () => {
    const { repartido, sobrante } = repartirPorPrioridad(100, [
      { id: 'a', peso: 1, necesidad: 10 },
    ]);
    expect(repartido.get('a')).toBeCloseTo(10, 9);
    expect(sobrante).toBeCloseTo(90, 9);
  });

  it('redistribuye en cascada entre varios saturados', () => {
    const { repartido, sobrante } = repartirPorPrioridad(100, [
      { id: 'a', peso: 1, necesidad: 5 },
      { id: 'b', peso: 1, necesidad: 5 },
      { id: 'c', peso: 1, necesidad: 1000 },
    ]);
    expect(repartido.get('a')).toBeCloseTo(5, 9);
    expect(repartido.get('b')).toBeCloseTo(5, 9);
    expect(repartido.get('c')).toBeCloseTo(90, 9);
    expect(sobrante).toBe(0);
  });

  it('ignora candidatos sin peso o sin necesidad', () => {
    const { repartido, sobrante } = repartirPorPrioridad(50, [
      { id: 'a', peso: 0, necesidad: 100 },
      { id: 'b', peso: 1, necesidad: 0 },
    ]);
    expect(repartido.size).toBe(0);
    expect(sobrante).toBeCloseTo(50, 9);
  });
});

// ===========================================================================
// Fechas exactas al dia (seccion 10)
// ===========================================================================

describe('fecha estimada de finalizacion, exacta al dia (seccion 10)', () => {
  it('27 h con 9 h por dia terminan el miercoles, no "esa semana"', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 27 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const p1 = r.items.find((i) => i.id === 'p1')!;
    expect(p1.fechaFinEstimada).toBe('2026-01-07'); // miercoles de W1
    expect(p1.horasAsignadas).toBeCloseTo(27, 9);
    expect(p1.horasSinCubrir).toBeCloseTo(0, 9);
  });

  it('45 h con jornada completa terminan el viernes de la primera semana', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(r.items.find((i) => i.id === 'p1')!.fechaFinEstimada).toBe('2026-01-09');
  });

  it('un proyecto que arranca miercoles tiene menos dias esa semana y termina despues', () => {
    const arrancaLunes = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45, fechaInicio: '2026-01-05' })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { fechaDesde: '2026-01-05' })],
    });
    const arrancaMiercoles = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45, fechaInicio: '2026-01-07' })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { fechaDesde: '2026-01-07' })],
    });

    const finLunes = calcularModoReal(arrancaLunes, OPCIONES).items[0]!.fechaFinEstimada;
    const finMiercoles = calcularModoReal(arrancaMiercoles, OPCIONES).items[0]!.fechaFinEstimada;

    expect(finLunes).toBe('2026-01-09'); // viernes de W1
    // Arrancando miercoles solo hay 3 dias (27 h) en W1: las 18 h restantes caen en W2.
    expect(finMiercoles).toBe('2026-01-13'); // martes de W2
  });

  it('se extiende a varias semanas cuando la dedicacion es parcial', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.5 })],
    });
    const r = calcularModoReal(d, OPCIONES);
    // 22,5 h por semana: la segunda semana completa las 45 h.
    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'p1', W2)!.horasTotales).toBeCloseTo(22.5, 9);
    expect(r.items[0]!.fechaFinEstimada).toBe('2026-01-16'); // viernes de W2
  });
});

describe('cumplimiento de la fecha limite (secciones 10 y 20.2)', () => {
  it('un deadline que cae martes solo cuenta lo hecho hasta ese martes', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45, fechaDeadline: '2026-01-06' })], // martes
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const p1 = r.items[0]!;

    expect(p1.fechaFinEstimada).toBe('2026-01-09'); // viernes
    expect(p1.cumpleDeadline).toBe(false);
    expect(p1.semanasAtraso).toBe(1);
    // Hasta el martes solo se logran 18 h de las 45: faltan 27.
    expect(p1.horasFaltantesParaDeadline).toBeCloseTo(27, 6);
  });

  it('marca que cumple cuando termina antes del deadline', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 18, fechaDeadline: '2026-01-09' })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.fechaFinEstimada).toBe('2026-01-06');
    expect(p1.cumpleDeadline).toBe(true);
    expect(p1.semanasAtraso).toBe(0);
    expect(p1.horasFaltantesParaDeadline).toBeCloseTo(0, 6);
  });

  it('sin deadline cargado no inventa un juicio de cumplimiento', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 18 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.cumpleDeadline).toBeNull();
    expect(p1.semanasAtraso).toBeNull();
  });

  it('un proyecto que no llega a cubrirse en el horizonte se declara incumplido, no se disimula', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 100000, fechaDeadline: '2026-02-27' })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.fechaFinEstimada).toBeNull();
    expect(p1.cumpleDeadline).toBe(false);
    expect(p1.horasSinCubrir).toBeGreaterThan(0);
    expect(calcularModoReal(d, OPCIONES).avisos.some((a) => a.includes('no llega a cubrir'))).toBe(true);
  });
});

// ===========================================================================
// Proyectos terminados (D20)
// ===========================================================================

describe('proyectos terminados (D20)', () => {
  it('no consume capacidad despues de la fecha de fin real', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500, fechaFinReal: '2026-01-09' })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);

    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'p1', W2)).toBeUndefined();
    expect(semanaDeItem(r, 'p1', W3)).toBeUndefined();
  });

  it('las horas que no llego a consumir simplemente no se consumen', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500, fechaFinReal: '2026-01-09' })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.horasAsignadas).toBeCloseTo(45, 9);
    expect(p1.horasSinCubrir).toBeCloseTo(4455, 9);
    expect(p1.fechaFinEstimada).toBeNull();
  });

  it('cierra a mitad de semana prorrateando por dias habiles', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500, fechaFinReal: '2026-01-07' })], // miercoles
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(27, 9); // 3 dias x 9 h
  });

  it('cumple la fecha limite midiendo contra el cierre real, aunque cerro sin agotar sus horas', () => {
    // Bug real encontrado en validacion: cuando el proyecto termina sin agotar el
    // presupuesto (el caso normal, D20), `fechaFinEstimada` nunca se calcula (esa
    // cuenta es solo para items que si agotan sus horas) y el motor confundia "no hay
    // estimacion" con "no llega": marcaba incumplido a un proyecto que en realidad ya
    // habia cerrado a tiempo.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 4500, fechaFinReal: '2026-01-09', fechaDeadline: '2026-01-16' }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.fechaFinEstimada).toBeNull(); // nunca agoto el presupuesto: no hay estimacion
    expect(p1.cumpleDeadline).toBe(true); // pero cerro (real) antes del deadline
    expect(p1.semanasAtraso).toBe(0);
    expect(p1.horasFaltantesParaDeadline).toBe(0); // ya termino: no hay nada mas que hacer
  });

  it('no cumple la fecha limite si el cierre real quedo despues del deadline', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 4500, fechaFinReal: '2026-01-16', fechaDeadline: '2026-01-09' }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.cumpleDeadline).toBe(false);
    expect(p1.semanasAtraso).toBeGreaterThan(0);
    // Ya cerro: no hay "horas extra" retroactivas que calcular, es un hecho consumado.
    expect(p1.horasFaltantesParaDeadline).toBe(0);
  });
});

describe('el avance cargado reemplaza el presupuesto fijo en TODO el motor, no solo en pantalla (D31)', () => {
  it('sin avance cargado, el motor usa horas presupuestadas como siempre (fallback)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45, porcentajeAvance: null, horasConsumidas: null })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const p1 = calcularModoReal(d, OPCIONES).items[0]!;
    expect(p1.horasTotales).toBeCloseTo(45, 9);
    expect(p1.horasPresupuestadas).toBeCloseTo(45, 9);
  });

  it('con avance cargado, el pool/deadline usan la proyeccion (hs consumidas x100/%avance), no el presupuesto', () => {
    // Presupuesto grande (1000h) para que quede claro que NO es lo que se usa: si el
    // motor siguiera usando el presupuesto, este proyecto seguiria consumiendo pool
    // mucho mas alla del miercoles de la primera semana.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 1000, porcentajeAvance: 50, horasConsumidas: 13.5 }), // 27 h finales
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const p1 = r.items.find((i) => i.id === 'p1')!;

    expect(p1.horasTotales).toBeCloseTo(27, 9); // la proyeccion, no las 1000 h presupuestadas
    expect(p1.horasPresupuestadas).toBeCloseTo(1000, 9); // el presupuesto fijo se sigue exponiendo, sin tocar
    expect(p1.fechaFinEstimada).toBe('2026-01-07'); // termina el miercoles: agoto sus 27 h, no 1000
    expect(p1.horasSinCubrir).toBeCloseTo(0, 9);
  });

  it('el pool liberado por un item con avance cargado se reparte igual que si fuera el presupuesto', () => {
    // Mismo caso que "27 h con 9 h por dia terminan el miercoles" (arriba), pero
    // llegando a las 27 h finales por avance en vez de por presupuesto directo: prueba
    // que el resto del motor (capacidad liberada, semana por semana) no distingue el
    // origen del numero.
    const conAvance = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 1000, porcentajeAvance: 50, horasConsumidas: 13.5 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const conPresupuestoDirecto = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 27 })],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });

    const rAvance = calcularModoReal(conAvance, OPCIONES);
    const rDirecto = calcularModoReal(conPresupuestoDirecto, OPCIONES);

    expect(semanaDeItem(rAvance, 'p1', W1)!.horasTotales).toBeCloseTo(
      semanaDeItem(rDirecto, 'p1', W1)!.horasTotales,
      9,
    );
    expect(semanaDeItem(rAvance, 'p1', W2)).toEqual(semanaDeItem(rDirecto, 'p1', W2));
  });
});

describe('pausar y reanudar un proyecto: durante la pausa no consume nada, y libera al colaborador (D32)', () => {
  it('un proyecto pausado deja de consumir horas y libera al colaborador para el pool', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', {
          horasPresupuestadas: 1000,
          pausas: [{ id: 'pausa1', desde: W2, hasta: null }], // pausa activa, sin reanudar
        }),
        proyecto('p2', { horasPresupuestadas: 1000 }),
      ],
      // Dedicacion exclusiva (sin peso), sin fecha de fin: normalmente juan estaria
      // 100 % en p1 durante todo el horizonte.
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);

    // Semana 1 (antes de pausar): p1 se lleva toda la capacidad de juan, nada para p2.
    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasTotales).toBeCloseTo(0, 9);

    // Semana 2 en adelante (pausado): p1 no cuenta nada, y esas horas van al pool, que
    // termina en p2 (el unico otro proyecto del area compitiendo por el).
    expect(semanaDeItem(r, 'p1', W2)).toBeUndefined();
    expect(semanaDeItem(r, 'p2', W2)!.horasTotales).toBeCloseTo(45, 9);
  });

  it('al reanudarse retoma exactamente con las horas que le quedaban: ni pierde ni repite', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', {
          horasPresupuestadas: 90, // dos semanas completas de juan (45 h c/u)
          pausas: [{ id: 'pausa1', desde: W2, hasta: '2026-01-16' }], // toda la semana 2
        }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const p1 = r.items.find((i) => i.id === 'p1')!;

    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(45, 9); // semana normal, antes de pausar
    expect(semanaDeItem(r, 'p1', W2)).toBeUndefined(); // pausado: no cuenta nada
    expect(semanaDeItem(r, 'p1', W3)!.horasTotales).toBeCloseTo(45, 9); // retoma con las 45 h que quedaban

    expect(p1.horasAsignadas).toBeCloseTo(90, 9); // ni perdio ni repitio horas
    expect(p1.horasSinCubrir).toBeCloseTo(0, 9);
    expect(p1.fechaFinEstimada).toBe('2026-01-23'); // viernes de la semana 3: ahi se agotan las 90 h
  });

  it('se puede pausar y reanudar varias veces: cada tramo activo suma, sin duplicar ni perder', () => {
    const W4 = '2026-01-26';
    const W5 = '2026-02-02';
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', {
          horasPresupuestadas: 135, // tres semanas completas de juan
          pausas: [
            { id: 'pausa1', desde: W2, hasta: '2026-01-16' }, // toda la semana 2
            { id: 'pausa2', desde: W4, hasta: '2026-01-30' }, // toda la semana 4
          ],
        }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1')],
    });
    const r = calcularModoReal(d, { ...OPCIONES, horizonteSemanas: 4 });
    const p1 = r.items.find((i) => i.id === 'p1')!;

    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'p1', W2)).toBeUndefined();
    expect(semanaDeItem(r, 'p1', W3)!.horasTotales).toBeCloseTo(45, 9);
    expect(semanaDeItem(r, 'p1', W4)).toBeUndefined();
    expect(semanaDeItem(r, 'p1', W5)!.horasTotales).toBeCloseTo(45, 9);

    expect(p1.horasAsignadas).toBeCloseTo(135, 9);
    expect(p1.horasSinCubrir).toBeCloseTo(0, 9);
  });
});

// ===========================================================================
// Dedicacion cargada en horas (seccion 6)
// ===========================================================================

describe('dedicacion cargada en horas en lugar de porcentaje (seccion 6)', () => {
  it('cargar 22,5 h sobre una semana de 45 h equivale al 50 %', () => {
    const porHoras = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', {
          modo: 'horas',
          pesoDedicacion: null,
          horasAsignadas: 22.5,
          fechaHasta: '2026-01-09', // una sola semana
        }),
      ],
    });
    const r = calcularModoReal(porHoras, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeColaborador(r, 'juan', W1)!.demanda).toBeCloseTo(0.5, 9);
  });

  it('la equivalencia usa la capacidad real del periodo, no una tabla fija', () => {
    // Semana con 15 h de vacaciones: quedan 30 h. Cargar 15 h equivale al 50 %.
    const d = datos({
      colaboradores: [colaborador('juan')],
      ausencias: [{ colaboradorId: 'juan', semana: W1, horasPorTipo: { vacaciones: 15 }, horasExtra: 0 }],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', {
          modo: 'horas',
          pesoDedicacion: null,
          horasAsignadas: 15,
          fechaHasta: '2026-01-09',
        }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeColaborador(r, 'juan', W1)!.capacidad.horasEfectivas).toBeCloseTo(30, 9);
    expect(semanaDeColaborador(r, 'juan', W1)!.demanda).toBeCloseTo(0.5, 9);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(15, 9);
  });
});

// ===========================================================================
// Agregado semanal (seccion 20.1 y 20.3)
// ===========================================================================

describe('agregado semanal', () => {
  it('separa horas de proyectos y de cotizaciones, y calcula las libres', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 4500 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.5 })],
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cotizacion', numeroPresupuesto: null, cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 4500, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          estado: 'Cotizada', observaciones: null, proyectoConvertidoId: null,
        },
      ],
      asignacionesCotizacion: [
        {
          id: 'ac1', colaboradorId: 'pedro', proyectoId: null, cotizacionId: 'c1',
          fechaDesde: W1, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.5, horasAsignadas: null,
        },
      ],
    });

    const real = calcularModoReal(d, OPCIONES);
    const agregadoReal = real.agregadoPorSemana.find((a) => a.semana === W1)!;
    expect(agregadoReal.capacidadTotal).toBeCloseTo(90, 9); // dos personas de 45 h
    expect(agregadoReal.horasCotizaciones).toBeCloseTo(0, 9);

    const conCotizacion = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const agregado = conCotizacion.agregadoPorSemana.find((a) => a.semana === W1)!;
    expect(agregado.capacidadTotal).toBeCloseTo(90, 9);
    expect(agregado.horasCotizaciones).toBeGreaterThan(0);
    expect(agregado.horasOcupadas).toBeCloseTo(agregado.horasProyectos + agregado.horasCotizaciones, 9);
    expect(agregado.horasLibres).toBeCloseTo(
      Math.max(0, agregado.capacidadTotal - agregado.horasOcupadas),
      9,
    );
  });

  it('marca cuales semanas son futuras respecto de hoy', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(r.agregadoPorSemana.find((a) => a.semana === W1)!.esFutura).toBe(false);
    expect(r.agregadoPorSemana.find((a) => a.semana === W2)!.esFutura).toBe(true);
  });
});

describe('escenario vacio', () => {
  it('no explota sin colaboradores ni proyectos', () => {
    const r = calcularModoReal(datos(), OPCIONES);
    expect(r.items).toEqual([]);
    expect(r.colaboradores).toEqual([]);
    expect(r.alertasSobreasignacion).toEqual([]);
  });
});
