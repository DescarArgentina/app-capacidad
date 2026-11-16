/**
 * Apertura de la base de datos y carga inicial de catálogos.
 *
 * SQLite en un único archivo local (D2). El esquema vive en `esquema.sql` y se
 * aplica de forma idempotente al abrir, así que arrancar de cero y arrancar sobre
 * una base existente siguen el mismo camino.
 */

import Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ESTADO_COTIZACION_ACTIVO,
  ESTADO_COTIZACION_INACTIVO,
  ESTADO_COTIZACION_PROYECTO_EN_CURSO,
} from '../motor/tipos';

export type BaseDatos = Database.Database;

const AQUI = dirname(fileURLToPath(import.meta.url));

/** Usuario con el que se atribuyen los cambios mientras no haya login (sección 23). */
export const USUARIO_SISTEMA = 'sistema';
/** Usuario con el que se atribuyen los registros creados por el importador. */
export const USUARIO_IMPORTACION = 'importacion';

/** Ruta por omisión del archivo de base de datos, en la raíz del proyecto. */
export function rutaBasePorOmision(): string {
  return resolve(AQUI, '../../datos/capacidad.db');
}

export function ahora(): string {
  return new Date().toISOString();
}

export function nuevoId(): string {
  return crypto.randomUUID();
}

/**
 * Estados de cotización (D37): son tres fijos. Viven en una tabla, pero `migrarEstadosDeCotizacion`
 * borra los demás en cada apertura, así que agregar uno requiere tocar esta lista.
 */
export { ESTADO_COTIZACION_ACTIVO, ESTADO_COTIZACION_INACTIVO, ESTADO_COTIZACION_PROYECTO_EN_CURSO };

const ESTADOS_COTIZACION: ReadonlyArray<{ nombre: string; orden: number; esTerminal: boolean }> = [
  { nombre: ESTADO_COTIZACION_ACTIVO, orden: 10, esTerminal: false },
  { nombre: ESTADO_COTIZACION_INACTIVO, orden: 20, esTerminal: true },
  { nombre: ESTADO_COTIZACION_PROYECTO_EN_CURSO, orden: 30, esTerminal: true },
];

/** Tipos de ausencia que trae el Excel de origen. La lista es ampliable (sección 22). */
const TIPOS_AUSENCIA: ReadonlyArray<{ clave: string; etiqueta: string; orden: number }> = [
  { clave: 'vacaciones', etiqueta: 'Vacaciones', orden: 10 },
  { clave: 'enfermedad', etiqueta: 'Enfermedad', orden: 20 },
  { clave: 'estudio', etiqueta: 'Estudio', orden: 30 },
  { clave: 'otros', etiqueta: 'Otros', orden: 40 },
];

export interface OpcionesApertura {
  ruta?: string;
  /** `true` para una base en memoria (se usa en las pruebas automatizadas). */
  enMemoria?: boolean;
}

export function abrirBase(opciones: OpcionesApertura = {}): BaseDatos {
  const ruta = opciones.enMemoria === true ? ':memory:' : (opciones.ruta ?? rutaBasePorOmision());

  // Crea la carpeta contenedora si todavía no existe.
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });

  const db = new Database(ruta);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const esquema = readFileSync(resolve(AQUI, 'esquema.sql'), 'utf8');
  db.exec(esquema);

  migrarColumnasNuevas(db);
  sembrarCatalogos(db);
  migrarEstadosDeCotizacion(db);
  return db;
}

/**
 * Los estados de cotizacion eran 8 (Borrador, En analisis, Cotizada, Probable, Aprobada,
 * Rechazada, Convertida en proyecto, Cancelada) y ahora son 3. Idempotente: pasa lo
 * existente a los nuevos y retira los viejos de la lista una vez que nadie los usa.
 *  - convertida (tiene proyecto)         -> Proyecto en curso
 *  - Rechazada / Cancelada               -> Inactivo
 *  - cualquier otro estado viejo         -> Activo
 */
export function migrarEstadosDeCotizacion(db: BaseDatos): void {
  const nuevos = ESTADOS_COTIZACION.map((e) => e.nombre);
  const marcas = nuevos.map(() => '?').join(', ');
  db.transaction(() => {
    db.prepare(
      `UPDATE cotizacion SET estado = ? WHERE proyecto_convertido_id IS NOT NULL AND estado <> ?`,
    ).run(ESTADO_COTIZACION_PROYECTO_EN_CURSO, ESTADO_COTIZACION_PROYECTO_EN_CURSO);
    db.prepare(
      `UPDATE cotizacion SET estado = ? WHERE proyecto_convertido_id IS NULL AND estado IN ('Rechazada', 'Cancelada')`,
    ).run(ESTADO_COTIZACION_INACTIVO);
    db.prepare(`UPDATE cotizacion SET estado = ? WHERE estado NOT IN (${marcas})`).run(
      ESTADO_COTIZACION_ACTIVO,
      ...nuevos,
    );
    db.prepare(`DELETE FROM estado_cotizacion WHERE nombre NOT IN (${marcas})`).run(...nuevos);
  })();
}

/**
 * `CREATE TABLE IF NOT EXISTS` no agrega columnas a una tabla que ya existe: una base
 * creada antes de que esquema.sql sumara una columna se queda sin ella para siempre si
 * no se hace algo. Esto agrega, de forma idempotente, las columnas que se fueron
 * sumando despues de la primera version del esquema.
 */
function migrarColumnasNuevas(db: BaseDatos): void {
  agregarColumnaSiFalta(db, 'proyecto', 'numero_presupuesto', 'TEXT');
  agregarColumnaSiFalta(db, 'cotizacion', 'numero_presupuesto', 'TEXT');
  agregarColumnaSiFalta(db, 'proyecto', 'porcentaje_avance', 'REAL');
  agregarColumnaSiFalta(db, 'proyecto', 'horas_consumidas', 'REAL');
  agregarColumnaSiFalta(db, 'proyecto', 'cliente_id', 'TEXT REFERENCES cliente(id)');
  agregarColumnaSiFalta(db, 'cotizacion', 'cliente_id', 'TEXT REFERENCES cliente(id)');
  agregarColumnaSiFalta(db, 'proyecto', 'porcentaje_facturacion', 'REAL');
  agregarColumnaSiFalta(db, 'proyecto', 'facturacion_modificado_en', 'TEXT');
  agregarColumnaSiFalta(db, 'cotizacion', 'id_hubspot', 'TEXT');
  agregarColumnaSiFalta(db, 'cotizacion', 'fecha_cotizada', 'TEXT');
  agregarColumnaSiFalta(
    db,
    'asignacion',
    'porcentaje_sobre',
    "TEXT NOT NULL DEFAULT 'persona' CHECK (porcentaje_sobre IN ('persona', 'proyecto'))",
  );
  agregarColumnaSiFalta(
    db,
    'asignacion',
    'tope_porcentaje_proyecto',
    'REAL CHECK (tope_porcentaje_proyecto IS NULL OR (tope_porcentaje_proyecto > 0 AND tope_porcentaje_proyecto <= 1))',
  );
  agregarColumnaSiFalta(
    db,
    'asignacion',
    'tope_horas_proyecto',
    'REAL CHECK (tope_horas_proyecto IS NULL OR tope_horas_proyecto > 0)',
  );
  agregarColumnaSiFalta(db, 'asignacion', 'formato_nuevo', 'INTEGER NOT NULL DEFAULT 0 CHECK (formato_nuevo IN (0, 1))');
  agregarColumnaSiFalta(db, 'asignacion', 'area_representada_id', 'TEXT REFERENCES area(id)');
  agregarColumnaSiFalta(db, 'asignacion', 'subarea_representada_id', 'TEXT REFERENCES subarea(id)');
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS ix_cotizacion_id_hubspot
       ON cotizacion(id_hubspot) WHERE id_hubspot IS NOT NULL`,
  );
  migrarClientesDeTextoLibre(db);
}

/**
 * `cliente` era antes un campo de texto libre en proyecto/cotizacion. Ahora es una
 * entidad propia (tabla `cliente`, con ABM). Esta migracion es idempotente: por cada
 * fila que todavia tiene el nombre viejo en la columna de texto (`cliente_legacy`) y no
 * tiene `cliente_id` cargado, busca o crea el cliente correspondiente y completa el id.
 * No hace nada en una base nueva (ahi ni siquiera existe la columna de texto vieja).
 */
function migrarClientesDeTextoLibre(db: BaseDatos): void {
  for (const tabla of ['proyecto', 'cotizacion']) {
    const columnas = db.prepare(`PRAGMA table_info(${tabla})`).all() as Array<{ name: string }>;
    if (!columnas.some((c) => c.name === 'cliente')) continue;

    const pendientes = db
      .prepare<[], { id: string; cliente: string }>(
        `SELECT id, cliente FROM ${tabla} WHERE cliente_id IS NULL AND cliente IS NOT NULL AND trim(cliente) <> ''`,
      )
      .all();
    if (pendientes.length === 0) continue;

    const momento = ahora();
    const buscarCliente = db.prepare<[string], { id: string }>('SELECT id FROM cliente WHERE nombre = ?');
    const crearCliente = db.prepare(
      `INSERT INTO cliente (id, nombre, fecha_alta, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const actualizarFila = db.prepare(`UPDATE ${tabla} SET cliente_id = ? WHERE id = ?`);

    db.transaction(() => {
      for (const fila of pendientes) {
        const nombre = fila.cliente.trim();
        let cliente = buscarCliente.get(nombre);
        if (cliente === undefined) {
          const id = nuevoId();
          crearCliente.run(id, nombre, momento.slice(0, 10), USUARIO_SISTEMA, momento);
          cliente = { id };
        }
        actualizarFila.run(cliente.id, fila.id);
      }
    })();
  }
}

function agregarColumnaSiFalta(db: BaseDatos, tabla: string, columna: string, tipoSql: string): void {
  const columnas = db.prepare(`PRAGMA table_info(${tabla})`).all() as Array<{ name: string }>;
  if (columnas.some((c) => c.name === columna)) return;
  db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipoSql}`);
}

function sembrarCatalogos(db: BaseDatos): void {
  const momento = ahora();

  const insertarUsuario = db.prepare(
    `INSERT INTO usuario (id, nombre, email, activo, creado_en)
     VALUES (?, ?, NULL, 1, ?)
     ON CONFLICT(id) DO NOTHING`,
  );
  insertarUsuario.run(USUARIO_SISTEMA, 'Sistema', momento);
  insertarUsuario.run(USUARIO_IMPORTACION, 'Importacion de Excel', momento);

  const insertarEstado = db.prepare(
    `INSERT INTO estado_cotizacion (nombre, orden, es_terminal)
     VALUES (?, ?, ?)
     ON CONFLICT(nombre) DO NOTHING`,
  );
  for (const e of ESTADOS_COTIZACION) insertarEstado.run(e.nombre, e.orden, e.esTerminal ? 1 : 0);

  const insertarTipo = db.prepare(
    `INSERT INTO tipo_ausencia (clave, etiqueta, orden)
     VALUES (?, ?, ?)
     ON CONFLICT(clave) DO NOTHING`,
  );
  for (const t of TIPOS_AUSENCIA) insertarTipo.run(t.clave, t.etiqueta, t.orden);

  // Parametros que el modelo necesita y que pueden faltar en una base ya existente.
  // `DO NOTHING` deja intacto cualquier valor que el usuario ya haya cargado.
  const insertarParametro = db.prepare(
    `INSERT INTO parametro (clave, valor, descripcion, creado_por, creado_en)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(clave) DO NOTHING`,
  );
  for (const p of PARAMETROS_POR_OMISION) {
    insertarParametro.run(p.clave, p.valor, p.descripcion, USUARIO_SISTEMA, momento);
  }
  // El horizonte de proyeccion dejo de ser un parametro (D54): el motor lo calcula solo. Se quita de las bases que lo traian.
  db.prepare("DELETE FROM parametro WHERE clave = 'horizonte_semanas'").run();
  // Los objetivos en horas (semana y trimestre) se reemplazaron por un unico objetivo de ocupacion en porcentaje (D55).
  // Se quitan de las bases que los traian; el nuevo arranca en su valor por omision (80 %) mas arriba.
  db.prepare("DELETE FROM parametro WHERE clave IN ('objetivo_horas_semana', 'objetivo_horas_trimestre')").run();
}

/** Valores por omisión de los parámetros del modelo. */
const PARAMETROS_POR_OMISION: ReadonlyArray<{ clave: string; valor: number; descripcion: string }> = [
  {
    clave: 'objetivo_ocupacion',
    valor: 0.8,
    descripcion:
      'Objetivo de horas ocupadas (0 a 100 %) sobre la capacidad base: las horas de cada persona, sin descontar ' +
      'ausencias ni feriados (D55). Vale para la semana y para el trimestre, y al filtrar un area se calcula sobre ' +
      'la capacidad de lo filtrado. Editable desde aca o desde el Resumen trimestral (doble click).',
  },
  {
    clave: 'jornada_estandar_semanal',
    valor: 45,
    descripcion: 'Jornada semanal estandar (lunes a viernes, 9 h por dia). Escala las horas de feriado por jornada.',
  },
  // Ya lo usaba el motor con este mismo valor aunque no existiera en la tabla: ahora figura, asi se puede ver y
  // editar desde el panel de Parametros en una base nueva.
  {
    clave: 'eficiencia_base',
    valor: 1,
    descripcion: 'Porcentaje de disponibilidad esperada (0 a 100 %) para semanas sin historial de ausencias. 80 % = 36 h efectivas de 45 h.',
  },
];

/** Deja constancia de un cambio en la tabla de auditoría (sección 23). */
export function registrarAuditoria(
  db: BaseDatos,
  datos: {
    entidad: string;
    entidadId: string;
    accion: 'alta' | 'edicion' | 'baja' | 'importacion' | 'conversion';
    usuarioId: string;
    detalle?: string;
  },
): void {
  // Una edicion sin detalle es una edicion sin cambios reales (el detalle sale de
  // `formatearCambios`, que devuelve undefined cuando ningun campo cambio): a pedido
  // del usuario, abrir "Editar" y guardar sin tocar nada no debe ensuciar la
  // auditoria. Las demas acciones (alta, baja, importacion, conversion) siempre son
  // un evento real aunque no traigan detalle, asi que no se filtran.
  if (datos.accion === 'edicion' && datos.detalle === undefined) return;
  db.prepare(
    `INSERT INTO auditoria (entidad, entidad_id, accion, usuario_id, fecha, detalle)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    datos.entidad,
    datos.entidadId,
    datos.accion,
    datos.usuarioId,
    ahora(),
    datos.detalle ?? null,
  );
}

/** Borra todos los datos del modelo, dejando los catálogos. Se usa en la carga inicial. */
export function vaciarModelo(db: BaseDatos): void {
  const tablas = [
    'asignacion',
    'cotizacion',
    'proyecto',
    'ausencia_detalle',
    'ausencia',
    'excepcion_semanal',
    'colaborador',
    'cliente',
    'subarea',
    'area',
    'parametro',
    'auditoria',
  ];
  db.transaction(() => {
    for (const t of tablas) db.prepare(`DELETE FROM ${t}`).run();
  })();
}
