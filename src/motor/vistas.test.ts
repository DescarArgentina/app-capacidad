import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal } from './motor';
import {
  PARAMETROS_INICIALES,
  type Asignacion,
  type Colaborador,
  type Cotizacion,
  type DatosModelo,
  type Proyecto,
} from './tipos';
import {
  claveSubarea,
  detalleProyectos,
  eficienciaProyecto,
  estadoGantt,
  FILTRO_GANTT_VACIO,
  FILTRO_VACIO,
  filasCotizaciones,
  filasGantt,
  horasFinalesEstimadas,
  impactoEnProyectosReales,
  opcionesDeFiltro,
  pivotFactorEstacionalPorArea,
  proyectosSoloPool,
  resumenSemanal,
  resumenTrimestral,
  tablaFactoresEstacionales,
  type FiltroGantt,
  type FiltroVista,
} from './vistas';

const W1 = '2026-01-05';
const OPCIONES = { hoy: W1, horizonteSemanas: 6 };
const OBJETIVO = 0.8; // objetivo de ocupacion: 80 % de la capacidad base (D55), el mismo para la semana y el trimestre
const OBJETIVO_TRIMESTRE = OBJETIVO;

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
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPresupuestadas: 4500,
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

function cotizacion(id: string, over: Partial<Cotizacion> = {}): Cotizacion {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasTotales: 4500,
    fechaInicio: W1,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    proyectoConvertidoId: null,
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
    parametros: {
      ...PARAMETROS_INICIALES,
      eficienciaBase: 1,
      objetivoOcupacion: OBJETIVO,
    },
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
        proyectos: [proyecto('chico', { horasPresupuestadas: 20 }), proyecto('pool')],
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
      const resumen = resumenSemanal(r, FILTRO_VACIO, OBJETIVO);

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
      const total = resumenSemanal(r, FILTRO_VACIO, OBJETIVO);
      const areas = opcionesDeFiltro(r).areas.map((a) => a.valor);

      const porArea = areas.map((area) => resumenSemanal(r, filtro({ areas: [area] }), OBJETIVO));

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
// Objetivo de ocupacion: porcentaje de la capacidad base (D55)
// ===========================================================================

describe('objetivo de ocupacion semanal, porcentaje de la capacidad base (D55)', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    proyectos: [proyecto('p1')],
    asignaciones: [asignacion('a1', 'juan', 'p1', 0.5)],
  });

  it('sin filtro es el porcentaje por la capacidad base de toda la empresa, igual en todas las semanas', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 0.8);

    expect(resumen.objetivoOcupacion).toBe(0.8);
    for (const s of resumen.semanas) {
      expect(s.objetivoHoras).toBeCloseTo(0.8 * 90, 6); // dos personas de 45 h base
    }
  });

  it('se calcula sobre la capacidad BASE: no baja cuando una persona tiene vacaciones', () => {
    const conVacaciones = datos({
      ...d,
      ausencias: [{ colaboradorId: 'juan', semana: '2026-01-12', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 }],
    });
    const resumen = resumenSemanal(calcularModoReal(conVacaciones, OPCIONES), FILTRO_VACIO, 0.8);

    const normal = resumen.semanas.find((s) => s.semana === W1)!;
    const conAusencia = resumen.semanas.find((s) => s.semana === '2026-01-12')!;
    expect(normal.capacidadTotal).toBeCloseTo(90, 6);
    expect(conAusencia.capacidadTotal).toBeCloseTo(45, 6);
    // La capacidad efectiva baja, pero la base (las horas de las personas) es la misma: el objetivo no se mueve.
    expect(normal.objetivoHoras).toBeCloseTo(72, 6);
    expect(conAusencia.objetivoHoras).toBeCloseTo(72, 6);
  });

  it('detecta las semanas por debajo del objetivo y cuanto falta', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 0.8).semanas[0]!;

    // Juan al 50 % aporta 22,5 h. Las otras 67,5 h van al pool, pero p1 tiene
    // asignacion directa y por eso NO participa del reparto del pool (seccion 8).
    expect(s.horasOcupadas).toBeCloseTo(22.5, 6);
    expect(s.horasLibres).toBeCloseTo(67.5, 6);
    expect(s.objetivoHoras).toBeCloseTo(72, 6); // 80 % de 90 h
    expect(s.bajoObjetivo).toBe(true);
    expect(s.horasFaltantesParaObjetivo).toBeCloseTo(49.5, 6);
  });

  it('marca que se alcanza el objetivo cuando la ocupacion lo supera', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 0.2).semanas[0]!; // 20 % de 90 h = 18 h
    expect(s.horasOcupadas).toBeCloseTo(22.5, 6);
    expect(s.bajoObjetivo).toBe(false);
    expect(s.horasFaltantesParaObjetivo).toBeCloseTo(0, 6);
  });

  it('acumula en los KPIs las horas que faltan en todo el periodo', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 0.8);
    const suma = resumen.semanas.reduce((t, s) => t + s.horasFaltantesParaObjetivo, 0);
    expect(resumen.kpis.horasFaltantesParaObjetivo).toBeCloseTo(suma, 6);
    expect(resumen.kpis.semanasBajoObjetivo).toBe(
      resumen.semanas.filter((s) => s.bajoObjetivo).length,
    );
  });

  it('un objetivo de 0 lo desactiva sin romper nada', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 0).semanas[0]!;
    expect(s.objetivoHoras).toBe(0);
    expect(s.bajoObjetivo).toBe(false);
  });

  it('un objetivo negativo se trata como 0 en lugar de dar un umbral absurdo', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, -1).semanas[0]!;
    expect(s.objetivoHoras).toBe(0);
  });
});

describe('el objetivo de ocupacion se calcula sobre la capacidad base de lo filtrado (D55)', () => {
  const d = datos({
    colaboradores: [
      colaborador('juan', { subarea: 'Procesos' }),
      colaborador('ana', { subarea: 'Analisis' }),
      colaborador('luz', { area: 'Diseño', subarea: null }),
    ],
    proyectos: [proyecto('p1')],
  });

  it('filtrando un area, el objetivo es el porcentaje de la capacidad base de esa area', () => {
    const r = calcularModoReal(d, OPCIONES);

    const total = resumenSemanal(r, FILTRO_VACIO, OBJETIVO).semanas[0]!;
    expect(total.capacidadTotal).toBeCloseTo(135, 6); // tres personas de 45 h
    expect(total.objetivoHoras).toBeCloseTo(108, 6); // 80 % de 135 h

    const soloDiseño = resumenSemanal(r, filtro({ areas: ['Diseño'] }), OBJETIVO).semanas[0]!;
    expect(soloDiseño.capacidadTotal).toBeCloseTo(45, 6); // solo Luz
    expect(soloDiseño.capacidadSinFiltro).toBeCloseTo(135, 6);
    expect(soloDiseño.objetivoHoras).toBeCloseTo(36, 6); // 80 % de 45 h
  });

  it('filtrando una subarea se calcula sobre esa subarea', () => {
    const s = resumenSemanal(
      calcularModoReal(d, OPCIONES),
      filtro({ subareas: [claveSubarea('Simulacion', 'Procesos')] }),
      OBJETIVO,
    ).semanas[0]!;
    expect(s.capacidadTotal).toBeCloseTo(45, 6);
    expect(s.objetivoHoras).toBeCloseTo(36, 6);
  });

  it('la suma de los objetivos de todas las areas reconstruye el total', () => {
    const r = calcularModoReal(d, OPCIONES);
    const areas = opcionesDeFiltro(r).areas.map((a) => a.valor);
    const suma = areas.reduce(
      (t, area) => t + resumenSemanal(r, filtro({ areas: [area] }), OBJETIVO).semanas[0]!.objetivoHoras,
      0,
    );
    expect(suma).toBeCloseTo(108, 6);
  });

  it('el filtro por proyecto NO recorta el objetivo: no recorta personas', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), filtro({ itemIds: ['p1'] }), OBJETIVO);
    expect(resumen.semanas[0]!.objetivoHoras).toBeCloseTo(108, 6);
  });

  it('un filtro de area sin nadie adentro deja el objetivo en cero, no entero', () => {
    const s = resumenSemanal(
      calcularModoReal(d, OPCIONES),
      filtro({ areas: ['Area inexistente'] }),
      OBJETIVO,
    ).semanas[0]!;
    expect(s.capacidadTotal).toBe(0);
    expect(s.objetivoHoras).toBe(0);
  });

  it('usa horas BASE (sin descontar ausencias), igual que Power BI', () => {
    // Juan (Simulacion) tiene una ausencia grande esta semana; Luz (Diseño) no tiene
    // ninguna. Las dos aportan 45 h base cada una, pero la capacidad EFECTIVA de Juan
    // queda casi en cero. El objetivo no debe verse afectado por eso: se calcula sobre
    // las horas contratadas, no sobre lo que quedo libre.
    const d2 = datos({
      colaboradores: [colaborador('juan'), colaborador('luz', { area: 'Diseño', subarea: null })],
      ausencias: [{ colaboradorId: 'juan', semana: W1, horasPorTipo: { vacaciones: 40 }, horasExtra: 0 }],
    });
    const r = calcularModoReal(d2, OPCIONES);
    const s = resumenSemanal(r, filtro({ areas: ['Simulacion'] }), OBJETIVO).semanas[0]!;

    // Capacidad EFECTIVA de Juan esta semana es chica (45 - 40 = 5), pero el objetivo usa sus 45 h base.
    expect(s.capacidadTotal).toBeCloseTo(5, 6);
    expect(s.objetivoHoras).toBeCloseTo(36, 6); // 80 % de 45 h, NO 80 % de 5 h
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
    const total = resumenSemanal(r, FILTRO_VACIO, OBJETIVO).semanas[0]!;
    const soloUno = resumenSemanal(r, filtro({ itemIds: ['enCurso'] }), OBJETIVO).semanas[0]!;

    expect(soloUno.capacidadTotal).toBeCloseTo(total.capacidadTotal, 6);
    expect(soloUno.horasOcupadas).toBeLessThan(total.horasOcupadas);
    expect(soloUno.horasOcupadas).toBeCloseTo(45, 6); // solo lo de Juan
  });

  it('filtrar por estado separa en curso de terminado', () => {
    const r = calcularModoReal(d, OPCIONES);
    const enCurso = resumenSemanal(r, filtro({ estados: ['en curso'] }), OBJETIVO).semanas[0]!;
    const terminados = resumenSemanal(r, filtro({ estados: ['terminado'] }), OBJETIVO).semanas[0]!;

    expect(enCurso.horasOcupadas).toBeCloseTo(45, 6);
    expect(terminados.horasOcupadas).toBeCloseTo(45, 6);
  });

  it('el recorte temporal limita las semanas devueltas, inclusive', () => {
    const r = calcularModoReal(d, OPCIONES);
    const recortado = resumenSemanal(
      r,
      filtro({ desde: '2026-01-12', hasta: '2026-01-19' }),
      OBJETIVO,
    );
    expect(recortado.semanas.map((s) => s.semana)).toEqual(['2026-01-12', '2026-01-19']);
  });

  it('Desde y Hasta se comparan por fecha exacta contra el inicio (lunes) de cada semana, igual que en Detalle por proyecto', () => {
    const r = calcularModoReal(d, OPCIONES);
    // Miércoles 14/01 y viernes 16/01: caen en la semana del lunes 12/01, que empezó antes del Desde y antes del Hasta.
    const desdeMitad = resumenSemanal(r, filtro({ desde: '2026-01-14', hasta: '2026-01-26' }), OBJETIVO);
    const hastaMitad = resumenSemanal(r, filtro({ desde: '2026-01-05', hasta: '2026-01-16' }), OBJETIVO);
    expect(desdeMitad.semanas.map((s) => s.semana)).toEqual(['2026-01-19', '2026-01-26']); // la del 12/01 empezó antes del Desde
    expect(hastaMitad.semanas.map((s) => s.semana)).toEqual(['2026-01-05', '2026-01-12']); // la del 12/01 empezó antes del Hasta
  });

  it('Desde y Hasta dentro de la misma semana, sin incluir su lunes, no dejan ninguna semana', () => {
    const r = calcularModoReal(d, OPCIONES);
    const unaSemana = resumenSemanal(r, filtro({ desde: '2026-01-13', hasta: '2026-01-15' }), OBJETIVO);
    expect(unaSemana.semanas).toEqual([]);
    const conLunes = resumenSemanal(r, filtro({ desde: '2026-01-12', hasta: '2026-01-15' }), OBJETIVO);
    expect(conLunes.semanas.map((s) => s.semana)).toEqual(['2026-01-12']);
  });

  it('el Resumen trimestral usa el mismo criterio de fecha exacta que el semanal', () => {
    const r = calcularModoReal(d, OPCIONES);
    const f = filtro({ desde: '2026-01-14', hasta: '2026-01-26' });
    const trimestres = resumenTrimestral(r, f, 1000);
    const semanales = resumenSemanal(r, f, OBJETIVO).semanas;
    expect(trimestres.trimestres.reduce((s, t) => s + t.semanas, 0)).toBe(semanales.length);
  });

  it('un Desde posterior al lunes de una semana la deja afuera, aunque sea el domingo de esa misma semana', () => {
    const r = calcularModoReal(d, OPCIONES);
    // El domingo 18/01 es de la semana del 12/01, pero esa semana empezó antes: la primera que entra es la del 19/01.
    const domingo = resumenSemanal(r, filtro({ desde: '2026-01-18' }), OBJETIVO);
    const lunes = resumenSemanal(r, filtro({ desde: '2026-01-19' }), OBJETIVO);
    expect(domingo.semanas[0]!.semana).toBe('2026-01-19');
    expect(lunes.semanas[0]!.semana).toBe('2026-01-19');
  });

  it('marca la semana en curso, para el marcador visual de la seccion 20', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenSemanal(r, FILTRO_VACIO, OBJETIVO);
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
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(d, OPCIONES);
    const { kpis } = resumenSemanal(r, FILTRO_VACIO, OBJETIVO);

    expect(kpis.horasPorVender).toBeCloseTo(kpis.capacidadTotal - kpis.horasOcupadas, 6);
    expect(kpis.porcentajeOcupacion).toBeCloseTo((kpis.horasOcupadas / kpis.capacidadTotal) * 100, 6);
    expect(kpis.semanasConsideradas).toBe(r.semanas.length);
  });

  it('cuenta las semanas por debajo del objetivo', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(d, OPCIONES);
    // El proyecto ocupa 45 h en la primera semana y nada despues. Con un objetivo de
    // 80 % de las 45 h de Juan (36 h), solo la primera semana lo alcanza.
    const { kpis, semanas } = resumenSemanal(r, FILTRO_VACIO, 0.8);
    expect(kpis.semanasBajoObjetivo).toBe(semanas.length - 1);
  });

  it('no divide por cero cuando no hay capacidad', () => {
    const r = calcularModoReal(datos(), OPCIONES);
    const { kpis } = resumenSemanal(r, FILTRO_VACIO, 80);
    expect(kpis.porcentajeOcupacion).toBe(0);
    expect(kpis.horasPorVender).toBe(0);
  });

  describe('eficiencia del proyecto: solo cuando el filtro deja un unico proyecto', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 1000, porcentajeAvance: 50, horasConsumidas: 450 }),
        proyecto('p2', { horasPresupuestadas: 800 }), // sin avance cargado todavia
      ],
      asignaciones: [
        asignacion('a1', 'juan', 'p1', null),
        asignacion('a2', 'juan', 'p2', null),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    it('es null sin filtro de proyecto (varios items)', () => {
      const { kpis } = resumenSemanal(r, FILTRO_VACIO, OBJETIVO);
      expect(kpis.eficienciaProyecto).toBeNull();
    });

    it('es null si el filtro deja mas de un proyecto', () => {
      const { kpis } = resumenSemanal(r, filtro({ itemIds: ['p1', 'p2'] }), OBJETIVO);
      expect(kpis.eficienciaProyecto).toBeNull();
    });

    it('trae el valor cuando el filtro deja un unico proyecto con avance cargado', () => {
      const { kpis } = resumenSemanal(r, filtro({ itemIds: ['p1'] }), OBJETIVO);
      expect(kpis.eficienciaProyecto).toBeCloseTo((1000 / 900) * 100);
    });

    it('es null si el unico proyecto filtrado todavia no tiene avance cargado', () => {
      const { kpis } = resumenSemanal(r, filtro({ itemIds: ['p2'] }), OBJETIVO);
      expect(kpis.eficienciaProyecto).toBeNull();
    });
  });
});

describe('separacion de horas de cotizacion (vista 20.3)', () => {
  it('las horas de cotizacion se cuentan aparte de las de proyectos', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1')],
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cot', numeroPresupuesto: null, cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 4500, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          estado: 'Activo', observaciones: null, proyectoConvertidoId: null,
        },
      ],
    });
    const r = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const s = resumenSemanal(r, FILTRO_VACIO, OBJETIVO).semanas[0]!;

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

  it('un proyecto sin subárea tiene su opción "sin subarea" aunque todas las personas del área tengan una', () => {
    // Caso real: en Simulacion todas las personas tienen subárea, pero hay proyectos sin subárea.
    const d = datos({
      colaboradores: [colaborador('juan', { subarea: 'Procesos' })],
      proyectos: [proyecto('con', { subarea: 'Procesos' }), proyecto('sin', { subarea: null })],
    });
    const opciones = opcionesDeFiltro(calcularModoReal(d, OPCIONES));
    const sinSubarea = opciones.subareas.find((s) => s.valor === claveSubarea('Simulacion', null));
    expect(sinSubarea).toBeDefined();
    expect(sinSubarea!.etiqueta).toContain('Simulacion');
    // Y filtrando por esa opción aparece el proyecto sin subárea, y solo ese.
    const filas = detalleProyectos(
      calcularModoReal(d, OPCIONES),
      filtro({ subareas: [claveSubarea('Simulacion', null)], desde: null, hasta: null }),
    );
    expect(filas.map((f) => f.id)).toEqual(['sin']);
  });

  it('no repite la opción "sin subarea" si ya existe por una persona sin subárea', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { subarea: null })],
      proyectos: [proyecto('sin', { subarea: null })],
    });
    const opciones = opcionesDeFiltro(calcularModoReal(d, OPCIONES));
    expect(opciones.subareas.filter((s) => s.valor === claveSubarea('Simulacion', null))).toHaveLength(1);
  });
});

// ===========================================================================
// Detalle por proyecto (vista 20.2)
// ===========================================================================

describe('detalleProyectos: traduce sin recalcular (seccion 24.5)', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('ana', { area: 'Diseño', subarea: null })],
    proyectos: [
      proyecto('p1', { horasPresupuestadas: 45, fechaDeadline: '2026-01-06' }), // martes: no llega
      proyecto('term', { horasPresupuestadas: 45, fechaFinReal: '2026-01-09' }),
      proyecto('deDiseño', { area: 'Diseño', subarea: null, horasPresupuestadas: 45 }),
    ],
    asignaciones: [
      asignacion('a1', 'juan', 'p1', null),
      asignacion('a3', 'ana', 'deDiseño', null),
    ],
  });

  it('cada fila es exactamente lo que ya calculo el motor, sin tocar los numeros', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = detalleProyectos(r, FILTRO_VACIO);
    const item = r.items.find((i) => i.id === 'p1')!;
    const fila = filas.find((f) => f.id === 'p1')!;

    expect(fila.horasAsignadas).toBe(item.horasAsignadas);
    expect(fila.fechaFinEstimada).toBe(item.fechaFinEstimada);
    expect(fila.cumpleDeadline).toBe(item.cumpleDeadline);
    expect(fila.semanasAtraso).toBe(item.semanasAtraso);
    expect(fila.horasFaltantesParaDeadline).toBe(item.horasFaltantesParaDeadline);
    expect(fila.cumpleDeadline).toBe(false); // deadline martes, termina viernes
  });

  it('asigna el estado correcto: en curso, terminado o cotizacion', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = detalleProyectos(r, FILTRO_VACIO);
    expect(filas.find((f) => f.id === 'p1')!.estado).toBe('en curso');
    expect(filas.find((f) => f.id === 'term')!.estado).toBe('terminado');
  });

  it('un proyecto pausado (D32) tiene estado "pausado", distinto de "en curso" (a pedido del usuario)', () => {
    const conPausa = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('pausado', { pausas: [{ id: 'pa1', desde: W1, hasta: null }] }),
        proyecto('activo'),
      ],
    });
    const r = calcularModoReal(conPausa, OPCIONES);
    const filas = detalleProyectos(r, FILTRO_VACIO);
    expect(filas.find((f) => f.id === 'pausado')!.estado).toBe('pausado');
    expect(filas.find((f) => f.id === 'activo')!.estado).toBe('en curso');

    const soloPausados = detalleProyectos(r, filtro({ estados: ['pausado'] }));
    expect(soloPausados.map((f) => f.id)).toEqual(['pausado']);
  });

  it('filtra por area/subarea y por estado, igual que el resumen semanal', () => {
    const r = calcularModoReal(d, OPCIONES);
    const soloDiseño = detalleProyectos(r, filtro({ areas: ['Diseño'] }));
    expect(soloDiseño.map((f) => f.id)).toEqual(['deDiseño']);

    const soloTerminados = detalleProyectos(r, filtro({ estados: ['terminado'] }));
    expect(soloTerminados.map((f) => f.id)).toEqual(['term']);
  });

  it('filtra por proyecto individual', () => {
    const r = calcularModoReal(d, OPCIONES);
    const uno = detalleProyectos(r, filtro({ itemIds: ['p1'] }));
    expect(uno.map((f) => f.id)).toEqual(['p1']);
  });

  it('incluye las cotizaciones incorporadas, distinguidas por estado', () => {
    const conCotizacion = datos({
      ...d,
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cot', numeroPresupuesto: null, cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 100, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          estado: 'Activo', observaciones: null, proyectoConvertidoId: null,
        },
      ],
    });
    const r = calcularConCotizaciones(conCotizacion, ['c1'], OPCIONES);
    const filas = detalleProyectos(r, FILTRO_VACIO);
    expect(filas.find((f) => f.id === 'c1')!.estado).toBe('cotizacion');
  });

  it('filtra por periodo, segun la fecha de inicio del proyecto', () => {
    const conVarios = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('viejo', { fechaInicio: '2025-12-01' }),
        proyecto('nuevo', { fechaInicio: '2026-02-02' }),
      ],
    });
    const filas = detalleProyectos(
      calcularModoReal(conVarios, OPCIONES),
      filtro({ desde: '2026-01-01', hasta: '2026-03-01' }),
    );
    expect(filas.map((f) => f.id)).toEqual(['nuevo']);
  });

  it('si se elige un proyecto puntual, el recorte por periodo se ignora (a pedido del usuario)', () => {
    // "viejo" arranca bien afuera del rango Desde/Hasta: sin este comportamiento daria
    // "0 resultados" pese a haberlo elegido a mano en el filtro de Proyecto.
    const conVarios = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('viejo', { fechaInicio: '2025-12-01' }),
        proyecto('nuevo', { fechaInicio: '2026-02-02' }),
      ],
    });
    const filas = detalleProyectos(
      calcularModoReal(conVarios, OPCIONES),
      filtro({ itemIds: ['viejo'], desde: '2026-01-01', hasta: '2026-03-01' }),
    );
    expect(filas.map((f) => f.id)).toEqual(['viejo']);
  });

  it('ordena por fecha de inicio', () => {
    const conVarios = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('tarde', { fechaInicio: '2026-02-02' }),
        proyecto('temprano', { fechaInicio: '2026-01-05' }),
      ],
    });
    const filas = detalleProyectos(calcularModoReal(conVarios, OPCIONES), FILTRO_VACIO);
    expect(filas.map((f) => f.id)).toEqual(['temprano', 'tarde']);
  });

  it('expone horas presupuestadas/consumidas/avance y calcula finales estimadas y eficiencia', () => {
    const conAvance = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 1000, porcentajeAvance: 50, horasConsumidas: 450 }),
        proyecto('p2', { horasPresupuestadas: 800 }), // sin avance cargado todavia
      ],
    });
    const filas = detalleProyectos(calcularModoReal(conAvance, OPCIONES), FILTRO_VACIO);

    const f1 = filas.find((f) => f.id === 'p1')!;
    expect(f1.horasPresupuestadas).toBe(1000);
    expect(f1.porcentajeAvance).toBe(50);
    expect(f1.horasConsumidas).toBe(450);
    expect(f1.horasFinalesEstimadas).toBe(900); // 450 * 100 / 50
    expect(f1.eficiencia).toBeCloseTo((1000 / 900) * 100);

    const f2 = filas.find((f) => f.id === 'p2')!;
    expect(f2.horasPresupuestadas).toBe(800);
    expect(f2.porcentajeAvance).toBeNull();
    expect(f2.horasConsumidas).toBeNull();
    expect(f2.horasFinalesEstimadas).toBeNull();
    expect(f2.eficiencia).toBeNull();
  });
});

describe('horasFinalesEstimadas: hs consumidas * 100 / % avance', () => {
  it('calcula el proyectado cuando hay avance y consumo cargados', () => {
    expect(horasFinalesEstimadas({ horasConsumidas: 450, porcentajeAvance: 50 })).toBe(900);
  });

  it('devuelve null si falta el porcentaje de avance', () => {
    expect(horasFinalesEstimadas({ horasConsumidas: 450, porcentajeAvance: null })).toBeNull();
  });

  it('devuelve null si faltan las horas consumidas', () => {
    expect(horasFinalesEstimadas({ horasConsumidas: null, porcentajeAvance: 50 })).toBeNull();
  });

  it('devuelve null si el porcentaje de avance es cero o negativo (evita dividir por cero)', () => {
    expect(horasFinalesEstimadas({ horasConsumidas: 450, porcentajeAvance: 0 })).toBeNull();
    expect(horasFinalesEstimadas({ horasConsumidas: 450, porcentajeAvance: -10 })).toBeNull();
  });
});

describe('eficienciaProyecto: hs presupuestadas / hs finales estimadas * 100', () => {
  it('calcula la eficiencia cuando hay presupuesto y avance cargados', () => {
    const eficiencia = eficienciaProyecto({ horasPresupuestadas: 1000, horasConsumidas: 450, porcentajeAvance: 50 });
    expect(eficiencia).toBeCloseTo((1000 / 900) * 100);
  });

  it('devuelve null si no hay horas presupuestadas', () => {
    expect(
      eficienciaProyecto({ horasPresupuestadas: null, horasConsumidas: 450, porcentajeAvance: 50 }),
    ).toBeNull();
  });

  it('devuelve null si todavia no hay avance cargado (horas finales estimadas indefinidas)', () => {
    expect(
      eficienciaProyecto({ horasPresupuestadas: 1000, horasConsumidas: null, porcentajeAvance: null }),
    ).toBeNull();
  });
});

// ===========================================================================
// Tabla del factor estacional, auditable (seccion 9 y 20.2)
// ===========================================================================

describe('tablaFactoresEstacionales: expone lo que calculo el motor, filtrado', () => {
  it('devuelve los mismos factores que resultado.factoresEstacionales, sin recalcular', () => {
    const d = datos({
      colaboradores: [colaborador('juan', { fechaAlta: '2025-01-06' })],
    });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const tabla = tablaFactoresEstacionales(r, FILTRO_VACIO);
    // Excluye la fila agregada de toda la empresa: esa vive en el pivot del resumen
    // trimestral (20.5), no en esta lista por Area/Subarea.
    const sinTotalEmpresa = r.factoresEstacionales.filter((f) => !f.esTotalEmpresa);
    expect(tabla.length).toBe(sinTotalEmpresa.length);
    expect(tabla.every((f) => !f.esTotalEmpresa)).toBe(true);
    expect(tabla.length).toBeGreaterThan(0);
  });

  it('filtra por area/subarea', () => {
    const d = datos({
      colaboradores: [
        colaborador('juan', { subarea: 'Procesos', fechaAlta: '2025-01-06' }),
        colaborador('ana', { area: 'Diseño', subarea: null, fechaAlta: '2025-01-06' }),
      ],
    });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });

    const soloDiseño = tablaFactoresEstacionales(r, filtro({ areas: ['Diseño'] }));
    expect(soloDiseño.every((f) => f.area === 'Diseño')).toBe(true);
    expect(soloDiseño.length).toBeGreaterThan(0);

    const soloProcesos = tablaFactoresEstacionales(
      r,
      filtro({ subareas: [claveSubarea('Simulacion', 'Procesos')] }),
    );
    expect(soloProcesos.every((f) => f.area === 'Simulacion' && f.subarea === 'Procesos')).toBe(true);
  });

  it('ordena por area, subarea y trimestre', () => {
    const d = datos({
      colaboradores: [
        colaborador('juan', { area: 'Diseño', subarea: null, fechaAlta: '2025-01-06' }),
        colaborador('ana', { area: 'Simulacion', subarea: 'Procesos', fechaAlta: '2025-01-06' }),
      ],
    });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const tabla = tablaFactoresEstacionales(r, FILTRO_VACIO);
    const areas = tabla.map((f) => f.area);
    expect(areas).toEqual([...areas].sort((a, b) => a.localeCompare(b, 'es')));
  });
});

// ===========================================================================
// Resumen trimestral (vista 20.5)
// ===========================================================================

describe('resumenTrimestral: agrupa por trimestre lo que ya calculo el motor', () => {
  const d = datos({
    colaboradores: [colaborador('juan')],
    proyectos: [proyecto('p1', { horasPresupuestadas: 100000 })], // nunca se agota: siempre ocupa el pool
  });
  const OPCIONES_LARGAS = { hoy: W1, horizonteSemanas: 20 }; // cruza de T2 a T3 (fiscal)

  it('la suma de los trimestres reconstruye el total del agregado semanal del motor', () => {
    const r = calcularModoReal(d, OPCIONES_LARGAS);
    const resumen = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE);

    const capacidadTotalMotor = r.agregadoPorSemana.reduce((t, s) => t + s.capacidadTotal, 0);
    const ocupadasTotalMotor = r.agregadoPorSemana.reduce((t, s) => t + s.horasOcupadas, 0);
    const capacidadTotalTrimestres = resumen.trimestres.reduce((t, f) => t + f.capacidadTotal, 0);
    const ocupadasTotalTrimestres = resumen.trimestres.reduce((t, f) => t + f.horasOcupadas, 0);

    expect(capacidadTotalTrimestres).toBeCloseTo(capacidadTotalMotor, 6);
    expect(ocupadasTotalTrimestres).toBeCloseTo(ocupadasTotalMotor, 6);
  });

  it('marca exactamente un trimestre como el actual', () => {
    const r = calcularModoReal(d, OPCIONES_LARGAS);
    const resumen = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE);
    expect(resumen.trimestres.filter((t) => t.esActual)).toHaveLength(1);
    expect(resumen.numeroTrimestreActual).toBe(2); // W1 = 2026-01-05, T2 fiscal (dic-ene-feb)
  });

  it('horasLibres nunca es negativa, aunque la ocupacion supere la capacidad de un trimestre parcial', () => {
    const r = calcularModoReal(d, OPCIONES_LARGAS);
    const resumen = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE);
    expect(resumen.trimestres.every((t) => t.horasLibres >= 0)).toBe(true);
    expect(resumen.trimestres.every((t) => t.horasLibres === Math.max(0, t.capacidadTotal - t.horasOcupadas))).toBe(
      true,
    );
  });

  it('filtrar por area reduce la capacidad total sin perder la coherencia', () => {
    const r = calcularModoReal(d, OPCIONES_LARGAS);
    const total = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE);
    const filtrado = resumenTrimestral(r, filtro({ areas: ['Area inexistente'] }), OBJETIVO_TRIMESTRE);
    expect(filtrado.trimestres.every((t) => t.capacidadTotal === 0)).toBe(true);
    expect(total.trimestres.some((t) => t.capacidadTotal > 0)).toBe(true);
  });

  it('respeta el recorte Desde/Hasta', () => {
    const r = calcularModoReal(d, OPCIONES_LARGAS);
    const acotado = resumenTrimestral(r, filtro({ desde: W1, hasta: '2026-01-19' }), OBJETIVO_TRIMESTRE);
    // Solo semanas de enero: un unico trimestre (T2 fiscal, dic-ene-feb).
    expect(acotado.trimestres).toHaveLength(1);
    expect(acotado.trimestres[0]!.numeroTrimestre).toBe(2);
  });
});

describe('el objetivo de ocupacion del trimestre se calcula sobre la capacidad base de lo filtrado (D55)', () => {
  const d = datos({
    colaboradores: [
      colaborador('juan', { subarea: 'Procesos' }),
      colaborador('ana', { subarea: 'Analisis' }),
      colaborador('luz', { area: 'Diseño', subarea: null }),
    ],
    proyectos: [proyecto('p1', { horasPresupuestadas: 100000 })],
  });

  it('sin filtro es el porcentaje por la capacidad base (3 personas de 45 h) de las semanas de cada trimestre', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE);
    expect(resumen.objetivoOcupacion).toBe(OBJETIVO_TRIMESTRE);
    for (const t of resumen.trimestres) expect(t.objetivoHoras).toBeCloseTo(0.8 * 135 * t.semanas, 6);
  });

  it('filtrando un area, el objetivo es el porcentaje de la capacidad base de esa area', () => {
    const r = calcularModoReal(d, OPCIONES);
    const soloDiseño = resumenTrimestral(r, filtro({ areas: ['Diseño'] }), OBJETIVO_TRIMESTRE);
    // Diseño (Luz) aporta 45 h base por semana, un tercio de la capacidad base de la empresa.
    expect(soloDiseño.trimestres.every((t) => t.objetivoHoras > 0)).toBe(true);
    for (const t of soloDiseño.trimestres) expect(t.objetivoHoras).toBeCloseTo(0.8 * 45 * t.semanas, 6);
  });

  it('la suma de los objetivos de las areas reconstruye el del total', () => {
    const r = calcularModoReal(d, OPCIONES);
    const total = resumenTrimestral(r, FILTRO_VACIO, OBJETIVO_TRIMESTRE).trimestres;
    const areas = opcionesDeFiltro(r).areas.map((a) => a.valor);
    const porArea = areas.map((area) => resumenTrimestral(r, filtro({ areas: [area] }), OBJETIVO_TRIMESTRE).trimestres);
    for (const t of total) {
      const suma = porArea.reduce((s, x) => s + (x.find((y) => y.clave === t.clave)?.objetivoHoras ?? 0), 0);
      expect(suma).toBeCloseTo(t.objetivoHoras, 6);
    }
  });

  it('un objetivo de 0 lo desactiva sin romper nada', () => {
    const r = calcularModoReal(d, OPCIONES);
    const resumen = resumenTrimestral(r, FILTRO_VACIO, 0);
    expect(resumen.trimestres.every((t) => t.objetivoHoras === 0)).toBe(true);
  });
});

describe('pivotFactorEstacionalPorArea: matriz Area x Trimestre (a pedido del usuario)', () => {
  it('una fila por Area (nivel agregado, sin desglose por subarea) mas la fila de toda la empresa', () => {
    const d = datos({
      colaboradores: [
        colaborador('juan', { subarea: 'Procesos', fechaAlta: '2025-01-06' }),
        colaborador('ana', { area: 'Diseño', subarea: null, fechaAlta: '2025-01-06' }),
      ],
    });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const pivot = pivotFactorEstacionalPorArea(r);

    const areas = pivot.map((f) => f.area);
    expect(areas).toContain('Simulacion');
    expect(areas).toContain('Diseño');
    expect(areas).toContain('Total empresa');
    // Nunca expone una fila a nivel subarea en este pivot.
    expect(pivot.some((f) => f.area === 'Procesos')).toBe(false);
  });

  it('la fila de toda la empresa queda siempre al final', () => {
    const d = datos({ colaboradores: [colaborador('juan', { fechaAlta: '2025-01-06' })] });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const pivot = pivotFactorEstacionalPorArea(r);
    expect(pivot[pivot.length - 1]!.esTotalEmpresa).toBe(true);
    expect(pivot.slice(0, -1).every((f) => !f.esTotalEmpresa)).toBe(true);
  });

  it('los valores del pivot coinciden con los factores que calculo el motor', () => {
    const d = datos({ colaboradores: [colaborador('juan', { fechaAlta: '2025-01-06' })] });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const pivot = pivotFactorEstacionalPorArea(r);
    const filaSimulacion = pivot.find((f) => f.area === 'Simulacion')!;
    // Enero cae en T2 fiscal (dic-ene-feb): es el trimestre con historia acá.
    const factorDirecto = r.factoresEstacionales.find(
      (f) => f.area === 'Simulacion' && f.subarea === null && f.numeroTrimestre === 2,
    )!;
    expect(filaSimulacion.porTrimestre[2]).toBeCloseTo(factorDirecto.factor, 10);
  });

  it('un trimestre sin historia todavia no aparece con un valor inventado (ni 0 ni 100 falso)', () => {
    const d = datos({ colaboradores: [colaborador('juan', { fechaAlta: '2025-01-06' })] });
    const r = calcularModoReal(d, { hoy: '2025-06-01', horizonteSemanas: 4 });
    const pivot = pivotFactorEstacionalPorArea(r);
    const fila = pivot.find((f) => f.area === 'Simulacion')!;
    // El colaborador arranca en enero (T2 fiscal) y "hoy" es junio: nunca hubo una
    // semana transcurrida de T1 fiscal (set-oct-nov). La pantalla (formatoFactor)
    // trata ese caso igual que null, mostrando "—".
    expect(fila.porTrimestre[1]).toBeUndefined();
    expect(fila.porTrimestre[2]).not.toBeUndefined();
  });
});

// ===========================================================================
// Gantt por colaborador (vista 20.4)
// ===========================================================================

function filtroGantt(over: Partial<FiltroGantt> = {}): FiltroGantt {
  return { ...FILTRO_GANTT_VACIO, ...over };
}

describe('estadoGantt: las cuatro categorias del tablero de referencia', () => {
  it('terminado cuando el proyecto ya tiene fecha de fin real, sin importar el deadline', () => {
    expect(estadoGantt({ fechaFinReal: '2026-01-09', cumpleDeadline: false })).toBe('terminado');
    expect(estadoGantt({ fechaFinReal: '2026-01-09', cumpleDeadline: null })).toBe('terminado');
  });

  it('en curso - en plazo cuando esta en curso y cumple el deadline', () => {
    expect(estadoGantt({ fechaFinReal: null, cumpleDeadline: true })).toBe('en curso - en plazo');
  });

  it('en curso - atrasado cuando esta en curso y no cumple el deadline', () => {
    expect(estadoGantt({ fechaFinReal: null, cumpleDeadline: false })).toBe('en curso - atrasado');
  });

  it('en curso, sin mas, cuando no hay deadline cargado con que juzgarlo', () => {
    expect(estadoGantt({ fechaFinReal: null, cumpleDeadline: null })).toBe('en curso');
  });
});

describe('filasGantt: una fila por asignacion directa, con las fechas que ya calculo el motor', () => {
  const d = datos({
    colaboradores: [
      colaborador('juan'),
      colaborador('ana', { area: 'Diseño', subarea: null }),
    ],
    proyectos: [
      proyecto('p1', { fechaDeadline: '2026-03-31' }),
      proyecto('term', { fechaFinReal: '2026-01-09' }),
    ],
    asignaciones: [
      asignacion('a1', 'juan', 'p1', null),
      asignacion('a2', 'ana', 'term', null),
    ],
  });

  it('genera una fila por cada asignacion directa a un proyecto real', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    expect(filas).toHaveLength(2);
    expect(filas.map((f) => f.nombre).sort()).toEqual(['p1', 'term']);
  });

  it('la barra del proyecto terminado usa la fecha real; el estado es "terminado"', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    const fila = filas.find((f) => f.nombre === 'term')!;
    expect(fila.fechaFin).toBe('2026-01-09');
    expect(fila.estado).toBe('terminado');
  });

  it('la fecha de inicio de la barra es la mas tardia entre la asignacion y el proyecto (H-GANTT)', () => {
    const proyectoArrancaDespues = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { fechaInicio: '2026-01-19' })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)], // fechaDesde: W1 = '2026-01-05'
    });
    const r1 = filasGantt(proyectoArrancaDespues, calcularModoReal(proyectoArrancaDespues, OPCIONES), FILTRO_GANTT_VACIO);
    expect(r1[0]!.fechaInicio).toBe('2026-01-19'); // el proyecto arranca despues: la barra no empieza antes

    const asignacionArrancaDespues = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { fechaInicio: W1 })],
      asignaciones: [{ ...asignacion('a1', 'juan', 'p1', null), fechaDesde: '2026-01-19' }],
    });
    const r2 = filasGantt(asignacionArrancaDespues, calcularModoReal(asignacionArrancaDespues, OPCIONES), FILTRO_GANTT_VACIO);
    expect(r2[0]!.fechaInicio).toBe('2026-01-19'); // la asignacion arranca despues: la barra empieza cuando ella empieza
  });

  it('no incluye asignaciones de cotizacion: el Gantt muestra proyectos reales', () => {
    const conCotizacion = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1')],
      cotizaciones: [
        {
          id: 'c1', nombre: 'Cot', numeroPresupuesto: null, cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 100, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          estado: 'Activo', observaciones: null, proyectoConvertidoId: null,
        },
      ],
      asignacionesCotizacion: [
        {
          id: 'ac1', colaboradorId: 'juan', proyectoId: null, cotizacionId: 'c1',
          fechaDesde: W1, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.5, horasAsignadas: null,
        },
      ],
    });
    const r = calcularConCotizaciones(conCotizacion, ['c1'], OPCIONES);
    const filas = filasGantt(conCotizacion, r, FILTRO_GANTT_VACIO);
    expect(filas).toHaveLength(0);
  });

  it('filtra por area/subarea', () => {
    const r = calcularModoReal(d, OPCIONES);
    const soloDiseño = filasGantt(d, r, filtroGantt({ areas: ['Diseño'] }));
    expect(soloDiseño.map((f) => f.colaborador)).toEqual(['ana']);
  });

  it('filtra por colaborador (seleccion multiple)', () => {
    const r = calcularModoReal(d, OPCIONES);
    const soloJuan = filasGantt(d, r, filtroGantt({ colaboradorIds: ['juan'] }));
    expect(soloJuan.map((f) => f.colaborador)).toEqual(['juan']);
  });

  it('ordena por colaborador y luego por fecha de inicio', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    const nombres = filas.map((f) => f.colaborador);
    expect(nombres).toEqual([...nombres].sort((a, b) => a.localeCompare(b, 'es')));
  });

  it('nunca deja una fecha de fin sin calcular: siempre hay una fecha valida', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    expect(filas.every((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.fechaFin))).toBe(true);
  });

  it('respeta la fecha_hasta propia de la asignacion, aunque el proyecto siga despues con otra (D18)', () => {
    // Bug real encontrado en validacion: una persona puede tener dos asignaciones al
    // mismo proyecto en momentos distintos (una fase de baja prioridad, cortada, y
    // despues una exclusiva). Cada tramo tiene que cerrar donde realmente cerro esa
    // asignacion, no donde el motor estima que termina el proyecto en general.
    const conDosTramos = datos({
      colaboradores: [colaborador('juan')],
      // Nunca agota sus horas en el horizonte: fechaFinReal y fechaFinEstimada quedan
      // null, para forzar que la fecha de fin de cada tramo salga de otro lado.
      proyectos: [proyecto('p1', { horasPresupuestadas: 999_999, fechaDeadline: '2026-06-01' })],
      asignaciones: [
        { ...asignacion('a1', 'juan', 'p1', 0.01), fechaHasta: '2026-02-02' },
        { ...asignacion('a2', 'juan', 'p1', null), fechaDesde: '2026-02-09' },
      ],
    });
    const r = calcularModoReal(conDosTramos, { hoy: W1, horizonteSemanas: 26 });
    const filas = filasGantt(conDosTramos, r, FILTRO_GANTT_VACIO).sort((a, b) =>
      a.fechaInicio.localeCompare(b.fechaInicio),
    );
    expect(filas).toHaveLength(2);
    expect(filas[0]!.fechaFin).toBe('2026-02-02'); // el corte propio del primer tramo
    expect(filas[1]!.fechaFin).toBe('2026-06-01'); // sin corte propio: cae al deadline del item
  });

  it('incluye las pausas del proyecto (D32), recortadas a la ventana de la barra', () => {
    const conPausaCerrada = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', {
          fechaFinReal: '2026-03-01',
          pausas: [{ id: 'pa1', desde: '2026-01-12', hasta: '2026-01-26' }],
        }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(conPausaCerrada, OPCIONES);
    const filas = filasGantt(conPausaCerrada, r, FILTRO_GANTT_VACIO);
    expect(filas[0]!.pausas).toEqual([{ desde: '2026-01-12', hasta: '2026-01-26' }]);
  });

  it('una pausa todavia activa (sin reanudar) se recorta hasta el fin de la barra', () => {
    const conPausaAbierta = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('p1', {
          fechaFinReal: '2026-03-01',
          pausas: [{ id: 'pa1', desde: '2026-01-12', hasta: null }],
        }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(conPausaAbierta, OPCIONES);
    const filas = filasGantt(conPausaAbierta, r, FILTRO_GANTT_VACIO);
    expect(filas[0]!.pausas).toEqual([{ desde: '2026-01-12', hasta: '2026-03-01' }]);
  });

  it('sin pausas, la lista viene vacia', () => {
    const r = calcularModoReal(d, OPCIONES);
    const filas = filasGantt(d, r, FILTRO_GANTT_VACIO);
    expect(filas.every((f) => f.pausas.length === 0)).toBe(true);
  });
});

describe('proyectosSoloPool: quien le aporta al pool que cubre un item sin asignacion directa', () => {
  it('lista los items soloPool con quien les aporta horas al pool esta semana', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const resultado = proyectosSoloPool(r, FILTRO_GANTT_VACIO);
    expect(resultado).toHaveLength(1);
    expect(resultado[0]!.itemId).toBe('p1');
    expect(resultado[0]!.contribuyentes.map((c) => c.colaborador)).toEqual(['juan']);
    expect(resultado[0]!.contribuyentes[0]!.horas).toBeGreaterThan(0);
    expect(resultado[0]!.proyectos).toEqual([]);
  });

  it('un item con alguna asignacion directa en el horizonte no aparece (no es soloPool)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 999_999 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', 0.1)],
    });
    const r = calcularModoReal(d, OPCIONES);
    const resultado = proyectosSoloPool(r, FILTRO_GANTT_VACIO);
    expect(resultado.find((p) => p.itemId === 'p1')).toBeUndefined();
  });

  it('dos items sin asignacion directa que comparten pool se listan entre si como "proyectos"', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1'), proyecto('p2')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const resultado = proyectosSoloPool(r, FILTRO_GANTT_VACIO);
    expect(resultado).toHaveLength(2);
    const p1 = resultado.find((p) => p.itemId === 'p1')!;
    expect(p1.proyectos.map((x) => x.itemId)).toEqual(['p2']);
  });

  it('filtra por area/subarea igual que el resto del Gantt', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana', { area: 'Diseño', subarea: null })],
      proyectos: [proyecto('p1'), proyecto('p2', { area: 'Diseño', subarea: null })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const soloDiseño = proyectosSoloPool(r, filtroGantt({ areas: ['Diseño'] }));
    expect(soloDiseño.map((p) => p.itemId)).toEqual(['p2']);
  });
});

// ===========================================================================
// Dashboard de Cotizaciones (pestaña separada, secciones 11, 12, 14 y 20.3)
// ===========================================================================

describe('filasCotizaciones: cotizaciones disponibles para incorporar (seccion 14)', () => {
  it('no incluye una cotizacion ya convertida en proyecto', () => {
    const d = datos({ cotizaciones: [cotizacion('c1', { proyectoConvertidoId: 'p9' })] });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    expect(filasCotizaciones(d, r, [], FILTRO_VACIO)).toHaveLength(0);
  });

  it('una cotizacion no seleccionada no trae campos calculados: no forma parte de ningun escenario', () => {
    const d = datos({ cotizaciones: [cotizacion('c1')] });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const [fila] = filasCotizaciones(d, r, [], FILTRO_VACIO);
    expect(fila!.seleccionada).toBe(false);
    expect(fila!.fechaFinEstimada).toBeNull();
    expect(fila!.horasAsignadas).toBeNull();
    expect(fila!.cumpleDeadline).toBeNull();
  });

  it('una cotizacion seleccionada trae exactamente lo que calculo el motor al incorporarla', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [cotizacion('c1', { horasTotales: 100 })],
    });
    const r = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const [fila] = filasCotizaciones(d, r, ['c1'], FILTRO_VACIO);
    const item = r.items.find((i) => i.id === 'c1')!;
    expect(fila!.seleccionada).toBe(true);
    expect(fila!.horasAsignadas).toBe(item.horasAsignadas);
    expect(fila!.fechaFinEstimada).toBe(item.fechaFinEstimada);
  });

  it('una cotización tildada se queda en el listado aunque el filtro la deje afuera, marcada como fuera del filtro', () => {
    const d = datos({
      cotizaciones: [
        cotizacion('sim', { area: 'Simulacion', subarea: 'Procesos' }),
        cotizacion('diseño', { area: 'Diseño', subarea: null }),
      ],
    });
    const r = calcularConCotizaciones(d, ['diseño'], OPCIONES);
    const filas = filasCotizaciones(d, r, ['diseño'], { ...FILTRO_VACIO, areas: ['Simulacion'] });
    expect(filas.map((f) => f.id).sort()).toEqual(['diseño', 'sim']);
    expect(filas.find((f) => f.id === 'diseño')).toMatchObject({ seleccionada: true, fueraDelFiltro: true });
    expect(filas.find((f) => f.id === 'sim')).toMatchObject({ seleccionada: false, fueraDelFiltro: false });
  });

  it('una cotización tildada fuera del período sigue en el listado; destildada vuelve a quedar afuera', () => {
    const d = datos({
      cotizaciones: [cotizacion('tarde', { fechaInicio: '2026-06-01' }), cotizacion('temprano', { fechaInicio: W1 })],
    });
    const hasta = { ...FILTRO_VACIO, hasta: '2026-02-01' };
    const tildada = filasCotizaciones(d, calcularConCotizaciones(d, ['tarde'], OPCIONES), ['tarde'], hasta);
    expect(tildada.map((f) => f.id).sort()).toEqual(['tarde', 'temprano']);
    const destildada = filasCotizaciones(d, calcularConCotizaciones(d, [], OPCIONES), [], hasta);
    expect(destildada.map((f) => f.id)).toEqual(['temprano']);
  });

  it('ordena por fecha de inicio', () => {
    const d = datos({
      cotizaciones: [cotizacion('tarde', { fechaInicio: '2026-03-01' }), cotizacion('temprano', { fechaInicio: W1 })],
    });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    expect(filasCotizaciones(d, r, [], FILTRO_VACIO).map((f) => f.id)).toEqual(['temprano', 'tarde']);
  });

  it('BUG (corregido): el filtro de Area/Subarea si filtra la lista, en vez de ignorarlo', () => {
    const d = datos({
      cotizaciones: [
        cotizacion('sim', { area: 'Simulacion', subarea: 'Procesos' }),
        cotizacion('diseño', { area: 'Diseño', subarea: null }),
      ],
    });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const soloSimulacion = filasCotizaciones(d, r, [], { ...FILTRO_VACIO, areas: ['Simulacion'] });
    expect(soloSimulacion.map((f) => f.id)).toEqual(['sim']);
  });

  it('BUG (corregido): el filtro de periodo (Desde/Hasta) si filtra la lista, en vez de ignorarlo', () => {
    const d = datos({
      cotizaciones: [
        cotizacion('temprano', { fechaInicio: W1 }),
        cotizacion('tarde', { fechaInicio: '2026-03-01' }),
      ],
    });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const soloDesdeFebrero = filasCotizaciones(d, r, [], { ...FILTRO_VACIO, desde: '2026-02-01' });
    expect(soloDesdeFebrero.map((f) => f.id)).toEqual(['tarde']);
  });

  it('solo lista las Activas: las Inactivas y las Proyecto en curso quedan fuera (historial en Datos)', () => {
    const d = datos({
      cotizaciones: [
        cotizacion('activa'),
        cotizacion('inactiva', { estado: 'Inactivo' }),
        cotizacion('en-curso', { estado: 'Proyecto en curso' }),
        cotizacion('convertida', { estado: 'Proyecto en curso', proyectoConvertidoId: 'p1' }),
      ],
    });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    expect(filasCotizaciones(d, r, [], FILTRO_VACIO).map((f) => f.id)).toEqual(['activa']);
  });

  it('una Inactiva tildada no se incorpora a la lista ni queda como seleccionada', () => {
    const d = datos({ cotizaciones: [cotizacion('activa'), cotizacion('inactiva', { estado: 'Inactivo' })] });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const filas = filasCotizaciones(d, r, ['inactiva'], FILTRO_VACIO);
    expect(filas.map((f) => f.id)).toEqual(['activa']);
    expect(filas[0]?.seleccionada).toBe(false);
  });

  it('trae el ID de HubSpot y la fecha cotizada tal cual estan cargados, o null si no hay', () => {
    const d = datos({
      cotizaciones: [
        cotizacion('con-datos', { idHubspot: '555', fechaCotizada: '2025-12-30' }),
        cotizacion('sin-datos', { fechaInicio: '2026-02-02' }),
      ],
    });
    const r = calcularConCotizaciones(d, [], OPCIONES);
    const filas = filasCotizaciones(d, r, [], FILTRO_VACIO);
    expect(filas.find((f) => f.id === 'con-datos')).toMatchObject({ idHubspot: '555', fechaCotizada: '2025-12-30' });
    expect(filas.find((f) => f.id === 'sin-datos')).toMatchObject({ idHubspot: null, fechaCotizada: null });
  });

  it('el ID de HubSpot y la fecha cotizada no cambian ningun calculo del motor', () => {
    const base = datos({ cotizaciones: [cotizacion('a')] });
    const conExtras = datos({ cotizaciones: [cotizacion('a', { idHubspot: '9', fechaCotizada: '2020-01-01' })] });
    const r1 = calcularConCotizaciones(base, ['a'], OPCIONES);
    const r2 = calcularConCotizaciones(conExtras, ['a'], OPCIONES);
    expect(r2.items.map((i) => [i.id, i.horasAsignadas, i.fechaFinEstimada])).toEqual(
      r1.items.map((i) => [i.id, i.horasAsignadas, i.fechaFinEstimada]),
    );
  });
});

describe('impactoEnProyectosReales: efecto de incorporar cotizaciones en la fecha de los proyectos (seccion 11)', () => {
  it('un proyecto real se atrasa si una cotizacion nueva compite por el mismo pool', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      // 90 h a 45 h/semana sin competencia = 2 semanas; a la mitad del pool (con la
      // cotizacion) = 4 semanas. Ambos casos caen dentro del horizonte de 6 semanas.
      proyectos: [proyecto('p1', { horasPresupuestadas: 90 })], // sin asignacion directa: vive del pool
      cotizaciones: [cotizacion('c1', { horasTotales: 90 })], // misma area/subarea, tambien del pool
    });
    const sinCotizaciones = calcularModoReal(d, OPCIONES);
    const conCotizaciones = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const [fila] = impactoEnProyectosReales(sinCotizaciones, conCotizaciones);

    expect(fila!.id).toBe('p1');
    expect(fila!.diasDeDiferencia).not.toBeNull();
    expect(fila!.diasDeDiferencia!).toBeGreaterThan(0);
  });

  it('no incluye proyectos ya terminados: no pueden verse afectados por una cotizacion nueva (D20)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('term', { fechaFinReal: '2026-01-09' })],
      cotizaciones: [cotizacion('c1')],
    });
    const sinCotizaciones = calcularModoReal(d, OPCIONES);
    const conCotizaciones = calcularConCotizaciones(d, ['c1'], OPCIONES);
    expect(impactoEnProyectosReales(sinCotizaciones, conCotizaciones)).toHaveLength(0);
  });

  it('la diferencia en dias es null cuando alguna de las dos fechas no llega dentro del horizonte', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 999_999 })], // nunca termina en el horizonte calculado
      cotizaciones: [cotizacion('c1')],
    });
    const sinCotizaciones = calcularModoReal(d, OPCIONES);
    const conCotizaciones = calcularConCotizaciones(d, ['c1'], OPCIONES);
    const [fila] = impactoEnProyectosReales(sinCotizaciones, conCotizaciones);
    expect(fila!.fechaFinEstimadaSinCotizaciones).toBeNull();
    expect(fila!.diasDeDiferencia).toBeNull();
  });
});

