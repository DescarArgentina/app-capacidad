/**
 * PRUEBAS DE LIMITES Y VALIDACIONES (QA independiente, 2026-11-05).
 *
 * Toma cada regla de la seccion 7 de `CONTEXTO-COMPLETO.md` (y las de D18, D32, D37, D40-D47 de
 * `DECISIONES.md`) y la prueba con valores en el borde: 0, negativos, exactamente el maximo, el
 * maximo mas un epsilon, fechas iguales / invertidas / inexistentes, textos vacios, de solo espacios,
 * muy largos y con caracteres raros, numeros NaN / Infinity, nombres repetidos con otra capitalizacion,
 * sumas exactas de areas y topes, sobreasignacion exacta, baja del colaborador, parametros, ausencias,
 * conversion y reversion de cotizaciones, pausas y control de version optimista.
 *
 * Cada caso declara su resultado esperado segun la regla (`acepta`, `rechaza` o `conflicto`) y se
 * verifica ademas que un rechazo traiga un mensaje claro (sin "undefined", sin texto tecnico de SQLite
 * y sin una excepcion no controlada). Todos los casos quedan en una tabla; si la variable de entorno
 * `QA_LIMITES_SALIDA` apunta a un archivo, `afterAll` la vuelca ahi en JSON.
 *
 * Convencion del proyecto: `it.fails(...)` marca un HALLAZGO. El sistema hoy hace algo distinto de la
 * regla; la prueba queda en verde mientras el defecto exista y pasa a rojo el dia que se corrija (hay
 * que cambiarla por `it(...)`). No se toco el codigo de produccion. Las dudas de negocio se marcan como
 * PREGUNTA y NO se deciden aca: esos casos fijan el comportamiento actual sin afirmar que sea el correcto.
 *
 * Todas las bases son en memoria: nunca se abre `datos/capacidad.db`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import ExcelJS from 'exceljs';
import { afterAll, describe, expect, it } from 'vitest';

import * as crud from './crud';
import { formatearMensaje } from '../web/formato';
import { analizarAusencias, importarAusencias } from './importarAusencias';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador, type Contexto } from './testUtils';

// ---------------------------------------------------------------------------
// Infraestructura de casos
// ---------------------------------------------------------------------------

type Esperado = 'acepta' | 'rechaza' | 'conflicto';

interface Intento {
  acepta: boolean;
  conflicto: boolean;
  /** Una excepcion que no es de validacion: en la API termina en un 500. */
  tecnico: boolean;
  mensaje: string;
}

interface FilaTabla {
  regla: string;
  caso: string;
  esperado: Esperado;
  obtenido: string;
  cumple: boolean;
  hallazgo?: string;
  pregunta?: string;
}

const tabla: FilaTabla[] = [];

/** Texto que nunca deberia llegarle a una persona en un mensaje de rechazo. */
const MENSAJE_FEO = /undefined|\bnull\b|\bNaN\b|\[object|SQLITE|constraint|FOREIGN KEY|UNIQUE|TypeError|Cannot read|Fecha inexistente en el calendario|Fecha inválida:/i;

function probar(accion: () => unknown): Intento {
  try {
    accion();
    return { acepta: true, conflicto: false, tecnico: false, mensaje: '' };
  } catch (error) {
    if (error instanceof crud.ErrorDeValidacion) {
      return { acepta: false, conflicto: false, tecnico: false, mensaje: error.errores.join(' ') };
    }
    if (error instanceof crud.ErrorDeConflicto) {
      return { acepta: false, conflicto: true, tecnico: false, mensaje: error.message };
    }
    return { acepta: false, conflicto: false, tecnico: true, mensaje: (error as Error).message };
  }
}

function describirIntento(r: Intento): string {
  if (r.acepta) return 'ACEPTA';
  if (r.conflicto) return 'CONFLICTO (409)';
  if (r.tecnico) return `ERROR NO CONTROLADO (500): ${r.mensaje.slice(0, 110)}`;
  return `RECHAZA (422): ${r.mensaje.slice(0, 150)}`;
}

function verificar(esperado: Esperado, r: Intento, patron?: RegExp): void {
  if (esperado === 'acepta') {
    expect(r.acepta, `esperaba que se aceptara, pero: ${describirIntento(r)}`).toBe(true);
    return;
  }
  if (esperado === 'conflicto') {
    expect(r.conflicto, `esperaba conflicto de versión, pero: ${describirIntento(r)}`).toBe(true);
    expect(r.mensaje).toMatch(/Recarg/);
    return;
  }
  expect(r.acepta, 'esperaba que se rechazara, pero se acepto').toBe(false);
  expect(r.tecnico, `esperaba un rechazo de validación, pero fue una excepción no controlada: ${r.mensaje}`).toBe(false);
  expect(r.conflicto, 'esperaba un rechazo de validación, no un conflicto de versión').toBe(false);
  expect(r.mensaje.trim().length, 'el mensaje de rechazo esta vacio o es demasiado corto').toBeGreaterThan(8);
  expect(r.mensaje, 'el mensaje de rechazo trae texto tecnico').not.toMatch(MENSAJE_FEO);
  if (patron !== undefined) expect(r.mensaje).toMatch(patron);
}

interface OpcionesCaso {
  /** Identificador del hallazgo: el caso queda como `it.fails`. */
  hallazgo?: string;
  /** Hallazgo ya corregido: el caso corre como prueba normal y deja el identificador en el titulo. */
  corregido?: string;
  /** Duda de negocio (no se decide aca). */
  pregunta?: string;
  /** El mensaje de rechazo tiene que cumplir esto. */
  mensaje?: RegExp;
}

/**
 * Un caso de limite: `preparar` arma el mundo (si falla, es un error de la prueba, no un resultado) y
 * `accion` es lo que se prueba.
 */
function caso<T>(
  regla: string,
  nombre: string,
  esperado: Esperado,
  preparar: () => T,
  accion: (mundo: T) => unknown,
  opciones: OpcionesCaso = {},
): void {
  const definir = opciones.hallazgo !== undefined ? it.fails : it;
  const titulo = `[${regla}] ${nombre}${opciones.hallazgo !== undefined ? ` (HALLAZGO ${opciones.hallazgo})` : ''}${opciones.corregido !== undefined ? ` (CORREGIDO ${opciones.corregido})` : ''}`;
  definir(titulo, () => {
    const mundoDelCaso = preparar();
    const r = probar(() => accion(mundoDelCaso));
    let error: unknown = null;
    try {
      verificar(esperado, r, opciones.mensaje);
    } catch (e) {
      error = e;
    }
    tabla.push({
      regla,
      caso: nombre,
      esperado,
      obtenido: describirIntento(r),
      cumple: error === null,
      hallazgo: opciones.hallazgo,
      pregunta: opciones.pregunta,
    });
    if (error !== null) throw error;
  });
}

afterAll(() => {
  const salida = process.env['QA_LIMITES_SALIDA'];
  if (salida === undefined || salida === '') return;
  mkdirSync(dirname(salida), { recursive: true });
  writeFileSync(salida, JSON.stringify(tabla, null, 1));
});

// ---------------------------------------------------------------------------
// Mundo de prueba
// ---------------------------------------------------------------------------

const HOY = '2026-03-02'; // lunes
const FIN_4_SEMANAS = '2026-03-27'; // viernes de la cuarta semana (capacidad de Juan: 4 x 45 = 180 h con eficiencia 1)

interface Mundo {
  ctx: Contexto;
  areaId: string;
  subareaId: string;
  area2Id: string;
  juan: string;
  pedro: string;
}

function mundo(): Mundo {
  const ctx = baseDePrueba();
  const { areaId, subareaId, colaboradorId: juan } = sembrarColaborador(ctx);
  const area2Id = crud.crearArea(ctx, 'Diseno').id;
  const pedro = crud.crearColaborador(ctx, {
    nombre: 'Pedro',
    areaId,
    subareaId,
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
  }).id;
  return { ctx, areaId, subareaId, area2Id, juan, pedro };
}

const entradaColaborador = (m: Mundo, nombre: string, extra: Partial<crud.EntradaColaborador> = {}): crud.EntradaColaborador => ({
  nombre,
  areaId: m.areaId,
  subareaId: m.subareaId,
  horasPorSemana: 45,
  fechaAlta: '2025-01-06',
  fechaBaja: null,
  ...extra,
});

const entradaProyecto = (m: Mundo, nombre: string, extra: Partial<crud.EntradaProyecto> = {}): crud.EntradaProyecto => ({
  nombre,
  numeroPresupuesto: null,
  clienteId: null,
  areaId: m.areaId,
  subareaId: m.subareaId,
  horasPresupuestadas: 450,
  fechaInicio: HOY,
  fechaDeadline: null,
  fechaFinReal: null,
  pesoPrioridad: null,
  observaciones: null,
  ...extra,
});

const entradaCotizacion = (m: Mundo, nombre: string, extra: Partial<crud.EntradaCotizacion> = {}): crud.EntradaCotizacion => ({
  nombre,
  numeroPresupuesto: null,
  clienteId: null,
  areaId: m.areaId,
  subareaId: m.subareaId,
  horasTotales: 450,
  fechaInicio: HOY,
  fechaDeadline: null,
  pesoPrioridad: null,
  estado: 'Activo',
  observaciones: null,
  idHubspot: null,
  fechaCotizada: null,
  ...extra,
});

const proyecto = (m: Mundo, nombre = 'P1', extra: Partial<crud.EntradaProyecto> = {}): string =>
  crud.crearProyecto(m.ctx, entradaProyecto(m, nombre, extra)).id;
const cotizacion = (m: Mundo, nombre = 'C1', extra: Partial<crud.EntradaCotizacion> = {}): string =>
  crud.crearCotizacion(m.ctx, entradaCotizacion(m, nombre, extra)).id;

const entradaAsignacion = (m: Mundo, extra: Partial<crud.EntradaAsignacion>): crud.EntradaAsignacion => ({
  colaboradorId: m.juan,
  proyectoId: null,
  cotizacionId: null,
  fechaDesde: HOY,
  fechaHasta: FIN_4_SEMANAS,
  modo: 'porcentaje',
  pesoDedicacion: 0.5,
  horasAsignadas: null,
  ...extra,
});

const asignar = (m: Mundo, extra: Partial<crud.EntradaAsignacion>, idExistente?: string, version?: string | null) =>
  crud.guardarAsignacion(m.ctx, cargarDatosModelo(m.ctx.db), entradaAsignacion(m, extra), HOY, idExistente, version);

const SUMA = (veces: number): string => 'x'.repeat(veces);
const unaSemanaDespues = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
};
void unaSemanaDespues;

// ===========================================================================
// 1. FECHAS
// ===========================================================================

describe('FECHAS: desde <= hasta, iguales, invertidas e inexistentes', () => {
  const R = 'Fechas';

  caso(R, 'proyecto: fecha limite igual al inicio', 'acepta', mundo, (m) => proyecto(m, 'P', { fechaDeadline: HOY }));
  caso(R, 'proyecto: fecha limite un dia antes del inicio', 'rechaza', mundo, (m) => proyecto(m, 'P', { fechaDeadline: '2026-03-01' }), {
    mensaje: /posterior/,
  });
  caso(R, 'proyecto: fin real igual al inicio', 'acepta', mundo, (m) => proyecto(m, 'P', { fechaFinReal: HOY }));
  caso(R, 'proyecto: fin real un dia antes del inicio', 'rechaza', mundo, (m) => proyecto(m, 'P', { fechaFinReal: '2026-03-01' }));
  caso(R, 'cotizacion: fecha limite igual al inicio', 'acepta', mundo, (m) => cotizacion(m, 'C', { fechaDeadline: HOY }));
  caso(R, 'cotizacion: fecha limite un dia antes del inicio', 'rechaza', mundo, (m) => cotizacion(m, 'C', { fechaDeadline: '2026-03-01' }));
  caso(R, 'colaborador: baja igual al alta', 'acepta', mundo, (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { fechaAlta: '2026-01-05', fechaBaja: '2026-01-05' })),
  );
  caso(R, 'colaborador: baja un dia antes del alta', 'rechaza', mundo, (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { fechaAlta: '2026-01-05', fechaBaja: '2026-01-04' })),
  );
  caso(R, 'cliente: baja igual al alta', 'acepta', mundo, (m) =>
    crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: '2026-01-05' }),
  );
  caso(R, 'cliente: baja un dia antes del alta', 'rechaza', mundo, (m) =>
    crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: '2026-01-04' }),
  );
  caso(R, 'asignacion: hasta igual a desde', 'acepta', mundo, (m) => {
    const p = proyecto(m);
    asignar(m, { proyectoId: p, fechaDesde: HOY, fechaHasta: HOY, pesoDedicacion: 0.5 });
  });
  caso(R, 'asignacion: hasta un dia antes de desde', 'rechaza', mundo, (m) => {
    const p = proyecto(m);
    asignar(m, { proyectoId: p, fechaDesde: '2026-03-10', fechaHasta: '2026-03-09' });
  });

  // ---- fechas que no existen en el calendario (la API solo mira el formato AAAA-MM-DD)
  for (const invalida of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-04-31', '2027-02-29']) {
    caso(R, `proyecto: fecha de inicio inexistente ${invalida} (sin otras fechas)`, 'rechaza', mundo, (m) => proyecto(m, 'P', { fechaInicio: invalida }), {
      corregido: 'F-01',
    });
  }
  caso(R, 'proyecto: fecha limite inexistente 2026-02-31 junto a un inicio valido', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { fechaDeadline: '2026-02-31' }),
    { corregido: 'F-01' },
  );
  caso(R, 'proyecto: 29/02/2028 (bisiesto) como inicio', 'acepta', mundo, (m) => proyecto(m, 'P', { fechaInicio: '2028-02-29' }));
  caso(R, 'proyecto: 31/12/2026 como inicio', 'acepta', mundo, (m) => proyecto(m, 'P', { fechaInicio: '2026-12-31' }));
  caso(R, 'cotizacion: fecha de inicio inexistente 2026-02-31', 'rechaza', mundo, (m) => cotizacion(m, 'C', { fechaInicio: '2026-02-31' }), {
    corregido: 'F-01',
  });
  caso(R, 'colaborador: fecha de alta inexistente 2026-02-30', 'rechaza', mundo, (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { fechaAlta: '2026-02-30' })),
    { corregido: 'F-01' },
  );
  caso(R, 'cliente: fecha de alta inexistente 2026-02-30', 'rechaza', mundo, (m) =>
    crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-02-30', fechaBaja: null }),
    { corregido: 'F-01' },
  );
  caso(R, 'ausencia: fecha inexistente 2026-02-31', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-02-31', horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
    { corregido: 'F-02' },
  );
  caso(R, 'feriado: fecha inexistente 2026-02-31', 'rechaza', mundo, (m) =>
    crud.crearExcepcion(m.ctx, { fecha: '2026-02-31', motivo: 'Feriado', horasADescontar: 9 }),
    { corregido: 'F-02' },
  );
  caso(R, 'asignacion: fecha desde inexistente 2026-02-31', 'rechaza', mundo, (m) => {
    const p = proyecto(m);
    asignar(m, { proyectoId: p, fechaDesde: '2026-02-31' });
  }, { corregido: 'F-02' });
  caso(R, 'asignacion: fecha hasta inexistente 2026-02-31', 'rechaza', mundo, (m) => {
    const p = proyecto(m, 'P', { fechaInicio: '2026-01-05' });
    asignar(m, { proyectoId: p, fechaDesde: '2026-01-05', fechaHasta: '2026-02-31' });
  }, { corregido: 'F-02' });
  caso(R, 'cotizacion: fecha cotizada inexistente (solo registro) 2026-02-31', 'rechaza', mundo, (m) =>
    cotizacion(m, 'C', { fechaCotizada: '2026-02-31' }),
    { corregido: 'F-03' },
  );
  caso(R, 'cotizacion: fecha cotizada con texto cualquiera "basura"', 'rechaza', mundo, (m) =>
    cotizacion(m, 'C', { fechaCotizada: 'basura' }),
    { corregido: 'F-03' },
  );
  for (const mala of ['2026-2-3', '03/02/2026', '', '2026-03-02T00:00', '20260302']) {
    caso(R, `proyecto: formato de fecha invalido "${mala}"`, 'rechaza', mundo, (m) => proyecto(m, 'P', { fechaInicio: mala }));
  }
});

// ===========================================================================
// 2. TEXTOS (nombres, motivos, observaciones)
// ===========================================================================

describe('TEXTOS: vacios, solo espacios, largos y caracteres raros', () => {
  const R = 'Textos';
  const vacios: Array<[string, string]> = [
    ['vacio', ''],
    ['solo espacios', '     '],
    ['solo tabulaciones y saltos', '\t\n \r\n'],
  ];
  const creadores: Array<[string, (m: Mundo, nombre: string) => unknown]> = [
    ['colaborador', (m, n) => crud.crearColaborador(m.ctx, entradaColaborador(m, n))],
    ['cliente', (m, n) => crud.crearCliente(m.ctx, { nombre: n, fechaAlta: '2026-01-05', fechaBaja: null })],
    ['proyecto', (m, n) => proyecto(m, n)],
    ['cotizacion', (m, n) => cotizacion(m, n)],
    ['area', (m, n) => crud.crearArea(m.ctx, n)],
    ['subarea', (m, n) => crud.crearSubarea(m.ctx, m.areaId, n)],
    ['usuario', (m, n) => crud.crearUsuario(m.ctx.db, n)],
  ];
  for (const [entidad, crear] of creadores) {
    for (const [etiqueta, valor] of vacios) {
      caso(R, `${entidad}: nombre ${etiqueta}`, 'rechaza', mundo, (m) => crear(m, valor), { mensaje: /obligatorio|vacío/i });
    }
    caso(R, `${entidad}: nombre de 10.000 caracteres`, 'acepta', mundo, (m) => crear(m, `N${SUMA(9999)}`), {
      pregunta: 'No hay ningun limite de largo de nombre en el servidor: ¿se quiere un maximo (por ejemplo 120 caracteres)?',
    });
    caso(R, `${entidad}: comillas, barras, tildes y emoji`, 'acepta', mundo, (m) => crear(m, `Ñandú "El Rey" O'Neil \\ / <b>x</b> ; DROP TABLE a; -- 🙂 Añ`));
  }

  caso(R, 'feriado: motivo vacio', 'rechaza', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: '2026-03-03', motivo: '', horasADescontar: 9 }), { mensaje: /motivo/i });
  caso(R, 'feriado: motivo solo espacios', 'rechaza', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: '2026-03-03', motivo: '   ', horasADescontar: 9 }));
  caso(R, 'feriado: motivo de 10.000 caracteres', 'acepta', mundo, (m) =>
    crud.crearExcepcion(m.ctx, { fecha: '2026-03-03', motivo: SUMA(10_000), horasADescontar: 9 }),
  );
  caso(R, 'proyecto: observaciones de 10.000 caracteres', 'acepta', mundo, (m) => proyecto(m, 'P', { observaciones: SUMA(10_000) }));
  caso(R, 'proyecto: N° de presupuesto de 10.000 caracteres', 'acepta', mundo, (m) => proyecto(m, 'P', { numeroPresupuesto: SUMA(10_000) }));

  it('los nombres con caracteres raros vuelven iguales (sin espacios de los extremos) en el listado', () => {
    const m = mundo();
    const raro = `  Ñandú "El Rey" O'Neil \\ / <b>x</b> ; DROP TABLE a; -- 🙂 Añ  `;
    crud.crearColaborador(m.ctx, entradaColaborador(m, raro));
    crud.crearCliente(m.ctx, { nombre: raro, fechaAlta: '2026-01-05', fechaBaja: null });
    proyecto(m, raro);
    cotizacion(m, raro);
    const esperado = raro.trim();
    expect(crud.listarColaboradores(m.ctx.db).map((c) => c.nombre)).toContain(esperado);
    expect(crud.listarClientes(m.ctx.db).map((c) => c.nombre)).toContain(esperado);
    expect(crud.listarProyectos(m.ctx.db).map((c) => c.nombre)).toContain(esperado);
    expect(crud.listarCotizaciones(m.ctx.db).map((c) => c.nombre)).toContain(esperado);
    // y la base sigue entera
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM area').get()).toMatchObject({ n: 2 });
  });
});

// ===========================================================================
// 3. NUMEROS NaN / Infinity y borde de horas
// ===========================================================================

describe('NUMEROS: NaN, Infinity, negativos, cero y el valor mas chico', () => {
  const R = 'Numeros';
  const malos: Array<[string, number]> = [
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ];
  for (const [etiqueta, valor] of malos) {
    caso(R, `colaborador: horas por semana ${etiqueta}`, 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: valor })), { mensaje: /número/ });
    caso(R, `proyecto: horas presupuestadas ${etiqueta}`, 'rechaza', mundo, (m) => proyecto(m, 'P', { horasPresupuestadas: valor }), { mensaje: /número/ });
    caso(R, `proyecto: peso de prioridad ${etiqueta}`, 'rechaza', mundo, (m) => proyecto(m, 'P', { pesoPrioridad: valor }));
    caso(R, `cotizacion: horas totales ${etiqueta}`, 'rechaza', mundo, (m) => cotizacion(m, 'C', { horasTotales: valor }));
    caso(R, `feriado: horas a descontar ${etiqueta}`, 'rechaza', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: '2026-03-03', motivo: 'F', horasADescontar: valor }));
    caso(R, `ausencia: horas de vacaciones ${etiqueta}`, 'rechaza', mundo, (m) =>
      crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: valor }, horasExtra: 0 }),
    );
    caso(R, `ausencia: horas extra ${etiqueta}`, 'rechaza', mundo, (m) =>
      crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: {}, horasExtra: valor }),
    );
    caso(R, `parametro: valor ${etiqueta}`, 'rechaza', mundo, (m) => crud.actualizarParametro(m.ctx, 'objetivo_horas_semana', { valor }), { mensaje: /número/ });
    caso(R, `asignacion: dedicacion ${etiqueta}`, 'rechaza', mundo, (m) => {
      const p = proyecto(m);
      asignar(m, { proyectoId: p, pesoDedicacion: valor });
    });
    caso(R, `asignacion: horas asignadas ${etiqueta}`, 'rechaza', mundo, (m) => {
      const p = proyecto(m);
      asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: valor });
    });
    caso(R, `asignacion: parte del proyecto en horas ${etiqueta}`, 'rechaza', mundo, (m) => {
      const p = proyecto(m);
      asignar(m, { proyectoId: p, pesoDedicacion: null, topeHorasProyecto: valor });
    });
    caso(R, `asignacion: parte del proyecto en % ${etiqueta}`, 'rechaza', mundo, (m) => {
      const p = proyecto(m);
      asignar(m, { proyectoId: p, pesoDedicacion: null, topePorcentajeProyecto: valor });
    });
    caso(R, `seguimiento: horas consumidas ${etiqueta}`, 'rechaza', mundo, (m) => {
      const p = proyecto(m);
      crud.actualizarSeguimientoProyecto(m.ctx, p, { horasConsumidas: valor });
    });
    caso(
      R,
      `seguimiento: % de avance ${etiqueta}`,
      'rechaza',
      mundo,
      (m) => {
        const p = proyecto(m);
        crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: valor });
      },
      etiqueta === 'NaN' ? { hallazgo: 'F-12', pregunta: 'Solo alcanzable fuera de HTTP (JSON no transporta NaN).' } : {},
    );
  }

  caso(R, 'proyecto: horas presupuestadas 0', 'rechaza', mundo, (m) => proyecto(m, 'P', { horasPresupuestadas: 0 }), { mensaje: /cero/ });
  caso(R, 'proyecto: horas presupuestadas -1', 'rechaza', mundo, (m) => proyecto(m, 'P', { horasPresupuestadas: -1 }), { mensaje: /negativo/ });
  caso(R, 'proyecto: horas presupuestadas 0,0001', 'acepta', mundo, (m) => proyecto(m, 'P', { horasPresupuestadas: 0.0001 }));
  caso(R, 'proyecto: horas presupuestadas 1.000.000', 'acepta', mundo, (m) => proyecto(m, 'P', { horasPresupuestadas: 1_000_000 }), {
    pregunta: 'No hay tope superior de horas de un proyecto (1.000.000 h se acepta).',
  });
  caso(R, 'cotizacion: horas totales 0', 'rechaza', mundo, (m) => cotizacion(m, 'C', { horasTotales: 0 }));
  caso(R, 'cotizacion: horas totales -0,01', 'rechaza', mundo, (m) => cotizacion(m, 'C', { horasTotales: -0.01 }));
  caso(R, 'cotizacion: horas totales 0,01', 'acepta', mundo, (m) => cotizacion(m, 'C', { horasTotales: 0.01 }));
  caso(R, 'colaborador: horas por semana 0', 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: 0 })), { mensaje: /cero/ });
  caso(R, 'colaborador: horas por semana -1', 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: -1 })));
  caso(R, 'colaborador: horas por semana 0,01', 'acepta', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: 0.01 })));
  caso(R, 'colaborador: horas por semana 45', 'acepta', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: 45 })));
  caso(R, 'colaborador: horas por semana 169 (mas que las horas de una semana)', 'acepta', mundo, (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { horasPorSemana: 169 })),
    { pregunta: 'No hay tope superior de horas por semana (169 h, mas que las horas que tiene una semana, se acepta).' },
  );
  caso(R, 'proyecto: peso de prioridad 0 (D11: se trata como 1)', 'acepta', mundo, (m) => proyecto(m, 'P', { pesoPrioridad: 0 }));
  caso(R, 'proyecto: peso de prioridad -0,01', 'rechaza', mundo, (m) => proyecto(m, 'P', { pesoPrioridad: -0.01 }));
  caso(R, 'cotizacion: peso de prioridad -0,01', 'rechaza', mundo, (m) => cotizacion(m, 'C', { pesoPrioridad: -0.01 }));
});

// ===========================================================================
// 4. COLABORADOR, AREAS, CLIENTES: unicidad y bajas
// ===========================================================================

describe('NOMBRES REPETIDOS (sin distinguir mayusculas, tildes ni espacios)', () => {
  const R = 'Nombre unico';
  const base = (nombre: string) => () => {
    const m = mundo();
    crud.crearColaborador(m.ctx, entradaColaborador(m, nombre));
    return m;
  };
  for (const variante of ['Juan Pérez', 'juan pérez', 'JUAN PÉREZ', 'Juan Perez', 'JUAN PEREZ', '  Juan Pérez  ']) {
    caso(R, `colaborador "Juan Pérez" vs "${variante}"`, 'rechaza', base('Juan Pérez'), (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, variante)), {
      mensaje: /Ya existe/,
    });
  }
  // F-04 (corregido en crud.ts durante esta misma sesion: la clave de comparacion usaba /s+/ en vez de /\s+/ y
  // convertia en espacio cada letra "s" minuscula): estos casos quedan como regresion.
  caso(R, 'colaborador: espacio doble interno "Juan  Pérez" vs "Juan Pérez"', 'rechaza', base('Juan Pérez'), (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'Juan  Pérez')),
  );
  caso(R, 'colaborador: "ROSA SOSA" vs "Rosa Sosa" (letra s)', 'rechaza', base('Rosa Sosa'), (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'ROSA SOSA')),
  );
  caso(R, 'colaborador: "rosa sosa" vs "Rosa Sosa" (letra s)', 'rechaza', base('Rosa Sosa'), (m) =>
    crud.crearColaborador(m.ctx, entradaColaborador(m, 'rosa sosa')),
  );
  caso(R, 'colaborador: "SOSA" vs "Sosa"', 'rechaza', base('Sosa'), (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'SOSA')));
  caso(R, 'colaborador: "Lui" es una persona distinta de "Luis"', 'acepta', base('Luis'), (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Lui')));
  caso(R, 'colaborador: "Ro" es una persona distinta de "Ross"', 'acepta', base('Ross'), (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ro')));
  caso(R, 'colaborador: se puede editar su propio nombre cambiando solo la capitalizacion', 'acepta', base('Juan Pérez'), (m) => {
    const id = crud.listarColaboradores(m.ctx.db).find((c) => c.nombre === 'Juan Pérez')!.id;
    crud.actualizarColaborador(m.ctx, id, entradaColaborador(m, 'JUAN PÉREZ'));
  });
  caso(R, 'colaborador: editar a nombre de otro colaborador', 'rechaza', base('Juan Pérez'), (m) => {
    const id = crud.crearColaborador(m.ctx, entradaColaborador(m, 'Otro')).id;
    crud.actualizarColaborador(m.ctx, id, entradaColaborador(m, 'juan perez'));
  });

  const baseCliente = () => {
    const m = mundo();
    crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: null });
    return m;
  };
  for (const variante of ['Akron', 'akron', 'AKRON', ' akron ']) {
    caso(R, `cliente "Akron" vs "${variante}"`, 'rechaza', baseCliente, (m) => crud.crearCliente(m.ctx, { nombre: variante, fechaAlta: '2026-01-05', fechaBaja: null }));
  }
  caso(R, 'cliente: "Ñandú" vs "NANDU" (tildes y enie)', 'rechaza', () => {
    const m = mundo();
    crud.crearCliente(m.ctx, { nombre: 'Ñandú', fechaAlta: '2026-01-05', fechaBaja: null });
    return m;
  }, (m) => crud.crearCliente(m.ctx, { nombre: 'NANDU', fechaAlta: '2026-01-05', fechaBaja: null }), {
    pregunta: 'La eñe se normaliza igual que la n (NFD): "Ñandú" y "Nandu" cuentan como el mismo cliente. ¿Es lo buscado?',
  });
  caso(R, 'cliente: "Cassis" vs "CASSIS" (letra s)', 'rechaza', () => {
    const m = mundo();
    crud.crearCliente(m.ctx, { nombre: 'Cassis', fechaAlta: '2026-01-05', fechaBaja: null });
    return m;
  }, (m) => crud.crearCliente(m.ctx, { nombre: 'CASSIS', fechaAlta: '2026-01-05', fechaBaja: null }));

  const baseProyecto = () => {
    const m = mundo();
    proyecto(m, 'MACA Línea 2');
    return m;
  };
  for (const variante of ['MACA Línea 2', 'maca linea 2', 'MACA LINEA 2']) {
    caso(R, `proyecto "MACA Línea 2" vs "${variante}"`, 'rechaza', baseProyecto, (m) => proyecto(m, variante));
  }
  caso(R, 'proyecto: "Presos" vs "PRESOS" (letra s)', 'rechaza', () => {
    const m = mundo();
    proyecto(m, 'Presos');
    return m;
  }, (m) => proyecto(m, 'PRESOS'));

  // areas: la base solo exige igualdad exacta
  caso(R, 'area: nombre exactamente igual', 'rechaza', mundo, (m) => crud.crearArea(m.ctx, 'Diseno'), { mensaje: /ya existe/ });
  caso(R, 'area: mismo nombre con otra capitalizacion ("diseno" vs "Diseno")', 'acepta', mundo, (m) => crud.crearArea(m.ctx, 'diseno'), {
    pregunta: 'Clientes, colaboradores y proyectos no distinguen mayusculas/tildes, pero las areas si: "Diseno", "diseno" y "Diseño" pueden convivir. ¿Se unifica el criterio?',
  });
  caso(R, 'area: mismo nombre con tilde ("Diseño" vs "Diseno")', 'acepta', mundo, (m) => crud.crearArea(m.ctx, 'Diseño'), {
    pregunta: 'Idem anterior (tildes).',
  });
  caso(R, 'subarea: nombre exactamente igual en la misma area', 'rechaza', mundo, (m) => crud.crearSubarea(m.ctx, m.areaId, 'Procesos'), { mensaje: /ya existe/ });
  caso(R, 'subarea: mismo nombre en otra area', 'acepta', mundo, (m) => crud.crearSubarea(m.ctx, m.area2Id, 'Procesos'));
  caso(R, 'subarea: mismo nombre con otra capitalizacion', 'acepta', mundo, (m) => crud.crearSubarea(m.ctx, m.areaId, 'procesos'), {
    pregunta: 'Idem areas.',
  });
  caso(R, 'subarea: de un area inexistente', 'rechaza', mundo, (m) => crud.crearSubarea(m.ctx, 'no-existe', 'X'), { mensaje: /no existe/ });
});

describe('COLABORADOR: area, subarea, baja logica', () => {
  const R = 'Colaborador';
  caso(R, 'area inexistente', 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { areaId: 'no-existe', subareaId: null })), { mensaje: /área/ });
  caso(R, 'subarea inexistente', 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { subareaId: 'no-existe' })), { mensaje: /subárea/ });
  caso(R, 'subarea de otra area', 'rechaza', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { areaId: m.area2Id })), { mensaje: /no pertenece/ });
  caso(R, 'area sin subarea', 'acepta', mundo, (m) => crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { areaId: m.area2Id, subareaId: null })));
  caso(R, 'baja: fecha igual al alta', 'acepta', mundo, (m) => crud.darDeBajaColaborador(m.ctx, m.juan, '2025-01-06'));
  caso(R, 'baja: fecha un dia antes del alta', 'rechaza', mundo, (m) => crud.darDeBajaColaborador(m.ctx, m.juan, '2025-01-05'), { mensaje: /posterior/ });
  caso(R, 'baja: de un colaborador inexistente', 'rechaza', mundo, (m) => crud.darDeBajaColaborador(m.ctx, 'no-existe', HOY), { mensaje: /no existe/ });
  caso(R, 'baja: fecha inexistente 2026-02-31', 'rechaza', mundo, (m) => crud.darDeBajaColaborador(m.ctx, m.juan, '2026-02-31'), { corregido: 'F-02' });
  caso(R, 'reactivar un colaborador inexistente', 'rechaza', mundo, (m) => crud.reactivarColaborador(m.ctx, 'no-existe'), { mensaje: /no existe/ });
  caso(R, 'baja de alguien con una asignacion abierta que sigue despues de la baja', 'rechaza', () => {
    const m = mundo();
    const p = proyecto(m);
    asignar(m, { proyectoId: p, fechaHasta: null, pesoDedicacion: 0.5 });
    return m;
  }, (m) => crud.darDeBajaColaborador(m.ctx, m.juan, '2026-03-10'), {
    corregido: 'F-05',
    mensaje: /siguen después de la baja/,
  });
  it('un colaborador nunca se borra: no existe una funcion de borrado', () => {
    expect((crud as Record<string, unknown>)['borrarColaborador']).toBeUndefined();
    expect((crud as Record<string, unknown>)['borrarCliente']).toBeUndefined();
  });
  caso(R, 'area en uso por un colaborador: no se borra', 'rechaza', mundo, (m) => crud.borrarArea(m.ctx, m.areaId), { mensaje: /todavía tiene/ });
  caso(R, 'subarea en uso por un colaborador: no se borra', 'rechaza', mundo, (m) => crud.borrarSubarea(m.ctx, m.subareaId), { mensaje: /todavía tiene/ });
  caso(R, 'area sin uso: se borra', 'acepta', mundo, (m) => crud.borrarArea(m.ctx, m.area2Id));
  caso(R, 'area con proyecto: no se borra', 'rechaza', () => {
    const m = mundo();
    proyecto(m, 'P', { areaId: m.area2Id, subareaId: null });
    return m;
  }, (m) => crud.borrarArea(m.ctx, m.area2Id), { mensaje: /proyecto/ });
  caso(R, 'area con cotizacion: no se borra', 'rechaza', () => {
    const m = mundo();
    cotizacion(m, 'C', { areaId: m.area2Id, subareaId: null });
    return m;
  }, (m) => crud.borrarArea(m.ctx, m.area2Id), { mensaje: /cotización/ });
  caso(R, 'borrar area inexistente', 'rechaza', mundo, (m) => crud.borrarArea(m.ctx, 'no-existe'), { mensaje: /no existe/ });
});

// ===========================================================================
// 5. AUSENCIAS
// ===========================================================================

describe('AUSENCIAS: una por persona y semana, horas, lote', () => {
  const R = 'Ausencia';
  const con = () => {
    const m = mundo();
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
    return m;
  };
  for (const [dia, fecha] of [
    ['el mismo lunes', '2026-03-02'],
    ['el miercoles', '2026-03-04'],
    ['el viernes', '2026-03-06'],
    ['el sabado', '2026-03-07'],
    ['el domingo', '2026-03-08'],
  ] as const) {
    caso(R, `segunda ausencia de la misma persona y semana (${dia})`, 'rechaza', con, (m) =>
      crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha, horasPorTipo: { enfermedad: 4 }, horasExtra: 0 }),
      { mensaje: /ya tiene una ausencia/ },
    );
  }
  caso(R, 'la semana siguiente de la misma persona (lunes)', 'acepta', con, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-09', horasPorTipo: { enfermedad: 4 }, horasExtra: 0 }),
  );
  caso(R, 'la misma semana de otra persona', 'acepta', con, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.pedro, fecha: HOY, horasPorTipo: { enfermedad: 4 }, horasExtra: 0 }),
  );
  caso(R, 'editar una ausencia moviendola a una semana ya cargada', 'rechaza', con, (m) => {
    const otra = crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-16', horasPorTipo: { estudio: 2 }, horasExtra: 0 }).id;
    crud.actualizarAusencia(m.ctx, otra, { colaboradorId: m.juan, fecha: '2026-03-03', horasPorTipo: { estudio: 2 }, horasExtra: 0 });
  }, { mensaje: /ya tiene una ausencia/ });
  caso(R, 'editar una ausencia sin cambiar de semana', 'acepta', con, (m) => {
    const id = crud.listarAusencias(m.ctx.db)[0]!.id;
    crud.actualizarAusencia(m.ctx, id, { colaboradorId: m.juan, fecha: '2026-03-05', horasPorTipo: { vacaciones: 16 }, horasExtra: 0 });
  });
  caso(R, 'sin ninguna hora (ni tipos ni extra)', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: {}, horasExtra: 0 }),
    { mensaje: /no tiene horas/ },
  );
  caso(R, 'todos los tipos en 0 y extra 0', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 0, enfermedad: 0 }, horasExtra: 0 }),
  );
  caso(R, 'solo horas extra (sin tipos)', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: {}, horasExtra: 4 }),
  );
  caso(R, 'solo un tipo', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
  );
  caso(R, 'horas de un tipo = 0,01', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 0.01 }, horasExtra: 0 }),
  );
  caso(R, 'horas de un tipo = -0,01', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: -0.01 }, horasExtra: 0 }),
    { mensaje: /negativo/ },
  );
  caso(R, 'horas extra = -0,01', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: -0.01 }),
    { mensaje: /negativo/ },
  );
  caso(R, 'horas negativas en un tipo compensadas por otro positivo (8 y -8)', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8, enfermedad: -8 }, horasExtra: 0 }),
  );
  caso(R, '1.000 horas de vacaciones en una semana de 45 h', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 1000 }, horasExtra: 0 }),
    { pregunta: '¿Hay tope para las horas de una ausencia semanal? (16.2 del traspaso). Hoy se acepta 1.000 h.' },
  );
  caso(R, 'colaborador inexistente', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: 'no-existe', fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
    { mensaje: /no existe/ },
  );
  caso(R, 'tipo de ausencia que no existe en la lista ("tipoInventado")', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { tipoInventado: 4 }, horasExtra: 0 }),
    { hallazgo: 'F-06', pregunta: 'La API crea tipos de ausencia nuevos sin avisar (el importador de pantalla, en cambio, rechaza los desconocidos).' },
  );
  caso(R, 'tipo de ausencia con clave vacia', 'rechaza', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { '': 4 }, horasExtra: 0 }),
    { hallazgo: 'F-06' },
  );
  caso(R, 'persona dada de baja antes de esa semana', 'acepta', () => {
    const m = mundo();
    crud.darDeBajaColaborador(m.ctx, m.juan, '2026-01-30');
    return m;
  }, (m) => crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }), {
    pregunta: '¿Se puede cargar una ausencia a alguien ya dado de baja (o antes de su alta)? Hoy se acepta.',
  });
  caso(R, 'semana muy lejana en el pasado (1900-01-01)', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '1900-01-01', horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
    { pregunta: 'No hay rango de fechas razonable: 1900 y 2999 se aceptan.' },
  );
  caso(R, 'semana muy lejana en el futuro (2999-12-31)', 'acepta', mundo, (m) =>
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2999-12-31', horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
  );
  caso(R, 'borrar una ausencia inexistente', 'rechaza', mundo, (m) => crud.borrarAusencia(m.ctx, 'no-existe'), { mensaje: /no existe/ });

  it('lote: omite con motivo a quien ya tiene la semana, crea al resto y el motivo trae el nombre', () => {
    const m = mundo();
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
    const r = crud.crearAusenciasEnLote(m.ctx, {
      colaboradorIds: [m.juan, m.pedro, 'fantasma'],
      fecha: '2026-03-04',
      horasPorTipo: { estudio: 4 },
      horasExtra: 0,
    });
    expect(r.creadas).toBe(1);
    expect(r.omitidas).toHaveLength(2);
    expect(r.omitidas[0]).toMatch(/^Juan: Esa persona ya tiene una ausencia/);
    expect(r.omitidas.join(' ')).not.toMatch(MENSAJE_FEO);
    // "fantasma" no tiene nombre: el motivo trae el id, que es lo unico que hay
    expect(r.omitidas[1]).toMatch(/fantasma: El colaborador indicado no existe/);
  });
  caso(R, 'lote: sin ningun colaborador', 'rechaza', mundo, (m) =>
    crud.crearAusenciasEnLote(m.ctx, { colaboradorIds: [], fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }),
    { mensaje: /al menos un colaborador/ },
  );
  caso(R, 'lote: sin horas para ninguno', 'rechaza', mundo, (m) => {
    const r = crud.crearAusenciasEnLote(m.ctx, { colaboradorIds: [m.juan], fecha: HOY, horasPorTipo: {}, horasExtra: 0 });
    if (r.creadas === 0) throw new crud.ErrorDeValidacion(r.omitidas.length > 0 ? r.omitidas : ['No se creo ninguna ausencia.']);
  });
});

// ===========================================================================
// 6. FERIADOS
// ===========================================================================

describe('FERIADOS: lunes a viernes, horas > 0', () => {
  const R = 'Feriado';
  const diaSemana: Array<[string, string, Esperado]> = [
    ['lunes', '2026-03-02', 'acepta'],
    ['martes', '2026-03-03', 'acepta'],
    ['viernes', '2026-03-06', 'acepta'],
    ['sabado', '2026-03-07', 'rechaza'],
    ['domingo', '2026-03-08', 'rechaza'],
  ];
  for (const [dia, fecha, esperado] of diaSemana) {
    caso(R, `fecha en ${dia}`, esperado, mundo, (m) => crud.crearExcepcion(m.ctx, { fecha, motivo: 'Feriado', horasADescontar: 9 }), esperado === 'rechaza' ? { mensaje: /sábado o domingo/ } : {});
  }
  caso(R, 'horas a descontar 0', 'rechaza', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 0 }), { mensaje: /cero/ });
  caso(R, 'horas a descontar -0,01', 'rechaza', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: -0.01 }), { mensaje: /negativo/ });
  caso(R, 'horas a descontar 0,01', 'acepta', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 0.01 }));
  caso(R, 'horas a descontar 90 (el doble de una semana)', 'acepta', mundo, (m) => crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 90 }), {
    pregunta: '¿Hay tope para un feriado? (16.2). Hoy se acepta 90 h y tambien 1.000.000 h.',
  });
  caso(R, 'editar un feriado moviendolo a sabado', 'rechaza', mundo, (m) => {
    const id = crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 9 }).id;
    crud.actualizarExcepcion(m.ctx, id, { fecha: '2026-03-07', motivo: 'F', horasADescontar: 9 });
  }, { mensaje: /sábado o domingo/ });
  caso(R, 'editar un feriado a 0 horas', 'rechaza', mundo, (m) => {
    const id = crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 9 }).id;
    crud.actualizarExcepcion(m.ctx, id, { fecha: HOY, motivo: 'F', horasADescontar: 0 });
  });
  caso(R, 'borrar un feriado inexistente', 'rechaza', mundo, (m) => crud.borrarExcepcion(m.ctx, 'no-existe'), { mensaje: /no existe/ });
});

// ===========================================================================
// 7. PROYECTOS: varias areas, seguimiento, borrado
// ===========================================================================

describe('PROYECTO: area, horas, sumas de areas, seguimiento', () => {
  const R = 'Proyecto';
  const dosAreas = (m: Mundo, a: number, b: number) => [
    { areaId: m.areaId, subareaId: m.subareaId, horas: a },
    { areaId: m.area2Id, subareaId: null as string | null, horas: b },
  ];
  caso(R, 'area inexistente', 'rechaza', mundo, (m) => proyecto(m, 'P', { areaId: 'no-existe', subareaId: null }), { mensaje: /área/ });
  caso(R, 'subarea de otra area', 'rechaza', mundo, (m) => proyecto(m, 'P', { areaId: m.area2Id }), { mensaje: /no pertenece/ });
  caso(R, 'cliente inexistente', 'rechaza', mundo, (m) => proyecto(m, 'P', { clienteId: 'no-existe' }), { mensaje: /cliente/ });
  caso(R, 'varias areas: la suma es exactamente el total (600 + 400 = 1000)', 'acepta', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400) }),
  );
  caso(R, 'varias areas: la suma es el total + 0,01', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400.01) }),
    { mensaje: /suman/ },
  );
  caso(R, 'varias areas: la suma es el total - 0,01', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 399.99) }),
    { mensaje: /suman/ },
  );
  caso(R, 'varias areas: diferencia de 0,0000001 h (por debajo de la tolerancia)', 'acepta', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400.0000001) }),
  );
  caso(R, 'varias areas: una de las areas con 0 horas', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 1000, 0) }),
  );
  caso(R, 'varias areas: una de las areas con horas negativas que compensa la suma', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 1100, -100) }),
  );
  caso(R, 'varias areas: la misma area repetida', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 500 },
      { areaId: m.areaId, subareaId: m.subareaId, horas: 500 },
    ] }),
    { mensaje: /repetida/ },
  );
  caso(R, 'varias areas: un area inexistente', 'rechaza', mundo, (m) =>
    proyecto(m, 'P', { horasPresupuestadas: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 500 },
      { areaId: 'no-existe', subareaId: null, horas: 500 },
    ] }),
  );
  caso(R, 'una sola area en la lista de areas (se trata como proyecto de una area)', 'acepta', mundo, (m) =>
    proyecto(m, 'P', { areas: [{ areaId: m.areaId, subareaId: m.subareaId, horas: 450 }] }),
  );
  caso(R, 'editar: sacar un area que una asignacion representa', 'rechaza', () => {
    const m = mundo();
    const p = proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400) });
    asignar(m, { proyectoId: p, areaRepresentadaId: m.area2Id, pesoDedicacion: null });
    return { m, p };
  }, ({ m, p }) => crud.actualizarProyecto(m.ctx, p, entradaProyecto(m, 'P', { horasPresupuestadas: 600, areas: [{ areaId: m.areaId, subareaId: m.subareaId, horas: 600 }] })), {
    mensaje: /representando/,
  });
  caso(R, 'borrar un proyecto con asignaciones', 'rechaza', () => {
    const m = mundo();
    const p = proyecto(m);
    asignar(m, { proyectoId: p });
    return { m, p };
  }, ({ m, p }) => crud.borrarProyecto(m.ctx, p), { mensaje: /asignación/ });
  caso(R, 'borrar un proyecto sin asignaciones', 'acepta', mundo, (m) => crud.borrarProyecto(m.ctx, proyecto(m)));
  caso(R, 'borrar un proyecto inexistente', 'rechaza', mundo, (m) => crud.borrarProyecto(m.ctx, 'no-existe'), { mensaje: /no existe/ });
  // Decision del usuario (2026-11-11): se puede borrar como cualquier otro; la cotizacion queda
  // Inactiva y sin proyecto, y todo queda en Auditoria.
  caso(R, 'borrar un proyecto que nacio de una conversion (sin asignaciones)', 'acepta', () => {
    const m = mundo();
    const c = cotizacion(m, 'Conv');
    const { proyectoId } = crud.convertirCotizacion(m.ctx, c, HOY);
    return { m, proyectoId };
  }, ({ m, proyectoId }) => crud.borrarProyecto(m.ctx, proyectoId));

  describe('seguimiento (doble click en Detalle por proyecto)', () => {
    const RS = 'Seguimiento';
    const conP = () => {
      const m = mundo();
      return { m, p: proyecto(m) };
    };
    for (const [valor, esperado] of [
      [0, 'acepta'],
      [50, 'acepta'],
      [100, 'acepta'],
      [100.0001, 'rechaza'],
      [100.01, 'rechaza'],
      [-0.0001, 'rechaza'],
      [-1, 'rechaza'],
    ] as Array<[number, Esperado]>) {
      caso(RS, `% de avance ${valor}`, esperado, conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: valor }), esperado === 'rechaza' ? { mensaje: /0 a 100/ } : {});
    }
    caso(RS, '% de avance vacio (null)', 'acepta', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: null }));
    for (const [valor, esperado] of [
      [0, 'acepta'],
      [0.01, 'acepta'],
      [-0.01, 'rechaza'],
    ] as Array<[number, Esperado]>) {
      caso(RS, `horas consumidas ${valor}`, esperado, conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { horasConsumidas: valor }));
    }
    caso(RS, 'horas presupuestadas 0', 'rechaza', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { horasPresupuestadas: 0 }));
    caso(RS, 'horas presupuestadas -1', 'rechaza', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { horasPresupuestadas: -1 }));
    for (const [valor, esperado] of [
      [100, 'acepta'],
      [100.0001, 'rechaza'],
      [-0.0001, 'rechaza'],
    ] as Array<[number, Esperado]>) {
      caso(RS, `facturacion ${valor} %`, esperado, conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeFacturacion: valor }));
    }
    caso(RS, 'fecha limite anterior al inicio', 'rechaza', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { fechaDeadline: '2026-03-01' }));
    caso(RS, 'fecha limite igual al inicio', 'acepta', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { fechaDeadline: HOY }));
    caso(RS, 'proyecto inexistente', 'rechaza', mundo, (m) => crud.actualizarSeguimientoProyecto(m.ctx, 'no-existe', { porcentajeAvance: 10 }), { mensaje: /no existe/ });
    caso(RS, 'tramoId en un proyecto de una sola area', 'rechaza', conP, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: 10, tramoId: 'x' }));
    caso(RS, 'proyecto con varias areas: tramoId que no es del proyecto', 'rechaza', () => {
      const m = mundo();
      const p = proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400) });
      return { m, p };
    }, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: 10, tramoId: 'otro' }), { mensaje: /no pertenece/ });
    caso(RS, 'proyecto con varias areas: % de avance 100,0001 del proyecto entero', 'rechaza', () => {
      const m = mundo();
      const p = proyecto(m, 'P', { horasPresupuestadas: 1000, areas: dosAreas(m, 600, 400) });
      return { m, p };
    }, ({ m, p }) => crud.actualizarSeguimientoProyecto(m.ctx, p, { porcentajeAvance: 100.0001 }), { mensaje: /0 a 100/ });
  });
});

// ===========================================================================
// 8. COTIZACIONES: estado, ID HubSpot, fecha cotizada, edicion
// ===========================================================================

describe('COTIZACION: estado, ID HubSpot, convertida', () => {
  const R = 'Cotizacion';
  caso(R, 'estado Activo', 'acepta', mundo, (m) => cotizacion(m, 'C', { estado: 'Activo' }));
  caso(R, 'estado Inactivo', 'acepta', mundo, (m) => cotizacion(m, 'C', { estado: 'Inactivo' }));
  caso(R, 'estado "Proyecto en curso" a mano (lo pone solo la conversion)', 'rechaza', mundo, (m) => cotizacion(m, 'C', { estado: 'Proyecto en curso' }), {
    mensaje: /conversión|convertir/,
  });
  caso(R, 'estado inexistente', 'rechaza', mundo, (m) => cotizacion(m, 'C', { estado: 'Borrador' }), { mensaje: /no existe/ });
  caso(R, 'estado vacio', 'rechaza', mundo, (m) => cotizacion(m, 'C', { estado: '' }));
  caso(R, 'estado con otra capitalizacion ("activo")', 'rechaza', mundo, (m) => cotizacion(m, 'C', { estado: 'activo' }));

  for (const [id, esperado] of [
    ['123456', 'acepta'],
    ['0', 'acepta'],
    ['0123', 'acepta'],
    ['9'.repeat(40), 'acepta'],
    ['abc', 'rechaza'],
    ['12a', 'rechaza'],
    ['', 'rechaza'],
    [' 123', 'rechaza'],
    ['123 ', 'rechaza'],
    ['12 3', 'rechaza'],
    ['-1', 'rechaza'],
    ['1.5', 'rechaza'],
    ['1e3', 'rechaza'],
    ['١٢٣', 'rechaza'],
    ['１２３', 'rechaza'],
  ] as Array<[string, Esperado]>) {
    caso(R, `ID HubSpot "${id.length > 12 ? `${id.slice(0, 6)}...(${id.length} digitos)` : id}"`, esperado, mundo, (m) => cotizacion(m, 'C', { idHubspot: id }), esperado === 'rechaza' ? { mensaje: /dígitos|número/ } : {});
  }
  caso(R, 'ID HubSpot repetido en otra cotizacion', 'rechaza', () => {
    const m = mundo();
    cotizacion(m, 'Primera', { idHubspot: '555' });
    return m;
  }, (m) => cotizacion(m, 'Segunda', { idHubspot: '555' }), { mensaje: /ya está cargado en la cotización "Primera"/ });
  caso(R, 'ID HubSpot "0555" no choca con "555" (son textos distintos)', 'acepta', () => {
    const m = mundo();
    cotizacion(m, 'Primera', { idHubspot: '555' });
    return m;
  }, (m) => cotizacion(m, 'Segunda', { idHubspot: '0555' }), {
    pregunta: '"555" y "0555" se tratan como IDs distintos. ¿Se deben normalizar los ceros a la izquierda?',
  });
  caso(R, 'editar una cotizacion conservando su propio ID HubSpot', 'acepta', () => {
    const m = mundo();
    const id = cotizacion(m, 'Primera', { idHubspot: '555' });
    return { m, id };
  }, ({ m, id }) => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'Primera', { idHubspot: '555', observaciones: 'x' })));
  caso(R, 'editar una cotizacion poniendole el ID HubSpot de otra', 'rechaza', () => {
    const m = mundo();
    cotizacion(m, 'Primera', { idHubspot: '555' });
    const id = cotizacion(m, 'Segunda', { idHubspot: '556' });
    return { m, id };
  }, ({ m, id }) => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'Segunda', { idHubspot: '555' })), { mensaje: /ya está cargado/ });
  caso(R, 'dos cotizaciones sin ID HubSpot (null no choca)', 'acepta', () => {
    const m = mundo();
    cotizacion(m, 'Primera');
    return m;
  }, (m) => cotizacion(m, 'Segunda'));
  caso(R, 'dos cotizaciones con el mismo nombre', 'acepta', () => {
    const m = mundo();
    cotizacion(m, 'Igual');
    return m;
  }, (m) => cotizacion(m, 'Igual'), {
    pregunta: 'Las cotizaciones pueden repetir nombre (los proyectos no). El traspaso dice "Cotizacion: como proyecto": ¿el nombre tambien debe ser unico?',
  });
  caso(R, 'varias areas: suma exacta', 'acepta', mundo, (m) =>
    cotizacion(m, 'C', { horasTotales: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 600 },
      { areaId: m.area2Id, subareaId: null, horas: 400 },
    ] }),
  );
  caso(R, 'varias areas: suma + 0,01', 'rechaza', mundo, (m) =>
    cotizacion(m, 'C', { horasTotales: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 600 },
      { areaId: m.area2Id, subareaId: null, horas: 400.01 },
    ] }),
    { mensaje: /suman/ },
  );
  caso(R, 'una cotizacion convertida no se edita', 'rechaza', () => {
    const m = mundo();
    const id = cotizacion(m, 'Conv');
    crud.convertirCotizacion(m.ctx, id, HOY);
    return { m, id };
  }, ({ m, id }) => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'Conv', { observaciones: 'cambio' })), { mensaje: /convertida/ });
  caso(R, 'una cotizacion convertida no se borra', 'rechaza', () => {
    const m = mundo();
    const id = cotizacion(m, 'Conv');
    crud.convertirCotizacion(m.ctx, id, HOY);
    return { m, id };
  }, ({ m, id }) => crud.borrarCotizacion(m.ctx, id), { mensaje: /convertida/ });
  caso(R, 'borrar una cotizacion inexistente', 'rechaza', mundo, (m) => crud.borrarCotizacion(m.ctx, 'no-existe'), { mensaje: /no existe/ });
  caso(R, 'una cotizacion se puede editar para poner estado Inactivo', 'acepta', () => {
    const m = mundo();
    return { m, id: cotizacion(m, 'C') };
  }, ({ m, id }) => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'C', { estado: 'Inactivo' })));
});

// ===========================================================================
// 9. ASIGNACIONES
// ===========================================================================

describe('ASIGNACION: destino, escala, horas, parte del proyecto', () => {
  const R = 'Asignacion';
  const conProyecto = () => {
    const m = mundo();
    return { m, p: proyecto(m) };
  };
  caso(R, 'sin proyecto ni cotizacion', 'rechaza', mundo, (m) => asignar(m, {}), { mensaje: /proyecto o de una cotización/ });
  caso(R, 'con proyecto Y cotizacion a la vez', 'rechaza', () => {
    const m = mundo();
    return { m, p: proyecto(m), c: cotizacion(m) };
  }, ({ m, p, c }) => asignar(m, { proyectoId: p, cotizacionId: c }), { mensaje: /proyecto o de una cotización/ });
  caso(R, 'colaborador inexistente', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, colaboradorId: 'no-existe' }), { mensaje: /colaborador/ });
  caso(R, 'proyecto inexistente', 'rechaza', mundo, (m) => asignar(m, { proyectoId: 'no-existe' }), { mensaje: /proyecto/ });
  caso(R, 'cotizacion inexistente', 'rechaza', mundo, (m) => asignar(m, { cotizacionId: 'no-existe' }), { mensaje: /cotización/ });

  for (const [peso, esperado, mensaje] of [
    [0, 'acepta', undefined],
    [0.0001, 'acepta', undefined],
    [0.5, 'acepta', undefined],
    [1, 'acepta', undefined],
    [1.0000001, 'rechaza', /escala 0 a 1/],
    [1.0001, 'rechaza', /escala 0 a 1/],
    [50, 'rechaza', /escala 0 a 1/],
    [-0.0001, 'rechaza', /negativa/],
  ] as Array<[number, Esperado, RegExp | undefined]>) {
    caso(R, `dedicacion ${peso} (${peso * 100} %)`, esperado, conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: peso }), mensaje ? { mensaje } : {});
  }
  caso(R, 'dedicacion vacia = exclusiva', 'acepta', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null }));
  caso(R, 'modo porcentaje con horas cargadas', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, horasAsignadas: 10 }));
  caso(R, 'modo horas con porcentaje cargado', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: 0.5, horasAsignadas: 10 }));
  caso(R, 'modo horas sin horas', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: null }), { mensaje: /obligatorio/ });
  caso(R, 'horas = 0', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 0 }), { mensaje: /cero/ });
  caso(R, 'horas = -1', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: -1 }));
  caso(R, 'horas = 0,0001', 'acepta', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 0.0001 }));
  caso(R, 'horas = exactamente la capacidad de las 4 semanas (180 h = 100 %)', 'acepta', conProyecto, ({ m, p }) =>
    asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 180 }),
  );
  caso(R, 'horas = capacidad + 0,01 (180,01 h = 100,006 %)', 'rechaza', conProyecto, ({ m, p }) =>
    asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 180.01 }),
    { mensaje: /quedaría al/ },
  );
  caso(R, 'horas sin capacidad en el rango (persona de baja todo el periodo no aplica; rango de un sabado)', 'acepta', conProyecto, ({ m, p }) =>
    asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 10, fechaDesde: '2026-03-07', fechaHasta: '2026-03-08' }),
    { pregunta: 'Una asignacion en horas sobre un rango sin dias habiles (sabado-domingo) se acepta: ¿corresponde rechazarla?' },
  );

  // ---- parte del proyecto
  for (const [valor, esperado, mensaje] of [
    [0, 'rechaza', /mayor que cero/],
    [-0.1, 'rechaza', /mayor que cero/],
    [0.0001, 'acepta', undefined],
    [1, 'acepta', undefined],
    [1.0000001, 'rechaza', /100 %/],
    [2, 'rechaza', /100 %/],
  ] as Array<[number, Esperado, RegExp | undefined]>) {
    caso(R, `parte del proyecto en % = ${valor}`, esperado, conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null, topePorcentajeProyecto: valor }), mensaje ? { mensaje } : {});
  }
  for (const [valor, esperado] of [
    [0, 'rechaza'],
    [-1, 'rechaza'],
    [0.01, 'acepta'],
    [450, 'acepta'],
    [450.01, 'rechaza'],
  ] as Array<[number, Esperado]>) {
    caso(R, `parte del proyecto en horas = ${valor} (proyecto de 450 h)`, esperado, conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null, topeHorasProyecto: valor }));
  }
  caso(R, 'parte del proyecto en % y en horas a la vez', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null, topePorcentajeProyecto: 0.5, topeHorasProyecto: 100 }), { mensaje: /no en las dos/ });
  caso(R, '% del proyecto (legado) con modo horas', 'rechaza', conProyecto, ({ m, p }) => asignar(m, { proyectoId: p, modo: 'horas', pesoDedicacion: null, horasAsignadas: 10, porcentajeSobre: 'proyecto' }));

  // ---- suma de partes de todas las personas <= 100 % de las horas del proyecto (en proyecto Y en cotizacion)
  const personas = (m: Mundo) => {
    const ana = crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana')).id;
    return { juan: m.juan, pedro: m.pedro, ana };
  };
  for (const destino of ['proyecto', 'cotizacion'] as const) {
    const mundoDestino = () => {
      const m = mundo();
      const id = destino === 'proyecto' ? proyecto(m) : cotizacion(m);
      return { m, id, ...personas(m) };
    };
    const dest = (id: string): Partial<crud.EntradaAsignacion> => (destino === 'proyecto' ? { proyectoId: id } : { cotizacionId: id });
    caso(`${R} (${destino})`, 'partes en %: 50 % + 50 % = 100 % exacto', 'acepta', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topePorcentajeProyecto: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topePorcentajeProyecto: 0.5 }));
    caso(`${R} (${destino})`, 'partes en %: 50 % + 50,01 % = 100,01 %', 'rechaza', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topePorcentajeProyecto: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topePorcentajeProyecto: 0.5001 }), { mensaje: /no pueden superar el 100 %/ });
    caso(`${R} (${destino})`, 'partes en horas: 225 h + 225 h = 450 h exacto', 'acepta', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topeHorasProyecto: 225 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topeHorasProyecto: 225 }));
    caso(`${R} (${destino})`, 'partes en horas: 225 h + 225,01 h = 450,01 h', 'rechaza', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topeHorasProyecto: 225 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topeHorasProyecto: 225.01 }), { mensaje: /no pueden superar el 100 %/ });
    caso(`${R} (${destino})`, 'partes mezcladas: 225 h + 50 % = 450 h exacto', 'acepta', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topeHorasProyecto: 225 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topePorcentajeProyecto: 0.5 }));
    caso(`${R} (${destino})`, 'partes mezcladas: 225,01 h + 50 % = 450,01 h', 'rechaza', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topeHorasProyecto: 225.01 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topePorcentajeProyecto: 0.5 }), { mensaje: /no pueden superar el 100 %/ });
    caso(`${R} (${destino})`, 'tres personas: 40 % + 40 % + 20 % = 100 % exacto', 'acepta', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topePorcentajeProyecto: 0.4 });
      asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topePorcentajeProyecto: 0.4 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.ana, pesoDedicacion: null, topePorcentajeProyecto: 0.2 }));
    caso(`${R} (${destino})`, 'editar la propia parte no se cuenta dos veces', 'acepta', () => {
      const w = mundoDestino();
      const { id } = asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topePorcentajeProyecto: 0.6 });
      return { ...w, asignacion: id };
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, pesoDedicacion: null, topePorcentajeProyecto: 1 }, w.asignacion));
    caso(`${R} (${destino})`, 'dedicacion en horas (100 h) + parte en horas (400 h): para la suma cuenta la menor (100 h)', 'acepta', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, modo: 'horas', pesoDedicacion: null, horasAsignadas: 100, topeHorasProyecto: 400 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topeHorasProyecto: 350 }));
    caso(`${R} (${destino})`, 'dedicacion en horas (100 h) + parte en horas (400 h): 350,01 h de otra persona pasa del total', 'rechaza', () => {
      const w = mundoDestino();
      asignar(w.m, { ...dest(w.id), colaboradorId: w.juan, modo: 'horas', pesoDedicacion: null, horasAsignadas: 100, topeHorasProyecto: 400 });
      return w;
    }, (w) => asignar(w.m, { ...dest(w.id), colaboradorId: w.pedro, pesoDedicacion: null, topeHorasProyecto: 350.01 }), { mensaje: /no pueden superar el 100 %/ });
  }

  // ---- fecha desde vacia = inicio del destino (D19)
  it('fecha desde vacia: toma el inicio del proyecto y queda marcada como derivada', () => {
    const m = mundo();
    const p = proyecto(m, 'P', { fechaInicio: '2026-03-09' });
    asignar(m, { proyectoId: p, fechaDesde: null, fechaHasta: '2026-04-03' });
    const fila = crud.listarAsignaciones(m.ctx.db)[0]!;
    expect(fila.fechaDesde).toBe('2026-03-09');
    expect(fila.fechaDerivada).toBe(true);
  });
  it('fecha desde explicita: no queda marcada como derivada', () => {
    const m = mundo();
    const p = proyecto(m);
    asignar(m, { proyectoId: p });
    expect(crud.listarAsignaciones(m.ctx.db)[0]!.fechaDerivada).toBe(false);
  });
  caso(R, 'fecha desde vacia sin proyecto ni cotizacion', 'rechaza', mundo, (m) => asignar(m, { fechaDesde: null }), { mensaje: /proyecto o de una cotización/ });

  // ---- destino terminal
  caso(R, 'asignar a una cotizacion Inactiva', 'rechaza', () => {
    const m = mundo();
    return { m, c: cotizacion(m, 'C', { estado: 'Inactivo' }) };
  }, ({ m, c }) => asignar(m, { cotizacionId: c }), {
    corregido: 'F-08',
    pregunta: 'D37 y la guia dicen que una cotizacion Inactiva o ya convertida "no recibe asignaciones nuevas", pero solo lo impide el desplegable de la pantalla: la API las acepta.',
  });
  caso(R, 'asignar a una cotizacion ya convertida en proyecto', 'rechaza', () => {
    const m = mundo();
    const c = cotizacion(m, 'C');
    crud.convertirCotizacion(m.ctx, c, HOY);
    return { m, c };
  }, ({ m, c }) => asignar(m, { cotizacionId: c }), { corregido: 'F-08' });
  caso(R, 'asignar a un proyecto ya cerrado, con inicio posterior al cierre', 'acepta', () => {
    const m = mundo();
    return { m, p: proyecto(m, 'P', { fechaFinReal: '2026-03-06' }) };
  }, ({ m, p }) => asignar(m, { proyectoId: p, fechaDesde: '2026-03-09', fechaHasta: '2026-03-20' }), {
    pregunta: '¿Se puede asignar a alguien a un proyecto ya cerrado, en fechas posteriores al cierre? La pantalla oculta los cerrados, la API los acepta.',
  });
  caso(R, 'borrar una asignacion inexistente', 'rechaza', mundo, (m) => crud.borrarAsignacion(m.ctx, 'no-existe'), { mensaje: /no existe/ });
  caso(R, 'lote de proyecto: sin colaboradores', 'rechaza', conProyecto, ({ m, p }) =>
    crud.crearAsignacionesEnLote(m.ctx, { proyectoId: p, colaboradorIds: [], fechaDesde: HOY }, HOY),
    { mensaje: /al menos un colaborador/ },
  );
  it('lote de proyecto: las personas que no se pueden asignar quedan omitidas con motivo y nombre', () => {
    const m = mundo();
    const p = proyecto(m);
    crud.darDeBajaColaborador(m.ctx, m.pedro, '2026-03-03');
    const r = crud.crearAsignacionesEnLote(m.ctx, { proyectoId: p, colaboradorIds: [m.juan, m.pedro], fechaDesde: HOY }, HOY);
    expect(r.creadas).toBe(1);
    expect(r.omitidas).toHaveLength(1);
    expect(r.omitidas[0]).toMatch(/^Pedro: .*fecha de baja/);
    expect(r.omitidas[0]).not.toMatch(MENSAJE_FEO);
  });
});

// ===========================================================================
// 10. SOBREASIGNACION (7.1 por semana; tambien en cotizaciones)
// ===========================================================================

describe('SOBREASIGNACION: 100 % exacto se acepta, 100,01 % se rechaza (proyecto y cotizacion)', () => {
  const R = 'Sobreasignacion';

  for (const destino of ['proyecto', 'cotizacion'] as const) {
    const mundoDos = () => {
      const m = mundo();
      const a = proyecto(m, 'A');
      const b = destino === 'proyecto' ? proyecto(m, 'B') : cotizacion(m, 'B');
      return { m, a, b };
    };
    const hacia = (b: string): Partial<crud.EntradaAsignacion> => (destino === 'proyecto' ? { proyectoId: b } : { cotizacionId: b });
    const R2 = `${R} (segunda asignacion en ${destino})`;
    caso(R2, '50 % + 50 % = 100 % exacto', 'acepta', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5 }));
    caso(R2, '50 % + 50,01 % = 100,01 %', 'rechaza', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5001 }), { mensaje: /quedaría al/ });
    caso(R2, '50 % + 50,000001 % (una millonesima por encima)', 'rechaza', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.50000001 }), { mensaje: /quedaría al/ });
    caso(R2, '50 % + 50,0000001 % (diferencia de 1e-9, bajo la tolerancia)', 'acepta', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5000000001 }));
    caso(R2, '100 % + algo (0,0001 %)', 'rechaza', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 1 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.000001 }), { mensaje: /quedaría al/ });
    caso(R2, '60 % + 60 % = 120 %', 'rechaza', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.6 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.6 }), { mensaje: /quedaría al 120 %.*excede en 20 puntos.*Capacidad libre real/ });
    caso(R2, 'horas: 90 h + 90 h = 180 h = 100 % exacto', 'acepta', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, modo: 'horas', pesoDedicacion: null, horasAsignadas: 90 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), modo: 'horas', pesoDedicacion: null, horasAsignadas: 90 }));
    caso(R2, 'horas: 90 h + 90,01 h', 'rechaza', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, modo: 'horas', pesoDedicacion: null, horasAsignadas: 90 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), modo: 'horas', pesoDedicacion: null, horasAsignadas: 90.01 }), { mensaje: /quedaría al/ });
    caso(R2, 'mezcla: 50 % + 90 h (= 50 %) exacto', 'acepta', () => {
      const w = mundoDos();
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return w;
    }, (w) => asignar(w.m, { ...hacia(w.b), modo: 'horas', pesoDedicacion: null, horasAsignadas: 90 }));
    caso(R2, 'edicion: llevar la existente de 50 % a 50,01 % con otra al 50 %', 'rechaza', () => {
      const w = mundoDos();
      const { id } = asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5 });
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return { ...w, id };
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5001 }, w.id), { mensaje: /quedaría al/ });
    caso(R2, 'edicion: no se suma a si misma (50 % -> 50 %)', 'acepta', () => {
      const w = mundoDos();
      const { id } = asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5 });
      asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
      return { ...w, id };
    }, (w) => asignar(w.m, { ...hacia(w.b), pesoDedicacion: 0.5 }, w.id));
  }

  // ---- el periodo es la semana (decision del usuario)
  const dosProyectos = () => {
    const m = mundo();
    return { m, a: proyecto(m, 'A'), b: proyecto(m, 'B') };
  };
  caso(R, 'dos asignaciones que coinciden en UNA sola semana (110 % esa semana)', 'rechaza', () => {
    const w = dosProyectos();
    asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.5 });
    return w;
  }, (w) => asignar(w.m, { proyectoId: w.b, pesoDedicacion: 0.6, fechaDesde: '2026-03-16', fechaHasta: '2026-03-20' }), { mensaje: /semana del 2026-03-16/ });
  caso(R, 'dos asignaciones en semanas distintas, sin superponerse', 'acepta', () => {
    const w = dosProyectos();
    asignar(w.m, { proyectoId: w.a, pesoDedicacion: 1, fechaDesde: '2026-03-02', fechaHasta: '2026-03-13' });
    return w;
  }, (w) => asignar(w.m, { proyectoId: w.b, pesoDedicacion: 1, fechaDesde: '2026-03-16', fechaHasta: '2026-03-27' }));
  caso(R, 'dos asignaciones en la misma semana pero en dias distintos (lun-mie y jue-vie): se mide por semana', 'rechaza', () => {
    const w = dosProyectos();
    asignar(w.m, { proyectoId: w.a, pesoDedicacion: 0.6, fechaDesde: '2026-03-02', fechaHasta: '2026-03-04' });
    return w;
  }, (w) => asignar(w.m, { proyectoId: w.b, pesoDedicacion: 0.6, fechaDesde: '2026-03-05', fechaHasta: '2026-03-06' }), { mensaje: /quedaría al 120 %/ });
  caso(R, 'asignacion con fecha desde un domingo (misma semana que el lunes anterior) sin superposicion real', 'acepta', () => {
    const w = dosProyectos();
    asignar(w.m, { proyectoId: w.a, pesoDedicacion: 1, fechaDesde: '2026-03-02', fechaHasta: '2026-03-06' });
    return w;
  }, (w) => asignar(w.m, { proyectoId: w.b, pesoDedicacion: 1, fechaDesde: '2026-03-08', fechaHasta: '2026-03-13' }));
  caso(R, 'proyecto ya cerrado: sus asignaciones dejan de contar desde la fecha de fin real (D45)', 'acepta', () => {
    const m = mundo();
    const a = proyecto(m, 'A');
    asignar(m, { proyectoId: a, pesoDedicacion: 1, fechaHasta: null });
    crud.cerrarProyecto(m.ctx, a, '2026-03-06');
    return { m, b: proyecto(m, 'B') };
  }, ({ m, b }) => asignar(m, { proyectoId: b, pesoDedicacion: 1, fechaDesde: '2026-03-09', fechaHasta: '2026-03-20' }));
  caso(R, 'proyecto cerrado: pero en la semana del cierre si cuenta', 'rechaza', () => {
    const m = mundo();
    const a = proyecto(m, 'A');
    asignar(m, { proyectoId: a, pesoDedicacion: 1, fechaHasta: null });
    crud.cerrarProyecto(m.ctx, a, '2026-03-06');
    return { m, b: proyecto(m, 'B') };
  }, ({ m, b }) => asignar(m, { proyectoId: b, pesoDedicacion: 0.5, fechaDesde: '2026-03-04', fechaHasta: '2026-03-13' }), { mensaje: /quedaría al 150 %/ });
  caso(R, 'dos personas distintas al 100 % en el mismo proyecto (8.1: no es sobreasignacion)', 'acepta', () => {
    const m = mundo();
    const p = proyecto(m);
    asignar(m, { proyectoId: p, colaboradorId: m.juan, pesoDedicacion: 1 });
    return { m, p };
  }, ({ m, p }) => asignar(m, { proyectoId: p, colaboradorId: m.pedro, pesoDedicacion: 1 }));
  caso(R, 'la cotizacion de otra persona/cotizacion no cuenta contra una asignacion real (solo por persona)', 'acepta', () => {
    const m = mundo();
    const c = cotizacion(m);
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.9 });
    return { m, p: proyecto(m) };
  }, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: 0.9 }), {
    pregunta: 'Una asignacion real al 90 % se acepta aunque la misma persona ya este al 90 % en una cotizacion (no se suman). Es lo que dice el codigo, pero 7.1/D47 hablan de "capacidad semanal": ¿es lo buscado?',
  });
  caso(R, 'dos cotizaciones de la misma persona al 60 % + 60 %: la segunda se rechaza?', 'acepta', () => {
    const m = mundo();
    const c1 = cotizacion(m, 'C1');
    asignar(m, { cotizacionId: c1, pesoDedicacion: 0.6 });
    return { m, c2: cotizacion(m, 'C2') };
  }, ({ m, c2 }) => asignar(m, { cotizacionId: c2, pesoDedicacion: 0.6 }), {
    pregunta: 'La sobreasignacion entre DOS cotizaciones de la misma persona no se controla (solo se compara contra asignaciones reales). D47 dice que una asignacion a cotizacion que sobreasigne "se rechaza igual que en un proyecto": ¿incluye cotizacion contra cotizacion?',
  });
  it('el mensaje de rechazo dice el porcentaje, el exceso, la capacidad libre real y las semanas', () => {
    const m = mundo();
    const a = proyecto(m, 'A');
    const b = proyecto(m, 'B');
    asignar(m, { proyectoId: a, pesoDedicacion: 0.7 });
    const r = probar(() => asignar(m, { proyectoId: b, pesoDedicacion: 0.6 }));
    expect(r.acepta).toBe(false);
    expect(r.mensaje).toMatch(/Juan quedaría al 130 % en la semana del 2026-03-02: excede en 30 puntos \(13[.,]5 h\)\. Capacidad libre real esa semana: 13[.,]5 h de 45[.,]0 h\. Afecta 4 semana\(s\)\./);
  });
  it('el servidor manda decimales con punto y fechas ISO, y la pantalla los pasa a coma y dd/mm/aaaa con formatearMensaje', () => {
    const m = mundo();
    const a = proyecto(m, 'A');
    const b = proyecto(m, 'B');
    asignar(m, { proyectoId: a, pesoDedicacion: 0.7 });
    const r = probar(() => asignar(m, { proyectoId: b, pesoDedicacion: 0.6 }));
    expect(r.mensaje).toMatch(/\d\.\d h/); // crudo del servidor (la API devuelve esto tal cual)
    const enPantalla = formatearMensaje(r.mensaje);
    expect(enPantalla).not.toMatch(/\d\.\d h/);
    expect(enPantalla).toContain('semana del 02/03/2026');
    expect(enPantalla).toMatch(/13,5 h de 45,0 h/);
  });
  it.fails('F-09: 100,01 % no dice "quedaria al 100 % ... excede en 0 puntos" (confunde: parece un rechazo sin motivo)', () => {
    const m = mundo();
    const a = proyecto(m, 'A');
    const b = proyecto(m, 'B');
    asignar(m, { proyectoId: a, pesoDedicacion: 0.5 });
    const r = probar(() => asignar(m, { proyectoId: b, pesoDedicacion: 0.5001 }));
    expect(r.acepta).toBe(false);
    expect(r.mensaje).not.toMatch(/al 100 %.*excede en 0 puntos/);
  });
});

// ===========================================================================
// 11. BAJA DEL COLABORADOR
// ===========================================================================

describe('BAJA DEL COLABORADOR: la asignacion termina ese dia o antes', () => {
  const R = 'Baja del colaborador';
  const conBaja = () => {
    const m = mundo();
    const ana = crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { fechaBaja: '2026-03-13' })).id;
    return { m, ana, p: proyecto(m) };
  };
  caso(R, 'hasta = fecha de baja', 'acepta', conBaja, ({ m, ana, p }) => asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaHasta: '2026-03-13' }));
  caso(R, 'hasta = un dia despues de la baja', 'rechaza', conBaja, ({ m, ana, p }) => asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaHasta: '2026-03-14' }), {
    mensaje: /terminar ese día o antes/,
  });
  caso(R, 'hasta = un dia antes de la baja', 'acepta', conBaja, ({ m, ana, p }) => asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaHasta: '2026-03-12' }));
  caso(R, 'sin fecha hasta (la Fecha hasta es obligatoria si hay baja)', 'rechaza', conBaja, ({ m, ana, p }) => asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaHasta: null }), {
    mensaje: /Fecha hasta/,
  });
  caso(R, 'desde = fecha de baja (un dia de asignacion)', 'acepta', conBaja, ({ m, ana, p }) =>
    asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaDesde: '2026-03-13', fechaHasta: '2026-03-13' }),
  );
  caso(R, 'desde = un dia despues de la baja', 'rechaza', conBaja, ({ m, ana, p }) =>
    asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.5, fechaDesde: '2026-03-14', fechaHasta: '2026-03-20' }),
    { mensaje: /anterior al inicio/ },
  );
  caso(R, 'colaborador con baja futura sigue disponible: asignacion que termina antes de la baja', 'acepta', conBaja, ({ m, ana, p }) =>
    asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.3, fechaHasta: '2026-03-06' }),
  );
  caso(R, 'colaborador sin baja: sin fecha hasta es valido', 'acepta', () => {
    const m = mundo();
    return { m, p: proyecto(m) };
  }, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: 0.3, fechaHasta: null }));
  caso(R, 'colaborador reactivado (se quita la baja): sin fecha hasta vuelve a ser valido', 'acepta', () => {
    const w = conBaja();
    crud.reactivarColaborador(w.m.ctx, w.ana);
    return w;
  }, ({ m, ana, p }) => asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: 0.3, fechaHasta: null }));
  caso(R, 'la misma regla rige para cotizaciones (hasta = baja + 1 dia)', 'rechaza', () => {
    const w = conBaja();
    return { ...w, c: cotizacion(w.m) };
  }, ({ m, ana, c }) => asignar(m, { cotizacionId: c, colaboradorId: ana, pesoDedicacion: 0.3, fechaHasta: '2026-03-14' }), { mensaje: /terminar ese día o antes/ });
});

// ===========================================================================
// 12. AREA QUE REPRESENTA (varias areas)
// ===========================================================================

describe('AREA QUE REPRESENTA en proyectos y cotizaciones con varias areas', () => {
  const R = 'Area representada';
  const conVariasAreas = () => {
    const m = mundo();
    const gestion = crud.crearArea(m.ctx, 'Gestion').id;
    const ana = crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana', { areaId: gestion, subareaId: null })).id;
    const p = proyecto(m, 'Multi', {
      horasPresupuestadas: 1000,
      areas: [
        { areaId: m.areaId, subareaId: m.subareaId, horas: 600 },
        { areaId: m.area2Id, subareaId: null, horas: 400 },
      ],
    });
    return { m, gestion, ana, p };
  };
  caso(R, 'persona de una de las areas, sin elegir (representa la suya)', 'acepta', conVariasAreas, ({ m, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null }));
  caso(R, 'persona de otra area (no esta en el proyecto), sin elegir cual representa', 'rechaza', conVariasAreas, ({ m, ana, p }) =>
    asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: null }),
    { mensaje: /elegí cuál representa/ },
  );
  caso(R, 'persona de otra area elige un area del proyecto', 'acepta', conVariasAreas, ({ m, ana, p }) =>
    asignar(m, { proyectoId: p, colaboradorId: ana, pesoDedicacion: null, areaRepresentadaId: m.area2Id }),
  );
  caso(R, 'persona elige un area que NO es del proyecto', 'rechaza', conVariasAreas, ({ m, p, gestion }) =>
    asignar(m, { proyectoId: p, pesoDedicacion: null, areaRepresentadaId: gestion }),
    { mensaje: /no es una de las áreas/ },
  );
  caso(R, 'persona elige una subarea que no corresponde al area del proyecto', 'rechaza', conVariasAreas, ({ m, p }) => {
    const otraSub = crud.crearSubarea(m.ctx, m.areaId, 'Otra').id;
    asignar(m, { proyectoId: p, pesoDedicacion: null, areaRepresentadaId: m.areaId, subareaRepresentadaId: otraSub });
  }, { mensaje: /no es una de las áreas/ });
  caso(R, 'en un proyecto de UNA area no se pregunta ni se valida el area representada', 'acepta', () => {
    const m = mundo();
    const gestion = crud.crearArea(m.ctx, 'Gestion').id;
    return { m, gestion, p: proyecto(m) };
  }, ({ m, gestion, p }) => asignar(m, { proyectoId: p, pesoDedicacion: null, areaRepresentadaId: gestion }));
});

// ===========================================================================
// 13. PARAMETROS
// ===========================================================================

describe('PARAMETROS: rangos', () => {
  const R = 'Parametros';
  const casosParam: Array<[string, number, Esperado]> = [
    ['eficiencia_base', 0, 'rechaza'],
    ['eficiencia_base', -0.0001, 'rechaza'],
    ['eficiencia_base', 0.000000001, 'acepta'],
    ['eficiencia_base', 0.8, 'acepta'],
    ['eficiencia_base', 1, 'acepta'],
    ['eficiencia_base', 1.0000001, 'rechaza'],
    ['eficiencia_base', 80, 'rechaza'],
    ['jornada_estandar_semanal', 0, 'rechaza'],
    ['jornada_estandar_semanal', -45, 'rechaza'],
    ['jornada_estandar_semanal', 0.0001, 'acepta'],
    ['jornada_estandar_semanal', 45, 'acepta'],
    ['objetivo_horas_semana', -0.0001, 'rechaza'],
    ['objetivo_horas_semana', 0, 'acepta'],
    ['objetivo_horas_semana', 680, 'acepta'],
    ['objetivo_horas_trimestre', -0.0001, 'rechaza'],
    ['objetivo_horas_trimestre', 0, 'acepta'],
    ['objetivo_horas_trimestre', 11_500, 'acepta'],
  ];
  for (const [clave, valor, esperado] of casosParam) {
    caso(R, `${clave} = ${valor}`, esperado, mundo, (m) => crud.actualizarParametro(m.ctx, clave, { valor }), esperado === 'rechaza' ? { mensaje: /tiene que ser|no puede ser/ } : {});
  }
  caso(R, 'horizonte_semanas ya no existe como parametro (D54)', 'rechaza', mundo, (m) => crud.actualizarParametro(m.ctx, 'horizonte_semanas', { valor: 52 }), { mensaje: /no existe/ });
  caso(R, 'clave inexistente', 'rechaza', mundo, (m) => crud.actualizarParametro(m.ctx, 'inventado', { valor: 1 }), { mensaje: /no existe/ });
  caso(R, 'solo la descripcion (sin valor)', 'acepta', mundo, (m) => crud.actualizarParametro(m.ctx, 'eficiencia_base', { descripcion: 'x' }));
  caso(R, 'descripcion de 10.000 caracteres', 'acepta', mundo, (m) => crud.actualizarParametro(m.ctx, 'eficiencia_base', { descripcion: SUMA(10_000) }));
  it('el eficiencia_base se guarda como fraccion y el listado la devuelve igual', () => {
    const m = mundo();
    crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 0.75 });
    expect(crud.listarParametros(m.ctx.db).find((p) => p.clave === 'eficiencia_base')!.valor).toBe(0.75);
  });
});

// ===========================================================================
// 14. CONVERSION DE COTIZACION Y REVERSION
// ===========================================================================

describe('CONVERSION: cada causa de rechazo y que no deje nada creado', () => {
  const R = 'Conversion';
  const contar = (m: Mundo) => ({
    proyectos: (m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto').get() as { n: number }).n,
    asignaciones: (m.ctx.db.prepare('SELECT COUNT(*) AS n FROM asignacion').get() as { n: number }).n,
  });
  caso(R, 'cotizacion simple sin asignaciones', 'acepta', mundo, (m) => crud.convertirCotizacion(m.ctx, cotizacion(m), HOY));
  caso(R, 'cotizacion inexistente', 'rechaza', mundo, (m) => crud.convertirCotizacion(m.ctx, 'no-existe', HOY), { mensaje: /no existe/ });
  caso(R, 'ya convertida', 'rechaza', () => {
    const m = mundo();
    const c = cotizacion(m);
    crud.convertirCotizacion(m.ctx, c, HOY);
    return { m, c };
  }, ({ m, c }) => crud.convertirCotizacion(m.ctx, c, HOY), { mensaje: /ya fue convertida/ });
  for (const variante of ['MACA', 'maca', 'MaCa ']) {
    caso(R, `ya existe un proyecto con ese nombre ("MACA" vs "${variante}")`, 'rechaza', () => {
      const m = mundo();
      proyecto(m, 'MACA');
      return { m, c: cotizacion(m, variante) };
    }, ({ m, c }) => crud.convertirCotizacion(m.ctx, c, HOY), { mensaje: /Ya existe un proyecto llamado/ });
  }
  caso(R, 'cotizacion Inactiva', 'acepta', mundo, (m) => crud.convertirCotizacion(m.ctx, cotizacion(m, 'C', { estado: 'Inactivo' }), HOY), {
    pregunta: '¿Se puede convertir una cotizacion Inactiva? (16.2 del traspaso). Hoy se convierte y queda "Proyecto en curso".',
  });
  caso(R, 'sobreasignacion al pasar a asignacion confirmada (60 % real + 60 % de la cotizacion)', 'rechaza', () => {
    const m = mundo();
    const c = cotizacion(m, 'Cot');
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.6 });
    const real = proyecto(m, 'Real');
    asignar(m, { proyectoId: real, pesoDedicacion: 0.6 });
    return { m, c, antes: contar(m) };
  }, ({ m, c }) => crud.convertirCotizacion(m.ctx, c, HOY), { mensaje: /Juan.*quedaría al 120 %/ });
  it('el rechazo por sobreasignacion no deja NADA creado (ni proyecto ni asignaciones) y la cotizacion sigue Activa', () => {
    const m = mundo();
    const c = cotizacion(m, 'Cot');
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.6 });
    asignar(m, { proyectoId: proyecto(m, 'Real'), pesoDedicacion: 0.6 });
    const antes = contar(m);
    const r = probar(() => crud.convertirCotizacion(m.ctx, c, HOY));
    expect(r.acepta).toBe(false);
    expect(contar(m)).toEqual(antes);
    expect(crud.listarCotizaciones(m.ctx.db).find((x) => x.id === c)).toMatchObject({ estado: 'Activo', proyectoConvertidoId: null });
    expect(crud.listarProyectos(m.ctx.db).map((p) => p.nombre)).not.toContain('Cot');
    expect(crud.listarAuditoria(m.ctx.db).filter((f) => f.accion === 'conversion')).toHaveLength(0);
  });
  caso(R, 'el mensaje dice a quien y por que (tres personas, dos con problemas)', 'rechaza', () => {
    const m = mundo();
    const c = cotizacion(m, 'Cot');
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.6 });
    asignar(m, { cotizacionId: c, colaboradorId: m.pedro, pesoDedicacion: 0.6 });
    const real = proyecto(m, 'Real');
    asignar(m, { proyectoId: real, colaboradorId: m.juan, pesoDedicacion: 0.6 });
    asignar(m, { proyectoId: real, colaboradorId: m.pedro, pesoDedicacion: 0.6 });
    return { m, c };
  }, ({ m, c }) => crud.convertirCotizacion(m.ctx, c, HOY), { mensaje: /Juan: .*Pedro: /s });
  caso(R, 'colaborador dado de baja entre la carga de la cotizacion y la conversion', 'rechaza', () => {
    const m = mundo();
    const c = cotizacion(m, 'Cot');
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.3, fechaHasta: '2026-03-27' });
    // La baja ya no se puede dar por la aplicacion con asignaciones pasadas de esa fecha: se fuerza en la base
    // para comprobar que la conversion igual lo detecta.
    m.ctx.db.prepare('UPDATE colaborador SET fecha_baja = ? WHERE id = ?').run('2026-03-13', m.juan);
    return { m, c };
  }, ({ m, c }) => crud.convertirCotizacion(m.ctx, c, HOY), { mensaje: /Juan: .*fecha de baja/ });
  caso(R, 'varias areas: se copian las areas y se convierte', 'acepta', () => {
    const m = mundo();
    const c = cotizacion(m, 'Multi', { horasTotales: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 600 },
      { areaId: m.area2Id, subareaId: null, horas: 400 },
    ] });
    asignar(m, { cotizacionId: c, pesoDedicacion: null });
    return { m, c };
  }, ({ m, c }) => {
    const r = crud.convertirCotizacion(m.ctx, c, HOY);
    const p = crud.listarProyectos(m.ctx.db).find((x) => x.id === r.proyectoId)!;
    expect(p.areas).toHaveLength(2);
    expect(p.horasPresupuestadas).toBe(1000);
  });
  it('una conversion exitosa copia datos, asignaciones y deja la cotizacion "Proyecto en curso"', () => {
    const m = mundo();
    const c = cotizacion(m, 'Cot', { numeroPresupuesto: '77', observaciones: 'obs', pesoPrioridad: 3 });
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.4 });
    const r = crud.convertirCotizacion(m.ctx, c, HOY);
    expect(r.asignacionesCopiadas).toBe(1);
    const p = crud.listarProyectos(m.ctx.db).find((x) => x.id === r.proyectoId)!;
    expect(p).toMatchObject({ nombre: 'Cot', numeroPresupuesto: '77', observaciones: 'obs', pesoPrioridad: 3, horasPresupuestadas: 450, fechaInicio: HOY });
    expect(crud.listarCotizaciones(m.ctx.db).find((x) => x.id === c)).toMatchObject({ estado: 'Proyecto en curso', proyectoConvertidoId: r.proyectoId });
    expect(crud.listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'proyecto')).toHaveLength(1);
    expect(crud.listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'cotizacion')).toHaveLength(1);
  });
});

describe('REVERSION de la conversion: cada bloqueo', () => {
  const R = 'Reversion';
  const convertida = (conAsignacion = true) => {
    const m = mundo();
    const c = cotizacion(m, 'Cot');
    if (conAsignacion) asignar(m, { cotizacionId: c, pesoDedicacion: 0.4 });
    const { proyectoId } = crud.convertirCotizacion(m.ctx, c, HOY);
    return { m, c, proyectoId };
  };
  caso(R, 'camino feliz', 'acepta', convertida, ({ m, c }) => crud.revertirConversion(m.ctx, c));
  caso(R, 'cotizacion inexistente', 'rechaza', mundo, (m) => crud.revertirConversion(m.ctx, 'no-existe'), { mensaje: /no existe/ });
  caso(R, 'cotizacion que nunca se convirtio', 'rechaza', mundo, (m) => crud.revertirConversion(m.ctx, cotizacion(m)), { mensaje: /no fue convertida/ });
  caso(R, 'proyecto cerrado', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    crud.cerrarProyecto(m.ctx, proyectoId, '2026-03-10');
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /cerrado/ });
  caso(R, 'proyecto con % de avance cargado', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    crud.actualizarSeguimientoProyecto(m.ctx, proyectoId, { porcentajeAvance: 10 });
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /seguimiento/ });
  caso(R, 'proyecto con horas consumidas cargadas (aunque sean 0)', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    crud.actualizarSeguimientoProyecto(m.ctx, proyectoId, { horasConsumidas: 0 });
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /seguimiento/ });
  caso(R, 'proyecto con una pausa (aunque este reanudada)', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    crud.pausarProyecto(m.ctx, proyectoId, '2026-03-10');
    crud.reanudarProyecto(m.ctx, proyectoId, '2026-03-12');
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /pausa/ });
  caso(R, 'asignacion del proyecto editada despues de convertir', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    const id = crud.listarAsignaciones(m.ctx.db).find((a) => a.destinoId === proyectoId)!.id;
    asignar(m, { proyectoId, pesoDedicacion: 0.41 }, id);
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /ya no coinciden/ });
  caso(R, 'asignacion nueva agregada al proyecto despues de convertir', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    asignar(m, { proyectoId, colaboradorId: m.pedro, pesoDedicacion: 0.2 });
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /ya no coinciden/ });
  caso(R, 'asignacion del proyecto borrada despues de convertir', 'rechaza', convertida, ({ m, c, proyectoId }) => {
    const id = crud.listarAsignaciones(m.ctx.db).find((a) => a.destinoId === proyectoId)!.id;
    crud.borrarAsignacion(m.ctx, id);
    crud.revertirConversion(m.ctx, c);
  }, { mensaje: /ya no coinciden/ });
  caso(R, 'sin asignaciones, el proyecto con otro nombre de cliente cambiado (editar el proyecto no bloquea)', 'acepta', () => convertida(false), ({ m, c, proyectoId }) => {
    crud.actualizarProyecto(m.ctx, proyectoId, entradaProyecto(m, 'Cot', { observaciones: 'otro texto' }));
    crud.revertirConversion(m.ctx, c);
  }, {
    pregunta: 'Editar los datos del proyecto (observaciones, horas, fechas) despues de convertir NO bloquea la reversion: solo bloquean cierre, seguimiento, pausa y asignaciones distintas. ¿Es lo buscado?',
  });
  it('la reversion deja la cotizacion Activa, borra el proyecto y sus asignaciones y conserva las de la cotizacion', () => {
    const { m, c, proyectoId } = convertida();
    crud.revertirConversion(m.ctx, c);
    expect(crud.listarCotizaciones(m.ctx.db).find((x) => x.id === c)).toMatchObject({ estado: 'Activo', proyectoConvertidoId: null });
    expect(crud.listarProyectos(m.ctx.db).some((p) => p.id === proyectoId)).toBe(false);
    expect(crud.listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'cotizacion')).toHaveLength(1);
    expect(crud.listarAsignaciones(m.ctx.db).filter((a) => a.tipoDestino === 'proyecto')).toHaveLength(0);
  });
  it('despues de revertir se puede volver a convertir y a editar la cotizacion', () => {
    const { m, c } = convertida();
    crud.revertirConversion(m.ctx, c);
    crud.actualizarCotizacion(m.ctx, c, entradaCotizacion(m, 'Cot', { observaciones: 'editada' }));
    expect(probar(() => crud.convertirCotizacion(m.ctx, c, HOY)).acepta).toBe(true);
  });
});

// ===========================================================================
// 15. PAUSAS, CIERRE (D32)
// ===========================================================================

describe('PAUSAS Y CIERRE (D32): todas las combinaciones', () => {
  const R = 'Pausas';
  const nuevo = () => {
    const m = mundo();
    return { m, p: proyecto(m, 'P', { fechaDeadline: '2026-06-30' }) };
  };
  const pausado = () => {
    const w = nuevo();
    crud.pausarProyecto(w.m.ctx, w.p, '2026-03-10');
    return w;
  };
  const conPausaCerrada = () => {
    const w = nuevo();
    crud.pausarProyecto(w.m.ctx, w.p, '2026-03-10');
    crud.reanudarProyecto(w.m.ctx, w.p, '2026-03-20');
    return w;
  };
  caso(R, 'pausar un proyecto en curso', 'acepta', nuevo, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-03-10'));
  caso(R, 'pausar el mismo dia del inicio', 'acepta', nuevo, ({ m, p }) => crud.pausarProyecto(m.ctx, p, HOY));
  caso(R, 'pausar un dia antes del inicio', 'rechaza', nuevo, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-03-01'), { mensaje: /posterior/ });
  caso(R, 'pausar con fecha inexistente', 'rechaza', nuevo, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-02-31'), { corregido: 'F-02' });
  caso(R, 'pausar un proyecto ya cerrado', 'rechaza', () => {
    const w = nuevo();
    crud.cerrarProyecto(w.m.ctx, w.p, '2026-03-20');
    return w;
  }, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-03-25'), { mensaje: /cerrado/ });
  caso(R, 'pausar un proyecto ya pausado', 'rechaza', pausado, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-03-15'), { mensaje: /ya está pausado/ });
  caso(R, 'pausar un proyecto inexistente', 'rechaza', mundo, (m) => crud.pausarProyecto(m.ctx, 'no-existe', HOY), { mensaje: /no existe/ });
  caso(R, 'reanudar un proyecto que no esta pausado', 'rechaza', nuevo, ({ m, p }) => crud.reanudarProyecto(m.ctx, p, '2026-03-20'), { mensaje: /no está pausado/ });
  caso(R, 'reanudar el mismo dia que se pauso', 'acepta', pausado, ({ m, p }) => crud.reanudarProyecto(m.ctx, p, '2026-03-10'));
  caso(R, 'reanudar un dia antes de la pausa', 'rechaza', pausado, ({ m, p }) => crud.reanudarProyecto(m.ctx, p, '2026-03-09'), { mensaje: /posterior/ });
  caso(R, 'reanudar con fecha inexistente', 'rechaza', pausado, ({ m, p }) => crud.reanudarProyecto(m.ctx, p, '2026-02-31'), { corregido: 'F-02' });
  caso(R, 'reanudar un proyecto inexistente', 'rechaza', mundo, (m) => crud.reanudarProyecto(m.ctx, 'no-existe', HOY), { mensaje: /no existe/ });
  caso(R, 'cerrar un proyecto pausado (hay que reanudarlo antes)', 'rechaza', pausado, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-03-25'), { mensaje: /pausado/ });
  caso(R, 'cerrar un proyecto reanudado', 'acepta', conPausaCerrada, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-03-25'));
  caso(R, 'cerrar el mismo dia del inicio', 'acepta', nuevo, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, HOY));
  caso(R, 'cerrar un dia antes del inicio', 'rechaza', nuevo, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-03-01'), { mensaje: /posterior/ });
  caso(R, 'cerrar con fecha inexistente', 'rechaza', nuevo, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-02-31'), { corregido: 'F-02' });
  caso(R, 'cerrar un proyecto inexistente', 'rechaza', mundo, (m) => crud.cerrarProyecto(m.ctx, 'no-existe', HOY), { mensaje: /no existe/ });
  caso(R, 'pausar de nuevo despues de reanudar (pausas multiples)', 'acepta', conPausaCerrada, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-04-06'));
  caso(R, 'segunda pausa que empieza ANTES del fin de la primera (se superponen)', 'rechaza', conPausaCerrada, ({ m, p }) => crud.pausarProyecto(m.ctx, p, '2026-03-15'), {
    hallazgo: 'F-11',
    pregunta: 'D32 no dice que las pausas no puedan superponerse. ¿Se debe impedir una pausa que empieza dentro de una anterior (o antes de su fin)? Hoy se acepta.',
  });
  caso(R, 'cerrar con una fecha que cae antes del fin de una pausa anterior', 'rechaza', conPausaCerrada, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-03-15'), {
    hallazgo: 'F-11',
    pregunta: 'Cerrar un proyecto con fecha de fin real anterior a una pausa ya cargada deja una pausa fuera de la vida del proyecto. ¿Se bloquea?',
  });
  caso(R, 'cerrar dos veces el mismo proyecto (cambia la fecha de fin real)', 'acepta', () => {
    const w = nuevo();
    crud.cerrarProyecto(w.m.ctx, w.p, '2026-03-20');
    return w;
  }, ({ m, p }) => crud.cerrarProyecto(m.ctx, p, '2026-03-25'), {
    pregunta: 'Cerrar un proyecto ya cerrado se acepta y pisa la fecha (cerrarProyecto no avisa). ¿Esta bien?',
  });
  it('pausar borra la fecha limite y deja la pausa abierta; reanudar la cierra sin restaurar la fecha', () => {
    const { m, p } = nuevo();
    crud.pausarProyecto(m.ctx, p, '2026-03-10');
    let fila = crud.listarProyectos(m.ctx.db).find((x) => x.id === p)!;
    expect(fila.fechaDeadline).toBeNull();
    expect(fila.pausaActiva).toMatchObject({ desde: '2026-03-10' });
    crud.reanudarProyecto(m.ctx, p, '2026-03-12');
    fila = crud.listarProyectos(m.ctx.db).find((x) => x.id === p)!;
    expect(fila.pausaActiva).toBeNull();
    expect(fila.fechaDeadline).toBeNull();
  });
  it('borrar un proyecto pausado borra tambien su historial de pausas', () => {
    const { m, p } = pausado();
    crud.borrarProyecto(m.ctx, p);
    expect(m.ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto_pausa').get()).toMatchObject({ n: 0 });
  });
});

// ===========================================================================
// 16. CONTROL DE VERSION OPTIMISTA (409)
// ===========================================================================

describe('VERSION OPTIMISTA: modificadoEn viejo -> conflicto 409', () => {
  const R = 'Version optimista';

  interface Entidad {
    nombre: string;
    /** Crea el registro y devuelve cómo editarlo con una version esperada. */
    montar: (m: Mundo) => { editar: (version: string | null | undefined) => void; version: () => string | null };
  }
  const entidades: Entidad[] = [
    {
      nombre: 'colaborador',
      montar: (m) => ({
        editar: (v) => crud.actualizarColaborador(m.ctx, m.juan, entradaColaborador(m, 'Juan', { horasPorSemana: 40 }), v),
        version: () => crud.listarColaboradores(m.ctx.db).find((c) => c.id === m.juan)!.modificadoEn,
      }),
    },
    {
      nombre: 'cliente',
      montar: (m) => {
        const id = crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: null }).id;
        return {
          editar: (v) => crud.actualizarCliente(m.ctx, id, { nombre: 'Akron SA', fechaAlta: '2026-01-05', fechaBaja: null }, v),
          version: () => crud.listarClientes(m.ctx.db).find((c) => c.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'ausencia',
      montar: (m) => {
        const id = crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }).id;
        return {
          editar: (v) => crud.actualizarAusencia(m.ctx, id, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 16 }, horasExtra: 0 }, v),
          version: () => crud.listarAusencias(m.ctx.db).find((a) => a.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'feriado',
      montar: (m) => {
        const id = crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 9 }).id;
        return {
          editar: (v) => crud.actualizarExcepcion(m.ctx, id, { fecha: HOY, motivo: 'F2', horasADescontar: 9 }, v),
          version: () => crud.listarExcepciones(m.ctx.db).find((a) => a.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'proyecto',
      montar: (m) => {
        const id = proyecto(m);
        return {
          editar: (v) => crud.actualizarProyecto(m.ctx, id, entradaProyecto(m, 'P1', { observaciones: `o${Math.random()}` }), v),
          version: () => crud.listarProyectos(m.ctx.db).find((a) => a.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'asignacion',
      montar: (m) => {
        const p = proyecto(m);
        const { id } = asignar(m, { proyectoId: p, pesoDedicacion: 0.5 });
        let n = 0;
        return {
          editar: (v) => {
            n += 1;
            asignar(m, { proyectoId: p, pesoDedicacion: 0.1 + n / 100 }, id, v);
          },
          version: () => crud.listarAsignaciones(m.ctx.db).find((a) => a.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'cotizacion',
      montar: (m) => {
        const id = cotizacion(m);
        return {
          editar: (v) => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'C1', { observaciones: `o${Math.random()}` }), v),
          version: () => crud.listarCotizaciones(m.ctx.db).find((a) => a.id === id)!.modificadoEn,
        };
      },
    },
    {
      nombre: 'parametro',
      montar: (m) => {
        let n = 0;
        return {
          editar: (v) => {
            n += 1;
            crud.actualizarParametro(m.ctx, 'objetivo_horas_semana', { valor: 600 + n }, v);
          },
          version: () => crud.listarParametros(m.ctx.db).find((a) => a.clave === 'objetivo_horas_semana')!.modificadoEn,
        };
      },
    },
  ];

  for (const e of entidades) {
    // Dos personas abren el registro (version nula: nunca editado). La primera guarda; la segunda guarda con la version vieja.
    caso(R, `${e.nombre}: editar con la version vigente`, 'acepta', () => {
      const m = mundo();
      return { m, t: e.montar(m) };
    }, ({ t }) => t.editar(t.version()));
    caso(R, `${e.nombre}: segunda persona con la version vieja (nula) despues de que la primera guardo`, 'conflicto', () => {
      const m = mundo();
      const t = e.montar(m);
      const vistaPorLaSegunda = t.version();
      t.editar(vistaPorLaSegunda);
      return { t, vistaPorLaSegunda };
    }, ({ t, vistaPorLaSegunda }) => t.editar(vistaPorLaSegunda));
    caso(R, `${e.nombre}: version con una fecha cualquiera que no es la de la fila`, 'conflicto', () => {
      const m = mundo();
      const t = e.montar(m);
      t.editar(t.version()); // la fila ya tiene modificado_en
      return t;
    }, (t) => t.editar('2020-01-01T00:00:00.000Z'));
    caso(R, `${e.nombre}: tres ediciones seguidas, cada una con la version que dejo la anterior`, 'acepta', () => {
      const m = mundo();
      return e.montar(m);
    }, (t) => {
      t.editar(t.version());
      t.editar(t.version());
      t.editar(t.version());
    });
    caso(R, `${e.nombre}: sin version (undefined) no se controla nada`, 'acepta', () => {
      const m = mundo();
      const t = e.montar(m);
      t.editar(t.version());
      return t;
    }, (t) => t.editar(undefined));
  }
  caso(R, 'colaborador: editar uno que ya no existe con una version', 'rechaza', mundo, (m) =>
    crud.actualizarColaborador(m.ctx, 'no-existe', entradaColaborador(m, 'Nadie'), '2020-01-01T00:00:00.000Z'),
    { mensaje: /no existe/ },
  );
  it('el mensaje de conflicto es claro y pide recargar', () => {
    const m = mundo();
    const t = entidades[0]!.montar(m);
    t.editar(t.version());
    const r = probar(() => t.editar(null));
    expect(r.conflicto).toBe(true);
    expect(r.mensaje).toBe('Otra persona modificó este registro mientras lo editabas. Recargá y volvé a intentar.');
  });
  it.fails('F-13: el seguimiento puntual del Detalle por proyecto tambien controla la version (la regla dice "proyectos")', () => {
    const m = mundo();
    const id = proyecto(m);
    crud.actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 10 });
    // no hay forma de pasarle una version: si otra persona edito mientras tanto, se pisa en silencio
    expect(crud.actualizarSeguimientoProyecto.length).toBeGreaterThanOrEqual(4);
  });
});

// ===========================================================================
// 17. AUDITORIA
// ===========================================================================

describe('AUDITORIA: una fila legible por cada cambio, con el usuario correcto', () => {
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  function mundoAuditado() {
    const m = mundo();
    const usuarioId = crud.crearUsuario(m.ctx.db, 'Laura QA').id;
    const ctx: Contexto = { db: m.ctx.db, usuarioId };
    return { ...m, ctx, usuarioId };
  }
  type MundoAuditado = ReturnType<typeof mundoAuditado>;

  const filasDesde = (m: MundoAuditado, desdeId: number) => crud.listarAuditoria(m.ctx.db).filter((f) => f.id > desdeId);
  const ultimoId = (m: MundoAuditado): number => crud.listarAuditoria(m.ctx.db)[0]?.id ?? 0;

  function exigirFilaLegible(m: MundoAuditado, desdeId: number, entidad: string, accion: string, patron: RegExp): void {
    const filas = filasDesde(m, desdeId).filter((f) => f.entidad === entidad && f.accion === accion);
    expect(filas.length, `no hay fila de auditoria ${entidad}/${accion}`).toBeGreaterThanOrEqual(1);
    const fila = filas.find((f) => patron.test(f.detalle ?? '')) ?? filas[0]!;
    expect(fila.usuarioNombre).toBe('Laura QA');
    expect(fila.usuarioId).toBe(m.usuarioId);
    expect(fila.detalle ?? '', `detalle ${entidad}/${accion}`).toMatch(patron);
    expect(fila.detalle ?? '').not.toMatch(/undefined|\[object|\bnull\b|NaN/);
    expect(fila.detalle ?? '').not.toMatch(UUID);
    expect(fila.fecha).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  }

  it('areas y subareas: alta, edicion y baja', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const a = crud.crearArea(m.ctx, 'Planta');
    const s = crud.crearSubarea(m.ctx, a.id, 'Linea 1');
    crud.actualizarArea(m.ctx, a.id, 'Planta 2');
    crud.actualizarSubarea(m.ctx, s.id, 'Linea 2');
    crud.borrarSubarea(m.ctx, s.id);
    crud.borrarArea(m.ctx, a.id);
    exigirFilaLegible(m, antes, 'area', 'alta', /^Planta$/);
    exigirFilaLegible(m, antes, 'subarea', 'alta', /^Linea 1$/);
    exigirFilaLegible(m, antes, 'area', 'edicion', /Nombre: Planta -> Planta 2/);
    exigirFilaLegible(m, antes, 'subarea', 'edicion', /Nombre: Linea 1 -> Linea 2/);
    exigirFilaLegible(m, antes, 'subarea', 'baja', /Linea 2/);
    exigirFilaLegible(m, antes, 'area', 'baja', /Planta 2/);
  });

  it('colaboradores: alta, edicion, baja y reactivacion', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const id = crud.crearColaborador(m.ctx, entradaColaborador(m, 'Ana')).id;
    crud.actualizarColaborador(m.ctx, id, entradaColaborador(m, 'Ana', { horasPorSemana: 40, areaId: m.area2Id, subareaId: null }));
    crud.darDeBajaColaborador(m.ctx, id, '2026-06-30');
    crud.reactivarColaborador(m.ctx, id);
    exigirFilaLegible(m, antes, 'colaborador', 'alta', /^Ana$/);
    exigirFilaLegible(m, antes, 'colaborador', 'edicion', /Área: Simulacion -> Diseno.*Horas por semana: 45 -> 40/);
    exigirFilaLegible(m, antes, 'colaborador', 'baja', /Ana, baja el 2026-06-30/);
    exigirFilaLegible(m, antes, 'colaborador', 'edicion', /Se quitó la fecha de baja/);
  });

  it('clientes: alta, edicion, baja y reactivacion', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const id = crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: null }).id;
    crud.actualizarCliente(m.ctx, id, { nombre: 'Akron SA', fechaAlta: '2026-01-05', fechaBaja: null });
    crud.darDeBajaCliente(m.ctx, id, '2026-06-30');
    crud.reactivarCliente(m.ctx, id);
    exigirFilaLegible(m, antes, 'cliente', 'alta', /^Akron$/);
    exigirFilaLegible(m, antes, 'cliente', 'edicion', /Nombre: Akron -> Akron SA/);
    exigirFilaLegible(m, antes, 'cliente', 'baja', /Akron SA, baja el 2026-06-30/);
  });

  it('ausencias: alta, edicion, baja y lote', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const id = crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: '2026-03-04', horasPorTipo: { vacaciones: 8 }, horasExtra: 2 }).id;
    crud.actualizarAusencia(m.ctx, id, { colaboradorId: m.juan, fecha: '2026-03-04', horasPorTipo: { vacaciones: 16 }, horasExtra: 2 });
    crud.crearAusenciasEnLote(m.ctx, { colaboradorIds: [m.pedro], fecha: '2026-03-10', horasPorTipo: { estudio: 4 }, horasExtra: 0 });
    crud.borrarAusencia(m.ctx, id);
    exigirFilaLegible(m, antes, 'ausencia', 'alta', /Juan: semana 2026-03-02; vacaciones 8 h, horas extra 2 h\./);
    exigirFilaLegible(m, antes, 'ausencia', 'edicion', /Horas de vacaciones: 8 -> 16/);
    exigirFilaLegible(m, antes, 'ausencia', 'alta', /Pedro: semana 2026-03-09; estudio 4 h\./);
    exigirFilaLegible(m, antes, 'ausencia', 'baja', /Juan, semana 2026-03-02\./);
  });

  it('feriados: alta, edicion y baja', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const id = crud.crearExcepcion(m.ctx, { fecha: '2026-03-04', motivo: 'Carnaval', horasADescontar: 9 }).id;
    crud.actualizarExcepcion(m.ctx, id, { fecha: '2026-03-04', motivo: 'Carnaval', horasADescontar: 18 });
    crud.borrarExcepcion(m.ctx, id);
    exigirFilaLegible(m, antes, 'excepcion_semanal', 'alta', /^Carnaval$/);
    exigirFilaLegible(m, antes, 'excepcion_semanal', 'edicion', /Horas a descontar: 9 -> 18/);
    exigirFilaLegible(m, antes, 'excepcion_semanal', 'baja', /Carnaval, semana 2026-03-02\./);
  });

  it('proyectos: alta, edicion, seguimiento, pausa, reanudacion, cierre y baja', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const id = proyecto(m, 'MACA', { fechaDeadline: '2026-09-30' });
    crud.actualizarProyecto(m.ctx, id, entradaProyecto(m, 'MACA', { fechaDeadline: '2026-09-30', horasPresupuestadas: 500 }));
    crud.actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: 40, horasConsumidas: 100 });
    crud.pausarProyecto(m.ctx, id, '2026-03-10');
    crud.reanudarProyecto(m.ctx, id, '2026-03-12');
    crud.cerrarProyecto(m.ctx, id, '2026-04-10');
    crud.borrarProyecto(m.ctx, id);
    exigirFilaLegible(m, antes, 'proyecto', 'alta', /^MACA$/);
    exigirFilaLegible(m, antes, 'proyecto', 'edicion', /Horas presupuestadas: 450 -> 500/);
    exigirFilaLegible(m, antes, 'proyecto', 'edicion', /% avance: \(vacío\) -> 40; Horas consumidas: \(vacío\) -> 100/);
    exigirFilaLegible(m, antes, 'proyecto', 'edicion', /MACA pausado desde el 2026-03-10\. Se quita la fecha límite.*era 2026-09-30/);
    exigirFilaLegible(m, antes, 'proyecto', 'edicion', /MACA reanudado el 2026-03-12/);
    exigirFilaLegible(m, antes, 'proyecto', 'edicion', /MACA cerrado el 2026-04-10/);
    exigirFilaLegible(m, antes, 'proyecto', 'baja', /^MACA$/);
  });

  it('proyecto con varias areas: el alta nombra las areas con sus horas', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    proyecto(m, 'Multi', { horasPresupuestadas: 1000, areas: [
      { areaId: m.areaId, subareaId: m.subareaId, horas: 600 },
      { areaId: m.area2Id, subareaId: null, horas: 400 },
    ] });
    exigirFilaLegible(m, antes, 'proyecto', 'alta', /Multi \(áreas: Simulacion \/ Procesos \(600 h\) \+ Diseno \(400 h\)\)/);
  });

  it('asignaciones: alta, edicion, baja y lote, con nombres y no ids', () => {
    const m = mundoAuditado();
    const p = proyecto(m, 'MACA');
    const antes = ultimoId(m);
    const { id } = asignar(m, { proyectoId: p, pesoDedicacion: 0.5 });
    asignar(m, { proyectoId: p, pesoDedicacion: 0.6 }, id);
    crud.crearAsignacionesEnLote(m.ctx, { proyectoId: p, colaboradorIds: [m.pedro], fechaDesde: HOY }, HOY);
    crud.borrarAsignacion(m.ctx, id);
    exigirFilaLegible(m, antes, 'asignacion', 'alta', /^Juan -> MACA\.$/);
    exigirFilaLegible(m, antes, 'asignacion', 'alta', /^Pedro -> MACA\.$/);
    exigirFilaLegible(m, antes, 'asignacion', 'edicion', /Peso de dedicación: 0,5 -> 0,6/);
    exigirFilaLegible(m, antes, 'asignacion', 'baja', /^Juan -> MACA\.$/);
  });

  it('cotizaciones: alta, edicion, conversion, reversion y baja', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const c = cotizacion(m, 'Cot');
    crud.actualizarCotizacion(m.ctx, c, entradaCotizacion(m, 'Cot', { estado: 'Inactivo', idHubspot: '99' }));
    crud.actualizarCotizacion(m.ctx, c, entradaCotizacion(m, 'Cot', { estado: 'Activo', idHubspot: '99' }));
    asignar(m, { cotizacionId: c, pesoDedicacion: 0.3 });
    crud.convertirCotizacion(m.ctx, c, HOY);
    crud.revertirConversion(m.ctx, c);
    crud.borrarCotizacion(m.ctx, c);
    exigirFilaLegible(m, antes, 'cotizacion', 'alta', /^Cot$/);
    exigirFilaLegible(m, antes, 'cotizacion', 'edicion', /Estado: Activo -> Inactivo; ID HubSpot: \(vacío\) -> 99/);
    exigirFilaLegible(m, antes, 'cotizacion', 'conversion', /Convertida en el proyecto "Cot"/);
    exigirFilaLegible(m, antes, 'proyecto', 'alta', /Convertido desde la cotización "Cot"/);
    exigirFilaLegible(m, antes, 'cotizacion', 'edicion', /Revertida la conversión: volvió a Activo/);
    exigirFilaLegible(m, antes, 'proyecto', 'baja', /Revertida la conversión de la cotización "Cot"/);
    exigirFilaLegible(m, antes, 'asignacion', 'baja', /Juan -> Cot\. Se revirtió la conversión/);
    exigirFilaLegible(m, antes, 'cotizacion', 'baja', /^Cot \(con 1 asignación\(es\)\)$/);
    exigirFilaLegible(m, antes, 'asignacion', 'baja', /Juan -> Cot\. Se borró la cotización/);
  });

  it('parametros: edicion con nombre y valores (la eficiencia se ve como fraccion)', () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 0.75 });
    exigirFilaLegible(m, antes, 'parametro', 'edicion', /Valor: 1 -> 0,75/);
    const fila = filasDesde(m, antes).find((f) => f.entidad === 'parametro')!;
    expect(fila.entidadId).toBe('eficiencia_base');
  });

  it('importacion de ausencias desde la pantalla: una fila de resumen y una por ausencia', async () => {
    const m = mundoAuditado();
    const antes = ultimoId(m);
    const r = importarAusencias(m.ctx, [
      { colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }] },
    ]);
    expect(r.nuevas).toBe(1);
    exigirFilaLegible(m, antes, 'ausencia', 'importacion', /Importadas desde Excel: 1 nuevas, 0 reemplazadas, 0 sumadas, 0 omitidas\./);
    exigirFilaLegible(m, antes, 'ausencia', 'alta', /Juan: semana 2026-03-02; vacaciones 8 h\./);
  });

  it('un usuario inexistente o sin usuario cae a "Sistema" y queda atribuido asi', () => {
    const m = mundoAuditado();
    expect(crud.resolverUsuario(m.ctx.db, undefined)).toBe('sistema');
    expect(crud.resolverUsuario(m.ctx.db, '')).toBe('sistema');
    expect(crud.resolverUsuario(m.ctx.db, '   ')).toBe('sistema');
    expect(crud.resolverUsuario(m.ctx.db, 'no-existe')).toBe('sistema');
    expect(crud.resolverUsuario(m.ctx.db, "x' OR '1'='1")).toBe('sistema');
    const antes = ultimoId(m);
    crud.crearArea({ db: m.ctx.db, usuarioId: crud.resolverUsuario(m.ctx.db, 'no-existe') }, 'Hecha por nadie');
    const fila = filasDesde(m, antes)[0]!;
    expect(fila.usuarioNombre).toBe('Sistema');
  });

  it('crearUsuario: devuelve el existente si el nombre es igual, y rechaza vacio', () => {
    const m = mundoAuditado();
    expect(crud.crearUsuario(m.ctx.db, 'Laura QA').id).toBe(m.usuarioId);
    expect(crud.crearUsuario(m.ctx.db, '  Laura QA  ').id).toBe(m.usuarioId);
    expect(probar(() => crud.crearUsuario(m.ctx.db, '   ')).acepta).toBe(false);
  });

  it('el listado de auditoria sale ordenado de lo mas nuevo a lo mas viejo y no supera 1000 filas', () => {
    const m = mundoAuditado();
    for (let i = 0; i < 1005; i += 1) crud.crearArea(m.ctx, `A${i}`);
    const filas = crud.listarAuditoria(m.ctx.db);
    expect(filas).toHaveLength(1000);
    expect(filas[0]!.id).toBeGreaterThan(filas[999]!.id);
  });

  // ---- una edicion sin cambios no deja fila
  describe('una edicion sin cambios reales NO deja fila', () => {
    function sinFila(preparar: (m: MundoAuditado) => () => void, hallazgo?: string, nombre = ''): void {
      const definir = hallazgo !== undefined ? it.fails : it;
      definir(`${nombre}${hallazgo !== undefined ? ` (HALLAZGO ${hallazgo})` : ''}`, () => {
        const m = mundoAuditado();
        const editar = preparar(m);
        const antes = ultimoId(m);
        editar();
        expect(filasDesde(m, antes)).toHaveLength(0);
      });
    }
    sinFila((m) => () => crud.actualizarArea(m.ctx, m.areaId, 'Simulacion'), undefined, 'area');
    sinFila((m) => () => crud.actualizarSubarea(m.ctx, m.subareaId, 'Procesos'), undefined, 'subarea');
    sinFila((m) => () => crud.actualizarColaborador(m.ctx, m.juan, entradaColaborador(m, 'Juan')), undefined, 'colaborador');
    sinFila((m) => {
      const id = crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: null }).id;
      return () => crud.actualizarCliente(m.ctx, id, { nombre: 'Akron', fechaAlta: '2026-01-05', fechaBaja: null });
    }, undefined, 'cliente');
    sinFila((m) => {
      const id = crud.crearExcepcion(m.ctx, { fecha: HOY, motivo: 'F', horasADescontar: 9 }).id;
      return () => crud.actualizarExcepcion(m.ctx, id, { fecha: HOY, motivo: 'F', horasADescontar: 9 });
    }, undefined, 'feriado');
    sinFila((m) => {
      const id = proyecto(m);
      return () => crud.actualizarProyecto(m.ctx, id, entradaProyecto(m, 'P1'));
    }, undefined, 'proyecto');
    sinFila((m) => {
      const id = proyecto(m);
      return () => crud.actualizarSeguimientoProyecto(m.ctx, id, { porcentajeAvance: null });
    }, undefined, 'seguimiento de proyecto (sin cambios)');
    sinFila((m) => {
      const p = proyecto(m);
      const { id } = asignar(m, { proyectoId: p });
      return () => asignar(m, { proyectoId: p }, id);
    }, undefined, 'asignacion');
    sinFila((m) => {
      const id = cotizacion(m);
      return () => crud.actualizarCotizacion(m.ctx, id, entradaCotizacion(m, 'C1'));
    }, undefined, 'cotizacion');
    sinFila((m) => () => crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 1 }), undefined, 'parametro');
    sinFila((m) => {
      const id = crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }).id;
      return () => crud.actualizarAusencia(m.ctx, id, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
    }, 'F-14', 'ausencia');
    it.fails('F-14: importar ausencias con "reemplazar" por los mismos valores no deja fila de la ausencia (el resumen de la importacion si corresponde)', () => {
      const m = mundoAuditado();
      crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
      const antes = ultimoId(m);
      importarAusencias(m.ctx, [
        { colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }], existente: 'reemplazar' },
      ]);
      expect(filasDesde(m, antes).filter((f) => f.entidad === 'ausencia' && f.accion !== 'importacion')).toHaveLength(0);
    });
    sinFila((m) => () => crud.reactivarColaborador(m.ctx, m.juan), 'F-15', 'reactivar a alguien que no estaba de baja');
    sinFila((m) => {
      crud.darDeBajaColaborador(m.ctx, m.juan, '2026-06-30');
      return () => crud.darDeBajaColaborador(m.ctx, m.juan, '2026-06-30');
    }, 'F-15', 'dar de baja dos veces con la misma fecha');
    sinFila((m) => {
      const id = proyecto(m);
      crud.cerrarProyecto(m.ctx, id, '2026-04-10');
      return () => crud.cerrarProyecto(m.ctx, id, '2026-04-10');
    }, 'F-15', 'cerrar dos veces con la misma fecha');
  });
});

// ===========================================================================
// 18. IMPORTADOR DE AUSENCIAS: decisiones y casos extremos de la confirmacion
// ===========================================================================

describe('IMPORTADOR DE AUSENCIAS: confirmacion (decisiones del cliente) con datos hostiles', () => {
  const R = 'Importar ausencias';
  const confirmar = (m: Mundo, decisiones: Parameters<typeof importarAusencias>[1]) => {
    const r = importarAusencias(m.ctx, decisiones);
    if (r.errores.length > 0) throw new crud.ErrorDeValidacion(r.errores);
    return r;
  };
  caso(R, 'semana nueva', 'acepta', mundo, (m) => confirmar(m, [{ colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }] }]));
  caso(R, 'horas negativas en la confirmacion (el cliente manipulado)', 'rechaza', mundo, (m) =>
    confirmar(m, [{ colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: -8 }, horasExtra: 0 }] }]),
    { mensaje: /negativo/ },
  );
  caso(R, 'fila sin horas en la confirmacion', 'rechaza', mundo, (m) =>
    confirmar(m, [{ colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: {}, horasExtra: 0 }] }]),
  );
  caso(R, 'colaborador inexistente en la confirmacion', 'rechaza', mundo, (m) =>
    confirmar(m, [{ colaboradorId: 'fantasma', semana: HOY, filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }] }]),
    { mensaje: /fantasma.*no existe/ },
  );
  caso(R, 'repetida sin decision (dos filas en la misma persona y semana)', 'rechaza', mundo, (m) =>
    confirmar(m, [{ colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: 4 }, horasExtra: 0 }, { horasPorTipo: { vacaciones: 4 }, horasExtra: 0 }] }]),
    { mensaje: /no se eligi/ },
  );
  it('repetida con "sumar": una sola ausencia con la suma', () => {
    const m = mundo();
    confirmar(m, [{ colaboradorId: m.juan, semana: HOY, repetida: 'sumar', filas: [{ horasPorTipo: { vacaciones: 4 }, horasExtra: 1 }, { horasPorTipo: { vacaciones: 4, estudio: 2 }, horasExtra: 1 }] }]);
    const a = crud.listarAusencias(m.ctx.db);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ horasPorTipo: { vacaciones: 8, estudio: 2 }, horasExtra: 2 });
  });
  it('existente: omitir (por omision), reemplazar y sumar', () => {
    const m = mundo();
    crud.crearAusencia(m.ctx, { colaboradorId: m.juan, fecha: HOY, horasPorTipo: { vacaciones: 8 }, horasExtra: 0 });
    const fila = { horasPorTipo: { vacaciones: 4, enfermedad: 3 }, horasExtra: 5 };
    let r = importarAusencias(m.ctx, [{ colaboradorId: m.juan, semana: HOY, filas: [fila] }]);
    expect(r).toMatchObject({ omitidas: 1, nuevas: 0 });
    expect(crud.listarAusencias(m.ctx.db)[0]!.horasPorTipo).toEqual({ vacaciones: 8 });
    r = importarAusencias(m.ctx, [{ colaboradorId: m.juan, semana: HOY, filas: [fila], existente: 'sumar' }]);
    expect(r.sumadas).toBe(1);
    expect(crud.listarAusencias(m.ctx.db)[0]).toMatchObject({ horasPorTipo: { vacaciones: 12, enfermedad: 3 }, horasExtra: 5 });
    r = importarAusencias(m.ctx, [{ colaboradorId: m.juan, semana: HOY, filas: [fila], existente: 'reemplazar' }]);
    expect(r.reemplazadas).toBe(1);
    expect(crud.listarAusencias(m.ctx.db)[0]).toMatchObject({ horasPorTipo: { vacaciones: 4, enfermedad: 3 }, horasExtra: 5 });
  });
  it('un grupo con error no frena a los demas y el error trae el nombre de la persona', () => {
    const m = mundo();
    const r = importarAusencias(m.ctx, [
      { colaboradorId: m.juan, semana: HOY, filas: [{ horasPorTipo: { vacaciones: -1 }, horasExtra: 0 }] },
      { colaboradorId: m.pedro, semana: HOY, filas: [{ horasPorTipo: { vacaciones: 8 }, horasExtra: 0 }] },
    ]);
    expect(r.nuevas).toBe(1);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toMatch(/^Juan \(semana del 2026-03-02\): /);
  });
  it('lista de decisiones vacia: no rompe y deja solo la fila de resumen', () => {
    const m = mundo();
    expect(importarAusencias(m.ctx, [])).toMatchObject({ nuevas: 0, omitidas: 0, errores: [] });
  });
  it('analizar: un archivo que no es Excel se rechaza con mensaje claro', async () => {
    const m = mundo();
    await expect(analizarAusencias(m.ctx.db, Buffer.from('esto no es un xlsx'))).rejects.toThrow(/tiene que ser un Excel/);
  });
  it('analizar: un Excel sin hojas de datos devuelve un problema legible', async () => {
    const m = mundo();
    const libro = new ExcelJS.Workbook();
    libro.addWorksheet('Ausencias');
    const buffer = Buffer.from(await libro.xlsx.writeBuffer());
    const a = await analizarAusencias(m.ctx.db, buffer);
    expect(a.grupos).toHaveLength(0);
    expect(a.problemas.length).toBeGreaterThan(0);
    expect(a.problemas.map((p) => p.mensaje).join(' ')).not.toMatch(MENSAJE_FEO);
  });
});
