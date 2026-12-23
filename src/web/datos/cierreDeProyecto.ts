/**
 * Cierre de un proyecto con su fecha de fin real (D61), compartido por Datos › Proyectos y Detalle por proyecto para que
 * funcionen igual: el cartel recalcula qué asignaciones terminan según la fecha elegida, avisa las que empiezan después del
 * cierre (no se contemplan) y Ctrl+Z devuelve el proyecto y sus asignaciones.
 */

import { actualizarAsignacion, actualizarProyecto, cerrarProyecto, type AsignacionListada, type ProyectoListado } from './api';
import { entradaDe } from './PanelAsignaciones';
import type { PedidoConfirmacion } from './primitivos';
import { cantidadConNombre, formatearFecha } from '../formato';
import type { AccionDeshacer } from '../deshacer';
import type { RegistroDeIdsRecreados } from '../idsRecreados';

/** Cargada en horas (o como % del proyecto, que son horas): el cierre no la toca, queda como estaba (D65). */
function esEnHoras(a: AsignacionListada): boolean {
  return a.modo === 'horas' || (a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null);
}

/**
 * Asignaciones del proyecto que terminan el día del cierre (las abiertas o que terminan después). Las cargadas en horas
 * no: conservan su ventana para que el cierre no cambie el porcentaje de nadie hacia atrás; el motor las corta igual
 * en el fin real del proyecto.
 */
export function asignacionesQueTerminan(asignaciones: readonly AsignacionListada[], proyectoId: string, fechaFinReal: string): AsignacionListada[] {
  return asignaciones.filter(
    (a) =>
      a.tipoDestino === 'proyecto' &&
      a.destinoId === proyectoId &&
      !esEnHoras(a) &&
      a.fechaDesde <= fechaFinReal &&
      (a.fechaHasta === null || a.fechaHasta > fechaFinReal),
  );
}

/** Asignaciones del proyecto que empiezan después del cierre: no serían contempladas. */
export function asignacionesPosterioresAlCierre(asignaciones: readonly AsignacionListada[], proyectoId: string, fechaFinReal: string): AsignacionListada[] {
  return asignaciones.filter((a) => a.tipoDestino === 'proyecto' && a.destinoId === proyectoId && a.fechaDesde > fechaFinReal);
}

export function textoDeAsignaciones(filas: readonly AsignacionListada[]): string {
  return filas
    .map((a) => `${a.colaborador} (desde ${formatearFecha(a.fechaDesde)}, ${a.fechaHasta === null ? 'sin fecha hasta' : 'hasta ' + formatearFecha(a.fechaHasta)})`)
    .join(', ');
}

/** Vuelve a dejar las asignaciones como estaban antes del cierre (para deshacer). */
export async function restaurarAsignaciones(previas: readonly AsignacionListada[], ids: RegistroDeIdsRecreados): Promise<void> {
  for (const a of previas) {
    const entrada = entradaDe(a);
    await actualizarAsignacion(ids.actual(a.id), {
      ...entrada,
      proyectoId: entrada.proyectoId === null ? null : ids.actual(entrada.proyectoId),
    });
  }
}

function areasParaEnviar(p: ProyectoListado): Array<{ areaId: string; subareaId: string | null; horas: number }> {
  return p.areas.length >= 2 ? p.areas.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas })) : [];
}

export interface ArgumentosDeCierre {
  proyecto: ProyectoListado;
  asignaciones: readonly AsignacionListada[];
  hoy: string;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
  registrarDeshacer: (accion: AccionDeshacer) => void;
  ids: RegistroDeIdsRecreados;
  /** Después de cerrar: hay que volver a leer los datos de la pantalla. */
  recargar: () => Promise<void>;
  /** Mensajes de lo que pasó (cierre, asignaciones terminadas, asignaciones no contempladas). */
  avisar: (mensajes: string[]) => void;
}

export function pedirCierreDeProyecto(a: ArgumentosDeCierre): void {
  const p = a.proyecto;
  a.onConfirmar({
    titulo: `Cerrar "${p.nombre}"`,
    mensaje:
      'Después de la fecha de fin real, el proyecto no consume más capacidad. ' +
      'Además, todas sus asignaciones que sigan abiertas terminan esa fecha.',
    detalleSegunFecha: (fecha) => {
      const terminan = asignacionesQueTerminan(a.asignaciones, p.id, fecha);
      const posteriores = asignacionesPosterioresAlCierre(a.asignaciones, p.id, fecha);
      const partes = [
        terminan.length === 0 ? null : `Terminan el ${formatearFecha(fecha)}: ${textoDeAsignaciones(terminan)}.`,
        posteriores.length === 0
          ? null
          : `Empiezan después de esa fecha y no están siendo contempladas (el proyecto ya habrá cerrado): ${textoDeAsignaciones(posteriores)}.`,
      ].filter((x): x is string => x !== null);
      return partes.length === 0 ? undefined : partes.join(' ');
    },
    textoConfirmar: 'Cerrar proyecto',
    campoFecha: { etiqueta: 'Fecha de fin real', valorInicial: a.hoy },
    // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
    alConfirmar: async (fechaFinReal) => {
      const previas = asignacionesQueTerminan(a.asignaciones, p.id, fechaFinReal!);
      const posteriores = asignacionesPosterioresAlCierre(a.asignaciones, p.id, fechaFinReal!);
      await cerrarProyecto(p.id, fechaFinReal!);
      await a.recargar();
      a.avisar([
        `"${p.nombre}" cerrado el ${formatearFecha(fechaFinReal!)}.`,
        ...(previas.length > 0 ? [`${cantidadConNombre(previas.length, 'asignación terminó', 'asignaciones terminaron')} ese día.`] : []),
        ...(posteriores.length > 0 ? [`Empiezan después del cierre y no están siendo contempladas: ${textoDeAsignaciones(posteriores)}.`] : []),
      ]);
      a.registrarDeshacer({
        descripcion: `cierre de "${p.nombre}"`,
        deshacer: async () => {
          await actualizarProyecto(a.ids.actual(p.id), {
            nombre: p.nombre,
            numeroPresupuesto: p.numeroPresupuesto,
            clienteId: p.clienteId,
            areaId: p.areaId,
            subareaId: p.subareaId,
            horasPresupuestadas: p.horasPresupuestadas,
            fechaInicio: p.fechaInicio,
            fechaDeadline: p.fechaDeadline,
            fechaFinReal: null,
            pesoPrioridad: p.pesoPrioridad,
            observaciones: p.observaciones,
            areas: areasParaEnviar(p),
          });
          await restaurarAsignaciones(previas, a.ids);
          await a.recargar();
        },
      });
    },
  });
}
