import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal } from './motor';
import { PARAMETROS_INICIALES, type Asignacion, type Colaborador, type DatosModelo, type Proyecto } from './tipos';
import {
  claveSubarea,
  detalleProyectos,
  FILTRO_VACIO,
  opcionesDeFiltro,
  resumenSemanal,
  tablaFactoresEstacionales,
  type FiltroVista,
} from './vistas';

const W1 = '2026-01-05';
const OPCIONES = { hoy: W1, horizonteSemanas: 6 };
const OBJETIVO = 680; // objetivo de horas ocupadas por semana (D22 revisada)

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
    parametros: {
      ...PARAMETROS_INICIALES,
      eficienciaBase: 1,
      kEstacional: 0,
      objetivoHorasSemana: OBJETIVO,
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
// Objetivo de horas por semana (D22 revisada)
// ===========================================================================

describe('objetivo de horas por semana, valor absoluto (D22 revisada)', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    proyectos: [proyecto('p1')],
    asignaciones: [asignacion('a1', 'juan', 'p1', 0.5)],
  });

  it('sin filtro es el valor tipeado tal cual, igual en todas las semanas', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 72);

    expect(resumen.objetivoHorasSemana).toBe(72);
    expect(resumen.objetivoProrrateado).toBe(false);
    for (const s of resumen.semanas) {
      expect(s.objetivoHoras).toBeCloseTo(72, 6);
      expect(s.proporcionFiltrada).toBe(1);
    }
  });

  it('NO se mueve cuando cambia la capacidad de la semana', () => {
    const conVacaciones = datos({
      ...d,
      ausencias: [{ colaboradorId: 'juan', semana: '2026-01-12', horasPorTipo: { vacaciones: 45 }, horasExtra: 0 }],
    });
    const resumen = resumenSemanal(calcularModoReal(conVacaciones, OPCIONES), FILTRO_VACIO, 72);

    const normal = resumen.semanas.find((s) => s.semana === W1)!;
    const conAusencia = resumen.semanas.find((s) => s.semana === '2026-01-12')!;
    expect(normal.capacidadTotal).toBeCloseTo(90, 6);
    expect(conAusencia.capacidadTotal).toBeCloseTo(45, 6);
    // La capacidad baja, pero el objetivo sigue siendo el mismo valor absoluto.
    expect(normal.objetivoHoras).toBeCloseTo(72, 6);
    expect(conAusencia.objetivoHoras).toBeCloseTo(72, 6);
  });

  it('detecta las semanas por debajo del objetivo y cuanto falta', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 72).semanas[0]!;

    // Juan al 50 % aporta 22,5 h. Las otras 67,5 h van al pool, pero p1 tiene
    // asignacion directa y por eso NO participa del reparto del pool (seccion 8).
    expect(s.horasOcupadas).toBeCloseTo(22.5, 6);
    expect(s.horasLibres).toBeCloseTo(67.5, 6);
    expect(s.objetivoHoras).toBeCloseTo(72, 6);
    expect(s.bajoObjetivo).toBe(true);
    expect(s.horasFaltantesParaObjetivo).toBeCloseTo(49.5, 6);
  });

  it('marca que se alcanza el objetivo cuando la ocupacion lo supera', () => {
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 20).semanas[0]!;
    expect(s.horasOcupadas).toBeCloseTo(22.5, 6);
    expect(s.bajoObjetivo).toBe(false);
    expect(s.horasFaltantesParaObjetivo).toBeCloseTo(0, 6);
  });

  it('acumula en los KPIs las horas que faltan en todo el periodo', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, 72);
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
    const s = resumenSemanal(calcularModoReal(d, OPCIONES), FILTRO_VACIO, -100).semanas[0]!;
    expect(s.objetivoHoras).toBe(0);
  });
});

describe('el objetivo se prorratea al filtrar personas (D22 revisada)', () => {
  const d = datos({
    colaboradores: [
      colaborador('juan', { subarea: 'Procesos' }),
      colaborador('ana', { subarea: 'Analisis' }),
      colaborador('luz', { area: 'Diseño', subarea: null }),
    ],
    proyectos: [proyecto('p1')],
  });

  it('filtrando un area, el objetivo baja en proporcion a la capacidad de esa area', () => {
    const r = calcularModoReal(d, OPCIONES);

    const total = resumenSemanal(r, FILTRO_VACIO, 300).semanas[0]!;
    expect(total.capacidadTotal).toBeCloseTo(135, 6); // tres personas de 45 h
    expect(total.objetivoHoras).toBeCloseTo(300, 6);
    expect(total.proporcionFiltrada).toBe(1);

    const soloDiseño = resumenSemanal(r, filtro({ areas: ['Diseño'] }), 300).semanas[0]!;
    expect(soloDiseño.capacidadTotal).toBeCloseTo(45, 6); // solo Luz
    expect(soloDiseño.capacidadSinFiltro).toBeCloseTo(135, 6);
    expect(soloDiseño.proporcionFiltrada).toBeCloseTo(1 / 3, 6);
    expect(soloDiseño.objetivoHoras).toBeCloseTo(100, 6); // 300 x 45/135
  });

  it('filtrando una subarea prorratea sobre esa subarea', () => {
    const s = resumenSemanal(
      calcularModoReal(d, OPCIONES),
      filtro({ subareas: [claveSubarea('Simulacion', 'Procesos')] }),
      300,
    ).semanas[0]!;
    expect(s.capacidadTotal).toBeCloseTo(45, 6);
    expect(s.objetivoHoras).toBeCloseTo(100, 6);
  });

  it('la suma de los objetivos prorrateados de todas las areas reconstruye el total', () => {
    const r = calcularModoReal(d, OPCIONES);
    const areas = opcionesDeFiltro(r).areas.map((a) => a.valor);
    const suma = areas.reduce(
      (t, area) => t + resumenSemanal(r, filtro({ areas: [area] }), 300).semanas[0]!.objetivoHoras,
      0,
    );
    expect(suma).toBeCloseTo(300, 6);
  });

  it('el filtro por proyecto NO prorratea el objetivo: no recorta personas', () => {
    const resumen = resumenSemanal(calcularModoReal(d, OPCIONES), filtro({ itemIds: ['p1'] }), 300);
    expect(resumen.objetivoProrrateado).toBe(false);
    expect(resumen.semanas[0]!.objetivoHoras).toBeCloseTo(300, 6);
  });

  it('un filtro de area sin nadie adentro deja el objetivo en cero, no entero', () => {
    const s = resumenSemanal(
      calcularModoReal(d, OPCIONES),
      filtro({ areas: ['Area inexistente'] }),
      300,
    ).semanas[0]!;
    expect(s.capacidadTotal).toBe(0);
    expect(s.objetivoHoras).toBe(0);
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
      proyectos: [proyecto('p1', { horasTotales: 45 })],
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
      proyectos: [proyecto('p1', { horasTotales: 45 })],
      asignaciones: [asignacion('a1', 'juan', 'p1', null)],
    });
    const r = calcularModoReal(d, OPCIONES);
    // El proyecto ocupa 45 h en la primera semana y nada despues. Con un objetivo de
    // 40 h/semana, solo la primera semana lo alcanza.
    const { kpis, semanas } = resumenSemanal(r, FILTRO_VACIO, 40);
    expect(kpis.semanasBajoObjetivo).toBe(semanas.length - 1);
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
});

// ===========================================================================
// Detalle por proyecto (vista 20.2)
// ===========================================================================

describe('detalleProyectos: traduce sin recalcular (seccion 24.5)', () => {
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('ana', { area: 'Diseño', subarea: null })],
    proyectos: [
      proyecto('p1', { horasTotales: 45, fechaDeadline: '2026-01-06' }), // martes: no llega
      proyecto('term', { horasTotales: 45, fechaFinReal: '2026-01-09' }),
      proyecto('deDiseño', { area: 'Diseño', subarea: null, horasTotales: 45 }),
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
          id: 'c1', nombre: 'Cot', cliente: null, area: 'Simulacion', subarea: 'Procesos',
          horasTotales: 100, fechaInicio: W1, fechaDeadline: null, pesoPrioridad: null,
          probabilidadIngreso: null, estado: 'Cotizada', observaciones: null, proyectoConvertidoId: null,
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
    expect(tabla.length).toBe(r.factoresEstacionales.length);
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
