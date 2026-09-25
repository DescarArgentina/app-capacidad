/**
 * Helpers de test para la capa de servidor (crud.ts). No es codigo de produccion.
 * Cada test arranca una base en memoria propia (rapida, aislada, sin tocar disco).
 */

import { abrirBase, USUARIO_SISTEMA, type BaseDatos } from './db';
import { crearArea, crearColaborador, crearSubarea, type EntradaColaborador } from './crud';

export interface Contexto {
  db: BaseDatos;
  usuarioId: string;
}

export function baseDePrueba(): Contexto {
  return { db: abrirBase({ enMemoria: true }), usuarioId: USUARIO_SISTEMA };
}

/** Crea un Area + Subarea + Colaborador de prueba, listos para usar en un test. */
export function sembrarColaborador(
  ctx: Contexto,
  over: Partial<EntradaColaborador> = {},
): { areaId: string; subareaId: string; colaboradorId: string } {
  const { id: areaId } = crearArea(ctx, 'Simulacion');
  const { id: subareaId } = crearSubarea(ctx, areaId, 'Procesos');
  const { id: colaboradorId } = crearColaborador(ctx, {
    nombre: 'Juan',
    areaId,
    subareaId,
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
    ...over,
  });
  return { areaId, subareaId, colaboradorId };
}
