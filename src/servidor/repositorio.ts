/**
 * Lectura del modelo desde la base hacia las estructuras que consume el motor único.
 *
 * El motor es una función pura sobre `DatosModelo` (sección 4), así que esta capa se
 * limita a traducir filas de SQL a objetos del dominio. No calcula nada.
 */

import type {
  Asignacion,
  Ausencia,
  Colaborador,
  Cotizacion,
  DatosModelo,
  ExcepcionSemanal,
  ISODate,
  Parametros,
  Pausa,
  Proyecto,
} from '../motor/tipos';
import { PARAMETROS_INICIALES } from '../motor/tipos';
import type { BaseDatos } from './db';

interface FilaColaborador {
  id: string;
  nombre: string;
  area: string;
  subarea: string | null;
  horas_por_semana: number;
  fecha_alta: string;
  fecha_baja: string | null;
}

export function cargarColaboradores(db: BaseDatos): Colaborador[] {
  const filas = db
    .prepare<[], FilaColaborador>(
      `SELECT c.id, c.nombre, a.nombre AS area, s.nombre AS subarea,
              c.horas_por_semana, c.fecha_alta, c.fecha_baja
         FROM colaborador c
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
        ORDER BY a.nombre, s.nombre, c.nombre`,
    )
    .all();
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    area: f.area,
    subarea: f.subarea,
    horasPorSemana: f.horas_por_semana,
    fechaAlta: f.fecha_alta,
    fechaBaja: f.fecha_baja,
  }));
}

export function cargarAusencias(db: BaseDatos): Ausencia[] {
  const filas = db
    .prepare<[], { id: string; colaborador_id: string; semana: string; horas_extra: number }>(
      `SELECT id, colaborador_id, semana, horas_extra FROM ausencia ORDER BY semana, colaborador_id`,
    )
    .all();
  const detalles = db
    .prepare<[], { ausencia_id: string; tipo: string; horas: number }>(
      `SELECT ausencia_id, tipo, horas FROM ausencia_detalle`,
    )
    .all();

  const porAusencia = new Map<string, Record<string, number>>();
  for (const d of detalles) {
    let mapa = porAusencia.get(d.ausencia_id);
    if (mapa === undefined) {
      mapa = {};
      porAusencia.set(d.ausencia_id, mapa);
    }
    mapa[d.tipo] = (mapa[d.tipo] ?? 0) + d.horas;
  }

  return filas.map((f) => ({
    colaboradorId: f.colaborador_id,
    semana: f.semana,
    horasPorTipo: porAusencia.get(f.id) ?? {},
    horasExtra: f.horas_extra,
  }));
}

export function cargarExcepciones(db: BaseDatos): ExcepcionSemanal[] {
  return db
    .prepare<[], { semana: string; motivo: string; horas_a_descontar: number }>(
      `SELECT semana, motivo, horas_a_descontar FROM excepcion_semanal ORDER BY semana`,
    )
    .all()
    .map((f) => ({ semana: f.semana, motivo: f.motivo, horasADescontar: f.horas_a_descontar }));
}

interface FilaProyecto {
  id: string;
  nombre: string;
  numero_presupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horas_totales: number;
  fecha_inicio: string;
  fecha_deadline: string | null;
  fecha_fin_real: string | null;
  peso_prioridad: number | null;
  porcentaje_avance: number | null;
  horas_consumidas: number | null;
  porcentaje_facturacion: number | null;
  facturacion_modificado_en: string | null;
}

interface FilaPausa {
  id: string;
  proyecto_id: string;
  fecha_desde: string;
  fecha_hasta: string | null;
}

/** Pausas de todos los proyectos, agrupadas por proyecto_id (D32). */
function cargarPausasPorProyecto(db: BaseDatos): Map<string, Pausa[]> {
  const filas = db
    .prepare<[], FilaPausa>(
      `SELECT id, proyecto_id, fecha_desde, fecha_hasta
         FROM proyecto_pausa
        ORDER BY fecha_desde`,
    )
    .all();
  const porProyecto = new Map<string, Pausa[]>();
  for (const f of filas) {
    const lista = porProyecto.get(f.proyecto_id);
    const pausa: Pausa = { id: f.id, desde: f.fecha_desde, hasta: f.fecha_hasta };
    if (lista === undefined) porProyecto.set(f.proyecto_id, [pausa]);
    else lista.push(pausa);
  }
  return porProyecto;
}

export function cargarProyectos(db: BaseDatos): Proyecto[] {
  const pausasPorProyecto = cargarPausasPorProyecto(db);
  return db
    .prepare<[], FilaProyecto>(
      `SELECT p.id, p.nombre, p.numero_presupuesto, cl.nombre AS cliente, a.nombre AS area, s.nombre AS subarea,
              p.horas_totales, p.fecha_inicio, p.fecha_deadline, p.fecha_fin_real, p.peso_prioridad,
              p.porcentaje_avance, p.horas_consumidas, p.porcentaje_facturacion, p.facturacion_modificado_en
         FROM proyecto p
         JOIN area a ON a.id = p.area_id
         LEFT JOIN subarea s ON s.id = p.subarea_id
         LEFT JOIN cliente cl ON cl.id = p.cliente_id
        ORDER BY p.fecha_inicio, p.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
      cliente: f.cliente,
      area: f.area,
      subarea: f.subarea,
      // Sigue siendo la misma columna de siempre (horas_totales): solo cambio de
      // nombre en el codigo, para que quede claro que es el presupuesto fijo, no lo
      // que usa el motor para repartir capacidad (ver itemDeProyecto en escenario.ts).
      horasPresupuestadas: f.horas_totales,
      fechaInicio: f.fecha_inicio,
      fechaDeadline: f.fecha_deadline,
      fechaFinReal: f.fecha_fin_real,
      pesoPrioridad: f.peso_prioridad,
      porcentajeAvance: f.porcentaje_avance,
      horasConsumidas: f.horas_consumidas,
      porcentajeFacturacion: f.porcentaje_facturacion,
      facturacionModificadoEn: f.facturacion_modificado_en,
      pausas: pausasPorProyecto.get(f.id) ?? [],
    }));
}

interface FilaCotizacion {
  id: string;
  nombre: string;
  numero_presupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horas_totales: number;
  fecha_inicio: string;
  fecha_deadline: string | null;
  peso_prioridad: number | null;
  estado: string;
  observaciones: string | null;
  proyecto_convertido_id: string | null;
}

export function cargarCotizaciones(db: BaseDatos): Cotizacion[] {
  return db
    .prepare<[], FilaCotizacion>(
      `SELECT c.id, c.nombre, c.numero_presupuesto, cl.nombre AS cliente, a.nombre AS area, s.nombre AS subarea,
              c.horas_totales, c.fecha_inicio, c.fecha_deadline, c.peso_prioridad,
              c.estado, c.observaciones, c.proyecto_convertido_id
         FROM cotizacion c
         JOIN area a ON a.id = c.area_id
         LEFT JOIN subarea s ON s.id = c.subarea_id
         LEFT JOIN cliente cl ON cl.id = c.cliente_id
        ORDER BY c.fecha_inicio, c.nombre`,
    )
    .all()
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      numeroPresupuesto: f.numero_presupuesto,
      cliente: f.cliente,
      area: f.area,
      subarea: f.subarea,
      horasTotales: f.horas_totales,
      fechaInicio: f.fecha_inicio,
      fechaDeadline: f.fecha_deadline,
      pesoPrioridad: f.peso_prioridad,
      estado: f.estado,
      observaciones: f.observaciones,
      proyectoConvertidoId: f.proyecto_convertido_id,
    }));
}

interface FilaAsignacion {
  id: string;
  colaborador_id: string;
  proyecto_id: string | null;
  cotizacion_id: string | null;
  fecha_desde: string;
  fecha_hasta: string | null;
  modo: 'porcentaje' | 'horas';
  peso_dedicacion: number | null;
  horas_asignadas: number | null;
  fecha_derivada: number;
}

function mapearAsignacion(f: FilaAsignacion): Asignacion {
  return {
    id: f.id,
    colaboradorId: f.colaborador_id,
    proyectoId: f.proyecto_id,
    cotizacionId: f.cotizacion_id,
    fechaDesde: f.fecha_desde,
    fechaHasta: f.fecha_hasta,
    modo: f.modo,
    pesoDedicacion: f.peso_dedicacion,
    horasAsignadas: f.horas_asignadas,
  };
}

const SQL_ASIGNACION = `SELECT id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta,
                               modo, peso_dedicacion, horas_asignadas, fecha_derivada
                          FROM asignacion`;

/** Asignaciones confirmadas: las que cuelgan de un proyecto. */
export function cargarAsignacionesConfirmadas(db: BaseDatos): Asignacion[] {
  return db
    .prepare<[], FilaAsignacion>(`${SQL_ASIGNACION} WHERE proyecto_id IS NOT NULL ORDER BY fecha_desde`)
    .all()
    .map(mapearAsignacion);
}

/** Asignaciones potenciales: las que cuelgan de una cotización. */
export function cargarAsignacionesCotizacion(db: BaseDatos): Asignacion[] {
  return db
    .prepare<[], FilaAsignacion>(`${SQL_ASIGNACION} WHERE cotizacion_id IS NOT NULL ORDER BY fecha_desde`)
    .all()
    .map(mapearAsignacion);
}

/** Ids de las asignaciones cuya fecha fue derivada al importar (D19), para marcarlas en pantalla. */
export function idsAsignacionesConFechaDerivada(db: BaseDatos): Set<string> {
  const filas = db
    .prepare<[], { id: string }>('SELECT id FROM asignacion WHERE fecha_derivada = 1')
    .all();
  return new Set(filas.map((f) => f.id));
}

/** Traduce la tabla `parametro` a la estructura del motor, con respaldo en los valores iniciales. */
export function cargarParametros(db: BaseDatos): Parametros {
  const filas = db
    .prepare<[], { clave: string; valor: number }>('SELECT clave, valor FROM parametro')
    .all();
  const mapa = new Map(filas.map((f) => [f.clave, f.valor]));
  const leer = (clave: string, porOmision: number): number => mapa.get(clave) ?? porOmision;

  return {
    eficienciaBase: leer('eficiencia_base', PARAMETROS_INICIALES.eficienciaBase),
    jornadaEstandarSemanal: leer('jornada_estandar_semanal', PARAMETROS_INICIALES.jornadaEstandarSemanal),
    objetivoHorasSemana: leer('objetivo_horas_semana', PARAMETROS_INICIALES.objetivoHorasSemana),
    objetivoHorasTrimestre: leer('objetivo_horas_trimestre', PARAMETROS_INICIALES.objetivoHorasTrimestre),
    horizonteSemanas: leer('horizonte_semanas', PARAMETROS_INICIALES.horizonteSemanas),
  };
}

/** Foto completa del modelo, lista para entregarle al motor único. */
export function cargarDatosModelo(db: BaseDatos): DatosModelo {
  return {
    colaboradores: cargarColaboradores(db),
    ausencias: cargarAusencias(db),
    excepciones: cargarExcepciones(db),
    proyectos: cargarProyectos(db),
    asignaciones: cargarAsignacionesConfirmadas(db),
    cotizaciones: cargarCotizaciones(db),
    asignacionesCotizacion: cargarAsignacionesCotizacion(db),
    parametros: cargarParametros(db),
  };
}

/** Semana en curso (lunes), tal como la ve el servidor. */
export function semanaActual(hoy: ISODate | undefined = undefined): ISODate {
  const base = hoy ?? new Date().toISOString().slice(0, 10);
  return base;
}
