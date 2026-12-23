/**
 * EJEMPLOS VERIFICADOS A MANO (D56).
 *
 * Cada prueba plantea un caso chico, hace la cuenta con lápiz en el comentario y comprueba que el motor y las vistas den
 * exactamente ese número. Sirven de oráculo independiente: si alguien cambia una regla, estas cuentas lo avisan.
 *
 * Convenciones: la semana en curso es W1 = lunes 2026-01-05; una jornada es de 9 h (lunes a viernes, 45 h por semana);
 * la eficiencia vale 1 salvo que el ejemplo diga otra cosa; el trimestre fiscal Q2 es dic-ene-feb (Q3 = mar-abr-may).
 */

import { describe, expect, it } from 'vitest';

import { lunesDe } from './calendario';
import { calcularConCotizaciones, calcularModoReal, TOPE_HORIZONTE_SEMANAS } from './motor';
import { PARAMETROS_INICIALES } from './tipos';
import { validarSobreasignacion } from './reglas';
import {
  asignacion,
  ausencia,
  colaborador,
  datos,
  excepcion,
  HOY,
  parametros,
  proyecto,
  semana,
  semanaDeItem,
} from './testUtils';
import { FILTRO_VACIO, resumenSemanal, resumenTrimestral, detalleProyectos } from './vistas';

const OPC = { hoy: HOY, horizonteSemanas: 12 };

const capacidadDe = (r: ReturnType<typeof calcularModoReal>, persona: string, n: number) =>
  r.colaboradores.find((c) => c.id === persona)!.porSemana.find((s) => s.semana === semana(n))!.capacidad;
const finDe = (r: ReturnType<typeof calcularModoReal>, item: string) => r.items.find((i) => i.id === item)!.fechaFinEstimada;
const directasEn = (r: ReturnType<typeof calcularModoReal>, item: string, n: number) =>
  semanaDeItem(r, item, semana(n))?.horasDirectas ?? 0;
const horasEn = (r: ReturnType<typeof calcularModoReal>, item: string, n: number) =>
  semanaDeItem(r, item, semana(n))?.horasTotales ?? 0;

describe('Ejemplo 1 - capacidad efectiva semanal (D7, D14, D15)', () => {
  it('Juan, 45 h, eficiencia 80 %: feriado, vacaciones y horas extra', () => {
    // Semana 0 (la actual, datos reales): 45 h x 0,8 = 36 h.
    // Semana 1: feriado de 9 h -> (45 - 9) x 0,8 = 28,8 h.
    // Semana 2: vacaciones 9 h + 4,5 h extra -> (45 - 9 + 4,5) x 0,8 = 32,4 h (con ausencia cargada no se aplica factor estacional).
    const d = datos({
      colaboradores: [colaborador('juan')],
      parametros: parametros({ eficienciaBase: 0.8 }),
      excepciones: [excepcion(semana(1), 9)],
      ausencias: [ausencia('juan', semana(2), { vacaciones: 9 }, 4.5)],
    });
    const r = calcularModoReal(d, OPC);
    expect(capacidadDe(r, 'juan', 0).horasEfectivas).toBeCloseTo(36, 9);
    expect(capacidadDe(r, 'juan', 1).horasEfectivas).toBeCloseTo(28.8, 9);
    expect(capacidadDe(r, 'juan', 2).horasEfectivas).toBeCloseTo(32.4, 9);
    expect(capacidadDe(r, 'juan', 2).horasNetas).toBeCloseTo(40.5, 9);
  });

  it('un feriado de 9 h a una persona de 22,5 h/semana le saca 4,5 h (escala por jornada, D14)', () => {
    // 9 h x (22,5 / 45) = 4,5 h -> netas 22,5 - 4,5 = 18 h.
    const d = datos({
      colaboradores: [colaborador('pedro', { horasPorSemana: 22.5 })],
      excepciones: [excepcion(semana(0), 9)],
    });
    const c = capacidadDe(calcularModoReal(d, OPC), 'pedro', 0);
    expect(c.horasFeriado).toBeCloseTo(4.5, 9);
    expect(c.horasEfectivas).toBeCloseTo(18, 9);
  });

  it('alta a mitad de semana: entra miércoles, tiene 3 de 5 días -> 45 x 3/5 = 27 h', () => {
    const d = datos({ colaboradores: [colaborador('nuevo', { fechaAlta: '2026-01-07' })] });
    const c = capacidadDe(calcularModoReal(d, OPC), 'nuevo', 0);
    expect(c.horasBase).toBeCloseTo(27, 9);
    expect(c.horasEfectivas).toBeCloseTo(27, 9);
  });

  it('baja el jueves: lunes a jueves = 4 de 5 días -> 36 h', () => {
    const d = datos({ colaboradores: [colaborador('se_va', { fechaBaja: '2026-01-08' })] });
    expect(capacidadDe(calcularModoReal(d, OPC), 'se_va', 0).horasEfectivas).toBeCloseTo(36, 9);
  });

  it('si ausencia + feriado superan la base, la capacidad es 0 (nunca negativa)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      excepciones: [excepcion(semana(0), 9)],
      ausencias: [ausencia('juan', semana(0), { vacaciones: 45 })],
    });
    const c = capacidadDe(calcularModoReal(d, OPC), 'juan', 0);
    expect(c.horasNetas).toBe(0);
    expect(c.horasEfectivas).toBe(0);
  });
});

describe('Ejemplo 2 - fecha de fin de un proyecto con una persona (D5, secciones 8 y 10)', () => {
  const unico = (horas: number, extra = {}) =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: horas })],
      asignaciones: [asignacion('a', 'juan', 'P', { pesoDedicacion: 1, ...extra })],
    });

  it('90 h con Juan al 100 % (45 h/semana): 45 + 45 -> termina el viernes de la semana 1 = 16/01/2026', () => {
    const r = calcularModoReal(unico(90), OPC);
    expect(horasEn(r, 'P', 0)).toBeCloseTo(45, 9);
    expect(horasEn(r, 'P', 1)).toBeCloseTo(45, 9);
    expect(finDe(r, 'P')).toBe('2026-01-16');
  });

  it('100 h: 45 + 45 + 10 h; las 10 h son 9 h el lunes y 1 h el martes -> termina el martes 20/01/2026', () => {
    const r = calcularModoReal(unico(100), OPC);
    expect(horasEn(r, 'P', 2)).toBeCloseTo(10, 9);
    expect(finDe(r, 'P')).toBe('2026-01-20');
  });

  it('al 50 %: 22,5 h por semana; 90 h son 4 semanas justas -> viernes de la semana 3 = 30/01/2026', () => {
    const r = calcularModoReal(unico(90, { pesoDedicacion: 0.5 }), OPC);
    for (let n = 0; n < 4; n++) expect(horasEn(r, 'P', n)).toBeCloseTo(22.5, 9);
    expect(horasEn(r, 'P', 4)).toBe(0);
    expect(finDe(r, 'P')).toBe('2026-01-30');
  });

  it('con eficiencia 80 %: 36 h por semana; 72 h -> 2 semanas -> 16/01/2026', () => {
    const d = { ...unico(72), parametros: parametros({ eficienciaBase: 0.8 }) };
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P', 0)).toBeCloseTo(36, 9);
    expect(finDe(r, 'P')).toBe('2026-01-16');
  });

  it('un feriado de 9 h en la semana 0 deja 36 h: 90 h -> 36 + 45 + 9 -> termina el lunes 19/01/2026', () => {
    const d = { ...unico(90), excepciones: [excepcion(semana(0), 9)] };
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P', 0)).toBeCloseTo(36, 9);
    expect(horasEn(r, 'P', 1)).toBeCloseTo(45, 9);
    expect(horasEn(r, 'P', 2)).toBeCloseTo(9, 9);
    expect(finDe(r, 'P')).toBe('2026-01-19');
  });

  it('la fecha de inicio manda: un proyecto que empieza en la semana 2 no recibe horas antes', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 45, fechaInicio: semana(2) })],
      asignaciones: [asignacion('a', 'juan', 'P', { pesoDedicacion: 1, fechaDesde: semana(2) })],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P', 0) + horasEn(r, 'P', 1)).toBe(0);
    expect(horasEn(r, 'P', 2)).toBeCloseTo(45, 9);
    expect(finDe(r, 'P')).toBe('2026-01-23');
  });
});

describe('Ejemplo 3 - reparto entre proyectos de una persona (D18)', () => {
  it('60 % + 40 %: 27 h y 18 h por semana; cuando A termina, B conserva su 40 % (18 h, D65)', () => {
    // A: 54 h a 27 h/semana -> semanas 0 y 1, termina el viernes 16/01.
    // B (1.000 h): 18 h/semana mientras A está; al terminar A, B sigue con su 40 % (D65 reemplaza al reescalado de D18): 18 h desde la semana 2; lo liberado va al pool.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 54 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.6 }),
        asignacion('a2', 'juan', 'B', { pesoDedicacion: 0.4 }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'A', 0)).toBeCloseTo(27, 9);
    expect(horasEn(r, 'B', 0)).toBeCloseTo(18, 9);
    expect(finDe(r, 'A')).toBe('2026-01-16');
    expect(horasEn(r, 'B', 1)).toBeCloseTo(18, 9);
    expect(horasEn(r, 'B', 2)).toBeCloseTo(18, 9);
    // Lo ocupado por Juan nunca pasa de lo que tiene.
    expect(r.alertasSobreasignacion).toEqual([]);
  });

  it('dos asignaciones sin porcentaje se reparten en partes iguales (22,5 h cada una)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A'), asignacion('a2', 'juan', 'B')],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'A', 0)).toBeCloseTo(22.5, 9);
    expect(horasEn(r, 'B', 0)).toBeCloseTo(22.5, 9);
  });

  it('70 % + 70 % sobreasigna 140 %: la validación de guardado lo rechaza con el porcentaje exacto (7.1)', () => {
    const base = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7 })],
    });
    const v = validarSobreasignacion(
      base,
      { colaboradorId: 'juan', proyectoId: 'B', cotizacionId: null, fechaDesde: HOY, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.7, horasAsignadas: null },
      HOY,
    );
    expect(v[0]!.porcentajeTotal).toBeCloseTo(140, 9);
  });
});

describe('Ejemplo 4 - horas sin fecha "hasta" (D53)', () => {
  it('100 h abiertas, persona sola: 45 + 45 + 10 h directas con cualquier horizonte (despues el proyecto sigue por el pool)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a', 'juan', 'P', { modo: 'horas', horasAsignadas: 100 })],
    });
    for (const horizonteSemanas of [4, 12, 52]) {
      const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas });
      expect(directasEn(r, 'P', 0)).toBeCloseTo(45, 9);
      expect(directasEn(r, 'P', 1)).toBeCloseTo(45, 9);
      expect(directasEn(r, 'P', 2)).toBeCloseTo(10, 9);
      expect(directasEn(r, 'P', 3)).toBe(0);
    }
  });

  it('con otro proyecto al 50 %: las horas toman la otra mitad (22,5 h/semana): 90 h = 4 semanas, la semana 4 trae 10 h directas + 9 h de pool el jueves y viernes (D64)', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 5000 }), proyecto('B', { horasPresupuestadas: 5000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 }),
        asignacion('a2', 'juan', 'B', { modo: 'horas', horasAsignadas: 100 }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    for (let n = 0; n < 4; n++) expect(horasEn(r, 'B', n)).toBeCloseTo(22.5, 9);
    // Semana 4: las 10 h que faltaban se cubren lunes a miércoles; jueves y viernes la asignación ya llegó a su tope y B (sin
    // asignación directa esos días) recibe lo que Juan deja libre: 4,5 h por día (D64, pool día por día).
    expect(horasEn(r, 'B', 4)).toBeCloseTo(19, 9);
    for (let n = 0; n < 8; n++) expect(horasEn(r, 'A', n)).toBeCloseTo(22.5, 9); // el 50 % definido no se reescala
  });
});

describe('Ejemplo 5 - pool del área (sección 8)', () => {
  it('90 h sin nadie asignado y dos personas del área (90 h por semana de pool) -> termina el viernes de la semana 0 = 09/01/2026', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana')],
      proyectos: [proyecto('P', { horasPresupuestadas: 90 })],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P', 0)).toBeCloseTo(90, 9);
    expect(finDe(r, 'P')).toBe('2026-01-09');
  });

  it('dos proyectos sin asignar comparten el pool en partes iguales (45 h cada uno)', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana')],
      proyectos: [proyecto('P1', { horasPresupuestadas: 1000 }), proyecto('P2', { horasPresupuestadas: 1000 })],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P1', 0)).toBeCloseTo(45, 9);
    expect(horasEn(r, 'P2', 0)).toBeCloseTo(45, 9);
  });

  it('el peso de prioridad reparte en proporción: peso 3 y peso 1 -> 67,5 h y 22,5 h de 90 h', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana')],
      proyectos: [
        proyecto('P1', { horasPresupuestadas: 1000, pesoPrioridad: 3 }),
        proyecto('P2', { horasPresupuestadas: 1000, pesoPrioridad: 1 }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    expect(horasEn(r, 'P1', 0)).toBeCloseTo(67.5, 9);
    expect(horasEn(r, 'P2', 0)).toBeCloseTo(22.5, 9);
  });
});

describe('Ejemplo 6 - horizonte automático y trimestre fiscal (D54)', () => {
  it('90 h terminan el 16/01/2026 (Q2: dic-feb); el cálculo llega hasta el fin del Q3 -> último lunes 25/05/2026', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 90 })],
      asignaciones: [asignacion('a', 'juan', 'P', { pesoDedicacion: 1 })],
    });
    const r = calcularModoReal(d, { hoy: HOY });
    expect(finDe(r, 'P')).toBe('2026-01-16');
    expect(r.semanas[r.semanas.length - 1]).toBe(lunesDe('2026-05-31'));
    expect(r.semanas[r.semanas.length - 1]).toBe('2026-05-25');
    // Y el resumen trimestral muestra Q2 y Q3 completos.
    const t = resumenTrimestral(r, FILTRO_VACIO, 0.8).trimestres.map((x) => x.clave);
    expect(t).toEqual(['2026-Q2', '2026-Q3']);
  });

  it('un proyecto que nunca recibe horas (sin personas) no estira el cálculo hasta el tope', () => {
    const d = datos({ proyectos: [proyecto('P', { horasPresupuestadas: 90 })] });
    const r = calcularModoReal(d, { hoy: HOY });
    expect(finDe(r, 'P')).toBeNull();
    expect(r.semanas.length).toBeLessThan(TOPE_HORIZONTE_SEMANAS / 4);
  });
});

describe('Ejemplo 7 - lo que muestran las vistas (Resumen semanal y trimestral)', () => {
  // Tres personas de 45 h (135 h por semana de capacidad). Un proyecto de 1.000 h con Juan al 100 %.
  const d = datos({
    colaboradores: [colaborador('juan'), colaborador('ana'), colaborador('luz', { area: 'Diseño', subarea: null })],
    proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
    asignaciones: [asignacion('a', 'juan', 'P', { pesoDedicacion: 1 })],
  });
  const r = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 12 });

  it('semana 0: capacidad 135 h; la pool reparte lo que sobra pero P tiene asignación directa, así que ocupa solo las 45 h de Juan', () => {
    const s = resumenSemanal(r, FILTRO_VACIO, 0.8).semanas[0]!;
    expect(s.capacidadTotal).toBeCloseTo(135, 9);
    expect(s.horasOcupadas).toBeCloseTo(45, 9);
    expect(s.horasLibres).toBeCloseTo(90, 9);
  });

  it('objetivo 80 % de la capacidad base: 0,8 x 135 = 108 h; faltan 108 - 45 = 63 h; está por debajo', () => {
    const s = resumenSemanal(r, FILTRO_VACIO, 0.8).semanas[0]!;
    expect(s.objetivoHoras).toBeCloseTo(108, 9);
    expect(s.bajoObjetivo).toBe(true);
    expect(s.horasFaltantesParaObjetivo).toBeCloseTo(63, 9);
  });

  it('% de ocupación del período = ocupadas / capacidad x 100; horas por vender = capacidad - ocupadas', () => {
    const k = resumenSemanal(r, FILTRO_VACIO, 0.8).kpis;
    expect(k.porcentajeOcupacion).toBeCloseTo((k.horasOcupadas / k.capacidadTotal) * 100, 9);
    expect(k.horasPorVender).toBeCloseTo(k.capacidadTotal - k.horasOcupadas, 9);
    expect(k.horasOcupadas).toBeCloseTo(45 * r.semanas.filter((s) => s >= HOY).length, 6); // 45 h por cada semana de la proyección
  });

  it('filtrando el área Diseño (solo Luz): capacidad 45 h y objetivo 0,8 x 45 = 36 h; la suma de las áreas da 108 h', () => {
    const diseño = resumenSemanal(r, { ...FILTRO_VACIO, areas: ['Diseño'] }, 0.8).semanas[0]!;
    const simulacion = resumenSemanal(r, { ...FILTRO_VACIO, areas: ['Simulacion'] }, 0.8).semanas[0]!;
    expect(diseño.capacidadTotal).toBeCloseTo(45, 9);
    expect(diseño.objetivoHoras).toBeCloseTo(36, 9);
    expect(simulacion.objetivoHoras).toBeCloseTo(72, 9);
    expect(diseño.objetivoHoras + simulacion.objetivoHoras).toBeCloseTo(108, 9);
  });

  it('objetivo trimestral: el mismo 80 % por la capacidad base de todas las semanas del trimestre', () => {
    const q = resumenTrimestral(r, FILTRO_VACIO, 0.8).trimestres;
    for (const t of q) expect(t.objetivoHoras).toBeCloseTo(0.8 * 135 * t.semanas, 6);
    // y la suma de las capacidades de los trimestres es la del motor
    expect(q.reduce((s, t) => s + t.capacidadTotal, 0)).toBeCloseTo(r.agregadoPorSemana.reduce((s, x) => s + x.capacidadTotal, 0), 6);
  });

  it('detalle por proyecto: horas totales, repartidas y sin cubrir suman las presupuestadas', () => {
    const fila = detalleProyectos(r, FILTRO_VACIO).find((f) => f.id === 'P')!;
    expect(fila.horasAsignadas + fila.horasSinCubrir).toBeCloseTo(1000, 6);
    expect(fila.horasAsignadas).toBeCloseTo(45 * r.semanas.filter((s) => s >= HOY).length, 6);
  });
});

describe('Ejemplo 8 - cotización incorporada (modelo paralelo, N-3)', () => {
  it('incorporar una cotización no mueve la fecha de fin de un proyecto real con asignación directa', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 90 })],
      asignaciones: [asignacion('a', 'juan', 'P', { pesoDedicacion: 1 })],
    });
    const sin = calcularModoReal(d, OPC);
    const con = calcularConCotizaciones(d, [], OPC);
    expect(finDe(con, 'P')).toBe(finDe(sin, 'P'));
    expect(PARAMETROS_INICIALES.objetivoOcupacion).toBe(0.8);
  });
});
