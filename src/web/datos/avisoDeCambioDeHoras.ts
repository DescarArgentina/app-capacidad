/**
 * Aviso previo al guardar un proyecto con otras horas (D65): dice qué asignaciones van a cambiar de horas (las de la
 * persona o su parte del proyecto) para que quien edita decida con la cuenta a la vista. Lo cargado en horas fijas pasa
 * a porcentaje del proyecto (ver `motor/cambioDeHoras`).
 */

import { cambiosPorCambioDeHoras, totalEfectivoDeAreas, type AreaParaTotal } from '../../motor/cambioDeHoras';
import type { AsignacionListada, ProyectoListado } from './api';
import type { FilaDeArea } from './EditorDeAreas';
import { formatearNumero } from '../formato';

export interface ResumenDeCambioDeHoras {
  totalAntes: number;
  totalDespues: number;
  lineas: string[];
}

/** Total que va a tener el proyecto con lo que está en pantalla: cada área conserva su avance y horas consumidas. */
export function totalConLoEditado(antes: ProyectoListado, filas: readonly FilaDeArea[], horasPresupuestadas: number): number {
  const areas: AreaParaTotal[] =
    filas.length >= 2
      ? filas.map((f) => {
          const previa = antes.areas.find((a) => a.areaId === f.areaId && a.subareaId === f.subareaId);
          return { horas: f.horas ?? 0, porcentajeAvance: previa?.porcentajeAvance ?? null, horasConsumidas: previa?.horasConsumidas ?? null };
        })
      : [
          {
            horas: horasPresupuestadas,
            porcentajeAvance: antes.areas[0]?.porcentajeAvance ?? null,
            horasConsumidas: antes.areas[0]?.horasConsumidas ?? null,
          },
        ];
  return totalEfectivoDeAreas(areas);
}

/** `null` si el total de horas no cambia o ninguna asignación depende de él. */
export function resumenDeCambioDeHoras(
  antes: ProyectoListado,
  asignaciones: readonly AsignacionListada[],
  filas: readonly FilaDeArea[],
  horasPresupuestadas: number,
): ResumenDeCambioDeHoras | null {
  const totalAntes = totalEfectivoDeAreas(antes.areas);
  const totalDespues = totalConLoEditado(antes, filas, horasPresupuestadas);
  const delProyecto = asignaciones.filter((a) => a.tipoDestino === 'proyecto' && a.destinoId === antes.id);
  const cambios = cambiosPorCambioDeHoras(delProyecto, totalAntes, totalDespues);
  if (cambios.length === 0) return null;
  const h = (n: number): string => `${formatearNumero(Math.round(n * 100) / 100)} h`;
  const lineas = cambios.map((c) => {
    const a = delProyecto.find((x) => x.id === c.asignacionId)!;
    const partes = [
      c.horasPersona === null ? null : `horas de la persona ${h(c.horasPersona.antes)} → ${h(c.horasPersona.despues)}`,
      c.parteDelProyecto === null ? null : `parte del proyecto ${h(c.parteDelProyecto.antes)} → ${h(c.parteDelProyecto.despues)}`,
    ].filter((x): x is string => x !== null);
    return `${a.colaborador}: ${partes.join(', ')}`;
  });
  return { totalAntes, totalDespues, lineas };
}
