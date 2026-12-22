/**
 * Avisos al cargar una asignación a un proyecto cuyas fechas no coinciden con las del proyecto
 * (a pedido del usuario, 2026-11-19). Solo avisa: la persona puede "Guardar igual".
 * No toca el cálculo: el motor ya recorta lo que cae fuera de la ventana del proyecto.
 */

import { formatearFecha } from '../formato';

export interface FechasParaAviso {
  /** Fecha "desde" tipeada. `null` = vacía (vale el inicio del proyecto: nunca da aviso). */
  desde: string | null;
  /** Fecha "hasta" tipeada. `null` = abierta. */
  hasta: string | null;
  inicioProyecto: string | null;
  /** Fecha límite del proyecto. `null` = sin fecha límite. */
  limiteProyecto: string | null;
  /** Fecha estimada de fin que calcula el motor para el proyecto. `null` = no se conoce (no avisa). */
  finEstimado?: string | null;
  /** Hoy (AAAA-MM-DD), para saber si el fin estimado ya venció. */
  hoy?: string;
  /** Qué se está asignando (cambia solo el texto del aviso). */
  destino?: 'proyecto' | 'cotización';
}

/** Motivos por los que las fechas de la asignación no corresponden con las del proyecto (vacío si todo está bien). */
export function avisosDeFechasDeAsignacion(f: FechasParaAviso): string[] {
  const avisos: string[] = [];
  const { desde, hasta, inicioProyecto: inicio, limiteProyecto: limite } = f;

  if (inicio !== null) {
    if (desde !== null && desde < inicio) {
      avisos.push(
        `La fecha desde (${formatearFecha(desde)}) es anterior al inicio del proyecto (${formatearFecha(inicio)}): ` +
          'las horas de la asignación cuentan recién desde el inicio del proyecto.',
      );
    }
    if (hasta !== null && hasta < inicio) {
      avisos.push(
        `La fecha hasta (${formatearFecha(hasta)}) es anterior al inicio del proyecto (${formatearFecha(inicio)}): ` +
          'la asignación termina antes de que el proyecto arranque y no le aporta horas.',
      );
    }
  }
  if (limite !== null) {
    if (desde !== null && desde > limite) {
      avisos.push(
        `La fecha desde (${formatearFecha(desde)}) es posterior a la fecha límite del proyecto (${formatearFecha(limite)}).`,
      );
    } else if (hasta !== null && hasta > limite) {
      avisos.push(
        `La fecha hasta (${formatearFecha(hasta)}) es posterior a la fecha límite del proyecto (${formatearFecha(limite)}).`,
      );
    }
  }
  // Fin estimado ya vencido (pedido del usuario, 2026-12-22): según el cálculo el proyecto terminó antes de que la
  // asignación empiece (o antes de hoy), así que no le aportaría horas y, sin hasta, la validación de sobreasignación
  // no la ve. Casi siempre es porque faltan el avance y las horas consumidas del proyecto.
  const { finEstimado, hoy } = f;
  if (finEstimado !== undefined && finEstimado !== null && hoy !== undefined) {
    const comienzo = desde !== null && desde > hoy ? desde : hoy;
    if (finEstimado < comienzo) {
      avisos.push(
        `Según el cálculo, ${f.destino === 'cotización' ? 'la cotización termina' : 'el proyecto termina (o terminó)'} el ${formatearFecha(finEstimado)}, antes de que esta asignación empiece: ` +
          'no le aportaría horas y no se controla su sobreasignación.' +
          (f.destino === 'cotización'
            ? ' Revisá las fechas de la cotización o de la asignación.'
            : ' Cargá el avance y las horas consumidas del proyecto (Tablero, Detalle por proyecto) para que la fecha estimada sea real.'),
      );
    }
  }
  return avisos;
}
