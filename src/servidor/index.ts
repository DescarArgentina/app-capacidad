/**
 * Servidor local de la aplicación.
 *
 * Expone el resultado del motor único por HTTP para que la interfaz lo consuma. No
 * calcula nada por su cuenta: arma el escenario, llama al motor y agrega con la capa
 * de vistas (secciones 4 y 24.5).
 */

import cors from 'cors';
import express from 'express';
import { z } from 'zod';

import { calcularConCotizaciones, type ResultadoMotor } from '../motor/motor';
import type { DatosModelo } from '../motor/tipos';
import {
  detalleProyectos,
  FILTRO_GANTT_VACIO,
  FILTRO_VACIO,
  filasCotizaciones,
  filasGantt,
  impactoEnProyectosReales,
  opcionesDeFiltro,
  pivotFactorEstacionalPorArea,
  proyectosSoloPool,
  resumenSemanal,
  resumenTrimestral,
  type FiltroGantt,
  type FiltroVista,
} from '../motor/vistas';
import * as crud from './crud';
import { abrirBase, registrarAuditoria, type BaseDatos } from './db';
import { cargarDatosModelo, cargarParametros } from './repositorio';

const PUERTO = Number(process.env['PUERTO'] ?? 3001);

const db: BaseDatos = abrirBase();
const app = express();
app.use(cors());
app.use(express.json());

// ---------------------------------------------------------------------------
// Cache del cálculo
//
// El motor es determinístico, así que su resultado se puede memorizar por
// (fecha de hoy + cotizaciones incorporadas). Se invalida ante cualquier escritura.
// ---------------------------------------------------------------------------

interface Memoria {
  datos: DatosModelo;
  resultados: Map<string, ResultadoMotor>;
}
let memoria: Memoria | null = null;

function invalidarCache(): void {
  memoria = null;
}

function datosVigentes(): DatosModelo {
  if (memoria === null) memoria = { datos: cargarDatosModelo(db), resultados: new Map() };
  return memoria.datos;
}

function resultado(hoy: string, cotizaciones: readonly string[]): ResultadoMotor {
  const datos = datosVigentes();
  const clave = `${hoy}|${[...cotizaciones].sort().join(',')}`;
  const cacheado = memoria!.resultados.get(clave);
  if (cacheado !== undefined) return cacheado;
  const calculado = calcularConCotizaciones(datos, cotizaciones, { hoy });
  memoria!.resultados.set(clave, calculado);
  return calculado;
}

function hoyPorOmision(): string {
  return new Date().toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Validación de entrada
// ---------------------------------------------------------------------------

const esquemaFiltro = z.object({
  areas: z.array(z.string()).default([]),
  subareas: z.array(z.string()).default([]),
  itemIds: z.array(z.string()).default([]),
  estados: z.array(z.enum(['en curso', 'pausado', 'terminado', 'cotizacion'])).default([]),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
});

const esquemaVistaSemanal = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesIncluidas: z.array(z.string()).default([]),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /**
   * Objetivo a usar solo para esta consulta, sin guardarlo. Permite que la pantalla
   * muestre el efecto de un valor mientras se tipea, calculado siempre por el
   * servidor: la interfaz nunca reimplementa la formula (sección 24.5).
   */
  objetivoHorasSemana: z.number().min(0).max(1_000_000).optional(),
});

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

/** Contexto inicial: parámetros, opciones de filtro y cotizaciones disponibles. */
app.get('/api/contexto', (req, res) => {
  const hoy = typeof req.query['hoy'] === 'string' ? req.query['hoy'] : hoyPorOmision();
  const datos = datosVigentes();
  const r = resultado(hoy, []);

  res.json({
    hoy,
    semanaActual: r.semanaActual,
    semanas: r.semanas,
    parametros: datos.parametros,
    opciones: opcionesDeFiltro(r),
    colaboradores: datos.colaboradores
      .filter((c) => c.fechaBaja === null)
      .map((c) => ({ id: c.id, nombre: c.nombre, area: c.area, subarea: c.subarea }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    cotizaciones: datos.cotizaciones.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      estado: c.estado,
      horasTotales: c.horasTotales,
      fechaInicio: c.fechaInicio,
      fechaDeadline: c.fechaDeadline,
      yaConvertida: c.proyectoConvertidoId !== null,
    })),
    resumen: {
      colaboradores: datos.colaboradores.length,
      proyectos: datos.proyectos.length,
      cotizaciones: datos.cotizaciones.length,
      asignaciones: datos.asignaciones.length,
    },
  });
});

/** Vista 20.1: resumen de capacidad semanal, con filtros. */
app.post('/api/vista/semanal', (req, res) => {
  const parseado = esquemaVistaSemanal.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Peticion invalida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const datos = datosVigentes();
  const r = resultado(hoy, cotizacionesIncluidas);
  const objetivo = parseado.data.objetivoHorasSemana ?? datos.parametros.objetivoHorasSemana;
  const resumen = resumenSemanal(r, filtro, objetivo);

  res.json({
    ...resumen,
    avisos: r.avisos,
    alertasSobreasignacion: r.alertasSobreasignacion.length,
  });
});

const esquemaVistaProyectos = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesIncluidas: z.array(z.string()).default([]),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** Vista 20.2: detalle por proyecto. */
app.post('/api/vista/proyectos', (req, res) => {
  const parseado = esquemaVistaProyectos.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Peticion invalida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const r = resultado(hoy, cotizacionesIncluidas);
  res.json({
    semanaActual: r.semanaActual,
    proyectos: detalleProyectos(r, filtro),
  });
});

const esquemaVistaTrimestral = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesIncluidas: z.array(z.string()).default([]),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Objetivo trimestral a usar para esta consulta (mismo criterio que el semanal). */
  objetivoHorasTrimestre: z.number().min(0).max(10_000_000).optional(),
});

/** Vista 20.5: resumen trimestral, mas el pivot Area x Trimestre del factor estacional. */
app.post('/api/vista/trimestral', (req, res) => {
  const parseado = esquemaVistaTrimestral.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Peticion invalida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const r = resultado(hoy, cotizacionesIncluidas);
  const objetivo = parseado.data.objetivoHorasTrimestre ?? datosVigentes().parametros.objetivoHorasTrimestre;
  res.json({
    ...resumenTrimestral(r, filtro, objetivo),
    factorEstacionalPorArea: pivotFactorEstacionalPorArea(r),
  });
});

const esquemaFiltroGantt = z.object({
  areas: z.array(z.string()).default([]),
  subareas: z.array(z.string()).default([]),
  colaboradorIds: z.array(z.string()).default([]),
});

const esquemaVistaGantt = z.object({
  filtro: esquemaFiltroGantt.optional(),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** Vista 20.4: linea de tiempo (Gantt) por colaborador. */
app.post('/api/vista/gantt', (req, res) => {
  const parseado = esquemaVistaGantt.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Peticion invalida', detalle: parseado.error.issues });
    return;
  }
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroGantt = { ...FILTRO_GANTT_VACIO, ...(parseado.data.filtro ?? {}) };

  const datos = datosVigentes();
  const r = resultado(hoy, []);
  res.json({
    semanaActual: r.semanaActual,
    filas: filasGantt(datos, r, filtro),
    soloPool: proyectosSoloPool(r, filtro),
  });
});

const esquemaVistaCotizaciones = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesSeleccionadas: z.array(z.string()).default([]),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * Pestaña de Cotizaciones (secciones 11, 12, 14, 16 y 20.3): pestaña aparte, nunca
 * afecta el cálculo de los proyectos reales (el resto de las vistas siempre piden el
 * escenario con `cotizacionesIncluidas: []`). Compara el escenario real contra el que
 * incorpora, sobre esa misma base de capacidad, las cotizaciones tildadas por el
 * usuario. Sin ponderación por probabilidad de ingreso: todas se tratan por igual.
 */
app.post('/api/vista/cotizaciones', (req, res) => {
  const parseado = esquemaVistaCotizaciones.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Peticion invalida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesSeleccionadas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const datos = datosVigentes();
  const sinCotizaciones = resultado(hoy, []);
  const conCotizaciones = resultado(hoy, cotizacionesSeleccionadas);
  const objetivo = datos.parametros.objetivoHorasSemana;

  res.json({
    semanaActual: conCotizaciones.semanaActual,
    cotizaciones: filasCotizaciones(datos, conCotizaciones, cotizacionesSeleccionadas, filtro),
    semanal: resumenSemanal(conCotizaciones, filtro, objetivo),
    impactoProyectos: impactoEnProyectosReales(sinCotizaciones, conCotizaciones),
    alertasSobreasignacion: conCotizaciones.alertasSobreasignacion,
  });
});

app.get('/api/salud', (_req, res) => {
  res.json({ ok: true, parametros: cargarParametros(db) });
});

// ---------------------------------------------------------------------------
// Panel de carga y edicion de datos (seccion 21)
// ---------------------------------------------------------------------------

/**
 * El usuario activo viaja en el header `x-usuario-id` (sección 23): sin contraseña,
 * solo para saber quien hizo cada cambio. Si no vino o ya no existe, se atribuye al
 * usuario de sistema en vez de fallar la escritura.
 */
const ctx = (req: express.Request): { db: BaseDatos; usuarioId: string } => ({
  db,
  usuarioId: crud.resolverUsuario(db, req.header('x-usuario-id') ?? undefined),
});

/** Envuelve una escritura: valida, invalida el cache y traduce los errores. */
function escribir(res: express.Response, accion: () => unknown): void {
  try {
    const resultado = accion();
    invalidarCache();
    res.json(resultado ?? { ok: true });
  } catch (error) {
    if (error instanceof crud.ErrorDeValidacion) {
      res.status(422).json({ error: error.errores.join(' '), errores: error.errores });
      return;
    }
    if (error instanceof crud.ErrorDeConflicto) {
      res.status(409).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: (error as Error).message });
  }
}

function leer<T>(res: express.Response, accion: () => T): void {
  try {
    res.json(accion());
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
}

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const fechaOpcional = fecha.nullable().default(null);
const textoOpcional = z.string().trim().min(1).nullable().default(null);
/**
 * Sección 23: el `modificado_en` que el cliente vio al abrir el formulario. Si vino,
 * el UPDATE exige que la fila siga en ese estado; si no vino (undefined), no se
 * controla nada (compatibilidad con quien todavía no lo manda).
 */
const modificadoEnCampo = z.string().nullable().optional();

/** Todo lo que el panel necesita para armar los desplegables y los listados. */
app.get('/api/datos/todo', (_req, res) => {
  leer(res, () => ({
    areas: crud.listarAreas(db),
    colaboradores: crud.listarColaboradores(db),
    clientes: crud.listarClientes(db),
    ausencias: crud.listarAusencias(db),
    excepciones: crud.listarExcepciones(db),
    proyectos: crud.listarProyectos(db),
    asignaciones: crud.listarAsignaciones(db),
    cotizaciones: crud.listarCotizaciones(db),
    estadosCotizacion: crud.listarEstadosCotizacion(db),
    parametros: crud.listarParametros(db),
    tiposAusencia: db
      .prepare<[], { clave: string; etiqueta: string }>(
        'SELECT clave, etiqueta FROM tipo_ausencia ORDER BY orden',
      )
      .all(),
  }));
});

// ---------------------------------------------------------------- usuarios
// Sin contraseña (sección 23): solo sirve para que la auditoría y la deteccion de
// conflictos sepan quien hizo cada cambio en un servidor compartido.
app.get('/api/usuarios', (_req, res) => {
  leer(res, () => crud.listarUsuarios(db));
});

app.post('/api/usuarios', (req, res) => {
  const cuerpo = z.object({ nombre: z.string() }).parse(req.body);
  escribir(res, () => crud.crearUsuario(db, cuerpo.nombre));
});

app.get('/api/auditoria', (_req, res) => {
  leer(res, () => crud.listarAuditoria(db));
});

// ------------------------------------------------------------------ areas
app.post('/api/datos/areas', (req, res) => {
  const cuerpo = z.object({ nombre: z.string() }).parse(req.body);
  escribir(res, () => crud.crearArea(ctx(req), cuerpo.nombre));
});

app.post('/api/datos/subareas', (req, res) => {
  const cuerpo = z.object({ areaId: z.string(), nombre: z.string() }).parse(req.body);
  escribir(res, () => crud.crearSubarea(ctx(req), cuerpo.areaId, cuerpo.nombre));
});

app.put('/api/datos/areas/:id', (req, res) => {
  const cuerpo = z.object({ nombre: z.string() }).parse(req.body);
  escribir(res, () => crud.actualizarArea(ctx(req), req.params.id, cuerpo.nombre));
});

app.delete('/api/datos/areas/:id', (req, res) => {
  escribir(res, () => crud.borrarArea(ctx(req), req.params.id));
});

app.put('/api/datos/subareas/:id', (req, res) => {
  const cuerpo = z.object({ nombre: z.string() }).parse(req.body);
  escribir(res, () => crud.actualizarSubarea(ctx(req), req.params.id, cuerpo.nombre));
});

app.delete('/api/datos/subareas/:id', (req, res) => {
  escribir(res, () => crud.borrarSubarea(ctx(req), req.params.id));
});

// ---------------------------------------------------------- colaboradores
const esquemaColaborador = z.object({
  nombre: z.string(),
  areaId: z.string(),
  subareaId: z.string().nullable().default(null),
  horasPorSemana: z.number(),
  fechaAlta: fecha,
  fechaBaja: fechaOpcional,
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/colaboradores', (req, res) => {
  const entrada = esquemaColaborador.parse(req.body);
  escribir(res, () => crud.crearColaborador(ctx(req), entrada));
});

app.put('/api/datos/colaboradores/:id', (req, res) => {
  const entrada = esquemaColaborador.parse(req.body);
  escribir(res, () => crud.actualizarColaborador(ctx(req), req.params.id, entrada, entrada.modificadoEn));
});

app.post('/api/datos/colaboradores/:id/baja', (req, res) => {
  const cuerpo = z.object({ fechaBaja: fecha }).parse(req.body);
  escribir(res, () => crud.darDeBajaColaborador(ctx(req), req.params.id, cuerpo.fechaBaja));
});

app.post('/api/datos/colaboradores/:id/reactivar', (req, res) => {
  escribir(res, () => crud.reactivarColaborador(ctx(req), req.params.id));
});

// ---------------------------------------------------------------- clientes
const esquemaCliente = z.object({
  nombre: z.string(),
  fechaAlta: fecha,
  fechaBaja: fechaOpcional,
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/clientes', (req, res) => {
  const entrada = esquemaCliente.parse(req.body);
  escribir(res, () => crud.crearCliente(ctx(req), entrada));
});

app.put('/api/datos/clientes/:id', (req, res) => {
  const entrada = esquemaCliente.parse(req.body);
  escribir(res, () => crud.actualizarCliente(ctx(req), req.params.id, entrada, entrada.modificadoEn));
});

app.post('/api/datos/clientes/:id/baja', (req, res) => {
  const cuerpo = z.object({ fechaBaja: fecha }).parse(req.body);
  escribir(res, () => crud.darDeBajaCliente(ctx(req), req.params.id, cuerpo.fechaBaja));
});

app.post('/api/datos/clientes/:id/reactivar', (req, res) => {
  escribir(res, () => crud.reactivarCliente(ctx(req), req.params.id));
});

// -------------------------------------------------------------- ausencias
const esquemaAusencia = z.object({
  colaboradorId: z.string(),
  fecha,
  horasPorTipo: z.record(z.string(), z.number()).default({}),
  horasExtra: z.number().default(0),
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/ausencias', (req, res) => {
  const entrada = esquemaAusencia.parse(req.body);
  escribir(res, () => crud.crearAusencia(ctx(req), entrada));
});

app.put('/api/datos/ausencias/:id', (req, res) => {
  const entrada = esquemaAusencia.parse(req.body);
  escribir(res, () => crud.actualizarAusencia(ctx(req), req.params.id, entrada, entrada.modificadoEn));
});

app.post('/api/datos/ausencias/lote', (req, res) => {
  const entrada = z
    .object({
      colaboradorIds: z.array(z.string()),
      fecha,
      horasPorTipo: z.record(z.string(), z.number()).default({}),
      horasExtra: z.number().default(0),
    })
    .parse(req.body);
  escribir(res, () => crud.crearAusenciasEnLote(ctx(req), entrada));
});

app.delete('/api/datos/ausencias/:id', (req, res) => {
  escribir(res, () => crud.borrarAusencia(ctx(req), req.params.id));
});

// ------------------------------------------------------------ excepciones
const esquemaExcepcion = z.object({
  fecha,
  motivo: z.string(),
  horasADescontar: z.number(),
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/excepciones', (req, res) => {
  escribir(res, () => crud.crearExcepcion(ctx(req), esquemaExcepcion.parse(req.body)));
});

app.put('/api/datos/excepciones/:id', (req, res) => {
  const entrada = esquemaExcepcion.parse(req.body);
  escribir(res, () => crud.actualizarExcepcion(ctx(req), req.params.id, entrada, entrada.modificadoEn));
});

app.delete('/api/datos/excepciones/:id', (req, res) => {
  escribir(res, () => crud.borrarExcepcion(ctx(req), req.params.id));
});

// -------------------------------------------------------------- proyectos
const esquemaProyecto = z.object({
  nombre: z.string(),
  numeroPresupuesto: textoOpcional,
  clienteId: z.string().nullable().default(null),
  areaId: z.string(),
  subareaId: z.string().nullable().default(null),
  horasPresupuestadas: z.number(),
  fechaInicio: fecha,
  fechaDeadline: fechaOpcional,
  fechaFinReal: fechaOpcional,
  pesoPrioridad: z.number().nullable().default(null),
  observaciones: textoOpcional,
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/proyectos', (req, res) => {
  escribir(res, () => crud.crearProyecto(ctx(req), esquemaProyecto.parse(req.body)));
});

app.put('/api/datos/proyectos/:id', (req, res) => {
  const entrada = esquemaProyecto.parse(req.body);
  escribir(res, () => crud.actualizarProyecto(ctx(req), req.params.id, entrada, entrada.modificadoEn));
});

app.post('/api/datos/proyectos/:id/cerrar', (req, res) => {
  const cuerpo = z.object({ fechaFinReal: fecha }).parse(req.body);
  escribir(res, () => crud.cerrarProyecto(ctx(req), req.params.id, cuerpo.fechaFinReal));
});

/** Pausar/reanudar (D32): ver comentario en crud.pausarProyecto/reanudarProyecto. */
app.post('/api/datos/proyectos/:id/pausar', (req, res) => {
  const cuerpo = z.object({ fechaDesde: fecha }).parse(req.body);
  escribir(res, () => crud.pausarProyecto(ctx(req), req.params.id, cuerpo.fechaDesde));
});

app.post('/api/datos/proyectos/:id/reanudar', (req, res) => {
  const cuerpo = z.object({ fechaHasta: fecha }).parse(req.body);
  escribir(res, () => crud.reanudarProyecto(ctx(req), req.params.id, cuerpo.fechaHasta));
});

/** Seguimiento manual de avance (sección 23): edición puntual desde Detalle por proyecto. */
app.put('/api/datos/proyectos/:id/seguimiento', (req, res) => {
  const cuerpo = z
    .object({
      porcentajeAvance: z.number().nullable().optional(),
      horasConsumidas: z.number().nullable().optional(),
      horasPresupuestadas: z.number().optional(),
      fechaDeadline: fecha.nullable().optional(),
      porcentajeFacturacion: z.number().nullable().optional(),
    })
    .parse(req.body);
  escribir(res, () => crud.actualizarSeguimientoProyecto(ctx(req), req.params.id, cuerpo));
});

app.delete('/api/datos/proyectos/:id', (req, res) => {
  escribir(res, () => crud.borrarProyecto(ctx(req), req.params.id));
});

// ------------------------------------------------------------ asignaciones
const esquemaAsignacion = z.object({
  colaboradorId: z.string(),
  proyectoId: z.string().nullable().default(null),
  cotizacionId: z.string().nullable().default(null),
  // Opcional (a pedido del usuario, D19 aplicado tambien a la carga manual): vacio
  // deriva la Fecha_Inicio del proyecto/cotizacion, igual que ya hace el importador.
  fechaDesde: fechaOpcional,
  fechaHasta: fechaOpcional,
  modo: z.enum(['porcentaje', 'horas']),
  pesoDedicacion: z.number().nullable().default(null),
  horasAsignadas: z.number().nullable().default(null),
  hoy: fecha.optional(),
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/asignaciones', (req, res) => {
  const { hoy, modificadoEn: _modificadoEn, ...entrada } = esquemaAsignacion.parse(req.body);
  escribir(res, () =>
    crud.guardarAsignacion(ctx(req), datosVigentes(), entrada, hoy ?? hoyPorOmision()),
  );
});

app.put('/api/datos/asignaciones/:id', (req, res) => {
  const { hoy, modificadoEn, ...entrada } = esquemaAsignacion.parse(req.body);
  escribir(res, () =>
    crud.guardarAsignacion(
      ctx(req),
      datosVigentes(),
      entrada,
      hoy ?? hoyPorOmision(),
      req.params.id,
      modificadoEn,
    ),
  );
});

app.delete('/api/datos/asignaciones/:id', (req, res) => {
  escribir(res, () => crud.borrarAsignacion(ctx(req), req.params.id));
});

app.post('/api/datos/asignaciones/lote-proyecto', (req, res) => {
  const cuerpo = z
    .object({
      proyectoId: z.string(),
      colaboradorIds: z.array(z.string()),
      fechaDesde: fecha,
      hoy: fecha.optional(),
    })
    .parse(req.body);
  escribir(res, () =>
    crud.crearAsignacionesEnLote(ctx(req), cuerpo, cuerpo.hoy ?? hoyPorOmision()),
  );
});

// ------------------------------------------------------------ cotizaciones
const esquemaCotizacion = z.object({
  nombre: z.string(),
  numeroPresupuesto: textoOpcional,
  clienteId: z.string().nullable().default(null),
  areaId: z.string(),
  subareaId: z.string().nullable().default(null),
  horasTotales: z.number(),
  fechaInicio: fecha,
  fechaDeadline: fechaOpcional,
  pesoPrioridad: z.number().nullable().default(null),
  estado: z.string(),
  observaciones: textoOpcional,
  modificadoEn: modificadoEnCampo,
});

app.post('/api/datos/cotizaciones', (req, res) => {
  escribir(res, () => crud.crearCotizacion(ctx(req), esquemaCotizacion.parse(req.body)));
});

app.put('/api/datos/cotizaciones/:id', (req, res) => {
  const entrada = esquemaCotizacion.parse(req.body);
  escribir(res, () =>
    crud.actualizarCotizacion(ctx(req), req.params.id, entrada, entrada.modificadoEn),
  );
});

app.delete('/api/datos/cotizaciones/:id', (req, res) => {
  escribir(res, () => crud.borrarCotizacion(ctx(req), req.params.id));
});

/** Convierte una cotizacion en proyecto confirmado, copiando sus datos (seccion 13). */
app.post('/api/datos/cotizaciones/:id/convertir', (req, res) => {
  escribir(res, () => crud.convertirCotizacion(ctx(req), req.params.id));
});

/** Deshace una conversion: borra el proyecto creado y vuelve la cotizacion a Borrador. */
app.post('/api/datos/cotizaciones/:id/revertir-conversion', (req, res) => {
  escribir(res, () => crud.revertirConversion(ctx(req), req.params.id));
});

// -------------------------------------------------------------- parametros
app.put('/api/datos/parametros/:clave', (req, res) => {
  const cuerpo = z
    .object({
      valor: z.number().optional(),
      descripcion: z.string().nullable().optional(),
      modificadoEn: modificadoEnCampo,
    })
    .parse(req.body);
  escribir(res, () =>
    crud.actualizarParametro(ctx(req), req.params.clave, cuerpo, cuerpo.modificadoEn),
  );
});

// Traduce los errores de validacion de entrada de zod en respuestas legibles.
app.use((error: unknown, _req: express.Request, res: express.Response, siguiente: express.NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({
      error: 'Datos invalidos: ' + error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '),
    });
    return;
  }
  if (res.headersSent) {
    siguiente(error);
    return;
  }
  res.status(500).json({ error: (error as Error).message });
});

app.listen(PUERTO, () => {
  console.log(`Servidor de capacidad escuchando en http://localhost:${PUERTO}`);
});
