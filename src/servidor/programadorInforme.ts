/**
 * Informe semanal automatico: todos los lunes a las 8:30 se guarda un PDF y un Excel en
 * la carpeta configurada, con la fecha en el nombre. Si el servidor estaba apagado a esa
 * hora, se genera apenas arranca, sin avisar, con la fecha del dia en que se genero.
 *
 * La carpeta sale de la variable CAPACIDAD_CARPETA_INFORMES o de `carpetaInformes` en
 * config.json. Si no esta configurada, el programador no hace nada (no inventa una
 * carpeta).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { leerConfig } from './config';
import type { BaseDatos } from './db';
import { generarInforme, type FormatoInforme } from './informeFormatos';
import { armarInforme, type FotoInforme } from './informeSemanal';

export const HORA_PROGRAMADA = 8;
export const MINUTO_PROGRAMADO = 30;
const FORMATOS_AUTOMATICOS: readonly FormatoInforme[] = ['pdf', 'xlsx'];
const CADA_CUANTO_REVISAR_MS = 10 * 60 * 1000;

export function fechaLocalISO(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/**
 * Lunes (fecha) al que le corresponde el informe que ya deberia existir en `ahora`:
 * el lunes mas reciente cuya hora de corte (8:30) ya paso. Un lunes a las 8:29 todavia
 * le toca el lunes anterior.
 */
export function lunesDebido(ahora: Date): string {
  const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
  const desdeElLunes = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - desdeElLunes);
  const corte = new Date(d.getFullYear(), d.getMonth(), d.getDate(), HORA_PROGRAMADA, MINUTO_PROGRAMADO);
  if (ahora < corte) d.setDate(d.getDate() - 7);
  return fechaLocalISO(d);
}

export function carpetaDeInformes(): string | null {
  const deEntorno = process.env['CAPACIDAD_CARPETA_INFORMES'];
  if (deEntorno !== undefined && deEntorno.trim() !== '') return deEntorno;
  try {
    return leerConfig().carpetaInformes;
  } catch {
    return null;
  }
}

export function ultimaFoto(db: BaseDatos): FotoInforme | null {
  const fila = db
    .prepare<[], { foto: string }>('SELECT foto FROM informe_semanal ORDER BY lunes DESC LIMIT 1')
    .get();
  return fila === undefined ? null : (JSON.parse(fila.foto) as FotoInforme);
}

/**
 * Número de revisión del informe (campo "Revisión" de las plantillas): cuántos informes semanales se guardaron, contando el que
 * se está por generar. Una exportación a pedido lleva el número del próximo informe semanal (no guarda nada).
 */
export function numeroDeRevision(db: BaseDatos, lunes?: string): number {
  const fila = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM informe_semanal').get();
  const guardados = fila?.n ?? 0;
  return lunes !== undefined && yaGeneradoPara(db, lunes) ? guardados : guardados + 1;
}

export function yaGeneradoPara(db: BaseDatos, lunes: string): boolean {
  return db.prepare('SELECT 1 FROM informe_semanal WHERE lunes = ?').get(lunes) !== undefined;
}

/** Arma y guarda el informe de ese lunes. Registra la foto SOLO si todos los archivos se escribieron. */
export async function generarInformeSemanal(
  db: BaseDatos,
  ahora: Date,
  lunes: string,
  carpeta: string,
): Promise<string[]> {
  const hoy = fechaLocalISO(ahora);
  const informe = armarInforme(db, hoy, ultimaFoto(db));
  mkdirSync(carpeta, { recursive: true });

  const archivos: string[] = [];
  for (const formato of FORMATOS_AUTOMATICOS) {
    const ruta = join(carpeta, `Analisis Capacidad Semanal_${hoy}.${formato}`);
    writeFileSync(ruta, await generarInforme(informe, formato, { responsable: 'Automático', revision: numeroDeRevision(db, lunes) }));
    archivos.push(ruta);
  }

  db.prepare(
    `INSERT INTO informe_semanal (lunes, generado_en, archivos, foto) VALUES (?, ?, ?, ?)
     ON CONFLICT(lunes) DO UPDATE SET generado_en = excluded.generado_en,
       archivos = excluded.archivos, foto = excluded.foto`,
  ).run(lunes, ahora.toISOString(), JSON.stringify(archivos), JSON.stringify(informe.foto));
  return archivos;
}

export type ResultadoRevision = 'generado' | 'ya-existia' | 'sin-carpeta';

let enCurso = false;

/** Genera el informe del lunes que corresponde si todavia no esta. Nunca lanza: si falla, reintenta en la proxima revision. */
export async function revisarYGenerar(
  db: BaseDatos,
  ahora: Date = new Date(),
  carpeta: string | null = carpetaDeInformes(),
): Promise<ResultadoRevision> {
  if (carpeta === null) return 'sin-carpeta';
  const lunes = lunesDebido(ahora);
  if (yaGeneradoPara(db, lunes)) return 'ya-existia';
  if (enCurso) return 'ya-existia';
  enCurso = true;
  try {
    const archivos = await generarInformeSemanal(db, ahora, lunes, carpeta);
    console.log(`[informe] Informe semanal del lunes ${lunes} generado: ${archivos.join(', ')}`);
    return 'generado';
  } catch (error) {
    console.error(`[informe] No se pudo generar el informe semanal (se reintenta): ${(error as Error).message}`);
    return 'ya-existia';
  } finally {
    enCurso = false;
  }
}

export function iniciarProgramadorInforme(db: BaseDatos): void {
  if (process.env['CAPACIDAD_SIN_PROGRAMADOR'] === '1') return;
  const carpeta = carpetaDeInformes();
  if (carpeta === null) {
    console.log('[informe] Sin carpeta de informes configurada (carpetaInformes en config.json): no se genera el informe semanal automatico.');
    return;
  }
  console.log(`[informe] Informe semanal automatico: lunes ${HORA_PROGRAMADA}:${MINUTO_PROGRAMADO} en ${carpeta}`);
  const revisar = (): void => void revisarYGenerar(db);
  setTimeout(revisar, 15_000);
  setInterval(revisar, CADA_CUANTO_REVISAR_MS);
}
