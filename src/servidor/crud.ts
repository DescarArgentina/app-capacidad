/**
 * Altas, ediciones y bajas del panel de carga (sección 21).
 *
 * Aplica las mismas validaciones que el importador y que el resto del sistema
 * (sección 24.6), reutilizando `motor/reglas.ts`. La baja de un colaborador es
 * siempre lógica: se completa la fecha de baja, nunca se borra el registro.
 */

import {
  validarAsignacion,
  validarHorasPositivas,
  validarRangoDeFechas,
  type AsignacionPropuesta,
  type ResultadoValidacion,
  validarRangoDeParametro,
} from '../motor/reglas';
import { cambiosPorCambioDeHoras, totalEfectivoDeAreas } from '../motor/cambioDeHoras';
import { diaDeSemanaISO, lunesDe } from '../motor/calendario';
import type { DatosModelo, ISODate } from '../motor/tipos';
import {
  areasConAsignacionesQueNoSePuedenSacar,
  areasDeCotizacionConAsignacionesQueNoSePuedenSacar,
  guardarAreasDeCotizacion,
  guardarAreasDeProyecto,
  leerAreasDeCotizacion,
  leerAreasDeProyecto,
  tieneVariasAreas,
  validarAreas,
  type AreaEntrada,
} from './areasMultiples';
import {
  ahora,
  ESTADO_COTIZACION_ACTIVO,
  ESTADO_COTIZACION_INACTIVO,
  ESTADO_COTIZACION_PROYECTO_EN_CURSO,
  nuevoId,
  registrarAuditoria,
  USUARIO_IMPORTACION,
  USUARIO_SISTEMA,
  type BaseDatos,
} from './db';
import { cargarDatosModelo } from './repositorio';

/** Fecha de hoy en la hora local (no UTC: de noche, en Argentina, UTC ya es el dia siguiente). */
export function fechaDeHoy(): ISODate {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/**
 * Busca otro registro de la tabla con el mismo nombre sin distinguir mayusculas, tildes ni espacios
 * de mas ("akron" y "AKRON" son el mismo cliente). Devuelve el que choca, si hay.
 */
/** Forma comparable de un nombre: sin tildes, sin espacios de mas y sin distinguir mayusculas. */
function claveDeNombre(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
}

function buscarNombreRepetido(
  db: BaseDatos,
  tabla: 'colaborador' | 'cliente' | 'proyecto',
  nombre: string,
  idExcluido?: string,
): { id: string } | undefined {
  const buscada = claveDeNombre(nombre);
  return db
    .prepare<[], { id: string; nombre: string }>(`SELECT id, nombre FROM ${tabla}`)
    .all()
    .find((f) => f.id !== idExcluido && claveDeNombre(f.nombre) === buscada);
}

export class ErrorDeValidacion extends Error {
  constructor(
    readonly errores: string[],
    readonly detalle?: ResultadoValidacion,
  ) {
    super(errores.join(' '));
    this.name = 'ErrorDeValidacion';
  }
}

/**
 * Detección de conflictos (sección 23): dos personas editando el mismo registro en un
 * servidor compartido. Cada `actualizar*` acepta el `modificadoEn` que el cliente vio
 * al abrir el formulario; si alguien más lo cambió mientras tanto, el UPDATE no toca
 * ninguna fila y se tira esto en vez de pisar el cambio ajeno en silencio.
 */
export class ErrorDeConflicto extends Error {
  constructor() {
    super('Otra persona modificó este registro mientras lo editabas. Recargá y volvé a intentar.');
    this.name = 'ErrorDeConflicto';
  }
}

/**
 * Fragmento SQL para el WHERE de un UPDATE con control de versión optimista, más los
 * parámetros que van con él, en orden. Uso: `WHERE id = ? AND ${fragmentoVersion('modificado_en')}`
 * agregando `...parametrosVersion(x)` al final de `.run(...)`.
 *
 * Ojo con `null`: significa "el cliente vio que nunca se había editado" (modificado_en
 * es NULL en la fila) y HAY que verificarlo iguial que cualquier otro valor. Es
 * `undefined` (no `null`) lo que significa "no verificar nada" — por eso hace falta un
 * flag aparte (`chequear`) en vez de apoyarse en "es null" para decidir si se controla.
 */
function fragmentoVersion(columna: string): string {
  return `(? = 0 OR (${columna} IS NULL AND ? IS NULL) OR ${columna} = ?)`;
}
function parametrosVersion(modificadoEnEsperado: string | null | undefined): [number, string | null, string | null] {
  const chequear = modificadoEnEsperado !== undefined ? 1 : 0;
  const esperado = modificadoEnEsperado ?? null;
  return [chequear, esperado, esperado];
}

/**
 * Cuando un UPDATE con control de versión no tocó ninguna fila: si la fila ya no
 * existe es el error de validación de siempre, si sigue existiendo es que alguien la
 * cambió entre que el cliente la cargó y guardó.
 */
function errorDeActualizacionFallida(
  db: BaseDatos,
  tabla: string,
  id: string,
  mensajeSiNoExiste: string,
  columnaId = 'id',
): never {
  const existe = db.prepare(`SELECT 1 FROM ${tabla} WHERE ${columnaId} = ?`).get(id);
  if (existe === undefined) throw new ErrorDeValidacion([mensajeSiNoExiste]);
  throw new ErrorDeConflicto();
}

function exigir(errores: string[]): void {
  if (errores.length > 0) throw new ErrorDeValidacion(errores);
}

/** Un campo a comparar entre el valor anterior y el nuevo, para el detalle de auditoria. */
interface CampoCambio {
  etiqueta: string;
  anterior: unknown;
  nuevo: unknown;
}

function formatearValorCambio(valor: unknown): string {
  if (valor === null || valor === undefined || valor === '') return '(vacío)';
  if (typeof valor === 'number') return String(valor).replace('.', ',');
  return String(valor);
}

/**
 * Arma el detalle de auditoria de una edicion (sección 23, a pedido del usuario: que
 * quede registrado QUE cambio, no solo que "se edito"). Solo lista los campos que
 * realmente cambiaron, como "Campo: antes -> despues"; si no cambio nada (guardar sin
 * tocar nada) devuelve `undefined` en vez de un detalle vacio.
 */
function formatearCambios(campos: CampoCambio[]): string | undefined {
  const partes = campos
    .filter((c) => (c.anterior ?? null) !== (c.nuevo ?? null))
    .map((c) => `${c.etiqueta}: ${formatearValorCambio(c.anterior)} -> ${formatearValorCambio(c.nuevo)}`);
  return partes.length > 0 ? partes.join('; ') : undefined;
}

/** Busca el nombre de una fila por id, para mostrar en el detalle en vez del id crudo. */
function nombreDe(db: BaseDatos, tabla: string, id: string | null): string | null {
  if (id === null) return null;
  const fila = db.prepare<[string], { nombre: string }>(`SELECT nombre FROM ${tabla} WHERE id = ?`).get(id);
  return fila?.nombre ?? id;
}

interface Contexto {
  db: BaseDatos;
  usuarioId: string;
}

// ---------------------------------------------------------------------------
// Usuarios (sección 23): identificación sin contraseña, para que la auditoría y
// la detección de conflictos sepan quién hizo cada cambio en un servidor
// compartido. No es autenticación real: cualquiera puede elegir cualquier nombre.
// ---------------------------------------------------------------------------

export interface UsuarioListado {
  id: string;
  nombre: string;
}

/** Los usuarios de sistema no son personas: no se ofrecen en el selector. */
const USUARIOS_OCULTOS = new Set([USUARIO_SISTEMA, USUARIO_IMPORTACION]);

export function listarUsuarios(db: BaseDatos): UsuarioListado[] {
  return db
    .prepare<[], UsuarioListado>('SELECT id, nombre FROM usuario WHERE activo = 1 ORDER BY nombre')
    .all()
    .filter((u) => !USUARIOS_OCULTOS.has(u.id));
}

/** Crea un usuario nuevo, o devuelve el existente si ya hay uno con ese nombre. */
export function crearUsuario(db: BaseDatos, nombre: string): { id: string } {
  const limpio = nombre.trim();
  exigir(limpio === '' ? ['El nombre no puede estar vacío.'] : []);
  // "qa ui3" y "QA UI3" (o con un espacio de mas) son la misma persona.
  const buscado = claveDeNombre(limpio);
  const existente = db
    .prepare<[], { id: string; nombre: string }>('SELECT id, nombre FROM usuario WHERE activo = 1')
    .all()
    .find((u) => claveDeNombre(u.nombre) === buscado);
  if (existente !== undefined) return { id: existente.id };

  const id = nuevoId();
  db.prepare('INSERT INTO usuario (id, nombre, email, activo, creado_en) VALUES (?, ?, NULL, 1, ?)').run(
    id,
    limpio,
    ahora(),
  );
  return { id };
}

/** Resuelve el usuario que llego en el pedido: si no vino o ya no existe, cae al de sistema. */
export function resolverUsuario(db: BaseDatos, usuarioId: string | undefined): string {
  if (usuarioId === undefined || usuarioId.trim() === '') return USUARIO_SISTEMA;
  const fila = db.prepare<[string], { id: string }>('SELECT id FROM usuario WHERE id = ? AND activo = 1').get(usuarioId);
  return fila?.id ?? USUARIO_SISTEMA;
}

// ---------------------------------------------------------------------------
// Auditoría (sección 23): quién cambió qué y cuándo. Se trae la tanda más
// reciente entera y se filtra del lado de la pantalla, igual que el resto de
// los listados del panel de carga.
// ---------------------------------------------------------------------------

export interface FilaAuditoria {
  id: number;
  entidad: string;
  entidadId: string;
  accion: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  detalle: string | null;
}

const LIMITE_AUDITORIA = 1000;

export function listarAuditoria(db: BaseDatos): FilaAuditoria[] {
  return db
    .prepare<
      [number],
      {
        id: number;
        entidad: string;
        entidad_id: string;
        accion: string;
        usuario_id: string;
        usuario_nombre: string;
        fecha: string;
        detalle: string | null;
      }
    >(
      `SELECT a.id, a.entidad, a.entidad_id, a.accion, a.usuario_id, u.nombre AS usuario_nombre, a.fecha, a.detalle
         FROM auditoria a
         JOIN usuario u ON u.id = a.usuario_id
        ORDER BY a.fecha DESC, a.id DESC
        LIMIT ?`,
    )
    .all(LIMITE_AUDITORIA)
    .map((f) => ({
      id: f.id,
      entidad: f.entidad,
      entidadId: f.entidad_id,
      accion: f.accion,
      usuarioId: f.usuario_id,
      usuarioNombre: f.usuario_nombre,
      fecha: f.fecha,
      detalle: f.detalle,
    }));
}

// ---------------------------------------------------------------------------
// Áreas y subáreas
// ---------------------------------------------------------------------------

export interface AreaListada {
  id: string;
  nombre: string;
  subareas: Array<{ id: string; nombre: string }>;
  colaboradores: number;
}

export function listarAreas(db: BaseDatos): AreaListada[] {
  const areas = db
    .prepare<[], { id: string; nombre: string }>('SELECT id, nombre FROM area ORDER BY nombre')
    .all();
  const subareas = db
    .prepare<[], { id: string; area_id: string; nombre: string }>(
      'SELECT id, area_id, nombre FROM subarea ORDER BY nombre',
    )
    .all();
  const conteos = db
    .prepare<[], { area_id: string; total: number }>(
      'SELECT area_id, COUNT(*) AS total FROM colaborador GROUP BY area_id',
    )
    .all();
  const porArea = new Map(conteos.map((c) => [c.area_id, c.total]));

  return areas.map((a) => ({
    id: a.id,
    nombre: a.nombre,
    subareas: subareas.filter((s) => s.area_id === a.id).map((s) => ({ id: s.id, nombre: s.nombre })),
    colaboradores: porArea.get(a.id) ?? 0,
  }));
}

/** Sección 21: crear un área es una acción explícita, nunca un efecto de un tipeo. */
export function crearArea({ db, usuarioId }: Contexto, nombre: string): { id: string } {
  const limpio = nombre.trim();
  exigir(limpio === '' ? ['El nombre del área no puede estar vacío.'] : []);
  const existente = db
    .prepare<[string], { id: string }>('SELECT id FROM area WHERE nombre = ?')
    .get(limpio);
  if (existente !== undefined) throw new ErrorDeValidacion([`El área "${limpio}" ya existe.`]);

  const id = nuevoId();
  db.prepare('INSERT INTO area (id, nombre, creado_por, creado_en) VALUES (?, ?, ?, ?)').run(
    id,
    limpio,
    usuarioId,
    ahora(),
  );
  registrarAuditoria(db, { entidad: 'area', entidadId: id, accion: 'alta', usuarioId, detalle: limpio });
  return { id };
}

export function crearSubarea(
  { db, usuarioId }: Contexto,
  areaId: string,
  nombre: string,
): { id: string } {
  const limpio = nombre.trim();
  exigir(limpio === '' ? ['El nombre de la subárea no puede estar vacío.'] : []);
  const area = db.prepare<[string], { id: string }>('SELECT id FROM area WHERE id = ?').get(areaId);
  if (area === undefined) throw new ErrorDeValidacion(['El área indicada no existe.']);
  const existente = db
    .prepare<[string, string], { id: string }>('SELECT id FROM subarea WHERE area_id = ? AND nombre = ?')
    .get(areaId, limpio);
  if (existente !== undefined) throw new ErrorDeValidacion([`La subárea "${limpio}" ya existe en esa área.`]);

  const id = nuevoId();
  db.prepare(
    'INSERT INTO subarea (id, area_id, nombre, creado_por, creado_en) VALUES (?, ?, ?, ?, ?)',
  ).run(id, areaId, limpio, usuarioId, ahora());
  registrarAuditoria(db, { entidad: 'subarea', entidadId: id, accion: 'alta', usuarioId, detalle: limpio });
  return { id };
}

export function actualizarArea({ db, usuarioId }: Contexto, id: string, nombre: string): void {
  const limpio = nombre.trim();
  exigir(limpio === '' ? ['El nombre del área no puede estar vacío.'] : []);
  const actual = db.prepare<[string], { nombre: string }>('SELECT nombre FROM area WHERE id = ?').get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El área no existe.']);
  const duplicado = db.prepare<[string], { id: string }>('SELECT id FROM area WHERE nombre = ?').get(limpio);
  if (duplicado !== undefined && duplicado.id !== id) {
    throw new ErrorDeValidacion([`El área "${limpio}" ya existe.`]);
  }
  const resultado = db
    .prepare('UPDATE area SET nombre = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(limpio, usuarioId, ahora(), id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['El área no existe.']);
  registrarAuditoria(db, {
    entidad: 'area',
    entidadId: id,
    accion: 'edicion',
    usuarioId,
    detalle: formatearCambios([{ etiqueta: 'Nombre', anterior: actual.nombre, nuevo: limpio }]),
  });
}

/**
 * Bloquea el borrado con un aviso claro si el area todavia esta en uso (a pedido del
 * usuario, mismo criterio que `borrarProyecto`/`borrarColaborador`): ni las subareas,
 * ni los colaboradores, proyectos o cotizaciones que la referencian se tocan.
 */
export function borrarArea(ctx: Contexto, id: string): void {
  const area = ctx.db.prepare<[string], { nombre: string }>('SELECT nombre FROM area WHERE id = ?').get(id);
  if (area === undefined) throw new ErrorDeValidacion(['El área no existe.']);

  const contar = (tabla: string): number =>
    ctx.db.prepare<[string], { total: number }>(`SELECT COUNT(*) AS total FROM ${tabla} WHERE area_id = ?`).get(id)
      ?.total ?? 0;
  const subareas = contar('subarea');
  const colaboradores = contar('colaborador');
  const proyectos = contar('proyecto');
  const cotizaciones = contar('cotizacion');
  if (subareas + colaboradores + proyectos + cotizaciones > 0) {
    const partes: string[] = [];
    if (subareas > 0) partes.push(`${subareas} subárea(s)`);
    if (colaboradores > 0) partes.push(`${colaboradores} colaborador(es)`);
    if (proyectos > 0) partes.push(`${proyectos} proyecto(s)`);
    if (cotizaciones > 0) partes.push(`${cotizaciones} cotización(es)`);
    throw new ErrorDeValidacion([`No se puede borrar: el área todavía tiene ${partes.join(', ')}.`]);
  }

  ctx.db.prepare('DELETE FROM area WHERE id = ?').run(id);
  registrarAuditoria(ctx.db, {
    entidad: 'area',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: area.nombre,
  });
}

export function actualizarSubarea({ db, usuarioId }: Contexto, id: string, nombre: string): void {
  const limpio = nombre.trim();
  exigir(limpio === '' ? ['El nombre de la subárea no puede estar vacío.'] : []);
  const actual = db
    .prepare<[string], { area_id: string; nombre: string }>('SELECT area_id, nombre FROM subarea WHERE id = ?')
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['La subárea no existe.']);

  const duplicado = db
    .prepare<[string, string], { id: string }>('SELECT id FROM subarea WHERE area_id = ? AND nombre = ?')
    .get(actual.area_id, limpio);
  if (duplicado !== undefined && duplicado.id !== id) {
    throw new ErrorDeValidacion([`La subárea "${limpio}" ya existe en esa área.`]);
  }
  db.prepare('UPDATE subarea SET nombre = ?, modificado_por = ?, modificado_en = ? WHERE id = ?').run(
    limpio,
    usuarioId,
    ahora(),
    id,
  );
  registrarAuditoria(db, {
    entidad: 'subarea',
    entidadId: id,
    accion: 'edicion',
    usuarioId,
    detalle: formatearCambios([{ etiqueta: 'Nombre', anterior: actual.nombre, nuevo: limpio }]),
  });
}

/** Mismo criterio de bloqueo que `borrarArea`, a nivel subarea. */
export function borrarSubarea(ctx: Contexto, id: string): void {
  const subarea = ctx.db.prepare<[string], { nombre: string }>('SELECT nombre FROM subarea WHERE id = ?').get(id);
  if (subarea === undefined) throw new ErrorDeValidacion(['La subárea no existe.']);

  const contar = (tabla: string): number =>
    ctx.db
      .prepare<[string], { total: number }>(`SELECT COUNT(*) AS total FROM ${tabla} WHERE subarea_id = ?`)
      .get(id)?.total ?? 0;
  const colaboradores = contar('colaborador');
  const proyectos = contar('proyecto');
  const cotizaciones = contar('cotizacion');
  if (colaboradores + proyectos + cotizaciones > 0) {
    const partes: string[] = [];
    if (colaboradores > 0) partes.push(`${colaboradores} colaborador(es)`);
    if (proyectos > 0) partes.push(`${proyectos} proyecto(s)`);
    if (cotizaciones > 0) partes.push(`${cotizaciones} cotización(es)`);
    throw new ErrorDeValidacion([`No se puede borrar: la subárea todavía tiene ${partes.join(', ')}.`]);
  }

  ctx.db.prepare('DELETE FROM subarea WHERE id = ?').run(id);
  registrarAuditoria(ctx.db, {
    entidad: 'subarea',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: subarea.nombre,
  });
}

// ---------------------------------------------------------------------------
// Colaboradores
// ---------------------------------------------------------------------------

export interface ColaboradorListado {
  id: string;
  nombre: string;
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horasPorSemana: number;
  fechaAlta: ISODate;
  fechaBaja: ISODate | null;
  activo: boolean;
  asignaciones: number;
  modificadoEn: string | null;
}

export function listarColaboradores(db: BaseDatos): ColaboradorListado[] {
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_por_semana: number;
        fecha_alta: string;
        fecha_baja: string | null;
        asignaciones: number;
        modificado_en: string | null;
      }
    >(
      `SELECT c.id, c.nombre, c.area_id, a.nombre AS area, c.subarea_id, s.nombre AS subarea,
              c.horas_por_semana, c.fecha_alta, c.fecha_baja, c.modificado_en,
              (SELECT COUNT(*) FROM asignacion x WHERE x.colaborador_id = c.id) AS asignaciones
         FROM colaborador c
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
        ORDER BY c.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      areaId: f.area_id,
      area: f.area,
      subareaId: f.subarea_id,
      subarea: f.subarea,
      horasPorSemana: f.horas_por_semana,
      fechaAlta: f.fecha_alta,
      fechaBaja: f.fecha_baja,
      activo: f.fecha_baja === null,
      asignaciones: f.asignaciones,
      modificadoEn: f.modificado_en,
    }));
}

export interface EntradaColaborador {
  nombre: string;
  areaId: string;
  subareaId: string | null;
  horasPorSemana: number;
  fechaAlta: ISODate;
  fechaBaja: ISODate | null;
}

function validarColaborador(db: BaseDatos, entrada: EntradaColaborador, idExistente?: string): void {
  const errores: string[] = [];
  const nombre = entrada.nombre.trim();
  if (nombre === '') errores.push('El nombre es obligatorio.');

  const duplicado = buscarNombreRepetido(db, 'colaborador', nombre, idExistente);
  if (duplicado !== undefined && duplicado.id !== idExistente) {
    errores.push(`Ya existe un colaborador llamado "${nombre}".`);
  }

  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El área indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subárea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subárea no pertenece al área elegida.');
  }

  errores.push(...validarHorasPositivas(entrada.horasPorSemana, 'Horas por semana', true));
  errores.push(...validarRangoDeFechas(entrada.fechaAlta, entrada.fechaBaja, 'Fecha de alta', 'Fecha de baja'));
  exigir(errores);
}

/**
 * Errores de dar de baja a alguien que todavia tiene asignaciones que siguen despues de la fecha de baja
 * (abiertas o con fecha hasta posterior). Una asignacion de un proyecto ya cerrado cuenta hasta su fecha
 * de fin real: despues de esa fecha no aporta nada, asi que no impide la baja.
 */
function asignacionesQueSePasanDeLaBaja(db: BaseDatos, colaboradorId: string, nombre: string, fechaBaja: ISODate): string[] {
  const filas = db
    .prepare<
      [string],
      { destino: string; fecha_hasta: string | null; fin_real: string | null }
    >(
      `SELECT COALESCE(p.nombre, q.nombre) AS destino, a.fecha_hasta, p.fecha_fin_real AS fin_real
         FROM asignacion a
         LEFT JOIN proyecto p ON p.id = a.proyecto_id
         LEFT JOIN cotizacion q ON q.id = a.cotizacion_id
        WHERE a.colaborador_id = ?
        ORDER BY destino`,
    )
    .all(colaboradorId)
    .filter((f) => {
      const fines = [f.fecha_hasta, f.fin_real].filter((x): x is string => x !== null);
      const fin = fines.length === 0 ? null : fines.reduce((a, b) => (a < b ? a : b));
      return fin === null || fin > fechaBaja;
    });
  if (filas.length === 0) return [];
  const nombres = filas.slice(0, 3).map((f) => `"${f.destino}"`).join(', ') + (filas.length > 3 ? ' y otras' : '');
  return [
    `${nombre} tiene ${filas.length} asignación(es) que siguen después de la baja (${fechaBaja}): ${nombres}. ` +
      'Cerralas o acortalas hasta esa fecha antes de dar la baja.',
  ];
}

export function crearColaborador(ctx: Contexto, entrada: EntradaColaborador): { id: string } {
  validarColaborador(ctx.db, entrada);
  const id = nuevoId();
  ctx.db
    .prepare(
      `INSERT INTO colaborador
         (id, nombre, area_id, subarea_id, horas_por_semana, fecha_alta, fecha_baja, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      entrada.nombre.trim(),
      entrada.areaId,
      entrada.subareaId,
      entrada.horasPorSemana,
      entrada.fechaAlta,
      entrada.fechaBaja,
      ctx.usuarioId,
      ahora(),
    );
  registrarAuditoria(ctx.db, {
    entidad: 'colaborador',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: entrada.nombre.trim(),
  });
  return { id };
}

export function actualizarColaborador(
  ctx: Contexto,
  id: string,
  entrada: EntradaColaborador,
  modificadoEnEsperado?: string | null,
): void {
  validarColaborador(ctx.db, entrada, id);
  // Solo si la baja cambia: editar otro dato de alguien ya dado de baja no se bloquea por asignaciones viejas.
  const bajaAnterior = ctx.db
    .prepare<[string], { fecha_baja: string | null }>('SELECT fecha_baja FROM colaborador WHERE id = ?')
    .get(id)?.fecha_baja;
  if (entrada.fechaBaja !== null && entrada.fechaBaja !== bajaAnterior) {
    exigir(asignacionesQueSePasanDeLaBaja(ctx.db, id, entrada.nombre.trim(), entrada.fechaBaja));
  }
  const actual = ctx.db
    .prepare<
      [string],
      {
        nombre: string;
        area_id: string;
        subarea_id: string | null;
        horas_por_semana: number;
        fecha_alta: string;
        fecha_baja: string | null;
      }
    >('SELECT nombre, area_id, subarea_id, horas_por_semana, fecha_alta, fecha_baja FROM colaborador WHERE id = ?')
    .get(id);
  const resultado = ctx.db
    .prepare(
      `UPDATE colaborador
          SET nombre = ?, area_id = ?, subarea_id = ?, horas_por_semana = ?, fecha_alta = ?,
              fecha_baja = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.areaId,
      entrada.subareaId,
      entrada.horasPorSemana,
      entrada.fechaAlta,
      entrada.fechaBaja,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'colaborador', id, 'El colaborador no existe.');
  }
  registrarAuditoria(ctx.db, {
    entidad: 'colaborador',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : formatearCambios([
            { etiqueta: 'Nombre', anterior: actual.nombre, nuevo: entrada.nombre.trim() },
            {
              etiqueta: 'Área',
              anterior: nombreDe(ctx.db, 'area', actual.area_id),
              nuevo: nombreDe(ctx.db, 'area', entrada.areaId),
            },
            {
              etiqueta: 'Subárea',
              anterior: nombreDe(ctx.db, 'subarea', actual.subarea_id),
              nuevo: nombreDe(ctx.db, 'subarea', entrada.subareaId),
            },
            { etiqueta: 'Horas por semana', anterior: actual.horas_por_semana, nuevo: entrada.horasPorSemana },
            { etiqueta: 'Fecha de alta', anterior: actual.fecha_alta, nuevo: entrada.fechaAlta },
            { etiqueta: 'Fecha de baja', anterior: actual.fecha_baja, nuevo: entrada.fechaBaja },
          ]),
  });
}

/**
 * Baja lógica (sección 21): se completa la fecha de baja. El registro nunca se borra,
 * para no perder el historial de sus asignaciones y ausencias.
 */
export function darDeBajaColaborador(ctx: Contexto, id: string, fechaBaja: ISODate): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_alta: string }>(
      'SELECT nombre, fecha_alta FROM colaborador WHERE id = ?',
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El colaborador no existe.']);
  exigir([
    ...validarRangoDeFechas(actual.fecha_alta, fechaBaja, 'Fecha de alta', 'Fecha de baja'),
    ...asignacionesQueSePasanDeLaBaja(ctx.db, id, actual.nombre, fechaBaja),
  ]);

  ctx.db
    .prepare(
      'UPDATE colaborador SET fecha_baja = ?, modificado_por = ?, modificado_en = ? WHERE id = ?',
    )
    .run(fechaBaja, ctx.usuarioId, ahora(), id);
  registrarAuditoria(ctx.db, {
    entidad: 'colaborador',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: `${actual.nombre}, baja el ${fechaBaja}.`,
  });
}

export function reactivarColaborador(ctx: Contexto, id: string): void {
  const resultado = ctx.db
    .prepare('UPDATE colaborador SET fecha_baja = NULL, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(ctx.usuarioId, ahora(), id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['El colaborador no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'colaborador',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: 'Se quitó la fecha de baja.',
  });
}

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

export interface ClienteListado {
  id: string;
  nombre: string;
  fechaAlta: ISODate;
  fechaBaja: ISODate | null;
  activo: boolean;
  proyectos: number;
  cotizaciones: number;
  modificadoEn: string | null;
}

export function listarClientes(db: BaseDatos): ClienteListado[] {
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        fecha_alta: string;
        fecha_baja: string | null;
        proyectos: number;
        cotizaciones: number;
        modificado_en: string | null;
      }
    >(
      `SELECT c.id, c.nombre, c.fecha_alta, c.fecha_baja, c.modificado_en,
              (SELECT COUNT(*) FROM proyecto x WHERE x.cliente_id = c.id) AS proyectos,
              (SELECT COUNT(*) FROM cotizacion x WHERE x.cliente_id = c.id) AS cotizaciones
         FROM cliente c
        ORDER BY c.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      fechaAlta: f.fecha_alta,
      fechaBaja: f.fecha_baja,
      activo: f.fecha_baja === null,
      proyectos: f.proyectos,
      cotizaciones: f.cotizaciones,
      modificadoEn: f.modificado_en,
    }));
}

export interface EntradaCliente {
  nombre: string;
  fechaAlta: ISODate;
  fechaBaja: ISODate | null;
}

function validarCliente(db: BaseDatos, entrada: EntradaCliente, idExistente?: string): void {
  const errores: string[] = [];
  const nombre = entrada.nombre.trim();
  if (nombre === '') errores.push('El nombre es obligatorio.');

  const duplicado = buscarNombreRepetido(db, 'cliente', nombre, idExistente);
  if (duplicado !== undefined && duplicado.id !== idExistente) {
    errores.push(`Ya existe un cliente llamado "${nombre}".`);
  }

  errores.push(...validarRangoDeFechas(entrada.fechaAlta, entrada.fechaBaja, 'Fecha de alta', 'Fecha de baja'));
  exigir(errores);
}

export function crearCliente(ctx: Contexto, entrada: EntradaCliente): { id: string } {
  validarCliente(ctx.db, entrada);
  const id = nuevoId();
  ctx.db
    .prepare(
      `INSERT INTO cliente (id, nombre, fecha_alta, fecha_baja, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, entrada.nombre.trim(), entrada.fechaAlta, entrada.fechaBaja, ctx.usuarioId, ahora());
  registrarAuditoria(ctx.db, {
    entidad: 'cliente',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: entrada.nombre.trim(),
  });
  return { id };
}

export function actualizarCliente(
  ctx: Contexto,
  id: string,
  entrada: EntradaCliente,
  modificadoEnEsperado?: string | null,
): void {
  validarCliente(ctx.db, entrada, id);
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_alta: string; fecha_baja: string | null }>(
      'SELECT nombre, fecha_alta, fecha_baja FROM cliente WHERE id = ?',
    )
    .get(id);
  const resultado = ctx.db
    .prepare(
      `UPDATE cliente
          SET nombre = ?, fecha_alta = ?, fecha_baja = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.fechaAlta,
      entrada.fechaBaja,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'cliente', id, 'El cliente no existe.');
  }
  registrarAuditoria(ctx.db, {
    entidad: 'cliente',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : formatearCambios([
            { etiqueta: 'Nombre', anterior: actual.nombre, nuevo: entrada.nombre.trim() },
            { etiqueta: 'Fecha de alta', anterior: actual.fecha_alta, nuevo: entrada.fechaAlta },
            { etiqueta: 'Fecha de baja', anterior: actual.fecha_baja, nuevo: entrada.fechaBaja },
          ]),
  });
}

/**
 * Baja lógica (mismo criterio que colaborador): se completa la fecha de baja. El
 * registro nunca se borra, para no perder la referencia de los proyectos y
 * cotizaciones que ya lo usaron.
 */
export function darDeBajaCliente(ctx: Contexto, id: string, fechaBaja: ISODate): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_alta: string }>('SELECT nombre, fecha_alta FROM cliente WHERE id = ?')
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El cliente no existe.']);
  exigir(validarRangoDeFechas(actual.fecha_alta, fechaBaja, 'Fecha de alta', 'Fecha de baja'));

  ctx.db
    .prepare('UPDATE cliente SET fecha_baja = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(fechaBaja, ctx.usuarioId, ahora(), id);
  registrarAuditoria(ctx.db, {
    entidad: 'cliente',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: `${actual.nombre}, baja el ${fechaBaja}.`,
  });
}

export function reactivarCliente(ctx: Contexto, id: string): void {
  const resultado = ctx.db
    .prepare('UPDATE cliente SET fecha_baja = NULL, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(ctx.usuarioId, ahora(), id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['El cliente no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'cliente',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: 'Se quitó la fecha de baja.',
  });
}

// ---------------------------------------------------------------------------
// Ausencias
// ---------------------------------------------------------------------------

export interface AusenciaListada {
  id: string;
  colaboradorId: string;
  colaborador: string;
  area: string;
  subarea: string | null;
  semana: ISODate;
  horasPorTipo: Record<string, number>;
  horasTotales: number;
  horasExtra: number;
  modificadoEn: string | null;
}

export function listarAusencias(db: BaseDatos, limite = 2000): AusenciaListada[] {
  const filas = db
    .prepare<
      [number],
      {
        id: string;
        colaborador_id: string;
        colaborador: string;
        area: string;
        subarea: string | null;
        semana: string;
        horas_extra: number;
        modificado_en: string | null;
      }
    >(
      `SELECT au.id, au.colaborador_id, c.nombre AS colaborador, a.nombre AS area, s.nombre AS subarea,
              au.semana, au.horas_extra, au.modificado_en
         FROM ausencia au
         JOIN colaborador c ON c.id = au.colaborador_id
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
        ORDER BY au.semana DESC, c.nombre
        LIMIT ?`,
    )
    .all(limite);

  const detalles = db
    .prepare<[], { ausencia_id: string; tipo: string; horas: number }>(
      'SELECT ausencia_id, tipo, horas FROM ausencia_detalle',
    )
    .all();
  const porAusencia = new Map<string, Record<string, number>>();
  for (const d of detalles) {
    const mapa = porAusencia.get(d.ausencia_id) ?? {};
    mapa[d.tipo] = (mapa[d.tipo] ?? 0) + d.horas;
    porAusencia.set(d.ausencia_id, mapa);
  }

  return filas.map((f) => {
    const horasPorTipo = porAusencia.get(f.id) ?? {};
    return {
      id: f.id,
      colaboradorId: f.colaborador_id,
      colaborador: f.colaborador,
      area: f.area,
      subarea: f.subarea,
      semana: f.semana,
      horasPorTipo,
      horasTotales: Object.values(horasPorTipo).reduce((t, h) => t + h, 0),
      horasExtra: f.horas_extra,
      modificadoEn: f.modificado_en,
    };
  });
}

export interface EntradaAusencia {
  colaboradorId: string;
  /** Cualquier día de la semana: se ancla al lunes. */
  fecha: ISODate;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
}

function guardarAusencia(
  ctx: Contexto,
  entrada: EntradaAusencia,
  idExistente?: string,
  modificadoEnEsperado?: string | null,
): string {
  const errores: string[] = [];
  if (ctx.db.prepare('SELECT id FROM colaborador WHERE id = ?').get(entrada.colaboradorId) === undefined) {
    errores.push('El colaborador indicado no existe.');
  }
  errores.push(...validarRangoDeFechas(entrada.fecha, null, 'Fecha'));
  for (const [tipo, horas] of Object.entries(entrada.horasPorTipo)) {
    errores.push(...validarHorasPositivas(horas, `Horas de ${tipo}`, false));
  }
  errores.push(...validarHorasPositivas(entrada.horasExtra, 'Horas extra', false));
  const horasCargadas = Object.values(entrada.horasPorTipo).reduce((t, h) => t + Math.max(0, h), 0) + Math.max(0, entrada.horasExtra);
  if (errores.length === 0 && horasCargadas <= 0) {
    errores.push('La ausencia no tiene horas: cargá horas de algún tipo (vacaciones, enfermedad...) o horas extra.');
  }
  exigir(errores);

  const semana = lunesDe(entrada.fecha);
  const momento = ahora();

  const duplicada = ctx.db
    .prepare<[string, string], { id: string }>(
      'SELECT id FROM ausencia WHERE colaborador_id = ? AND semana = ?',
    )
    .get(entrada.colaboradorId, semana);
  if (duplicada !== undefined && duplicada.id !== idExistente) {
    throw new ErrorDeValidacion([
      'Esa persona ya tiene una ausencia cargada en esa semana. Edita la existente en lugar de duplicarla.',
    ]);
  }

  const id = idExistente ?? nuevoId();
  const horasDelAlta = [
    ...Object.entries(entrada.horasPorTipo).filter(([, h]) => h > 0).map(([tipo, h]) => `${tipo} ${h} h`),
    ...(entrada.horasExtra > 0 ? [`horas extra ${entrada.horasExtra} h`] : []),
  ].join(', ');
  let detalleAuditoria = `${nombreDe(ctx.db, 'colaborador', entrada.colaboradorId) ?? '(colaborador)'}: semana ${semana}; ${horasDelAlta}.`;
  if (idExistente === undefined) {
    ctx.db
      .prepare(
        `INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, entrada.colaboradorId, semana, entrada.horasExtra, ctx.usuarioId, momento);
  } else {
    const actual = ctx.db
      .prepare<[string], { colaborador_id: string; semana: string; horas_extra: number }>(
        'SELECT colaborador_id, semana, horas_extra FROM ausencia WHERE id = ?',
      )
      .get(id);
    const detallesAntes = ctx.db
      .prepare<[string], { tipo: string; horas: number }>(
        'SELECT tipo, horas FROM ausencia_detalle WHERE ausencia_id = ?',
      )
      .all(id);

    const resultado = ctx.db
      .prepare(
        `UPDATE ausencia SET colaborador_id = ?, semana = ?, horas_extra = ?,
                             modificado_por = ?, modificado_en = ?
          WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
      )
      .run(
        entrada.colaboradorId,
        semana,
        entrada.horasExtra,
        ctx.usuarioId,
        momento,
        id,
        ...parametrosVersion(modificadoEnEsperado),
      );
    if (resultado.changes === 0) {
      errorDeActualizacionFallida(ctx.db, 'ausencia', id, 'La ausencia no existe.');
    }
    ctx.db.prepare('DELETE FROM ausencia_detalle WHERE ausencia_id = ?').run(id);

    if (actual !== undefined) {
      const tiposAntes = new Map(detallesAntes.map((d) => [d.tipo, d.horas]));
      const tipos = new Set([...tiposAntes.keys(), ...Object.keys(entrada.horasPorTipo)]);
      const camposTipo: CampoCambio[] = [...tipos].map((tipo) => ({
        etiqueta: `Horas de ${tipo}`,
        anterior: tiposAntes.get(tipo) ?? 0,
        nuevo: entrada.horasPorTipo[tipo] ?? 0,
      }));
      const cambios = formatearCambios([
        {
          etiqueta: 'Colaborador',
          anterior: nombreDe(ctx.db, 'colaborador', actual.colaborador_id),
          nuevo: nombreDe(ctx.db, 'colaborador', entrada.colaboradorId),
        },
        { etiqueta: 'Semana', anterior: actual.semana, nuevo: semana },
        { etiqueta: 'Horas extra', anterior: actual.horas_extra, nuevo: entrada.horasExtra },
        ...camposTipo,
      ]);
      if (cambios !== undefined) detalleAuditoria = cambios;
    }
  }

  const asegurarTipo = ctx.db.prepare(
    'INSERT INTO tipo_ausencia (clave, etiqueta, orden) VALUES (?, ?, 99) ON CONFLICT(clave) DO NOTHING',
  );
  const insertarDetalle = ctx.db.prepare(
    'INSERT INTO ausencia_detalle (ausencia_id, tipo, horas) VALUES (?, ?, ?)',
  );
  for (const [tipo, horas] of Object.entries(entrada.horasPorTipo)) {
    if (horas <= 0) continue;
    asegurarTipo.run(tipo, tipo.charAt(0).toUpperCase() + tipo.slice(1));
    insertarDetalle.run(id, tipo, horas);
  }

  registrarAuditoria(ctx.db, {
    entidad: 'ausencia',
    entidadId: id,
    accion: idExistente === undefined ? 'alta' : 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: detalleAuditoria,
  });
  return id;
}

export function crearAusencia(ctx: Contexto, entrada: EntradaAusencia): { id: string } {
  return { id: ctx.db.transaction(() => guardarAusencia(ctx, entrada))() };
}

export function actualizarAusencia(
  ctx: Contexto,
  id: string,
  entrada: EntradaAusencia,
  modificadoEnEsperado?: string | null,
): void {
  const existe = ctx.db.prepare('SELECT id FROM ausencia WHERE id = ?').get(id);
  if (existe === undefined) throw new ErrorDeValidacion(['La ausencia no existe.']);
  ctx.db.transaction(() => guardarAusencia(ctx, entrada, id, modificadoEnEsperado))();
}

/** Carga en lote: la misma ausencia para varias personas en una misma semana (sección 21). */
export function crearAusenciasEnLote(
  ctx: Contexto,
  entrada: { colaboradorIds: string[]; fecha: ISODate; horasPorTipo: Record<string, number>; horasExtra: number },
): { creadas: number; omitidas: string[] } {
  if (entrada.colaboradorIds.length === 0) {
    throw new ErrorDeValidacion(['Hay que elegir al menos un colaborador.']);
  }
  const omitidas: string[] = [];
  let creadas = 0;

  ctx.db.transaction(() => {
    for (const colaboradorId of entrada.colaboradorIds) {
      try {
        guardarAusencia(ctx, {
          colaboradorId,
          fecha: entrada.fecha,
          horasPorTipo: entrada.horasPorTipo,
          horasExtra: entrada.horasExtra,
        });
        creadas += 1;
      } catch (error) {
        if (!(error instanceof ErrorDeValidacion)) throw error;
        const nombre = ctx.db
          .prepare<[string], { nombre: string }>('SELECT nombre FROM colaborador WHERE id = ?')
          .get(colaboradorId)?.nombre;
        omitidas.push(`${nombre ?? colaboradorId}: ${error.errores.join(' ')}`);
      }
    }
  })();

  return { creadas, omitidas };
}

export function borrarAusencia(ctx: Contexto, id: string): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; semana: string }>(
      `SELECT c.nombre AS nombre, a.semana AS semana
         FROM ausencia a JOIN colaborador c ON c.id = a.colaborador_id
        WHERE a.id = ?`,
    )
    .get(id);
  const resultado = ctx.db.prepare('DELETE FROM ausencia WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La ausencia no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'ausencia',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: actual === undefined ? undefined : `${actual.nombre}, semana ${actual.semana}.`,
  });
}

// ---------------------------------------------------------------------------
// Excepciones semanales / feriados
// ---------------------------------------------------------------------------

export interface ExcepcionListada {
  id: string;
  semana: ISODate;
  motivo: string;
  horasADescontar: number;
  modificadoEn: string | null;
}

export function listarExcepciones(db: BaseDatos): ExcepcionListada[] {
  return db
    .prepare<
      [],
      { id: string; semana: string; motivo: string; horas_a_descontar: number; modificado_en: string | null }
    >(
      'SELECT id, semana, motivo, horas_a_descontar, modificado_en FROM excepcion_semanal ORDER BY semana DESC',
    )
    .all()
    .map((f) => ({
      id: f.id,
      semana: f.semana,
      motivo: f.motivo,
      horasADescontar: f.horas_a_descontar,
      modificadoEn: f.modificado_en,
    }));
}

export interface EntradaExcepcion {
  fecha: ISODate;
  motivo: string;
  horasADescontar: number;
}

/**
 * Un feriado se carga sobre un día hábil concreto: si la fecha cae sábado o domingo no
 * es válida (a pedido del usuario). Se ignora en silencio una fecha con formato
 * inválido: `validarRangoDeFechas` ya la reporta, no hace falta duplicar el error.
 */
function validarNoFinDeSemana(fecha: ISODate): string[] {
  try {
    const dia = diaDeSemanaISO(fecha); // 1 = lunes ... 7 = domingo
    if (dia === 6 || dia === 7) {
      return ['La fecha cae sábado o domingo: un feriado tiene que caer en un día hábil.'];
    }
  } catch {
    // fecha invalida: ya la reporta validarRangoDeFechas
  }
  return [];
}

export function crearExcepcion(ctx: Contexto, entrada: EntradaExcepcion): { id: string } {
  const errores = [
    ...validarRangoDeFechas(entrada.fecha, null, 'Fecha'),
    ...validarNoFinDeSemana(entrada.fecha),
    ...validarHorasPositivas(entrada.horasADescontar, 'Horas a descontar', true),
  ];
  if (entrada.motivo.trim() === '') errores.push('El motivo es obligatorio.');
  exigir(errores);

  const id = nuevoId();
  ctx.db
    .prepare(
      `INSERT INTO excepcion_semanal (id, semana, motivo, horas_a_descontar, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, lunesDe(entrada.fecha), entrada.motivo.trim(), entrada.horasADescontar, ctx.usuarioId, ahora());
  registrarAuditoria(ctx.db, {
    entidad: 'excepcion_semanal',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: entrada.motivo.trim(),
  });
  return { id };
}

export function actualizarExcepcion(
  ctx: Contexto,
  id: string,
  entrada: EntradaExcepcion,
  modificadoEnEsperado?: string | null,
): void {
  const errores = [
    ...validarRangoDeFechas(entrada.fecha, null, 'Fecha'),
    ...validarNoFinDeSemana(entrada.fecha),
    ...validarHorasPositivas(entrada.horasADescontar, 'Horas a descontar', true),
  ];
  if (entrada.motivo.trim() === '') errores.push('El motivo es obligatorio.');
  exigir(errores);

  const actual = ctx.db
    .prepare<[string], { semana: string; motivo: string; horas_a_descontar: number }>(
      'SELECT semana, motivo, horas_a_descontar FROM excepcion_semanal WHERE id = ?',
    )
    .get(id);
  const semana = lunesDe(entrada.fecha);
  const resultado = ctx.db
    .prepare(
      `UPDATE excepcion_semanal
          SET semana = ?, motivo = ?, horas_a_descontar = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      semana,
      entrada.motivo.trim(),
      entrada.horasADescontar,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'excepcion_semanal', id, 'La excepción no existe.');
  }
  registrarAuditoria(ctx.db, {
    entidad: 'excepcion_semanal',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : formatearCambios([
            { etiqueta: 'Semana', anterior: actual.semana, nuevo: semana },
            { etiqueta: 'Motivo', anterior: actual.motivo, nuevo: entrada.motivo.trim() },
            { etiqueta: 'Horas a descontar', anterior: actual.horas_a_descontar, nuevo: entrada.horasADescontar },
          ]),
  });
}

export function borrarExcepcion(ctx: Contexto, id: string): void {
  const actual = ctx.db
    .prepare<[string], { motivo: string; semana: string }>(
      'SELECT motivo, semana FROM excepcion_semanal WHERE id = ?',
    )
    .get(id);
  const resultado = ctx.db.prepare('DELETE FROM excepcion_semanal WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La excepción no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'excepcion_semanal',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: actual === undefined ? undefined : `${actual.motivo}, semana ${actual.semana}.`,
  });
}

// ---------------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------------

export interface ProyectoListado {
  id: string;
  nombre: string;
  numeroPresupuesto: string | null;
  clienteId: string | null;
  cliente: string | null;
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horasPresupuestadas: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  fechaFinReal: ISODate | null;
  pesoPrioridad: number | null;
  observaciones: string | null;
  asignaciones: number;
  /** Sección 23: se manda de vuelta al guardar, para detectar si otra persona ya lo cambió. */
  modificadoEn: string | null;
  /** Pausa activa (D32), si la tiene: todavia no se reanudo. */
  pausaActiva: { id: string; desde: ISODate } | null;
  /** Siempre trae al menos una: las areas del proyecto, con las horas y el seguimiento de cada una. */
  areas: AreaDeProyectoListada[];
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
  /** Cotización de la que nació el proyecto (si nació de una conversión): identifica de qué presupuesto viene. */
  cotizacionOrigen: CotizacionDeOrigen | null;
  /** Fecha estimada de fin que calcula el motor (la última si tiene varias áreas; null si no termina). La completa el servidor al armar `/api/datos/todo`, no la base. */
  fechaFinEstimada?: ISODate | null;
}

/** Datos de la cotización convertida que dio origen a un proyecto (se leen de la cotización, no se copian). */
export interface CotizacionDeOrigen {
  id: string;
  nombre: string;
  numeroPresupuesto: string | null;
  idHubspot: string | null;
}

/** Una de las areas de un proyecto. `tramoId` es null cuando el proyecto tiene una sola area. */
export interface AreaDeProyectoListada {
  tramoId: string | null;
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horas: number;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
}

export function listarProyectos(db: BaseDatos): ProyectoListado[] {
  const tramosPorProyecto = new Map<string, AreaDeProyectoListada[]>();
  for (const t of db
    .prepare<
      [],
      {
        id: string;
        proyecto_id: string;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_presupuestadas: number;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
      }
    >(
      `SELECT t.id, t.proyecto_id, t.area_id, a.nombre AS area, t.subarea_id, s.nombre AS subarea,
              t.horas_presupuestadas, t.porcentaje_avance, t.horas_consumidas
         FROM proyecto_area t
         JOIN area a ON a.id = t.area_id
         LEFT JOIN subarea s ON s.id = t.subarea_id
        ORDER BY t.proyecto_id, t.orden, t.id`,
    )
    .all()) {
    const lista = tramosPorProyecto.get(t.proyecto_id) ?? [];
    lista.push({
      tramoId: t.id,
      areaId: t.area_id,
      area: t.area,
      subareaId: t.subarea_id,
      subarea: t.subarea,
      horas: t.horas_presupuestadas,
      porcentajeAvance: t.porcentaje_avance,
      horasConsumidas: t.horas_consumidas,
    });
    tramosPorProyecto.set(t.proyecto_id, lista);
  }
  // Cotización de origen de cada proyecto convertido (la primera por id si, por datos viejos, hubiera más de una).
  const origenPorProyecto = new Map<string, CotizacionDeOrigen>();
  for (const c of db
    .prepare<
      [],
      { id: string; nombre: string; numero_presupuesto: string | null; id_hubspot: string | null; proyecto_id: string }
    >(
      `SELECT id, nombre, numero_presupuesto, id_hubspot, proyecto_convertido_id AS proyecto_id
         FROM cotizacion WHERE proyecto_convertido_id IS NOT NULL ORDER BY id DESC`,
    )
    .all()) {
    origenPorProyecto.set(c.proyecto_id, {
      id: c.id,
      nombre: c.nombre,
      numeroPresupuesto: c.numero_presupuesto,
      idHubspot: c.id_hubspot,
    });
  }
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        numero_presupuesto: string | null;
        cliente_id: string | null;
        cliente: string | null;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        fecha_fin_real: string | null;
        peso_prioridad: number | null;
        observaciones: string | null;
        asignaciones: number;
        modificado_en: string | null;
        pausa_activa_id: string | null;
        pausa_activa_desde: string | null;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
      }
    >(
      `SELECT p.id, p.nombre, p.numero_presupuesto, p.cliente_id, cl.nombre AS cliente,
              p.area_id, a.nombre AS area, p.subarea_id, s.nombre AS subarea,
              p.horas_totales, p.fecha_inicio, p.fecha_deadline, p.fecha_fin_real, p.peso_prioridad,
              p.observaciones, p.modificado_en, p.porcentaje_avance, p.horas_consumidas,
              (SELECT COUNT(*) FROM asignacion x WHERE x.proyecto_id = p.id) AS asignaciones,
              pa.id AS pausa_activa_id, pa.fecha_desde AS pausa_activa_desde
         FROM proyecto p
         JOIN area a ON a.id = p.area_id
         LEFT JOIN subarea s ON s.id = p.subarea_id
         LEFT JOIN cliente cl ON cl.id = p.cliente_id
         LEFT JOIN proyecto_pausa pa ON pa.proyecto_id = p.id AND pa.fecha_hasta IS NULL
        ORDER BY p.fecha_inicio DESC, p.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
      clienteId: f.cliente_id,
      cliente: f.cliente,
      areaId: f.area_id,
      area: f.area,
      subareaId: f.subarea_id,
      subarea: f.subarea,
      horasPresupuestadas: f.horas_totales,
      fechaInicio: f.fecha_inicio,
      fechaDeadline: f.fecha_deadline,
      fechaFinReal: f.fecha_fin_real,
      pesoPrioridad: f.peso_prioridad,
      observaciones: f.observaciones,
      asignaciones: f.asignaciones,
      modificadoEn: f.modificado_en,
      pausaActiva:
        f.pausa_activa_id === null ? null : { id: f.pausa_activa_id, desde: f.pausa_activa_desde! },
      porcentajeAvance: f.porcentaje_avance,
      horasConsumidas: f.horas_consumidas,
      cotizacionOrigen: origenPorProyecto.get(f.id) ?? null,
      areas: tramosPorProyecto.get(f.id) ?? [
        {
          tramoId: null,
          areaId: f.area_id,
          area: f.area,
          subareaId: f.subarea_id,
          subarea: f.subarea,
          horas: f.horas_totales,
          porcentajeAvance: f.porcentaje_avance,
          horasConsumidas: f.horas_consumidas,
        },
      ],
    }));
}

export interface EntradaProyecto {
  nombre: string;
  numeroPresupuesto: string | null;
  clienteId: string | null;
  areaId: string;
  subareaId: string | null;
  horasPresupuestadas: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  fechaFinReal: ISODate | null;
  pesoPrioridad: number | null;
  observaciones: string | null;
  /**
   * Con 2 o mas areas, el proyecto reparte sus horas entre ellas (tienen que sumar
   * `horasPresupuestadas`) y cada una cubre su parte con la capacidad de SU area.
   * Sin esto, o con una sola, es un proyecto de una area (`areaId` / `subareaId`).
   * Al editar un proyecto que ya tiene varias, si no se manda se conservan las que tiene.
   */
  areas?: AreaEntrada[];
  /**
   * Solo al reabrir un proyecto (fecha de fin real que pasa a vacía): si es `true`, las asignaciones que terminaron
   * al cerrarlo vuelven a como estaban (D61). Si no, quedan como están.
   */
  reabrirAsignaciones?: boolean;
}

/**
 * Con varias areas, el area del proyecto es la primera; sin `areas` en una edicion de un
 * proyecto que ya tiene varias, se conservan las que tiene (y su suma manda sobre las horas).
 */
function conAreasNormalizadas(db: BaseDatos, entrada: EntradaProyecto, id?: string): EntradaProyecto {
  let areas = entrada.areas;
  let horas = entrada.horasPresupuestadas;
  if (areas === undefined && id !== undefined) {
    const actuales = leerAreasDeProyecto(db, id);
    if (actuales.length >= 2) {
      areas = actuales.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas }));
      horas = areas.reduce((s, a) => s + a.horas, 0);
    }
  }
  if (!tieneVariasAreas(areas)) return { ...entrada, areas: areas?.length === 1 ? areas : undefined };
  const lista = areas ?? [];
  return { ...entrada, areas: [...lista], areaId: lista[0]!.areaId, subareaId: lista[0]!.subareaId, horasPresupuestadas: horas };
}

function validarProyecto(db: BaseDatos, entradaCruda: EntradaProyecto, idExistente?: string): void {
  const entrada = conAreasNormalizadas(db, entradaCruda, idExistente);
  const errores: string[] = [];
  const nombre = entrada.nombre.trim();
  if (nombre === '') errores.push('El nombre del proyecto es obligatorio.');

  const duplicado = buscarNombreRepetido(db, 'proyecto', nombre, idExistente);
  if (duplicado !== undefined && duplicado.id !== idExistente) {
    errores.push(`Ya existe un proyecto llamado "${nombre}".`);
  }
  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El área indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subárea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subárea no pertenece al área elegida.');
  }
  if (entrada.clienteId !== null && db.prepare('SELECT id FROM cliente WHERE id = ?').get(entrada.clienteId) === undefined) {
    errores.push('El cliente indicado no existe en el maestro.');
  }
  errores.push(...validarHorasPositivas(entrada.horasPresupuestadas, 'Horas presupuestadas', true));
  if (tieneVariasAreas(entrada.areas)) {
    errores.push(...validarAreas(db, entrada.areas ?? [], entrada.horasPresupuestadas, 'horas presupuestadas del proyecto'));
  }
  if (idExistente !== undefined) {
    // También al volver a una sola área: las personas que representaban otra no pueden quedar sin aviso.
    const quedan = tieneVariasAreas(entrada.areas)
      ? (entrada.areas ?? [])
      : [{ areaId: entrada.areaId, subareaId: entrada.subareaId, horas: entrada.horasPresupuestadas }];
    errores.push(...areasConAsignacionesQueNoSePuedenSacar(db, idExistente, quedan));
  }
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaDeadline, 'Fecha de inicio', 'Fecha límite'),
  );
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaFinReal, 'Fecha de inicio', 'Fecha de fin real'),
  );
  if (entrada.pesoPrioridad !== null) {
    errores.push(...validarHorasPositivas(entrada.pesoPrioridad, 'Peso de prioridad', false));
  }
  exigir(errores);
}

/** "Diseño (600 h) + Simulacion / FEM (400 h)": para la auditoria. */
function textoDeAreas(db: BaseDatos, areas: readonly AreaEntrada[], conHoras = true): string {
  return areas
    .map((a) => {
      const sub = a.subareaId === null ? '' : ` / ${nombreDe(db, 'subarea', a.subareaId) ?? '?'}`;
      return `${nombreDe(db, 'area', a.areaId) ?? '?'}${sub}${conHoras ? ` (${a.horas} h)` : ''}`;
    })
    .join(' + ');
}

export function crearProyecto(ctx: Contexto, entradaCruda: EntradaProyecto): { id: string } {
  validarProyecto(ctx.db, entradaCruda);
  const entrada = conAreasNormalizadas(ctx.db, entradaCruda);
  const id = nuevoId();
  ctx.db.transaction(() => {
  ctx.db
    .prepare(
      `INSERT INTO proyecto
         (id, nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          fecha_fin_real, peso_prioridad, observaciones, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.clienteId,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasPresupuestadas,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.fechaFinReal,
      entrada.pesoPrioridad,
      entrada.observaciones,
      ctx.usuarioId,
      ahora(),
    );
  if (tieneVariasAreas(entrada.areas)) {
    guardarAreasDeProyecto(ctx.db, id, entrada.areas ?? [], {
      areaId: entrada.areaId,
      subareaId: entrada.subareaId,
      porcentajeAvance: null,
      horasConsumidas: null,
    });
  }
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: tieneVariasAreas(entrada.areas)
      ? `${entrada.nombre.trim()} (áreas: ${textoDeAreas(ctx.db, entrada.areas ?? [])})`
      : entrada.nombre.trim(),
  });
  })();
  return { id };
}

export function actualizarProyecto(
  ctx: Contexto,
  id: string,
  entradaCruda: EntradaProyecto,
  modificadoEnEsperado?: string | null,
): void {
  validarProyecto(ctx.db, entradaCruda, id);
  // D32: un proyecto no puede estar cerrado y pausado a la vez (igual que en `cerrarProyecto`).
  if (entradaCruda.fechaFinReal !== null && entradaCruda.fechaFinReal !== undefined) {
    const pausaAbierta = ctx.db
      .prepare<[string], { id: string }>('SELECT id FROM proyecto_pausa WHERE proyecto_id = ? AND fecha_hasta IS NULL')
      .get(id);
    if (pausaAbierta !== undefined) throw new ErrorDeValidacion(['El proyecto está pausado: reanudalo antes de cerrarlo.']);
  }
  const entrada = conAreasNormalizadas(ctx.db, entradaCruda, id);
  const areasAntes = leerAreasDeProyecto(ctx.db, id).map((a) => ({
    areaId: a.areaId,
    subareaId: a.subareaId,
    horas: a.horas,
  }));
  ctx.db.transaction(() => actualizarProyectoValidado(ctx, id, entrada, modificadoEnEsperado, areasAntes))();
}

function actualizarProyectoValidado(
  ctx: Contexto,
  id: string,
  entrada: EntradaProyecto,
  modificadoEnEsperado: string | null | undefined,
  areasAntes: readonly AreaEntrada[],
): void {
  const actual = ctx.db
    .prepare<
      [string],
      {
        nombre: string;
        numero_presupuesto: string | null;
        cliente_id: string | null;
        area_id: string;
        subarea_id: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        fecha_fin_real: string | null;
        peso_prioridad: number | null;
        observaciones: string | null;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
      }
    >(
      `SELECT nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales, fecha_inicio,
              fecha_deadline, fecha_fin_real, peso_prioridad, observaciones, porcentaje_avance, horas_consumidas
         FROM proyecto WHERE id = ?`,
    )
    .get(id);
  // El total de antes se lee antes de guardar nada: con una sola área sus horas viven en el propio proyecto.
  const totalAntes = totalDelProyecto(ctx.db, id);
  const resultado = ctx.db
    .prepare(
      `UPDATE proyecto
          SET nombre = ?, numero_presupuesto = ?, cliente_id = ?, area_id = ?, subarea_id = ?, horas_totales = ?,
              fecha_inicio = ?, fecha_deadline = ?, fecha_fin_real = ?, peso_prioridad = ?, observaciones = ?,
              modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.clienteId,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasPresupuestadas,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.fechaFinReal,
      entrada.pesoPrioridad,
      entrada.observaciones,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'proyecto', id, 'El proyecto no existe.');
  }
  // Se completó o cambió la fecha de fin real: las asignaciones que siguen abiertas terminan ese día.
  if (actual !== undefined && entrada.fechaFinReal !== null && actual.fecha_fin_real !== entrada.fechaFinReal) {
    cerrarAsignacionesDeProyecto(ctx, id, entrada.nombre.trim(), entrada.fechaFinReal);
  }
  if (actual !== undefined && actual.fecha_fin_real !== null && entrada.fechaFinReal === null && entrada.reabrirAsignaciones === true) {
    reabrirAsignacionesDeProyecto(ctx, id, entrada.nombre.trim(), actual.fecha_fin_real);
  }
  if (actual !== undefined) {
    // Con una sola area se pasa esa (la que queda), para que conserve su avance y sus horas consumidas.
    const quedan = tieneVariasAreas(entrada.areas)
      ? (entrada.areas ?? [])
      : [{ areaId: entrada.areaId, subareaId: entrada.subareaId, horas: entrada.horasPresupuestadas }];
    guardarAreasDeProyecto(ctx.db, id, quedan, {
      areaId: actual.area_id,
      subareaId: actual.subarea_id,
      porcentajeAvance: actual.porcentaje_avance,
      horasConsumidas: actual.horas_consumidas,
    });
    pasarHorasFijasAPorcentaje(ctx, id, entrada.nombre.trim(), totalAntes, totalDelProyecto(ctx.db, id));
  }
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : formatearCambios([
            { etiqueta: 'Nombre', anterior: actual.nombre, nuevo: entrada.nombre.trim() },
            {
              etiqueta: 'Áreas',
              anterior:
                areasAntes.length >= 2
                  ? textoDeAreas(ctx.db, areasAntes)
                  : textoDeAreas(ctx.db, [{ areaId: actual.area_id, subareaId: actual.subarea_id, horas: actual.horas_totales }], false),
              nuevo: tieneVariasAreas(entrada.areas)
                ? textoDeAreas(ctx.db, entrada.areas ?? [])
                : textoDeAreas(ctx.db, [{ areaId: entrada.areaId, subareaId: entrada.subareaId, horas: entrada.horasPresupuestadas }], false),
            },
            { etiqueta: 'N° presupuesto', anterior: actual.numero_presupuesto, nuevo: entrada.numeroPresupuesto },
            {
              etiqueta: 'Cliente',
              anterior: nombreDe(ctx.db, 'cliente', actual.cliente_id),
              nuevo: nombreDe(ctx.db, 'cliente', entrada.clienteId),
            },
            {
              etiqueta: 'Área',
              anterior: nombreDe(ctx.db, 'area', actual.area_id),
              nuevo: nombreDe(ctx.db, 'area', entrada.areaId),
            },
            {
              etiqueta: 'Subárea',
              anterior: nombreDe(ctx.db, 'subarea', actual.subarea_id),
              nuevo: nombreDe(ctx.db, 'subarea', entrada.subareaId),
            },
            { etiqueta: 'Horas presupuestadas', anterior: actual.horas_totales, nuevo: entrada.horasPresupuestadas },
            { etiqueta: 'Fecha de inicio', anterior: actual.fecha_inicio, nuevo: entrada.fechaInicio },
            { etiqueta: 'Fecha límite', anterior: actual.fecha_deadline, nuevo: entrada.fechaDeadline },
            { etiqueta: 'Fecha de fin real', anterior: actual.fecha_fin_real, nuevo: entrada.fechaFinReal },
            { etiqueta: 'Peso de prioridad', anterior: actual.peso_prioridad, nuevo: entrada.pesoPrioridad },
            { etiqueta: 'Observaciones', anterior: actual.observaciones, nuevo: entrada.observaciones },
          ]),
  });
}

export interface CambiosSeguimientoProyecto {
  porcentajeAvance?: number | null;
  horasConsumidas?: number | null;
  /** Presupuesto fijo del proyecto (columna `horas_totales`): no admite null/0, a diferencia
   *  de los otros dos campos de este mismo endpoint. */
  horasPresupuestadas?: number;
  fechaDeadline?: ISODate | null;
  /** Hs a facturar solicitadas por areas de servicio, en % (columna "Facturacion"). */
  porcentajeFacturacion?: number | null;
  /**
   * Solo en proyectos con varias areas: el area (tramo) cuyo avance, horas consumidas u
   * horas presupuestadas se cambian. Sin esto el cambio es sobre el proyecto entero:
   * el avance se aplica igual a todas las areas, las horas consumidas se reparten segun la
   * parte del presupuesto de cada una, y las horas presupuestadas se escalan en proporcion.
   */
  tramoId?: string;
}

/**
 * Edición puntual desde Detalle por proyecto (doble click): seguimiento manual de
 * avance (independiente de las asignaciones, D18), además de horas presupuestadas,
 * fecha límite y facturación — separada a propósito del formulario completo de
 * `actualizarProyecto` para no tener que abrirlo por un cambio rápido de un solo campo.
 */
export function actualizarSeguimientoProyecto(
  ctx: Contexto,
  id: string,
  cambios: CambiosSeguimientoProyecto,
): void {
  const actual = ctx.db
    .prepare<
      [string],
      {
        fecha_inicio: string;
        horas_totales: number;
        fecha_deadline: string | null;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
        porcentaje_facturacion: number | null;
        facturacion_modificado_en: string | null;
      }
    >(
      `SELECT fecha_inicio, horas_totales, fecha_deadline, porcentaje_avance, horas_consumidas,
              porcentaje_facturacion, facturacion_modificado_en
         FROM proyecto WHERE id = ?`,
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);

  const tramos = leerAreasDeProyecto(ctx.db, id);
  if (tramos.length >= 2) {
    actualizarSeguimientoMultiarea(ctx, id, cambios, actual, tramos);
    return;
  }
  if (cambios.tramoId !== undefined) {
    throw new ErrorDeValidacion(['Este proyecto tiene una sola área: no hay un área puntual que editar.']);
  }

  const porcentajeAvance =
    cambios.porcentajeAvance !== undefined ? cambios.porcentajeAvance : actual.porcentaje_avance;
  const horasConsumidas =
    cambios.horasConsumidas !== undefined ? cambios.horasConsumidas : actual.horas_consumidas;
  const horasPresupuestadas =
    cambios.horasPresupuestadas !== undefined ? cambios.horasPresupuestadas : actual.horas_totales;
  const fechaDeadline =
    cambios.fechaDeadline !== undefined ? cambios.fechaDeadline : actual.fecha_deadline;
  const porcentajeFacturacion =
    cambios.porcentajeFacturacion !== undefined ? cambios.porcentajeFacturacion : actual.porcentaje_facturacion;

  const errores = [
    ...validarHorasPositivas(horasConsumidas, 'Horas consumidas', false),
    ...validarHorasPositivas(horasPresupuestadas, 'Horas presupuestadas', true),
    ...validarRangoDeFechas(actual.fecha_inicio, fechaDeadline, 'Fecha de inicio', 'Fecha límite'),
  ];
  if (porcentajeAvance !== null && (porcentajeAvance < 0 || porcentajeAvance > 100)) {
    errores.push('El porcentaje de avance va de 0 a 100.');
  }
  if (porcentajeFacturacion !== null && (porcentajeFacturacion < 0 || porcentajeFacturacion > 100)) {
    errores.push('El porcentaje de facturación va de 0 a 100.');
  }
  exigir(errores);

  // El "modificado" de facturacion es propio (para poder marcar "cambio esta semana" en
  // la UI, sección 20.2): solo se toca cuando el valor de facturacion en si cambia, no
  // en cada guardado del formulario de seguimiento (que puede tocar otros campos).
  const facturacionCambio = porcentajeFacturacion !== actual.porcentaje_facturacion;
  const facturacionModificadoEn = facturacionCambio ? ahora() : actual.facturacion_modificado_en;

  ctx.db
    .prepare(
      `UPDATE proyecto
          SET porcentaje_avance = ?, horas_consumidas = ?, horas_totales = ?, fecha_deadline = ?,
              porcentaje_facturacion = ?, facturacion_modificado_en = ?,
              modificado_por = ?, modificado_en = ?
        WHERE id = ?`,
    )
    .run(
      porcentajeAvance,
      horasConsumidas,
      horasPresupuestadas,
      fechaDeadline,
      porcentajeFacturacion,
      facturacionModificadoEn,
      ctx.usuarioId,
      ahora(),
      id,
    );

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: formatearCambios([
      { etiqueta: 'Horas presupuestadas', anterior: actual.horas_totales, nuevo: horasPresupuestadas },
      { etiqueta: 'Fecha límite', anterior: actual.fecha_deadline, nuevo: fechaDeadline },
      { etiqueta: '% avance', anterior: actual.porcentaje_avance, nuevo: porcentajeAvance },
      { etiqueta: 'Horas consumidas', anterior: actual.horas_consumidas, nuevo: horasConsumidas },
      { etiqueta: 'Facturación', anterior: actual.porcentaje_facturacion, nuevo: porcentajeFacturacion },
    ]),
  });
}

/**
 * Seguimiento de un proyecto con varias areas. El avance y las horas consumidas viven en
 * cada area; la deadline y la facturacion siguen siendo del proyecto.
 */
function actualizarSeguimientoMultiarea(
  ctx: Contexto,
  id: string,
  cambios: CambiosSeguimientoProyecto,
  actual: {
    fecha_inicio: string;
    horas_totales: number;
    fecha_deadline: string | null;
    porcentaje_facturacion: number | null;
    facturacion_modificado_en: string | null;
  },
  tramos: ReturnType<typeof leerAreasDeProyecto>,
): void {
  const objetivo = cambios.tramoId === undefined ? undefined : tramos.find((t) => t.id === cambios.tramoId);
  if (cambios.tramoId !== undefined && objetivo === undefined) {
    throw new ErrorDeValidacion(['Esa área no pertenece al proyecto.']);
  }
  const afectadas = objetivo === undefined ? tramos : [objetivo];
  const totalPresupuesto = tramos.reduce((s, t) => s + t.horas, 0);
  const totalAfectadas = afectadas.reduce((s, t) => s + t.horas, 0);

  const fechaDeadline = cambios.fechaDeadline !== undefined ? cambios.fechaDeadline : actual.fecha_deadline;
  const porcentajeFacturacion =
    cambios.porcentajeFacturacion !== undefined ? cambios.porcentajeFacturacion : actual.porcentaje_facturacion;

  const errores = [
    ...validarRangoDeFechas(actual.fecha_inicio, fechaDeadline, 'Fecha de inicio', 'Fecha límite'),
  ];
  if (cambios.horasConsumidas !== undefined) {
    errores.push(...validarHorasPositivas(cambios.horasConsumidas, 'Horas consumidas', false));
  }
  if (cambios.horasPresupuestadas !== undefined) {
    errores.push(...validarHorasPositivas(cambios.horasPresupuestadas, 'Horas presupuestadas', true));
  }
  if (cambios.porcentajeAvance !== undefined && cambios.porcentajeAvance !== null) {
    if (cambios.porcentajeAvance < 0 || cambios.porcentajeAvance > 100) errores.push('El porcentaje de avance va de 0 a 100.');
  }
  if (porcentajeFacturacion !== null && (porcentajeFacturacion < 0 || porcentajeFacturacion > 100)) {
    errores.push('El porcentaje de facturación va de 0 a 100.');
  }
  exigir(errores);

  // Horas presupuestadas: de un area puntual, o del proyecto entero escaladas en proporcion
  // (la ultima absorbe el redondeo para que la suma sea exactamente la pedida).
  const nuevasHoras = new Map<string, number>(tramos.map((t) => [t.id, t.horas]));
  if (cambios.horasPresupuestadas !== undefined) {
    if (objetivo !== undefined) {
      nuevasHoras.set(objetivo.id, cambios.horasPresupuestadas);
    } else {
      let acumulado = 0;
      tramos.forEach((t, i) => {
        const horas =
          i === tramos.length - 1
            ? cambios.horasPresupuestadas! - acumulado
            : Math.round(((t.horas * cambios.horasPresupuestadas!) / totalPresupuesto) * 100) / 100;
        acumulado += horas;
        nuevasHoras.set(t.id, horas);
      });
    }
  }
  const nuevoTotal = [...nuevasHoras.values()].reduce((s, h) => s + h, 0);
  if ([...nuevasHoras.values()].some((h) => h <= 0)) {
    throw new ErrorDeValidacion(['Con ese valor, alguna área quedaría sin horas: ajustalo.']);
  }

  const facturacionCambio = porcentajeFacturacion !== actual.porcentaje_facturacion;
  const facturacionModificadoEn = facturacionCambio ? ahora() : actual.facturacion_modificado_en;
  const lineas: Array<{ etiqueta: string; anterior: unknown; nuevo: unknown }> = [];

  ctx.db.transaction(() => {
    for (const t of tramos) {
      const horas = nuevasHoras.get(t.id)!;
      const esAfectada = afectadas.some((a) => a.id === t.id);
      let avance = t.porcentajeAvance;
      let consumidas = t.horasConsumidas;
      if (esAfectada && cambios.porcentajeAvance !== undefined) avance = cambios.porcentajeAvance;
      if (esAfectada && cambios.horasConsumidas !== undefined) {
        // Del proyecto entero: se reparte segun la parte del presupuesto de cada area.
        consumidas =
          cambios.horasConsumidas === null
            ? null
            : objetivo !== undefined
              ? cambios.horasConsumidas
              : Math.round(((cambios.horasConsumidas * t.horas) / totalAfectadas) * 100) / 100;
      }
      ctx.db
        .prepare('UPDATE proyecto_area SET horas_presupuestadas = ?, porcentaje_avance = ?, horas_consumidas = ? WHERE id = ?')
        .run(horas, avance, consumidas, t.id);
      const area = nombreDe(ctx.db, 'area', t.areaId) ?? '?';
      if (avance !== t.porcentajeAvance) lineas.push({ etiqueta: `% avance (${area})`, anterior: t.porcentajeAvance, nuevo: avance });
      if (consumidas !== t.horasConsumidas) lineas.push({ etiqueta: `Horas consumidas (${area})`, anterior: t.horasConsumidas, nuevo: consumidas });
      if (horas !== t.horas) lineas.push({ etiqueta: `Horas presupuestadas (${area})`, anterior: t.horas, nuevo: horas });
    }
    ctx.db
      .prepare(
        `UPDATE proyecto
            SET horas_totales = ?, fecha_deadline = ?, porcentaje_facturacion = ?, facturacion_modificado_en = ?,
                modificado_por = ?, modificado_en = ?
          WHERE id = ?`,
      )
      .run(nuevoTotal, fechaDeadline, porcentajeFacturacion, facturacionModificadoEn, ctx.usuarioId, ahora(), id);
    if (fechaDeadline !== actual.fecha_deadline) {
      lineas.push({ etiqueta: 'Fecha límite', anterior: actual.fecha_deadline, nuevo: fechaDeadline });
    }
    if (facturacionCambio) {
      lineas.push({ etiqueta: 'Facturación', anterior: actual.porcentaje_facturacion, nuevo: porcentajeFacturacion });
    }
    registrarAuditoria(ctx.db, {
      entidad: 'proyecto',
      entidadId: id,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle: formatearCambios(lineas) === undefined
        ? undefined
        : (objetivo === undefined ? 'Edición del proyecto entero (todas las áreas). ' : '') + formatearCambios(lineas),
    });
  })();
}

/**
 * Al cerrar un proyecto (pedido del usuario, 2026-12-22), sus asignaciones que siguen abiertas o que terminan después
 * de la fecha de fin real pasan a terminar ese día. Las que empiezan después del cierre no se tocan (no se pueden
 * terminar antes de empezar: supuesto a confirmar). El motor ya recortaba la vigencia por el fin real, así que no
 * cambia ningún cálculo; cada asignación cerrada deja su rastro en Auditoría. Devuelve cuántas cerró.
 *
 * Las cargadas en HORAS (o como % del proyecto, que son horas) no se tocan (D65): su porcentaje sale de convertir esas
 * horas sobre su ventana declarada, y si el cierre le pusiera fecha "hasta" a una que no tenía (o la acortara) cambiaría
 * ese porcentaje hacia atrás y movería a los demás proyectos en curso con datos que no son reales. Quedan como estaban
 * (la "foto") y el motor las corta igual en el fin real del proyecto.
 */
function cerrarAsignacionesDeProyecto(ctx: Contexto, proyectoId: string, nombreProyecto: string, fechaFinReal: ISODate): number {
  const filas = ctx.db
    .prepare<[string, string, string], { id: string; colaborador_id: string; fecha_hasta: string | null }>(
      `SELECT id, colaborador_id, fecha_hasta FROM asignacion
        WHERE proyecto_id = ? AND fecha_desde <= ? AND (fecha_hasta IS NULL OR fecha_hasta > ?)
          AND NOT (modo = 'horas' OR (porcentaje_sobre = 'proyecto' AND peso_dedicacion IS NOT NULL))`,
    )
    .all(proyectoId, fechaFinReal, fechaFinReal);
  const momento = ahora();
  for (const f of filas) {
    ctx.db
      .prepare('UPDATE asignacion SET fecha_hasta = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
      .run(fechaFinReal, ctx.usuarioId, momento, f.id);
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: f.id,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle:
        `${nombreDe(ctx.db, 'colaborador', f.colaborador_id) ?? '(colaborador desconocido)'} -> ${nombreProyecto}: ` +
        `terminó al cerrarse el proyecto (fecha hasta: ${f.fecha_hasta ?? 'sin fecha'} → ${fechaFinReal}).`,
    });
  }
  return filas.length;
}

/**
 * Reabrir un proyecto con "reabrir también las asignaciones" (D61): cada asignación que terminó al cerrarse el proyecto
 * (lo dice su última fila de Auditoría) recupera la fecha "hasta" que tenía antes. Las que no se cerraron por el cierre,
 * o que se editaron después, no se tocan. Devuelve cuántas reabrió.
 */
function reabrirAsignacionesDeProyecto(ctx: Contexto, proyectoId: string, nombreProyecto: string, finRealAnterior: ISODate): number {
  const filas = ctx.db
    .prepare<[string, string], { id: string; colaborador_id: string }>(
      'SELECT id, colaborador_id FROM asignacion WHERE proyecto_id = ? AND fecha_hasta = ?',
    )
    .all(proyectoId, finRealAnterior);
  let reabiertas = 0;
  for (const f of filas) {
    const cierre = ctx.db
      .prepare<[string], { detalle: string | null }>(
        `SELECT detalle FROM auditoria WHERE entidad = 'asignacion' AND entidad_id = ?
            AND detalle LIKE '%terminó al cerrarse el proyecto%' ORDER BY id DESC LIMIT 1`,
      )
      .get(f.id);
    const m = /fecha hasta: (.+?) → (\d{4}-\d{2}-\d{2})\)/.exec(cierre?.detalle ?? '');
    if (m === null || m[2] !== finRealAnterior) continue;
    const anterior = m[1] === 'sin fecha' ? null : m[1]!;
    ctx.db
      .prepare('UPDATE asignacion SET fecha_hasta = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
      .run(anterior, ctx.usuarioId, ahora(), f.id);
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: f.id,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle:
        `${nombreDe(ctx.db, 'colaborador', f.colaborador_id) ?? '(colaborador desconocido)'} -> ${nombreProyecto}: ` +
        `se reabrió con el proyecto (fecha hasta: ${finRealAnterior} → ${anterior ?? 'sin fecha'}).`,
    });
    reabiertas++;
  }
  return reabiertas;
}

/** Horas totales del proyecto como las usa el motor: por área, su proyección si tiene avance y consumidas, o su presupuesto. */
function totalDelProyecto(db: BaseDatos, proyectoId: string): number {
  const areas = leerAreasDeProyecto(db, proyectoId);
  if (areas.length > 0) {
    return totalEfectivoDeAreas(
      areas.map((a) => ({ horas: a.horas, porcentajeAvance: a.porcentajeAvance, horasConsumidas: a.horasConsumidas })),
    );
  }
  // Con una sola área el proyecto no tiene filas de áreas: sus horas y su avance están en el propio proyecto.
  const p = db
    .prepare<[string], { horas_totales: number; porcentaje_avance: number | null; horas_consumidas: number | null }>(
      "SELECT horas_totales, porcentaje_avance, horas_consumidas FROM proyecto WHERE id = ?",
    )
    .get(proyectoId);
  return p === undefined
    ? 0
    : totalEfectivoDeAreas([{ horas: p.horas_totales, porcentajeAvance: p.porcentaje_avance, horasConsumidas: p.horas_consumidas }]);
}

/**
 * Cambió el total de horas del proyecto (D65): lo que estaba en horas fijas de las asignaciones (horas de la persona o
 * su parte del proyecto) pasa a porcentaje del proyecto calculado con el total de ANTES, así el reparto no se mueve en
 * ese momento y de ahí en adelante se adapta solo al total nuevo. Cada asignación tocada deja su rastro en Auditoría.
 */
function pasarHorasFijasAPorcentaje(
  ctx: Contexto,
  proyectoId: string,
  nombreProyecto: string,
  totalAntes: number,
  totalDespues: number,
): void {
  const filas = ctx.db
    .prepare<
      [string],
      {
        id: string;
        colaborador_id: string;
        modo: 'porcentaje' | 'horas';
        porcentaje_sobre: 'persona' | 'proyecto';
        peso_dedicacion: number | null;
        horas_asignadas: number | null;
        tope_porcentaje_proyecto: number | null;
        tope_horas_proyecto: number | null;
      }
    >(
      `SELECT id, colaborador_id, modo, porcentaje_sobre, peso_dedicacion, horas_asignadas,
              tope_porcentaje_proyecto, tope_horas_proyecto
         FROM asignacion WHERE proyecto_id = ?`,
    )
    .all(proyectoId);
  const cambios = cambiosPorCambioDeHoras(
    filas.map((f) => ({
      id: f.id,
      modo: f.modo,
      porcentajeSobre: f.porcentaje_sobre,
      pesoDedicacion: f.peso_dedicacion,
      horasAsignadas: f.horas_asignadas,
      topePorcentajeProyecto: f.tope_porcentaje_proyecto,
      topeHorasProyecto: f.tope_horas_proyecto,
    })),
    totalAntes,
    totalDespues,
  );
  const momento = ahora();
  const redondeo = (n: number): string => String(Math.round(n * 100) / 100);
  for (const c of cambios) {
    const fila = filas.find((f) => f.id === c.asignacionId)!;
    if (c.nuevaCarga !== null) {
      ctx.db
        .prepare(
          `UPDATE asignacion SET modo = ?, porcentaje_sobre = ?, peso_dedicacion = ?, horas_asignadas = ?,
                  tope_porcentaje_proyecto = ?, tope_horas_proyecto = ?, modificado_por = ?, modificado_en = ?
            WHERE id = ?`,
        )
        .run(
          c.nuevaCarga.modo,
          c.nuevaCarga.porcentajeSobre,
          c.nuevaCarga.pesoDedicacion,
          c.nuevaCarga.horasAsignadas,
          c.nuevaCarga.topePorcentajeProyecto,
          c.nuevaCarga.topeHorasProyecto,
          ctx.usuarioId,
          momento,
          c.asignacionId,
        );
    }
    const partes = [
      c.horasPersona === null ? null : `horas de la persona: ${redondeo(c.horasPersona.antes)} h → ${redondeo(c.horasPersona.despues)} h`,
      c.parteDelProyecto === null ? null : `parte del proyecto: ${redondeo(c.parteDelProyecto.antes)} h → ${redondeo(c.parteDelProyecto.despues)} h`,
    ].filter((x): x is string => x !== null);
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: c.asignacionId,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle:
        `${nombreDe(ctx.db, 'colaborador', fila.colaborador_id) ?? '(colaborador desconocido)'} -> ${nombreProyecto}: ` +
        `cambiaron las horas del proyecto (${redondeo(totalAntes)} h → ${redondeo(totalDespues)} h); ${partes.join(', ')}` +
        (c.nuevaCarga === null ? '.' : ' (lo cargado en horas pasó a porcentaje del proyecto).'),
    });
  }
}

/** Cierre del proyecto: se completa la fecha de fin real (sección 21). */
export function cerrarProyecto(ctx: Contexto, id: string, fechaFinReal: ISODate): void {
  ctx.db.transaction(() => cerrarProyectoEnTransaccion(ctx, id, fechaFinReal))();
}

function cerrarProyectoEnTransaccion(ctx: Contexto, id: string, fechaFinReal: ISODate): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_inicio: string }>(
      'SELECT nombre, fecha_inicio FROM proyecto WHERE id = ?',
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);
  const pausaAbierta = ctx.db
    .prepare<[string], { id: string }>(
      'SELECT id FROM proyecto_pausa WHERE proyecto_id = ? AND fecha_hasta IS NULL',
    )
    .get(id);
  if (pausaAbierta !== undefined) {
    throw new ErrorDeValidacion(['El proyecto está pausado: reanudalo antes de cerrarlo.']);
  }
  exigir(
    validarRangoDeFechas(actual.fecha_inicio, fechaFinReal, 'Fecha de inicio', 'Fecha de fin real'),
  );
  ctx.db
    .prepare('UPDATE proyecto SET fecha_fin_real = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(fechaFinReal, ctx.usuarioId, ahora(), id);
  const cerradas = cerrarAsignacionesDeProyecto(ctx, id, actual.nombre, fechaFinReal);
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      `${actual.nombre} cerrado el ${fechaFinReal}.` +
      (cerradas > 0 ? ` Terminaron ese día ${cerradas} asignación${cerradas === 1 ? '' : 'es'}.` : ''),
  });
}

/**
 * Pausa el proyecto (D32): deja de consumir capacidad ni contar atraso desde
 * `fechaDesde`, como si estuviera terminado. Tambien limpia la fecha limite: mientras
 * este pausado no se sabe cuando retoma, asi que no se puede seguir midiendo el
 * cumplimiento contra ella (decision explicita del usuario) — si hace falta una fecha
 * limite nueva al reanudar, se carga a mano desde el formulario del proyecto.
 */
export function pausarProyecto(ctx: Contexto, id: string, fechaDesde: ISODate): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_inicio: string; fecha_fin_real: string | null; fecha_deadline: string | null }>(
      'SELECT nombre, fecha_inicio, fecha_fin_real, fecha_deadline FROM proyecto WHERE id = ?',
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);
  if (actual.fecha_fin_real !== null) {
    throw new ErrorDeValidacion(['El proyecto ya está cerrado: no se puede pausar.']);
  }
  exigir(validarRangoDeFechas(actual.fecha_inicio, fechaDesde, 'Fecha de inicio', 'Fecha de pausa'));

  const pausaAbierta = ctx.db
    .prepare<[string], { id: string }>(
      'SELECT id FROM proyecto_pausa WHERE proyecto_id = ? AND fecha_hasta IS NULL',
    )
    .get(id);
  if (pausaAbierta !== undefined) throw new ErrorDeValidacion(['El proyecto ya está pausado.']);
  // Puede haber más de una pausa, pero en períodos distintos: la nueva no puede empezar antes de que termine la anterior (D64).
  const ultima = ctx.db
    .prepare<[string], { hasta: string | null }>('SELECT MAX(fecha_hasta) AS hasta FROM proyecto_pausa WHERE proyecto_id = ?')
    .get(id);
  if (ultima?.hasta != null && fechaDesde < ultima.hasta) {
    throw new ErrorDeValidacion([`El proyecto ya estuvo pausado hasta el ${ultima.hasta}: la nueva pausa no puede empezar antes (las pausas no se pueden superponer).`]);
  }

  const momento = ahora();
  ctx.db
    .prepare(
      `INSERT INTO proyecto_pausa (id, proyecto_id, fecha_desde, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(nuevoId(), id, fechaDesde, ctx.usuarioId, momento);
  ctx.db
    .prepare('UPDATE proyecto SET fecha_deadline = NULL, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(ctx.usuarioId, momento, id);

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      `${actual.nombre} pausado desde el ${fechaDesde}.` +
      (actual.fecha_deadline === null ? '' : ` Se quita la fecha límite mientras dure la pausa (era ${actual.fecha_deadline}).`),
  });
}

/** Reanuda el proyecto (D32): retoma exactamente con las horas que le quedaban pendientes. */
export function reanudarProyecto(ctx: Contexto, id: string, fechaHasta: ISODate): void {
  const actual = ctx.db.prepare<[string], { nombre: string }>('SELECT nombre FROM proyecto WHERE id = ?').get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);

  const pausaAbierta = ctx.db
    .prepare<[string], { id: string; fecha_desde: string }>(
      'SELECT id, fecha_desde FROM proyecto_pausa WHERE proyecto_id = ? AND fecha_hasta IS NULL',
    )
    .get(id);
  if (pausaAbierta === undefined) throw new ErrorDeValidacion(['El proyecto no está pausado.']);
  exigir(
    validarRangoDeFechas(pausaAbierta.fecha_desde, fechaHasta, 'Fecha de pausa', 'Fecha de reanudación'),
  );

  ctx.db
    .prepare('UPDATE proyecto_pausa SET fecha_hasta = ?, reanudado_por = ?, reanudado_en = ? WHERE id = ?')
    .run(fechaHasta, ctx.usuarioId, ahora(), pausaAbierta.id);

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: `${actual.nombre} reanudado el ${fechaHasta}.`,
  });
}

/**
 * Borra un proyecto. Devuelve la cotizacion de la que habia nacido (si la tenia): la pantalla
 * la usa para volver a vincularla si el usuario deshace el borrado.
 */
export function borrarProyecto(ctx: Contexto, id: string): { cotizacionOrigenId: string | null } {
  const actual = ctx.db.prepare<[string], { nombre: string }>('SELECT nombre FROM proyecto WHERE id = ?').get(id);
  const asignaciones = ctx.db
    .prepare<[string], { total: number }>('SELECT COUNT(*) AS total FROM asignacion WHERE proyecto_id = ?')
    .get(id);
  if ((asignaciones?.total ?? 0) > 0) {
    throw new ErrorDeValidacion([
      `El proyecto tiene ${asignaciones!.total} asignación(es). Borralas primero, o cerra el proyecto con su fecha de fin real en lugar de eliminarlo.`,
    ]);
  }
  // El historial de pausas (D32) no tiene sentido propio sin el proyecto: se borra
  // junto con el, a diferencia de las asignaciones (que si requieren manejo explicito).
  // Ambos borrados van en una transaccion para no dejar pausas huerfanas si algo falla
  // a mitad de camino.
  // Si el proyecto nacio de una cotizacion convertida, esa cotizacion apunta a el (clave
  // foranea): se suelta el vinculo en la misma transaccion y la cotizacion queda Inactiva
  // (respuesta del usuario, 2026-11-11), sin volver a sumar en los calculos.
  const origen = ctx.db
    .prepare<[string], { id: string; nombre: string }>(
      'SELECT id, nombre FROM cotizacion WHERE proyecto_convertido_id = ?',
    )
    .get(id);
  const cambios = ctx.db.transaction(() => {
    if (origen !== undefined) {
      ctx.db
        .prepare(
          `UPDATE cotizacion SET estado = '${ESTADO_COTIZACION_INACTIVO}', proyecto_convertido_id = NULL,
                                  modificado_por = ?, modificado_en = ?
            WHERE id = ?`,
        )
        .run(ctx.usuarioId, ahora(), origen.id);
    }
    ctx.db.prepare('DELETE FROM proyecto_pausa WHERE proyecto_id = ?').run(id);
    return ctx.db.prepare('DELETE FROM proyecto WHERE id = ?').run(id).changes;
  })();
  if (cambios === 0) throw new ErrorDeValidacion(['El proyecto no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle:
      origen === undefined
        ? actual?.nombre
        : `${actual?.nombre ?? origen.nombre} (eliminado; nació de la cotización "${origen.nombre}")`,
  });
  if (origen !== undefined) {
    registrarAuditoria(ctx.db, {
      entidad: 'cotizacion',
      entidadId: origen.id,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle: `Se eliminó el proyecto "${actual?.nombre ?? origen.nombre}" que había nacido de esta cotización: quedó Inactiva y sin proyecto.`,
    });
  }
  return { cotizacionOrigenId: origen?.id ?? null };
}

/**
 * Deshacer el borrado de un proyecto que habia nacido de una cotizacion: el proyecto vuelve
 * con un id nuevo y esto vuelve a enlazarlo con su cotizacion como estaba (estado "Proyecto en
 * curso" y vinculo al proyecto). Solo si la cotizacion sigue tal como la dejo el borrado
 * (Inactiva y sin proyecto): si alguien la toco mientras tanto, se rechaza sin cambiar nada.
 */
export function volverAVincularProyecto(ctx: Contexto, proyectoId: string, cotizacionId: string): void {
  const proyecto = ctx.db
    .prepare<[string], { nombre: string }>('SELECT nombre FROM proyecto WHERE id = ?')
    .get(proyectoId);
  if (proyecto === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);
  const cotizacion = ctx.db
    .prepare<[string], { nombre: string; estado: string; proyecto_convertido_id: string | null }>(
      'SELECT nombre, estado, proyecto_convertido_id FROM cotizacion WHERE id = ?',
    )
    .get(cotizacionId);
  if (cotizacion === undefined) throw new ErrorDeValidacion(['La cotización no existe.']);
  if (cotizacion.proyecto_convertido_id !== null || cotizacion.estado !== ESTADO_COTIZACION_INACTIVO) {
    throw new ErrorDeValidacion([
      `La cotización "${cotizacion.nombre}" ya no está como quedó al borrar el proyecto (Inactiva y sin proyecto): no se vuelve a vincular.`,
    ]);
  }
  const yaVinculado = ctx.db
    .prepare<[string], { nombre: string }>('SELECT nombre FROM cotizacion WHERE proyecto_convertido_id = ?')
    .get(proyectoId);
  if (yaVinculado !== undefined) {
    throw new ErrorDeValidacion([`Este proyecto ya está vinculado a la cotización "${yaVinculado.nombre}".`]);
  }
  ctx.db
    .prepare(
      `UPDATE cotizacion SET estado = '${ESTADO_COTIZACION_PROYECTO_EN_CURSO}', proyecto_convertido_id = ?,
                              modificado_por = ?, modificado_en = ?
        WHERE id = ?`,
    )
    .run(proyectoId, ctx.usuarioId, ahora(), cotizacionId);
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: cotizacionId,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: `Se deshizo el borrado del proyecto "${proyecto.nombre}": la cotización volvió a Proyecto en curso, vinculada a el.`,
  });
}

// ---------------------------------------------------------------------------
// Asignaciones
// ---------------------------------------------------------------------------

export interface AsignacionListada {
  id: string;
  colaboradorId: string;
  colaborador: string;
  area: string;
  subarea: string | null;
  destinoId: string;
  destino: string;
  tipoDestino: 'proyecto' | 'cotizacion';
  fechaDesde: ISODate;
  fechaHasta: ISODate | null;
  modo: 'porcentaje' | 'horas';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
  fechaDerivada: boolean;
  modificadoEn: string | null;
  /** Con `modo: 'porcentaje'`: de la persona (lo de siempre) o de las horas del proyecto. */
  porcentajeSobre: 'persona' | 'proyecto';
  /** Tope de la parte del proyecto de la persona (escala 0 a 1 de las horas totales); null = sin tope. */
  topePorcentajeProyecto: number | null;
  /** Lo mismo en horas fijas del proyecto; null = sin tope en horas. */
  topeHorasProyecto: number | null;
  /**
   * `true` mientras la asignacion siga como se cargaba antes (nunca se guardo con el formulario que
   * tiene las dos formas de carga): la pantalla la marca para que se revise y se actualice.
   */
  pendienteDeActualizar: boolean;
  /** Area que representa la persona en un proyecto con varias areas; null = la suya. */
  areaRepresentadaId: string | null;
  areaRepresentada: string | null;
  subareaRepresentadaId: string | null;
  subareaRepresentada: string | null;
}

export function listarAsignaciones(db: BaseDatos): AsignacionListada[] {
  return db
    .prepare<
      [],
      {
        id: string;
        colaborador_id: string;
        colaborador: string;
        area: string;
        subarea: string | null;
        proyecto_id: string | null;
        cotizacion_id: string | null;
        proyecto: string | null;
        cotizacion: string | null;
        fecha_desde: string;
        fecha_hasta: string | null;
        modo: 'porcentaje' | 'horas';
        peso_dedicacion: number | null;
        horas_asignadas: number | null;
        fecha_derivada: number;
        modificado_en: string | null;
        porcentaje_sobre: 'persona' | 'proyecto';
        tope_porcentaje_proyecto: number | null;
        tope_horas_proyecto: number | null;
        formato_nuevo: number;
        area_representada_id: string | null;
        area_representada: string | null;
        subarea_representada_id: string | null;
        subarea_representada: string | null;
      }
    >(
      `SELECT x.id, x.colaborador_id, c.nombre AS colaborador, a.nombre AS area, s.nombre AS subarea,
              x.proyecto_id, x.cotizacion_id, p.nombre AS proyecto, q.nombre AS cotizacion,
              x.fecha_desde, x.fecha_hasta, x.modo, x.peso_dedicacion, x.horas_asignadas, x.fecha_derivada,
              x.modificado_en, x.porcentaje_sobre, x.tope_porcentaje_proyecto, x.tope_horas_proyecto, x.formato_nuevo,
              x.area_representada_id, ar.nombre AS area_representada,
              x.subarea_representada_id, sr.nombre AS subarea_representada
         FROM asignacion x
         JOIN colaborador c ON c.id = x.colaborador_id
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
         LEFT JOIN proyecto p ON p.id = x.proyecto_id
         LEFT JOIN cotizacion q ON q.id = x.cotizacion_id
         LEFT JOIN area ar ON ar.id = x.area_representada_id
         LEFT JOIN subarea sr ON sr.id = x.subarea_representada_id
        ORDER BY x.fecha_desde DESC, c.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      colaboradorId: f.colaborador_id,
      colaborador: f.colaborador,
      area: f.area,
      subarea: f.subarea,
      destinoId: f.proyecto_id ?? f.cotizacion_id ?? '',
      destino: f.proyecto ?? f.cotizacion ?? '',
      tipoDestino: f.proyecto_id !== null ? 'proyecto' : 'cotizacion',
      fechaDesde: f.fecha_desde,
      fechaHasta: f.fecha_hasta,
      modo: f.modo,
      pesoDedicacion: f.peso_dedicacion,
      horasAsignadas: f.horas_asignadas,
      fechaDerivada: f.fecha_derivada === 1,
      modificadoEn: f.modificado_en,
      porcentajeSobre: f.porcentaje_sobre,
      topePorcentajeProyecto: f.tope_porcentaje_proyecto,
      topeHorasProyecto: f.tope_horas_proyecto,
      pendienteDeActualizar: f.formato_nuevo === 0,
      areaRepresentadaId: f.area_representada_id,
      areaRepresentada: f.area_representada,
      subareaRepresentadaId: f.subarea_representada_id,
      subareaRepresentada: f.subarea_representada,
    }));
}

export interface EntradaAsignacion {
  colaboradorId: string;
  proyectoId: string | null;
  cotizacionId: string | null;
  /** Vacio = se deriva la Fecha_Inicio del proyecto/cotizacion elegido (D19, igual
   * que ya hace el importador), y la asignacion queda marcada como derivada. */
  fechaDesde: ISODate | null;
  fechaHasta: ISODate | null;
  modo: 'porcentaje' | 'horas';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
  /** Solo con modo 'porcentaje'. Sin esto, es de la persona (lo de siempre). */
  porcentajeSobre?: 'persona' | 'proyecto';
  /** Tope de la parte del proyecto de la persona (0 a 1 de las horas totales). Convive con la dedicacion. */
  topePorcentajeProyecto?: number | null;
  /** Lo mismo en horas fijas del proyecto. Una u otra, no las dos. */
  topeHorasProyecto?: number | null;
  /**
   * `true` = se guarda con el formulario nuevo: la asignacion deja de figurar como pendiente de actualizar.
   * Sin este campo al editar se conserva el valor que ya tenia; al crear queda como pendiente.
   */
  actualizada?: boolean;
  /** Area que representa la persona en un proyecto o cotizacion con varias areas. */
  areaRepresentadaId?: string | null;
  subareaRepresentadaId?: string | null;
}

/**
 * Resuelve la Fecha desde cuando viene vacia (D19, a pedido del usuario: la carga
 * manual se comporta igual que la importacion): se toma la Fecha_Inicio del proyecto
 * o cotizacion elegido y queda marcada como derivada. Si no se puede derivar (no eligio
 * proyecto ni cotizacion, o no existe), se devuelve `hoy` como relleno: la validacion
 * de `validarAsignacion` va a rechazar el guardado por ese motivo, no por la fecha.
 */
function resolverFechaDesde(
  datos: DatosModelo,
  entrada: Pick<EntradaAsignacion, 'proyectoId' | 'cotizacionId' | 'fechaDesde'>,
  hoy: ISODate,
): { fechaDesde: ISODate; fechaDerivada: boolean } {
  if (entrada.fechaDesde !== null) return { fechaDesde: entrada.fechaDesde, fechaDerivada: false };
  const origen =
    entrada.proyectoId !== null
      ? datos.proyectos.find((p) => p.id === entrada.proyectoId)
      : entrada.cotizacionId !== null
        ? datos.cotizaciones.find((c) => c.id === entrada.cotizacionId)
        : undefined;
  return origen === undefined ? { fechaDesde: hoy, fechaDerivada: false } : { fechaDesde: origen.fechaInicio, fechaDerivada: true };
}

/**
 * Guarda una asignación aplicando la regla de sobreasignación de la sección 7:
 * bloquea si es confirmada, avisa si es de cotización. Devuelve los avisos para
 * mostrarlos en pantalla.
 */
export function guardarAsignacion(
  ctx: Contexto,
  datos: DatosModelo,
  entrada: EntradaAsignacion,
  hoy: ISODate,
  idExistente?: string,
  modificadoEnEsperado?: string | null,
): { id: string; avisos: string[] } {
  const { fechaDesde, fechaDerivada } = resolverFechaDesde(datos, entrada, hoy);
  const porcentajeSobrePedido = entrada.porcentajeSobre ?? 'persona';
  // Solo tiene sentido con porcentaje: lo que se guarda en horas es siempre "de la persona".
  const porcentajeSobre = entrada.modo === 'porcentaje' ? porcentajeSobrePedido : 'persona';
  const topePorcentajeProyecto = entrada.topePorcentajeProyecto ?? null;
  const topeHorasProyecto = entrada.topeHorasProyecto ?? null;
  // El area representada solo cuenta en un proyecto o cotizacion con varias areas.
  const destino =
    entrada.proyectoId !== null
      ? datos.proyectos.find((p) => p.id === entrada.proyectoId)
      : datos.cotizaciones.find((q) => q.id === entrada.cotizacionId);
  const variasAreas = (destino?.tramos?.length ?? 0) >= 2;
  const areaRepresentadaId = variasAreas ? (entrada.areaRepresentadaId ?? null) : null;
  const subareaRepresentadaId = variasAreas && areaRepresentadaId !== null ? (entrada.subareaRepresentadaId ?? null) : null;
  const propuesta: AsignacionPropuesta = {
    colaboradorId: entrada.colaboradorId,
    proyectoId: entrada.proyectoId,
    cotizacionId: entrada.cotizacionId,
    fechaDesde,
    fechaHasta: entrada.fechaHasta,
    modo: entrada.modo,
    pesoDedicacion: entrada.pesoDedicacion,
    horasAsignadas: entrada.horasAsignadas,
    porcentajeSobre: porcentajeSobrePedido,
    topePorcentajeProyecto,
    topeHorasProyecto,
    areaRepresentada: nombreDe(ctx.db, 'area', areaRepresentadaId),
    subareaRepresentada: nombreDe(ctx.db, 'subarea', subareaRepresentadaId),
    id: idExistente,
  };
  // Una asignacion nueva solo puede apuntar a una cotizacion vigente: la inactiva o la ya convertida quedan como historial.
  if (idExistente === undefined && entrada.cotizacionId !== null) {
    const cotizacion = datos.cotizaciones.find((q) => q.id === entrada.cotizacionId);
    if (cotizacion !== undefined && (cotizacion.estado !== ESTADO_COTIZACION_ACTIVO || cotizacion.proyectoConvertidoId !== null)) {
      throw new ErrorDeValidacion([
        cotizacion.proyectoConvertidoId !== null
          ? `La cotización "${cotizacion.nombre}" ya se convirtió en proyecto: asigna a las personas al proyecto.`
          : `La cotización "${cotizacion.nombre}" está ${cotizacion.estado.toLowerCase()}: reactivala para asignarle personas.`,
      ]);
    }
  }
  // Un proyecto cerrado no admite asignaciones que empiecen después de su fin real: no serían contempladas (D61).
  if (entrada.proyectoId !== null) {
    const proyecto = datos.proyectos.find((p) => p.id === entrada.proyectoId);
    if (proyecto !== undefined && proyecto.fechaFinReal !== null && fechaDesde > proyecto.fechaFinReal) {
      throw new ErrorDeValidacion([
        `El proyecto "${proyecto.nombre}" cerró el ${proyecto.fechaFinReal}: una asignación que empieza el ${fechaDesde} no sería contemplada. ` +
          'Elegí una fecha desde anterior al cierre o reabrí el proyecto.',
      ]);
    }
  }
  const validacion = validarAsignacion(datos, propuesta, hoy);
  if (!validacion.valido) throw new ErrorDeValidacion(validacion.errores, validacion);

  const momento = ahora();
  const id = idExistente ?? nuevoId();
  const destinoDe = (proyectoId: string | null, cotizacionId: string | null): string | null =>
    proyectoId !== null ? nombreDe(ctx.db, 'proyecto', proyectoId) : nombreDe(ctx.db, 'cotizacion', cotizacionId);

  if (idExistente === undefined) {
    ctx.db
      .prepare(
        `INSERT INTO asignacion
           (id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
            peso_dedicacion, horas_asignadas, fecha_derivada, porcentaje_sobre, tope_porcentaje_proyecto, tope_horas_proyecto, formato_nuevo,
            area_representada_id, subarea_representada_id, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entrada.colaboradorId,
        entrada.proyectoId,
        entrada.cotizacionId,
        fechaDesde,
        entrada.fechaHasta,
        entrada.modo,
        entrada.pesoDedicacion,
        entrada.horasAsignadas,
        fechaDerivada ? 1 : 0,
        porcentajeSobre,
        topePorcentajeProyecto,
        topeHorasProyecto,
        entrada.actualizada === true ? 1 : 0,
        areaRepresentadaId,
        subareaRepresentadaId,
        ctx.usuarioId,
        momento,
      );
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: id,
      accion: 'alta',
      usuarioId: ctx.usuarioId,
      detalle: `${nombreDe(ctx.db, 'colaborador', entrada.colaboradorId) ?? '(colaborador desconocido)'} -> ${
        destinoDe(entrada.proyectoId, entrada.cotizacionId) ?? '(destino desconocido)'
      }.`,
    });
  } else {
    const actual = ctx.db
      .prepare<
        [string],
        {
          colaborador_id: string;
          proyecto_id: string | null;
          cotizacion_id: string | null;
          fecha_desde: string;
          fecha_hasta: string | null;
          modo: 'porcentaje' | 'horas';
          peso_dedicacion: number | null;
          horas_asignadas: number | null;
          porcentaje_sobre: string;
          tope_porcentaje_proyecto: number | null;
          tope_horas_proyecto: number | null;
          formato_nuevo: number;
          area_representada_id: string | null;
        }
      >(
        `SELECT colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
                peso_dedicacion, horas_asignadas, porcentaje_sobre, tope_porcentaje_proyecto, tope_horas_proyecto, formato_nuevo, area_representada_id
           FROM asignacion WHERE id = ?`,
      )
      .get(idExistente);
    const resultado = ctx.db
      .prepare(
        `UPDATE asignacion
            SET colaborador_id = ?, proyecto_id = ?, cotizacion_id = ?, fecha_desde = ?, fecha_hasta = ?,
                modo = ?, peso_dedicacion = ?, horas_asignadas = ?, fecha_derivada = ?,
                porcentaje_sobre = ?, tope_porcentaje_proyecto = ?, tope_horas_proyecto = ?, formato_nuevo = ?,
                area_representada_id = ?, subarea_representada_id = ?,
                modificado_por = ?, modificado_en = ?
          WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
      )
      .run(
        entrada.colaboradorId,
        entrada.proyectoId,
        entrada.cotizacionId,
        fechaDesde,
        entrada.fechaHasta,
        entrada.modo,
        entrada.pesoDedicacion,
        entrada.horasAsignadas,
        fechaDerivada ? 1 : 0,
        porcentajeSobre,
        topePorcentajeProyecto,
        topeHorasProyecto,
        entrada.actualizada === undefined ? (actual?.formato_nuevo ?? 0) : entrada.actualizada ? 1 : 0,
        areaRepresentadaId,
        subareaRepresentadaId,
        ctx.usuarioId,
        momento,
        idExistente,
        ...parametrosVersion(modificadoEnEsperado),
      );
    if (resultado.changes === 0) {
      errorDeActualizacionFallida(ctx.db, 'asignacion', idExistente, 'La asignación no existe.');
    }
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: id,
      accion: 'edicion',
      usuarioId: ctx.usuarioId,
      detalle:
        actual === undefined
          ? undefined
          : formatearCambios([
              {
                etiqueta: 'Colaborador',
                anterior: nombreDe(ctx.db, 'colaborador', actual.colaborador_id),
                nuevo: nombreDe(ctx.db, 'colaborador', entrada.colaboradorId),
              },
              {
                etiqueta: 'Destino',
                anterior: destinoDe(actual.proyecto_id, actual.cotizacion_id),
                nuevo: destinoDe(entrada.proyectoId, entrada.cotizacionId),
              },
              { etiqueta: 'Fecha desde', anterior: actual.fecha_desde, nuevo: fechaDesde },
              { etiqueta: 'Fecha hasta', anterior: actual.fecha_hasta, nuevo: entrada.fechaHasta },
              { etiqueta: 'Modo', anterior: actual.modo, nuevo: entrada.modo },
              { etiqueta: 'Peso de dedicación', anterior: actual.peso_dedicacion, nuevo: entrada.pesoDedicacion },
              { etiqueta: 'Horas asignadas', anterior: actual.horas_asignadas, nuevo: entrada.horasAsignadas },
              { etiqueta: 'Porcentaje sobre', anterior: actual.porcentaje_sobre, nuevo: porcentajeSobre },
              {
                etiqueta: 'Porcentaje del proyecto (tope)',
                anterior: actual.tope_porcentaje_proyecto,
                nuevo: topePorcentajeProyecto,
              },
              { etiqueta: 'Horas del proyecto (tope)', anterior: actual.tope_horas_proyecto, nuevo: topeHorasProyecto },
              {
                etiqueta: 'Pendiente de actualizar',
                anterior: actual.formato_nuevo === 0 ? 'si' : 'no',
                nuevo: (entrada.actualizada === undefined ? actual.formato_nuevo === 0 : !entrada.actualizada) ? 'si' : 'no',
              },
              {
                etiqueta: 'Área que representa',
                anterior: nombreDe(ctx.db, 'area', actual.area_representada_id),
                nuevo: nombreDe(ctx.db, 'area', areaRepresentadaId),
              },
            ]),
    });
  }

  return { id, avisos: validacion.avisos };
}

/**
 * Asigna varios colaboradores de una sola vez al mismo proyecto (a pedido del usuario:
 * dar de alta un proyecto y repartirlo entre varias personas sin cargar cada asignacion
 * por separado). La dedicacion queda vacia (exclusiva, D18) en todos los elegidos, con
 * fecha desde la del proyecto y sin fecha hasta.
 * Cada asignacion queda como una fila propia en la lista de Asignaciones, igual que si
 * se hubiera cargado a mano una por una. Si alguna persona no se puede asignar (por
 * ejemplo, quedaria sobreasignada) se omite con el motivo, sin frenar a las demas.
 */
export function crearAsignacionesEnLote(
  ctx: Contexto,
  entrada: { proyectoId: string; colaboradorIds: string[]; fechaDesde: ISODate },
  hoy: ISODate,
): { creadas: number; omitidas: string[] } {
  if (entrada.colaboradorIds.length === 0) {
    throw new ErrorDeValidacion(['Hay que elegir al menos un colaborador.']);
  }
  const omitidas: string[] = [];
  let creadas = 0;
  // Una persona repetida en la lista se carga una sola vez.
  const colaboradorIds = [...new Set(entrada.colaboradorIds)];

  ctx.db.transaction(() => {
    const datos = cargarDatosModelo(ctx.db);
    for (const colaboradorId of colaboradorIds) {
      try {
        guardarAsignacion(
          ctx,
          datos,
          {
            colaboradorId,
            proyectoId: entrada.proyectoId,
            cotizacionId: null,
            fechaDesde: entrada.fechaDesde,
            fechaHasta: null,
            modo: 'porcentaje',
            pesoDedicacion: null,
            horasAsignadas: null,
            // Se carga con el formulario de alta del proyecto (dedicacion exclusiva, sin tope): no queda pendiente.
            actualizada: true,
          },
          hoy,
        );
        creadas += 1;
      } catch (error) {
        if (!(error instanceof ErrorDeValidacion)) throw error;
        const nombre = ctx.db
          .prepare<[string], { nombre: string }>('SELECT nombre FROM colaborador WHERE id = ?')
          .get(colaboradorId)?.nombre;
        omitidas.push(`${nombre ?? colaboradorId}: ${error.errores.join(' ')}`);
      }
    }
  })();

  return { creadas, omitidas };
}

export function borrarAsignacion(ctx: Contexto, id: string): void {
  const actual = ctx.db
    .prepare<[string], { colaborador_id: string; proyecto_id: string | null; cotizacion_id: string | null }>(
      'SELECT colaborador_id, proyecto_id, cotizacion_id FROM asignacion WHERE id = ?',
    )
    .get(id);
  const resultado = ctx.db.prepare('DELETE FROM asignacion WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La asignación no existe.']);
  const destino =
    actual === undefined
      ? null
      : (actual.proyecto_id !== null
          ? nombreDe(ctx.db, 'proyecto', actual.proyecto_id)
          : nombreDe(ctx.db, 'cotizacion', actual.cotizacion_id));
  registrarAuditoria(ctx.db, {
    entidad: 'asignacion',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : `${nombreDe(ctx.db, 'colaborador', actual.colaborador_id) ?? '(colaborador desconocido)'} -> ${
            destino ?? '(destino desconocido)'
          }.`,
  });
}

// ---------------------------------------------------------------------------
// Cotizaciones
// ---------------------------------------------------------------------------

export interface CotizacionListada {
  id: string;
  /** La completa el servidor (no la base): fin estimado calculado por el motor con las cotizaciones activas incorporadas. */
  fechaFinEstimada?: ISODate | null;
  nombre: string;
  numeroPresupuesto: string | null;
  clienteId: string | null;
  cliente: string | null;
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  estado: string;
  observaciones: string | null;
  idHubspot: string | null;
  fechaCotizada: ISODate | null;
  proyectoConvertidoId: string | null;
  asignaciones: number;
  modificadoEn: string | null;
  /** Siempre trae al menos una: las areas de la cotizacion con las horas de cada una. */
  areas: AreaDeCotizacionListada[];
}

export interface AreaDeCotizacionListada {
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horas: number;
}

export function listarCotizaciones(db: BaseDatos): CotizacionListada[] {
  const tramosPorCotizacion = new Map<string, AreaDeCotizacionListada[]>();
  for (const t of db
    .prepare<
      [],
      {
        cotizacion_id: string;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_totales: number;
      }
    >(
      `SELECT t.cotizacion_id, t.area_id, a.nombre AS area, t.subarea_id, s.nombre AS subarea, t.horas_totales
         FROM cotizacion_area t
         JOIN area a ON a.id = t.area_id
         LEFT JOIN subarea s ON s.id = t.subarea_id
        ORDER BY t.cotizacion_id, t.orden, t.id`,
    )
    .all()) {
    const lista = tramosPorCotizacion.get(t.cotizacion_id) ?? [];
    lista.push({ areaId: t.area_id, area: t.area, subareaId: t.subarea_id, subarea: t.subarea, horas: t.horas_totales });
    tramosPorCotizacion.set(t.cotizacion_id, lista);
  }
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        numero_presupuesto: string | null;
        cliente_id: string | null;
        cliente: string | null;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        peso_prioridad: number | null;
        estado: string;
        observaciones: string | null;
        id_hubspot: string | null;
        fecha_cotizada: string | null;
        proyecto_convertido_id: string | null;
        asignaciones: number;
        modificado_en: string | null;
      }
    >(
      `SELECT q.id, q.nombre, q.numero_presupuesto, q.cliente_id, cl.nombre AS cliente,
              q.area_id, a.nombre AS area, q.subarea_id, s.nombre AS subarea,
              q.horas_totales, q.fecha_inicio, q.fecha_deadline, q.peso_prioridad,
              q.estado, q.observaciones, q.id_hubspot, q.fecha_cotizada,
              q.proyecto_convertido_id, q.modificado_en,
              (SELECT COUNT(*) FROM asignacion x WHERE x.cotizacion_id = q.id) AS asignaciones
         FROM cotizacion q
         JOIN area a ON a.id = q.area_id
         LEFT JOIN subarea s ON s.id = q.subarea_id
         LEFT JOIN cliente cl ON cl.id = q.cliente_id
        ORDER BY q.fecha_inicio DESC, q.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
      clienteId: f.cliente_id,
      cliente: f.cliente,
      areaId: f.area_id,
      area: f.area,
      subareaId: f.subarea_id,
      subarea: f.subarea,
      horasTotales: f.horas_totales,
      fechaInicio: f.fecha_inicio,
      fechaDeadline: f.fecha_deadline,
      pesoPrioridad: f.peso_prioridad,
      estado: f.estado,
      observaciones: f.observaciones,
      idHubspot: f.id_hubspot,
      fechaCotizada: f.fecha_cotizada,
      proyectoConvertidoId: f.proyecto_convertido_id,
      asignaciones: f.asignaciones,
      modificadoEn: f.modificado_en,
      areas: tramosPorCotizacion.get(f.id) ?? [
        { areaId: f.area_id, area: f.area, subareaId: f.subarea_id, subarea: f.subarea, horas: f.horas_totales },
      ],
    }));
}

export function listarEstadosCotizacion(db: BaseDatos): Array<{ nombre: string; esTerminal: boolean }> {
  return db
    .prepare<[], { nombre: string; es_terminal: number }>(
      'SELECT nombre, es_terminal FROM estado_cotizacion ORDER BY orden',
    )
    .all()
    .map((f) => ({ nombre: f.nombre, esTerminal: f.es_terminal === 1 }));
}

export interface EntradaCotizacion {
  nombre: string;
  numeroPresupuesto: string | null;
  clienteId: string | null;
  areaId: string;
  subareaId: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  estado: string;
  observaciones: string | null;
  /** Solo digitos. Opcional y unico entre cotizaciones. */
  idHubspot?: string | null;
  /** Solo registro (no entra en ningun calculo). */
  fechaCotizada?: ISODate | null;
  /**
   * Con 2 o mas areas, las horas potenciales se reparten entre ellas (tienen que sumar
   * `horasTotales`). Al editar una que ya tiene varias, si no se manda se conservan.
   */
  areas?: AreaEntrada[];
}

function conAreasDeCotizacionNormalizadas(db: BaseDatos, entrada: EntradaCotizacion, id: string | null): EntradaCotizacion {
  let areas = entrada.areas;
  let horas = entrada.horasTotales;
  if (areas === undefined && id !== null) {
    const actuales = leerAreasDeCotizacion(db, id);
    if (actuales.length >= 2) {
      areas = actuales;
      horas = actuales.reduce((s, a) => s + a.horas, 0);
    }
  }
  if (!tieneVariasAreas(areas)) return { ...entrada, areas: undefined };
  const lista = areas ?? [];
  return { ...entrada, areas: [...lista], areaId: lista[0]!.areaId, subareaId: lista[0]!.subareaId, horasTotales: horas };
}

function validarCotizacion(db: BaseDatos, entradaCruda: EntradaCotizacion, idExistente: string | null): void {
  const entrada = conAreasDeCotizacionNormalizadas(db, entradaCruda, idExistente);
  const errores: string[] = [];
  if (entrada.nombre.trim() === '') errores.push('El nombre de la cotización es obligatorio.');
  if (entrada.idHubspot !== undefined && entrada.idHubspot !== null) {
    if (!/^\d+$/.test(entrada.idHubspot)) {
      errores.push('El ID de HubSpot tiene que ser un número (solo dígitos).');
    } else {
      const repetida = db
        .prepare<[string, string], { nombre: string }>(
          'SELECT nombre FROM cotizacion WHERE id_hubspot = ? AND id <> ?',
        )
        .get(entrada.idHubspot, idExistente ?? '');
      if (repetida !== undefined) {
        errores.push(`El ID de HubSpot ${entrada.idHubspot} ya está cargado en la cotización "${repetida.nombre}".`);
      }
    }
  }
  if (entrada.estado === ESTADO_COTIZACION_PROYECTO_EN_CURSO) {
    errores.push('El estado "Proyecto en curso" se asigna solo al convertir la cotización en proyecto.');
  }
  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El área indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subárea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subárea no pertenece al área elegida.');
  }
  if (db.prepare('SELECT nombre FROM estado_cotizacion WHERE nombre = ?').get(entrada.estado) === undefined) {
    errores.push(`El estado "${entrada.estado}" no existe en la lista de estados.`);
  }
  if (entrada.clienteId !== null && db.prepare('SELECT id FROM cliente WHERE id = ?').get(entrada.clienteId) === undefined) {
    errores.push('El cliente indicado no existe en el maestro.');
  }
  errores.push(...validarHorasPositivas(entrada.horasTotales, 'Horas totales', true));
  if (tieneVariasAreas(entrada.areas)) {
    errores.push(...validarAreas(db, entrada.areas ?? [], entrada.horasTotales, 'horas totales de la cotización'));
  }
  if (idExistente !== null) {
    const quedan = tieneVariasAreas(entrada.areas)
      ? (entrada.areas ?? [])
      : [{ areaId: entrada.areaId, subareaId: entrada.subareaId, horas: entrada.horasTotales }];
    errores.push(...areasDeCotizacionConAsignacionesQueNoSePuedenSacar(db, idExistente, quedan));
  }
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaDeadline, 'Fecha de inicio', 'Fecha límite'),
    ...validarRangoDeFechas(entrada.fechaCotizada ?? null, null, 'Fecha cotizada'),
  );
  if (entrada.pesoPrioridad !== null) {
    errores.push(...validarHorasPositivas(entrada.pesoPrioridad, 'Peso de prioridad', false));
  }
  exigir(errores);
}

export function crearCotizacion(ctx: Contexto, entradaCruda: EntradaCotizacion): { id: string } {
  validarCotizacion(ctx.db, entradaCruda, null);
  const entrada = conAreasDeCotizacionNormalizadas(ctx.db, entradaCruda, null);
  const id = nuevoId();
  ctx.db.transaction(() => {
  ctx.db
    .prepare(
      `INSERT INTO cotizacion
         (id, nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          peso_prioridad, estado, observaciones, id_hubspot, fecha_cotizada, proyecto_convertido_id,
          creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .run(
      id,
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.clienteId,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasTotales,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.pesoPrioridad,
      entrada.estado,
      entrada.observaciones,
      entrada.idHubspot ?? null,
      entrada.fechaCotizada ?? null,
      ctx.usuarioId,
      ahora(),
    );
  if (tieneVariasAreas(entrada.areas)) guardarAreasDeCotizacion(ctx.db, id, entrada.areas ?? []);
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: tieneVariasAreas(entrada.areas)
      ? `${entrada.nombre.trim()} (áreas: ${textoDeAreas(ctx.db, entrada.areas ?? [])})`
      : entrada.nombre.trim(),
  });
  })();
  return { id };
}

export function actualizarCotizacion(
  ctx: Contexto,
  id: string,
  entradaCruda: EntradaCotizacion,
  modificadoEnEsperado?: string | null,
): void {
  validarCotizacion(ctx.db, entradaCruda, id);
  const entrada = conAreasDeCotizacionNormalizadas(ctx.db, entradaCruda, id);
  const areasAntes = leerAreasDeCotizacion(ctx.db, id);
  ctx.db.transaction(() => actualizarCotizacionValidada(ctx, id, entrada, modificadoEnEsperado, areasAntes))();
}

function actualizarCotizacionValidada(
  ctx: Contexto,
  id: string,
  entrada: EntradaCotizacion,
  modificadoEnEsperado: string | null | undefined,
  areasAntes: readonly AreaEntrada[],
): void {
  const actual = ctx.db
    .prepare<
      [string],
      {
        nombre: string;
        numero_presupuesto: string | null;
        cliente_id: string | null;
        area_id: string;
        subarea_id: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        peso_prioridad: number | null;
        estado: string;
        observaciones: string | null;
        id_hubspot: string | null;
        fecha_cotizada: string | null;
        proyecto_convertido_id: string | null;
      }
    >(
      `SELECT nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales, fecha_inicio,
              fecha_deadline, peso_prioridad, estado, observaciones, id_hubspot, fecha_cotizada,
              proyecto_convertido_id
         FROM cotizacion WHERE id = ?`,
    )
    .get(id);
  if (actual?.proyecto_convertido_id !== null && actual?.proyecto_convertido_id !== undefined) {
    throw new ErrorDeValidacion([
      'Esta cotización ya fue convertida en proyecto: queda como historial y no se puede editar como cotización.',
    ]);
  }
  const resultado = ctx.db
    .prepare(
      `UPDATE cotizacion
          SET nombre = ?, numero_presupuesto = ?, cliente_id = ?, area_id = ?, subarea_id = ?, horas_totales = ?,
              fecha_inicio = ?, fecha_deadline = ?, peso_prioridad = ?, estado = ?,
              observaciones = ?, id_hubspot = ?, fecha_cotizada = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.clienteId,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasTotales,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.pesoPrioridad,
      entrada.estado,
      entrada.observaciones,
      entrada.idHubspot ?? null,
      entrada.fechaCotizada ?? null,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'cotizacion', id, 'La cotización no existe.');
  }
  guardarAreasDeCotizacion(ctx.db, id, entrada.areas ?? []);
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      actual === undefined
        ? undefined
        : formatearCambios([
            { etiqueta: 'Nombre', anterior: actual.nombre, nuevo: entrada.nombre.trim() },
            {
              etiqueta: 'Áreas',
              anterior:
                areasAntes.length >= 2
                  ? textoDeAreas(ctx.db, areasAntes)
                  : textoDeAreas(ctx.db, [{ areaId: actual.area_id, subareaId: actual.subarea_id, horas: actual.horas_totales }], false),
              nuevo: tieneVariasAreas(entrada.areas)
                ? textoDeAreas(ctx.db, entrada.areas ?? [])
                : textoDeAreas(ctx.db, [{ areaId: entrada.areaId, subareaId: entrada.subareaId, horas: entrada.horasTotales }], false),
            },
            { etiqueta: 'N° presupuesto', anterior: actual.numero_presupuesto, nuevo: entrada.numeroPresupuesto },
            {
              etiqueta: 'Cliente',
              anterior: nombreDe(ctx.db, 'cliente', actual.cliente_id),
              nuevo: nombreDe(ctx.db, 'cliente', entrada.clienteId),
            },
            {
              etiqueta: 'Área',
              anterior: nombreDe(ctx.db, 'area', actual.area_id),
              nuevo: nombreDe(ctx.db, 'area', entrada.areaId),
            },
            {
              etiqueta: 'Subárea',
              anterior: nombreDe(ctx.db, 'subarea', actual.subarea_id),
              nuevo: nombreDe(ctx.db, 'subarea', entrada.subareaId),
            },
            { etiqueta: 'Horas totales', anterior: actual.horas_totales, nuevo: entrada.horasTotales },
            { etiqueta: 'Fecha de inicio', anterior: actual.fecha_inicio, nuevo: entrada.fechaInicio },
            { etiqueta: 'Fecha límite', anterior: actual.fecha_deadline, nuevo: entrada.fechaDeadline },
            { etiqueta: 'Peso de prioridad', anterior: actual.peso_prioridad, nuevo: entrada.pesoPrioridad },
            { etiqueta: 'Estado', anterior: actual.estado, nuevo: entrada.estado },
            { etiqueta: 'ID HubSpot', anterior: actual.id_hubspot, nuevo: entrada.idHubspot ?? null },
            { etiqueta: 'Fecha cotizada', anterior: actual.fecha_cotizada, nuevo: entrada.fechaCotizada ?? null },
            { etiqueta: 'Observaciones', anterior: actual.observaciones, nuevo: entrada.observaciones },
          ]),
  });
}

/** Las asignaciones que cuelgan de un proyecto o cotizacion, con el nombre de la persona, para dejar rastro de cada una si se borran. */
function asignacionesParaAuditar(
  db: BaseDatos,
  columna: 'proyecto_id' | 'cotizacion_id',
  id: string,
): Array<{ id: string; colaborador: string }> {
  return db
    .prepare<[string], { id: string; colaborador: string }>(
      `SELECT x.id AS id, c.nombre AS colaborador
         FROM asignacion x JOIN colaborador c ON c.id = x.colaborador_id
        WHERE x.${columna} = ?`,
    )
    .all(id);
}

/** Una fila de auditoria de baja por cada asignacion que se llevo por delante el borrado de su proyecto o cotizacion. */
function auditarBajasDeAsignaciones(
  ctx: Contexto,
  asignaciones: ReadonlyArray<{ id: string; colaborador: string }>,
  destino: string,
  motivo: string,
): void {
  for (const a of asignaciones) {
    registrarAuditoria(ctx.db, {
      entidad: 'asignacion',
      entidadId: a.id,
      accion: 'baja',
      usuarioId: ctx.usuarioId,
      detalle: `${a.colaborador} -> ${destino}. ${motivo}`,
    });
  }
}

export function borrarCotizacion(ctx: Contexto, id: string): void {
  const convertida = ctx.db
    .prepare<[string], { nombre: string; proyecto_convertido_id: string | null }>(
      'SELECT nombre, proyecto_convertido_id FROM cotizacion WHERE id = ?',
    )
    .get(id);
  if (convertida === undefined) throw new ErrorDeValidacion(['La cotización no existe.']);
  if (convertida.proyecto_convertido_id !== null) {
    // Sección 13: la cotización convertida se conserva con su historial.
    throw new ErrorDeValidacion([
      'Esta cotización ya fue convertida en proyecto y se conserva como historial: no se puede borrar.',
    ]);
  }
  const asignaciones = asignacionesParaAuditar(ctx.db, 'cotizacion_id', id);
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM asignacion WHERE cotizacion_id = ?').run(id);
    ctx.db.prepare('DELETE FROM cotizacion WHERE id = ?').run(id);
  })();
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    detalle: asignaciones.length === 0 ? convertida.nombre : `${convertida.nombre} (con ${asignaciones.length} asignación(es))`,
  });
  auditarBajasDeAsignaciones(ctx, asignaciones, convertida.nombre, 'Se borró la cotización.');
}

export interface ResultadoConversion {
  proyectoId: string;
  asignacionesCopiadas: number;
}

/**
 * Convierte una cotización en un proyecto confirmado (sección 13): crea un proyecto
 * nuevo con los mismos datos generales y copia tal cual sus asignaciones potenciales
 * de colaboradores, ya como asignaciones confirmadas sobre el proyecto nuevo (a pedido
 * del usuario: el equipo sigue trabajando sin recargar nada a mano). La cotización
 * original no se borra — queda como historial, marcada como convertida.
 *
 * Antes de confirmar, cada asignacion copiada se valida como si se cargara a mano sobre el
 * proyecto (sobreasignacion de la seccion 7.1, topes de horas, baja del colaborador, area
 * representada): si alguna falla se rechaza la conversion completa, sin crear nada, y el
 * mensaje dice exactamente cual hay que corregir primero.
 */
export function convertirCotizacion(ctx: Contexto, id: string, hoy: ISODate = fechaDeHoy()): ResultadoConversion {
  const fila = ctx.db
    .prepare<
      [string],
      {
        proyecto_convertido_id: string | null;
        nombre: string;
        numero_presupuesto: string | null;
        cliente_id: string | null;
        area_id: string;
        subarea_id: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        peso_prioridad: number | null;
        observaciones: string | null;
      }
    >(
      `SELECT proyecto_convertido_id, nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales,
              fecha_inicio, fecha_deadline, peso_prioridad, observaciones
         FROM cotizacion WHERE id = ?`,
    )
    .get(id);
  if (fila === undefined) throw new ErrorDeValidacion(['La cotización no existe.']);
  if (fila.proyecto_convertido_id !== null) {
    throw new ErrorDeValidacion(['Esta cotización ya fue convertida en proyecto.']);
  }
  if (buscarNombreRepetido(ctx.db, 'proyecto', fila.nombre) !== undefined) {
    throw new ErrorDeValidacion([
      `Ya existe un proyecto llamado "${fila.nombre}": cambia el nombre de la cotización antes de convertirla.`,
    ]);
  }

  const asignacionesPotenciales = ctx.db
    .prepare<
      [string],
      {
        colaborador_id: string;
        fecha_desde: string;
        fecha_hasta: string | null;
        modo: 'porcentaje' | 'horas';
        peso_dedicacion: number | null;
        horas_asignadas: number | null;
        porcentaje_sobre: 'persona' | 'proyecto';
        tope_porcentaje_proyecto: number | null;
        tope_horas_proyecto: number | null;
        formato_nuevo: number;
        area_representada_id: string | null;
        subarea_representada_id: string | null;
      }
    >(
      `SELECT colaborador_id, fecha_desde, fecha_hasta, modo, peso_dedicacion, horas_asignadas,
              porcentaje_sobre, tope_porcentaje_proyecto, tope_horas_proyecto, formato_nuevo, area_representada_id, subarea_representada_id
         FROM asignacion WHERE cotizacion_id = ?`,
    )
    .all(id);
  const areasDeLaCotizacion = leerAreasDeCotizacion(ctx.db, id);

  const proyectoId = nuevoId();
  const momento = ahora();

  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO proyecto
           (id, nombre, numero_presupuesto, cliente_id, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
            fecha_fin_real, peso_prioridad, observaciones, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        proyectoId,
        fila.nombre,
        fila.numero_presupuesto,
        fila.cliente_id,
        fila.area_id,
        fila.subarea_id,
        fila.horas_totales,
        fila.fecha_inicio,
        fila.fecha_deadline,
        fila.peso_prioridad,
        fila.observaciones,
        ctx.usuarioId,
        momento,
      );

    // Las areas de la cotizacion pasan al proyecto antes de copiar las asignaciones.
    if (tieneVariasAreas(areasDeLaCotizacion)) {
      guardarAreasDeProyecto(ctx.db, proyectoId, areasDeLaCotizacion, {
        areaId: fila.area_id,
        subareaId: fila.subarea_id,
        porcentajeAvance: null,
        horasConsumidas: null,
      });
    }
    const copiadas: Array<{ id: string; a: (typeof asignacionesPotenciales)[number] }> = [];
    for (const a of asignacionesPotenciales) {
      const idCopia = nuevoId();
      copiadas.push({ id: idCopia, a });
      ctx.db
        .prepare(
          `INSERT INTO asignacion
             (id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
              peso_dedicacion, horas_asignadas, fecha_derivada, porcentaje_sobre, tope_porcentaje_proyecto, tope_horas_proyecto, formato_nuevo,
              area_representada_id, subarea_representada_id, creado_por, creado_en)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          idCopia,
          a.colaborador_id,
          proyectoId,
          a.fecha_desde,
          a.fecha_hasta,
          a.modo,
          a.peso_dedicacion,
          a.horas_asignadas,
          a.porcentaje_sobre,
          a.tope_porcentaje_proyecto,
          a.tope_horas_proyecto,
          a.formato_nuevo,
          a.area_representada_id,
          a.subarea_representada_id,
          ctx.usuarioId,
          momento,
        );
    }

    // Validacion con el proyecto y las asignaciones ya cargados (en esta misma transaccion): cada copia
    // se compara contra las asignaciones reales existentes y contra las otras copias.
    const datosConvertidos = cargarDatosModelo(ctx.db);
    const problemas: string[] = [];
    for (const { id: idCopia, a } of copiadas) {
      const propuesta: AsignacionPropuesta = {
        id: idCopia,
        colaboradorId: a.colaborador_id,
        proyectoId,
        cotizacionId: null,
        fechaDesde: a.fecha_desde,
        fechaHasta: a.fecha_hasta,
        modo: a.modo,
        pesoDedicacion: a.peso_dedicacion,
        horasAsignadas: a.horas_asignadas,
        porcentajeSobre: a.porcentaje_sobre,
        topePorcentajeProyecto: a.tope_porcentaje_proyecto,
        topeHorasProyecto: a.tope_horas_proyecto,
        areaRepresentada: nombreDe(ctx.db, 'area', a.area_representada_id),
        subareaRepresentada: nombreDe(ctx.db, 'subarea', a.subarea_representada_id),
      };
      const validacion = validarAsignacion(datosConvertidos, propuesta, hoy);
      if (validacion.valido) continue;
      const quien = nombreDe(ctx.db, 'colaborador', a.colaborador_id) ?? 'Un colaborador';
      for (const error of validacion.errores) {
        const texto = `${quien}: ${error}`;
        if (!problemas.includes(texto)) problemas.push(texto);
      }
    }
    if (problemas.length > 0) {
      throw new ErrorDeValidacion([
        'No se puede convertir la cotización: al pasar a asignaciones confirmadas quedaría un dato inconsistente. Corregí primero lo siguiente en las asignaciones de la cotización:',
        ...problemas,
      ]);
    }

    ctx.db
      .prepare(
        `UPDATE cotizacion
            SET estado = '${ESTADO_COTIZACION_PROYECTO_EN_CURSO}', proyecto_convertido_id = ?,
                modificado_por = ?, modificado_en = ?
          WHERE id = ?`,
      )
      .run(proyectoId, ctx.usuarioId, momento, id);
  })();

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: proyectoId,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: `Convertido desde la cotización "${fila.nombre}"`,
  });
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'conversion',
    usuarioId: ctx.usuarioId,
    // El proyecto creado se llama igual que la cotizacion (se copia el nombre al
    // convertir): no hace falta mostrar el id crudo, el nombre ya lo identifica.
    detalle: `Convertida en el proyecto "${fila.nombre}"`,
  });

  return { proyectoId, asignacionesCopiadas: asignacionesPotenciales.length };
}

interface AsignacionComparable {
  colaborador_id: string;
  fecha_desde: string;
  fecha_hasta: string | null;
  modo: 'porcentaje' | 'horas';
  peso_dedicacion: number | null;
  horas_asignadas: number | null;
}

function huellaAsignaciones(db: BaseDatos, columna: 'proyecto_id' | 'cotizacion_id', id: string): string {
  const filas = db
    .prepare<[string], AsignacionComparable>(
      `SELECT colaborador_id, fecha_desde, fecha_hasta, modo, peso_dedicacion, horas_asignadas
         FROM asignacion WHERE ${columna} = ?
        ORDER BY colaborador_id, fecha_desde`,
    )
    .all(id);
  return JSON.stringify(filas);
}

/**
 * Deshace una conversión (sección 13, a pedido del usuario): borra el proyecto creado
 * y sus asignaciones, y devuelve la cotización a "Activo" (la base no guarda cuál
 * era su estado antes de convertir, así que siempre vuelve a ese, el único estado con
 * el que hoy se puede cargar una cotización nueva).
 *
 * Para no perder trabajo real en silencio, se bloquea si el proyecto ya se movió de
 * como quedó al convertir: cerrado, con seguimiento de avance cargado, con una pausa,
 * o con asignaciones distintas a las que sigue teniendo la cotización (se agregaron,
 * editaron o borraron después de convertir).
 */
export function revertirConversion(ctx: Contexto, cotizacionId: string): void {
  const cotizacion = ctx.db
    .prepare<[string], { nombre: string; numero_presupuesto: string | null; proyecto_convertido_id: string | null }>(
      'SELECT nombre, numero_presupuesto, proyecto_convertido_id FROM cotizacion WHERE id = ?',
    )
    .get(cotizacionId);
  if (cotizacion === undefined) throw new ErrorDeValidacion(['La cotización no existe.']);
  if (cotizacion.proyecto_convertido_id === null) {
    throw new ErrorDeValidacion(['Esta cotización no fue convertida en un proyecto.']);
  }
  const proyectoId = cotizacion.proyecto_convertido_id;

  const proyecto = ctx.db
    .prepare<
      [string],
      {
        fecha_fin_real: string | null;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
        numero_presupuesto: string | null;
      }
    >('SELECT fecha_fin_real, porcentaje_avance, horas_consumidas, numero_presupuesto FROM proyecto WHERE id = ?')
    .get(proyectoId);
  if (proyecto === undefined) {
    throw new ErrorDeValidacion(['El proyecto convertido ya no existe: no se puede revertir la conversión.']);
  }
  if (proyecto.fecha_fin_real !== null) {
    throw new ErrorDeValidacion(['El proyecto ya está cerrado: no se puede revertir la conversión.']);
  }
  if (proyecto.porcentaje_avance !== null || proyecto.horas_consumidas !== null) {
    throw new ErrorDeValidacion([
      'El proyecto ya tiene seguimiento de avance cargado: no se puede revertir la conversión.',
    ]);
  }
  const pausas = ctx.db
    .prepare<[string], { total: number }>('SELECT COUNT(*) AS total FROM proyecto_pausa WHERE proyecto_id = ?')
    .get(proyectoId);
  if ((pausas?.total ?? 0) > 0) {
    throw new ErrorDeValidacion(['El proyecto ya tuvo una pausa cargada: no se puede revertir la conversión.']);
  }
  if (huellaAsignaciones(ctx.db, 'proyecto_id', proyectoId) !== huellaAsignaciones(ctx.db, 'cotizacion_id', cotizacionId)) {
    throw new ErrorDeValidacion([
      'Las asignaciones del proyecto ya no coinciden con las de la cotización (se agregaron, editaron o ' +
        'borraron después de convertir): no se puede revertir la conversión.',
    ]);
  }

  const asignacionesDelProyecto = asignacionesParaAuditar(ctx.db, 'proyecto_id', proyectoId);
  const momento = ahora();
  // El N° de presupuesto del proyecto vuelve a la cotización (a pedido del usuario): si se cargó o cambió
  // en el proyecto después de convertir, la cotización lo recupera; si el proyecto no tiene, conserva el suyo.
  const numeroDeVuelta = proyecto.numero_presupuesto ?? cotizacion.numero_presupuesto;
  ctx.db.transaction(() => {
    // El orden importa: `cotizacion.proyecto_convertido_id` tiene una FK a proyecto(id),
    // asi que hay que soltar esa referencia ANTES de borrar el proyecto (si no, la
    // base rechaza el DELETE con "FOREIGN KEY constraint failed").
    ctx.db
      .prepare(
        `UPDATE cotizacion SET estado = '${ESTADO_COTIZACION_ACTIVO}', proyecto_convertido_id = NULL,
                                numero_presupuesto = ?, modificado_por = ?, modificado_en = ?
          WHERE id = ?`,
      )
      .run(numeroDeVuelta, ctx.usuarioId, momento, cotizacionId);
    ctx.db.prepare('DELETE FROM asignacion WHERE proyecto_id = ?').run(proyectoId);
    ctx.db.prepare('DELETE FROM proyecto WHERE id = ?').run(proyectoId);
  })();

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: proyectoId,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
    // El proyecto se llama igual que la cotizacion (mismo nombre desde la conversion):
    // el nombre ya lo identifica, no hace falta mostrar ids crudos.
    detalle: `Revertida la conversión de la cotización "${cotizacion.nombre}"`,
  });
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: cotizacionId,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      `Revertida la conversión: volvió a Activo y se borró el proyecto "${cotizacion.nombre}"` +
      (numeroDeVuelta !== cotizacion.numero_presupuesto
        ? `. N° de presupuesto: ${cotizacion.numero_presupuesto ?? '(vacío)'} → ${numeroDeVuelta ?? '(vacío)'}`
        : ''),
  });
  auditarBajasDeAsignaciones(ctx, asignacionesDelProyecto, cotizacion.nombre, 'Se revirtió la conversión de la cotización.');
}

// ---------------------------------------------------------------------------
// Parámetros
// ---------------------------------------------------------------------------

export interface ParametroListado {
  clave: string;
  valor: number;
  descripcion: string | null;
  modificadoEn: string | null;
}

export function listarParametros(db: BaseDatos): ParametroListado[] {
  return db
    .prepare<[], { clave: string; valor: number; descripcion: string | null; modificado_en: string | null }>(
      'SELECT clave, valor, descripcion, modificado_en FROM parametro ORDER BY clave',
    )
    .all()
    .map((f) => ({ clave: f.clave, valor: f.valor, descripcion: f.descripcion, modificadoEn: f.modificado_en }));
}

export interface CambiosParametro {
  /** Si se omite, el valor numerico queda como estaba. */
  valor?: number;
  /** Si se omite, la descripcion queda como estaba (para editar solo el valor, sin tocarla). */
  descripcion?: string | null;
}

/**
 * Actualiza un parámetro general existente (sección 21): su valor numérico, su
 * descripción (aclaración editable con doble click, a pedido del usuario), o ambos.
 * No crea claves nuevas: solo permite editar las que ya están en el modelo, para no
 * dejar que un tipeo cree un parámetro que el motor nunca va a leer.
 */
export function actualizarParametro(
  ctx: Contexto,
  clave: string,
  cambios: CambiosParametro,
  modificadoEnEsperado?: string | null,
): void {
  if (cambios.valor !== undefined && !Number.isFinite(cambios.valor)) {
    throw new ErrorDeValidacion(['El valor tiene que ser un número.']);
  }
  if (cambios.valor !== undefined) exigir(validarRangoDeParametro(clave, cambios.valor));
  const actual = ctx.db
    .prepare<[string], { valor: number; descripcion: string | null }>(
      'SELECT valor, descripcion FROM parametro WHERE clave = ?',
    )
    .get(clave);
  if (actual === undefined) throw new ErrorDeValidacion([`El parámetro "${clave}" no existe.`]);

  const valor = cambios.valor ?? actual.valor;
  const descripcionTrim =
    cambios.descripcion === undefined
      ? actual.descripcion
      : cambios.descripcion === null || cambios.descripcion.trim() === ''
        ? null
        : cambios.descripcion.trim();

  const resultado = ctx.db
    .prepare(
      `UPDATE parametro SET valor = ?, descripcion = ?, modificado_por = ?, modificado_en = ?
        WHERE clave = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(valor, descripcionTrim, ctx.usuarioId, ahora(), clave, ...parametrosVersion(modificadoEnEsperado));
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'parametro', clave, `El parámetro "${clave}" no existe.`, 'clave');
  }

  registrarAuditoria(ctx.db, {
    entidad: 'parametro',
    entidadId: clave,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: formatearCambios([
      { etiqueta: 'Valor', anterior: actual.valor, nuevo: valor },
      { etiqueta: 'Descripción', anterior: actual.descripcion, nuevo: descripcionTrim },
    ]),
  });
}
