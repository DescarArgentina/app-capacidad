/** Textos del importador de ausencias con la concordancia correcta ("1 nueva", "2 nuevas"). */

import { cantidadConNombre } from '../formato';

/** Resultado de la importación ya hecha. */
export function resumenImportacionTerminada(r: {
  nuevas: number;
  reemplazadas: number;
  sumadas: number;
  omitidas: number;
}): string {
  return (
    `Importación terminada: ${cantidadConNombre(r.nuevas, 'nueva', 'nuevas')}, ` +
    `${cantidadConNombre(r.reemplazadas, 'reemplazada', 'reemplazadas')}, ` +
    `${cantidadConNombre(r.sumadas, 'sumada', 'sumadas')}, ` +
    `${cantidadConNombre(r.omitidas, 'omitida', 'omitidas')}.`
  );
}

/** Lo que se leyó del Excel, en la vista previa. */
export function resumenVistaPrevia(r: {
  filasLeidas: number;
  nuevas: number;
  existentes: number;
  repetidas: number;
  filasConProblemas: number;
}): string {
  const lectura = r.filasLeidas === 1 ? 'Se leyó' : 'Se leyeron';
  const problemas =
    r.filasConProblemas === 1
      ? `${cantidadConNombre(r.filasConProblemas, 'fila con problemas', 'filas con problemas')} (esa no se importa)`
      : `${cantidadConNombre(r.filasConProblemas, 'fila con problemas', 'filas con problemas')} (esas no se importan)`;
  return (
    `${lectura} ${cantidadConNombre(r.filasLeidas, 'fila', 'filas')}: ` +
    `${cantidadConNombre(r.nuevas, 'semana nueva', 'semanas nuevas')}, ` +
    `${cantidadConNombre(r.existentes, 'ya cargada', 'ya cargadas')} en la aplicación, ` +
    `${cantidadConNombre(r.repetidas, 'repetida', 'repetidas')} dentro del Excel y ${problemas}.`
  );
}

/** Texto del botón de confirmar, con lo que va a pasar con cada semana. */
export function textoBotonImportar(plan: { nuevas: number; reemplazar: number; sumar: number; omitir: number }): string {
  return (
    `Importar (${cantidadConNombre(plan.nuevas, 'nueva', 'nuevas')}, ` +
    `${cantidadConNombre(plan.reemplazar, 'a reemplazar', 'a reemplazar')}, ` +
    `${cantidadConNombre(plan.sumar, 'a sumar', 'a sumar')}, ` +
    `${cantidadConNombre(plan.omitir, 'omitida', 'omitidas')})`
  );
}
