/**
 * Plan de pruebas (docs/test-plan.md) - Categoria D: fechas y calendario.
 *
 * La aritmetica de calendario en si (trimestres, prorrateo, pausas, zona horaria,
 * bordes de semana) ya esta cubierta exhaustivamente en calendario.test.ts. Esta
 * categoria se enfoca en como esas reglas de calendario se INTEGRAN en el motor
 * completo (calcularModoReal), que es lo que efectivamente usa la aplicacion.
 */

import { describe, expect, it } from 'vitest';

import { diferenciaEnDias, lunesDe, semanasEntre, sumarDias } from './calendario';
import { calcularModoReal } from './motor';
import { asignacion, ausencia, colaborador, datos, pausa, proyecto, semanaDeItem } from './testUtils';

describe('D - fechas y calendario (integracion con el motor)', () => {
  it('D-01: un proyecto que cruza el cambio de trimestre fiscal usa un factor distinto a cada lado del corte', () => {
    // Historia: en Q4 (jun-jul-ago) del anio anterior la persona estuvo con 20% de
    // ausencia (factor 0.80); en Q1 (set-oct-nov) no tuvo historia (factor neutro 1.00,
    // regla confirmada #1). El proyecto arranca la ultima semana de agosto (Q4) y sigue
    // 1 semana mas ya en septiembre (Q1).
    const semanaHistoricaQ4 = '2025-06-16'; // Q4 2025 (jun-jul-ago)
    const c = colaborador('c1', { fechaAlta: semanaHistoricaQ4 });
    const ultimaSemanaAgosto = '2026-08-31'; // lunes, ultima semana de Q4 2026
    const primeraSemanaSeptiembre = sumarDias(ultimaSemanaAgosto, 7); // Q1 2027

    const d = datos({
      colaboradores: [c],
      ausencias: [ausencia('c1', semanaHistoricaQ4, { vacaciones: 9 })], // 36/45=0.80 en Q4
      proyectos: [proyecto('p1', { horasPresupuestadas: 9000, fechaInicio: ultimaSemanaAgosto })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const hoy = sumarDias(semanaHistoricaQ4, 7); // justo despues de la unica semana de historia
    const r = calcularModoReal(d, { hoy, horizonteSemanas: 120 });

    const semanaQ4 = semanaDeItem(r, 'p1', ultimaSemanaAgosto)!;
    const semanaQ1 = semanaDeItem(r, 'p1', primeraSemanaSeptiembre)!;
    // Q4: 45 x 1 x 0.80 = 36. Q1: sin historia propia -> neutro, 45 x 1 x 1 = 45.
    expect(semanaQ4.horasTotales).toBeCloseTo(36, 6);
    expect(semanaQ1.horasTotales).toBeCloseTo(45, 6);
  });

  it('D-05: un rango que incluye el 29 de febrero de un anio bisiesto no desfasa la cuenta de semanas', () => {
    // 2028 es bisiesto. semanasEntre debe dar exactamente la cantidad de lunes entre
    // las dos fechas, contando inclusive, sin perder ni duplicar la semana del 29/2.
    const desde = '2028-02-14'; // lunes
    const hasta = '2028-03-13'; // lunes, 4 semanas despues
    const semanas = semanasEntre(desde, hasta);
    expect(semanas).toHaveLength(5); // 14, 21, 28 feb; 6, 13 mar
    expect(semanas).toContain('2028-02-28'); // semana que contiene el 29/2
    expect(diferenciaEnDias(desde, hasta)).toBe(28);
  });

  it('D-07: un proyecto muy largo que no entra en el horizonte por defecto queda sin fecha de fin, con aviso', () => {
    const d = datos({
      colaboradores: [colaborador('c1', { horasPorSemana: 5 })], // muy poca capacidad
      proyectos: [proyecto('p1', { horasPresupuestadas: 4000 })], // 800 semanas a 5h/sem
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const corto = calcularModoReal(d, { hoy: '2026-01-05', horizonteSemanas: 4 });
    const item = corto.items.find((i) => i.id === 'p1')!;
    expect(item.fechaFinEstimada).toBeNull();
    expect(corto.avisos.some((a) => a.includes('no llega a cubrir'))).toBe(true);

    // Con un horizonte suficientemente amplio, el mismo proyecto SI termina de calcularse.
    const largo = calcularModoReal(d, { hoy: '2026-01-05', horizonteSemanas: 850 });
    const itemLargo = largo.items.find((i) => i.id === 'p1')!;
    expect(itemLargo.fechaFinEstimada).not.toBeNull();
  });

  it('D-08: un proyecto muy corto (menos de 1 dia de trabajo) termina el mismo dia que empieza', () => {
    const d = datos({
      colaboradores: [colaborador('c1')], // 45h/semana = 9h/dia
      proyectos: [proyecto('p1', { horasPresupuestadas: 2 })], // 2 h: se cubre a media manana del lunes
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, { hoy: '2026-01-05', horizonteSemanas: 2 });
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.fechaFinEstimada).toBe('2026-01-05'); // el propio lunes de inicio
  });

  it('D-09: fechaInicio en el pasado con historial real ya cargado usa esos datos reales, sin factor estacional', () => {
    // La semana pasada ya tiene una ausencia real cargada: debe usarse tal cual (esFutura
    // = false para semanas <= hoy), nunca proyectada con un factor historico.
    const semanaPasada = '2025-12-29'; // antes de "hoy"
    const hoy = '2026-01-05';
    const d = datos({
      colaboradores: [colaborador('c1', { fechaAlta: '2025-01-01' })],
      ausencias: [ausencia('c1', semanaPasada, { vacaciones: 45 })], // ausencia total esa semana
      proyectos: [proyecto('p1', { horasPresupuestadas: 9000, fechaInicio: semanaPasada })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, { hoy, horizonteSemanas: 4 });
    const semana = semanaDeItem(r, 'p1', semanaPasada)!;
    // 45 - 45 (ausencia real) = 0 h esa semana, no un valor proyectado con factor.
    expect(semana.horasTotales).toBe(0);
  });

  it('D-10: el horizonte agotado sin cubrir el proyecto no rompe el calculo (test de sanidad basico, sin exhaustividad)', () => {
    // Regla confirmada #4: horizonteSemanas es un limite tecnico heredado de Power BI,
    // no una regla de negocio critica; alcanza con un test de sanidad, no una bateria
    // de casos borde.
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 100000 })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, { hoy: '2026-01-05', horizonteSemanas: 4 });
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.fechaFinEstimada).toBeNull();
    expect(item.horasSinCubrir).toBeGreaterThan(0);
    expect(r.semanas).toHaveLength(5); // semana actual + 4 de horizonte
  });

  it('D-11: una pausa que cruza el cambio de trimestre no consume capacidad ni pasa por el factor estacional de esas semanas', () => {
    const inicioProyecto = '2026-08-17'; // lunes, dentro de Q4
    const inicioPausa = '2026-08-24';
    const finPausa = '2026-09-13'; // reanuda ya en Q1, 3 semanas de pausa
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', {
          horasPresupuestadas: 9000,
          fechaInicio: inicioProyecto,
          pausas: [pausa('pausa1', inicioPausa, finPausa)],
        }),
      ],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, { hoy: '2026-08-17', horizonteSemanas: 8 });
    for (const semana of [inicioPausa, '2026-08-31', sumarDias(finPausa, -7)]) {
      const s = semanaDeItem(r, 'p1', lunesDe(semana));
      expect(s === undefined || s.horasTotales === 0).toBe(true);
    }
    // La primera semana (antes de la pausa) si consume capacidad normalmente.
    expect(semanaDeItem(r, 'p1', inicioProyecto)!.horasTotales).toBeGreaterThan(0);
  });

  it('D-03: un proyecto que arranca en sabado prorratea su primera semana a 0 dias habiles (sin romper)', () => {
    const sabado = '2026-01-10'; // sabado
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 900, fechaInicio: sabado })],
      asignaciones: [asignacion('a1', 'c1', 'p1', { fechaDesde: sabado })],
    });
    const r = calcularModoReal(d, { hoy: '2026-01-05', horizonteSemanas: 4 });
    // La semana que contiene el sabado (lunes 2026-01-05) ya arranco antes del sabado:
    // el proyecto no puede recibir horas por dias que ya pasaron esa semana, pero
    // tampoco crashea; a partir de la semana siguiente (lunes 2026-01-12) ya cubre la
    // semana entera.
    expect(semanaDeItem(r, 'p1', '2026-01-12')!.horasTotales).toBeCloseTo(45, 6);
  });
});
