/**
 * VALIDACION DE REQUISITOS (QA independiente) - motor de calculo y cotizaciones.
 *
 * Trazabilidad contra `docs/especificacion-original.md` (secciones 1 a 19) y las decisiones
 * posteriores de `DECISIONES.md` (D1..D44, que prevalecen sobre la especificacion).
 * Complementa los tests existentes: solo agrega lo que no tenia prueba o la tenia a medias.
 *
 * Convenciones:
 *  - Numeros chicos, calculados a mano en el comentario de cada caso.
 *  - Colaborador de referencia: 45 h/semana = 9 h por dia habil (lunes a viernes), eficiencia 1.
 *  - W1 = lunes 2026-01-05; hoy = W1 (la semana en curso usa datos reales, sin factor estacional).
 *  - `it.fails(...)` marca un HALLAZGO: el requisito dice una cosa y el sistema hace otra. Ese
 *    test queda en verde mientras el defecto exista; el dia que se corrija pasa a rojo y hay
 *    que cambiarlo por `it(...)`. No se toco el codigo de produccion.
 */

import { describe, expect, it } from 'vitest';

import { sumarDias } from './calendario';
import { armarEscenario } from './escenario';
import { calcular, calcularConCotizaciones, calcularModoReal, type ResultadoMotor } from './motor';
import { validarAsignacion, type AsignacionPropuesta } from './reglas';
import type { Asignacion, DatosModelo, TramoArea, TramoCotizacion } from './tipos';
import {
  asignacion,
  asignacionCotizacion,
  ausencia,
  colaborador,
  cotizacion,
  datos,
  excepcion,
  HOY,
  pausa,
  proyecto,
  semana,
  semanaDeColaborador,
  semanaDeItem,
  W1,
} from './testUtils';
import {
  detalleProyectos,
  FILTRO_VACIO,
  filasCotizaciones,
  impactoEnProyectosReales,
  resumenSemanal,
} from './vistas';

const OPC = { hoy: HOY, horizonteSemanas: 6 };

const tramoArea = (
  id: string,
  area: string,
  subarea: string | null,
  horas: number,
  over: Partial<TramoArea> = {},
): TramoArea => ({ id, area, subarea, horasPresupuestadas: horas, porcentajeAvance: null, horasConsumidas: null, ...over });

const tramoCot = (id: string, area: string, subarea: string | null, horas: number): TramoCotizacion => ({
  id,
  area,
  subarea,
  horasTotales: horas,
});

const item = (r: ResultadoMotor, id: string) => r.items.find((i) => i.id === id)!;
const directas = (r: ResultadoMotor, id: string, n: number) => semanaDeItem(r, id, semana(n))!.horasDirectas;
const delPool = (r: ResultadoMotor, id: string, n: number) => semanaDeItem(r, id, semana(n))!.horasPool;

function propuesta(over: Partial<AsignacionPropuesta> = {}): AsignacionPropuesta {
  return {
    colaboradorId: 'juan',
    proyectoId: 'B',
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: 0.5,
    horasAsignadas: null,
    ...over,
  };
}

/** Congela recursivamente: si el motor intentara escribir en los datos de entrada, explota. */
function congelar<T>(x: T): T {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as object)) congelar(v);
  }
  return x;
}

// ===========================================================================
// Secciones 3, 4 y 24.3 - Motor unico y prueba de consistencia
// ===========================================================================

/**
 * Mundo "complicado" a proposito: varias areas, topes (en % y en horas), asignaciones en horas,
 * porcentaje del proyecto, pausa, ausencia, feriado y tres cotizaciones (una con varias areas y
 * una ya convertida).
 */
function mundoComplicado(): DatosModelo {
  return datos({
    colaboradores: [
      colaborador('juan'), // Simulacion / Procesos, 45 h
      colaborador('ana', { area: 'Diseño', subarea: null, horasPorSemana: 40 }),
      colaborador('gus', { area: 'Gestion', subarea: null }),
    ],
    ausencias: [ausencia('ana', W1, { vacaciones: 10 })],
    excepciones: [excepcion(semana(1), 9)],
    proyectos: [
      // Varias areas: Diseño 90 h + Simulacion/Procesos 45 h = 135 h.
      proyecto('pMulti', {
        area: 'Diseño',
        subarea: null,
        horasPresupuestadas: 135,
        fechaDeadline: sumarDias(semana(1), 4),
        tramos: [tramoArea('d', 'Diseño', null, 90), tramoArea('s', 'Simulacion', 'Procesos', 45)],
      }),
      proyecto('pSimple', {
        horasPresupuestadas: 200,
        pesoPrioridad: 60,
        pausas: [pausa('x', '2026-01-14', '2026-01-20')],
      }),
      proyecto('pHoras', { area: 'Diseño', subarea: null, horasPresupuestadas: 100 }),
    ],
    asignaciones: [
      // Juan, en horas: 40 h entre W1 y W2.
      asignacion('a1', 'juan', 'pSimple', { modo: 'horas', horasAsignadas: 40, fechaHasta: sumarDias(semana(1), 4) }),
      // Ana: 50 % con tope de 50 h del proyecto (en horas).
      asignacion('a2', 'ana', 'pHoras', { pesoDedicacion: 0.5, topeHorasProyecto: 50 }),
      // Ana, exclusiva en la parte Diseño de pMulti, con tope del 50 % del proyecto.
      asignacion('a3', 'ana', 'pMulti', { topePorcentajeProyecto: 0.5 }),
      // Gus (Gestion) representa a Simulacion/Procesos con el 20 % del proyecto entero (27 h).
      asignacion('a4', 'gus', 'pMulti', {
        pesoDedicacion: 0.2,
        porcentajeSobre: 'proyecto',
        areaRepresentada: 'Simulacion',
        subareaRepresentada: 'Procesos',
      }),
    ],
    cotizaciones: [
      cotizacion('q1', { horasTotales: 150, pesoPrioridad: 40 }),
      cotizacion('q2', {
        area: 'Diseño',
        subarea: null,
        horasTotales: 60,
        tramos: [tramoCot('qd', 'Diseño', null, 40), tramoCot('qs', 'Simulacion', 'Procesos', 20)],
      }),
      cotizacion('q3', { horasTotales: 45, proyectoConvertidoId: 'pSimple' }),
    ],
    asignacionesCotizacion: [
      asignacionCotizacion('x1', 'juan', 'q1', { pesoDedicacion: 0.6 }),
      asignacionCotizacion('x2', 'gus', 'q2', { areaRepresentada: 'Diseño' }),
      asignacionCotizacion('x3', 'ana', 'q3'),
    ],
  });
}

describe('S4/S24.3 - consistencia: modo con cotizacion sin cotizaciones == modo real, numero por numero', () => {
  it('con varias areas, topes, asignaciones en horas, pausa, ausencia y feriado', () => {
    const d = mundoComplicado();
    const real = calcularModoReal(d, OPC);
    expect(calcularConCotizaciones(d, [], OPC)).toEqual(real);
    // La capa de calculo es una sola: pasarle el escenario armado a mano da lo mismo.
    expect(calcular(d, armarEscenario(d, []), OPC)).toEqual(real);
  });

  it('las cotizaciones cargadas pero NO tildadas no filtran nada al resultado (equivale a no tenerlas)', () => {
    const d = mundoComplicado();
    const sinCotizaciones: DatosModelo = { ...d, cotizaciones: [], asignacionesCotizacion: [] };
    expect(calcularConCotizaciones(d, [], OPC)).toEqual(calcularConCotizaciones(sinCotizaciones, [], OPC));
  });

  it('tildar una cotizacion ya convertida, o un id que no existe, tampoco cambia nada', () => {
    const d = mundoComplicado();
    const real = calcularModoReal(d, OPC);
    expect(calcularConCotizaciones(d, ['q3'], OPC)).toEqual(real);
    expect(calcularConCotizaciones(d, ['no-existe'], OPC)).toEqual(real);
  });

  it('no es vacua: tildar q1 y q2 agrega 3 items (1 + 2 areas) a los 4 reales y cambia el resultado', () => {
    // Reales: pMulti (2 areas) + pSimple + pHoras = 4 items. q1 = 1 item, q2 = 2 areas = 2 items.
    const d = mundoComplicado();
    const real = calcularModoReal(d, OPC);
    const con = calcularConCotizaciones(d, ['q1', 'q2'], OPC);
    expect(real.items).toHaveLength(4);
    expect(con.items).toHaveLength(7);
    expect(con.cotizacionesIncluidas).toEqual(['q1', 'q2']);
    expect(con).not.toEqual(real);
  });
});

describe('S3 - las cotizaciones jamas escriben en el modelo real (el motor solo lee)', () => {
  it('con los datos de entrada congelados el motor no intenta escribir y da el mismo resultado', () => {
    const d = mundoComplicado();
    const esperado = calcularConCotizaciones(structuredClone(d), ['q1', 'q2'], OPC);
    const congelado = congelar(structuredClone(d));
    expect(() => calcularConCotizaciones(congelado, ['q1', 'q2'], OPC)).not.toThrow();
    expect(calcularConCotizaciones(congelado, ['q1', 'q2'], OPC)).toEqual(esperado);
  });

  it('la fecha de fin de un proyecto real, ya calculada, no se modifica en el objeto del resultado real', () => {
    // El resultado "real" es un objeto aparte: pedir el escenario con cotizacion no lo muta.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('R1', { horasPresupuestadas: 90 })],
      cotizaciones: [cotizacion('q', { horasTotales: 45 })],
    });
    const real = calcularModoReal(d, OPC);
    const antes = structuredClone(real);
    calcularConCotizaciones(d, ['q'], OPC);
    expect(real).toEqual(antes);
  });
});

// ===========================================================================
// Seccion 5 - Asignacion con vigencia temporal
// ===========================================================================

describe('S5 - varias asignaciones del mismo colaborador al mismo proyecto en distintos periodos', () => {
  it('cada periodo tiene su propia dedicacion: 50 % la primera semana, exclusiva la segunda, y despues pool', () => {
    // Juan 45 h. a1: W1 al 50 % = 22,5 h. a2: W2 exclusiva = 45 h. W3 sin asignacion: el proyecto
    // vuelve a depender del pool (Juan aporta sus 45 h al pool y como es el unico candidato lo cubre).
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'P', { fechaDesde: W1, fechaHasta: sumarDias(W1, 4), pesoDedicacion: 0.5 }),
        asignacion('a2', 'juan', 'P', { fechaDesde: semana(1), fechaHasta: sumarDias(semana(1), 4) }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    expect(directas(r, 'P', 0)).toBeCloseTo(22.5, 6);
    expect(directas(r, 'P', 1)).toBeCloseTo(45, 6);
    expect(directas(r, 'P', 2)).toBeCloseTo(0, 6);
    expect(delPool(r, 'P', 2)).toBeCloseTo(45, 6);
    // No se duplica a la persona ni al proyecto: un solo colaborador y un solo item.
    expect(r.colaboradores).toHaveLength(1);
    expect(r.items).toHaveLength(1);
  });
});

// ===========================================================================
// Seccion 6 - Dedicacion en % u horas, siempre contra la capacidad real de cada semana
// ===========================================================================

describe('S6 - conversion %<->horas con la capacidad real de CADA semana (no una equivalencia fija)', () => {
  // Juan 40 h/semana (8 h por dia). W2 tiene 10 h de vacaciones: 40 - 10 = 30 h disponibles.
  const juan40 = colaborador('juan', { horasPorSemana: 40 });
  const vacaciones = ausencia('juan', semana(1), { vacaciones: 10 });
  const finW2 = sumarDias(semana(1), 4); // viernes de W2
  const mundo = (a: Asignacion): DatosModelo =>
    datos({
      colaboradores: [juan40],
      ausencias: [vacaciones],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [a],
    });

  it('50 % = 20 h en la semana de 40 h y 15 h en la de 30 h (el ejemplo literal de la especificacion)', () => {
    const r = calcularModoReal(mundo(asignacion('a', 'juan', 'A', { pesoDedicacion: 0.5 })), OPC);
    expect(directas(r, 'A', 0)).toBeCloseTo(20, 6); // 40 x 0,5
    expect(directas(r, 'A', 1)).toBeCloseTo(15, 6); // 30 x 0,5 (no 20)
  });

  it('35 h cargadas en horas sobre W1+W2 (capacidad 40 + 30 = 70) equivalen al 50 % y dan 20 h / 15 h', () => {
    // peso = 35 / 70 = 0,5 -> misma distribucion que cargar 50 %. No es 17,5 h + 17,5 h.
    const enHoras = calcularModoReal(
      mundo(asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 35, fechaHasta: finW2 })),
      OPC,
    );
    const enPorcentaje = calcularModoReal(
      mundo(asignacion('a', 'juan', 'A', { pesoDedicacion: 0.5, fechaHasta: finW2 })),
      OPC,
    );
    expect(directas(enHoras, 'A', 0)).toBeCloseTo(20, 6);
    expect(directas(enHoras, 'A', 1)).toBeCloseTo(15, 6);
    // Cargar en % o en horas no cambia el resultado: item completo identico.
    expect(item(enHoras, 'A').porSemana).toEqual(item(enPorcentaje, 'A').porSemana);
  });

  it('60 h sobre W1+W2 se reparten en proporcion a la capacidad real de cada semana: 34,29 h y 25,71 h', () => {
    // peso = 60 / 70 = 0,857142...; W1 = 40 x 0,857 = 34,2857; W2 = 30 x 0,857 = 25,7143; suman 60.
    const r = calcularModoReal(
      mundo(asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 60, fechaHasta: finW2 })),
      OPC,
    );
    expect(directas(r, 'A', 0)).toBeCloseTo((60 * 40) / 70, 6);
    expect(directas(r, 'A', 1)).toBeCloseTo((60 * 30) / 70, 6);
    expect(directas(r, 'A', 0) + directas(r, 'A', 1)).toBeCloseTo(60, 6);
  });

  it('pedir 80 h donde solo hay 70 h de capacidad no se recorta en silencio: avisa y usa toda la capacidad', () => {
    // peso = 80/70 > 1 -> aviso "supera la capacidad"; el reparto queda acotado a la capacidad (40 y 30).
    const r = calcularModoReal(
      mundo(asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 80, fechaHasta: finW2 })),
      OPC,
    );
    expect(r.avisos.some((a) => a.includes('supera la capacidad'))).toBe(true);
    expect(directas(r, 'A', 0)).toBeCloseTo(40, 6);
    expect(directas(r, 'A', 1)).toBeCloseTo(30, 6);
  });

  it('el validador de guardado convierte horas a % con la capacidad real: 35 h = 50 % y 50 % + 60 % excede', () => {
    // Juan ya tiene 0,6 de dedicacion en P1 (sin vencimiento). Se propone 35 h en P2 en W1+W2 (= 0,5).
    // 0,6 + 0,5 = 1,1 -> 110 %, excede 10 puntos en las dos semanas; capacidad libre real W2 = 30 x 0,4 = 12 h.
    const d = datos({
      colaboradores: [juan40],
      ausencias: [vacaciones],
      proyectos: [proyecto('P1', { horasPresupuestadas: 1000 }), proyecto('P2', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'P1', { pesoDedicacion: 0.6 })],
    });
    const r = validarAsignacion(
      d,
      propuesta({ proyectoId: 'P2', modo: 'horas', pesoDedicacion: null, horasAsignadas: 35, fechaHasta: finW2 }),
      HOY,
    );
    expect(r.valido).toBe(false);
    expect(r.violaciones).toHaveLength(2);
    const w2 = r.violaciones.find((v) => v.semana === semana(1))!;
    expect(w2.porcentajeTotal).toBeCloseTo(110, 6);
    expect(w2.capacidadHoras).toBeCloseTo(30, 6);
    expect(w2.horasLibres).toBeCloseTo(12, 6); // 30 x (1 - 0,6)
    expect(w2.horasDeExceso).toBeCloseTo(3, 6); // 30 x 0,1
  });
});

// ===========================================================================
// Seccion 6 (peso relativo), 7.2 y 8.1
// ===========================================================================

describe('S6/S7.2 - peso relativo: Juan con 70 + 70 reparte 50 % / 50 % de SUS horas, y el exceso se informa', () => {
  const base = (extra: Partial<DatosModelo> = {}): DatosModelo =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7 })],
      cotizaciones: [cotizacion('B', { horasTotales: 1000 })],
      asignacionesCotizacion: [asignacionCotizacion('a2', 'juan', 'B', { pesoDedicacion: 0.7 })],
      ...extra,
    });

  it('modo real: solo A, 70 % de 45 h = 31,5 h y ninguna alerta', () => {
    const r = calcularModoReal(base(), OPC);
    expect(directas(r, 'A', 0)).toBeCloseTo(31.5, 6);
    expect(r.alertasSobreasignacion).toHaveLength(0);
    expect(semanaDeColaborador(r, 'juan', W1)!.demanda).toBeCloseTo(0.7, 9);
  });

  it('con la cotizacion: 70 + 70 = 140 -> 22,5 h a A y 22,5 h a B (50/50), nunca mas de las 45 h de Juan', () => {
    const r = calcularConCotizaciones(base(), ['B'], OPC);
    expect(directas(r, 'A', 0)).toBeCloseTo(22.5, 6); // 45 x 0,7/1,4
    expect(directas(r, 'B', 0)).toBeCloseTo(22.5, 6);
    const j = semanaDeColaborador(r, 'juan', W1)!;
    expect(j.horasEnAsignaciones).toBeCloseTo(45, 6);
    expect(j.ocupacion).toBeCloseTo(1, 9); // lo repartido nunca supera su capacidad
    // ... pero lo pedido se ve completo: 140 %, exceso de 40 puntos (no se oculta ni se recorta).
    expect(j.demanda).toBeCloseTo(1.4, 9);
    expect(j.sobreasignado).toBe(true);
    expect(j.excesoPuntos).toBeCloseTo(40, 6);
    const alerta = r.alertasSobreasignacion.find((a) => a.semana === W1)!;
    expect(alerta.nombre).toBe('juan');
    expect(alerta.porcentaje).toBeCloseTo(140, 6);
    expect(alerta.excesoPuntos).toBeCloseTo(40, 6);
    expect(alerta.items.map((i) => [i.itemId, Math.round(i.porcentaje)])).toEqual(
      expect.arrayContaining([
        ['A', 70],
        ['B', 70],
      ]),
    );
  });

  it('mezcla % y horas: A al 70 % y B cargada en 31,5 h sobre W1 (= 70 % de 45 h) dan el mismo 50/50', () => {
    const d = base({
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7, fechaHasta: sumarDias(W1, 4) })],
      asignacionesCotizacion: [
        asignacionCotizacion('a2', 'juan', 'B', { modo: 'horas', horasAsignadas: 31.5, fechaHasta: sumarDias(W1, 4) }),
      ],
    });
    const r = calcularConCotizaciones(d, ['B'], OPC);
    expect(directas(r, 'A', 0)).toBeCloseTo(22.5, 6);
    expect(directas(r, 'B', 0)).toBeCloseTo(22.5, 6);
    expect(semanaDeColaborador(r, 'juan', W1)!.demanda).toBeCloseTo(1.4, 6);
  });

  it('S19: la alerta no corrige nada: los datos de entrada quedan exactamente como estaban', () => {
    const d = base();
    const copia = structuredClone(d);
    calcularConCotizaciones(d, ['B'], OPC);
    expect(d).toEqual(copia);
  });
});

describe('S7.1/S7.2/S8.1 - sobreasignacion: bloquea en confirmadas, avisa en cotizaciones, es POR PERSONA', () => {
  const juanConA = (): DatosModelo =>
    datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 }), proyecto('B', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.7 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
    });

  it('7.1: la confirmada se rechaza e informa capacidad libre real y por cuanto se excede (13,5 h libres, 9 h de exceso)', () => {
    // 0,7 + 0,5 = 1,2 -> 120 %, 20 puntos. Capacidad 45 h: libre = 45 x 0,3 = 13,5 h; exceso = 45 x 0,2 = 9 h.
    const r = validarAsignacion(juanConA(), propuesta({ proyectoId: 'B', pesoDedicacion: 0.5 }), HOY);
    expect(r.valido).toBe(false);
    const msg = r.errores.join(' ');
    expect(msg).toMatch(/120 %/);
    expect(msg).toMatch(/20 puntos/);
    expect(msg).toMatch(/13\.5 h/);
    expect(msg).toMatch(/9\.0 h/);
    expect(r.violaciones[0]!.porcentajeTotal).toBeCloseTo(120, 6);
  });

  it('7.2 (decision del usuario, 2026-11-05): la misma carga sobre una cotizacion tambien se rechaza, con el 120 % exacto y sin recortar el numero', () => {
    const r = validarAsignacion(
      juanConA(),
      propuesta({ proyectoId: null, cotizacionId: 'Q', pesoDedicacion: 0.5 }),
      HOY,
    );
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toMatch(/120 %/);
    expect(r.violaciones[0]!.porcentajeTotal).toBeCloseTo(120, 6);
    expect(r.violaciones[0]!.excesoPuntos).toBeCloseTo(20, 6);
  });

  it('8.1: Juan 70 % + Pedro 70 % en el MISMO proyecto (140 % combinado) no se rechaza ni genera aviso', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'P', { pesoDedicacion: 0.7 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7 })],
    });
    const real = validarAsignacion(d, propuesta({ colaboradorId: 'pedro', proyectoId: 'P', pesoDedicacion: 0.7 }), HOY);
    expect(real.valido).toBe(true);
    expect(real.avisos).toEqual([]);
    expect(real.violaciones).toEqual([]);
    const pot = validarAsignacion(
      d,
      propuesta({ colaboradorId: 'pedro', proyectoId: null, cotizacionId: 'Q', pesoDedicacion: 0.7 }),
      HOY,
    );
    expect(pot.valido).toBe(true);
    expect(pot.avisos).toEqual([]);
  });

  it('8.1 en el motor: el proyecto con dos personas al 70 % recibe 63 h/semana y no hay ninguna alerta', () => {
    // 2 personas x 45 h x 0,7 = 63 h/semana al mismo proyecto.
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('pedro')],
      proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'P', { pesoDedicacion: 0.7 }),
        asignacion('a2', 'pedro', 'P', { pesoDedicacion: 0.7 }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    expect(directas(r, 'P', 0)).toBeCloseTo(63, 6);
    expect(r.alertasSobreasignacion).toHaveLength(0);
    expect(semanaDeColaborador(r, 'juan', W1)!.sobreasignado).toBe(false);
  });

  it('7.1: las asignaciones potenciales de una cotizacion no bloquean el guardado de una real', () => {
    // Juan tiene 0,9 potencial en Q; cargar 0,9 real en B es valido (se compara solo contra lo real).
    const d = {
      ...juanConA(),
      asignaciones: [],
      asignacionesCotizacion: [asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.9 })],
    };
    expect(validarAsignacion(d, propuesta({ proyectoId: 'B', pesoDedicacion: 0.9 }), HOY).valido).toBe(true);
  });
});

// ===========================================================================
// Seccion 8 - Prioridad de las asignaciones directas sobre el pool
// ===========================================================================

describe('S8 - directas primero, pool por prioridad, sobrante redistribuido', () => {
  // Juan y Ana: 45 h cada uno, misma subarea (Procesos).
  // A tiene asignacion directa de Juan al 50 % (22,5 h/semana) y NO participa del pool.
  // El pool de la semana = 22,5 h que Juan no reservo + 45 h de Ana (sin asignaciones) = 67,5 h.
  const mundo = (horasC: number, pesoB: number, pesoC: number, pesoA: number | null = 1): DatosModelo =>
    datos({
      colaboradores: [colaborador('juan'), colaborador('ana')],
      proyectos: [
        proyecto('A', { horasPresupuestadas: 1000, pesoPrioridad: pesoA }),
        proyecto('B', { horasPresupuestadas: 1000, pesoPrioridad: pesoB }),
        proyecto('C', { horasPresupuestadas: horasC, pesoPrioridad: pesoC }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 })],
    });

  it('la directa se reserva primero: A recibe sus 22,5 h aunque su prioridad sea ridicula frente a la del pool', () => {
    const r = calcularModoReal(mundo(1000, 3, 1, 0.0001), OPC);
    expect(directas(r, 'A', 0)).toBeCloseTo(22.5, 6);
    expect(delPool(r, 'A', 0)).toBeCloseTo(0, 6);
    expect(item(r, 'A').soloPool).toBe(false);
    expect(item(r, 'B').soloPool).toBe(true);
  });

  it('el pool (67,5 h) se reparte por prioridad 3:1 -> B 50,625 h y C 16,875 h', () => {
    const r = calcularModoReal(mundo(1000, 3, 1), OPC);
    expect(delPool(r, 'B', 0)).toBeCloseTo((67.5 * 3) / 4, 6);
    expect(delPool(r, 'C', 0)).toBeCloseTo((67.5 * 1) / 4, 6);
    expect(delPool(r, 'B', 0) + delPool(r, 'C', 0)).toBeCloseTo(67.5, 6);
  });

  it('el sobrante se redistribuye: C necesita solo 10 h, B se queda con 57,5 h (y 67,5 h la semana siguiente)', () => {
    // Pesos 1:1 -> cuota 33,75 h cada uno; C se satura con 10 h; el resto (57,5 h) va a B.
    // C: 10 h / 33,75 h ofrecidas = 0,296 de la semana -> ceil(0,296 x 5) = 2o dia habil = martes 2026-01-06.
    // Semana 2: C ya termino, B recibe todo el pool: 67,5 h.
    const r = calcularModoReal(mundo(10, 1, 1), OPC);
    expect(delPool(r, 'C', 0)).toBeCloseTo(10, 6);
    expect(delPool(r, 'B', 0)).toBeCloseTo(57.5, 6);
    expect(item(r, 'C').fechaFinEstimada).toBe('2026-01-06');
    expect(delPool(r, 'B', 1)).toBeCloseTo(67.5, 6);
    expect(directas(r, 'A', 1)).toBeCloseTo(22.5, 6);
  });

  it('mismo reparto en modo real y con una cotizacion sin recursos que entra al pool (misma logica)', () => {
    // Con la cotizacion Q (peso 2, 1000 h) tildada compiten B(3), C(1) y Q(2): pesos 3:1:2 sobre 67,5 h.
    const d = {
      ...mundo(1000, 3, 1),
      cotizaciones: [cotizacion('Q', { horasTotales: 1000, pesoPrioridad: 2 })],
    };
    const r = calcularConCotizaciones(d, ['Q'], OPC);
    expect(delPool(r, 'B', 0)).toBeCloseTo((67.5 * 3) / 6, 6); // 33,75
    expect(delPool(r, 'C', 0)).toBeCloseTo((67.5 * 1) / 6, 6); // 11,25
    expect(delPool(r, 'Q', 0)).toBeCloseTo((67.5 * 2) / 6, 6); // 22,5
  });

  it('el pool de una subarea alimenta primero a los proyectos de esa subarea; el sobrante pasa a los del area', () => {
    // OBSERVACION (ver preguntas): esta regla "mixta" esta en el codigo pero no en DECISIONES.md.
    // Procesos tiene 45 h de pool. S (subarea Procesos) necesita 20 h -> las toma. Z (solo area
    // Simulacion, sin subarea) recibe el sobrante: 45 - 20 = 25 h.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('S', { horasPresupuestadas: 20 }),
        proyecto('Z', { subarea: null, horasPresupuestadas: 100 }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    expect(delPool(r, 'S', 0)).toBeCloseTo(20, 6);
    expect(delPool(r, 'Z', 0)).toBeCloseTo(25, 6);
  });
});

// ===========================================================================
// Seccion 10 - Precision de fechas
// ===========================================================================

describe('S10 - fecha de fin exacta al dia y deadline medido al dia', () => {
  const unico = (horas: number, over: Partial<ReturnType<typeof proyecto>> = {}) =>
    calcularModoReal(
      datos({
        colaboradores: [colaborador('juan')],
        proyectos: [proyecto('P', { horasPresupuestadas: horas, ...over })],
        asignaciones: [asignacion('a1', 'juan', 'P', { fechaDesde: over.fechaInicio ?? W1 })],
      }),
      OPC,
    ).items[0]!;

  it('arranca miercoles: 18 h = miercoles + jueves 9 h cada uno -> termina el jueves 2026-01-08', () => {
    // Dias habiles del item: mie, jue, vie. Ofrecido = 27 h; faltan 18 h -> 18/27 = 0,667 -> ceil(0,667 x 3) = 2o dia = jueves.
    expect(unico(18, { fechaInicio: '2026-01-07' }).fechaFinEstimada).toBe('2026-01-08');
  });

  it('arranca miercoles: 27 h exactas = hasta el viernes 2026-01-09 (tres dias de 9 h)', () => {
    expect(unico(27, { fechaInicio: '2026-01-07' }).fechaFinEstimada).toBe('2026-01-09');
  });

  it('arranca miercoles: 30 h = 27 h la primera semana + 3 h el lunes siguiente (2026-01-12)', () => {
    // Semana 2 ofrece 45 h; faltan 3 -> 3/45 = 0,067 -> ceil(0,067 x 5) = 1er dia = lunes.
    expect(unico(30, { fechaInicio: '2026-01-07' }).fechaFinEstimada).toBe('2026-01-12');
  });

  it('deadline el mismo dia de la fecha de fin: cumple (18 h terminan martes, limite martes)', () => {
    const p = unico(18, { fechaDeadline: '2026-01-06' });
    expect(p.fechaFinEstimada).toBe('2026-01-06');
    expect(p.cumpleDeadline).toBe(true);
    expect(p.semanasAtraso).toBe(0);
  });

  it('deadline un dia antes de terminar: NO cumple (19 h terminan el miercoles, limite martes) y atrasa 1 semana', () => {
    // 19 h > 18 h (lunes + martes) -> el trabajo se completa el miercoles. Con limite martes, un dia tarde.
    const p = unico(19, { fechaDeadline: '2026-01-06' });
    expect(p.fechaFinEstimada).toBe('2026-01-07');
    expect(p.cumpleDeadline).toBe(false);
    expect(p.semanasAtraso).toBe(1); // ceil(1 dia / 7)
  });

  // HALLAZGO H-05. `acumuladoHasta` (motor.ts) reparte el total de la semana entre sus dias en forma
  // pareja (horasTotales x dias hasta la fecha / dias de la semana) en vez de usar lo que de verdad se
  // consumio hasta esa fecha. Si el item termina temprano en la semana, "horas faltantes para cumplir"
  // da mas de 0 aunque `cumpleDeadline` sea true (contradiccion interna en la tabla 20.2).
  it('[CORREGIDO H-05] horasFaltantesParaDeadline es 0 cuando el proyecto cumple (18 h, fin martes, limite miercoles)', () => {
    // Real: Lunes+Martes = 18 h cubiertas el martes, limite miercoles -> faltan 0 h.
    // Sistema: acumulado a la fecha = 18 x 3/5 = 10,8 -> informa 7,2 h faltantes.
    const p = unico(18, { fechaDeadline: '2026-01-07' });
    expect(p.cumpleDeadline).toBe(true);
    expect(p.horasFaltantesParaDeadline).toBeCloseTo(0, 6);
  });

  it('[CORREGIDO H-05] horasFaltantesParaDeadline cuenta lo hecho hasta el dia (19 h, limite martes: 18 h hechas, falta 1 h)', () => {
    // Real: hasta el martes se hicieron 9 + 9 = 18 h -> faltan 1 h. Sistema: 19 x 2/5 = 7,6 -> falta 11,4 h.
    const p = unico(19, { fechaDeadline: '2026-01-06' });
    expect(p.horasFaltantesParaDeadline).toBeCloseTo(1, 6);
  });

  it('(control) cuando el consumo es parejo todos los dias (45 h en la semana) la proporcion coincide: 27 h faltan', () => {
    const p = unico(45, { fechaDeadline: '2026-01-06' });
    expect(p.horasFaltantesParaDeadline).toBeCloseTo(27, 6);
  });
});

// ===========================================================================
// Seccion 11 - Impacto de una cotizacion en fechas de proyectos reales
// ===========================================================================

describe('S11/S17 - impacto de una cotizacion SIN recursos en las fechas de los proyectos reales que comparten pool', () => {
  // Procesos: Juan 45 h/semana de pool. Estructuras: Ana 45 h/semana de pool. Luis, exclusivo de R3 (1000 h).
  // Sin cotizacion: R1 (90 h, Procesos) 45 h/sem -> termina viernes de W2 = 2026-01-16.
  //                 R2 (45 h, Estructuras) -> viernes de W1 = 2026-01-09.   R3 (Luis) no llega.
  // Con Q (45 h, peso 1, Procesos, sin recursos): W1 R1 22,5 y Q 22,5; W2 Q 22,5 (se completa) y R1 22,5;
  //   W3 R1 45 -> R1 termina el viernes de W3 = 2026-01-23: +7 dias. R2 y R3 no cambian.
  const mundo = (): DatosModelo =>
    datos({
      colaboradores: [
        colaborador('juan'),
        colaborador('ana', { subarea: 'Estructuras' }),
        colaborador('luis', { subarea: 'Direccion' }),
      ],
      proyectos: [
        proyecto('R1', { horasPresupuestadas: 90 }),
        proyecto('R2', { subarea: 'Estructuras', horasPresupuestadas: 45 }),
        proyecto('R3', { subarea: 'Direccion', horasPresupuestadas: 1000 }),
      ],
      asignaciones: [asignacion('a1', 'luis', 'R3')],
      cotizaciones: [cotizacion('Q', { horasTotales: 45 })],
    });

  it('cada proyecto afectado muestra fin SIN y CON la cotizacion, y la diferencia en dias', () => {
    const d = mundo();
    const sin = calcularConCotizaciones(d, [], OPC);
    const con = calcularConCotizaciones(d, ['Q'], OPC);
    const filas = impactoEnProyectosReales(sin, con);
    const f = (id: string) => filas.find((x) => x.id === id)!;

    expect(f('R1').fechaFinEstimadaSinCotizaciones).toBe('2026-01-16');
    expect(f('R1').fechaFinEstimadaConCotizaciones).toBe('2026-01-23');
    expect(f('R1').diasDeDiferencia).toBe(7);
    expect(f('R2').fechaFinEstimadaSinCotizaciones).toBe('2026-01-09');
    expect(f('R2').diasDeDiferencia).toBe(0); // otro pool: no se afecta
    expect(f('R3').diasDeDiferencia).toBeNull(); // no llega ni con ni sin: no es comparable
    expect(filas[0]!.id).toBe('R1'); // el mas afectado primero
  });

  it('S17: la cotizacion sin recursos se analiza con el pool: su propia fecha probable es el viernes de W2', () => {
    // Q: W1 22,5 h + W2 22,5 h = 45 h; se completa al terminar W2 -> 2026-01-16.
    const q = item(calcularConCotizaciones(mundo(), ['Q'], OPC), 'Q');
    expect(q.soloPool).toBe(true);
    expect(q.horasSinCubrir).toBeCloseTo(0, 6);
    expect(q.fechaFinEstimada).toBe('2026-01-16');
  });

  it('S3/S11: el modo real no cambia por haber calculado antes el escenario con cotizacion', () => {
    const d = mundo();
    const antes = calcularModoReal(d, OPC);
    calcularConCotizaciones(d, ['Q'], OPC);
    expect(calcularModoReal(d, OPC)).toEqual(antes);
    expect(item(antes, 'R1').fechaFinEstimada).toBe('2026-01-16');
  });
});

describe('S17 - cotizacion sin recursos: puede o no absorberse; despues se le agregan recursos y se compara', () => {
  it('con capacidad en su area se absorbe; sin nadie en el area no se puede y se dice (no se disimula)', () => {
    const hayGente = calcularConCotizaciones(
      datos({ colaboradores: [colaborador('juan')], cotizaciones: [cotizacion('Q', { horasTotales: 90 })] }),
      ['Q'],
      OPC,
    );
    // 90 h con 45 h/semana de pool: viernes de W2.
    expect(item(hayGente, 'Q').fechaFinEstimada).toBe('2026-01-16');
    expect(item(hayGente, 'Q').horasSinCubrir).toBeCloseTo(0, 6);

    const sinGente = calcularConCotizaciones(
      datos({
        colaboradores: [colaborador('luz', { area: 'Diseño', subarea: null })],
        cotizaciones: [cotizacion('Q', { horasTotales: 90, fechaDeadline: '2026-01-16' })],
      }),
      ['Q'],
      OPC,
    );
    const q = item(sinGente, 'Q');
    expect(q.horasAsignadas).toBe(0);
    expect(q.horasSinCubrir).toBeCloseTo(90, 6);
    expect(q.fechaFinEstimada).toBeNull();
    expect(q.cumpleDeadline).toBe(false);
    expect(sinGente.avisos.some((a) => a.includes('no llega a cubrir'))).toBe(true);
  });

  it('al agregar un recurso potencial (Juan al 50 %) el resultado cambia: de 2026-01-16 a 2026-01-30', () => {
    // Sin recursos: pool 45 h/sem -> 90 h en 2 semanas. Con Juan al 50 % directo: 22,5 h/sem -> 4 semanas.
    const base = datos({ colaboradores: [colaborador('juan')], cotizaciones: [cotizacion('Q', { horasTotales: 90 })] });
    const conRecurso = {
      ...base,
      asignacionesCotizacion: [asignacionCotizacion('x', 'juan', 'Q', { pesoDedicacion: 0.5 })],
    };
    expect(item(calcularConCotizaciones(base, ['Q'], OPC), 'Q').fechaFinEstimada).toBe('2026-01-16');
    const q = item(calcularConCotizaciones(conRecurso, ['Q'], OPC), 'Q');
    expect(q.fechaFinEstimada).toBe('2026-01-30');
    expect(q.soloPool).toBe(false);
  });
});

// ===========================================================================
// Seccion 12 - Impacto por colaborador, exacto y no promediado
// ===========================================================================

describe('S12 - impacto por colaborador: ocupacion real vs proyectada, exacta por persona', () => {
  // Area con 4 personas. Real: Juan 50 % en A. Cotizacion Q: Juan 70 %, Ana 40 %.
  // Real:      Juan 50 %, Ana 0 %.            Con Q: Juan 120 % (excede 20 puntos), Ana 40 %.
  const mundo = (personas: string[]): DatosModelo =>
    datos({
      colaboradores: personas.map((p) => colaborador(p)),
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'A', { pesoDedicacion: 0.5 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
      asignacionesCotizacion: [
        asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.7 }),
        asignacionCotizacion('x2', 'ana', 'Q', { pesoDedicacion: 0.4 }),
      ],
    });
  const ocup = (r: ResultadoMotor, id: string) => semanaDeColaborador(r, id, W1)!.demanda * 100;

  it('real vs proyectada por persona nombrada, y solo Juan queda sobreasignado', () => {
    const d = mundo(['juan', 'ana', 'pedro', 'luz']);
    const real = calcularModoReal(d, OPC);
    const con = calcularConCotizaciones(d, ['Q'], OPC);
    expect(ocup(real, 'juan')).toBeCloseTo(50, 6);
    expect(ocup(real, 'ana')).toBeCloseTo(0, 6);
    expect(ocup(con, 'juan')).toBeCloseTo(120, 6);
    expect(ocup(con, 'ana')).toBeCloseTo(40, 6);
    expect(ocup(con, 'pedro')).toBeCloseTo(0, 6);
    expect(real.alertasSobreasignacion).toHaveLength(0);
    const alertas = con.alertasSobreasignacion.filter((a) => a.semana === W1);
    expect(alertas.map((a) => a.nombre)).toEqual(['juan']);
    expect(alertas[0]!.excesoPuntos).toBeCloseTo(20, 6);
  });

  it('exacto, no un promedio de area: el 120 % de Juan no depende de cuantas personas tenga el area', () => {
    // Un promedio de area daria (120 + 40 + 0 + 0) / 4 = 40 % con 4 personas, y 80 % con 2. Juan siempre 120 %.
    const con4 = calcularConCotizaciones(mundo(['juan', 'ana', 'pedro', 'luz']), ['Q'], OPC);
    const con2 = calcularConCotizaciones(mundo(['juan', 'ana']), ['Q'], OPC);
    expect(ocup(con4, 'juan')).toBeCloseTo(120, 6);
    expect(ocup(con2, 'juan')).toBeCloseTo(120, 6);
  });

  // H-06 (resuelto). La seccion 12 pide una vista (D25 la ubica en la pestana Cotizaciones) con la ocupacion
  // actual %, la proyectada % y si queda sobreasignado, por colaborador. Ahora la arma `impactoPorColaborador`
  // (capa de vistas, `/api/vista/cotizaciones`, pestana Cotizaciones); el detalle esta en vistasCotizaciones.test.ts.
  it('[H-06] la capa de vistas arma el impacto por colaborador (real vs proyectada) con los numeros del motor', async () => {
    const { impactoPorColaborador } = await import('./vistas');
    const d = mundo(['juan', 'ana', 'pedro', 'luz']);
    const filas = impactoPorColaborador(calcularModoReal(d, OPC), calcularConCotizaciones(d, ['Q'], OPC));
    const juan = filas.find((f) => f.colaboradorId === 'juan')!;
    const ana = filas.find((f) => f.colaboradorId === 'ana')!;
    expect(filas.map((f) => f.colaboradorId).sort()).toEqual(['ana', 'juan']);
    expect(juan.ocupacionRealPromedio).toBeCloseTo(50, 6);
    expect(juan.ocupacionConCotizacionPromedio).toBeCloseTo(120, 6);
    expect(juan.quedaSobreasignado).toBe(true);
    expect(ana.ocupacionConCotizacionPromedio).toBeCloseTo(40, 6);
    expect(ana.quedaSobreasignado).toBe(false);
  });
});

// ===========================================================================
// Seccion 14 - Seleccion de varias cotizaciones
// ===========================================================================

describe('S14 - seleccionar varias cotizaciones recalcula todo con el mismo motor', () => {
  // Juan 45 h de pool. Q1 y Q2: 90 h, peso 1.
  //  Solo Q1:  45 h/sem -> viernes W2 (2026-01-16).
  //  Q1 + Q2:  22,5 h/sem cada una -> 4 semanas -> viernes W4 (2026-01-30) las dos.
  const d = datos({
    colaboradores: [colaborador('juan')],
    cotizaciones: [cotizacion('q1', { horasTotales: 90 }), cotizacion('q2', { horasTotales: 90 })],
  });

  it('con las dos tildadas compiten por el pool y ambas terminan el 2026-01-30', () => {
    const r = calcularConCotizaciones(d, ['q1', 'q2'], OPC);
    expect(directas(r, 'q1', 0) + delPool(r, 'q1', 0)).toBeCloseTo(22.5, 6);
    expect(item(r, 'q1').fechaFinEstimada).toBe('2026-01-30');
    expect(item(r, 'q2').fechaFinEstimada).toBe('2026-01-30');
    const agregado = r.agregadoPorSemana.find((s) => s.semana === W1)!;
    expect(agregado.horasCotizaciones).toBeCloseTo(45, 6);
    expect(agregado.horasProyectos).toBe(0);
  });

  it('con solo una tildada, la otra no figura y la fecha cambia a 2026-01-16', () => {
    const r = calcularConCotizaciones(d, ['q1'], OPC);
    expect(r.items.map((i) => i.id)).toEqual(['q1']);
    expect(r.cotizacionesIncluidas).toEqual(['q1']);
    expect(item(r, 'q1').fechaFinEstimada).toBe('2026-01-16');
  });

  it('el orden en que se tilda no importa, y destildar todo vuelve al modo real', () => {
    expect(calcularConCotizaciones(d, ['q2', 'q1'], OPC)).toEqual(calcularConCotizaciones(d, ['q1', 'q2'], OPC));
    expect(calcularConCotizaciones(d, [], OPC)).toEqual(calcularModoReal(d, OPC));
  });

  it('la lista de la pestana marca las tildadas y deja en null los campos calculados de las que no', () => {
    const r = calcularConCotizaciones(d, ['q1'], OPC);
    const filas = filasCotizaciones(d, r, ['q1'], FILTRO_VACIO);
    const q1 = filas.find((f) => f.id === 'q1')!;
    const q2 = filas.find((f) => f.id === 'q2')!;
    expect(q1.seleccionada).toBe(true);
    expect(q1.fechaFinEstimada).toBe('2026-01-16');
    expect(q2.seleccionada).toBe(false);
    expect(q2.fechaFinEstimada).toBeNull();
    expect(q2.horasAsignadas).toBeNull();
  });

  it('S16: la pestana expone por cotizacion fin estimado, cumple o no el limite y horas faltantes para cumplir', () => {
    // Q1 sola, 90 h, limite 2026-01-14 (miercoles de W2). Hasta ese miercoles: 45 + 27 = 72 h -> faltan 18 h.
    // Termina el viernes 2026-01-16 -> no cumple, 1 semana de atraso.
    const dd = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [cotizacion('q1', { horasTotales: 90, fechaDeadline: '2026-01-14' })],
    });
    const r = calcularConCotizaciones(dd, ['q1'], OPC);
    const fila = filasCotizaciones(dd, r, ['q1'], FILTRO_VACIO)[0]!;
    expect(fila.fechaFinEstimada).toBe('2026-01-16');
    expect(fila.cumpleDeadline).toBe(false);
    expect(fila.semanasAtraso).toBe(1);
    expect(fila.horasFaltantesParaDeadline).toBeCloseTo(18, 6);
  });
});

// ===========================================================================
// Seccion 15 - Probabilidad de ingreso (retirada por D29/D33)
// ===========================================================================

describe('S15 - la probabilidad de ingreso no pondera nada (retirada del modelo por D33)', () => {
  it('la cotizacion ya no tiene campo de probabilidad y un valor extra colado no cambia ningun numero', () => {
    expect(Object.keys(cotizacion('q'))).not.toContain('probabilidadIngreso');
    const sin = datos({ colaboradores: [colaborador('juan')], cotizaciones: [cotizacion('q', { horasTotales: 90 })] });
    const conRuido = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [{ ...cotizacion('q', { horasTotales: 90 }), probabilidadIngreso: 10 } as never],
    });
    expect(calcularConCotizaciones(conRuido, ['q'], OPC)).toEqual(calcularConCotizaciones(sin, ['q'], OPC));
    // Las horas potenciales son las reales de la cotizacion, sin ponderar: 90 h, no 9 h.
    expect(item(calcularConCotizaciones(sin, ['q'], OPC), 'q').horasTotales).toBe(90);
  });
});

// ===========================================================================
// Seccion 19 - Transparencia
// ===========================================================================

describe('S19 - la aplicacion representa una situacion imperfecta y la cuantifica, no la corrige', () => {
  it('cotizacion imposible de cumplir: no llega, falta casi todo, y se informa cuantas horas faltan al limite', () => {
    // Q 1000 h con limite viernes 2026-01-16 y solo Juan (45 h/sem). Hasta esa fecha se hacen 90 h -> faltan 910 h.
    const d = datos({
      colaboradores: [colaborador('juan')],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000, fechaDeadline: '2026-01-16' })],
    });
    const r = calcularConCotizaciones(d, ['Q'], OPC);
    const q = item(r, 'Q');
    expect(q.fechaFinEstimada).toBeNull();
    expect(q.cumpleDeadline).toBe(false);
    expect(q.horasSinCubrir).toBeGreaterThan(0);
    expect(q.horasFaltantesParaDeadline).toBeCloseTo(910, 6);
    expect(r.avisos.some((a) => a.includes('no llega a cubrir'))).toBe(true);
  });

  it('ausencia + feriado mayores que las horas de la semana: capacidad 0 (no negativa) y aviso explicito', () => {
    // Base 45 h; ausencia 40 h + feriado 9 h = 49 h > 45 h.
    const d = datos({
      colaboradores: [colaborador('juan')],
      ausencias: [ausencia('juan', W1, { vacaciones: 40 })],
      excepciones: [excepcion(W1, 9)],
      proyectos: [proyecto('P', { horasPresupuestadas: 10 })],
      asignaciones: [asignacion('a', 'juan', 'P')],
    });
    const r = calcularModoReal(d, OPC);
    expect(semanaDeColaborador(r, 'juan', W1)!.capacidad.horasEfectivas).toBe(0);
    expect(r.avisos.some((a) => a.includes('ausencia/feriado'))).toBe(true);
  });

  it('el motor no oculta horas de la persona: lo reservado a un item ya terminado queda como "no consumido"', () => {
    // P necesita 9 h y Juan lo tiene exclusivo (45 h): reserva 45, consume 9, quedan 36 h visibles como no consumidas.
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 9 })],
      asignaciones: [asignacion('a', 'juan', 'P')],
    });
    const j = semanaDeColaborador(calcularModoReal(d, OPC), 'juan', W1)!;
    expect(j.horasEnAsignaciones).toBeCloseTo(9, 6);
    expect(j.horasNoConsumidas).toBeCloseTo(9 * 4, 6); // 36 h
  });
});

// ===========================================================================
// Seccion 20.1 (apoyo a 16/20.3) - la vista semanal separa horas reales y de cotizacion
// ===========================================================================

describe('S16/S20.3 - la vista semanal de la pestana Cotizaciones separa reales, de cotizacion y libres', () => {
  it('real 45 h (Ana), cotizacion 22,5 h (Juan al 50 %), libres = 90 - 45 - 22,5 = 22,5 h', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana', { subarea: 'Estructuras' })],
      proyectos: [proyecto('R', { subarea: 'Estructuras', horasPresupuestadas: 1000 })],
      cotizaciones: [cotizacion('Q', { horasTotales: 1000 })],
      asignacionesCotizacion: [asignacionCotizacion('x', 'juan', 'Q', { pesoDedicacion: 0.5 })],
    });
    const r = calcularConCotizaciones(d, ['Q'], OPC);
    const s = resumenSemanal(r, FILTRO_VACIO, 680).semanas.find((x) => x.semana === W1)!;
    expect(s.capacidadTotal).toBeCloseTo(90, 6);
    expect(s.horasProyectos).toBeCloseTo(45, 6);
    expect(s.horasCotizaciones).toBeCloseTo(22.5, 6);
    expect(s.horasLibres).toBeCloseTo(22.5, 6);
    // Sin la cotizacion: 45 h libres (capacidad actual vs. con cotizacion).
    const sin = resumenSemanal(calcularModoReal(d, OPC), FILTRO_VACIO, 680).semanas.find((x) => x.semana === W1)!;
    expect(sin.horasLibres).toBeCloseTo(45, 6);
    expect(sin.horasCotizaciones).toBe(0);
  });
});

// ===========================================================================
// D31 - Seguimiento de avance, horas finales estimadas y eficiencia
// ===========================================================================

describe('D31 - horas finales estimadas = consumidas x 100 / avance; eficiencia = presupuestadas / finales', () => {
  it('consumidas 40 h al 80 % -> finales 50 h; presupuesto 60 h -> eficiencia 120 %; el motor usa las 50 h', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 60, horasConsumidas: 40, porcentajeAvance: 80 })],
      asignaciones: [asignacion('a', 'juan', 'P')],
    });
    const r = calcularModoReal(d, OPC);
    const fila = detalleProyectos(r, FILTRO_VACIO)[0]!;
    expect(fila.horasFinalesEstimadas).toBeCloseTo(50, 9);
    expect(fila.eficiencia).toBeCloseTo(120, 9);
    expect(item(r, 'P').horasTotales).toBeCloseTo(50, 9); // base del motor: la proyeccion, no el presupuesto
    expect(item(r, 'P').horasPresupuestadas).toBe(60); // el presupuesto fijo no cambia
  });

  it('sin avance cargado: todo en null y el motor sigue con el presupuesto fijo', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P', { horasPresupuestadas: 60 })],
      asignaciones: [asignacion('a', 'juan', 'P')],
    });
    const r = calcularModoReal(d, OPC);
    const fila = detalleProyectos(r, FILTRO_VACIO)[0]!;
    expect(fila.horasFinalesEstimadas).toBeNull();
    expect(fila.eficiencia).toBeNull();
    expect(item(r, 'P').horasTotales).toBe(60);
  });
});

// ===========================================================================
// D40 - Proyectos con varias areas
// ===========================================================================

describe('D40 - varias areas: cada area su pool, horas que suman, fin = la ultima', () => {
  it('Diseño 90 h (Ana 45 h/sem) termina 2026-01-16; Simulacion 45 h (Juan) termina 2026-01-09; el proyecto, 2026-01-16', () => {
    const d = datos({
      colaboradores: [colaborador('juan'), colaborador('ana', { area: 'Diseño', subarea: null })],
      proyectos: [
        proyecto('M', {
          area: 'Diseño',
          subarea: null,
          horasPresupuestadas: 135,
          tramos: [tramoArea('d', 'Diseño', null, 90), tramoArea('s', 'Simulacion', 'Procesos', 45)],
        }),
      ],
    });
    const r = calcularModoReal(d, OPC);
    const diseño = r.items.find((i) => i.tramoId === 'd')!;
    const sim = r.items.find((i) => i.tramoId === 's')!;
    expect(diseño.fechaFinEstimada).toBe('2026-01-16');
    expect(sim.fechaFinEstimada).toBe('2026-01-09');
    expect(diseño.horasTotales + sim.horasTotales).toBe(135); // las areas suman el proyecto
    const fila = detalleProyectos(r, FILTRO_VACIO)[0]!;
    expect(fila.fechaFinEstimada).toBe('2026-01-16');
    expect(fila.horasTotales).toBe(135);
    expect(detalleProyectos(r, FILTRO_VACIO)).toHaveLength(1); // una sola fila
  });
});

// ===========================================================================
// D43 / D44 - Parte del proyecto (% u horas) con tope, y liberacion del tiempo
// ===========================================================================

describe('D43/D44 - el ejemplo del usuario: 8 h/dia, 50 % del tiempo, proyecto de 800 h donde le toca el 50 %', () => {
  // Persona de 40 h/semana (8 h por dia). 50 % = 4 h por dia = 20 h/semana. Parte = 50 % de 800 = 400 h
  // -> 400 / 20 = 20 semanas = 100 dias habiles. Al llegar al tope deja de aportar y su tiempo (40 h/sem) vuelve
  // al pool. Quedan 400 h del proyecto: desde la semana 21 las cubre el pool (c1 40 h + c2 40 h = 80 h/sem):
  // 400 / 80 = 5 semanas -> termina el viernes de la semana 25 = 2026-06-26.
  const mundo = (tope: Partial<Asignacion>): DatosModelo =>
    datos({
      colaboradores: [colaborador('c1', { horasPorSemana: 40 }), colaborador('c2', { horasPorSemana: 40 })],
      proyectos: [proyecto('P', { horasPresupuestadas: 800 })],
      asignaciones: [asignacion('a1', 'c1', 'P', { pesoDedicacion: 0.5, ...tope })],
    });
  const opc = { hoy: HOY, horizonteSemanas: 30 };

  for (const [etiqueta, tope] of [
    ['parte en % (50 %)', { topePorcentajeProyecto: 0.5 }],
    ['parte en horas (400 h)', { topeHorasProyecto: 400 }],
  ] as const) {
    it(`${etiqueta}: aporta 20 h/sem durante 20 semanas, despues su tiempo vuelve al pool y el proyecto cierra el 2026-06-26`, () => {
      const r = calcularModoReal(mundo(tope), opc);
      for (const n of [0, 10, 19]) expect(directas(r, 'P', n)).toBeCloseTo(20, 6);
      expect(directas(r, 'P', 20)).toBeCloseTo(0, 6);
      const c1w21 = semanaDeColaborador(r, 'c1', semana(20))!;
      expect(c1w21.horasEnAsignaciones).toBeCloseTo(0, 6);
      expect(c1w21.horasAlPool).toBeCloseTo(40, 6);
      expect(delPool(r, 'P', 20)).toBeCloseTo(80, 6); // c1 + c2 en el pool
      expect(item(r, 'P').fechaFinEstimada).toBe('2026-06-26');
    });
  }

  it('el % de la parte se recalcula si cambian las horas del proyecto; las horas fijas no', () => {
    // Proyecto de 1000 h: 50 % = 500 h = 25 semanas a 20 h/sem; en horas fijas sigue siendo 400 h = 20 semanas.
    const base = (tope: Partial<Asignacion>): DatosModelo => ({
      ...mundo(tope),
      proyectos: [proyecto('P', { horasPresupuestadas: 1000 })],
    });
    const enPorcentaje = calcularModoReal(base({ topePorcentajeProyecto: 0.5 }), opc);
    const enHoras = calcularModoReal(base({ topeHorasProyecto: 400 }), opc);
    expect(directas(enPorcentaje, 'P', 24)).toBeCloseTo(20, 6);
    expect(directas(enPorcentaje, 'P', 25)).toBeCloseTo(0, 6);
    expect(directas(enHoras, 'P', 19)).toBeCloseTo(20, 6);
    expect(directas(enHoras, 'P', 20)).toBeCloseTo(0, 6);
  });
});

describe('D44 - el tiempo liberado al terminar el proyecto vuelve al pool y lo aprovecha otro proyecto del area', () => {
  // Juan exclusivo en P1 (18 h): lunes y martes 9 h + 9 h = 18 h, P1 termina el martes 2026-01-06.
  // Miercoles a viernes quedan libres: 3 x 9 = 27 h. P2 (1000 h, solo pool) comparte la subarea.
  const mundoFinEstimado = (): DatosModelo =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P1', { horasPresupuestadas: 18 }), proyecto('P2', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a1', 'juan', 'P1')],
    });

  it('fecha estimada de fin: desde la semana SIGUIENTE las 45 h de Juan vuelven al pool; las 27 h libres quedan visibles', () => {
    const r = calcularModoReal(mundoFinEstimado(), OPC);
    expect(item(r, 'P1').fechaFinEstimada).toBe('2026-01-06');
    expect(delPool(r, 'P2', 1)).toBeCloseTo(45, 6);
    // En la semana del fin las horas sin usar no se pierden de vista: figuran como "no consumidas".
    expect(semanaDeColaborador(r, 'juan', W1)!.horasNoConsumidas).toBeCloseTo(27, 6);
  });

  // HALLAZGO H-09 (a confirmar con el usuario). D44 dice que "desde la fecha estimada de fin" la asignacion
  // deja de consumir y ese tiempo vuelve al pool. El motor (comentario en motor.ts, Paso 2) NO reasigna dentro
  // de la misma semana las horas que un item con asignacion directa no llego a usar: P2 recibe 0 h esa semana
  // aunque Juan este libre desde el miercoles. Con fecha de fin REAL si se libera dia por dia (test siguiente).
  it('[CORREGIDO H-09] la semana en que P1 termina (martes), P2 ya recibe las 27 h libres desde el miercoles', () => {
    const r = calcularModoReal(mundoFinEstimado(), OPC);
    expect(delPool(r, 'P2', 0)).toBeCloseTo(27, 6);
  });

  it('fecha de fin real (miercoles): desde el dia siguiente (jueves) la persona queda libre y P2 recibe 18 h esa semana', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [
        proyecto('P1', { horasPresupuestadas: 450, fechaFinReal: '2026-01-07' }),
        proyecto('P2', { horasPresupuestadas: 1000 }),
      ],
      asignaciones: [asignacion('a1', 'juan', 'P1')],
    });
    const r = calcularModoReal(d, { hoy: '2026-02-16', horizonteSemanas: 4 });
    // Lunes a miercoles en P1 (27 h); jueves y viernes (18 h) al pool -> P2.
    expect(directas(r, 'P1', 0)).toBeCloseTo(27, 6);
    expect(delPool(r, 'P2', 0)).toBeCloseTo(18, 6);
  });
});

// ===========================================================================
// S7.1 - el validador de guardado debe coincidir con lo que el motor llama sobreasignacion
// (hallazgos de consistencia validador <-> motor, categoria F-07 del plan de pruebas)
// ===========================================================================

describe('S7.1 - el validador de guardado no debe bloquear cargas que el motor NO considera sobreasignadas', () => {
  // HALLAZGO H-03. `validarSobreasignacion` (reglas.ts) suma los pesos de toda asignacion que "toca" la
  // semana, aunque sus dias no se superpongan. Juan al 80 % de lunes a miercoles en P1 + 80 % jueves y
  // viernes en P2: ningun dia pasa de 80 %, el motor no lo ve como sobreasignacion (demanda 0,8), pero el
  // validador lo suma como 160 % y RECHAZA el guardado de la asignacion real.
  const mundo = (): DatosModelo =>
    datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('P1', { horasPresupuestadas: 1000 }), proyecto('P2', { horasPresupuestadas: 1000 })],
      asignaciones: [
        asignacion('a1', 'juan', 'P1', { pesoDedicacion: 0.8, fechaDesde: '2026-01-05', fechaHasta: '2026-01-07' }),
      ],
    });
  const nueva = propuesta({ proyectoId: 'P2', pesoDedicacion: 0.8, fechaDesde: '2026-01-08', fechaHasta: '2026-01-09' });

  it('(control) el motor, con ambas asignaciones cargadas, no marca sobreasignacion: cada dia pesa 0,8', () => {
    const d = {
      ...mundo(),
      asignaciones: [
        ...mundo().asignaciones,
        asignacion('a2', 'juan', 'P2', { pesoDedicacion: 0.8, fechaDesde: '2026-01-08', fechaHasta: '2026-01-09' }),
      ],
    };
    const r = calcularModoReal(d, OPC);
    expect(semanaDeColaborador(r, 'juan', W1)!.sobreasignado).toBe(false);
    expect(semanaDeColaborador(r, 'juan', W1)!.demanda).toBeCloseTo(0.8, 9);
    expect(r.alertasSobreasignacion).toHaveLength(0);
  });

  // DECISION DEL USUARIO (2026-11-05): el periodo de la regla de sobreasignacion se mide por SEMANA, aunque el motor
  // reparta por dia. Por eso este caso se rechaza al guardar y queda fijado asi.
  it('[DECISION] el periodo se mide por semana: lun-mie 80 % + jue-vie 80 % en la misma semana se rechaza al guardar', () => {
    expect(validarAsignacion(mundo(), nueva, HOY).valido).toBe(false);
  });

  // HALLAZGO H-04. El validador mira las asignaciones EXISTENTES solo por su propia vigencia
  // (fechaDesde/fechaHasta); ignora que el proyecto ya cerro (fecha de fin real, D20) y que desde ahi no
  // consume nada. `cerrarProyecto` tampoco acota las asignaciones. Resultado: despues de cerrar P1 con una
  // asignacion abierta al 80 %, Juan no puede recibir mas del 20 % en NINGUN proyecto nuevo hasta que alguien
  // edite a mano la asignacion vieja (el motor, en cambio, no le cuenta esa carga despues del cierre).
  describe('proyecto cerrado con asignacion abierta', () => {
    const cerrado = (): DatosModelo =>
      datos({
        colaboradores: [colaborador('juan')],
        proyectos: [
          proyecto('P1', { horasPresupuestadas: 1000, fechaFinReal: '2026-01-09' }),
          proyecto('P2', { horasPresupuestadas: 1000, fechaInicio: '2026-02-02' }),
        ],
        asignaciones: [asignacion('a1', 'juan', 'P1', { pesoDedicacion: 0.8 })],
      });
    const nuevaEnFebrero = propuesta({ proyectoId: 'P2', pesoDedicacion: 0.8, fechaDesde: '2026-02-02', fechaHasta: null });

    const conP2 = (): DatosModelo => ({
      ...cerrado(),
      asignaciones: [
        ...cerrado().asignaciones,
        asignacion('a2', 'juan', 'P2', { pesoDedicacion: 0.8, fechaDesde: '2026-02-02' }),
      ],
    });
    const OPC_FEB = { hoy: '2026-02-02', horizonteSemanas: 4 };

    it('(control) el motor no marca sobreasignacion en febrero: P1 ya cerro y no consume nada', () => {
      const r = calcularModoReal(conP2(), OPC_FEB);
      expect(semanaDeColaborador(r, 'juan', '2026-02-02')!.sobreasignado).toBe(false);
      expect(r.alertasSobreasignacion).toHaveLength(0);
    });

    // PREGUNTA P-6 (comportamiento fijado, no es un it.fails porque D18 lo explica literalmente): la asignacion
    // vieja de P1 sigue "declarada" (abierta) y se la considera "concluida que compartia fecha" (D18, caso
    // Shapecorp/PRODISMO), asi que la nueva al 80 % se infla al 100 % (45 h a P2, 0 al pool) aunque P1 y P2 jamas
    // coincidieron en el tiempo. Con la asignacion de P1 cerrada (fechaHasta) daria 36 h a P2 y 9 h al pool.
    it('(comportamiento actual) una asignacion nueva al 80 % posterior al cierre de otro proyecto consume el 100 %', () => {
      const r = calcularModoReal(conP2(), OPC_FEB);
      const feb = semanaDeColaborador(r, 'juan', '2026-02-02')!;
      expect(feb.demanda).toBeCloseTo(1, 9);
      expect(feb.horasPorItem['P2']).toBeCloseTo(45, 6);
      expect(feb.horasAlPool).toBeCloseTo(0, 6);

      const conFechaHasta: DatosModelo = {
        ...conP2(),
        asignaciones: [
          asignacion('a1', 'juan', 'P1', { pesoDedicacion: 0.8, fechaHasta: '2026-01-09' }),
          conP2().asignaciones[1]!,
        ],
      };
      const r2 = calcularModoReal(conFechaHasta, OPC_FEB);
      const feb2 = semanaDeColaborador(r2, 'juan', '2026-02-02')!;
      expect(feb2.horasPorItem['P2']).toBeCloseTo(36, 6);
      expect(feb2.horasAlPool).toBeCloseTo(9, 6);
    });

    it('[CORREGIDO H-04] se puede asignar a Juan al 80 % a un proyecto nuevo despues del cierre del anterior', () => {
      expect(validarAsignacion(cerrado(), nuevaEnFebrero, HOY).valido).toBe(true);
    });
  });
});

// ===========================================================================
// Relacion con la UI (no verificable con tests unitarios; ver informe): el motor entrega la alerta 7.2
// (`alertasSobreasignacion`) y los datos de la seccion 12, pero la pestana Cotizaciones no los muestra.
// ===========================================================================

// ===========================================================================
// Seccion 18 - alternativas de asignacion (fuera del MVP; la arquitectura no debe impedirlas)
// ===========================================================================

describe('S18 - la arquitectura permite comparar combinaciones de recursos para una misma cotizacion', () => {
  // Q: 90 h, limite 2026-01-16. Misma cotizacion, tres combinaciones de recursos potenciales, mismo motor.
  //  Alt 1: Juan exclusivo (45 h/sem)             -> viernes de W2 = 2026-01-16, cumple.
  //  Alt 2: Juan 50 % + Pedro 50 % (45 h/sem)     -> 2026-01-16, cumple, cada uno al 50 %.
  //  Alt 3: solo Pedro al 25 % (11,25 h/sem)      -> no llega dentro del horizonte, no cumple, quedan horas sin cubrir.
  const base = datos({
    colaboradores: [colaborador('juan'), colaborador('pedro')],
    cotizaciones: [cotizacion('Q', { horasTotales: 90, fechaDeadline: '2026-01-16' })],
  });
  const con = (...a: Asignacion[]): DatosModelo => ({ ...base, asignacionesCotizacion: a });

  it('fecha estimada, ocupacion por persona, cumplimiento y deficit se comparan entre alternativas', () => {
    const alt1 = calcularConCotizaciones(con(asignacionCotizacion('x1', 'juan', 'Q')), ['Q'], OPC);
    const alt2 = calcularConCotizaciones(
      con(
        asignacionCotizacion('x1', 'juan', 'Q', { pesoDedicacion: 0.5 }),
        asignacionCotizacion('x2', 'pedro', 'Q', { pesoDedicacion: 0.5 }),
      ),
      ['Q'],
      OPC,
    );
    const alt3 = calcularConCotizaciones(con(asignacionCotizacion('x1', 'pedro', 'Q', { pesoDedicacion: 0.25 })), ['Q'], OPC);

    expect(item(alt1, 'Q').fechaFinEstimada).toBe('2026-01-16');
    expect(item(alt1, 'Q').cumpleDeadline).toBe(true);
    expect(semanaDeColaborador(alt1, 'juan', W1)!.demanda).toBeCloseTo(1, 9);

    expect(item(alt2, 'Q').fechaFinEstimada).toBe('2026-01-16');
    expect(semanaDeColaborador(alt2, 'juan', W1)!.demanda).toBeCloseTo(0.5, 9);
    expect(semanaDeColaborador(alt2, 'pedro', W1)!.demanda).toBeCloseTo(0.5, 9);

    expect(item(alt3, 'Q').fechaFinEstimada).toBeNull();
    expect(item(alt3, 'Q').cumpleDeadline).toBe(false);
    expect(item(alt3, 'Q').horasSinCubrir).toBeGreaterThan(0);
    // Ninguna alternativa tocó el modelo real ni a la otra: el modo real sigue vacio de items.
    expect(calcularModoReal(con(asignacionCotizacion('x1', 'juan', 'Q')), OPC).items).toHaveLength(0);
  });
});

// ===========================================================================
// D43/D44 - suma de las partes del proyecto: con dedicacion en horas + parte en horas cuenta la MENOR
// ===========================================================================

describe('D44 - tope de las partes del proyecto: cuenta la menor entre las horas de dedicacion y la parte en horas', () => {
  // Proyecto de 450 h. c2 tiene dedicacion de 300 h pero su parte es de 100 h -> a la suma aporta 100 h.
  // Entonces c1 puede tomar hasta 350 h (100 + 350 = 450) y no 351.
  const d = (): DatosModelo =>
    datos({
      colaboradores: [colaborador('c1'), colaborador('c2')],
      proyectos: [proyecto('p1', { horasPresupuestadas: 450 })],
      asignaciones: [
        asignacion('a1', 'c2', 'p1', { modo: 'horas', horasAsignadas: 300, topeHorasProyecto: 100, fechaHasta: '2026-06-30' }),
      ],
    });
  const pide = (horas: number) =>
    validarAsignacion(d(), propuesta({ colaboradorId: 'c1', proyectoId: 'p1', topeHorasProyecto: horas }), HOY);

  it('350 h entran (100 + 350 = 450 h) y 351 h no', () => {
    expect(pide(350).valido).toBe(true);
    const r = pide(351);
    expect(r.valido).toBe(false);
    expect(r.errores.join(' ')).toMatch(/100 %/);
  });

  it('si la dedicacion en horas es MENOR que la parte (80 h < 100 h), a la suma aportan 80 h', () => {
    const dd: DatosModelo = {
      ...d(),
      asignaciones: [
        asignacion('a1', 'c2', 'p1', { modo: 'horas', horasAsignadas: 80, topeHorasProyecto: 100, fechaHasta: '2026-06-30' }),
      ],
    };
    const r = (h: number) =>
      validarAsignacion(dd, propuesta({ colaboradorId: 'c1', proyectoId: 'p1', topeHorasProyecto: h }), HOY);
    expect(r(370).valido).toBe(true); // 80 + 370 = 450
    expect(r(371).valido).toBe(false);
  });
});

// ===========================================================================
// Seccion 6 - horas sin "fecha hasta": ambiguedad detectada (pregunta para el usuario)
// ===========================================================================

describe('S6 - dedicacion en horas SIN fecha hasta', () => {
  // PREGUNTA P-4 (RESUELTA, D53). "Juan -> A -> 90 h" sin fecha de fin: antes el motor convertia las horas a % con la
  // capacidad de TODAS las semanas calculadas y el reparto dependia de `horizonteSemanas` (12,86 h/semana con horizonte
  // 6 y 6,92 h/semana con 12). Decidio el usuario: sin fecha hasta no hay conversion; la asignacion consume las primeras
  // horas disponibles de la persona dia a dia (sola, el 100 % de su tiempo) y termina al completarlas.
  it('el reparto semanal NO cambia con el horizonte del modelo: 90 h son 45 h + 45 h', () => {
    const d = datos({
      colaboradores: [colaborador('juan')],
      proyectos: [proyecto('A', { horasPresupuestadas: 1000 })],
      asignaciones: [asignacion('a', 'juan', 'A', { modo: 'horas', horasAsignadas: 90 })],
    });
    const h6 = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 6 });
    const h12 = calcularModoReal(d, { hoy: HOY, horizonteSemanas: 12 });
    for (const r of [h6, h12]) {
      expect(directas(r, 'A', 0)).toBeCloseTo(45, 6);
      expect(directas(r, 'A', 1)).toBeCloseTo(45, 6);
      expect(directas(r, 'A', 2)).toBeCloseTo(0, 6);
    }
  });
});
