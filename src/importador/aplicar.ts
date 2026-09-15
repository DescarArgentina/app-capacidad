/**
 * Escritura del plan de importación en la base (segunda fase, sección 22).
 *
 * Nunca se llama sin haber mostrado antes el resumen y la separación Área/Subárea,
 * y se niega a escribir si el plan tiene errores.
 *
 * Modos de conflicto para registros que ya existen, identificados por su clave natural
 * (sección 22, último punto): `reemplazar` vacía el modelo y carga todo de cero;
 * `actualizar` sobreescribe los existentes; `omitir` los deja como están. Nunca duplica.
 */

import {
  ahora,
  nuevoId,
  registrarAuditoria,
  USUARIO_IMPORTACION,
  vaciarModelo,
  type BaseDatos,
} from '../servidor/db';
import type { ISODate } from '../motor/tipos';
import type { PlanImportacion } from './importador';

export type ModoConflicto = 'reemplazar' | 'actualizar' | 'omitir';

export interface OpcionesAplicacion {
  modo: ModoConflicto;
  usuarioId?: string;
}

export interface ResultadoAplicacion {
  creados: Record<string, number>;
  actualizados: Record<string, number>;
  omitidos: Record<string, number>;
}

export function aplicarImportacion(
  db: BaseDatos,
  plan: PlanImportacion,
  opciones: OpcionesAplicacion,
): ResultadoAplicacion {
  const errores = plan.problemas.filter((p) => p.gravedad === 'error');
  if (errores.length > 0) {
    throw new Error(
      `La importacion tiene ${errores.length} error(es) sin corregir. No se escribe nada hasta que se resuelvan.`,
    );
  }

  const usuarioId = opciones.usuarioId ?? USUARIO_IMPORTACION;
  const momento = ahora();
  const resultado: ResultadoAplicacion = { creados: {}, actualizados: {}, omitidos: {} };

  const contar = (mapa: Record<string, number>, clave: string): void => {
    mapa[clave] = (mapa[clave] ?? 0) + 1;
  };

  db.transaction(() => {
    if (opciones.modo === 'reemplazar') vaciarModelo(db);

    // ---------------------------------------------------------------- areas
    const idArea = new Map<string, string>();
    const idSubarea = new Map<string, string>();

    const buscarArea = db.prepare<[string], { id: string }>('SELECT id FROM area WHERE nombre = ?');
    const insertarArea = db.prepare(
      `INSERT INTO area (id, nombre, creado_por, creado_en) VALUES (?, ?, ?, ?)`,
    );
    const obtenerArea = (nombre: string): string => {
      const cacheado = idArea.get(nombre);
      if (cacheado !== undefined) return cacheado;
      const existente = buscarArea.get(nombre);
      if (existente !== undefined) {
        idArea.set(nombre, existente.id);
        return existente.id;
      }
      const id = nuevoId();
      insertarArea.run(id, nombre, usuarioId, momento);
      idArea.set(nombre, id);
      contar(resultado.creados, 'area');
      return id;
    };

    const buscarSubarea = db.prepare<[string, string], { id: string }>(
      'SELECT id FROM subarea WHERE area_id = ? AND nombre = ?',
    );
    const insertarSubarea = db.prepare(
      `INSERT INTO subarea (id, area_id, nombre, creado_por, creado_en) VALUES (?, ?, ?, ?, ?)`,
    );
    const obtenerSubarea = (nombreArea: string, nombre: string | null): string | null => {
      if (nombre === null) return null;
      const clave = `${nombreArea}|${nombre}`;
      const cacheado = idSubarea.get(clave);
      if (cacheado !== undefined) return cacheado;
      const areaId = obtenerArea(nombreArea);
      const existente = buscarSubarea.get(areaId, nombre);
      if (existente !== undefined) {
        idSubarea.set(clave, existente.id);
        return existente.id;
      }
      const id = nuevoId();
      insertarSubarea.run(id, areaId, nombre, usuarioId, momento);
      idSubarea.set(clave, id);
      contar(resultado.creados, 'subarea');
      return id;
    };

    // --------------------------------------------------------- colaboradores
    const buscarColaborador = db.prepare<[string], { id: string }>(
      'SELECT id FROM colaborador WHERE nombre = ?',
    );
    const insertarColaborador = db.prepare(
      `INSERT INTO colaborador
         (id, nombre, area_id, subarea_id, horas_por_semana, fecha_alta, fecha_baja, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const actualizarColaborador = db.prepare(
      `UPDATE colaborador
          SET area_id = ?, subarea_id = ?, horas_por_semana = ?, fecha_alta = ?, fecha_baja = ?,
              modificado_por = ?, modificado_en = ?
        WHERE id = ?`,
    );
    const idColaborador = new Map<string, string>();

    for (const c of plan.colaboradores) {
      const areaId = obtenerArea(c.area);
      const subareaId = obtenerSubarea(c.area, c.subarea);
      const existente = buscarColaborador.get(c.nombre);
      if (existente !== undefined) {
        idColaborador.set(c.nombre, existente.id);
        if (opciones.modo === 'omitir') {
          contar(resultado.omitidos, 'colaborador');
          continue;
        }
        actualizarColaborador.run(
          areaId, subareaId, c.horasPorSemana, c.fechaAlta, c.fechaBaja, usuarioId, momento, existente.id,
        );
        contar(resultado.actualizados, 'colaborador');
        registrarAuditoria(db, {
          entidad: 'colaborador', entidadId: existente.id, accion: 'importacion', usuarioId,
          detalle: `Actualizado desde Excel, fila ${c.fila}.`,
        });
        continue;
      }
      const id = nuevoId();
      insertarColaborador.run(
        id, c.nombre, areaId, subareaId, c.horasPorSemana, c.fechaAlta, c.fechaBaja, usuarioId, momento,
      );
      idColaborador.set(c.nombre, id);
      contar(resultado.creados, 'colaborador');
      registrarAuditoria(db, {
        entidad: 'colaborador', entidadId: id, accion: 'importacion',
        usuarioId, detalle: `Creado desde Excel, fila ${c.fila}.`,
      });
    }

    // -------------------------------------------------------------- ausencias
    const buscarAusencia = db.prepare<[string, string], { id: string }>(
      'SELECT id FROM ausencia WHERE colaborador_id = ? AND semana = ?',
    );
    const insertarAusencia = db.prepare(
      `INSERT INTO ausencia (id, colaborador_id, semana, horas_extra, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const actualizarAusencia = db.prepare(
      `UPDATE ausencia SET horas_extra = ?, modificado_por = ?, modificado_en = ? WHERE id = ?`,
    );
    const borrarDetalle = db.prepare('DELETE FROM ausencia_detalle WHERE ausencia_id = ?');
    const insertarDetalle = db.prepare(
      `INSERT INTO ausencia_detalle (ausencia_id, tipo, horas) VALUES (?, ?, ?)`,
    );
    const asegurarTipo = db.prepare(
      `INSERT INTO tipo_ausencia (clave, etiqueta, orden) VALUES (?, ?, 99) ON CONFLICT(clave) DO NOTHING`,
    );

    for (const a of plan.ausencias) {
      const colaboradorId = idColaborador.get(a.nombrePersona);
      if (colaboradorId === undefined) continue; // ya reportado como error en el análisis
      const existente = buscarAusencia.get(colaboradorId, a.semana);
      let ausenciaId: string;
      if (existente !== undefined) {
        if (opciones.modo === 'omitir') {
          contar(resultado.omitidos, 'ausencia');
          continue;
        }
        ausenciaId = existente.id;
        actualizarAusencia.run(a.horasExtra, usuarioId, momento, ausenciaId);
        borrarDetalle.run(ausenciaId);
        contar(resultado.actualizados, 'ausencia');
      } else {
        ausenciaId = nuevoId();
        insertarAusencia.run(ausenciaId, colaboradorId, a.semana, a.horasExtra, usuarioId, momento);
        contar(resultado.creados, 'ausencia');
      }
      for (const [tipo, horas] of Object.entries(a.horasPorTipo)) {
        asegurarTipo.run(tipo, tipo.charAt(0).toUpperCase() + tipo.slice(1));
        insertarDetalle.run(ausenciaId, tipo, horas);
      }
      registrarAuditoria(db, {
        entidad: 'ausencia', entidadId: ausenciaId, accion: 'importacion',
        usuarioId, detalle: `Excel fila ${a.fila} (${a.nombrePersona}, semana ${a.semana}).`,
      });
    }

    // ------------------------------------------------------------ excepciones
    const buscarExcepcion = db.prepare<[string, string], { id: string }>(
      'SELECT id FROM excepcion_semanal WHERE semana = ? AND motivo = ?',
    );
    const insertarExcepcion = db.prepare(
      `INSERT INTO excepcion_semanal (id, semana, motivo, horas_a_descontar, creado_por, creado_en)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const actualizarExcepcion = db.prepare(
      `UPDATE excepcion_semanal SET horas_a_descontar = ?, modificado_por = ?, modificado_en = ? WHERE id = ?`,
    );
    for (const e of plan.excepciones) {
      const existente = buscarExcepcion.get(e.semana, e.motivo);
      if (existente !== undefined) {
        if (opciones.modo === 'omitir') {
          contar(resultado.omitidos, 'excepcion_semanal');
          continue;
        }
        actualizarExcepcion.run(e.horasADescontar, usuarioId, momento, existente.id);
        contar(resultado.actualizados, 'excepcion_semanal');
        continue;
      }
      const id = nuevoId();
      insertarExcepcion.run(id, e.semana, e.motivo, e.horasADescontar, usuarioId, momento);
      contar(resultado.creados, 'excepcion_semanal');
      registrarAuditoria(db, {
        entidad: 'excepcion_semanal', entidadId: id, accion: 'importacion',
        usuarioId, detalle: `Excel fila ${e.fila} (${e.motivo}).`,
      });
    }

    // -------------------------------------------------------------- proyectos
    const buscarProyecto = db.prepare<[string], { id: string }>('SELECT id FROM proyecto WHERE nombre = ?');
    const insertarProyecto = db.prepare(
      `INSERT INTO proyecto
         (id, nombre, cliente, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          fecha_fin_real, peso_prioridad, observaciones, creado_por, creado_en)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const actualizarProyecto = db.prepare(
      `UPDATE proyecto
          SET area_id = ?, subarea_id = ?, horas_totales = ?, fecha_inicio = ?, fecha_deadline = ?,
              fecha_fin_real = ?, peso_prioridad = ?, observaciones = ?, modificado_por = ?, modificado_en = ?
        WHERE id = ?`,
    );
    const idProyecto = new Map<string, string>();

    for (const p of plan.proyectos) {
      const areaId = obtenerArea(p.area);
      const subareaId = obtenerSubarea(p.area, p.subarea);
      const existente = buscarProyecto.get(p.nombre);
      if (existente !== undefined) {
        idProyecto.set(p.nombre, existente.id);
        if (opciones.modo === 'omitir') {
          contar(resultado.omitidos, 'proyecto');
          continue;
        }
        actualizarProyecto.run(
          areaId, subareaId, p.horasTotales, p.fechaInicio, p.fechaDeadline, p.fechaFinReal,
          p.pesoPrioridad, p.observaciones, usuarioId, momento, existente.id,
        );
        contar(resultado.actualizados, 'proyecto');
        continue;
      }
      const id = nuevoId();
      insertarProyecto.run(
        id, p.nombre, areaId, subareaId, p.horasTotales, p.fechaInicio, p.fechaDeadline,
        p.fechaFinReal, p.pesoPrioridad, p.observaciones, usuarioId, momento,
      );
      idProyecto.set(p.nombre, id);
      contar(resultado.creados, 'proyecto');
      registrarAuditoria(db, {
        entidad: 'proyecto', entidadId: id, accion: 'importacion',
        usuarioId, detalle: `Excel fila ${p.fila} (${p.nombre}).`,
      });
    }

    // ------------------------------------------------------------ cotizaciones
    const buscarCotizacion = db.prepare<[string], { id: string }>('SELECT id FROM cotizacion WHERE nombre = ?');
    const insertarCotizacion = db.prepare(
      `INSERT INTO cotizacion
         (id, nombre, cliente, area_id, subarea_id, horas_totales, fecha_inicio, fecha_deadline,
          peso_prioridad, probabilidad_ingreso, estado, observaciones, proyecto_convertido_id,
          creado_por, creado_en)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)`,
    );
    for (const c of plan.cotizaciones) {
      const areaId = obtenerArea(c.area);
      const subareaId = obtenerSubarea(c.area, c.subarea);
      const existente = buscarCotizacion.get(c.nombre);
      if (existente !== undefined) {
        contar(opciones.modo === 'omitir' ? resultado.omitidos : resultado.actualizados, 'cotizacion');
        continue;
      }
      const id = nuevoId();
      insertarCotizacion.run(
        id, c.nombre, areaId, subareaId, c.horasTotales, c.fechaInicio, c.fechaDeadline,
        c.pesoPrioridad, c.estado, usuarioId, momento,
      );
      contar(resultado.creados, 'cotizacion');
      registrarAuditoria(db, {
        entidad: 'cotizacion', entidadId: id, accion: 'importacion',
        usuarioId, detalle: `Excel fila ${c.fila} (${c.nombre}), estado inicial "${c.estado}".`,
      });
    }

    // ------------------------------------------------------------ asignaciones
    const buscarAsignacion = db.prepare<[string, string, ISODate], { id: string }>(
      'SELECT id FROM asignacion WHERE colaborador_id = ? AND proyecto_id = ? AND fecha_desde = ?',
    );
    const insertarAsignacion = db.prepare(
      `INSERT INTO asignacion
         (id, colaborador_id, proyecto_id, cotizacion_id, fecha_desde, fecha_hasta, modo,
          peso_dedicacion, horas_asignadas, fecha_derivada, creado_por, creado_en)
       VALUES (?, ?, ?, NULL, ?, ?, 'porcentaje', ?, NULL, ?, ?, ?)`,
    );
    for (const a of plan.asignaciones) {
      const colaboradorId = idColaborador.get(a.nombrePersona);
      const proyectoId = idProyecto.get(a.nombreProyecto);
      if (colaboradorId === undefined || proyectoId === undefined) continue;
      const existente = buscarAsignacion.get(colaboradorId, proyectoId, a.fechaDesde);
      if (existente !== undefined) {
        contar(opciones.modo === 'omitir' ? resultado.omitidos : resultado.actualizados, 'asignacion');
        continue;
      }
      const id = nuevoId();
      insertarAsignacion.run(
        id, colaboradorId, proyectoId, a.fechaDesde, a.fechaHasta,
        a.pesoDedicacion, a.fechaDerivada ? 1 : 0, usuarioId, momento,
      );
      contar(resultado.creados, 'asignacion');
      registrarAuditoria(db, {
        entidad: 'asignacion', entidadId: id, accion: 'importacion',
        usuarioId,
        detalle:
          `Excel fila ${a.fila} (${a.nombrePersona} -> ${a.nombreProyecto})` +
          (a.fechaDerivada ? '. Fecha_Desde derivada de la Fecha_Inicio del proyecto (D19).' : '.'),
      });
    }

    // -------------------------------------------------------------- parametros
    // Igual que el resto de las entidades: `omitir` nunca toca un valor ya editado
    // desde la aplicacion (por ejemplo, el objetivo de horas via Resumen semanal).
    const buscarParametro = db.prepare<[string], { clave: string }>(
      'SELECT clave FROM parametro WHERE clave = ?',
    );
    const insertarParametro = db.prepare(
      `INSERT INTO parametro (clave, valor, descripcion, creado_por, creado_en) VALUES (?, ?, ?, ?, ?)`,
    );
    const actualizarParametro = db.prepare(
      `UPDATE parametro SET valor = ?, descripcion = ?, modificado_por = ?, modificado_en = ? WHERE clave = ?`,
    );
    for (const p of plan.parametros) {
      const existente = buscarParametro.get(p.clave);
      if (existente !== undefined) {
        if (opciones.modo === 'omitir') {
          contar(resultado.omitidos, 'parametro');
          continue;
        }
        actualizarParametro.run(p.valor, p.descripcion, usuarioId, momento, p.clave);
        contar(resultado.actualizados, 'parametro');
      } else {
        insertarParametro.run(p.clave, p.valor, p.descripcion, usuarioId, momento);
        contar(resultado.creados, 'parametro');
      }
    }
  })();

  return resultado;
}
