/**
 * COHERENCIA DE LOS DATOS (QA independiente): la base y todo lo que se arma a partir de ella.
 *
 * Contenido:
 *  1. `auditarBase(db)`: un auditor de coherencia con una regla por cada cosa que puede salir mal en los datos (huerfanas,
 *     fechas cruzadas, pesos y topes fuera de rango, asignaciones que cuelgan de dos destinos o de ninguno, varias areas que no
 *     suman, areas representadas ajenas, nombres repetidos sin distinguir mayusculas/tildes, ausencias duplicadas o en cero,
 *     feriados en fin de semana, estados de cotizacion invalidos, IDs de HubSpot repetidos, pausas, semanas que no son lunes,
 *     fechas con formato invalido, parametros fuera de rango, bajas anteriores al alta, asignaciones posteriores a la baja...).
 *     Hay reglas de `incoherencia` (tienen que dar 0 filas si todo se cargo por la aplicacion) y de `aviso` (situaciones validas
 *     que conviene ver, como las asignaciones "pendientes de actualizar").
 *  2. El auditor da 0 incoherencias sobre una base armada SOLO con las funciones de `crud.ts` recorriendo todos los flujos
 *     (altas, ediciones, pausas, cierre, conversion y reversion, borrados...), y el informe coincide con las vistas.
 *  3. Sensibilidad: cada regla detecta el dato incoherente cuando se lo inyecta por SQL (si la regla estuviera rota, "0 filas"
 *     no probaria nada), y la base misma rechaza lo que sus restricciones cubren.
 *  4. La aplicacion rechaza al guardar cada dato incoherente que la especificacion prohibe.
 *  5. HALLAZGOS (`it.fails`): lo que la aplicacion deja pasar y deberia impedir segun la especificacion y D45.
 *
 * Convenciones: bases EN MEMORIA, nunca `datos/capacidad.db`. `it.fails(...)` marca un HALLAZGO documentado: queda en verde
 * mientras el defecto exista; al corregirlo pasa a rojo y hay que cambiarlo por `it(...)`. No se toco codigo de produccion.
 */

import { describe, expect, it } from 'vitest';

import { trimestreDe } from '../motor/calendario';
import { calcularConCotizaciones } from '../motor/motor';
import { detalleProyectos, FILTRO_VACIO, resumenSemanal, resumenTrimestral } from '../motor/vistas';
import * as crud from './crud';
import { abrirBase, type BaseDatos } from './db';
import { armarInforme } from './informeSemanal';
import { cargarDatosModelo } from './repositorio';

const HOY = '2026-03-02';

// ===========================================================================
// 1. Auditor de coherencia
// ===========================================================================

type TipoRegla = 'incoherencia' | 'aviso';
interface Regla {
  id: string;
  titulo: string;
  tipo: TipoRegla;
  sql: string;
}
export interface Hallazgo {
  id: string;
  titulo: string;
  tipo: TipoRegla;
  filas: number;
  ejemplos: unknown[];
}

const FECHA = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';
const SEMANA_ACTIVIDAD = "(SELECT valor FROM parametro WHERE clave = 'jornada_estandar_semanal')";

const regla = (id: string, titulo: string, sql: string, tipo: TipoRegla = 'incoherencia'): Regla => ({ id, titulo, tipo, sql });

export const REGLAS: Regla[] = [
  // ---- huerfanas (aunque las claves foraneas esten declaradas, se verifica a mano)
  regla('huerfana-asignacion-colaborador', 'asignacion de un colaborador inexistente', `SELECT id FROM asignacion WHERE colaborador_id NOT IN (SELECT id FROM colaborador)`),
  regla('huerfana-asignacion-proyecto', 'asignacion de un proyecto inexistente', `SELECT id FROM asignacion WHERE proyecto_id IS NOT NULL AND proyecto_id NOT IN (SELECT id FROM proyecto)`),
  regla('huerfana-asignacion-cotizacion', 'asignacion de una cotizacion inexistente', `SELECT id FROM asignacion WHERE cotizacion_id IS NOT NULL AND cotizacion_id NOT IN (SELECT id FROM cotizacion)`),
  regla('huerfana-ausencia', 'ausencia de un colaborador inexistente', `SELECT id FROM ausencia WHERE colaborador_id NOT IN (SELECT id FROM colaborador)`),
  regla('huerfana-ausencia-detalle', 'detalle de una ausencia inexistente', `SELECT ausencia_id FROM ausencia_detalle WHERE ausencia_id NOT IN (SELECT id FROM ausencia)`),
  regla('ausencia-tipo-inexistente', 'tipo de ausencia que no existe en el catalogo', `SELECT ausencia_id, tipo FROM ausencia_detalle WHERE tipo NOT IN (SELECT clave FROM tipo_ausencia)`),
  regla('huerfana-pausa', 'pausa de un proyecto inexistente', `SELECT id FROM proyecto_pausa WHERE proyecto_id NOT IN (SELECT id FROM proyecto)`),
  regla('huerfana-proyecto-area', 'area de un proyecto inexistente', `SELECT id FROM proyecto_area WHERE proyecto_id NOT IN (SELECT id FROM proyecto)`),
  regla('huerfana-cotizacion-area', 'area de una cotizacion inexistente', `SELECT id FROM cotizacion_area WHERE cotizacion_id NOT IN (SELECT id FROM cotizacion)`),
  regla('cotizacion-convertida-a-proyecto-inexistente', 'cotizacion convertida a un proyecto que no existe', `SELECT id FROM cotizacion WHERE proyecto_convertido_id IS NOT NULL AND proyecto_convertido_id NOT IN (SELECT id FROM proyecto)`),
  regla('colaborador-subarea-de-otra-area', 'colaborador con una subarea que no es de su area', `SELECT c.id FROM colaborador c JOIN subarea s ON s.id = c.subarea_id WHERE s.area_id <> c.area_id`),
  regla('proyecto-subarea-de-otra-area', 'proyecto con una subarea que no es de su area', `SELECT p.id FROM proyecto p JOIN subarea s ON s.id = p.subarea_id WHERE s.area_id <> p.area_id`),
  regla('cotizacion-subarea-de-otra-area', 'cotizacion con una subarea que no es de su area', `SELECT p.id FROM cotizacion p JOIN subarea s ON s.id = p.subarea_id WHERE s.area_id <> p.area_id`),
  regla('huerfana-cliente', 'proyecto o cotizacion de un cliente inexistente', `SELECT id FROM proyecto WHERE cliente_id IS NOT NULL AND cliente_id NOT IN (SELECT id FROM cliente) UNION ALL SELECT id FROM cotizacion WHERE cliente_id IS NOT NULL AND cliente_id NOT IN (SELECT id FROM cliente)`),

  // ---- asignaciones
  regla('asignacion-hasta-antes-que-desde', 'asignacion con fecha hasta anterior a la fecha desde', `SELECT id FROM asignacion WHERE fecha_hasta IS NOT NULL AND fecha_hasta < fecha_desde`),
  regla('asignacion-peso-fuera-de-rango', 'asignacion con peso de dedicacion fuera de 0 a 1', `SELECT id, peso_dedicacion FROM asignacion WHERE peso_dedicacion IS NOT NULL AND (peso_dedicacion < 0 OR peso_dedicacion > 1)`),
  regla('asignacion-ambos-topes', 'asignacion con tope en % y en horas a la vez', `SELECT id FROM asignacion WHERE tope_porcentaje_proyecto IS NOT NULL AND tope_horas_proyecto IS NOT NULL`),
  regla('asignacion-tope-porcentaje-invalido', 'asignacion con tope en % mayor que 1 o menor o igual que 0', `SELECT id, tope_porcentaje_proyecto FROM asignacion WHERE tope_porcentaje_proyecto IS NOT NULL AND (tope_porcentaje_proyecto <= 0 OR tope_porcentaje_proyecto > 1)`),
  regla('asignacion-tope-horas-invalido', 'asignacion con tope en horas menor o igual que 0', `SELECT id FROM asignacion WHERE tope_horas_proyecto IS NOT NULL AND tope_horas_proyecto <= 0`),
  regla('asignacion-proyecto-y-cotizacion', 'asignacion que cuelga de un proyecto Y de una cotizacion', `SELECT id FROM asignacion WHERE proyecto_id IS NOT NULL AND cotizacion_id IS NOT NULL`),
  regla('asignacion-sin-destino', 'asignacion que no cuelga de nada', `SELECT id FROM asignacion WHERE proyecto_id IS NULL AND cotizacion_id IS NULL`),
  regla('asignacion-modo-inconsistente', 'asignacion cuyo modo no coincide con el dato cargado (horas / porcentaje)', `SELECT id FROM asignacion WHERE (modo = 'horas' AND (horas_asignadas IS NULL OR peso_dedicacion IS NOT NULL)) OR (modo = 'porcentaje' AND horas_asignadas IS NOT NULL)`),
  regla('asignacion-horas-invalidas', 'asignacion con horas menores o iguales que 0', `SELECT id FROM asignacion WHERE horas_asignadas IS NOT NULL AND horas_asignadas <= 0`),
  regla('asignacion-porcentaje-del-proyecto-invalido', 'asignacion con % del proyecto sin valor, mayor que 1 o en modo horas', `SELECT id FROM asignacion WHERE porcentaje_sobre = 'proyecto' AND (peso_dedicacion IS NULL OR peso_dedicacion > 1 OR modo = 'horas')`),
  regla('asignacion-subarea-representada-ajena', 'subarea representada que no es del area representada', `SELECT a.id FROM asignacion a JOIN subarea s ON s.id = a.subarea_representada_id WHERE a.area_representada_id IS NULL OR s.area_id <> a.area_representada_id`),
  regla('asignacion-area-representada-en-una-sola-area', 'area representada en un proyecto o cotizacion de una sola area', `SELECT a.id FROM asignacion a WHERE a.area_representada_id IS NOT NULL AND ((a.proyecto_id IS NOT NULL AND (SELECT COUNT(*) FROM proyecto_area pa WHERE pa.proyecto_id = a.proyecto_id) < 2) OR (a.cotizacion_id IS NOT NULL AND (SELECT COUNT(*) FROM cotizacion_area ca WHERE ca.cotizacion_id = a.cotizacion_id) < 2))`),
  regla('asignacion-area-representada-no-pertenece', 'area representada que no pertenece al proyecto o a la cotizacion', `SELECT a.id FROM asignacion a WHERE a.area_representada_id IS NOT NULL AND ((a.proyecto_id IS NOT NULL AND (SELECT COUNT(*) FROM proyecto_area pa WHERE pa.proyecto_id = a.proyecto_id) >= 2 AND NOT EXISTS (SELECT 1 FROM proyecto_area pa WHERE pa.proyecto_id = a.proyecto_id AND pa.area_id = a.area_representada_id)) OR (a.cotizacion_id IS NOT NULL AND (SELECT COUNT(*) FROM cotizacion_area ca WHERE ca.cotizacion_id = a.cotizacion_id) >= 2 AND NOT EXISTS (SELECT 1 FROM cotizacion_area ca WHERE ca.cotizacion_id = a.cotizacion_id AND ca.area_id = a.area_representada_id)))`),
  regla('asignacion-fecha-invalida', 'asignacion con fechas con formato invalido o inexistentes', `SELECT id FROM asignacion WHERE fecha_desde NOT GLOB '${FECHA}' OR date(fecha_desde) IS NOT fecha_desde OR (fecha_hasta IS NOT NULL AND (fecha_hasta NOT GLOB '${FECHA}' OR date(fecha_hasta) IS NOT fecha_hasta))`),
  regla('asignacion-posterior-a-la-baja', 'asignacion que empieza despues de la baja del colaborador', `SELECT a.id FROM asignacion a JOIN colaborador c ON c.id = a.colaborador_id WHERE c.fecha_baja IS NOT NULL AND a.fecha_desde > c.fecha_baja`),
  regla('asignacion-pasa-de-la-baja', 'asignacion abierta o que termina despues de la baja del colaborador', `SELECT a.id FROM asignacion a JOIN colaborador c ON c.id = a.colaborador_id WHERE c.fecha_baja IS NOT NULL AND (a.fecha_hasta IS NULL OR a.fecha_hasta > c.fecha_baja)`),
  regla('asignacion-antes-del-alta', 'asignacion que empieza antes del alta del colaborador', `SELECT a.id FROM asignacion a JOIN colaborador c ON c.id = a.colaborador_id WHERE a.fecha_desde < c.fecha_alta`),
  regla('asignacion-termina-antes-del-proyecto', 'asignacion que termina antes de que empiece el proyecto (nunca aporta)', `SELECT a.id FROM asignacion a JOIN proyecto p ON p.id = a.proyecto_id WHERE a.fecha_hasta IS NOT NULL AND a.fecha_hasta < p.fecha_inicio`),
  regla('asignacion-empieza-despues-del-cierre', 'asignacion que empieza despues del fin real del proyecto (nunca aporta)', `SELECT a.id FROM asignacion a JOIN proyecto p ON p.id = a.proyecto_id WHERE p.fecha_fin_real IS NOT NULL AND a.fecha_desde > p.fecha_fin_real`),
  regla('aviso-asignacion-a-cotizacion-convertida', 'asignacion que sigue colgando de una cotizacion ya convertida (queda de historial; el motor la ignora)', `SELECT a.id FROM asignacion a JOIN cotizacion c ON c.id = a.cotizacion_id WHERE c.proyecto_convertido_id IS NOT NULL`, 'aviso'),
  regla('asignacion-a-cotizacion-inactiva', 'asignacion que cuelga de una cotizacion inactiva', `SELECT a.id FROM asignacion a JOIN cotizacion c ON c.id = a.cotizacion_id WHERE c.estado = 'Inactivo'`, 'aviso'),
  regla('aviso-asignacion-a-proyecto-cerrado-abierta', 'asignacion sin fecha hasta en un proyecto ya cerrado (el motor la ignora)', `SELECT a.id FROM asignacion a JOIN proyecto p ON p.id = a.proyecto_id WHERE p.fecha_fin_real IS NOT NULL AND a.fecha_hasta IS NULL`, 'aviso'),
  regla('aviso-asignacion-pendiente-de-actualizar', 'asignacion pendiente de actualizar (formato anterior)', `SELECT id FROM asignacion WHERE formato_nuevo = 0`, 'aviso'),
  regla('aviso-asignacion-fecha-derivada', 'asignacion con fecha derivada del inicio del proyecto', `SELECT id FROM asignacion WHERE fecha_derivada = 1`, 'aviso'),

  // ---- proyectos
  regla('proyecto-multiarea-no-suma', 'proyecto con varias areas cuyas horas por area no suman las horas totales', `SELECT p.id FROM proyecto p WHERE EXISTS (SELECT 1 FROM proyecto_area WHERE proyecto_id = p.id) AND ABS(p.horas_totales - (SELECT SUM(horas_presupuestadas) FROM proyecto_area WHERE proyecto_id = p.id)) > 1e-6`),
  regla('proyecto-una-sola-fila-de-area', 'proyecto con una sola fila de area (tiene que haber 0 o 2 o mas)', `SELECT proyecto_id FROM proyecto_area GROUP BY proyecto_id HAVING COUNT(*) = 1`),
  regla('cotizacion-multiarea-no-suma', 'cotizacion con varias areas cuyas horas por area no suman las horas totales', `SELECT c.id FROM cotizacion c WHERE EXISTS (SELECT 1 FROM cotizacion_area WHERE cotizacion_id = c.id) AND ABS(c.horas_totales - (SELECT SUM(horas_totales) FROM cotizacion_area WHERE cotizacion_id = c.id)) > 1e-6`),
  regla('cotizacion-una-sola-fila-de-area', 'cotizacion con una sola fila de area (tiene que haber 0 o 2 o mas)', `SELECT cotizacion_id FROM cotizacion_area GROUP BY cotizacion_id HAVING COUNT(*) = 1`),
  regla('proyecto-area-principal-no-es-la-primera', 'proyecto con varias areas cuya area principal no es la primera', `SELECT p.id FROM proyecto p WHERE EXISTS (SELECT 1 FROM proyecto_area WHERE proyecto_id = p.id) AND p.area_id <> (SELECT area_id FROM proyecto_area WHERE proyecto_id = p.id ORDER BY orden, id LIMIT 1)`),
  regla('proyecto-horas-invalidas', 'proyecto con horas menores o iguales que 0', `SELECT id FROM proyecto WHERE horas_totales <= 0`),
  regla('proyecto-avance-mayor-a-100', 'proyecto con avance mayor que 100 %', `SELECT id FROM proyecto WHERE porcentaje_avance IS NOT NULL AND porcentaje_avance > 100`),
  regla('proyecto-fechas-cruzadas', 'proyecto con fecha limite o fin real anterior al inicio', `SELECT id FROM proyecto WHERE fecha_deadline < fecha_inicio OR fecha_fin_real < fecha_inicio`),
  regla('proyecto-fecha-invalida', 'proyecto con fechas con formato invalido o inexistentes', `SELECT id FROM proyecto WHERE fecha_inicio NOT GLOB '${FECHA}' OR date(fecha_inicio) IS NOT fecha_inicio OR (fecha_deadline IS NOT NULL AND (fecha_deadline NOT GLOB '${FECHA}' OR date(fecha_deadline) IS NOT fecha_deadline)) OR (fecha_fin_real IS NOT NULL AND (fecha_fin_real NOT GLOB '${FECHA}' OR date(fecha_fin_real) IS NOT fecha_fin_real))`),
  regla('proyecto-pausado-con-limite', 'proyecto pausado que conserva fecha limite (pausar la borra)', `SELECT p.id FROM proyecto p JOIN proyecto_pausa pa ON pa.proyecto_id = p.id WHERE pa.fecha_hasta IS NULL AND p.fecha_deadline IS NOT NULL`),
  regla('proyecto-pausado-y-cerrado', 'proyecto pausado (pausa abierta) Y con fin real', `SELECT p.id FROM proyecto p JOIN proyecto_pausa pa ON pa.proyecto_id = p.id WHERE pa.fecha_hasta IS NULL AND p.fecha_fin_real IS NOT NULL`),
  regla('proyecto-dos-pausas-abiertas', 'proyecto con mas de una pausa abierta', `SELECT proyecto_id FROM proyecto_pausa WHERE fecha_hasta IS NULL GROUP BY proyecto_id HAVING COUNT(*) > 1`),
  regla('pausas-superpuestas', 'pausas del mismo proyecto que se superponen', `SELECT a.id FROM proyecto_pausa a JOIN proyecto_pausa b ON a.proyecto_id = b.proyecto_id AND a.id < b.id AND a.fecha_desde <= COALESCE(b.fecha_hasta, '9999-12-31') AND b.fecha_desde <= COALESCE(a.fecha_hasta, '9999-12-31')`),
  regla('pausa-hasta-antes-que-desde', 'pausa con fecha hasta anterior a la desde', `SELECT id FROM proyecto_pausa WHERE fecha_hasta IS NOT NULL AND fecha_hasta < fecha_desde`),
  regla('pausa-antes-del-inicio', 'pausa que empieza antes que el proyecto', `SELECT pa.id FROM proyecto_pausa pa JOIN proyecto p ON p.id = pa.proyecto_id WHERE pa.fecha_desde < p.fecha_inicio`),
  regla('pausa-despues-del-cierre', 'pausa que empieza despues del fin real del proyecto', `SELECT pa.id FROM proyecto_pausa pa JOIN proyecto p ON p.id = pa.proyecto_id WHERE p.fecha_fin_real IS NOT NULL AND pa.fecha_desde > p.fecha_fin_real`),
  regla('aviso-proyecto-sin-asignaciones', 'proyecto en curso sin ninguna asignacion (lo cubre solo el pool)', `SELECT p.id FROM proyecto p WHERE p.fecha_fin_real IS NULL AND NOT EXISTS (SELECT 1 FROM asignacion a WHERE a.proyecto_id = p.id)`, 'aviso'),
  regla('aviso-proyecto-horas-estimadas-muy-altas', 'proyecto cuyas horas finales estimadas superan 3 veces el presupuesto', `SELECT id FROM proyecto WHERE porcentaje_avance > 0 AND horas_consumidas IS NOT NULL AND horas_consumidas * 100.0 / porcentaje_avance > 3 * horas_totales`, 'aviso'),
  regla('aviso-proyecto-avance-sin-horas-o-al-reves', 'proyecto con avance sin horas consumidas (o al reves): no se puede estimar', `SELECT id FROM proyecto WHERE (porcentaje_avance IS NULL) <> (horas_consumidas IS NULL)`, 'aviso'),

  // ---- ausencias y feriados
  regla('ausencia-semana-no-lunes', 'ausencia cuya semana no es lunes', `SELECT id FROM ausencia WHERE strftime('%w', semana) <> '1'`),
  regla('ausencia-fecha-invalida', 'ausencia con semana invalida', `SELECT id FROM ausencia WHERE date(semana) IS NOT semana`),
  regla('ausencia-duplicada', 'ausencia repetida para la misma persona y semana', `SELECT colaborador_id FROM ausencia GROUP BY colaborador_id, semana HAVING COUNT(*) > 1`),
  regla('ausencia-sin-horas', 'ausencia con todas las horas en 0', `SELECT a.id FROM ausencia a WHERE a.horas_extra = 0 AND COALESCE((SELECT SUM(horas) FROM ausencia_detalle d WHERE d.ausencia_id = a.id), 0) = 0`),
  regla('ausencia-horas-negativas', 'ausencia con horas negativas', `SELECT ausencia_id FROM ausencia_detalle WHERE horas < 0 UNION ALL SELECT id FROM ausencia WHERE horas_extra < 0`),
  regla('ausencia-fuera-de-vigencia', 'ausencia o horas extra en una semana en que la persona no esta vigente', `SELECT a.id FROM ausencia a JOIN colaborador c ON c.id = a.colaborador_id WHERE date(a.semana, '+6 days') < c.fecha_alta OR (c.fecha_baja IS NOT NULL AND a.semana > c.fecha_baja)`, 'aviso'),
  regla('aviso-ausencia-mas-horas-que-la-semana', 'ausencia con mas horas que las horas por semana de la persona', `SELECT a.id FROM ausencia a JOIN colaborador c ON c.id = a.colaborador_id WHERE COALESCE((SELECT SUM(horas) FROM ausencia_detalle d WHERE d.ausencia_id = a.id), 0) > c.horas_por_semana`, 'aviso'),
  regla('feriado-fin-de-semana', 'feriado en sabado o domingo', `SELECT id FROM excepcion_semanal WHERE strftime('%w', semana) IN ('0', '6')`),
  regla('feriado-sin-horas', 'feriado que descuenta 0 horas', `SELECT id FROM excepcion_semanal WHERE horas_a_descontar <= 0`),
  regla('feriado-fecha-invalida', 'feriado con fecha invalida', `SELECT id FROM excepcion_semanal WHERE date(semana) IS NOT semana`),
  regla('feriado-mas-que-la-jornada', 'feriados de una semana que descuentan mas que la jornada estandar', `SELECT date(semana, 'weekday 0', '-6 days') FROM excepcion_semanal GROUP BY date(semana, 'weekday 0', '-6 days') HAVING SUM(horas_a_descontar) > ${SEMANA_ACTIVIDAD}`, 'aviso'),

  // ---- cotizaciones
  regla('cotizacion-estado-invalido', 'cotizacion con un estado fuera de Activo / Inactivo / Proyecto en curso', `SELECT id FROM cotizacion WHERE estado NOT IN ('Activo', 'Inactivo', 'Proyecto en curso')`),
  regla('estado-cotizacion-extra', 'estados de cotizacion fuera de los 3 validos', `SELECT nombre FROM estado_cotizacion WHERE nombre NOT IN ('Activo', 'Inactivo', 'Proyecto en curso')`),
  regla('cotizacion-hubspot-repetido', 'ID de HubSpot repetido', `SELECT id_hubspot FROM cotizacion WHERE id_hubspot IS NOT NULL GROUP BY id_hubspot HAVING COUNT(*) > 1`),
  regla('cotizacion-hubspot-no-numerico', 'ID de HubSpot vacio o con algo que no son digitos', `SELECT id FROM cotizacion WHERE id_hubspot IS NOT NULL AND (id_hubspot = '' OR id_hubspot GLOB '*[^0-9]*')`),
  regla('cotizacion-convertida-con-estado-distinto', 'cotizacion convertida cuyo estado no es Proyecto en curso (o al reves)', `SELECT id FROM cotizacion WHERE (proyecto_convertido_id IS NOT NULL AND estado <> 'Proyecto en curso') OR (proyecto_convertido_id IS NULL AND estado = 'Proyecto en curso')`),
  regla('cotizacion-fechas-cruzadas', 'cotizacion con fecha limite anterior al inicio', `SELECT id FROM cotizacion WHERE fecha_deadline < fecha_inicio`),
  regla('cotizacion-horas-invalidas', 'cotizacion con horas menores o iguales que 0', `SELECT id FROM cotizacion WHERE horas_totales <= 0`),
  regla('cotizacion-fecha-invalida', 'cotizacion con fechas invalidas', `SELECT id FROM cotizacion WHERE date(fecha_inicio) IS NOT fecha_inicio OR (fecha_deadline IS NOT NULL AND date(fecha_deadline) IS NOT fecha_deadline) OR (fecha_cotizada IS NOT NULL AND date(fecha_cotizada) IS NOT fecha_cotizada)`),

  // ---- colaboradores y parametros
  regla('colaborador-baja-antes-del-alta', 'colaborador con baja anterior al alta', `SELECT id FROM colaborador WHERE fecha_baja IS NOT NULL AND fecha_baja < fecha_alta`),
  regla('colaborador-horas-invalidas', 'colaborador con horas por semana fuera de (0, 60]', `SELECT id FROM colaborador WHERE horas_por_semana <= 0 OR horas_por_semana > 60`),
  regla('colaborador-fecha-invalida', 'colaborador con fechas invalidas', `SELECT id FROM colaborador WHERE date(fecha_alta) IS NOT fecha_alta OR (fecha_baja IS NOT NULL AND date(fecha_baja) IS NOT fecha_baja)`),
  regla('aviso-colaborador-con-baja', 'colaborador con baja cargada', `SELECT id FROM colaborador WHERE fecha_baja IS NOT NULL`, 'aviso'),
  regla('parametro-eficiencia-fuera-de-rango', 'eficiencia base fuera de (0, 1]', `SELECT clave FROM parametro WHERE clave = 'eficiencia_base' AND (valor <= 0 OR valor > 1)`),
  regla('parametro-jornada-invalida', 'jornada semanal menor o igual que 0', `SELECT clave FROM parametro WHERE clave = 'jornada_estandar_semanal' AND valor <= 0`),
  regla('parametro-objetivo-negativo', 'objetivo de ocupacion fuera de 0 a 1', `SELECT clave FROM parametro WHERE clave = 'objetivo_ocupacion' AND (valor < 0 OR valor > 1)`),
  regla('parametros-faltantes', 'faltan parametros del modelo', `SELECT 'x' WHERE (SELECT COUNT(*) FROM parametro WHERE clave IN ('eficiencia_base', 'jornada_estandar_semanal', 'objetivo_ocupacion')) < 3`),
  regla('auditoria-usuario-inexistente', 'fila de auditoria de un usuario inexistente', `SELECT id FROM auditoria WHERE usuario_id NOT IN (SELECT id FROM usuario)`),
];

const normalizar = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Nombres repetidos ignorando mayusculas, tildes y espacios de mas (D45): una "regla" por tabla. */
function duplicadosNormalizados(db: BaseDatos, tabla: string): unknown[] {
  const filas = db.prepare<[], { id: string; nombre: string }>(`SELECT id, nombre FROM ${tabla}`).all();
  const porNombre = new Map<string, Array<{ id: string; nombre: string }>>();
  for (const f of filas) {
    const k = normalizar(f.nombre);
    porNombre.set(k, [...(porNombre.get(k) ?? []), f]);
  }
  return [...porNombre.values()].filter((v) => v.length > 1);
}

/** Corre todas las reglas y devuelve solo las que encontraron filas. */
export function auditarBase(db: BaseDatos): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];
  for (const r of REGLAS) {
    const filas = db.prepare(r.sql).all();
    if (filas.length > 0) hallazgos.push({ id: r.id, titulo: r.titulo, tipo: r.tipo, filas: filas.length, ejemplos: filas.slice(0, 5) });
  }
  for (const tabla of ['colaborador', 'proyecto', 'cliente', 'area', 'cotizacion']) {
    const dup = duplicadosNormalizados(db, tabla);
    // Una cotizacion convertida y su proyecto comparten nombre a proposito: solo se mira dentro de cada tabla.
    if (dup.length > 0) hallazgos.push({ id: `nombre-repetido-${tabla}`, titulo: `${tabla}: nombres repetidos ignorando mayusculas y tildes`, tipo: 'incoherencia', filas: dup.length, ejemplos: dup.slice(0, 5) });
  }
  const integridad = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  if (integridad.length !== 1 || integridad[0]?.integrity_check !== 'ok') {
    hallazgos.push({ id: 'integrity_check', titulo: 'PRAGMA integrity_check', tipo: 'incoherencia', filas: integridad.length, ejemplos: integridad });
  }
  const claves = db.pragma('foreign_key_check') as unknown[];
  if (claves.length > 0) hallazgos.push({ id: 'foreign_key_check', titulo: 'PRAGMA foreign_key_check', tipo: 'incoherencia', filas: claves.length, ejemplos: claves.slice(0, 5) });
  return hallazgos;
}

const incoherencias = (db: BaseDatos): Hallazgo[] => auditarBase(db).filter((h) => h.tipo === 'incoherencia');

// ===========================================================================
// Mundos de prueba
// ===========================================================================

type Ctx = Parameters<typeof crud.crearArea>[0];

interface Mundo {
  db: BaseDatos;
  ctx: Ctx;
  sim: string;
  proc: string;
  ana: string;
  dis: string;
  ges: string;
  ids: Record<string, string>;
}

function mundoBase(): Mundo {
  const db = abrirBase({ enMemoria: true });
  const usuarioId = crud.crearUsuario(db, 'QA coherencia').id;
  const ctx: Ctx = { db, usuarioId };
  const sim = crud.crearArea(ctx, 'Simulacion').id;
  const proc = crud.crearSubarea(ctx, sim, 'Procesos').id;
  const ana = crud.crearSubarea(ctx, sim, 'Analisis').id;
  const dis = crud.crearArea(ctx, 'Diseño').id;
  const ges = crud.crearArea(ctx, 'Gestion').id;
  return { db, ctx, sim, proc, ana, dis, ges, ids: {} };
}

const colab = (m: Mundo, nombre: string, areaId: string, subareaId: string | null, horas = 45, extra: Partial<crud.EntradaColaborador> = {}): string =>
  crud.crearColaborador(m.ctx, { nombre, areaId, subareaId, horasPorSemana: horas, fechaAlta: '2025-01-06', fechaBaja: null, ...extra }).id;

const proyecto = (m: Mundo, nombre: string, extra: Partial<crud.EntradaProyecto> = {}): string =>
  crud.crearProyecto(m.ctx, {
    nombre,
    numeroPresupuesto: null,
    clienteId: null,
    areaId: m.sim,
    subareaId: m.proc,
    horasPresupuestadas: 100,
    fechaInicio: '2026-01-05',
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
    ...extra,
  }).id;

const cotizacion = (m: Mundo, nombre: string, extra: Partial<crud.EntradaCotizacion> = {}): string =>
  crud.crearCotizacion(m.ctx, {
    nombre,
    numeroPresupuesto: null,
    clienteId: null,
    areaId: m.sim,
    subareaId: m.proc,
    horasTotales: 60,
    fechaInicio: '2026-03-09',
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    ...extra,
  }).id;

const asignar = (
  m: Mundo,
  destino: { proyectoId?: string; cotizacionId?: string },
  colaboradorId: string,
  extra: Partial<crud.EntradaAsignacion> = {},
  hoy = HOY,
): string =>
  crud.guardarAsignacion(
    m.ctx,
    cargarDatosModelo(m.db),
    {
      colaboradorId,
      proyectoId: destino.proyectoId ?? null,
      cotizacionId: destino.cotizacionId ?? null,
      fechaDesde: '2026-01-05',
      fechaHasta: null,
      modo: 'porcentaje',
      pesoDedicacion: null,
      horasAsignadas: null,
      actualizada: true,
      ...extra,
    },
    hoy,
  ).id;

/** Un mundo chico (todo cargado por `crud`) para inyectar datos incoherentes por SQL. */
function mundoChico(): Mundo {
  const m = mundoBase();
  const beto = colab(m, 'Beto', m.sim, m.proc);
  const eli = colab(m, 'Eli', m.dis, null);
  const p1 = proyecto(m, 'P1', { fechaDeadline: '2026-06-30' });
  const pm = proyecto(m, 'PM', {
    fechaInicio: '2026-02-02',
    horasPresupuestadas: 100,
    areas: [
      { areaId: m.sim, subareaId: m.proc, horas: 60 },
      { areaId: m.dis, subareaId: null, horas: 40 },
    ],
  });
  const aP1 = asignar(m, { proyectoId: p1 }, beto, { pesoDedicacion: 0.5 });
  const aPM = asignar(m, { proyectoId: pm }, eli, { pesoDedicacion: 0.5, fechaDesde: '2026-02-02' });
  const aus = crud.crearAusencia(m.ctx, { colaboradorId: beto, fecha: '2026-02-04', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 }).id;
  const fer = crud.crearExcepcion(m.ctx, { fecha: '2026-02-16', motivo: 'Carnaval', horasADescontar: 18 }).id;
  const c1 = cotizacion(m, 'C1', { idHubspot: '1001' });
  const aC1 = asignar(m, { cotizacionId: c1 }, beto, { pesoDedicacion: 0.3, fechaDesde: '2026-03-09' });
  m.ids = { beto, eli, p1, pm, aP1, aPM, aus, fer, c1, aC1 };
  return m;
}

// ===========================================================================
// 2. Flujo completo por la aplicacion: la base queda coherente
// ===========================================================================

describe('base nueva y base cargada solo con las funciones de crud', () => {
  it('una base nueva no tiene ningun hallazgo (ni siquiera avisos) y las dos verificaciones de SQLite dan limpio', () => {
    const db = abrirBase({ enMemoria: true });
    expect(auditarBase(db)).toEqual([]);
    expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('todos los flujos (altas, ediciones, pausas, cierre, seguimiento, conversion y reversion, borrados) dejan 0 incoherencias; y el informe coincide con las vistas', () => {
    const m = mundoBase();
    const { ctx, db } = m;
    const cliAcme = crud.crearCliente(ctx, { nombre: 'ACME', fechaAlta: '2026-01-01', fechaBaja: null }).id;
    crud.crearCliente(ctx, { nombre: 'Beta SA', fechaAlta: '2026-01-01', fechaBaja: null });

    const beto = colab(m, 'Beto', m.sim, m.proc);
    const carla = colab(m, 'Carla', m.sim, m.proc, 40);
    const dani = colab(m, 'Dani', m.sim, m.ana);
    const eli = colab(m, 'Eli', m.dis, null);
    const fede = colab(m, 'Fede', m.dis, null, 30, { fechaAlta: '2025-06-02' });
    const gaby = colab(m, 'Gaby', m.ges, null);
    const hugo = colab(m, 'Hugo', m.sim, m.proc, 45, { fechaBaja: '2027-01-29' });

    // ausencias y feriados
    crud.crearAusencia(ctx, { colaboradorId: beto, fecha: '2026-02-04', horasPorTipo: { vacaciones: 9 }, horasExtra: 0 });
    crud.crearAusenciasEnLote(ctx, { colaboradorIds: [carla, dani], fecha: '2026-03-04', horasPorTipo: { vacaciones: 18 }, horasExtra: 0 });
    crud.crearAusencia(ctx, { colaboradorId: eli, fecha: '2026-02-11', horasPorTipo: { enfermedad: 9 }, horasExtra: 4 });
    crud.crearExcepcion(ctx, { fecha: '2026-02-16', motivo: 'Carnaval', horasADescontar: 18 });
    crud.crearExcepcion(ctx, { fecha: '2026-03-24', motivo: 'Memoria', horasADescontar: 9 });

    // proyectos
    const p1 = proyecto(m, 'P1', { clienteId: cliAcme, fechaDeadline: '2026-04-30', pesoPrioridad: 2 });
    const p2 = proyecto(m, 'P2', { subareaId: m.ana, horasPresupuestadas: 80, fechaInicio: '2026-01-12' });
    const pm = proyecto(m, 'PM', {
      fechaInicio: '2026-02-02',
      fechaDeadline: '2026-06-30',
      horasPresupuestadas: 100,
      areas: [
        { areaId: m.sim, subareaId: m.proc, horas: 60 },
        { areaId: m.dis, subareaId: null, horas: 40 },
      ],
    });
    const p3 = proyecto(m, 'P3', { areaId: m.dis, subareaId: null, horasPresupuestadas: 50, fechaInicio: '2026-02-02' });
    const p4 = proyecto(m, 'P4', { areaId: m.ges, subareaId: null, horasPresupuestadas: 30, fechaInicio: '2026-03-02', fechaDeadline: '2026-05-29' });
    const p5 = proyecto(m, 'P5', { areaId: m.sim, subareaId: null, horasPresupuestadas: 200, fechaInicio: '2026-01-19' });
    crud.actualizarSeguimientoProyecto(ctx, p5, { porcentajeAvance: 40, horasConsumidas: 30 });

    // asignaciones: % de la persona, exclusiva, horas, partes del proyecto, area que representa
    asignar(m, { proyectoId: p1 }, beto, { pesoDedicacion: 0.6 });
    asignar(m, { proyectoId: p2 }, beto, { pesoDedicacion: 0.4, fechaDesde: '2026-01-12' });
    asignar(m, { proyectoId: p1 }, carla);
    asignar(m, { proyectoId: p2 }, dani, { modo: 'horas', horasAsignadas: 40, fechaDesde: '2026-01-12', fechaHasta: '2026-03-27' });
    asignar(m, { proyectoId: pm }, eli, { pesoDedicacion: 0.5, topePorcentajeProyecto: 0.4, fechaDesde: '2026-02-02' });
    asignar(m, { proyectoId: pm }, fede, { modo: 'horas', horasAsignadas: 30, topeHorasProyecto: 20, fechaDesde: '2026-02-02', fechaHasta: '2026-04-30' });
    asignar(m, { proyectoId: pm }, hugo, { fechaDesde: '2026-02-02', fechaHasta: '2026-12-31' });
    asignar(m, { proyectoId: pm }, gaby, { pesoDedicacion: 0.25, fechaDesde: '2026-02-02', areaRepresentadaId: m.dis });
    asignar(m, { proyectoId: p3 }, eli, { fechaDesde: '2026-02-02', fechaHasta: '2026-03-13' });
    asignar(m, { proyectoId: p4 }, gaby, { fechaDesde: '2026-03-02' });
    crud.crearAsignacionesEnLote(ctx, { proyectoId: p5, colaboradorIds: [dani], fechaDesde: '2026-01-19' }, HOY);

    // pausa y reanudacion, cierre
    crud.pausarProyecto(ctx, p4, '2026-03-09');
    crud.reanudarProyecto(ctx, p4, '2026-03-16');
    crud.cerrarProyecto(ctx, p3, '2026-03-13');

    // cotizaciones: con y sin varias areas, con recursos, estado inactivo, conversion y reversion, borrado
    const c1 = cotizacion(m, 'Cot1', { idHubspot: '1001', fechaCotizada: '2026-02-20' });
    asignar(m, { cotizacionId: c1 }, carla, { fechaDesde: '2026-03-09' });
    const c2 = cotizacion(m, 'Cot2', {
      idHubspot: '1002',
      horasTotales: 60,
      areas: [
        { areaId: m.sim, subareaId: m.proc, horas: 40 },
        { areaId: m.dis, subareaId: null, horas: 20 },
      ],
    });
    asignar(m, { cotizacionId: c2 }, eli, { pesoDedicacion: 0.3, fechaDesde: '2026-03-09' });
    const c3 = cotizacion(m, 'Cot3', { estado: 'Inactivo' });
    crud.convertirCotizacion(ctx, c1, HOY);
    crud.revertirConversion(ctx, c1);
    crud.convertirCotizacion(ctx, c2, HOY);
    crud.borrarCotizacion(ctx, c3);

    // parametros
    crud.actualizarParametro(ctx, 'objetivo_ocupacion', { valor: 0.7 });

    // ediciones y borrados
    crud.actualizarProyecto(ctx, p2, {
      nombre: 'P2',
      numeroPresupuesto: '1234',
      clienteId: cliAcme,
      areaId: m.sim,
      subareaId: m.ana,
      horasPresupuestadas: 90,
      fechaInicio: '2026-01-12',
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: 1,
      observaciones: null,
    });
    const tmp = proyecto(m, 'P-temporal');
    crud.borrarProyecto(ctx, tmp);
    const asigTmp = asignar(m, { proyectoId: p5 }, carla, { pesoDedicacion: 0.1, fechaDesde: '2026-02-02' });
    crud.borrarAsignacion(ctx, asigTmp);
    const ausTmp = crud.crearAusencia(ctx, { colaboradorId: carla, fecha: '2026-04-06', horasPorTipo: { otros: 4 }, horasExtra: 0 }).id;
    crud.borrarAusencia(ctx, ausTmp);
    const excTmp = crud.crearExcepcion(ctx, { fecha: '2026-05-01', motivo: 'Trabajador', horasADescontar: 9 }).id;
    crud.borrarExcepcion(ctx, excTmp);

    // ---- la base queda coherente
    expect(incoherencias(db)).toEqual([]);
    expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    expect(db.pragma('foreign_key_check')).toEqual([]);

    // ---- y lo que se arma a partir de ella es consistente entre vistas e informe
    const datos = cargarDatosModelo(db);
    expect(datos.proyectos.length).toBeGreaterThanOrEqual(7);
    const r = calcularConCotizaciones(datos, [], { hoy: HOY });
    const semanal = resumenSemanal(r, FILTRO_VACIO, datos.parametros.objetivoOcupacion);
    const detalle = detalleProyectos(r, FILTRO_VACIO);
    const trimestral = resumenTrimestral(r, FILTRO_VACIO, datos.parametros.objetivoOcupacion);
    expect(semanal.kpis.capacidadTotal).toBeGreaterThan(0);
    expect(semanal.kpis.horasOcupadas).toBeGreaterThan(0);
    // las mismas horas ocupadas por el lado semanal, trimestral y por proyecto
    const ocupadasSemanal = semanal.semanas.reduce((t, s) => t + s.horasOcupadas, 0);
    expect(trimestral.trimestres.reduce((t, x) => t + x.horasOcupadas, 0)).toBeCloseTo(ocupadasSemanal, 6);
    expect(detalle.reduce((t, f) => t + f.horasAsignadas, 0)).toBeCloseTo(ocupadasSemanal, 6);
    expect(trimestral.trimestres.reduce((t, x) => t + x.capacidadTotal, 0)).toBeCloseTo(semanal.kpis.capacidadTotal, 6);

    const informe = armarInforme(db, HOY, null);
    const seccion = (t: string) => informe.secciones.find((s) => s.titulo === t)!;
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const sSem = seccion('Tablero - Resumen semanal');
    expect(sSem.filas).toHaveLength(semanal.semanas.length);
    sSem.filas.forEach((fila, i) => {
      const s = semanal.semanas[i]!;
      expect([fila[1], fila[2], fila[3]]).toEqual([r1(s.capacidadTotal), r1(s.horasOcupadas), r1(s.horasLibres)]);
    });
    const sDet = seccion('Tablero - Detalle por proyecto');
    expect(sDet.filas.map((f) => f[1])).toEqual(detalle.map((f) => f.nombre));
    const sTri = seccion('Tablero - Resumen trimestral');
    expect(sTri.filas).toHaveLength(trimestral.trimestres.length);
    sTri.filas.forEach((fila, i) => {
      const t = trimestral.trimestres[i]!;
      expect([fila[1], fila[2], fila[6]]).toEqual([r1(t.capacidadTotal), r1(t.horasOcupadas), t.semanas]);
    });
    const actual = trimestreDe(r.semanaActual).clave;
    for (const fila of seccion('Tablero - Ocupacion area y mes').filas) {
      const area = fila[0] as string;
      const sem = resumenSemanal(r, { ...FILTRO_VACIO, areas: [area] }, datos.parametros.objetivoOcupacion).semanas.filter((s) => trimestreDe(s.semana).clave === actual);
      const cap = sem.reduce((t, s) => t + s.capacidadTotal, 0);
      const oc = sem.reduce((t, s) => t + s.horasOcupadas, 0);
      expect(fila[fila.length - 1]).toBe(cap > 0 ? r1((oc / cap) * 100) : null);
    }
    const cuenta = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
    expect(seccion('Datos - Proyectos').filas).toHaveLength(cuenta('SELECT COUNT(*) n FROM proyecto'));
    expect(seccion('Datos - Asignaciones').filas).toHaveLength(cuenta('SELECT COUNT(*) n FROM asignacion'));
    expect(seccion('Datos - Cotizaciones').filas).toHaveLength(cuenta('SELECT COUNT(*) n FROM cotizacion'));
    expect(seccion('Datos - Colaboradores').filas).toHaveLength(cuenta('SELECT COUNT(*) n FROM colaborador'));
    // la foto que se guarda para la semana siguiente sale de las mismas vistas
    expect(Object.keys(informe.foto.proyectos)).toHaveLength(detalle.length);
    for (const [area, ocupacion] of Object.entries(informe.foto.ocupacionPorArea)) {
      const k = resumenSemanal(r, { ...FILTRO_VACIO, areas: [area] }, datos.parametros.objetivoOcupacion).kpis.porcentajeOcupacion;
      expect(ocupacion).toBeCloseTo(k, 9);
    }

    // los avisos que si deberian aparecer en este mundo
    const avisos = auditarBase(db).filter((h) => h.tipo === 'aviso').map((h) => h.id);
    expect(avisos).toContain('aviso-colaborador-con-baja');
    expect(avisos).not.toContain('aviso-asignacion-pendiente-de-actualizar'); // todas se cargaron con el formulario nuevo
  });
});

// ===========================================================================
// 3. Sensibilidad: cada regla detecta el dato incoherente
// ===========================================================================

describe('el auditor detecta cada incoherencia inyectada (si no, "0 filas" no probaria nada)', () => {
  const casos: Array<[string, (m: Mundo) => void, { sinClaves?: boolean }?]> = [
    ['ausencia-semana-no-lunes', (m) => m.db.prepare("UPDATE ausencia SET semana = '2026-02-04'").run()],
    [
      'ausencia-sin-horas',
      (m) =>
        m.db
          .prepare("INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en) VALUES ('x1', ?, '2026-04-06', 0, 'sistema', '2026-01-01')")
          .run(m.ids['beto']),
    ],
    [
      'ausencia-fuera-de-vigencia',
      (m) =>
        m.db
          .prepare("INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en) VALUES ('x2', ?, '2024-01-01', 8, 'sistema', '2026-01-01')")
          .run(m.ids['beto']),
    ],
    ['feriado-fin-de-semana', (m) => m.db.prepare("INSERT INTO excepcion_semanal (id, semana, motivo, horas_a_descontar, creado_por, creado_en) VALUES ('f1', '2026-03-07', 'Sabado', 9, 'sistema', '2026-01-01')").run()],
    ['feriado-sin-horas', (m) => m.db.prepare("INSERT INTO excepcion_semanal (id, semana, motivo, horas_a_descontar, creado_por, creado_en) VALUES ('f2', '2026-03-09', 'Cero', 0, 'sistema', '2026-01-01')").run()],
    ['asignacion-peso-fuera-de-rango', (m) => m.db.prepare('UPDATE asignacion SET peso_dedicacion = 1.5 WHERE id = ?').run(m.ids['aP1'])],
    ['asignacion-ambos-topes', (m) => m.db.prepare('UPDATE asignacion SET tope_porcentaje_proyecto = 0.5, tope_horas_proyecto = 10 WHERE id = ?').run(m.ids['aP1'])],
    ['asignacion-posterior-a-la-baja', (m) => m.db.prepare("UPDATE colaborador SET fecha_baja = '2026-01-01' WHERE id = ?").run(m.ids['beto'])],
    ['asignacion-pasa-de-la-baja', (m) => m.db.prepare("UPDATE colaborador SET fecha_baja = '2026-01-20' WHERE id = ?").run(m.ids['beto'])],
    ['asignacion-antes-del-alta', (m) => m.db.prepare("UPDATE colaborador SET fecha_alta = '2026-02-01' WHERE id = ?").run(m.ids['beto'])],
    ['asignacion-termina-antes-del-proyecto', (m) => {
      m.db.prepare("UPDATE asignacion SET fecha_hasta = '2026-01-31' WHERE id = ?").run(m.ids['aP1']);
      m.db.prepare("UPDATE proyecto SET fecha_inicio = '2026-03-01' WHERE id = ?").run(m.ids['p1']);
    }],
    ['pausas-superpuestas', (m) => {
      const ins = m.db.prepare("INSERT INTO proyecto_pausa (id, proyecto_id, fecha_desde, fecha_hasta, creado_por, creado_en) VALUES (?, ?, ?, ?, 'sistema', '2026-01-01')");
      ins.run('pa1', m.ids['p1'], '2026-03-02', '2026-03-10');
      ins.run('pa2', m.ids['p1'], '2026-03-05', '2026-03-12');
    }],
    ['proyecto-pausado-y-cerrado', (m) => {
      m.db.prepare("UPDATE proyecto SET fecha_fin_real = '2026-03-01', fecha_deadline = NULL WHERE id = ?").run(m.ids['p1']);
      m.db.prepare("INSERT INTO proyecto_pausa (id, proyecto_id, fecha_desde, creado_por, creado_en) VALUES ('pa3', ?, '2026-02-01', 'sistema', '2026-01-01')").run(m.ids['p1']);
    }],
    ['proyecto-pausado-con-limite', (m) => m.db.prepare("INSERT INTO proyecto_pausa (id, proyecto_id, fecha_desde, creado_por, creado_en) VALUES ('pa4', ?, '2026-02-01', 'sistema', '2026-01-01')").run(m.ids['p1'])],
    ['aviso-asignacion-a-proyecto-cerrado-abierta', (m) => m.db.prepare("UPDATE proyecto SET fecha_fin_real = '2026-03-01' WHERE id = ?").run(m.ids['p1'])],
    ['nombre-repetido-colaborador', (m) => m.db.prepare("INSERT INTO colaborador (id, nombre, area_id, horas_por_semana, fecha_alta, creado_por, creado_en) VALUES ('c-dup', 'BETO ', ?, 40, '2025-01-06', 'sistema', '2026-01-01')").run(m.sim)],
    ['nombre-repetido-proyecto', (m) => m.db.prepare("UPDATE proyecto SET nombre = 'p1 ' WHERE id = ?").run(m.ids['pm'])],
    ['proyecto-multiarea-no-suma', (m) => m.db.prepare('UPDATE proyecto SET horas_totales = 999 WHERE id = ?').run(m.ids['pm'])],
    ['asignacion-area-representada-no-pertenece', (m) => m.db.prepare('UPDATE asignacion SET area_representada_id = ? WHERE id = ?').run(m.ges, m.ids['aPM'])],
    ['asignacion-area-representada-en-una-sola-area', (m) => m.db.prepare('UPDATE asignacion SET area_representada_id = ? WHERE id = ?').run(m.dis, m.ids['aP1'])],
    ['cotizacion-estado-invalido', (m) => { m.db.pragma('foreign_keys = OFF'); m.db.prepare("UPDATE cotizacion SET estado = 'Borrador' WHERE id = ?").run(m.ids['c1']); }, { sinClaves: true }],
    ['estado-cotizacion-extra', (m) => m.db.prepare("INSERT INTO estado_cotizacion (nombre, orden, es_terminal) VALUES ('Probable', 5, 0)").run()],
    ['cotizacion-hubspot-no-numerico', (m) => m.db.prepare("UPDATE cotizacion SET id_hubspot = '12ab' WHERE id = ?").run(m.ids['c1'])],
    ['cotizacion-convertida-con-estado-distinto', (m) => m.db.prepare("UPDATE cotizacion SET proyecto_convertido_id = ? WHERE id = ?").run(m.ids['p1'], m.ids['c1'])],
    ['fecha-invalida-proyecto', (m) => m.db.prepare("UPDATE proyecto SET fecha_inicio = '2026-01-5' WHERE id = ?").run(m.ids['p1'])],
    ['parametro-eficiencia-fuera-de-rango', (m) => m.db.prepare("UPDATE parametro SET valor = -1 WHERE clave = 'eficiencia_base'").run()],
    ['huerfana-asignacion-colaborador', (m) => { m.db.pragma('foreign_keys = OFF'); m.db.prepare('DELETE FROM colaborador WHERE id = ?').run(m.ids['beto']); }, { sinClaves: true }],
    ['foreign_key_check', (m) => { m.db.pragma('foreign_keys = OFF'); m.db.prepare('DELETE FROM proyecto WHERE id = ?').run(m.ids['p1']); }, { sinClaves: true }],
    ['huerfana-asignacion-proyecto', (m) => { m.db.pragma('foreign_keys = OFF'); m.db.prepare('DELETE FROM proyecto WHERE id = ?').run(m.ids['p1']); }, { sinClaves: true }],
    ['colaborador-baja-antes-del-alta', (m) => { m.db.pragma('ignore_check_constraints = ON'); m.db.prepare("UPDATE colaborador SET fecha_baja = '2020-01-01' WHERE id = ?").run(m.ids['beto']); }],
  ];

  for (const [reglaEsperada, inyectar] of casos) {
    // El nombre con el prefijo 'fecha-invalida-proyecto' es un alias de la regla 'proyecto-fecha-invalida'.
    const esperada = reglaEsperada === 'fecha-invalida-proyecto' ? 'proyecto-fecha-invalida' : reglaEsperada;
    it(`detecta: ${esperada}`, () => {
      const m = mundoChico();
      // El mundo chico sano no tiene incoherencias.
      expect(incoherencias(m.db)).toEqual([]);
      inyectar(m);
      const hallazgos = auditarBase(m.db);
      const h = hallazgos.find((x) => x.id === esperada);
      expect(h, `no detecto ${esperada}; detecto: ${hallazgos.map((x) => x.id).join(', ')}`).toBeDefined();
      expect(h!.filas).toBeGreaterThan(0);
    });
  }

  it('la base misma rechaza lo que sus restricciones cubren: semana de ausencia duplicada, hasta anterior a desde, proyecto Y cotizacion, ID HubSpot repetido, tope % mayor que 1, baja anterior al alta, estado inexistente', () => {
    const m = mundoChico();
    const { db } = m;
    const falla = (sql: string, ...params: unknown[]): void => {
      expect(() => db.prepare(sql).run(...params)).toThrow();
    };
    falla("INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en) VALUES ('d1', ?, '2026-02-02', 4, 'sistema', '2026-01-01')", m.ids['beto']);
    falla("UPDATE asignacion SET fecha_hasta = '2026-01-01' WHERE id = ?", m.ids['aP1']);
    falla('UPDATE asignacion SET cotizacion_id = ? WHERE id = ?', m.ids['c1'], m.ids['aP1']);
    falla("INSERT INTO cotizacion (id, nombre, area_id, horas_totales, fecha_inicio, estado, id_hubspot, creado_por, creado_en) VALUES ('k9', 'Otra', ?, 10, '2026-03-09', 'Activo', '1001', 'sistema', '2026-01-01')", m.sim);
    falla('UPDATE asignacion SET tope_porcentaje_proyecto = 1.5 WHERE id = ?', m.ids['aP1']);
    falla("UPDATE colaborador SET fecha_baja = '2020-01-01' WHERE id = ?", m.ids['beto']);
    falla("UPDATE cotizacion SET estado = 'Inventado' WHERE id = ?", m.ids['c1']);
    falla('UPDATE asignacion SET horas_asignadas = -5, modo = ? WHERE id = ?', 'horas', m.ids['aP1']);
    expect(incoherencias(db)).toEqual([]); // los intentos fallidos no dejaron nada a medias
  });
});

// ===========================================================================
// 4. La aplicacion rechaza al guardar los datos incoherentes que la especificacion prohibe
// ===========================================================================

describe('la aplicacion rechaza al guardar el dato incoherente (seccion 21 y 7, D32, D37, D40, D45)', () => {
  const rechaza = (fn: () => unknown, mensaje?: RegExp): void => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(crud.ErrorDeValidacion);
      if (mensaje !== undefined) expect((e as crud.ErrorDeValidacion).errores.join(' ')).toMatch(mensaje);
      return;
    }
    throw new Error('se esperaba un rechazo y la operacion se acepto');
  };

  it('ausencias: una por persona y semana, sin horas no se guarda, y una fecha a mitad de semana se ancla al lunes', () => {
    const m = mundoChico();
    const beto = m.ids['beto']!;
    rechaza(() => crud.crearAusencia(m.ctx, { colaboradorId: beto, fecha: '2026-02-05', horasPorTipo: { vacaciones: 4 }, horasExtra: 0 }), /ya tiene una ausencia/);
    rechaza(() => crud.crearAusencia(m.ctx, { colaboradorId: beto, fecha: '2026-04-08', horasPorTipo: {}, horasExtra: 0 }), /no tiene horas/);
    rechaza(() => crud.crearAusencia(m.ctx, { colaboradorId: beto, fecha: '2026-04-08', horasPorTipo: { vacaciones: -3 }, horasExtra: 0 }));
    const id = crud.crearAusencia(m.ctx, { colaboradorId: beto, fecha: '2026-04-08', horasPorTipo: { vacaciones: 4 }, horasExtra: 0 }).id;
    expect(m.db.prepare('SELECT semana FROM ausencia WHERE id = ?').get(id)).toEqual({ semana: '2026-04-06' });
  });

  it('feriados: ni sabado ni domingo, ni 0 horas', () => {
    const m = mundoChico();
    rechaza(() => crud.crearExcepcion(m.ctx, { fecha: '2026-03-07', motivo: 'Sabado', horasADescontar: 9 }), /sábado o domingo/);
    rechaza(() => crud.crearExcepcion(m.ctx, { fecha: '2026-03-08', motivo: 'Domingo', horasADescontar: 9 }), /sábado o domingo/);
    rechaza(() => crud.crearExcepcion(m.ctx, { fecha: '2026-03-09', motivo: 'Cero', horasADescontar: 0 }));
  });

  it('nombres: colaboradores, clientes y proyectos no se repiten aunque cambien mayusculas, tildes o espacios', () => {
    const m = mundoChico();
    rechaza(() => colab(m, ' BETO', m.sim, m.proc), /Ya existe/);
    rechaza(() => colab(m, 'bèto', m.sim, m.proc), /Ya existe/);
    crud.crearCliente(m.ctx, { nombre: 'Akron', fechaAlta: '2026-01-01', fechaBaja: null });
    rechaza(() => crud.crearCliente(m.ctx, { nombre: 'AKRON', fechaAlta: '2026-01-01', fechaBaja: null }), /Ya existe/);
    rechaza(() => proyecto(m, 'p1'), /Ya existe/);
    rechaza(() => proyecto(m, 'P1  '), /Ya existe/);
  });

  it('cotizaciones: ID HubSpot repetido o con letras, el estado "Proyecto en curso" a mano, y la convertida no se edita ni se borra', () => {
    const m = mundoChico();
    rechaza(() => cotizacion(m, 'Otra', { idHubspot: '1001' }), /ya está cargado/);
    rechaza(() => cotizacion(m, 'Otra', { idHubspot: '10x1' }), /solo dígitos/);
    rechaza(() => cotizacion(m, 'Otra', { estado: 'Proyecto en curso' }));
    rechaza(() => cotizacion(m, 'Otra', { estado: 'Borrador' }), /no existe/);
    const c = cotizacion(m, 'Para convertir', { idHubspot: '2002' });
    crud.convertirCotizacion(m.ctx, c, HOY);
    rechaza(() => crud.borrarCotizacion(m.ctx, c));
    rechaza(() =>
      crud.actualizarCotizacion(m.ctx, c, {
        nombre: 'Para convertir',
        numeroPresupuesto: null,
        clienteId: null,
        areaId: m.sim,
        subareaId: m.proc,
        horasTotales: 70,
        fechaInicio: '2026-03-09',
        fechaDeadline: null,
        pesoPrioridad: null,
        estado: 'Activo',
        observaciones: null,
      }),
    );
  });

  it('asignaciones: fechas cruzadas, dedicacion fuera de 0 a 1, los dos topes juntos, tope en % mayor que 1, horas con porcentaje, destino doble o ninguno', () => {
    const m = mundoChico();
    const { beto, p1, c1 } = m.ids as { beto: string; p1: string; c1: string };
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { fechaDesde: '2026-03-09', fechaHasta: '2026-03-02' }), /no puede ser posterior/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { pesoDedicacion: 1.5 }), /escala 0 a 1/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { pesoDedicacion: -0.1 }), /negativa/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { topePorcentajeProyecto: 0.5, topeHorasProyecto: 10 }), /no en las dos/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { topePorcentajeProyecto: 1.5 }), /100 %/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { topePorcentajeProyecto: 0 }), /mayor que cero/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { topeHorasProyecto: -4 }), /mayores que cero/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { modo: 'porcentaje', pesoDedicacion: 0.1, horasAsignadas: 10 }), /no se cargan horas/);
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { modo: 'horas', horasAsignadas: 0 }), /cero/);
    rechaza(() => asignar(m, { proyectoId: p1, cotizacionId: c1 }, beto));
    rechaza(() => asignar(m, {}, beto));
    // sobreasignacion (7.1) y tambien en cotizaciones (D47)
    rechaza(() => asignar(m, { proyectoId: p1 }, beto, { pesoDedicacion: 0.6 }), /quedaría al/);
    // P1 tiene que seguir en marcha en marzo: una asignacion abierta dura hasta el fin estimado de su proyecto (N-1).
    crud.actualizarSeguimientoProyecto(m.ctx, p1, { horasPresupuestadas: 5000 });
    rechaza(() => asignar(m, { cotizacionId: c1 }, beto, { pesoDedicacion: 0.9, fechaDesde: '2026-03-09' }));
  });

  it('colaboradores: ni en una asignacion despues de la baja, ni sin "hasta" con baja cargada; baja anterior al alta; horas en 0; subarea de otra area', () => {
    const m = mundoChico();
    const p1 = m.ids['p1']!;
    const luis = colab(m, 'Luis', m.sim, m.proc, 45, { fechaBaja: '2026-06-30' });
    rechaza(() => asignar(m, { proyectoId: p1 }, luis, { fechaDesde: '2026-07-06', fechaHasta: '2026-07-31', pesoDedicacion: 0.2 }), /baja/);
    rechaza(() => asignar(m, { proyectoId: p1 }, luis, { pesoDedicacion: 0.2 }), /baja/);
    rechaza(() => asignar(m, { proyectoId: p1 }, luis, { pesoDedicacion: 0.2, fechaHasta: '2026-07-31' }), /baja/);
    asignar(m, { proyectoId: p1 }, luis, { pesoDedicacion: 0.2, fechaHasta: '2026-06-30' }); // en regla
    rechaza(() => colab(m, 'Mara', m.sim, m.proc, 45, { fechaAlta: '2026-05-01', fechaBaja: '2026-04-01' }), /no puede ser posterior/);
    rechaza(() => colab(m, 'Nora', m.sim, m.proc, 0), /cero/);
    rechaza(() => colab(m, 'Olga', m.dis, m.proc), /no pertenece/);
  });

  it('varias areas: las horas suman el total, no se puede sacar un area que alguien representa ni elegir un area ajena', () => {
    const m = mundoChico();
    const { pm, eli } = m.ids as { pm: string; eli: string };
    const gaby = colab(m, 'Gaby', m.ges, null);
    rechaza(() => proyecto(m, 'Mal', { horasPresupuestadas: 100, areas: [{ areaId: m.sim, subareaId: m.proc, horas: 50 }, { areaId: m.dis, subareaId: null, horas: 40 }] }), /sum/);
    rechaza(() => asignar(m, { proyectoId: pm }, gaby, { pesoDedicacion: 0.2, fechaDesde: '2026-02-02' }), /elegí cuál representa/);
    rechaza(() => asignar(m, { proyectoId: pm }, gaby, { pesoDedicacion: 0.2, fechaDesde: '2026-02-02', areaRepresentadaId: m.ges }), /no es una de las áreas/);
    asignar(m, { proyectoId: pm }, gaby, { pesoDedicacion: 0.2, fechaDesde: '2026-02-02', areaRepresentadaId: m.dis });
    // Sacar Diseño del proyecto mientras Eli y Gaby lo representan
    rechaza(() =>
      crud.actualizarProyecto(m.ctx, pm, {
        nombre: 'PM',
        numeroPresupuesto: null,
        clienteId: null,
        areaId: m.sim,
        subareaId: m.proc,
        horasPresupuestadas: 100,
        fechaInicio: '2026-02-02',
        fechaDeadline: null,
        fechaFinReal: null,
        pesoPrioridad: null,
        observaciones: null,
        areas: [{ areaId: m.sim, subareaId: m.proc, horas: 100 }],
      }),
    );
    void eli;
  });

  it('proyectos y pausas: limite o fin real antes del inicio, horas 0, no se pausa uno cerrado, no se cierra uno pausado, no se reanuda uno que no esta pausado', () => {
    const m = mundoChico();
    const p1 = m.ids['p1']!;
    rechaza(() => proyecto(m, 'Mal1', { fechaDeadline: '2025-12-01' }), /no puede ser posterior/);
    rechaza(() => proyecto(m, 'Mal2', { fechaFinReal: '2025-12-01' }), /no puede ser posterior/);
    rechaza(() => proyecto(m, 'Mal3', { horasPresupuestadas: 0 }), /cero/);
    rechaza(() => crud.reanudarProyecto(m.ctx, p1, '2026-03-16'), /no está pausado/);
    crud.pausarProyecto(m.ctx, p1, '2026-03-02');
    rechaza(() => crud.pausarProyecto(m.ctx, p1, '2026-03-03'), /ya está pausado/);
    rechaza(() => crud.cerrarProyecto(m.ctx, p1, '2026-03-20'), /pausado/);
    rechaza(() => crud.reanudarProyecto(m.ctx, p1, '2026-02-01'), /no puede ser posterior/);
    crud.reanudarProyecto(m.ctx, p1, '2026-03-16');
    crud.cerrarProyecto(m.ctx, p1, '2026-03-20');
    rechaza(() => crud.pausarProyecto(m.ctx, p1, '2026-03-23'), /cerrado/);
    expect(incoherencias(m.db)).toEqual([]);
  });

  it('parametros fuera de rango, y borrar lo que esta en uso', () => {
    const m = mundoChico();
    rechaza(() => crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 0 }));
    rechaza(() => crud.actualizarParametro(m.ctx, 'eficiencia_base', { valor: 1.5 }));
    rechaza(() => crud.actualizarParametro(m.ctx, 'jornada_estandar_semanal', { valor: 0 }));
    rechaza(() => crud.actualizarParametro(m.ctx, 'objetivo_ocupacion', { valor: -1 }));
    rechaza(() => crud.actualizarParametro(m.ctx, 'objetivo_ocupacion', { valor: 1.5 }));
    rechaza(() => crud.borrarProyecto(m.ctx, m.ids['p1']!), /asignación/);
    rechaza(() => crud.borrarArea(m.ctx, m.sim));
    expect(incoherencias(m.db)).toEqual([]);
  });
});

// ===========================================================================
// 5. HALLAZGOS (it.fails): lo que la aplicacion deja pasar y la especificacion o D45 prohiben
// ===========================================================================

describe('HALLAZGOS: datos incoherentes que la aplicacion permite crear', () => {
  // Requisito (D45, seccion 21): "una asignacion no puede pasar de su fecha de baja: tiene que terminar ese dia o antes".
  // `darDeBajaColaborador` (crud.ts ~662-683) y `actualizarColaborador` (crud.ts ~589-656) no miran las asignaciones que la persona ya
  // tiene: la regla solo se aplica al CARGAR la asignacion. Dar de baja despues deja asignaciones abiertas o posteriores a la baja.
  // Pregunta para el usuario: al dar de baja, Â¿se rechaza, se avisa o se corta automaticamente la fecha hasta de sus asignaciones?
  // Respuesta del usuario (2026-11-11): se rechaza la baja.
  it('H-BAJA (CORREGIDO): dar de baja a alguien con una asignacion abierta se rechaza y no deja datos incoherentes', () => {
    const m = mundoChico();
    expect(() => crud.darDeBajaColaborador(m.ctx, m.ids['beto']!, '2026-01-20')).toThrow(/siguen después de la baja/);
    expect(auditarBase(m.db).filter((h) => h.id.startsWith('asignacion-pasa-de-la-baja') || h.id === 'asignacion-posterior-a-la-baja')).toEqual([]);
  });

  it('H-BAJA-2 (CORREGIDO): editar la fecha de baja de un colaborador (formulario) tambien revisa sus asignaciones', () => {
    const m = mundoChico();
    expect(() =>
      crud.actualizarColaborador(m.ctx, m.ids['beto']!, {
        nombre: 'Beto',
        areaId: m.sim,
        subareaId: m.proc,
        horasPorSemana: 45,
        fechaAlta: '2025-01-06',
        fechaBaja: '2026-01-20',
      }),
    ).toThrow(/siguen después de la baja/);
    expect(auditarBase(m.db).filter((h) => h.id === 'asignacion-pasa-de-la-baja')).toEqual([]);
  });

  // Requisito (D32): "no se cierra pausado": `cerrarProyecto` lo rechaza, pero el formulario de edicion
  // (`actualizarProyecto` -> `validarProyecto`, crud.ts ~1491-1535) no mira las pausas y deja cargar un fin real en un proyecto pausado.
  it.fails('HALLAZGO H-PAUSADO-CERRADO: editar un proyecto pausado y cargarle fecha de fin real lo deja pausado Y cerrado', () => {
    const m = mundoChico();
    const p1 = m.ids['p1']!;
    crud.pausarProyecto(m.ctx, p1, '2026-03-02');
    crud.actualizarProyecto(m.ctx, p1, {
      nombre: 'P1',
      numeroPresupuesto: null,
      clienteId: null,
      areaId: m.sim,
      subareaId: m.proc,
      horasPresupuestadas: 100,
      fechaInicio: '2026-01-05',
      fechaDeadline: null,
      fechaFinReal: '2026-03-20',
      pesoPrioridad: null,
      observaciones: null,
    });
    expect(auditarBase(m.db).filter((h) => h.id === 'proyecto-pausado-y-cerrado')).toEqual([]);
  });

  // Requisito (D32): pausas sucesivas, una despues de la otra. `pausarProyecto` (crud.ts ~2013-2052) no compara con las pausas ya
  // cerradas: se puede pausar con una fecha que cae dentro de una pausa anterior (en la base real hay 1 caso: 2 pausas del
  // mismo dia 24/09/2026 de "prueba pausa").
  it.fails('HALLAZGO H-PAUSAS-SOLAPADAS: pausar, reanudar y volver a pausar con una fecha anterior a la reanudacion deja dos pausas superpuestas', () => {
    const m = mundoChico();
    const p1 = m.ids['p1']!;
    crud.pausarProyecto(m.ctx, p1, '2026-03-02');
    crud.reanudarProyecto(m.ctx, p1, '2026-03-16');
    crud.pausarProyecto(m.ctx, p1, '2026-03-10');
    expect(auditarBase(m.db).filter((h) => h.id === 'pausas-superpuestas')).toEqual([]);
  });
});

describe('PREGUNTAS (comportamiento actual, a confirmar con el usuario)', () => {
  it('se puede cargar una ausencia o unas horas extra en una semana en la que la persona todavia no esta vigente: suma capacidad "fantasma"', () => {
    const m = mundoChico();
    const luis = colab(m, 'Luis', m.sim, m.proc, 45, { fechaAlta: '2026-09-07' });
    crud.crearAusencia(m.ctx, { colaboradorId: luis, fecha: '2026-03-02', horasPorTipo: {}, horasExtra: 8 });
    expect(auditarBase(m.db).map((h) => h.id)).toContain('ausencia-fuera-de-vigencia');
    // La capacidad de esa semana pasa a ser 8 h aunque Luis no trabaja todavia en la empresa.
    const datos = cargarDatosModelo(m.db);
    const r = calcularConCotizaciones(datos, [], { hoy: HOY });
    const fila = r.colaboradores.find((c) => c.id === luis)!.porSemana.find((s) => s.semana === '2026-03-02')!;
    expect(fila.capacidad.diasActivos).toHaveLength(0);
    expect(fila.capacidad.horasEfectivas).toBeGreaterThan(0);
  });

  it('se puede cargar una asignacion que termina antes de que empiece el proyecto (nunca aporta nada; en la base real hay 1)', () => {
    const m = mundoChico();
    asignar(m, { proyectoId: m.ids['p1']! }, m.ids['eli']!, { pesoDedicacion: 0.1, fechaDesde: '2025-11-03', fechaHasta: '2025-11-28' });
    expect(auditarBase(m.db).map((h) => h.id)).toContain('asignacion-termina-antes-del-proyecto');
  });

  it('dos cotizaciones con 70 % cada una para la misma persona se aceptan (el guardado solo compara contra proyectos reales) y, tildadas juntas, el motor marca 140 %', () => {
    // D47 hizo que una asignacion a una cotizacion que sobreasigne se RECHACE, pero `validarSobreasignacion` (reglas.ts ~309-311) solo suma las
    // asignaciones CONFIRMADAS de la persona: dos cotizaciones que se piden la misma persona no se validan entre si.
    const m = mundoBase();
    const ana = colab(m, 'Ana', m.sim, m.proc);
    const c1 = cotizacion(m, 'K1');
    const c2 = cotizacion(m, 'K2');
    asignar(m, { cotizacionId: c1 }, ana, { pesoDedicacion: 0.7, fechaDesde: '2026-03-09' });
    asignar(m, { cotizacionId: c2 }, ana, { pesoDedicacion: 0.7, fechaDesde: '2026-03-09' });
    const r = calcularConCotizaciones(cargarDatosModelo(m.db), [c1, c2], { hoy: HOY });
    expect(r.alertasSobreasignacion.length).toBeGreaterThan(0);
    expect(r.alertasSobreasignacion[0]!.porcentaje).toBeCloseTo(140, 6);
  });

  it('cerrar un proyecto termina sus asignaciones abiertas ese dia (D61, resuelve la pregunta 16.2): la base queda sin "abiertas" en proyectos cerrados', () => {
    const m = mundoChico();
    crud.cerrarProyecto(m.ctx, m.ids['p1']!, '2026-03-20');
    expect(auditarBase(m.db).map((h) => h.id)).not.toContain('aviso-asignacion-a-proyecto-cerrado-abierta');
    expect(incoherencias(m.db)).toEqual([]);
  });
});
