-- ---------------------------------------------------------------------------
-- Esquema de la base de datos (SQLite, ver D2).
--
-- Diseñado desde el inicio para lo que pide la sección 23:
--  * tabla `usuario` y columnas de auditoría (creado_por / modificado_por) en todas
--    las entidades, para poder enchufar login multiusuario sin rediseñar el modelo;
--  * tabla `auditoria` con el registro de quién cambió qué y cuándo;
--  * `estado_cotizacion` como tabla, para poder ampliar la lista de estados sin
--    tocar código (sección 15).
--
-- Área y Subárea son entidades separadas y estructuradas, nunca texto combinado
-- (sección 5). Las fechas se guardan como texto `YYYY-MM-DD` para que el orden
-- lexicográfico coincida con el cronológico.
-- ---------------------------------------------------------------------------

PRAGMA foreign_keys = ON;

-- --------------------------------------------------------------------------
-- Usuarios y auditoría (sección 23)
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS usuario (
  id            TEXT PRIMARY KEY,
  nombre        TEXT NOT NULL,
  email         TEXT UNIQUE,
  activo        INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auditoria (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entidad       TEXT NOT NULL,
  entidad_id    TEXT NOT NULL,
  accion        TEXT NOT NULL CHECK (accion IN ('alta', 'edicion', 'baja', 'importacion', 'conversion')),
  usuario_id    TEXT NOT NULL REFERENCES usuario(id),
  fecha         TEXT NOT NULL,
  detalle       TEXT
);

CREATE INDEX IF NOT EXISTS ix_auditoria_entidad ON auditoria(entidad, entidad_id);

-- --------------------------------------------------------------------------
-- Maestros de organización
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS area (
  id              TEXT PRIMARY KEY,
  nombre          TEXT NOT NULL UNIQUE,
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  modificado_por  TEXT REFERENCES usuario(id),
  modificado_en   TEXT
);

CREATE TABLE IF NOT EXISTS subarea (
  id              TEXT PRIMARY KEY,
  area_id         TEXT NOT NULL REFERENCES area(id),
  nombre          TEXT NOT NULL,
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  modificado_por  TEXT REFERENCES usuario(id),
  modificado_en   TEXT,
  UNIQUE (area_id, nombre)
);

-- --------------------------------------------------------------------------
-- Colaboradores. La baja es lógica: se completa `fecha_baja`, nunca se borra
-- el registro (sección 21).
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS colaborador (
  id                TEXT PRIMARY KEY,
  nombre            TEXT NOT NULL UNIQUE,
  area_id           TEXT NOT NULL REFERENCES area(id),
  subarea_id        TEXT REFERENCES subarea(id),
  horas_por_semana  REAL NOT NULL CHECK (horas_por_semana > 0),
  fecha_alta        TEXT NOT NULL,
  fecha_baja        TEXT,
  creado_por        TEXT NOT NULL REFERENCES usuario(id),
  creado_en         TEXT NOT NULL,
  modificado_por    TEXT REFERENCES usuario(id),
  modificado_en     TEXT,
  CHECK (fecha_baja IS NULL OR fecha_baja >= fecha_alta)
);

CREATE INDEX IF NOT EXISTS ix_colaborador_area ON colaborador(area_id, subarea_id);

-- --------------------------------------------------------------------------
-- Clientes. Mismo esquema de baja lógica que colaborador: se completa
-- `fecha_baja`, nunca se borra el registro.
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS cliente (
  id              TEXT PRIMARY KEY,
  nombre          TEXT NOT NULL UNIQUE,
  fecha_alta      TEXT NOT NULL,
  fecha_baja      TEXT,
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  modificado_por  TEXT REFERENCES usuario(id),
  modificado_en   TEXT,
  CHECK (fecha_baja IS NULL OR fecha_baja >= fecha_alta)
);

-- --------------------------------------------------------------------------
-- Ausencias. Los tipos de ausencia van en una tabla aparte porque la cantidad
-- de tipos puede variar (sección 22) y no queremos columnas fijas.
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ausencia (
  id              TEXT PRIMARY KEY,
  colaborador_id  TEXT NOT NULL REFERENCES colaborador(id),
  semana          TEXT NOT NULL,
  horas_extra     REAL NOT NULL DEFAULT 0 CHECK (horas_extra >= 0),
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  modificado_por  TEXT REFERENCES usuario(id),
  modificado_en   TEXT,
  UNIQUE (colaborador_id, semana)
);

CREATE INDEX IF NOT EXISTS ix_ausencia_semana ON ausencia(semana);

CREATE TABLE IF NOT EXISTS ausencia_detalle (
  ausencia_id  TEXT NOT NULL REFERENCES ausencia(id) ON DELETE CASCADE,
  tipo         TEXT NOT NULL,
  horas        REAL NOT NULL CHECK (horas >= 0),
  PRIMARY KEY (ausencia_id, tipo)
);

-- Catálogo de tipos de ausencia, ampliable sin tocar código.
CREATE TABLE IF NOT EXISTS tipo_ausencia (
  clave     TEXT PRIMARY KEY,
  etiqueta  TEXT NOT NULL,
  orden     INTEGER NOT NULL DEFAULT 0
);

-- --------------------------------------------------------------------------
-- Excepciones semanales / feriados: aplican a todos los colaboradores activos.
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS excepcion_semanal (
  id                 TEXT PRIMARY KEY,
  semana             TEXT NOT NULL,
  motivo             TEXT NOT NULL,
  horas_a_descontar  REAL NOT NULL CHECK (horas_a_descontar >= 0),
  creado_por         TEXT NOT NULL REFERENCES usuario(id),
  creado_en          TEXT NOT NULL,
  modificado_por     TEXT REFERENCES usuario(id),
  modificado_en      TEXT
);

CREATE INDEX IF NOT EXISTS ix_excepcion_semana ON excepcion_semanal(semana);

-- --------------------------------------------------------------------------
-- Proyectos confirmados. Es el modelo original: las cotizaciones solo lo leen
-- (sección 3), y solo se modifica por conversión explícita (sección 13).
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS proyecto (
  id                  TEXT PRIMARY KEY,
  nombre              TEXT NOT NULL UNIQUE,
  numero_presupuesto  TEXT,
  cliente_id          TEXT REFERENCES cliente(id),
  area_id             TEXT NOT NULL REFERENCES area(id),
  subarea_id          TEXT REFERENCES subarea(id),
  -- "Horas presupuestadas" en el codigo (tipoo Proyecto): el nombre de columna se
  -- mantiene por compatibilidad, es el mismo presupuesto fijo de siempre.
  horas_totales       REAL NOT NULL CHECK (horas_totales > 0),
  fecha_inicio        TEXT NOT NULL,
  fecha_deadline      TEXT,
  fecha_fin_real      TEXT,
  peso_prioridad      REAL CHECK (peso_prioridad IS NULL OR peso_prioridad >= 0),
  observaciones       TEXT,
  -- Seguimiento manual de avance (independiente del reparto de capacidad por
  -- asignaciones, D18): en cuanto ambas estan cargadas, "Hs Finales Estimadas"
  -- (horas_consumidas x100/porcentaje_avance) reemplaza horas_totales como base de
  -- calculo del motor (D31/32 en DECISIONES.md). porcentaje_avance en escala 0 a 100.
  porcentaje_avance    REAL CHECK (porcentaje_avance IS NULL OR porcentaje_avance >= 0),
  horas_consumidas     REAL CHECK (horas_consumidas IS NULL OR horas_consumidas >= 0),
  -- Facturacion (Detalle por proyecto, columna "Facturacion"): hs a facturar
  -- solicitadas por areas de servicio, en % (0 a 100). Ajena al calculo del motor,
  -- igual que porcentaje_avance/horas_consumidas. facturacion_modificado_en se
  -- actualiza solo cuando porcentaje_facturacion realmente cambia (no en cada guardado
  -- del formulario de seguimiento), para poder marcar "modificado esta semana".
  porcentaje_facturacion    REAL CHECK (porcentaje_facturacion IS NULL OR (porcentaje_facturacion >= 0 AND porcentaje_facturacion <= 100)),
  facturacion_modificado_en TEXT,
  creado_por          TEXT NOT NULL REFERENCES usuario(id),
  creado_en           TEXT NOT NULL,
  modificado_por      TEXT REFERENCES usuario(id),
  modificado_en       TEXT,
  CHECK (fecha_deadline IS NULL OR fecha_deadline >= fecha_inicio),
  CHECK (fecha_fin_real IS NULL OR fecha_fin_real >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS ix_proyecto_area ON proyecto(area_id, subarea_id);

-- Pausas de un proyecto (D32): mientras esta pausado, el motor lo trata como si
-- estuviera terminado (no consume capacidad, no cuenta atraso), y al reanudarse
-- retoma exactamente con las horas que le quedaban. Un proyecto puede pausarse y
-- reanudarse varias veces: `fecha_hasta` queda NULL mientras la pausa sigue activa.
CREATE TABLE IF NOT EXISTS proyecto_pausa (
  id              TEXT PRIMARY KEY,
  proyecto_id     TEXT NOT NULL REFERENCES proyecto(id),
  fecha_desde     TEXT NOT NULL,
  fecha_hasta     TEXT,
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  reanudado_por   TEXT REFERENCES usuario(id),
  reanudado_en    TEXT,
  CHECK (fecha_hasta IS NULL OR fecha_hasta >= fecha_desde)
);

CREATE INDEX IF NOT EXISTS ix_proyecto_pausa_proyecto ON proyecto_pausa(proyecto_id);

-- --------------------------------------------------------------------------
-- Cotizaciones (proyectos potenciales, sección 1). Estados en tabla aparte
-- para poder ampliar la lista sin tocar código (sección 15).
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS estado_cotizacion (
  nombre    TEXT PRIMARY KEY,
  orden     INTEGER NOT NULL DEFAULT 0,
  -- `es_terminal` marca los estados que cierran el ciclo de vida de la cotización.
  es_terminal INTEGER NOT NULL DEFAULT 0 CHECK (es_terminal IN (0, 1))
);

CREATE TABLE IF NOT EXISTS cotizacion (
  id                      TEXT PRIMARY KEY,
  nombre                  TEXT NOT NULL,
  numero_presupuesto      TEXT,
  cliente_id              TEXT REFERENCES cliente(id),
  area_id                 TEXT NOT NULL REFERENCES area(id),
  subarea_id              TEXT REFERENCES subarea(id),
  horas_totales           REAL NOT NULL CHECK (horas_totales > 0),
  fecha_inicio            TEXT NOT NULL,
  fecha_deadline          TEXT,
  peso_prioridad          REAL CHECK (peso_prioridad IS NULL OR peso_prioridad >= 0),
  estado                  TEXT NOT NULL REFERENCES estado_cotizacion(nombre),
  observaciones           TEXT,
  proyecto_convertido_id  TEXT REFERENCES proyecto(id),
  creado_por              TEXT NOT NULL REFERENCES usuario(id),
  creado_en               TEXT NOT NULL,
  modificado_por          TEXT REFERENCES usuario(id),
  modificado_en           TEXT,
  CHECK (fecha_deadline IS NULL OR fecha_deadline >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS ix_cotizacion_area ON cotizacion(area_id, subarea_id);
CREATE INDEX IF NOT EXISTS ix_cotizacion_estado ON cotizacion(estado);

-- --------------------------------------------------------------------------
-- Asignaciones. Una sola tabla para asignaciones confirmadas (proyecto_id) y
-- potenciales (cotizacion_id): exactamente una de las dos referencias viene
-- cargada. Tiene vigencia temporal, así que la misma persona puede estar
-- asignada al mismo proyecto en distintos períodos (sección 5).
--
-- La dedicación se carga en % (peso_dedicacion, escala 0 a 1) o en horas
-- (horas_asignadas), a elección del usuario (sección 6, D18).
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS asignacion (
  id                TEXT PRIMARY KEY,
  colaborador_id    TEXT NOT NULL REFERENCES colaborador(id),
  proyecto_id       TEXT REFERENCES proyecto(id),
  cotizacion_id     TEXT REFERENCES cotizacion(id),
  fecha_desde       TEXT NOT NULL,
  fecha_hasta       TEXT,
  modo              TEXT NOT NULL CHECK (modo IN ('porcentaje', 'horas')),
  peso_dedicacion   REAL CHECK (peso_dedicacion IS NULL OR peso_dedicacion >= 0),
  horas_asignadas   REAL CHECK (horas_asignadas IS NULL OR horas_asignadas > 0),
  -- Marca de trazabilidad: la fecha no venía en el origen y se derivó (D19).
  fecha_derivada    INTEGER NOT NULL DEFAULT 0 CHECK (fecha_derivada IN (0, 1)),
  creado_por        TEXT NOT NULL REFERENCES usuario(id),
  creado_en         TEXT NOT NULL,
  modificado_por    TEXT REFERENCES usuario(id),
  modificado_en     TEXT,
  -- Cuelga de un proyecto o de una cotización, nunca de las dos ni de ninguna.
  CHECK ((proyecto_id IS NOT NULL) + (cotizacion_id IS NOT NULL) = 1),
  -- Coherencia entre el modo de carga y el campo que trae el dato.
  CHECK (
    (modo = 'porcentaje' AND horas_asignadas IS NULL) OR
    (modo = 'horas' AND horas_asignadas IS NOT NULL AND peso_dedicacion IS NULL)
  ),
  CHECK (fecha_hasta IS NULL OR fecha_hasta >= fecha_desde)
);

CREATE INDEX IF NOT EXISTS ix_asignacion_colaborador ON asignacion(colaborador_id);
CREATE INDEX IF NOT EXISTS ix_asignacion_proyecto ON asignacion(proyecto_id);
CREATE INDEX IF NOT EXISTS ix_asignacion_cotizacion ON asignacion(cotizacion_id);

-- --------------------------------------------------------------------------
-- Parámetros generales del modelo (sección 21)
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS parametro (
  clave           TEXT PRIMARY KEY,
  valor           REAL NOT NULL,
  descripcion     TEXT,
  creado_por      TEXT NOT NULL REFERENCES usuario(id),
  creado_en       TEXT NOT NULL,
  modificado_por  TEXT REFERENCES usuario(id),
  modificado_en   TEXT
);
