/**
 * Plan de pruebas (docs/test-plan.md) - Categoria C: modos de asignacion.
 *
 * Colaborador de referencia: 45 h/semana (9 h/dia, lunes a viernes). Los proyectos se
 * dimensionan para completarse en una cantidad de semanas facil de calcular a mano.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias, viernesDe } from './calendario';
import { calcularModoReal, calcularConCotizaciones } from './motor';
import { validarAsignacion, validarSobreasignacion, type AsignacionPropuesta } from './reglas';
import { asignacion, colaborador, cotizacion, datos, proyecto, semanaDeItem } from './testUtils';

const W1 = '2026-01-05';
const W2 = sumarDias(W1, 7);
const OPCIONES = { hoy: W1, horizonteSemanas: 4 };

describe('C - modos de asignacion', () => {
  it('C-01: 1 persona -> 1 proyecto, dedicacion exclusiva', () => {
    // 45 h/semana cubren exactamente las 45 h del proyecto en la semana 1.
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.horasAsignadas).toBe(45);
    expect(item.fechaFinEstimada).toBe(viernesDe(W1));
  });

  it('C-02: N personas -> 1 proyecto, exclusivas, igual prioridad implicita', () => {
    // 2 personas x 45 h = 90 h/semana, proyecto de 90 h: se cubre justo en la semana 1.
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
      asignaciones: [asignacion('a1', 'c1', 'p1'), asignacion('a2', 'c2', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.horasAsignadas).toBe(90);
    expect(item.fechaFinEstimada).toBe(viernesDe(W1));
  });

  it('C-03: N personas -> 1 proyecto, pesos explicitos distintos (0.6 / 0.4)', () => {
    // c1 aporta 45x0.6=27 h/dia... en terminos semanales: 45x0.6=27 (total semanal de
    // su jornada) -> 27 h/semana a p1; c2 aporta 45x0.4=18 h/semana a p1. Total = 45 h,
    // exactamente lo presupuestado: se cubre en la semana 1 solo con horas DIRECTAS.
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.6 }),
        asignacion('a2', 'c2', 'p1', { pesoDedicacion: 0.4 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    const semana1 = semanaDeItem(r, 'p1', W1)!;
    expect(semana1.horasDirectas).toBe(45);
    expect(semana1.horasPool).toBe(0);
  });

  it('C-04: asignacion con fechaHasta anterior al fin del proyecto deja de aportar horas DIRECTAS despues', () => {
    // c1 asignado exclusivo a p1 solo durante la semana 1 (fechaHasta = viernes W1).
    // p1 necesita 2 semanas de trabajo (90 h). En la semana 2 ya no hay asignacion
    // directa vigente: horasDirectas de esa semana tiene que ser 0 (aunque el propio
    // c1, al quedar sin asignacion, vuelque su capacidad al pool de su area y ese pool
    // pueda terminar alimentando a p1 de todos modos - eso se verifica aparte).
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 90 })],
      asignaciones: [asignacion('a1', 'c1', 'p1', { fechaHasta: viernesDe(W1) })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const semana2 = semanaDeItem(r, 'p1', W2)!;
    expect(semana2.horasDirectas).toBe(0);
    // Al ser el unico colaborador del area/subarea de p1, su capacidad liberada SI
    // vuelve a p1, pero via el pool (D12): confirma que "dejar de aportar" es a nivel
    // de asignacion directa, no que la persona desaparezca del calculo.
    expect(semana2.horasPool).toBe(45);
  });

  it('C-05: asignacion que empieza despues del inicio del proyecto no aporta antes de su fechaDesde', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 90, fechaInicio: W1 })],
      asignaciones: [asignacion('a1', 'c1', 'p1', { fechaDesde: W2 })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const semana1 = semanaDeItem(r, 'p1', W1)!;
    // Sin nadie asignado en la semana 1 y sin pool (unico colaborador ya esta "reservado"
    // para cuando arranque en W2, pero antes de W2 no tiene ninguna asignacion activa:
    // su capacidad de esa semana 1 tambien cae al pool de su area, y como p1 es el unico
    // item de esa area, la vuelve a recibir via pool).
    expect(semana1.horasDirectas).toBe(0);
  });

  it('C-06: asignacion de un solo dia habil (lunes de W1 a lunes de W1)', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 900 })], // nunca se cubre del todo
      asignaciones: [asignacion('a1', 'c1', 'p1', { fechaDesde: W1, fechaHasta: W1 })],
    });
    const r = calcularModoReal(d, OPCIONES);
    const semana1 = semanaDeItem(r, 'p1', W1)!;
    // Solo 1 de los 5 dias habiles de la semana: 45/5 = 9 h ese dia. El resto de la
    // semana esa persona no tiene asignacion directa a p1 (aporta al pool, que vuelve
    // a p1 igual por ser el unico item - de ahi que horasDirectas por si solo sea 9,
    // aunque el total de la semana termine siendo mayor via pool).
    expect(semana1.horasDirectas).toBe(9);
  });

  it('C-07: asignacion con rango totalmente fuera del horizonte calculado no aporta nada', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { fechaDesde: '2030-01-07', fechaHasta: '2030-01-11' }),
      ],
    });
    // Horizonte corto (4 semanas desde hoy): 2030 queda muy afuera. La asignacion en si
    // no aporta nada DIRECTO (nunca esta vigente dentro de las semanas calculadas); el
    // colaborador, al no tener ninguna asignacion activa, vuelca su capacidad entera al
    // pool de su area, y como p1 es el unico item de esa area la termina recibiendo
    // igual - por eso se verifica horasDirectas, no el total.
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBe(0);
  });

  it('C-08: 1 persona -> N proyectos exclusivos, sin superposicion de fechas', () => {
    // c1 exclusivo en p1 solo durante la semana 1 (fechaHasta = viernes W1), y exclusivo
    // en p2 recien desde la semana 2 (fechaDesde = W2): cada semana, el 100% de su
    // capacidad va a un solo proyecto por vez, sin conflicto.
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 45 }),
        proyecto('p2', { horasPresupuestadas: 45, fechaInicio: W2 }),
      ],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { fechaHasta: viernesDe(W1) }),
        asignacion('a2', 'c1', 'p2', { fechaDesde: W2 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBe(45);
    expect(semanaDeItem(r, 'p2', W2)!.horasDirectas).toBe(45);
  });

  it('C-09: 1 persona -> 2 proyectos exclusivos SUPERPUESTOS: remanente 50/50 (D18, caso base)', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 900 }), proyecto('p2', { horasPresupuestadas: 900 })],
      asignaciones: [asignacion('a1', 'c1', 'p1'), asignacion('a2', 'c1', 'p2')],
    });
    const r = calcularModoReal(d, OPCIONES);
    // Ninguna tiene peso explicito: se reparten en partes iguales (remanente/2 cada una).
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasDirectas).toBeCloseTo(22.5, 9);
  });

  it('C-10: 1 persona -> 3 proyectos exclusivos superpuestos: remanente en tercios (D18 generalizado)', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 900 }),
        proyecto('p2', { horasPresupuestadas: 900 }),
        proyecto('p3', { horasPresupuestadas: 900 }),
      ],
      asignaciones: [
        asignacion('a1', 'c1', 'p1'),
        asignacion('a2', 'c1', 'p2'),
        asignacion('a3', 'c1', 'p3'),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    const esperado = 45 / 3; // 15 h/semana cada una
    for (const id of ['p1', 'p2', 'p3']) {
      expect(semanaDeItem(r, id, W1)!.horasDirectas).toBeCloseTo(esperado, 9);
    }
  });

  it('C-13: D65 - al concluir una de las explicitas, las que siguen conservan su % (lo liberado va al pool, no se reparte)', () => {
    // c1 con 3 asignaciones explicitas de 1/3 cada una a p1, p2, p3, todas superpuestas.
    // p1 tiene solo 1 semana de trabajo (45 h a 1/3 de peso => se cubre con 15h/semana,
    // 3 semanas), mientras p2 y p3 necesitan mucho mas. Cuando p1 concluye (agota sus
    // horas), su 1/3 de peso se reparte entre p2 y p3 (que quedan a 1/2 cada una), NO
    // al pool general (D18).
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 15 }), // se cubre en 1 semana a 1/3 de peso (45/3=15)
        proyecto('p2', { horasPresupuestadas: 900 }),
        proyecto('p3', { horasPresupuestadas: 900 }),
      ],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { pesoDedicacion: 1 / 3 }),
        asignacion('a2', 'c1', 'p2', { pesoDedicacion: 1 / 3 }),
        asignacion('a3', 'c1', 'p3', { pesoDedicacion: 1 / 3 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    // Semana 1: p1 todavia activo, 45/3=15 h cada uno.
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(15, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasDirectas).toBeCloseTo(15, 9);
    expect(semanaDeItem(r, 'p3', W1)!.horasDirectas).toBeCloseTo(15, 9);
    // Semana 2: p1 ya cerro sus 15 h en la semana 1 (deja de "necesitar"), pero sigue
    // apareciendo en `porSemana` (su rango de fechas sigue vigente) con 0 horas nuevas.
    // D65: su 1/3 NO se reparte entre p2 y p3: cada una conserva su 1/3 -> 15 h; lo liberado (15 h) va al pool.
    expect(semanaDeItem(r, 'p1', W2)!.horasTotales).toBe(0);
    expect(semanaDeItem(r, 'p2', W2)!.horasDirectas).toBeCloseTo(15, 9);
    expect(semanaDeItem(r, 'p3', W2)!.horasDirectas).toBeCloseTo(15, 9);
  });

  it('C-14: D18 - si la asignacion que concluye era la UNICA de la persona, su remanente cae al pool normal', () => {
    // c1 solo tiene una asignacion (a p1, exclusiva). Al cubrir sus horas en la semana
    // 1, no hay "otra asignacion de la misma persona" con la que compartir: el
    // remanente de c1 en la semana 2 va al pool general de su area, no a ningun otro
    // proyecto en particular (aca no hay ningun otro proyecto, asi que simplemente
    // queda sin item que lo consuma).
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })], // se cubre justo en la semana 1
      asignaciones: [asignacion('a1', 'c1', 'p1')],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasAcumuladas).toBe(45);
    // p1 ya esta cubierto: no vuelve a aparecer en semanas siguientes con mas horas.
    const semana2 = r.items.find((i) => i.id === 'p1')!.porSemana.find((s) => s.semana === W2);
    expect(semana2 === undefined || semana2.horasTotales === 0).toBe(true);
  });

  it('C-16: pool insuficiente para 2 proyectos que compiten: reparto proporcional con saturacion (water-filling)', () => {
    // c1 sin ninguna asignacion directa: sus 45 h/semana van enteras al pool de su
    // area. p1 (peso 60) necesita solo 9 h (se satura enseguida); p2 (peso 40) necesita
    // mucho mas. Reparto proporcional: cuota de p1 = 45x60/100=27, pero solo necesita 9
    // -> se satura en 9, sobran 18 que se redistribuyen enteros a p2 (unico activo que
    // queda) -> p2 recibe 45-9=36.
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 9, pesoPrioridad: 60 }),
        proyecto('p2', { horasPresupuestadas: 900, pesoPrioridad: 40 }),
      ],
      asignaciones: [],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasPool).toBeCloseTo(9, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasPool).toBeCloseTo(36, 9);
  });

  it('C-17: cambiar la prioridad de un proyecto afecta la fecha de OTRO que comparte el mismo pool', () => {
    // Mismo escenario de C-16 pero con p1 y p2 con prioridad IGUAL (50/50): p1 (9 h)
    // se satura con su cuota de 22.5, sobran 22.5-9=13.5 que van enteros a p2 (unico
    // activo restante) -> p2 recibe 45-9=36 de todos modos (mismo resultado que C-16
    // en este caso particular, porque p1 se satura en ambos escenarios). El punto de
    // este caso es confirmar que SI p1 no llegara a saturarse (necesidad grande), su
    // prioridad relativa SI cambia lo que le queda a p2.
    const bajaPrioridadP1 = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 900, pesoPrioridad: 20 }),
        proyecto('p2', { horasPresupuestadas: 900, pesoPrioridad: 80 }),
      ],
      asignaciones: [],
    });
    const altaPrioridadP1 = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 900, pesoPrioridad: 80 }),
        proyecto('p2', { horasPresupuestadas: 900, pesoPrioridad: 20 }),
      ],
      asignaciones: [],
    });
    const r1 = calcularModoReal(bajaPrioridadP1, OPCIONES);
    const r2 = calcularModoReal(altaPrioridadP1, OPCIONES);
    // Con prioridad 20/80: p1 recibe 45x20/100=9; con 80/20: p1 recibe 45x80/100=36.
    expect(semanaDeItem(r1, 'p1', W1)!.horasPool).toBeCloseTo(9, 9);
    expect(semanaDeItem(r2, 'p1', W1)!.horasPool).toBeCloseTo(36, 9);
    // p2 (el "otro" proyecto) recibe exactamente lo contrario: subir la prioridad de
    // p1 le quita horas y por lo tanto podria atrasar su fecha de fin.
    expect(semanaDeItem(r1, 'p2', W1)!.horasPool).toBeCloseTo(36, 9);
    expect(semanaDeItem(r2, 'p2', W1)!.horasPool).toBeCloseTo(9, 9);
  });

  it('C-18: persona que se suma a mitad de proyecto solo aporta desde su fechaDesde', () => {
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 900 })],
      asignaciones: [
        asignacion('a1', 'c1', 'p1'),
        asignacion('a2', 'c2', 'p1', { fechaDesde: W2 }),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBe(45); // solo c1
    expect(semanaDeItem(r, 'p1', W2)!.horasDirectas).toBe(90); // c1 + c2
  });

  it('C-19: persona que se quita a mitad de proyecto deja de aportar despues de su fechaHasta', () => {
    const d = datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 900 })],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { fechaHasta: viernesDe(W1) }),
        asignacion('a2', 'c2', 'p1'),
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBe(90); // c1 + c2
    expect(semanaDeItem(r, 'p1', W2)!.horasDirectas).toBe(45); // solo c2
  });

  it('C-20: proyecto sin nadie asignado y sin nadie en su area/subarea nunca avanza, sin crash', () => {
    const d = datos({
      colaboradores: [colaborador('c1', { area: 'Otra', subarea: null })],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45, area: 'Simulacion', subarea: 'Procesos' })],
      asignaciones: [],
    });
    const r = calcularModoReal(d, OPCIONES);
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.horasAsignadas).toBe(0);
    expect(item.fechaFinEstimada).toBeNull();
    expect(item.horasSinCubrir).toBe(45);
  });

  it('C-21: proyecto cubierto enteramente por pool (soloPool=true) sin perder validez de calculo', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 45 })],
      asignaciones: [], // ninguna asignacion directa: todo llega por pool
    });
    const r = calcularModoReal(d, OPCIONES);
    const item = r.items.find((i) => i.id === 'p1')!;
    expect(item.soloPool).toBe(true);
    expect(item.horasAsignadas).toBe(45);
    expect(item.fechaFinEstimada).toBe(viernesDe(W1));
  });

  it('C-11: sobreasignacion con destino PROYECTO se bloquea al guardar (seccion 7.1)', () => {
    const c = colaborador('juan');
    const p1 = proyecto('p1', { horasPresupuestadas: 450 });
    const p2 = proyecto('p2', { horasPresupuestadas: 450 });
    const base = datos({
      colaboradores: [c],
      proyectos: [p1, p2],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.7, fechaHasta: '2026-06-30' })],
    });
    const propuesta: AsignacionPropuesta = {
      colaboradorId: 'juan',
      proyectoId: 'p2',
      cotizacionId: null,
      fechaDesde: W1,
      fechaHasta: '2026-06-30',
      modo: 'porcentaje',
      pesoDedicacion: 0.5, // 0.7 + 0.5 = 1.2 > 1
      horasAsignadas: null,
    };
    const resultado = validarAsignacion(base, propuesta, W1);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.length).toBeGreaterThan(0);
  });

  it('C-12: la misma sobreasignacion con destino COTIZACION tambien se rechaza (decision del usuario, 2026-11-05; antes solo avisaba, seccion 7.2)', () => {
    const c = colaborador('juan');
    const p1 = proyecto('p1', { horasPresupuestadas: 450 });
    const cot = cotizacion('c1');
    const base = datos({
      colaboradores: [c],
      proyectos: [p1],
      cotizaciones: [cot],
      asignaciones: [asignacion('a1', 'juan', 'p1', { pesoDedicacion: 0.7, fechaHasta: '2026-06-30' })],
    });
    const propuesta: AsignacionPropuesta = {
      colaboradorId: 'juan',
      proyectoId: null,
      cotizacionId: 'c1',
      fechaDesde: W1,
      fechaHasta: '2026-06-30',
      modo: 'porcentaje',
      pesoDedicacion: 0.5,
      horasAsignadas: null,
    };
    const resultado = validarAsignacion(base, propuesta, W1);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.length).toBeGreaterThan(0);
  });

  it('C-22: modo "horas" convierte a fraccion usando la capacidad real del rango completo de la asignacion', () => {
    // c1 (45 h/semana) con 90 h asignadas EN HORAS durante 2 semanas completas (W1-W2):
    // capacidad real del rango = 45+45=90 -> peso = 90/90 = 1.0 (equivalente a exclusiva).
    const c = colaborador('juan');
    const p1 = proyecto('p1', { horasPresupuestadas: 450 });
    const base = datos({ colaboradores: [c], proyectos: [p1] });
    const violaciones = validarSobreasignacion(
      base,
      {
        colaboradorId: 'juan',
        proyectoId: 'p1',
        cotizacionId: null,
        fechaDesde: W1,
        fechaHasta: sumarDias(W2, 4), // viernes de W2: 2 semanas completas
        modo: 'horas',
        pesoDedicacion: null,
        horasAsignadas: 90,
      },
      W1,
    );
    // 90 h sobre 90 h de capacidad real = exactamente 100%: no llega a sobreasignar.
    expect(violaciones).toEqual([]);
  });
});

describe('C - proyecto vs cotizacion (D-escenario)', () => {
  it('C-15 / D18 combinado con "exclusiva": 1 explicita (40%) + 2 exclusivas se reparten el 60% restante', () => {
    const d = datos({
      colaboradores: [colaborador('c1')],
      proyectos: [
        proyecto('p1', { horasPresupuestadas: 900 }),
        proyecto('p2', { horasPresupuestadas: 900 }),
        proyecto('p3', { horasPresupuestadas: 900 }),
      ],
      asignaciones: [
        asignacion('a1', 'c1', 'p1', { pesoDedicacion: 0.4 }),
        asignacion('a2', 'c1', 'p2'), // exclusiva, sin peso
        asignacion('a3', 'c1', 'p3'), // exclusiva, sin peso
      ],
    });
    const r = calcularModoReal(d, OPCIONES);
    // p1: 45 x 0.4 = 18. Remanente 60% (27 h) se reparte por igual entre p2 y p3: 13.5 c/u.
    expect(semanaDeItem(r, 'p1', W1)!.horasDirectas).toBeCloseTo(18, 9);
    expect(semanaDeItem(r, 'p2', W1)!.horasDirectas).toBeCloseTo(13.5, 9);
    expect(semanaDeItem(r, 'p3', W1)!.horasDirectas).toBeCloseTo(13.5, 9);
  });

  it('cotizacion con prioridad alta le gana pool a un proyecto confirmado de prioridad baja (regla confirmada #7)', () => {
    const c = colaborador('c1');
    const p1 = proyecto('p1', { horasPresupuestadas: 900, pesoPrioridad: 10 });
    const cot = cotizacion('cot1', { horasTotales: 900, pesoPrioridad: 90 });
    const d = datos({
      colaboradores: [c],
      proyectos: [p1],
      cotizaciones: [cot],
      asignaciones: [],
      asignacionesCotizacion: [],
    });
    const r = calcularConCotizaciones(d, ['cot1'], OPCIONES);
    // Pool 45h repartido 10/90: p1 recibe 4.5, la cotizacion recibe 40.5 - le "gana" el
    // pool al proyecto confirmado, tal como confirmo el usuario que debia pasar.
    expect(semanaDeItem(r, 'p1', W1)!.horasPool).toBeCloseTo(4.5, 9);
    expect(semanaDeItem(r, 'cot1', W1)!.horasPool).toBeCloseTo(40.5, 9);
  });
});
