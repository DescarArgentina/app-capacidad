/**
 * Ruta del Excel para los comandos de importación y verificación.
 *
 * La importación solo sirve para una carga inicial desde Excel y no hace falta para usar la
 * aplicación, así que que no haya archivo no es un error de programa: se avisa con un
 * mensaje claro y se sale, sin mostrar un stack trace.
 */

import { existsSync } from 'node:fs';

import { leerConfig, rutaConfig } from '../servidor/config';

export const MENSAJE_SIN_EXCEL =
  'No hay un Excel configurado o no se encuentra: este paso solo sirve para una carga inicial ' +
  'desde Excel y no es necesario para usar la aplicacion.';

/**
 * Devuelve la ruta del Excel: la que se pasó por argumento o, si no, la de `config.json`.
 * Si no hay ninguna o el archivo no existe, muestra el mensaje y termina el proceso con código 1.
 */
export function rutaDelExcelOSalir(argumento: string | undefined): string {
  let ruta: string | null;
  try {
    ruta = argumento !== undefined && argumento !== '' ? argumento : leerConfig().excelOrigen;
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  if (ruta !== null && existsSync(ruta)) return ruta;

  console.error(MENSAJE_SIN_EXCEL);
  console.error(
    ruta === null
      ? `\nNo se indico ninguna ruta, ni hay "excelOrigen" cargado en ${rutaConfig()}.`
      : `\nSe busco en:\n  ${ruta}`,
  );
  process.exit(1);
}
