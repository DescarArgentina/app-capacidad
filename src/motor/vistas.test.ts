import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal } from './motor';
import { PARAMETROS_INICIALES, type Asignacion, type Colaborador, type DatosModelo, type Proyecto } from './tipos';
import { claveSubarea, FILTRO_VACIO, opcionesDeFiltro, resumenSemanal, type FiltroVista } from './vistas';

const W1 = '2026-01-05';
const OPCIONES = { hoy: W1, horizonteSemanas: 6 };
const PCT = 59; // punto de equilibrio: 59 % de la capacidad de cada semana (D22)

function colaborador(id: string, over: Partial<Colaborador> = {}): Colaborador {
  return {
    id,
    nombre: id,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
    ...over,
  };
}

function proyecto(id: string, over: Partial<Proyecto> = {}): Proyecto {
  return {
    id,
    nombre: id,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasTotales: 4500,
    fechaInicio: W1,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    ...over,
  };
}

function asignacion(id: string, colaboradorId: string, proyectoId: string, peso: number | null): Asignacion {
  return {
    id,
    colaboradorId,
    proyectoId,
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: peso,
    horasAsignadas: null,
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
    parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 1, kEstacional: 0, puntoEquilibrioPorcentaje: PCT },
    ...over,
  };
}

function filtro(over: Partial<FiltroVista> = {}): FiltroVista {
  return { ...FILTRO_VACIO, ...over };
}

// ===========================================================================
// El invariante mas importante: la agregacion no pierde ni duplica horas
// ===========================================================================

describe('coherencia con el agregado del motor', () => {
  /**
   * El motor suma las horas por proyecto; la capa de vistas las suma por colaborador
   * y por origen de pool. Si las dos vias no dan lo mismo, la atribucion esta mal.
   */
  const casos: Array<[string, DatosModelo]> = [
    [
      'con asignaciones directas y pool mezclados',
      datos({
        colaboradores: [
          colaborador('juan'),
          colaborador('pedro'),
          colaborador('ana', { subarea: 'Analisis' }),
          colaborador('luz', { area: 'Diseño', subarea: null }),
        ],
        proyectos: [
          proyecto('directo'),
          proyecto('pool', { pesoPrioridad: 60 }),
          proyecto('pool2', { pesoPrioridad: 20 }),
          proyecto('otraSub', { subarea: 'Analisis' }),
          proyecto('otraArea', { area: 'Diseño', subarea: null }),
        ],
        asignaciones: [
          asignacion('a1', 'juan', 'directo', 0.5),
          asignacion('a2', 'pedro', 'directo', null),
        ],
      }),
    ],
    [
      'con un proyecto que se completa a mitad de semana',
      datos({
        colaboradores: [colaborador('juan'), colaborador('pedro')],
        proyectos: [proyecto('chico', { horasTotales: 20 }), proyecto('pool')],
        asignaciones: [
          asignacion('a1', 'juan', 'chico', null),
          asignacion('a2', 'pedro', 'chico', null),
        ],
      }),
    ],
    [
      'con asignaciones cruzadas entre areas',
      datos({
        colaboradores: [
          colaborador('juan', { area: 'Diseño', subarea: null }),
          colaborador('ana'),
        ],
        proyectos: [proyecto('deSimulacion'), proyecto('deDiseño', { area: 'Diseño', subarea: null })],
        asignaciones: [asignacion('a1', 'juan', 'deSimulacion', 0.6)],
      }),
    ],
  ];

  for (const [etiqueta, d] of casos) {
    it(`sin filtros da lo mismo que el agregado del motor: ${etiqueta}`, () => {
      const r = calcularModoReal(d, OPCIONES);
      const resumen = resumenSemanal(r, FILTRO_VACIO, PCT);

      expect(resumen.semanas).toHaveLength(r.agregadoPorSemana.length);
      for (const [i, s] of resumen.semanas.entries()) {
        const a = r.agregadoPorSemana[i]!;
        expect(s.semana).toBe(a.semana);
        expect(s.capacidadTotal).toBeCloseTo(a.capacidadTotal, 6);
        expect(s.horasProyectos).toBeCloseTo(a.horasProyectos, 6);
        expect(s.horasCotizaciones).toBeCloseTo(a.horasCotizaciones, 6);
        expect(s.horasOcupadas).toBeCloseTo(a.horasOcupadas, 6);
        expect(s.horasLibres).toBeCloseTo(a.horasLibres, 6);
      }
    });

    it(`la suma de todas las areas por separado reconstruye el total: ${etiqueta}`, () => {
      const r = calcularModoReal(d, OPCIONES);
      const total = resumenSemanal(r, FILTRO_VACIO, PCT);
      const areas = opcionesDeFiltro(r).areas.map((a) => a.valor);

      const porArea = areas.map((area) => resumenSemanal(r, filtro({ areas: [area] }), PCT));

      for (const [i, s] of total.semanas.entries()) {
        const capacidad = porArea.reduce((t, p) => t + p.semanas[i]!.capacidadTotal, 0);
        const ocupadas = porArea.reduce((t, p) => t + p.semanas[i]!.horasOcupadas, 0);
        expect(capacidad).toBeCloseTo(s.capacidadTotal, 6);
        expect(ocupadas).toBeCloseTo(s.horasOcupadas, 6);
      }
    });
  }
});

// ===========================================================================
// Punto de equilibrio como porcentaje (D22)
// ===========================================================================

describe('punto de equilibrio como porcentaje de la capacidad (D22)', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    proyectos: [proyecto('p1')],
    asignaciones: [asignacion('a1', 'juan', 'p1', 0.5)],
  });

  it('se calcula sobre la capacidad TOTAL de la semana, sin descontar lo ocupado', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenSemanal(r, FILTRO_VACIO, 80);
    const s = resumen.semanas[0]!;

    expect(s.capacidadTotal).toBeCloseTo(90, 6); // dos personas de 45 h
    expect(s.puntoEquilibrioHoras).toBeCloseTo(72, 6); // 80 % de 90, NO de las libres
    // Comprobacion explicita: no se calcula sobre las horas libres.
    expect(s.puntoEquilibrioHoras).not.toBeCloseTo(s.horasLibres * 0.8, 2);
  });

  it('la linea se mueve semana a semana cuando cambia la capacidad', () => {
    const conVacaciones = datos({
      ...d,
      ausencias: [{ colaboradorId: 'juan', semana: '2026-01-12', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 }],
    });
    const r = calcularModoReal(conVacaciones, OPCIONES);
    const resumen = resumenSemanal(r, FILTRO_VACIO, 80);

    const normal = resumen.semanas.find((s) => s.semana === W1)!;
    const conAusencia = resumen.semanas.find((s) => s.semana === '2026-01-12')!;
    expect(normal.puntoEquilibrioHoras).toBeCloseTo(72, 6); // 80 % de 90 h
    expect(conAusencia.puntoEquilibrioHoras).toBeCloseTo(36, 6); // 80 % de 45 h
  });

  it('detecta las semanas por debajo del umbral y cuanto falta para alcanzarlo', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenSemanal(r, FILTRO_VACIO, 80);
    const s = resumen.semanas[0]!;

    // Juan al 50 % aporta 22,5 h. Las otras 67,5 h (la mitad de Juan mas todo Pedro)
    // van al pool, pero p1 tiene asignacion directa y por eso NO participa del reparto
    // del pool (seccion 8): quedan libres. Ocupadas = 22,5 h contra un umbral de 72 h.
    expect(s.horasOcupadas).toBeCloseTo(22.5, 6);
    expect(s.horasLibres).toBeCloseTo(67.5, 6);
    expect(s.puntoEquilibrioHoras).toBeCloseTo(72, 6);
    expect(s.bajoEquilibrio).toBe(true);
    expect(s.horasFaltantesParaEquilibrio).toBeCloseTo(49.5, 6);
  });

  it('con poca ocupacion marca el faltante exacto', () => {
    const soloUno = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('p1', { horasTotales: 10 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', 0.5)],
    });
    const r = calcularModoReal(soloUno, OPCIONES);
    const s = resumenSemanal(r, FILTRO_VACIO, 80).semanas[0]!;

    expect(s.horasOcupadas).toBeCloseTo(10, 6);
    expect(s.puntoEquilibrioHoras).toBeCloseTo(72, 6);
    expect(s.bajoEquilibrio).toBe(true);
    expect(s.horasFaltantesParaEquilibrio).toBeCloseTo(62, 6);
  });

  it('un porcentaje de 0 desactiva el umbral sin romper nada', () => {
    const r = calcularModoReal(d, OPCIONES);
    const s = resumenSemanal(r, FILTRO_VACIO, 0).semanas[0]!;
    expect(s.puntoEquilibrioHoras).toBe(0);
    expect(s.bajoEquilibrio).toBe(false);
  });
});

describe('el umbral se recalcula sobre lo filtrado', () => {
  const d = datos({
    colaboradores: [
      colaborador('juan', { subarea: 'Procesos' }),
      colaborador('ana', { subarea: 'Analisis' }),
      colaborador('luz', { area: 'Diseño', subarea: null }),
    ],
    proyectos: [proyecto('p1')],
  });

  it('filtrando un area, el umbral es el porcentaje de la capacidad de esa area', () => {
    const r = calcularModoReal(d, OPCIONES);

    const total = resumenSemanal(r, FILTRO_VACIO, 80).semanas[0]!;
    expect(total.capacidadTotal).toBeCloseTo(135, 6); // tres personas
    expect(total.puntoEquilibrioHoras).toBeCloseTo(108, 6);

    const soloDiseño = resumenSemanal(r, filtro({ areas: ['Diseño'] }), 80).semanas[0]!;
    expect(soloDiseño.capacidadTotal).toBeCloseTo(45, 6); // solo Luz
    expect(soloDiseño.puntoEquilibrioHoras).toBeCloseTo(36, 6);
  });

  it('filtrando una subarea aisla su capacidad', () => {
    const r = calcularModoReal(d, OPCIONES);
    const soloProcesos = resumenSemanal(
      r,
      filtro({ subareas: [claveSubarea('Simulacion', 'Procesos')] }),
      80,
    ).semanas[0]!;
    expect(soloProcesos.capacidadTotal).toBeCloseTo(45, 6);
  });
});

// ===========================================================================
// Filtros
// ===========================================================================

describe('filtros de la vista', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    proyectos: [
      proyecto('enCurso'),
      proyecto('terminado', { fechaFinReal: '2026-01-09' }),
    ],
    asignaciones: [
      asignacion('a1', 'juan', 'enCurso', null),
      asignacion('a2', 'pedro', 'terminado', null),
    ],
  });

  it('filtrar por proyecto reduce las horas ocupadas pero no la capacidad', () => {
    const r = calcularModoReal(d, OPCIONES);
    const total = resumenSemanal(r, FILTRO_VACIO, PCT).semanas[0]!;
    const soloUno = resumenSemanal(r, filtro({ itemIds: ['enCurso'] }), PCT).semanas[0]!;

    expect(soloUno.capacidadTotal).toBeCloseTo(total.capacidadTotal, 6);
    expect(soloUno.horasOcupadas).toBeLessThan(total.horasOcupadas);
    expect(soloUno.horasOcupadas).toBeCloseTo(45, 6); // solo lo de Juan
  });

  it('filtrar por estado separa en curso de terminado', () => {
    const r = calcularModoReal(d, OPCIONES);
    const enCurso = resumenSemanal(r, filtro({ estados: ['en curso'] }), PCT).semanas[0]!;
    const terminados = resumenSemanal(r, filtro({ estados: ['terminado'] }), PCT).semanas[0]!;

    expect(enCurso.horasOcupadas).toBeCloseTo(45, 6);
    expect(terminados.horasOcupadas).toBeCloseTo(45, 6);
  });

  it('el recorte temporal limita las semanas devueltas, inclusive', () => {
    const r = calcularModoReal(d, OPCIONES);
    const recortado = resumenSemanal(
      r,
      filtro({ desde: '2026-01-12', hasta: '2026-01-19' }),
      PCT,
    );
    expect(recortado.semanas.map((s) => s.semana)).toEqual(['2026-01-12', '2026-01-19']);
  });

  it('marca la semana en curso, para el marcador visual de la seccion 20', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenSemanal(r, FILTRO_VACIO, PCT);
    const actuales = resumen.semanas.filter((s) => s.esSemanaActual);
    expect(actuales).toHaveLength(1);
    expect(actuales[0]!.semana).toBe(W1);
    expect(resumen.semanas.filter((s) => s.esFutura)).toHaveLength(resumen.semanas.length - 1);
  });
});

describe('KPIs de la vista 20.1', () => {
  it('las horas por vender son la capacidad no ocupada del periodo', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('p1', { horasTotales: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(d, OPCIONES);
    const { kpis } = resumenSemanal(r, FILTRO_VACIO, PCT);

    expect(kpis.horasPorVender).toBeCloseTo(kpis.capacidadTotal - kpis.horasOcupadas, 6);
    expect(kpis.porcentajeOcupacion).toBeCloseTo((kpis.horasOcupadas / kpis.capacidadTotal) * 100, 6);
    expect(kpis.semanasConsideradas).toBe(r.semanas.length);
  });

  it('cuenta las semanas por debajo del punto de equilibrio', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasTotales: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(d, OPCIONES);
    const { kpis, semanas } = resumenSemanal(r, FILTRO_VACIO, 80);
    // Solo la primera semana tiene ocupacion; el resto queda en cero.
    expect(kpis.semanasBajoEquilibrio).toBe(semanas.length - 1);
  });

  it('no divide por cero cuando no hay capacidad', () => {
    const r = calcularModoReal(datos(), OPCIONES);
    const { kpis } = resumenSemanal(r, FILTRO_VACIO, 80);
    expect(kpis.porcentajeOcupacion).toBe(0);
    expect(kpis.horasPorVender).toBe(0);
  });
});

describe('separacion de horas de cotizacion (vista 20.3)', () => {
  it('las horas de cotizacion se cuentan aparte de las de proyectos', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1')],
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cot', cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 4500, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          probabilidadIngreso: null, estado: 'Cotizada', observaciones: null, proyectoConvertidoId: null,
        },
      ],
    });
    const r = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const s = resumenSemanal(r, FILTRO_VACIO, PCT).semanas[0]!;

    expect(s.horasProyectos).toBeGreaterThan(0);
    expect(s.horasCotizaciones).toBeGreaterThan(0);
    expect(s.horasOcupadas).toBeCloseTo(s.horasProyectos + s.horasCotizaciones, 6);
  });
});

describe('opciones de filtro', () => {
  it('lista areas, subareas e items presentes en el resultado', () => {
    const d = datos({
      colaboradores: [
        colaborador('juan', { subarea: 'Procesos' }),
        colaborador('luz', { area: 'Diseño', subarea: null }),
      ],
      proyectos: [proyecto('p1'), proyecto('term', { fechaFinReal: '2026-01-09' })],
    });
    const opciones = opcionesDeFiltro(calcularModoReal(d, OPCIONES));

    expect(opciones.areas.map((a) => a.valor)).toEqual(['Diseño', 'Simulacion']);
    expect(opciones.subareas.some((s) => s.valor === claveSubarea('Simulacion', 'Procesos'))).toBe(true);
    expect(opciones.subareas.some((s) => s.valor === claveSubarea('Diseño', null))).toBe(true);
    expect(opciones.items.find((i) => i.valor === 'term')!.estado).toBe('terminado');
    expect(opciones.items.find((i) => i.valor === 'p1')!.estado).toBe('en curso');
  });
});
