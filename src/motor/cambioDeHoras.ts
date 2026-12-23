/**
 * Cambio de las horas de un proyecto y asignaciones cargadas en horas (D65).
 *
 * Cuando cambian las horas totales de un proyecto, lo que estaba cargado en HORAS FIJAS (las horas de una persona o su
 * parte del proyecto) dejaría de ser el mismo reparto: el proyecto se achica o crece y esas horas no. Por eso, al guardar,
 * se pasan a PORCENTAJE del proyecto con el total de antes (el reparto no cambia en ese momento) y de ahí en adelante se
 * adaptan solas al total nuevo. Lo que ya estaba en porcentaje del proyecto también cambia de horas, y se avisa.
 *
 * Este módulo es puro: lo usan el servidor (para aplicar el cambio) y la pantalla (para avisar antes de guardar).
 */

import { horasFinalesEstimadasDe } from './escenario';

export interface AreaParaTotal {
  horas: number;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
}

/** Horas totales que usa el motor: por cada área, su proyección si tiene avance y consumidas, o su presupuesto. */
export function totalEfectivoDeAreas(areas: readonly AreaParaTotal[]): number {
  return areas.reduce((s, a) => s + (horasFinalesEstimadasDe(a) ?? a.horas), 0);
}

export interface AsignacionParaCambioDeHoras {
  id: string;
  modo: 'porcentaje' | 'horas';
  porcentajeSobre: 'persona' | 'proyecto';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
  topePorcentajeProyecto: number | null;
  topeHorasProyecto: number | null;
}

/** Cómo queda guardada la asignación después de pasar sus horas fijas a porcentaje del proyecto. */
export interface NuevaCarga {
  modo: 'porcentaje' | 'horas';
  porcentajeSobre: 'persona' | 'proyecto';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
  topePorcentajeProyecto: number | null;
  topeHorasProyecto: number | null;
}

export interface CambioDeAsignacion {
  asignacionId: string;
  /** Horas de la persona al proyecto, antes y después (null = esa asignación no las tiene fijas). */
  horasPersona: { antes: number; despues: number } | null;
  /** Parte del proyecto de la persona, antes y después, en horas. */
  parteDelProyecto: { antes: number; despues: number } | null;
  /** Lo que hay que guardar; null si no cambia nada de lo guardado (ya estaba en porcentaje del proyecto). */
  nuevaCarga: NuevaCarga | null;
}

const EPS = 1e-9;

/**
 * Asignaciones del proyecto que cambian de horas cuando el total pasa de `totalAntes` a `totalDespues`, y cómo queda
 * guardada cada una. Las que son porcentaje de la persona sin parte del proyecto no dependen del total: no aparecen.
 */
export function cambiosPorCambioDeHoras(
  asignaciones: readonly AsignacionParaCambioDeHoras[],
  totalAntes: number,
  totalDespues: number,
): CambioDeAsignacion[] {
  if (!(totalAntes > EPS) || !(totalDespues > EPS) || Math.abs(totalAntes - totalDespues) < EPS) return [];
  const razon = totalDespues / totalAntes;
  const cambios: CambioDeAsignacion[] = [];

  for (const a of asignaciones) {
    const tieneParteEnHoras = a.topeHorasProyecto !== null;
    const tieneParteEnPorcentaje = a.topePorcentajeProyecto !== null;
    const tieneParte = tieneParteEnHoras || tieneParteEnPorcentaje;
    const enHoras = a.modo === 'horas' && a.horasAsignadas !== null;
    const comoPorcentajeDelProyecto =
      a.modo === 'porcentaje' && a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null;

    let horasPersona: CambioDeAsignacion['horasPersona'] = null;
    let parte: CambioDeAsignacion['parteDelProyecto'] = null;
    let nueva: NuevaCarga = {
      modo: a.modo,
      porcentajeSobre: a.porcentajeSobre,
      pesoDedicacion: a.pesoDedicacion,
      horasAsignadas: a.horasAsignadas,
      topePorcentajeProyecto: a.topePorcentajeProyecto,
      topeHorasProyecto: a.topeHorasProyecto,
    };
    let guardaCambios = false;

    if (comoPorcentajeDelProyecto) {
      const antes = a.pesoDedicacion! * totalAntes;
      horasPersona = { antes, despues: antes * razon };
    } else if (enHoras) {
      const antes = a.horasAsignadas!;
      if (tieneParte) {
        // Con una parte del proyecto cargada no puede haber a la vez un % del proyecto: las horas de la persona quedan
        // como están (la parte sí se adapta, y si queda menor, manda la parte).
        horasPersona = { antes, despues: antes };
      } else {
        horasPersona = { antes, despues: antes * razon };
        nueva = {
          ...nueva,
          modo: 'porcentaje',
          porcentajeSobre: 'proyecto',
          pesoDedicacion: Math.min(1, antes / totalAntes),
          horasAsignadas: null,
        };
        guardaCambios = true;
      }
    }

    if (tieneParteEnHoras) {
      const antes = a.topeHorasProyecto!;
      parte = { antes, despues: antes * razon };
      nueva = { ...nueva, topePorcentajeProyecto: Math.min(1, antes / totalAntes), topeHorasProyecto: null };
      guardaCambios = true;
    } else if (tieneParteEnPorcentaje) {
      const antes = a.topePorcentajeProyecto! * totalAntes;
      parte = { antes, despues: antes * razon };
    }

    if (horasPersona === null && parte === null) continue;
    cambios.push({ asignacionId: a.id, horasPersona, parteDelProyecto: parte, nuevaCarga: guardaCambios ? nueva : null });
  }
  return cambios;
}
