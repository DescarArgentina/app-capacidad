/**
 * Configuración del entorno de trabajo, en `config.json` de la raíz del proyecto.
 *
 * Existe para que la ruta del Excel de origen no haya que tipearla en cada comando
 * (tiene espacios y acentos, y eso se rompe fácil en la consola de Windows). Tambien
 * guarda la carpeta del informe semanal automatico.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));

export interface Configuracion {
  /** Ruta del Excel de origen usado por la importación y la verificación. */
  excelOrigen: string | null;
  /** Carpeta donde se guarda el informe semanal automatico. */
  carpetaInformes: string | null;
}

export function rutaConfig(): string {
  return resolve(AQUI, '../../config.json');
}

export function leerConfig(): Configuracion {
  const ruta = rutaConfig();
  if (!existsSync(ruta)) return { excelOrigen: null, carpetaInformes: null };
  try {
    const crudo = JSON.parse(readFileSync(ruta, 'utf8')) as Partial<Configuracion>;
    return {
      excelOrigen: typeof crudo.excelOrigen === 'string' ? crudo.excelOrigen : null,
      carpetaInformes:
        typeof crudo.carpetaInformes === 'string' && crudo.carpetaInformes.trim() !== '' ? crudo.carpetaInformes : null,
    };
  } catch (error) {
    throw new Error(`No se puede leer ${ruta}: ${(error as Error).message}`);
  }
}

/**
 * Ruta del Excel a usar: la que se pasó por argumento, o la de `config.json`.
 * Falla con un mensaje claro si no hay ninguna.
 */
export function rutaExcel(argumento: string | undefined): string {
  if (argumento !== undefined && argumento !== '') return argumento;
  const config = leerConfig();
  if (config.excelOrigen === null) {
    throw new Error(
      `Falta la ruta del Excel. Pasala como argumento, o cargala en "excelOrigen" dentro de ${rutaConfig()}.`,
    );
  }
  if (!existsSync(config.excelOrigen)) {
    throw new Error(
      `El Excel configurado no existe:\n  ${config.excelOrigen}\nCorregí la ruta en ${rutaConfig()}.`,
    );
  }
  return config.excelOrigen;
}
