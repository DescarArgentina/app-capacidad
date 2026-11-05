/**
 * VALIDACION DE REQUISITOS (QA independiente) - capa de servidor: cotizaciones, conversion,
 * sobreasignacion al guardar y aislamiento del modelo real.
 *
 * Trazabilidad: `docs/especificacion-original.md` secciones 1, 3, 5, 7, 8.1, 13, 15, 21 y 24.2, mas las
 * decisiones D29, D33, D35, D37 y D41..D44 de `DECISIONES.md` (que prevalecen sobre la especificacion).
 * Cada test arranca una base en memoria propia; no se toca `datos/`.
 *
 * `it.fails(...)` marca un HALLAZGO: el requisito dice una cosa y el sistema hace otra. Queda en verde
 * mientras el defecto exista; el dia que se corrija pasa a rojo y hay que cambiarlo por `it(...)`.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { calcularConCotizaciones, calcularModoReal } from '../motor/motor';
import {
  actualizarCotizacion,
  borrarCotizacion,
  convertirCotizacion,
  crearArea,
  crearCliente,
  crearColaborador,
  crearCotizacion,
  crearProyecto,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  listarCotizaciones,
  listarEstadosCotizacion,
  listarProyectos,
  type EntradaAsignacion,
  type EntradaCotizacion,
} from './crud';
import { migrarEstadosDeCotizacion, type BaseDatos } from './db';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function mundo() {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx); // Simulacion / Procesos, 45 h
  const pedro = crearColaborador(ctx, {
    nombre: 'Pedro',
    areaId,
    subareaId,
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
  }).id;

  const proyecto = (nombre: string, horas = 10000, over: Record<string, unknown> = {}): string =>
    crearProyecto(ctx, {
      nombre,
      numeroPresupuesto: null,
      clienteId: null,
      areaId,
      subareaId,
      horasPresupuestadas: horas,
      fechaInicio: HOY,
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: null,
      observaciones: null,
      ...over,
    }).id;

  const entradaCot = (nombre: string, horas = 1000, over: Partial<EntradaCotizacion> = {}): EntradaCotizacion => ({
    nombre,
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId,
    horasTotales: horas,
    fechaInicio: HOY,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    ...over,
  });
  const cotizacion = (nombre: string, horas = 1000, over: Partial<EntradaCotizacion> = {}): string =>
    crearCotizacion(ctx, entradaCot(nombre, horas, over)).id;

  const asignar = (over: Partial<EntradaAsignacion> & Pick<EntradaAsignacion, 'colaboradorId'>, id?: string) =>
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        proyectoId: null,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: null,
        horasAsignadas: null,
        ...over,
      },
      HOY,
      id,
    );

  return { ctx, areaId, subareaId, juan, pedro, proyecto, entradaCot, cotizacion, asignar };
}

// ===========================================================================
// Seccion 3 - Las cotizaciones jamas escriben en el modelo real
// ===========================================================================

/** Foto serializada de todo lo que es "modelo real": proyectos, sus asignaciones, personas, ausencias, parametros. */
function fotoDelModeloReal(db: BaseDatos): string {
  const tablas = [
    'colaborador',
    'ausencia',
    'ausencia_detalle',
    'excepcion_semanal',
    'proyecto',
    'proyecto_area',
    'proyecto_pausa',
    'parametro',
  ];
  const partes: string[] = [];
  for (const t of tablas) {
    const filas = db.prepare(`SELECT * FROM ${t}`).all().map((f) => JSON.stringify(f));
    partes.push(`${t}: ${filas.sort().join(' | ')}`);
  }
  const reales = db
    .prepare('SELECT * FROM asignacion WHERE proyecto_id IS NOT NULL')
    .all()
    .map((f) => JSON.stringify(f));
  partes.push(`asignacion(proyecto): ${reales.sort().join(' | ')}`);
  return partes.join('\n');
}

describe('S3 - ninguna operacion sobre cotizaciones (alta, asignar, editar, calcular, borrar) toca el modelo real', () => {
  it('el modelo real queda byte a byte igual despues de todo el ciclo de vida de una cotizacion', () => {
    const m = mundo();
    const p = m.proyecto('Real', 450);
    m.asignar({ colaboradorId: m.juan, proyectoId: p, pesoDedicacion: 0.5 });
    const antes = fotoDelModeloReal(m.ctx.db);

    // Alta de la cotizacion y de sus recursos potenciales.
    const q = m.cotizacion('Potencial', 300);
    m.asignar({ colaboradorId: m.juan, cotizacionId: q, pesoDedicacion: 0.3 });
    expect(fotoDelModeloReal(m.ctx.db)).toBe(antes);

    // Edicion: cambia de estado y de horas.
    actualizarCotizacion(m.ctx, q, m.entradaCot('Potencial', 400, { estado: 'Inactivo' }));
    actualizarCotizacion(m.ctx, q, m.entradaCot('Potencial', 400, { estado: 'Activo' }));
    expect(fotoDelModeloReal(m.ctx.db)).toBe(antes);

    // Calculo del escenario con la cotizacion incorporada (lectura pura).
    const datos = cargarDatosModelo(m.ctx.db);
    calcularConCotizaciones(datos, [q], { hoy: HOY, horizonteSemanas: 6 });
    expect(fotoDelModeloReal(m.ctx.db)).toBe(antes);

    // Baja de la cotizacion: se borran SUS asignaciones, no las reales.
    borrarCotizacion(m.ctx, q);
    expect(fotoDelModeloReal(m.ctx.db)).toBe(antes);
    expect(listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'proyecto')).toHaveLength(1);
  });

  it('la unica via de escritura sobre el modelo real es la conversion explicita (y no ocurre sola)', () => {
    const m = mundo();
    const q = m.cotizacion('Potencial', 300);
    m.asignar({ colaboradorId: m.juan, cotizacionId: q, pesoDedicacion: 0.5 });
    expect(listarProyectos(m.ctx.db)).toHaveLength(0);
    calcularConCotizaciones(cargarDatosModelo(m.ctx.db), [q], { hoy: HOY, horizonteSemanas: 4 });
    expect(listarProyectos(m.ctx.db)).toHaveLength(0);
    convertirCotizacion(m.ctx, q);
    expect(listarProyectos(m.ctx.db)).toHaveLength(1);
  });
});

// ===========================================================================
// Seccion 13 - Conversion de cotizacion a proyecto
// ===========================================================================

describe('S13 - conversion: copia exacta, conserva la cotizacion, no hay que volver a tipear nada', () => {
  it('el proyecto sale con exactamente los datos de la cotizacion y sus asignaciones pasan a ser confirmadas', () => {
    const m = mundo();
    const { id: clienteId } = crearCliente(m.ctx, { nombre: 'ACME', fechaAlta: '2025-01-01', fechaBaja: null });
    const q = m.cotizacion('Cot Exacta', 120, {
      numeroPresupuesto: '1595',
      clienteId,
      fechaInicio: '2026-01-12',
      fechaDeadline: '2026-03-27',
      pesoPrioridad: 3,
      observaciones: 'Observacion importante',
      idHubspot: '12345',
      fechaCotizada: '2026-01-02',
    });
    // Recursos potenciales cargados de las dos formas: % de la persona con parte del proyecto en horas, y horas.
    m.asignar({
      colaboradorId: m.juan,
      cotizacionId: q,
      fechaDesde: '2026-01-12',
      fechaHasta: '2026-02-27',
      pesoDedicacion: 0.5,
      topeHorasProyecto: 60,
    });
    m.asignar({
      colaboradorId: m.pedro,
      cotizacionId: q,
      fechaDesde: '2026-02-02',
      fechaHasta: '2026-02-27',
      modo: 'horas',
      horasAsignadas: 40,
    });
    const cotizacionAntes = listarCotizaciones(m.ctx.db).find((c) => c.id === q)!;
    const potencialesAntes = listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'cotizacion' && a.destinoId === q);
    expect(potencialesAntes).toHaveLength(2);

    const { proyectoId, asignacionesCopiadas } = convertirCotizacion(m.ctx, q);
    expect(asignacionesCopiadas).toBe(2);

    // --- el proyecto: copia exacta, sin retipear nada
    const p = listarProyectos(m.ctx.db).find((x) => x.id === proyectoId)!;
    expect(p).toMatchObject({
      nombre: cotizacionAntes.nombre,
      numeroPresupuesto: '1595',
      clienteId,
      areaId: cotizacionAntes.areaId,
      subareaId: cotizacionAntes.subareaId,
      horasPresupuestadas: 120,
      fechaInicio: '2026-01-12',
      fechaDeadline: '2026-03-27',
      pesoPrioridad: 3,
      observaciones: 'Observacion importante',
      fechaFinReal: null,
      pausaActiva: null,
    });
    expect(p.areas).toHaveLength(1);

    // --- las asignaciones: mismas personas, fechas, modo, dedicacion, horas y topes; ahora cuelgan del proyecto
    const copiadas = listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'proyecto' && a.destinoId === proyectoId);
    expect(copiadas).toHaveLength(2);
    const forma = (a: (typeof copiadas)[number]) => ({
      colaboradorId: a.colaboradorId,
      fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta,
      modo: a.modo,
      pesoDedicacion: a.pesoDedicacion,
      horasAsignadas: a.horasAsignadas,
      porcentajeSobre: a.porcentajeSobre,
      topePorcentajeProyecto: a.topePorcentajeProyecto,
      topeHorasProyecto: a.topeHorasProyecto,
    });
    const ordenar = (xs: ReturnType<typeof forma>[]) => [...xs].sort((a, b) => a.colaboradorId.localeCompare(b.colaboradorId));
    expect(ordenar(copiadas.map(forma))).toEqual(ordenar(potencialesAntes.map(forma)));
    expect(copiadas.every((a) => a.tipoDestino === 'proyecto')).toBe(true);

    // --- la cotizacion se conserva, con sus recursos potenciales y marcada como convertida
    const despues = listarCotizaciones(m.ctx.db).find((c) => c.id === q)!;
    expect(despues).toMatchObject({
      nombre: 'Cot Exacta',
      horasTotales: 120,
      estado: 'Proyecto en curso',
      proyectoConvertidoId: proyectoId,
      idHubspot: '12345',
      asignaciones: 2,
    });
  });

  it('no se puede convertir dos veces la misma cotizacion', () => {
    const m = mundo();
    const q = m.cotizacion('Una vez', 100);
    convertirCotizacion(m.ctx, q);
    expect(() => convertirCotizacion(m.ctx, q)).toThrow(/ya fue convertida/);
    expect(listarProyectos(m.ctx.db)).toHaveLength(1);
  });

  it('una cotizacion convertida deja de poder incorporarse al escenario (no se cuenta dos veces)', () => {
    const m = mundo();
    const q = m.cotizacion('A convertir', 100);
    const { proyectoId } = convertirCotizacion(m.ctx, q);
    const datos = cargarDatosModelo(m.ctx.db);
    const r = calcularConCotizaciones(datos, [q], { hoy: HOY, horizonteSemanas: 4 });
    expect(r.cotizacionesIncluidas).toEqual([]);
    expect(r.items.map((i) => i.id)).toEqual([proyectoId]);
  });
});

describe('S13 - rechazo de la conversion COMPLETA si alguna asignacion generaria sobreasignacion real', () => {
  /**
   * La cotizacion le pide a Juan el 50 % cuando todavia esta libre (se guarda); despues Juan toma el 80 % en un
   * proyecto real. Al convertir, la suma real seria 130 %: la conversion lo tiene que rechazar.
   */
  function juanYaOcupado() {
    const m = mundo();
    const q = m.cotizacion('Q', 100);
    m.asignar({ colaboradorId: m.juan, cotizacionId: q, pesoDedicacion: 0.5 });
    const existente = m.proyecto('Existente', 10000);
    m.asignar({ colaboradorId: m.juan, proyectoId: existente, pesoDedicacion: 0.8 });
    return { m, q, existente };
  }

  it('la conversion rechazada no deja a Juan al 130 % en el modelo real', () => {
    const { m, q } = juanYaOcupado();
    expect(() => convertirCotizacion(m.ctx, q)).toThrow(ErrorDeValidacion);
    const r = calcularModoReal(cargarDatosModelo(m.ctx.db), { hoy: HOY, horizonteSemanas: 4 });
    expect(r.alertasSobreasignacion).toHaveLength(0);
  });

  // HALLAZGO H-01 (severidad ALTA). La seccion 13 manda rechazar TODA la conversion y senalar exactamente que
  // asignacion hay que corregir cuando alguna generaria una sobreasignacion real (7.1): "No se debe crear una
  // asignacion real inconsistente". `convertirCotizacion` (crud.ts ~2960) inserta el proyecto y copia las
  // asignaciones con INSERT directos, sin llamar nunca a `validarAsignacion`. Reproduccion: Juan 80 % en un proyecto
  // real + 50 % en una cotizacion (se acepta con aviso) -> convertir -> el proyecto real queda con Juan al 130 %,
  // que por 7.1 no se podia guardar a mano.
  it('[CORREGIDO H-01] rechaza la conversion, dice cual asignacion corregir, y no crea nada', () => {
    const { m, q } = juanYaOcupado();
    let error: unknown;
    try {
      convertirCotizacion(m.ctx, q);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDeValidacion);
    expect((error as ErrorDeValidacion).message).toMatch(/Juan/); // senala la asignacion a corregir
    expect(listarProyectos(m.ctx.db).map((p) => p.nombre)).toEqual(['Existente']); // nada se creo
    expect(listarCotizaciones(m.ctx.db).find((c) => c.id === q)!.estado).toBe('Activo'); // sigue sin convertir
    expect(listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'cotizacion' && a.destinoId === q)).toHaveLength(1); // conserva el potencial
  });

  // Misma causa raiz, regla D41/D44: en un proyecto real las horas cargadas a personas no pueden pasar de las horas
  // del proyecto (en una cotizacion solo avisa). La conversion tampoco lo valida: queda un proyecto de 100 h con
  // 80 h + 80 h = 160 h asignadas a personas.
  it('[CORREGIDO H-01b] el tope de horas del proyecto bloquea ya en la cotizacion (decision del usuario), asi que no llega a convertirse con horas de mas', () => {
    const m = mundo();
    const q = m.cotizacion('Chica', 100);
    m.asignar({ colaboradorId: m.juan, cotizacionId: q, modo: 'horas', horasAsignadas: 80, fechaHasta: '2026-03-27' });
    expect(() =>
      m.asignar({ colaboradorId: m.pedro, cotizacionId: q, modo: 'horas', horasAsignadas: 80, fechaHasta: '2026-03-27' }),
    ).toThrow(/no pueden superar el 100 %/);
  });

  it('(control) sin sobreasignacion la conversion se hace sin problemas', () => {
    const m = mundo();
    const q = m.cotizacion('Limpia', 100);
    m.asignar({ colaboradorId: m.juan, cotizacionId: q, pesoDedicacion: 0.5 });
    expect(() => convertirCotizacion(m.ctx, q)).not.toThrow();
  });
});

// ===========================================================================
// Secciones 7.1, 7.2 y 8.1 - sobreasignacion al GUARDAR (capa de servidor)
// ===========================================================================

describe('S7.1/S7.2/S8.1 - guardado de asignaciones en la base', () => {
  it('7.1: una asignacion real que lleva a Juan al 120 % se rechaza con el detalle y no queda guardada', () => {
    const m = mundo();
    const a = m.proyecto('A');
    const b = m.proyecto('B');
    m.asignar({ colaboradorId: m.juan, proyectoId: a, pesoDedicacion: 0.7 });
    let error: unknown;
    try {
      m.asignar({ colaboradorId: m.juan, proyectoId: b, pesoDedicacion: 0.5 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDeValidacion);
    const msg = (error as ErrorDeValidacion).message;
    expect(msg).toMatch(/120 %/); // cuanto quedaria
    expect(msg).toMatch(/20 puntos/); // por cuanto se excede
    expect(msg).toMatch(/13\.5 h/); // capacidad libre real
    expect(listarAsignaciones(m.ctx.db)).toHaveLength(1);
  });

  it('7.1: tampoco se puede forzar editando una asignacion existente hasta pasarse del 100 %', () => {
    const m = mundo();
    const a = m.proyecto('A');
    const b = m.proyecto('B');
    m.asignar({ colaboradorId: m.juan, proyectoId: a, pesoDedicacion: 0.7 });
    const { id } = m.asignar({ colaboradorId: m.juan, proyectoId: b, pesoDedicacion: 0.3 });
    expect(() => m.asignar({ colaboradorId: m.juan, proyectoId: b, pesoDedicacion: 0.5 }, id)).toThrow(ErrorDeValidacion);
    expect(listarAsignaciones(m.ctx.db).find((x) => x.id === id)!.pesoDedicacion).toBe(0.3);
  });

  it('7.2 (decision del usuario, 2026-11-05): la misma carga sobre una cotizacion tambien se rechaza, con el porcentaje exacto', () => {
    const m = mundo();
    const a = m.proyecto('A');
    const q = m.cotizacion('Q');
    m.asignar({ colaboradorId: m.juan, proyectoId: a, pesoDedicacion: 0.7 });
    expect(() => m.asignar({ colaboradorId: m.juan, cotizacionId: q, pesoDedicacion: 0.5 })).toThrow(/120 %.*20 puntos/);
    expect(listarAsignaciones(m.ctx.db)).toHaveLength(1);
  });

  it('8.1: Juan 70 % + Pedro 70 % en el mismo proyecto (140 % combinado) se guardan sin rechazo ni aviso', () => {
    const m = mundo();
    const p = m.proyecto('P');
    const r1 = m.asignar({ colaboradorId: m.juan, proyectoId: p, pesoDedicacion: 0.7 });
    const r2 = m.asignar({ colaboradorId: m.pedro, proyectoId: p, pesoDedicacion: 0.7 });
    expect([r1.avisos, r2.avisos]).toEqual([[], []]);
    expect(listarAsignaciones(m.ctx.db)).toHaveLength(2);
    // Lo mismo sobre una cotizacion (mundo aparte, sin carga real previa de esas personas).
    const m2 = mundo();
    const q = m2.cotizacion('Q');
    const r3 = m2.asignar({ colaboradorId: m2.juan, cotizacionId: q, pesoDedicacion: 0.7 });
    const r4 = m2.asignar({ colaboradorId: m2.pedro, cotizacionId: q, pesoDedicacion: 0.7 });
    expect([r3.avisos, r4.avisos]).toEqual([[], []]);
    expect(listarAsignaciones(m2.ctx.db)).toHaveLength(2);
  });
});

// ===========================================================================
// Seccion 5 - asignaciones con vigencia temporal
// ===========================================================================

describe('S5 - varias asignaciones de la misma persona al mismo proyecto en distintos periodos', () => {
  it('se guardan las dos, sin duplicar personas ni proyectos, y cada una conserva su vigencia y dedicacion', () => {
    const m = mundo();
    const p = m.proyecto('P', 1000);
    m.asignar({ colaboradorId: m.juan, proyectoId: p, fechaDesde: '2026-01-05', fechaHasta: '2026-01-30', pesoDedicacion: 0.5 });
    m.asignar({ colaboradorId: m.juan, proyectoId: p, fechaDesde: '2026-02-02', fechaHasta: null, pesoDedicacion: 1 });
    const filas = listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'proyecto' && a.destinoId === p);
    expect(filas.map((a) => [a.fechaDesde, a.fechaHasta, a.pesoDedicacion]).sort()).toEqual([
      ['2026-01-05', '2026-01-30', 0.5],
      ['2026-02-02', null, 1],
    ]);
    expect(cargarDatosModelo(m.ctx.db).colaboradores.filter((c) => c.id === m.juan)).toHaveLength(1);
    expect(listarProyectos(m.ctx.db)).toHaveLength(1);
  });
});

// ===========================================================================
// Secciones 1 y 21 - alta de cotizaciones: campos y validaciones al guardar
// ===========================================================================

describe('S1/S21 - una cotizacion se carga como un proyecto real, con sus validaciones al guardar', () => {
  it('se puede cargar sin recursos potenciales (solo area, horas, fechas, prioridad) y queda Activa', () => {
    const m = mundo();
    const q = m.cotizacion('Sin recursos', 80, { pesoPrioridad: 2, fechaDeadline: '2026-03-27' });
    const fila = listarCotizaciones(m.ctx.db).find((c) => c.id === q)!;
    expect(fila).toMatchObject({ estado: 'Activo', asignaciones: 0, horasTotales: 80, pesoPrioridad: 2 });
    expect(listarCotizaciones(m.ctx.db)).toHaveLength(1);
  });

  it('rechaza horas en cero o negativas, limite anterior al inicio, area inexistente, prioridad negativa', () => {
    const m = mundo();
    expect(() => m.cotizacion('X', 0)).toThrow(/cero/);
    expect(() => m.cotizacion('X', -5)).toThrow(/negativo/);
    expect(() => m.cotizacion('X', 10, { fechaInicio: '2026-03-01', fechaDeadline: '2026-02-01' })).toThrow(/posterior/);
    expect(() => m.cotizacion('X', 10, { areaId: 'no-existe' })).toThrow(/area indicada no existe/);
    expect(() => m.cotizacion('X', 10, { pesoPrioridad: -1 })).toThrow(/negativo/);
    expect(() => m.cotizacion('   ', 10)).toThrow(/nombre/);
    expect(listarCotizaciones(m.ctx.db)).toHaveLength(0);
  });

  it('una subarea que no pertenece al area elegida se rechaza (nunca se crea en silencio)', () => {
    const m = mundo();
    const { id: otraAreaId } = crearArea(m.ctx, 'Otra');
    // La subarea "Procesos" es de Simulacion: pedirla bajo "Otra" tiene que rechazarse.
    expect(() => m.cotizacion('X', 10, { areaId: otraAreaId, subareaId: m.subareaId })).toThrow(/no pertenece al area/);
  });
});

// ===========================================================================
// Seccion 15 - estados y probabilidad (D33 y D37 prevalecen)
// ===========================================================================

describe('S15 - estados de la cotizacion y probabilidad de ingreso', () => {
  it('los estados vigentes son Activo / Inactivo / Proyecto en curso (D37), no los 8 de la especificacion', () => {
    const m = mundo();
    expect(listarEstadosCotizacion(m.ctx.db).map((e) => e.nombre)).toEqual(['Activo', 'Inactivo', 'Proyecto en curso']);
    expect(() => m.cotizacion('X', 10, { estado: 'Borrador' })).toThrow(/no existe en la lista de estados/);
    expect(() => m.cotizacion('X', 10, { estado: 'Proyecto en curso' })).toThrow(/solo al convertir/);
  });

  // PREGUNTA P-2. La seccion 15 pedia estados "configurables: ampliar la lista sin tocar codigo". Hoy la tabla
  // `estado_cotizacion` lo permitiria, pero (a) no hay pantalla ni endpoint para agregar uno, y (b)
  // `migrarEstadosDeCotizacion` corre en CADA apertura de la base y borra cualquier estado fuera de los tres
  // fijos (y pasa las cotizaciones que lo usaban a "Activo"). D37 fijo los tres estados; este test deja asentado
  // que la configurabilidad original ya no existe, para que el usuario confirme que es lo que quiere.
  it('(divergencia con S15, D37 prevalece) un estado agregado a mano en la base se borra al reabrirla', () => {
    const m = mundo();
    m.ctx.db.prepare("INSERT INTO estado_cotizacion (nombre, orden, es_terminal) VALUES ('Pendiente', 50, 0)").run();
    expect(listarEstadosCotizacion(m.ctx.db).map((e) => e.nombre)).toContain('Pendiente');
    migrarEstadosDeCotizacion(m.ctx.db); // es lo que ejecuta `abrirBase` en cada arranque
    expect(listarEstadosCotizacion(m.ctx.db).map((e) => e.nombre)).toEqual(['Activo', 'Inactivo', 'Proyecto en curso']);
  });

  it('la probabilidad de ingreso no existe mas: ni columna nueva en la base ni campo en el listado (D33)', () => {
    const m = mundo();
    m.cotizacion('Q', 50);
    const columnas = (m.ctx.db.prepare('PRAGMA table_info(cotizacion)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(columnas.some((c) => /probab/i.test(c))).toBe(false);
    expect(Object.keys(listarCotizaciones(m.ctx.db)[0]!).some((k) => /probab/i.test(k))).toBe(false);
  });
});

// ===========================================================================
// Secciones 3 y 24.2 - terminologia prohibida: "simular" / "simulacion"
// ===========================================================================

describe('S3/S24.2 - no se usan las palabras "simular" / "simulacion" para la funcionalidad', () => {
  const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

  function archivos(dir: string, extensiones: string[], salida: string[] = []): string[] {
    for (const nombre of readdirSync(dir)) {
      if (nombre === 'node_modules') continue;
      const ruta = join(dir, nombre);
      if (statSync(ruta).isDirectory()) archivos(ruta, extensiones, salida);
      else if (extensiones.some((e) => nombre.endsWith(e))) salida.push(ruta);
    }
    return salida;
  }

  it('el codigo de produccion, la interfaz, el esquema de la base y la guia no la contienen (el area "Simulacion" no cuenta)', () => {
    // Se busca en minuscula inicial y a principio de palabra: "Simulacion" con mayuscula es el NOMBRE DE UN AREA
    // real de la empresa (Simulacion - Procesos) y es valido. Se permite el comentario que cita la prohibicion.
    const prohibida = /\bsimul(ar|ando|ado|ada|ador|aci[oó]n)/;
    const fuentes = [
      ...archivos(join(RAIZ, 'src'), ['.ts', '.tsx', '.css', '.sql']).filter(
        (f) => !f.endsWith('.test.ts') && !f.endsWith('testUtils.ts'),
      ),
      ...archivos(join(RAIZ, 'public'), ['.html', '.css', '.js']),
      join(RAIZ, 'index.html'),
    ];
    const encontrados: string[] = [];
    for (const f of fuentes) {
      readFileSync(f, 'utf8')
        .split(/\r?\n/)
        .forEach((linea, i) => {
          if (prohibida.test(linea) && !/prohibido/i.test(linea)) {
            encontrados.push(`${relative(RAIZ, f)}:${i + 1}: ${linea.trim().slice(0, 100)}`);
          }
        });
    }
    expect(encontrados).toEqual([]);
  });
});
