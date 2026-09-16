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
} from '../motor/reglas';
import { lunesDe } from '../motor/calendario';
import type { DatosModelo, ISODate } from '../motor/tipos';
import { ahora, nuevoId, registrarAuditoria, USUARIO_IMPORTACION, USUARIO_SISTEMA, type BaseDatos } from './db';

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
  exigir(limpio === '' ? ['El nombre no puede estar vacio.'] : []);
  const existente = db
    .prepare<[string], { id: string }>('SELECT id FROM usuario WHERE nombre = ? AND activo = 1')
    .get(limpio);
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
  exigir(limpio === '' ? ['El nombre del area no puede estar vacio.'] : []);
  const existente = db
    .prepare<[string], { id: string }>('SELECT id FROM area WHERE nombre = ?')
    .get(limpio);
  if (existente !== undefined) throw new ErrorDeValidacion([`El area "${limpio}" ya existe.`]);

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
  exigir(limpio === '' ? ['El nombre de la subarea no puede estar vacio.'] : []);
  const area = db.prepare<[string], { id: string }>('SELECT id FROM area WHERE id = ?').get(areaId);
  if (area === undefined) throw new ErrorDeValidacion(['El area indicada no existe.']);
  const existente = db
    .prepare<[string, string], { id: string }>('SELECT id FROM subarea WHERE area_id = ? AND nombre = ?')
    .get(areaId, limpio);
  if (existente !== undefined) throw new ErrorDeValidacion([`La subarea "${limpio}" ya existe en esa area.`]);

  const id = nuevoId();
  db.prepare(
    'INSERT INTO subarea (id, area_id, nombre, creado_por, creado_en) VALUES (?, ?, ?, ?, ?)',
  ).run(id, areaId, limpio, usuarioId, ahora());
  registrarAuditoria(db, { entidad: 'subarea', entidadId: id, accion: 'alta', usuarioId, detalle: limpio });
  return { id };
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

  const duplicado = db
    .prepare<[string], { id: string }>('SELECT id FROM colaborador WHERE nombre = ?')
    .get(nombre);
  if (duplicado !== undefined && duplicado.id !== idExistente) {
    errores.push(`Ya existe un colaborador llamado "${nombre}".`);
  }

  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El area indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subarea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subarea no pertenece al area elegida.');
  }

  errores.push(...validarHorasPositivas(entrada.horasPorSemana, 'Horas por semana', true));
  errores.push(...validarRangoDeFechas(entrada.fechaAlta, entrada.fechaBaja, 'Fecha de alta', 'Fecha de baja'));
  exigir(errores);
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
  exigir(validarRangoDeFechas(actual.fecha_alta, fechaBaja, 'Fecha de alta', 'Fecha de baja'));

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
    detalle: 'Se quito la fecha de baja.',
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
  if (idExistente === undefined) {
    ctx.db
      .prepare(
        `INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, entrada.colaboradorId, semana, entrada.horasExtra, ctx.usuarioId, momento);
  } else {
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
    detalle: `Semana ${semana}.`,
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
  const resultado = ctx.db.prepare('DELETE FROM ausencia WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La ausencia no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'ausencia',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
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

export function crearExcepcion(ctx: Contexto, entrada: EntradaExcepcion): { id: string } {
  const errores = [
    ...validarRangoDeFechas(entrada.fecha, null, 'Fecha'),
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
    ...validarHorasPositivas(entrada.horasADescontar, 'Horas a descontar', true),
  ];
  if (entrada.motivo.trim() === '') errores.push('El motivo es obligatorio.');
  exigir(errores);

  const resultado = ctx.db
    .prepare(
      `UPDATE excepcion_semanal
          SET semana = ?, motivo = ?, horas_a_descontar = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      lunesDe(entrada.fecha),
      entrada.motivo.trim(),
      entrada.horasADescontar,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'excepcion_semanal', id, 'La excepcion no existe.');
  }
  registrarAuditoria(ctx.db, {
    entidad: 'excepcion_semanal',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
  });
}

export function borrarExcepcion(ctx: Contexto, id: string): void {
  const resultado = ctx.db.prepare('DELETE FROM excepcion_semanal WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La excepcion no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'excepcion_semanal',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
  });
}

// ---------------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------------

export interface ProyectoListado {
  id: string;
  nombre: string;
  numeroPresupuesto: string | null;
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
}

export function listarProyectos(db: BaseDatos): ProyectoListado[] {
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        numero_presupuesto: string | null;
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
      }
    >(
      `SELECT p.id, p.nombre, p.numero_presupuesto, p.cliente, p.area_id, a.nombre AS area, p.subarea_id, s.nombre AS subarea,
              p.horas_totales, p.fecha_inicio, p.fecha_deadline, p.fecha_fin_real, p.peso_prioridad,
              p.observaciones, p.modificado_en,
              (SELECT COUNT(*) FROM asignacion x WHERE x.proyecto_id = p.id) AS asignaciones
         FROM proyecto p
         JOIN area a ON a.id = p.area_id
         LEFT JOIN subarea s ON s.id = p.subarea_id
        ORDER BY p.fecha_inicio DESC, p.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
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
    }));
}

export interface EntradaProyecto {
  nombre: string;
  numeroPresupuesto: string | null;
  cliente: string | null;
  areaId: string;
  subareaId: string | null;
  horasPresupuestadas: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  fechaFinReal: ISODate | null;
  pesoPrioridad: number | null;
  observaciones: string | null;
}

function validarProyecto(db: BaseDatos, entrada: EntradaProyecto, idExistente?: string): void {
  const errores: string[] = [];
  const nombre = entrada.nombre.trim();
  if (nombre === '') errores.push('El nombre del proyecto es obligatorio.');

  const duplicado = db
    .prepare<[string], { id: string }>('SELECT id FROM proyecto WHERE nombre = ?')
    .get(nombre);
  if (duplicado !== undefined && duplicado.id !== idExistente) {
    errores.push(`Ya existe un proyecto llamado "${nombre}".`);
  }
  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El area indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subarea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subarea no pertenece al area elegida.');
  }
  errores.push(...validarHorasPositivas(entrada.horasPresupuestadas, 'Horas presupuestadas', true));
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaDeadline, 'Fecha de inicio', 'Fecha limite'),
  );
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaFinReal, 'Fecha de inicio', 'Fecha de fin real'),
  );
  if (entrada.pesoPrioridad !== null) {
    errores.push(...validarHorasPositivas(entrada.pesoPrioridad, 'Peso de prioridad', false));
  }
  exigir(errores);
}

export function crearProyecto(ctx: Contexto, entrada: EntradaProyecto): { id: string } {
  validarProyecto(ctx.db, entrada);
  const id = nuevoId();
  ctx.db
    .prepare(
      `INSERT INTO proyecto
         (id, nombre, numero_presupuesto, cliente, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          fecha_fin_real, peso_prioridad, observaciones, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.cliente,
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
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: entrada.nombre.trim(),
  });
  return { id };
}

export function actualizarProyecto(
  ctx: Contexto,
  id: string,
  entrada: EntradaProyecto,
  modificadoEnEsperado?: string | null,
): void {
  validarProyecto(ctx.db, entrada, id);
  const resultado = ctx.db
    .prepare(
      `UPDATE proyecto
          SET nombre = ?, numero_presupuesto = ?, cliente = ?, area_id = ?, subarea_id = ?, horas_totales = ?,
              fecha_inicio = ?, fecha_deadline = ?, fecha_fin_real = ?, peso_prioridad = ?, observaciones = ?,
              modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.cliente,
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
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
  });
}

export interface CambiosSeguimientoProyecto {
  porcentajeAvance?: number | null;
  horasConsumidas?: number | null;
}

/**
 * Seguimiento manual de avance (independiente de las asignaciones, D18): edición
 * puntual desde Detalle por proyecto (doble click), separada a propósito del
 * formulario completo de `actualizarProyecto`. Horas presupuestadas queda afuera a
 * propósito: es el presupuesto fijo del proyecto y sólo se edita desde el formulario
 * de Datos › Proyectos (decisión del usuario, no default).
 */
export function actualizarSeguimientoProyecto(
  ctx: Contexto,
  id: string,
  cambios: CambiosSeguimientoProyecto,
): void {
  const actual = ctx.db
    .prepare<[string], { porcentaje_avance: number | null; horas_consumidas: number | null }>(
      'SELECT porcentaje_avance, horas_consumidas FROM proyecto WHERE id = ?',
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);

  const porcentajeAvance =
    cambios.porcentajeAvance !== undefined ? cambios.porcentajeAvance : actual.porcentaje_avance;
  const horasConsumidas =
    cambios.horasConsumidas !== undefined ? cambios.horasConsumidas : actual.horas_consumidas;

  const errores = [...validarHorasPositivas(horasConsumidas, 'Horas consumidas', false)];
  if (porcentajeAvance !== null && (porcentajeAvance < 0 || porcentajeAvance > 100)) {
    errores.push('El porcentaje de avance va de 0 a 100.');
  }
  exigir(errores);

  ctx.db
    .prepare(
      `UPDATE proyecto
          SET porcentaje_avance = ?, horas_consumidas = ?,
              modificado_por = ?, modificado_en = ?
        WHERE id = ?`,
    )
    .run(porcentajeAvance, horasConsumidas, ctx.usuarioId, ahora(), id);

  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: 'Seguimiento de avance actualizado.',
  });
}

/** Cierre del proyecto: se completa la fecha de fin real (sección 21). */
export function cerrarProyecto(ctx: Contexto, id: string, fechaFinReal: ISODate): void {
  const actual = ctx.db
    .prepare<[string], { nombre: string; fecha_inicio: string }>(
      'SELECT nombre, fecha_inicio FROM proyecto WHERE id = ?',
    )
    .get(id);
  if (actual === undefined) throw new ErrorDeValidacion(['El proyecto no existe.']);
  exigir(
    validarRangoDeFechas(actual.fecha_inicio, fechaFinReal, 'Fecha de inicio', 'Fecha de fin real'),
  );
  ctx.db
    .prepare('UPDATE proyecto SET fecha_fin_real = ?, modificado_por = ?, modificado_en = ? WHERE id = ?')
    .run(fechaFinReal, ctx.usuarioId, ahora(), id);
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle: `${actual.nombre} cerrado el ${fechaFinReal}.`,
  });
}

export function borrarProyecto(ctx: Contexto, id: string): void {
  const asignaciones = ctx.db
    .prepare<[string], { total: number }>('SELECT COUNT(*) AS total FROM asignacion WHERE proyecto_id = ?')
    .get(id);
  if ((asignaciones?.total ?? 0) > 0) {
    throw new ErrorDeValidacion([
      `El proyecto tiene ${asignaciones!.total} asignacion(es). Borralas primero, o cerra el proyecto con su fecha de fin real en lugar de eliminarlo.`,
    ]);
  }
  const resultado = ctx.db.prepare('DELETE FROM proyecto WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['El proyecto no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'proyecto',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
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
      }
    >(
      `SELECT x.id, x.colaborador_id, c.nombre AS colaborador, a.nombre AS area, s.nombre AS subarea,
              x.proyecto_id, x.cotizacion_id, p.nombre AS proyecto, q.nombre AS cotizacion,
              x.fecha_desde, x.fecha_hasta, x.modo, x.peso_dedicacion, x.horas_asignadas, x.fecha_derivada,
              x.modificado_en
         FROM asignacion x
         JOIN colaborador c ON c.id = x.colaborador_id
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
         LEFT JOIN proyecto p ON p.id = x.proyecto_id
         LEFT JOIN cotizacion q ON q.id = x.cotizacion_id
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
    }));
}

export interface EntradaAsignacion {
  colaboradorId: string;
  proyectoId: string | null;
  cotizacionId: string | null;
  fechaDesde: ISODate;
  fechaHasta: ISODate | null;
  modo: 'porcentaje' | 'horas';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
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
  const propuesta: AsignacionPropuesta = { ...entrada, id: idExistente };
  const validacion = validarAsignacion(datos, propuesta, hoy);
  if (!validacion.valido) throw new ErrorDeValidacion(validacion.errores, validacion);

  const momento = ahora();
  const id = idExistente ?? nuevoId();

  if (idExistente === undefined) {
    ctx.db
      .prepare(
        `INSERT INTO asignacion
           (id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
            peso_dedicacion, horas_asignadas, fecha_derivada, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        entrada.colaboradorId,
        entrada.proyectoId,
        entrada.cotizacionId,
        entrada.fechaDesde,
        entrada.fechaHasta,
        entrada.modo,
        entrada.pesoDedicacion,
        entrada.horasAsignadas,
        ctx.usuarioId,
        momento,
      );
  } else {
    const resultado = ctx.db
      .prepare(
        `UPDATE asignacion
            SET colaborador_id = ?, proyecto_id = ?, cotizacion_id = ?, fecha_desde = ?, fecha_hasta = ?,
                modo = ?, peso_dedicacion = ?, horas_asignadas = ?, fecha_derivada = 0,
                modificado_por = ?, modificado_en = ?
          WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
      )
      .run(
        entrada.colaboradorId,
        entrada.proyectoId,
        entrada.cotizacionId,
        entrada.fechaDesde,
        entrada.fechaHasta,
        entrada.modo,
        entrada.pesoDedicacion,
        entrada.horasAsignadas,
        ctx.usuarioId,
        momento,
        idExistente,
        ...parametrosVersion(modificadoEnEsperado),
      );
    if (resultado.changes === 0) {
      errorDeActualizacionFallida(ctx.db, 'asignacion', idExistente, 'La asignacion no existe.');
    }
  }

  registrarAuditoria(ctx.db, {
    entidad: 'asignacion',
    entidadId: id,
    accion: idExistente === undefined ? 'alta' : 'edicion',
    usuarioId: ctx.usuarioId,
  });
  return { id, avisos: validacion.avisos };
}

export function borrarAsignacion(ctx: Contexto, id: string): void {
  const resultado = ctx.db.prepare('DELETE FROM asignacion WHERE id = ?').run(id);
  if (resultado.changes === 0) throw new ErrorDeValidacion(['La asignacion no existe.']);
  registrarAuditoria(ctx.db, {
    entidad: 'asignacion',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
  });
}

// ---------------------------------------------------------------------------
// Cotizaciones
// ---------------------------------------------------------------------------

export interface CotizacionListada {
  id: string;
  nombre: string;
  numeroPresupuesto: string | null;
  cliente: string | null;
  areaId: string;
  area: string;
  subareaId: string | null;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  probabilidadIngreso: number | null;
  estado: string;
  observaciones: string | null;
  proyectoConvertidoId: string | null;
  asignaciones: number;
  modificadoEn: string | null;
}

export function listarCotizaciones(db: BaseDatos): CotizacionListada[] {
  return db
    .prepare<
      [],
      {
        id: string;
        nombre: string;
        numero_presupuesto: string | null;
        cliente: string | null;
        area_id: string;
        area: string;
        subarea_id: string | null;
        subarea: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        peso_prioridad: number | null;
        probabilidad_ingreso: number | null;
        estado: string;
        observaciones: string | null;
        proyecto_convertido_id: string | null;
        asignaciones: number;
        modificado_en: string | null;
      }
    >(
      `SELECT q.id, q.nombre, q.numero_presupuesto, q.cliente, q.area_id, a.nombre AS area, q.subarea_id, s.nombre AS subarea,
              q.horas_totales, q.fecha_inicio, q.fecha_deadline, q.peso_prioridad,
              q.probabilidad_ingreso, q.estado, q.observaciones, q.proyecto_convertido_id, q.modificado_en,
              (SELECT COUNT(*) FROM asignacion x WHERE x.cotizacion_id = q.id) AS asignaciones
         FROM cotizacion q
         JOIN area a ON a.id = q.area_id
         LEFT JOIN subarea s ON s.id = q.subarea_id
        ORDER BY q.fecha_inicio DESC, q.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
      cliente: f.cliente,
      areaId: f.area_id,
      area: f.area,
      subareaId: f.subarea_id,
      subarea: f.subarea,
      horasTotales: f.horas_totales,
      fechaInicio: f.fecha_inicio,
      fechaDeadline: f.fecha_deadline,
      pesoPrioridad: f.peso_prioridad,
      probabilidadIngreso: f.probabilidad_ingreso,
      estado: f.estado,
      observaciones: f.observaciones,
      proyectoConvertidoId: f.proyecto_convertido_id,
      asignaciones: f.asignaciones,
      modificadoEn: f.modificado_en,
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
  cliente: string | null;
  areaId: string;
  subareaId: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  probabilidadIngreso: number | null;
  estado: string;
  observaciones: string | null;
}

function validarCotizacion(db: BaseDatos, entrada: EntradaCotizacion): void {
  const errores: string[] = [];
  if (entrada.nombre.trim() === '') errores.push('El nombre de la cotizacion es obligatorio.');
  if (db.prepare('SELECT id FROM area WHERE id = ?').get(entrada.areaId) === undefined) {
    errores.push('El area indicada no existe en el maestro.');
  }
  if (entrada.subareaId !== null) {
    const sub = db
      .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
      .get(entrada.subareaId);
    if (sub === undefined) errores.push('La subarea indicada no existe en el maestro.');
    else if (sub.area_id !== entrada.areaId) errores.push('La subarea no pertenece al area elegida.');
  }
  if (db.prepare('SELECT nombre FROM estado_cotizacion WHERE nombre = ?').get(entrada.estado) === undefined) {
    errores.push(`El estado "${entrada.estado}" no existe en la lista de estados.`);
  }
  errores.push(...validarHorasPositivas(entrada.horasTotales, 'Horas totales', true));
  errores.push(
    ...validarRangoDeFechas(entrada.fechaInicio, entrada.fechaDeadline, 'Fecha de inicio', 'Fecha limite'),
  );
  if (
    entrada.probabilidadIngreso !== null &&
    (entrada.probabilidadIngreso < 0 || entrada.probabilidadIngreso > 100)
  ) {
    errores.push('La probabilidad de ingreso va de 0 a 100.');
  }
  exigir(errores);
}

export function crearCotizacion(ctx: Contexto, entrada: EntradaCotizacion): { id: string } {
  validarCotizacion(ctx.db, entrada);
  const id = nuevoId();
  ctx.db
    .prepare(
      `INSERT INTO cotizacion
         (id, nombre, numero_presupuesto, cliente, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          peso_prioridad, probabilidad_ingreso, estado, observaciones, proyecto_convertido_id,
          creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .run(
      id,
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.cliente,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasTotales,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.pesoPrioridad,
      entrada.probabilidadIngreso,
      entrada.estado,
      entrada.observaciones,
      ctx.usuarioId,
      ahora(),
    );
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'alta',
    usuarioId: ctx.usuarioId,
    detalle: entrada.nombre.trim(),
  });
  return { id };
}

export function actualizarCotizacion(
  ctx: Contexto,
  id: string,
  entrada: EntradaCotizacion,
  modificadoEnEsperado?: string | null,
): void {
  validarCotizacion(ctx.db, entrada);
  const resultado = ctx.db
    .prepare(
      `UPDATE cotizacion
          SET nombre = ?, numero_presupuesto = ?, cliente = ?, area_id = ?, subarea_id = ?, horas_totales = ?,
              fecha_inicio = ?, fecha_deadline = ?, peso_prioridad = ?, probabilidad_ingreso = ?, estado = ?,
              observaciones = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ? AND ${fragmentoVersion('modificado_en')}`,
    )
    .run(
      entrada.nombre.trim(),
      entrada.numeroPresupuesto,
      entrada.cliente,
      entrada.areaId,
      entrada.subareaId,
      entrada.horasTotales,
      entrada.fechaInicio,
      entrada.fechaDeadline,
      entrada.pesoPrioridad,
      entrada.probabilidadIngreso,
      entrada.estado,
      entrada.observaciones,
      ctx.usuarioId,
      ahora(),
      id,
      ...parametrosVersion(modificadoEnEsperado),
    );
  if (resultado.changes === 0) {
    errorDeActualizacionFallida(ctx.db, 'cotizacion', id, 'La cotizacion no existe.');
  }
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
  });
}

export function borrarCotizacion(ctx: Contexto, id: string): void {
  const convertida = ctx.db
    .prepare<[string], { proyecto_convertido_id: string | null }>(
      'SELECT proyecto_convertido_id FROM cotizacion WHERE id = ?',
    )
    .get(id);
  if (convertida === undefined) throw new ErrorDeValidacion(['La cotizacion no existe.']);
  if (convertida.proyecto_convertido_id !== null) {
    // Sección 13: la cotización convertida se conserva con su historial.
    throw new ErrorDeValidacion([
      'Esta cotizacion ya fue convertida en proyecto y se conserva como historial: no se puede borrar.',
    ]);
  }
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM asignacion WHERE cotizacion_id = ?').run(id);
    ctx.db.prepare('DELETE FROM cotizacion WHERE id = ?').run(id);
  })();
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'baja',
    usuarioId: ctx.usuarioId,
  });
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
 */
export function convertirCotizacion(ctx: Contexto, id: string): ResultadoConversion {
  const fila = ctx.db
    .prepare<
      [string],
      {
        proyecto_convertido_id: string | null;
        nombre: string;
        numero_presupuesto: string | null;
        cliente: string | null;
        area_id: string;
        subarea_id: string | null;
        horas_totales: number;
        fecha_inicio: string;
        fecha_deadline: string | null;
        peso_prioridad: number | null;
        observaciones: string | null;
      }
    >(
      `SELECT proyecto_convertido_id, nombre, numero_presupuesto, cliente, area_id, subarea_id, horas_totales,
              fecha_inicio, fecha_deadline, peso_prioridad, observaciones
         FROM cotizacion WHERE id = ?`,
    )
    .get(id);
  if (fila === undefined) throw new ErrorDeValidacion(['La cotizacion no existe.']);
  if (fila.proyecto_convertido_id !== null) {
    throw new ErrorDeValidacion(['Esta cotizacion ya fue convertida en proyecto.']);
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
      }
    >(
      `SELECT colaborador_id, fecha_desde, fecha_hasta, modo, peso_dedicacion, horas_asignadas
         FROM asignacion WHERE cotizacion_id = ?`,
    )
    .all(id);

  const proyectoId = nuevoId();
  const momento = ahora();

  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO proyecto
           (id, nombre, numero_presupuesto, cliente, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
            fecha_fin_real, peso_prioridad, observaciones, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        proyectoId,
        fila.nombre,
        fila.numero_presupuesto,
        fila.cliente,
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

    for (const a of asignacionesPotenciales) {
      ctx.db
        .prepare(
          `INSERT INTO asignacion
             (id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
              peso_dedicacion, horas_asignadas, fecha_derivada, creado_por, creado_en)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          nuevoId(),
          a.colaborador_id,
          proyectoId,
          a.fecha_desde,
          a.fecha_hasta,
          a.modo,
          a.peso_dedicacion,
          a.horas_asignadas,
          ctx.usuarioId,
          momento,
        );
    }

    ctx.db
      .prepare(
        `UPDATE cotizacion
            SET estado = 'Convertida en proyecto', proyecto_convertido_id = ?,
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
    detalle: `Convertido desde la cotizacion "${fila.nombre}" (${id})`,
  });
  registrarAuditoria(ctx.db, {
    entidad: 'cotizacion',
    entidadId: id,
    accion: 'conversion',
    usuarioId: ctx.usuarioId,
    detalle: `Convertida en el proyecto ${proyectoId}`,
  });

  return { proyectoId, asignacionesCopiadas: asignacionesPotenciales.length };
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
    throw new ErrorDeValidacion(['El valor tiene que ser un numero.']);
  }
  const actual = ctx.db
    .prepare<[string], { valor: number; descripcion: string | null }>(
      'SELECT valor, descripcion FROM parametro WHERE clave = ?',
    )
    .get(clave);
  if (actual === undefined) throw new ErrorDeValidacion([`El parametro "${clave}" no existe.`]);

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
    errorDeActualizacionFallida(ctx.db, 'parametro', clave, `El parametro "${clave}" no existe.`, 'clave');
  }

  registrarAuditoria(ctx.db, {
    entidad: 'parametro',
    entidadId: clave,
    accion: 'edicion',
    usuarioId: ctx.usuarioId,
    detalle:
      cambios.valor !== undefined && cambios.descripcion !== undefined
        ? `Nuevo valor: ${valor}. Descripcion editada.`
        : cambios.valor !== undefined
          ? `Nuevo valor: ${valor}.`
          : 'Descripcion editada.',
  });
}
