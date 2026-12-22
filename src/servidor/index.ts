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

import { esFechaReal } from '../motor/calendario';
import { calcularConCotizaciones, type ResultadoMotor } from '../motor/motor';
import { ESTADO_COTIZACION_ACTIVO, type DatosModelo } from '../motor/tipos';
import {
  alertasPorColaborador,
  avisosNuevos,
  deficitDeCotizaciones,
  detalleProyectos,
  FILTRO_GANTT_VACIO,
  FILTRO_VACIO,
  filasCotizaciones,
  filasGantt,
  impactoEnProyectosReales,
  impactoPorArea,
  impactoPorColaborador,
  opcionesDeFiltro,
  periodoDeCotizaciones,
  pivotFactorEstacionalPorArea,
  proyectosSoloPool,
  resumenSemanal,
  resumenTrimestral,
  type FiltroGantt,
  type FiltroVista,
} from '../motor/vistas';
import * as crud from './crud';
import { FORMATOS_INFORME, generarInforme, TIPO_MIME, type FormatoInforme } from './informeFormatos';
import { analizarAusencias, generarPlantillaAusencias, importarAusencias } from './importarAusencias';
import { armarInforme } from './informeSemanal';
import { fechaLocalISO, iniciarProgramadorInforme, numeroDeRevision, ultimaFoto } from './programadorInforme';
import { abrirBase, registrarAuditoria, type BaseDatos } from './db';
import { cargarDatosModelo, cargarParametros } from './repositorio';

const PUERTO = Number(process.env['PUERTO'] ?? 3001);

const db: BaseDatos = abrirBase();
const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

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

/** Fecha de hoy en la hora local del servidor (no UTC: despues de las 21 h argentinas UTC ya es el dia siguiente). */
function hoyPorOmision(): string {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

// ---------------------------------------------------------------------------
// Validación de entrada
// ---------------------------------------------------------------------------

/** Fecha `AAAA-MM-DD` que existe en el calendario (rechaza 2026-02-31). */
const fechaISO = z.string().refine(esFechaReal, { message: 'no es una fecha válida (AAAA-MM-DD)' });

const esquemaFiltro = z.object({
  areas: z.array(z.string()).default([]),
  subareas: z.array(z.string()).default([]),
  itemIds: z.array(z.string()).default([]),
  estados: z.array(z.enum(['en curso', 'pausado', 'terminado', 'cotizacion'])).default([]),
  desde: fechaISO.nullable().default(null),
  hasta: fechaISO.nullable().default(null),
});

const esquemaVistaSemanal = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesIncluidas: z.array(z.string()).default([]),
  hoy: fechaISO.optional(),
  /**
   * Objetivo de ocupacion (fraccion de la capacidad base, 0 a 1) a usar solo para esta consulta, sin guardarlo. Permite
   * que la pantalla muestre el efecto de un valor mientras se tipea, calculado siempre por el
   * servidor: la interfaz nunca reimplementa la formula (sección 24.5).
   */
  objetivoOcupacion: z.number().min(0).max(1).optional(),
});

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

/** Contexto inicial: parámetros, opciones de filtro y cotizaciones disponibles. */
app.get('/api/contexto', (req, res) => {
  const hoyPedido = typeof req.query['hoy'] === 'string' ? req.query['hoy'] : null;
  if (hoyPedido !== null && !esFechaReal(hoyPedido)) {
    res.status(400).json({ error: 'La fecha de hoy no es válida (AAAA-MM-DD).' });
    return;
  }
  const hoy = hoyPedido ?? hoyPorOmision();
  const datos = datosVigentes();
  const r = resultado(hoy, []);

  res.json({
    hoy,
    semanaActual: r.semanaActual,
    semanas: r.semanas,
    parametros: datos.parametros,
    opciones: opcionesDeFiltro(r),
    // Los activos, más quien tiene fecha de baja pero todavía tiene barras en el Gantt (asignaciones
    // a proyectos): si no, sus barras se ven pero no se lo puede elegir en el filtro Colaborador.
    colaboradores: datos.colaboradores
      .filter(
        (c) =>
          c.fechaBaja === null ||
          datos.asignaciones.some((a) => a.colaboradorId === c.id && a.proyectoId !== null),
      )
      .map((c) => ({ id: c.id, nombre: c.nombre, area: c.area, subarea: c.subarea, fechaBaja: c.fechaBaja }))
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
    res.status(400).json({ error: 'Petición inválida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const datos = datosVigentes();
  const r = resultado(hoy, cotizacionesIncluidas);
  const objetivo = parseado.data.objetivoOcupacion ?? datos.parametros.objetivoOcupacion;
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
  hoy: fechaISO.optional(),
});

/** Vista 20.2: detalle por proyecto. */
app.post('/api/vista/proyectos', (req, res) => {
  const parseado = esquemaVistaProyectos.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Petición inválida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const r = resultado(hoy, cotizacionesIncluidas);
  res.json({
    semanaActual: r.semanaActual,
    proyectos: detalleProyectos(r, filtro),
    // Cuenta proyectos, no areas: uno de varias areas son varios items del motor.
    totalProyectosSinFiltrar: new Set(r.items.map((i) => i.proyectoId)).size,
  });
});

const esquemaVistaTrimestral = z.object({
  filtro: esquemaFiltro.optional(),
  cotizacionesIncluidas: z.array(z.string()).default([]),
  hoy: fechaISO.optional(),
  /** Objetivo de ocupacion a usar para esta consulta (mismo criterio que el semanal). */
  objetivoOcupacion: z.number().min(0).max(1).optional(),
});

/** Vista 20.5: resumen trimestral, mas el pivot Area x Trimestre del factor estacional. */
app.post('/api/vista/trimestral', (req, res) => {
  const parseado = esquemaVistaTrimestral.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Petición inválida', detalle: parseado.error.issues });
    return;
  }
  const { cotizacionesIncluidas } = parseado.data;
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const r = resultado(hoy, cotizacionesIncluidas);
  const objetivo = parseado.data.objetivoOcupacion ?? datosVigentes().parametros.objetivoOcupacion;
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
  hoy: fechaISO.optional(),
});

/** Vista 20.4: linea de tiempo (Gantt) por colaborador. */
app.post('/api/vista/gantt', (req, res) => {
  const parseado = esquemaVistaGantt.safeParse(req.body);
  if (!parseado.success) {
    res.status(400).json({ error: 'Petición inválida', detalle: parseado.error.issues });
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
  hoy: fechaISO.optional(),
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
    res.status(400).json({ error: 'Petición inválida', detalle: parseado.error.issues });
    return;
  }
  const hoy = parseado.data.hoy ?? hoyPorOmision();
  const filtro: FiltroVista = { ...FILTRO_VACIO, ...(parseado.data.filtro ?? {}) };

  const datos = datosVigentes();
  // Solo las Activas pueden incorporarse: una tildada que ya paso a Inactiva o se convirtio se descarta.
  const idsActivas = new Set(
    datos.cotizaciones
      .filter((c) => c.estado === ESTADO_COTIZACION_ACTIVO && c.proyectoConvertidoId === null)
      .map((c) => c.id),
  );
  const cotizacionesSeleccionadas = parseado.data.cotizacionesSeleccionadas.filter((id) => idsActivas.has(id));
  const sinCotizaciones = resultado(hoy, []);
  const conCotizaciones = resultado(hoy, cotizacionesSeleccionadas);
  const objetivo = datos.parametros.objetivoOcupacion;

  res.json({
    semanaActual: conCotizaciones.semanaActual,
    cotizaciones: filasCotizaciones(datos, conCotizaciones, cotizacionesSeleccionadas, filtro),
    semanal: resumenSemanal(conCotizaciones, filtro, objetivo),
    impactoProyectos: impactoEnProyectosReales(sinCotizaciones, conCotizaciones),
    alertasSobreasignacion: conCotizaciones.alertasSobreasignacion,
    // Lo siguiente sale de comparar el escenario real contra el que incorpora las tildadas
    // (secciones 7.2, 12, 16 y 20.3). Nada de esto se recorta por el filtro de la pestana: una
    // sobreasignacion o un deficit no deja de existir porque quede fuera del Area o del periodo.
    alertasPorColaborador: alertasPorColaborador(conCotizaciones),
    avisos: avisosNuevos(sinCotizaciones, conCotizaciones),
    impactoColaboradores: impactoPorColaborador(sinCotizaciones, conCotizaciones),
    impactoAreas: impactoPorArea(sinCotizaciones, conCotizaciones),
    deficit: deficitDeCotizaciones(conCotizaciones),
    periodoCotizaciones: periodoDeCotizaciones(conCotizaciones),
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

const fecha = fechaISO;
const fechaOpcional = fecha.nullable().default(null);
const textoOpcional = z.string().trim().min(1).nullable().default(null);
/**
 * Sección 23: el `modificado_en` que el cliente vio al abrir el formulario. Si vino,
 * el UPDATE exige que la fila siga en ese estado; si no vino (undefined), no se
 * controla nada (compatibilidad con quien todavía no lo manda).
 */
const modificadoEnCampo = z.string().nullable().optional();

/**
 * Agrega a cada proyecto la fecha estimada de fin que calcula el motor (la misma que ven las demás pantallas), para que el
 * panel de Asignaciones avise si se asigna a alguien a un proyecto cuyo fin estimado ya venció. Solo lee del motor.
 */
function conFinEstimado<T extends { id: string }>(
  proyectos: T[],
  cotizacionesIncorporadas: readonly string[] = [],
): Array<T & { fechaFinEstimada: string | null }> {
  const items = resultado(hoyPorOmision(), cotizacionesIncorporadas).items;
  return proyectos.map((p) => {
    const fines = items.filter((i) => i.proyectoId === p.id).map((i) => i.fechaFinEstimada);
    const fin = fines.length === 0 || fines.some((f) => f === null) ? null : fines.reduce((a, b) => (a! > b! ? a : b));
    return { ...p, fechaFinEstimada: fin };
  });
}

/** Las cotizaciones que pueden incorporarse al cálculo (Activas y sin convertir). */
function idsDeCotizacionesActivas(): string[] {
  return datosVigentes()
    .cotizaciones.filter((c) => c.estado === ESTADO_COTIZACION_ACTIVO && c.proyectoConvertidoId === null)
    .map((c) => c.id);
}

/** Todo lo que el panel necesita para armar los desplegables y los listados. */
app.get('/api/datos/todo', (_req, res) => {
  leer(res, () => ({
    areas: crud.listarAreas(db),
    colaboradores: crud.listarColaboradores(db),
    clientes: crud.listarClientes(db),
    ausencias: crud.listarAusencias(db),
    excepciones: crud.listarExcepciones(db),
    proyectos: conFinEstimado(crud.listarProyectos(db)),
    asignaciones: crud.listarAsignaciones(db),
    cotizaciones: conFinEstimado(crud.listarCotizaciones(db), idsDeCotizacionesActivas()),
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

// Importacion desde Excel (plantilla, vista previa y confirmacion). El analisis no escribe nada.
app.get('/api/datos/ausencias/plantilla', async (_req, res) => {
  try {
    const archivo = await generarPlantillaAusencias(db);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Plantilla Ausencias y Horas Extra.xlsx"');
    res.send(archivo);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

app.post(
  '/api/datos/ausencias/importar/analizar',
  express.raw({ type: 'application/octet-stream', limit: '20mb' }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(422).json({ error: 'No llego ningún archivo.', errores: ['No llego ningún archivo.'] });
        return;
      }
      res.json(await analizarAusencias(db, req.body));
    } catch (error) {
      if (error instanceof crud.ErrorDeValidacion) {
        res.status(422).json({ error: error.errores.join(' '), errores: error.errores });
        return;
      }
      res.status(500).json({ error: (error as Error).message });
    }
  },
);

app.post('/api/datos/ausencias/importar/confirmar', (req, res) => {
  const cuerpo = z
    .object({
      decisiones: z.array(
        z.object({
          colaboradorId: z.string(),
          semana: fecha,
          filas: z.array(z.object({ horasPorTipo: z.record(z.string(), z.number()).default({}), horasExtra: z.number().default(0) })),
          repetida: z.enum(['sumar', 'omitir']).optional(),
          existente: z.enum(['reemplazar', 'sumar', 'omitir']).optional(),
        }),
      ),
    })
    .parse(req.body);
  escribir(res, () => importarAusencias(ctx(req), cuerpo.decisiones));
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
  areas: z
    .array(z.object({ areaId: z.string(), subareaId: z.string().nullable().default(null), horas: z.number() }))
    .optional(),
  modificadoEn: modificadoEnCampo,
  reabrirAsignaciones: z.boolean().optional(),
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
      tramoId: z.string().optional(),
    })
    .parse(req.body);
  escribir(res, () => crud.actualizarSeguimientoProyecto(ctx(req), req.params.id, cuerpo));
});

app.delete('/api/datos/proyectos/:id', (req, res) => {
  escribir(res, () => crud.borrarProyecto(ctx(req), req.params.id));
});

/** Deshacer el borrado de un proyecto nacido de una cotizacion: vuelve a vincularlos. */
app.post('/api/datos/proyectos/:id/volver-a-vincular', (req, res) => {
  const cuerpo = z.object({ cotizacionId: z.string().min(1) }).parse(req.body);
  escribir(res, () => crud.volverAVincularProyecto(ctx(req), req.params.id, cuerpo.cotizacionId));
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
  porcentajeSobre: z.enum(['persona', 'proyecto']).optional(),
  topePorcentajeProyecto: z.number().nullable().optional(),
  topeHorasProyecto: z.number().nullable().optional(),
  actualizada: z.boolean().optional(),
  areaRepresentadaId: z.string().nullable().optional(),
  subareaRepresentadaId: z.string().nullable().optional(),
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
  idHubspot: textoOpcional,
  fechaCotizada: fechaOpcional,
  areas: z
    .array(z.object({ areaId: z.string(), subareaId: z.string().nullable().default(null), horas: z.number() }))
    .optional(),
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
  escribir(res, () => crud.convertirCotizacion(ctx(req), req.params.id, hoyPorOmision()));
});

/** Deshace una conversion: borra el proyecto creado y vuelve la cotizacion a Activo (el N° de presupuesto del proyecto vuelve con ella). */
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
  const tipo = (error as { type?: string } | null)?.type;
  if (tipo === 'entity.parse.failed') {
    res.status(400).json({ error: 'El cuerpo de la petición no es un JSON válido.' });
    return;
  }
  if (tipo === 'entity.too.large') {
    res.status(413).json({ error: 'La petición es demasiado grande.' });
    return;
  }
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

// ---------------------------------------------------------------------------
// Informe de toda la app, a pedido (boton en Auditoria). El informe semanal
// automatico lo genera `programadorInforme.ts`.
// ---------------------------------------------------------------------------

app.get('/api/informe/exportar', async (req, res) => {
  const formato = String(req.query['formato'] ?? '');
  if (!(FORMATOS_INFORME as readonly string[]).includes(formato)) {
    res.status(400).json({ error: 'Formato inválido: tiene que ser pdf o xlsx.' });
    return;
  }
  try {
    const hoy = fechaLocalISO(new Date());
    // Compara contra el ultimo informe semanal guardado, pero sin guardar nada: una
    // exportacion a pedido no pisa la base de comparacion de la semana.
    const informe = armarInforme(db, hoy, ultimaFoto(db));
    const usuarioId = crud.resolverUsuario(db, req.header('x-usuario-id') ?? undefined);
    const responsable =
      db.prepare<[string], { nombre: string }>('SELECT nombre FROM usuario WHERE id = ?').get(usuarioId)?.nombre ?? 'Sistema';
    const archivo = await generarInforme(informe, formato as FormatoInforme, {
      responsable,
      revision: numeroDeRevision(db),
    });
    res.setHeader('Content-Type', TIPO_MIME[formato as FormatoInforme]);
    res.setHeader('Content-Disposition', `attachment; filename="Informe Capacidad_${hoy}.${formato}"`);
    res.send(archivo);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

app.listen(PUERTO, () => {
  console.log(`Servidor de capacidad escuchando en http://localhost:${PUERTO}`);
  iniciarProgramadorInforme(db);
});
