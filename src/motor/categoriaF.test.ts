/**
 * Plan de pruebas (docs/test-plan.md) - Categoria F: invariantes (property-based).
 *
 * Usa fast-check para generar muchos escenarios al azar y verificar propiedades que
 * tienen que cumplirse SIEMPRE, en lugar de calcular un resultado puntual a mano.
 *
 * F-07 (el validador de guardado y la alerta del motor nunca deberian contradecirse)
 * NO se implemento como property test: al analizarlo con cuidado, una asignacion
 * "exclusiva" (peso null) siempre consume exactamente el remanente hasta completar
 * 1.0 de demanda cuando hay al menos una explicita + una exclusiva, asi que combinar
 * ambas nunca produce, por si sola, una demanda > 1 en el motor que la validacion de
 * guardado (que ignora las exclusivas) pudiera no ver. No se encontro un escenario
 * minimo y honesto que ejercite una divergencia real sin resultar forzado o enganoso.
 * Se deja como punto abierto para revision manual en el reporte final (Fase 4), en
 * vez de escribir un property test de bajo valor solo para completar el ID del plan.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { diferenciaEnDias } from './calendario';
import { calcularModoReal, type ResultadoMotor } from './motor';
import { asignacion, colaborador, datos, proyecto, semanaDeItem } from './testUtils';

const HOY = '2026-01-05';
const OPCIONES = { hoy: HOY, horizonteSemanas: 20 };
const EPS = 1e-6;

const NUM_RUNS = 40;

describe('F - invariantes', () => {
  it('F-01: mas capacidad (horasPorSemana) nunca atrasa la fecha de fin de un proyecto', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 5, max: 90 }),
        fc.integer({ min: 5, max: 90 }),
        (a, b) => {
          const [menor, mayor] = a <= b ? [a, b] : [b, a];
          const construir = (horas: number) =>
            calcularModoReal(
              datos({
                colaboradores: [colaborador('c1', { horasPorSemana: horas })],
                proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
                asignaciones: [asignacion('a1', 'c1', 'p1')],
              }),
              OPCIONES,
            ).items.find((i) => i.id === 'p1')!;

          const finMenor = construir(menor).fechaFinEstimada;
          const finMayor = construir(mayor).fechaFinEstimada;

          if (finMenor === null) return true; // con menos capacidad no llego a terminar: consistente
          if (finMayor === null) return false; // mas capacidad y NO termina: violacion
          // diferenciaEnDias(desde, hasta) = hasta - desde: tiene que ser >= 0 porque
          // finMayor (mas capacidad) no puede caer DESPUES de finMenor.
          return diferenciaEnDias(finMayor, finMenor) >= 0;
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-02: mas ausencia (menos capacidad efectiva) nunca adelanta la fecha de fin', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 44 }),
        fc.integer({ min: 0, max: 44 }),
        (a, b) => {
          const [menorAusencia, mayorAusencia] = a <= b ? [a, b] : [b, a];
          const construir = (horasAusencia: number) =>
            calcularModoReal(
              datos({
                colaboradores: [colaborador('c1')],
                ausencias:
                  horasAusencia > 0
                    ? [{ colaboradorId: 'c1', semana: HOY, horasPorTipo: { vacaciones: horasAusencia }, horasExtra: 0 }]
                    : [],
                proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
                asignaciones: [asignacion('a1', 'c1', 'p1')],
              }),
              OPCIONES,
            ).items.find((i) => i.id === 'p1')!;

          const finMenosAusencia = construir(menorAusencia).fechaFinEstimada;
          const finMasAusencia = construir(mayorAusencia).fechaFinEstimada;

          if (finMasAusencia === null) return true; // con mas ausencia no llego: consistente
          if (finMenosAusencia === null) return false; // menos ausencia y NO termina: violacion
          // finMasAusencia no puede caer ANTES que finMenosAusencia.
          return diferenciaEnDias(finMenosAusencia, finMasAusencia) >= 0;
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-03: la ocupacion real de una persona nunca supera 1, aunque la demanda si pueda (queda marcado como sobreasignado, no oculto)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }), // cantidad de proyectos
        fc.array(fc.double({ min: 0.1, max: 0.9, noNaN: true }), { minLength: 1, maxLength: 3 }),
        (nProyectos, pesos) => {
          const n = Math.min(nProyectos, pesos.length);
          const proyectos = Array.from({ length: n }, (_, i) => proyecto(`p${i}`, { horasPresupuestadas: 9000 }));
          const asignaciones = Array.from({ length: n }, (_, i) =>
            asignacion(`a${i}`, 'c1', `p${i}`, { pesoDedicacion: pesos[i] }),
          );
          const r = calcularModoReal(
            datos({ colaboradores: [colaborador('c1')], proyectos, asignaciones }),
            OPCIONES,
          );
          const c = r.colaboradores.find((x) => x.id === 'c1')!;
          const semana1 = c.porSemana.find((s) => s.semana === HOY)!;
          const sumaPesos = pesos.slice(0, n).reduce((s, p) => s + p, 0);
          if (sumaPesos > 1 + EPS) {
            // Se pidio mas del 100%: tiene que quedar marcado, nunca oculto.
            return semana1.sobreasignado === true && semana1.ocupacion <= 1 + EPS;
          }
          return semana1.ocupacion <= 1 + EPS;
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-04: conservacion - las horas repartidas a un item nunca superan su presupuesto', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), fc.integer({ min: 1, max: 90 }), (horasPresupuestadas, horasPorSemana) => {
        const r = calcularModoReal(
          datos({
            colaboradores: [colaborador('c1', { horasPorSemana })],
            proyectos: [proyecto('p1', { horasPresupuestadas })],
            asignaciones: [asignacion('a1', 'c1', 'p1')],
          }),
          OPCIONES,
        );
        const item = r.items.find((i) => i.id === 'p1')!;
        if (item.horasAsignadas > horasPresupuestadas + EPS) return false;
        if (item.horasSinCubrir <= EPS) {
          return Math.abs(item.horasAsignadas - horasPresupuestadas) <= 1e-6;
        }
        return true;
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-05: determinismo - mismos datos y mismas opciones producen siempre el mismo resultado', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 90 }), fc.integer({ min: 1, max: 500 }), (horasPorSemana, horasPresupuestadas) => {
        const d = datos({
          colaboradores: [colaborador('c1', { horasPorSemana })],
          proyectos: [proyecto('p1', { horasPresupuestadas })],
          asignaciones: [asignacion('a1', 'c1', 'p1')],
        });
        const r1: ResultadoMotor = calcularModoReal(d, OPCIONES);
        const r2: ResultadoMotor = calcularModoReal(d, OPCIONES);
        expect(r2).toEqual(r1);
        return true;
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-06: subir la prioridad de un proyecto nunca atrasa la fecha de fin de ESE MISMO proyecto', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 99 }),
        fc.integer({ min: 1, max: 99 }),
        (pesoA, pesoB) => {
          const [pesoMenor, pesoMayor] = pesoA <= pesoB ? [pesoA, pesoB] : [pesoB, pesoA];
          const construir = (pesoP1: number) =>
            calcularModoReal(
              datos({
                colaboradores: [colaborador('c1')],
                proyectos: [
                  proyecto('p1', { horasPresupuestadas: 200, pesoPrioridad: pesoP1 }),
                  proyecto('p2', { horasPresupuestadas: 900, pesoPrioridad: 50 }),
                ],
                asignaciones: [], // ambos compiten por el mismo pool, sin asignacion directa
              }),
              OPCIONES,
            ).items.find((i) => i.id === 'p1')!;

          const finMenor = construir(pesoMenor).fechaFinEstimada;
          const finMayor = construir(pesoMayor).fechaFinEstimada;

          if (finMenor === null) return true;
          if (finMayor === null) return false; // mas prioridad y no termina: violacion
          // finMayor (mas prioridad) no puede caer DESPUES de finMenor.
          return diferenciaEnDias(finMayor, finMenor) >= 0;
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('F-08: D18 generalizado - N asignaciones exclusivas superpuestas siempre reparten el 100% del remanente, sin perder ni duplicar horas', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), (n) => {
        const proyectos = Array.from({ length: n }, (_, i) => proyecto(`p${i}`, { horasPresupuestadas: 90000 }));
        const asignaciones = Array.from({ length: n }, (_, i) => asignacion(`a${i}`, 'c1', `p${i}`)); // todas exclusivas
        const r = calcularModoReal(
          datos({ colaboradores: [colaborador('c1')], proyectos, asignaciones }),
          OPCIONES,
        );
        const sumaSemana1 = Array.from({ length: n }, (_, i) => semanaDeItem(r, `p${i}`, HOY)!.horasDirectas).reduce(
          (s, h) => s + h,
          0,
        );
        return Math.abs(sumaSemana1 - 45) < 1e-6;
      }),
      { numRuns: 20 },
    );
  });
});
