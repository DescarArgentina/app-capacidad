/**
 * Plan de pruebas (docs/test-plan.md) - Categoria G: casos golden.
 *
 * Escenarios realistas completos, calculados a mano semana por semana, que sirven de
 * referencia de regresion. Los valores esperados se derivan de la formula D7 y de las
 * reglas de reparto (secciones 6 y 8, D18), nunca copiando lo que devuelve el motor.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias, viernesDe } from './calendario';
import { calcularModoReal, calcularConCotizaciones } from './motor';
import { asignacion, ausencia, colaborador, cotizacion, datos, proyecto, semanaDeItem } from './testUtils';

const W1 = '2026-01-05';
const W2 = sumarDias(W1, 7);
const W3 = sumarDias(W1, 14);
const W4 = sumarDias(W1, 21);
const OPCIONES = { hoy: W1, horizonteSemanas: 8 };

describe('G - casos golden', () => {
  it('G-01: 1 persona, 1 proyecto, sin ausencias, jornada completa (referencia trivial)', () => {
    // 45 h/semana; proyecto de 90 h = exactamente 2 semanas.
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBe(45);
    expect(semanaDeItem(r, 'p1', W2)!.horasTotales).toBe(45);
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.horasAsignadas).toBe(90);
    expect(item.fechaFinEstimada).toBe(viernesDe(W2));
  });

  it('G-02: 2 personas exclusivas en 1 proyecto, con una ultima semana parcial (prorrateo)', () => {
    // 2 personas x 45 h = 90 h/semana. Proyecto de 225 h: 2 semanas completas (180 h) +
    // una 3ra semana en la que solo hacen falta 45 h de las 90 disponibles -> se
    // prorratea a la mitad de la semana. proporcion = 45/90 = 0.5 -> con 5 dias
    // disponibles, ceil(0.5x5)=3 -> el 3er dia habil (miercoles) de esa semana.
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 225 })],
      asignaciones: [asignacion('a1', 'c1', 'p1'), asignacion('a2', 'c2', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasTotales).toBe(90);
    expect(semanaDeItem(r, 'p1', W2)!.horasTotales).toBe(90);
    expect(semanaDeItem(r, 'p1', W3)!.horasTotales).toBeCloseTo(45, 9); // 225-90-90
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.horasAsignadas).toBe(225);
    expect(item.fechaFinEstimada).toBe(sumarDias(W3, 2)); // miercoles de W3
  });

  it('G-03: 1 persona en 2 proyectos con pesos 70/30; al cerrar uno, el otro conserva su 30 % (D65)', () => {
    // p1 a 0.7 de peso: 45x0.7=31.5 h/semana, 3 semanas -> 94.5 h exactas (se cubre
    // justo al cierre de la semana 3). p2 a 0.3: 45x0.3=13.5 h/semana mientras p1 sigue
    // activo. Al concluir p1 en la semana 4, su 0.7 se redistribuye TODO a p2 (unica
    // que queda: factorRedistribucion = 1/0.3, peso efectivo de p2 = 0.3x(1/0.3) = 1.0),
    // que pasa a recibir el 100% (45 h/semana).
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 94.5 }),
        proyecto('p2', { horasPresupuestadas: 900 }),
      ],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.7 }),
        asignacion('a2', 'c1', 'p2', { pesoDedicacion: 0.3 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);

    for (const semana of [W1, W2, W3]) {
      expect(semanaDeItem(r, 'p1', semana)!.horasDirectas).toBeCloseTo(31.5, 9);
      expect(semanaDeItem(r, 'p2', semana)!.horasDirectas).toBeCloseTo(13.5, 9);
    }
    const p1 = r.items.find((i) => i.id === 'p1')!;
    expect(p1.horasAsignadas).toBeCloseTo(94.5, 9);
    expect(p1.fechaFinEstimada).toBe(viernesDe(W3));

    // Semana 4: p1 ya concluyo; p2 conserva su 30 % (13,5 h). Lo liberado ya no se reparte (D65).
    expect(semanaDeItem(r, 'p2', W4)!.horasDirectas).toBeCloseTo(13.5, 9);
  });

  it('G-04: 2 proyectos cubiertos SOLO por pool (80/20), con ausencias reales en 2 de las 4 semanas', () => {
    const d = datos({
      colaboradores: [colaborador('c1', { fechaAlta: '2025-01-01' })],
      ausencias: [
        ausencia('c1', W2, { vacaciones: 9 }), // semana 2: 45-9=36 h de pool
        ausencia('c1', W4, { vacaciones: 18 }), // semana 4: 45-18=27 h de pool
      ],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 9000, pesoPrioridad: 80 }),
        proyecto('p2', { horasPresupuestadas: 9000, pesoPrioridad: 20 }),
      ],
      asignaciones: [], // sin asignacion directa: todo llega por el pool 80/20
    });
    const r = calcularModoReal(d, OPCIONES);

    const esperado: Record<string, [number, number]> = {
      [W1]: [36, 9], // pool 45 x 0.8 / 0.2
      [W2]: [28.8, 7.2], // pool 36 x 0.8 / 0.2
      [W3]: [36, 9],
      [W4]: [21.6, 5.4], // pool 27 x 0.8 / 0.2
    };
    for (const [semana, [p1esp, p2esp]] of Object.entries(esperado)) {
      expect(semanaDeItem(r, 'p1', semana)!.horasPool).toBeCloseTo(p1esp, 9);
      expect(semanaDeItem(r, 'p2', semana)!.horasPool).toBeCloseTo(p2esp, 9);
    }
  });

  it('G-05: una cotizacion de prioridad alta le gana el pool a un proyecto confirmado de prioridad baja, 2 semanas seguidas (regla confirmada #7)', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 9000, pesoPrioridad: 10 })],
      cotizaciones: [cotizacion('cot1', { horasTotales: 9000, pesoPrioridad: 90 })],
      asignaciones: [],
      asignacionesCotizacion: [],
    });
    // Horizonte acotado a exactamente 2 semanas (W1 y W2), para que el total acumulado
    // sea calculable a mano sin contar las semanas adicionales del horizonte compartido.
    const r = calcularConCotizaciones(d, ['cot1'], { hoy: W1, horizonteSemanas: 1 });

    // Pool 45 h/semana, repartido 10/90 cada semana, sin ausencias.
    for (const semana of [W1, W2]) {
      expect(semanaDeItem(r, 'p1', semana)!.horasPool).toBeCloseTo(4.5, 9);
      expect(semanaDeItem(r, 'cot1', semana)!.horasPool).toBeCloseTo(40.5, 9);
    }
    const p1 = r.items.find((i) => i.id === 'p1')!;
    const cot1 = r.items.find((i) => i.id === 'cot1')!;
    expect(p1.horasAsignadas).toBeCloseTo(9, 9); // 4.5 x 2 semanas
    expect(cot1.horasAsignadas).toBeCloseTo(81, 9); // 40.5 x 2 semanas
  });
});
