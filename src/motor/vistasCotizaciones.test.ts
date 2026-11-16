/**
 * Pestaña de Cotizaciones, capa de vistas (secciones 7.2, 12, 16 y 20.3) y factor
 * estacional auditable (secciones 9 y 20.2).
 *
 * Todo lo que prueba esto es aritmética de agrupamiento sobre resultados ya calculados por
 * el motor único (sección 24.5): cada test arma datos chicos, corre el motor real y
 * comprueba que la vista dice lo mismo que el motor, sin un cálculo propio de por medio.
 */

import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal, type ResultadoMotor } from './motor';
import {
  alertasPorColaborador,
  auditoriaFactorEstacional,
  avisosNuevos,
  claveSubarea,
  deficitDeCotizaciones,
  FILTRO_VACIO,
  impactoPorArea,
  impactoPorColaborador,
  periodoDeCotizaciones,
  resumenSemanal,
} from './vistas';
import {
  asignacion,
  asignacionCotizacion,
  ausencia,
  colaborador,
  cotizacion,
  datos,
  proyecto,
  semana,
  W1,
} from './testUtils';
import type { DatosModelo } from './tipos';

const OPC = { hoy: W1, horizonteSemanas: 6 };

function ambos(d: DatosModelo, ids: string[]): { real: ResultadoMotor; con: ResultadoMotor } {
  return { real: calcularModoReal(d, OPC), con: calcularConCotizaciones(d, ids, OPC) };
}

/**
 * Mundo de la sección 12: Juan tiene el 50 % real en A; la cotización Q le pide el 70 % a Juan y
 * el 40 % a Ana. Con Q: Juan 120 % (excede 20 puntos) y Ana 40 %.
 */
function mundoSeccion12(personas: string[] = ['juan', 'ana', 'pedro', 'luz']): DatosModelo {
  return datos({
    colaboradores: personas.map((p) => colaborador(p)),
    proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
    asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 })],
    cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
    asignacionesCotizacion: [
      asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7 }),
      asignacionCotizacion('x2', 'ana', 'Q', { pesoDedicacion: 0.4 }),
    ],
  });
}

describe('impactoPorColaborador (sección 12): exacto por persona', () => {
  it('muestra real, proyectada y sobreasignación de cada persona nombrada en la cotización', () => {
    const { real, con } = ambos(mundoSeccion12(), ['Q']);
    const filas = impactoPorColaborador(real, con);

    // Solo las dos personas nombradas: pedro y luz no tienen nada que ver con Q.
    expect(filas.map((f) => f.colaboradorId)).toEqual(['juan', 'ana']);

    const juan = filas[0]!;
    expect(juan.ocupacionRealPromedio).toBeCloseTo(50, 6);
    expect(juan.ocupacionRealPico).toBeCloseTo(50, 6);
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
    expect(juan.ocupacionConCotizacionPico).toBeCloseTo(120, 6);
    expect(juan.quedaSobreasignado).toBe(true);
    expect(juan.semanasSobreasignadas).toBe(juan.semanas);
    expect(juan.semanasSobreasignadasReal).toBe(0);
    expect(juan.cotizaciones).toEqual(['Q']);

    const ana = filas[1]!;
    expect(ana.ocupacionRealPromedio).toBeCloseTo(0, 6);
    expect(ana.ocupacionConCotizacionPromedio).toBeCloseTo(40, 6);
    expect(ana.quedaSobreasignado).toBe(false);
    expect(ana.semanasSobreasignadas).toBe(0);
  });

  it('el 120 % de Juan no depende de cuántas personas tenga el área (no es un promedio de área)', () => {
    const con4 = ambos(mundoSeccion12(['juan', 'ana', 'pedro', 'luz']), ['Q']);
    const con2 = ambos(mundoSeccion12(['juan', 'ana']), ['Q']);
    const juan4 = impactoPorColaborador(con4.real, con4.con).find((f) => f.colaboradorId === 'juan')!;
    const juan2 = impactoPorColaborador(con2.real, con2.con).find((f) => f.colaboradorId === 'juan')!;
    expect(juan4.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
    expect(juan2.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
  });

  it('cada número sale de la demanda del motor, semana por semana', () => {
    const { real, con } = ambos(mundoSeccion12(), ['Q']);
    const juan = impactoPorColaborador(real, con).find((f) => f.colaboradorId === 'juan')!;
    // Las 7 semanas calculadas (la actual más 6 de horizonte), todas al 120 % en el motor.
    const demandas = con.colaboradores.find((c) => c.id === 'juan')!.porSemana.map((s) => s.demanda);
    expect(demandas).toHaveLength(7);
    expect(juan.semanas).toBe(7);
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo((demandas.reduce((t, v) => t + v, 0) / 7) * 100, 9);
    expect(juan.desde).toBe(W1);
    expect(juan.hasta).toBe(semana(6));
    expect(juan.semanaPico).toBe(W1);
  });

  it('se mira solo mientras la cotización le pide horas a esa persona (no se diluye con otras semanas)', () => {
    // La asignación de Juan a Q termina el viernes de la tercera semana: tres semanas al 120 %.
    const d = mundoSeccion12();
    const acotado: DatosModelo = {
      ...d,
      asignacionesCotizacion: [
        asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7, fechaHasta: '2026-01-23' }),
        asignacionCotizacion('x2', 'ana', 'Q', { pesoDedicacion: 0.4 }),
      ],
    };
    const { real, con } = ambos(acotado, ['Q']);
    const juan = impactoPorColaborador(real, con).find((f) => f.colaboradorId === 'juan')!;
    expect(juan.semanas).toBe(3);
    expect(juan.hasta).toBe(semana(2));
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
    expect(juan.ocupacionRealPromedio).toBeCloseTo(50, 6);
  });

  it('promedio y pico distintos cuando la cotización pide más en unas semanas que en otras', () => {
    // Q le pide 20 % a Juan las dos primeras semanas y 70 % las dos siguientes; real 50 % fijo.
    const d: DatosModelo = {
      ...mundoSeccion12(['juan']),
      asignacionesCotizacion: [
        asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.2, fechaHasta: '2026-01-16' }),
        asignacionCotizacion('x2', 'juan', 'Q', { pesoDedicacion: 0.7, fechaDesde: '2026-01-19', fechaHasta: '2026-01-30' }),
      ],
    };
    const { real, con } = ambos(d, ['Q']);
    const juan = impactoPorColaborador(real, con).find((f) => f.colaboradorId === 'juan')!;
    expect(juan.semanas).toBe(4);
    expect(juan.ocupacionConCotizacionPico).toBeCloseTo(120, 6);
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo((70 + 70 + 120 + 120) / 4, 6);
    expect(juan.semanasSobreasignadas).toBe(2);
    expect(juan.semanaPico).toBe(semana(2));
  });

  it('cuando la cotización termina, el proyecto real vuelve a lo que tenía sin ella: la cotización es un modelo paralelo y nunca lo adelanta (N-3)', () => {
    // Q (45 h) termina en la segunda semana. Con Q concluida, el 50 % real de Juan NO pasa a llevarse su parte (D18 vale solo
    // entre asignaciones de proyectos): queda en 0,5 como sin cotización, y el proyecto A nunca termina antes que sin ella.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 45 })],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7 })],
    });
    const { real, con } = ambos(d, ['Q']);
    const ultimaCon = con.colaboradores.find((c) => c.id === 'juan')!.porSemana.at(-1)!;
    const ultimaReal = real.colaboradores.find((c) => c.id === 'juan')!.porSemana.at(-1)!;
    expect(ultimaCon.demanda).toBeCloseTo(0.5, 6);
    expect(ultimaReal.demanda).toBeCloseTo(0.5, 6);
    const finA = (r: typeof real): string | null => r.items.find((i) => i.id === 'A')!.fechaFinEstimada;
    expect(finA(con) === null || finA(real) === null || finA(con)! >= finA(real)!).toBe(true);

    const fin = con.items.find((i) => i.id === 'Q')!.fechaFinEstimada!;
    const juan = impactoPorColaborador(real, con).find((f) => f.colaboradorId === 'juan')!;
    expect(juan.hasta <= fin).toBe(true);
    expect(juan.semanas).toBe(2);
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
  });

  it('sin cotizaciones tildadas no hay impacto, alertas, avisos ni déficit', () => {
    const { real, con } = ambos(mundoSeccion12(), []);
    expect(impactoPorColaborador(real, con)).toEqual([]);
    expect(alertasPorColaborador(con)).toEqual({ porCotizacion: [], yaExistentes: [] });
    expect(avisosNuevos(real, con)).toEqual([]);
    expect(impactoPorArea(real, con)).toEqual([]);
    expect(periodoDeCotizaciones(con)).toBeNull();
    expect(deficitDeCotizaciones(con)).toEqual({
      horasPedidas: 0,
      horasCubiertas: 0,
      horasSinCubrir: 0,
      horasFaltantesParaDeadline: 0,
    });
  });
});

describe('alertasPorColaborador (sección 7.2): una alerta por persona, sin ocultar ninguna semana', () => {
  it('agrupa las semanas seguidas en un período y conserva colaborador, pico y exceso', () => {
    const { con } = ambos(mundoSeccion12(), ['Q']);
    const { porCotizacion, yaExistentes } = alertasPorColaborador(con);

    expect(yaExistentes).toEqual([]);
    expect(porCotizacion).toHaveLength(1);
    const juan = porCotizacion[0]!;
    expect(juan.nombre).toBe('juan');
    expect(juan.picoPorcentaje).toBeCloseTo(120, 6);
    expect(juan.picoExcesoPuntos).toBeCloseTo(20, 6);
    expect(juan.periodos).toHaveLength(1);
    expect(juan.periodos[0]).toMatchObject({ desde: W1, hasta: semana(6), semanas: 7, semanaPico: W1 });
    expect(juan.periodos[0]!.items.map((i) => i.tipo).sort()).toEqual(['cotizacion', 'proyecto']);
  });

  it('semanas separadas por un hueco quedan en períodos distintos', () => {
    const d: DatosModelo = {
      ...mundoSeccion12(['juan']),
      asignacionesCotizacion: [
        asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7, fechaHasta: '2026-01-16' }),
        asignacionCotizacion('x2', 'juan', 'Q', { pesoDedicacion: 0.7, fechaDesde: '2026-02-02', fechaHasta: '2026-02-13' }),
      ],
    };
    const { con } = ambos(d, ['Q']);
    const juan = alertasPorColaborador(con).porCotizacion[0]!;
    expect(juan.periodos.map((p) => [p.desde, p.hasta, p.semanas])).toEqual([
      [W1, semana(1), 2],
      [semana(4), semana(5), 2],
    ]);
    expect(juan.semanasSobreasignadas).toBe(4);
  });

  it('cada semana sobreasignada del motor queda en exactamente un período (nada se recorta)', () => {
    const d: DatosModelo = {
      ...mundoSeccion12(['juan', 'ana', 'pedro']),
      // Pedro ya está sobreasignado con solo proyectos reales (dato que no depende de la cotización).
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 }),
        asignacion('r1', 'pedro', 'A', { pesoDedicacion: 0.7 }),
        asignacion('r2', 'pedro', 'B', { pesoDedicacion: 0.7 }),
      ],
    };
    const { real, con } = ambos(d, ['Q']);
    const { porCotizacion, yaExistentes } = alertasPorColaborador(con);

    expect(porCotizacion.map((a) => a.nombre)).toEqual(['juan']);
    expect(yaExistentes.map((a) => a.nombre)).toEqual(['pedro']);
    const total = [...porCotizacion, ...yaExistentes].reduce((t, a) => t + a.semanasSobreasignadas, 0);
    expect(total).toBe(con.alertasSobreasignacion.length);
    for (const a of [...porCotizacion, ...yaExistentes]) {
      expect(a.periodos.reduce((t, p) => t + p.semanas, 0)).toBe(a.semanasSobreasignadas);
    }
    // El escenario real ya trae la de Pedro: no la provoca la cotización.
    expect(alertasPorColaborador(real).yaExistentes.map((a) => a.nombre)).toEqual(['pedro']);
    expect(alertasPorColaborador(real).porCotizacion).toEqual([]);
  });

  it('el área y la subárea de la persona salen del resultado del motor', () => {
    const d: DatosModelo = {
      ...mundoSeccion12(['juan', 'ana']),
      colaboradores: [colaborador('juan', { area: 'Diseño', subarea: null }), colaborador('ana')],
    };
    const { con } = ambos(d, ['Q']);
    const juan = alertasPorColaborador(con).porCotizacion[0]!;
    expect(juan.area).toBe('Diseño');
    expect(juan.subarea).toBeNull();
  });
});

describe('avisosNuevos: lo que el motor avisa por incorporar las cotizaciones', () => {
  it('trae el aviso de la cotización que no llega a cubrirse y no repite los del escenario real', () => {
    // El proyecto B (de otra persona, sin relación con Q) tampoco llega a cubrirse en el real.
    const base = mundoSeccion12();
    const d: DatosModelo = {
      ...base,
      colaboradores: [...base.colaboradores, colaborador('otro')],
      proyectos: [...base.proyectos, proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [...base.asignaciones, asignacion('b1', 'otro', 'B')],
    };
    const { real, con } = ambos(d, ['Q']);
    expect(real.avisos.some((a) => a.includes('"B"'))).toBe(true);
    const nuevos = avisosNuevos(real, con);
    expect(nuevos.some((a) => a.includes('"Q"') && a.includes('no llega a cubrir'))).toBe(true);
    expect(nuevos.some((a) => a.includes('"B"'))).toBe(false);
  });

  it('descuenta de a uno cuando un mismo aviso se repite', () => {
    const { real, con } = ambos(mundoSeccion12(), []);
    const sin: ResultadoMotor = { ...real, avisos: ['a', 'a'] };
    const conAvisos: ResultadoMotor = { ...con, avisos: ['a', 'a', 'a', 'b'] };
    expect(avisosNuevos(sin, conAvisos)).toEqual(['a', 'b']);
  });
});

describe('deficitDeCotizaciones y periodoDeCotizaciones (tarjetas de 20.3)', () => {
  it('suma lo que calculó el motor en cada cotización: pedidas, cubiertas, sin cubrir y para el deadline', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [
        // Entra justo en una semana (45 h de Juan) y cumple.
        cotizacion('chica', { horasTotales: 45, fechaDeadline: '2026-01-09' }),
        // Pide muchísimo más de lo que Juan puede dar en el horizonte.
        cotizacion('grande', { horasTotales: 10_000, fechaInicio: semana(2) }),
      ],
      asignacionesCotizacion: [
        asignacionCotizacion('x1', 'juan', 'chica', { fechaHasta: '2026-01-09' }),
        asignacionCotizacion('x2', 'juan', 'grande', { fechaDesde: semana(2) }),
      ],
    });
    const con = calcularConCotizaciones(d, ['chica', 'grande'], OPC);
    const deficit = deficitDeCotizaciones(con);
    const grande = con.items.find((i) => i.id === 'grande')!;
    const chica = con.items.find((i) => i.id === 'chica')!;

    expect(deficit.horasPedidas).toBe(10_045);
    expect(deficit.horasCubiertas).toBeCloseTo(chica.horasAsignadas + grande.horasAsignadas, 9);
    expect(deficit.horasSinCubrir).toBeCloseTo(grande.horasSinCubrir + chica.horasSinCubrir, 9);
    expect(deficit.horasSinCubrir).toBeGreaterThan(9_000);
    expect(deficit.horasPedidas - deficit.horasCubiertas).toBeCloseTo(deficit.horasSinCubrir, 9);
    expect(deficit.horasFaltantesParaDeadline).toBeCloseTo(
      chica.horasFaltantesParaDeadline + grande.horasFaltantesParaDeadline,
      9,
    );
  });

  it('el período va del inicio de la primera a la semana de fin de la última (o al horizonte si no llega)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [cotizacion('Q', { horasTotales: 45, fechaInicio: semana(2) })],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'juan', 'Q', { fechaDesde: semana(2) })],
    });
    const termina = calcularConCotizaciones(d, ['Q'], OPC);
    expect(periodoDeCotizaciones(termina)).toEqual({ desde: semana(2), hasta: semana(2) });

    const noLlega = calcularConCotizaciones(
      { ...d, cotizaciones: [cotizacion('Q', { horasTotales: 10_000, fechaInicio: semana(2) })] },
      ['Q'],
      OPC,
    );
    expect(periodoDeCotizaciones(noLlega)).toEqual({ desde: semana(2), hasta: semana(6) });
  });
});

describe('impactoPorArea (sección 16): resumenSemanal con filtro de área sobre el motor', () => {
  it('capacidad, ocupadas reales, con cotización, libres y faltantes coinciden con el resumen filtrado', () => {
    const d = datos({
      colaboradores: [
        colaborador('juan'),
        colaborador('maria', { subarea: 'Analisis' }),
      ],
      proyectos: [proyecto('A', { horasPresupuestadas: 90 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
    });
    const { real, con } = ambos(d, ['Q']);
    const filas = impactoPorArea(real, con);
    const periodo = periodoDeCotizaciones(con)!;

    // Q es de Simulacion / Procesos: esa fila, y nada más (María no le aporta: es de otra subárea).
    expect(filas.map((f) => [f.area, f.subarea])).toEqual([['Simulacion', 'Procesos']]);
    const fila = filas[0]!;

    const filtro = {
      ...FILTRO_VACIO,
      subareas: [claveSubarea('Simulacion', 'Procesos')],
      desde: periodo.desde,
      hasta: periodo.hasta,
    };
    const resumenReal = resumenSemanal(real, filtro, 0);
    const resumenCon = resumenSemanal(con, filtro, 0);
    expect(fila.capacidadTotal).toBeCloseTo(resumenCon.kpis.capacidadTotal, 9);
    expect(fila.horasOcupadasReales).toBeCloseTo(resumenReal.kpis.horasOcupadas, 9);
    expect(fila.horasOcupadasConCotizacion).toBeCloseTo(resumenCon.kpis.horasOcupadas, 9);
    expect(fila.horasLibresConCotizacion).toBeCloseTo(resumenCon.kpis.horasPorVender, 9);
    expect(fila.horasDeCotizacion).toBeGreaterThan(0);
    // Lo ocupado con cotización es lo real (que puede correrse) más lo de la cotización.
    expect(fila.horasOcupadasConCotizacion).toBeCloseTo(
      resumenCon.semanas.reduce((t, s) => t + s.horasProyectos + s.horasCotizaciones, 0),
      9,
    );
    // Q pide 1000 h y no llega a cubrirse: el déficit es lo que el motor dejó sin cubrir.
    expect(fila.horasPedidas).toBe(1000);
    expect(fila.horasSinCubrir).toBeCloseTo(con.items.find((i) => i.id === 'Q')!.horasSinCubrir, 9);
    expect(fila.horasSinCubrir).toBeGreaterThan(0);
    // Con la cotización incorporada se ocupa al menos lo mismo que sin ella.
    expect(fila.horasOcupadasConCotizacion).toBeGreaterThanOrEqual(fila.horasOcupadasReales - 1e-9);
  });

  it('suma al área de otra área si una de sus personas le aporta horas a la cotización (D12)', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('luz', { area: 'Diseño', subarea: null })],
      cotizaciones: [cotizacion('Q', { horasTotales: 90 })],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'luz', 'Q')],
    });
    const { real, con } = ambos(d, ['Q']);
    const filas = impactoPorArea(real, con);
    expect(filas.map((f) => [f.area, f.subarea])).toEqual([
      ['Diseño', null],
      ['Simulacion', 'Procesos'],
    ]);
    const diseno = filas.find((f) => f.area === 'Diseño')!;
    const simulacion = filas.find((f) => f.area === 'Simulacion')!;
    // Las horas las pone la persona de Diseño: se atribuyen a su área (D23), no a la de la cotización.
    expect(diseno.horasDeCotizacion).toBeCloseTo(90, 6);
    expect(diseno.horasPedidas).toBe(0);
    expect(simulacion.horasDeCotizacion).toBeCloseTo(0, 9);
    expect(simulacion.horasPedidas).toBe(90);
    expect(simulacion.horasSinCubrir).toBe(0);
  });

  it('una cotización de un área sin subárea abarca a toda el área', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('maria', { subarea: 'Analisis' })],
      cotizaciones: [cotizacion('Q', { horasTotales: 100, subarea: null })],
    });
    const { real, con } = ambos(d, ['Q']);
    const filas = impactoPorArea(real, con);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ area: 'Simulacion', subarea: null });
    // Capacidad de las dos personas del área, en el período de la cotización.
    const periodo = periodoDeCotizaciones(con)!;
    const resumen = resumenSemanal(con, { ...FILTRO_VACIO, areas: ['Simulacion'], desde: periodo.desde, hasta: periodo.hasta }, 0);
    expect(filas[0]!.capacidadTotal).toBeCloseTo(resumen.kpis.capacidadTotal, 9);
  });
});

describe('auditoriaFactorEstacional (secciones 9 y 20.2): factor y base histórica', () => {
  // Historia de enero a marzo de 2025; hoy = lunes 10/03/2025. Juan (Procesos) tuvo una semana de vacaciones.
  const HOY_FACTOR = '2025-03-10';
  const d = datos({
    colaboradores: [
      colaborador('juan'),
      colaborador('ana', { subarea: null }),
      colaborador('luz', { area: 'Diseño', subarea: null }),
    ],
    ausencias: [ausencia('juan', '2025-02-03', { vacaciones: 45 })],
  });
  const resultado = calcularModoReal(d, { hoy: HOY_FACTOR, horizonteSemanas: 2 });

  it('muestra el factor del motor con su base histórica: semanas, horas base y horas netas', () => {
    const filas = auditoriaFactorEstacional(resultado, FILTRO_VACIO);
    for (const f of resultado.factoresEstacionales.filter((x) => !x.esTotalEmpresa)) {
      const fila = filas.find((x) => x.area === f.area && x.subarea === f.subarea && x.numeroTrimestre === f.numeroTrimestre);
      expect(fila, `${f.area} / ${f.subarea} Q${f.numeroTrimestre}`).toBeDefined();
      expect(fila!.factor).toBe(f.factor);
      expect(fila!.semanasDeHistoria).toBe(f.n);
      expect(fila!.horasBase).toBe(f.horasBaseHistoricas);
      expect(fila!.horasNetas).toBe(f.horasNetasHistoricas);
      expect(fila!.primeraSemana).toBe(f.semanasUsadas[0]);
      expect(fila!.ultimaSemana).toBe(f.semanasUsadas[f.semanasUsadas.length - 1]);
      expect(fila!.usaFactorDelArea).toBe(false);
    }
  });

  it('la vacación de Juan baja el factor de su subárea y de su área, y se ve en las horas netas', () => {
    const filas = auditoriaFactorEstacional(resultado, FILTRO_VACIO);
    const procesos = filas.filter((f) => f.area === 'Simulacion' && f.subarea === 'Procesos' && f.semanasDeHistoria > 0);
    const baseTotal = procesos.reduce((t, f) => t + f.horasBase, 0);
    const netasTotal = procesos.reduce((t, f) => t + f.horasNetas, 0);
    expect(baseTotal - netasTotal).toBeCloseTo(45, 6);
    expect(procesos.some((f) => f.factor < 1)).toBe(true);
  });

  it('abre por subárea: cada subárea y cada área tienen sus cuatro trimestres', () => {
    const filas = auditoriaFactorEstacional(resultado, FILTRO_VACIO);
    const unidades = new Set(filas.map((f) => claveSubarea(f.area, f.subarea)));
    expect(unidades).toEqual(
      new Set([claveSubarea('Simulacion', 'Procesos'), claveSubarea('Simulacion', null), claveSubarea('Diseño', null)]),
    );
    for (const u of unidades) {
      expect(filas.filter((f) => claveSubarea(f.area, f.subarea) === u).map((f) => f.numeroTrimestre)).toEqual([1, 2, 3, 4]);
    }
  });

  it('un trimestre sin historia se ve explícito: 0 semanas, neutro, y la subárea usa el del área', () => {
    const filas = auditoriaFactorEstacional(resultado, FILTRO_VACIO);
    // La historia llega de enero a marzo: no hay semanas en el trimestre 4 (jun-ago) ni en el 1 (set-nov).
    const q4 = filas.filter((f) => f.numeroTrimestre === 4);
    expect(q4.every((f) => f.semanasDeHistoria === 0 && f.factor === 1 && f.horasBase === 0)).toBe(true);
    expect(q4.find((f) => f.subarea === 'Procesos')!.usaFactorDelArea).toBe(true);
    expect(q4.find((f) => f.area === 'Simulacion' && f.subarea === null)!.usaFactorDelArea).toBe(false);
  });

  it('una subárea sin historia propia en un trimestre hereda el factor de su área', () => {
    // Ana (sin subárea) solo aporta al área; en el trimestre 2 Juan (Procesos) sí tiene historia propia,
    // así que se arma un caso aparte: una subárea que aparece más tarde que el área.
    const dd = datos({
      colaboradores: [
        colaborador('ana', { subarea: null }),
        colaborador('nuevo', { subarea: 'Demos', fechaAlta: '2025-03-03' }),
      ],
      ausencias: [ausencia('ana', '2025-01-13', { vacaciones: 45 })],
    });
    const r = calcularModoReal(dd, { hoy: HOY_FACTOR, horizonteSemanas: 2 });
    const filas = auditoriaFactorEstacional(r, FILTRO_VACIO);
    const areaQ2 = filas.find((f) => f.area === 'Simulacion' && f.subarea === null && f.numeroTrimestre === 2)!;
    const demosQ2 = filas.find((f) => f.subarea === 'Demos' && f.numeroTrimestre === 2)!;
    expect(areaQ2.factor).toBeLessThan(1);
    expect(demosQ2.semanasDeHistoria).toBe(0);
    expect(demosQ2.usaFactorDelArea).toBe(true);
    expect(demosQ2.factor).toBe(areaQ2.factor);
  });

  it('respeta el filtro de área / subárea y deja afuera la fila de toda la empresa', () => {
    const soloDiseno = auditoriaFactorEstacional(resultado, { ...FILTRO_VACIO, areas: ['Diseño'] });
    expect(new Set(soloDiseno.map((f) => f.area))).toEqual(new Set(['Diseño']));
    const soloProcesos = auditoriaFactorEstacional(resultado, {
      ...FILTRO_VACIO,
      subareas: [claveSubarea('Simulacion', 'Procesos')],
    });
    expect(new Set(soloProcesos.map((f) => f.subarea))).toEqual(new Set(['Procesos']));
    expect(auditoriaFactorEstacional(resultado, FILTRO_VACIO).some((f) => f.area === 'Total empresa')).toBe(false);
  });

  it('sin historia en toda la base no hay filas', () => {
    const vacio = calcularModoReal(datos(), { hoy: HOY_FACTOR, horizonteSemanas: 2 });
    expect(auditoriaFactorEstacional(vacio, FILTRO_VACIO)).toEqual([]);
  });
});
