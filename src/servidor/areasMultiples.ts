/**
 * Proyectos y cotizaciones con varias areas: validacion y persistencia de las filas de
 * `proyecto_area` / `cotizacion_area`. Con una sola area (todos los proyectos de
 * siempre) no hay filas aca: manda lo que ya tenia `proyecto` / `cotizacion`.
 *
 * Solo devuelve listas de errores: quien lo usa (crud.ts) es quien los convierte en
 * excepciones, para no depender de el.
 */

import { nuevoId, type BaseDatos } from './db';

export interface AreaEntrada {
  areaId: string;
  subareaId: string | null;
  /** Horas presupuestadas del area (en una cotizacion, sus horas potenciales). */
  horas: number;
}

export interface AreaGuardada {
  id: string;
  areaId: string;
  subareaId: string | null;
  horas: number;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
}

const TOLERANCIA_HORAS = 1e-6;

const claveDe = (areaId: string, subareaId: string | null): string => `${areaId}|${subareaId ?? ''}`;

/** Menos de 2 areas = proyecto de una sola area: no hay nada que validar ni guardar aca. */
export function tieneVariasAreas(areas: readonly AreaEntrada[] | undefined): boolean {
  return areas !== undefined && areas.length >= 2;
}

export function validarAreas(
  db: BaseDatos,
  areas: readonly AreaEntrada[],
  horasTotales: number,
  etiquetaDelTotal: string,
): string[] {
  if (!tieneVariasAreas(areas)) return [];
  const errores: string[] = [];
  const vistas = new Set<string>();

  areas.forEach((a, i) => {
    const n = i + 1;
    const area = db.prepare<[string], { nombre: string }>('SELECT nombre FROM area WHERE id = ?').get(a.areaId);
    if (area === undefined) {
      errores.push(`El área ${n} no existe en el maestro.`);
      return;
    }
    if (a.subareaId !== null) {
      const sub = db
        .prepare<[string], { area_id: string }>('SELECT area_id FROM subarea WHERE id = ?')
        .get(a.subareaId);
      if (sub === undefined) errores.push(`La subárea del área ${n} (${area.nombre}) no existe en el maestro.`);
      else if (sub.area_id !== a.areaId) errores.push(`La subárea del área ${n} no pertenece a ${area.nombre}.`);
    }
    if (!Number.isFinite(a.horas) || a.horas <= 0) {
      errores.push(`Las horas de ${area.nombre} tienen que ser mayores que cero.`);
    }
    const clave = claveDe(a.areaId, a.subareaId);
    if (vistas.has(clave)) errores.push(`${area.nombre} está repetida: cada área o subárea va una sola vez.`);
    vistas.add(clave);
  });

  const suma = areas.reduce((s, a) => s + (Number.isFinite(a.horas) ? a.horas : 0), 0);
  if (Math.abs(suma - horasTotales) > TOLERANCIA_HORAS) {
    errores.push(
      `Las horas de las áreas suman ${redondear(suma)} h y tienen que sumar exactamente las ${etiquetaDelTotal} (${redondear(horasTotales)} h).`,
    );
  }
  return errores;
}

function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------------

export function leerAreasDeProyecto(db: BaseDatos, proyectoId: string): AreaGuardada[] {
  return db
    .prepare<
      [string],
      {
        id: string;
        area_id: string;
        subarea_id: string | null;
        horas_presupuestadas: number;
        porcentaje_avance: number | null;
        horas_consumidas: number | null;
      }
    >(
      `SELECT id, area_id, subarea_id, horas_presupuestadas, porcentaje_avance, horas_consumidas
         FROM proyecto_area WHERE proyecto_id = ? ORDER BY orden, id`,
    )
    .all(proyectoId)
    .map((f) => ({
      id: f.id,
      areaId: f.area_id,
      subareaId: f.subarea_id,
      horas: f.horas_presupuestadas,
      porcentajeAvance: f.porcentaje_avance,
      horasConsumidas: f.horas_consumidas,
    }));
}

/**
 * Areas que no se pueden sacar de un proyecto porque hay asignaciones que dicen
 * representarlas. Se avisa en vez de reacomodarlas en silencio.
 */
export function areasConAsignacionesQueNoSePuedenSacar(
  db: BaseDatos,
  proyectoId: string,
  nuevas: readonly AreaEntrada[],
): string[] {
  const filas = db
    .prepare<[string], { area_id: string; area: string; colaborador: string }>(
      `SELECT x.area_representada_id AS area_id, a.nombre AS area, c.nombre AS colaborador
         FROM asignacion x
         JOIN area a ON a.id = x.area_representada_id
         JOIN colaborador c ON c.id = x.colaborador_id
        WHERE x.proyecto_id = ? AND x.area_representada_id IS NOT NULL`,
    )
    .all(proyectoId);
  const areasNuevas = new Set(nuevas.map((a) => a.areaId));
  return filas
    .filter((f) => !areasNuevas.has(f.area_id))
    .map((f) => `${f.colaborador} está asignado representando a ${f.area}: cambiale el área antes de sacarla del proyecto.`);
}

/**
 * Deja las areas del proyecto como `areas`. Las que ya estaban conservan su seguimiento
 * (avance y horas consumidas); las nuevas arrancan sin datos. Si el proyecto pasa de una
 * a varias areas, el seguimiento que tenia a nivel proyecto pasa a la que ya era suya;
 * si vuelve a una, el de esa area vuelve a nivel proyecto.
 */
export function guardarAreasDeProyecto(
  db: BaseDatos,
  proyectoId: string,
  areas: readonly AreaEntrada[],
  previo: { areaId: string; subareaId: string | null; porcentajeAvance: number | null; horasConsumidas: number | null },
): void {
  const existentes = leerAreasDeProyecto(db, proyectoId);

  if (!tieneVariasAreas(areas)) {
    if (existentes.length === 0) return;
    const unica = areas[0];
    const quedaba =
      unica === undefined ? undefined : existentes.find((e) => claveDe(e.areaId, e.subareaId) === claveDe(unica.areaId, unica.subareaId));
    db.prepare('UPDATE proyecto SET porcentaje_avance = ?, horas_consumidas = ? WHERE id = ?').run(
      quedaba?.porcentajeAvance ?? null,
      quedaba?.horasConsumidas ?? null,
      proyectoId,
    );
    db.prepare('DELETE FROM proyecto_area WHERE proyecto_id = ?').run(proyectoId);
    // Ya no hay varias areas: las asignaciones dejan de "representar" una.
    db.prepare(
      'UPDATE asignacion SET area_representada_id = NULL, subarea_representada_id = NULL WHERE proyecto_id = ?',
    ).run(proyectoId);
    return;
  }

  const porClave = new Map(existentes.map((e) => [claveDe(e.areaId, e.subareaId), e]));
  const eraSimple = existentes.length === 0;
  const herederaDelSeguimiento = eraSimple ? claveDe(previo.areaId, previo.subareaId) : null;
  const vigentes = new Set<string>();

  areas.forEach((a, orden) => {
    const clave = claveDe(a.areaId, a.subareaId);
    vigentes.add(clave);
    const existente = porClave.get(clave);
    if (existente !== undefined) {
      db.prepare('UPDATE proyecto_area SET horas_presupuestadas = ?, orden = ? WHERE id = ?').run(a.horas, orden, existente.id);
      return;
    }
    const hereda = herederaDelSeguimiento === clave;
    db.prepare(
      `INSERT INTO proyecto_area (id, proyecto_id, area_id, subarea_id, horas_presupuestadas, porcentaje_avance, horas_consumidas, orden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nuevoId(),
      proyectoId,
      a.areaId,
      a.subareaId,
      a.horas,
      hereda ? previo.porcentajeAvance : null,
      hereda ? previo.horasConsumidas : null,
      orden,
    );
  });
  for (const e of existentes) {
    if (!vigentes.has(claveDe(e.areaId, e.subareaId))) db.prepare('DELETE FROM proyecto_area WHERE id = ?').run(e.id);
  }
  if (eraSimple) {
    db.prepare('UPDATE proyecto SET porcentaje_avance = NULL, horas_consumidas = NULL WHERE id = ?').run(proyectoId);
  }
}

// ---------------------------------------------------------------------------
// Cotizaciones
// ---------------------------------------------------------------------------

export function leerAreasDeCotizacion(db: BaseDatos, cotizacionId: string): AreaEntrada[] {
  return db
    .prepare<[string], { area_id: string; subarea_id: string | null; horas_totales: number }>(
      'SELECT area_id, subarea_id, horas_totales FROM cotizacion_area WHERE cotizacion_id = ? ORDER BY orden, id',
    )
    .all(cotizacionId)
    .map((f) => ({ areaId: f.area_id, subareaId: f.subarea_id, horas: f.horas_totales }));
}

export function guardarAreasDeCotizacion(db: BaseDatos, cotizacionId: string, areas: readonly AreaEntrada[]): void {
  db.prepare('DELETE FROM cotizacion_area WHERE cotizacion_id = ?').run(cotizacionId);
  if (!tieneVariasAreas(areas)) {
    db.prepare(
      'UPDATE asignacion SET area_representada_id = NULL, subarea_representada_id = NULL WHERE cotizacion_id = ?',
    ).run(cotizacionId);
    return;
  }
  const insertar = db.prepare(
    `INSERT INTO cotizacion_area (id, cotizacion_id, area_id, subarea_id, horas_totales, orden)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  areas.forEach((a, orden) => insertar.run(nuevoId(), cotizacionId, a.areaId, a.subareaId, a.horas, orden));
}

export function areasDeCotizacionConAsignacionesQueNoSePuedenSacar(
  db: BaseDatos,
  cotizacionId: string,
  nuevas: readonly AreaEntrada[],
): string[] {
  const filas = db
    .prepare<[string], { area_id: string; area: string; colaborador: string }>(
      `SELECT x.area_representada_id AS area_id, a.nombre AS area, c.nombre AS colaborador
         FROM asignacion x
         JOIN area a ON a.id = x.area_representada_id
         JOIN colaborador c ON c.id = x.colaborador_id
        WHERE x.cotizacion_id = ? AND x.area_representada_id IS NOT NULL`,
    )
    .all(cotizacionId);
  const areasNuevas = new Set(nuevas.map((a) => a.areaId));
  return filas
    .filter((f) => !areasNuevas.has(f.area_id))
    .map((f) => `${f.colaborador} está asignado representando a ${f.area}: cambiale el área antes de sacarla de la cotización.`);
}
