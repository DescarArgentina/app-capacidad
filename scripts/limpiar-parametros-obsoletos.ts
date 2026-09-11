/**
 * Limpieza puntual: borra de la tabla `parametro` las claves que quedaron de
 * versiones anteriores del diseño del punto de equilibrio (D22) y que el motor
 * ya no lee. No tocan ningún dato de negocio (colaboradores, proyectos,
 * asignaciones, etc.) ni el valor vigente `objetivo_horas_semana`.
 *
 * Antes de borrar, muestra qué filas encontró y cuáles va a borrar. Solo borra
 * si se pasa --confirmar.
 *
 *   npx tsx scripts/limpiar-parametros-obsoletos.ts            (solo muestra)
 *   npx tsx scripts/limpiar-parametros-obsoletos.ts --confirmar (borra)
 */

import { abrirBase, rutaBasePorOmision } from '../src/servidor/db';

const OBSOLETOS = [
  'punto_equilibrio_porcentaje',
  'punto_equilibrio_horas',
  'punto_equilibrio_horas_referencia',
];

const confirmar = process.argv.includes('--confirmar');
const db = abrirBase({ ruta: rutaBasePorOmision() });

try {
  console.log('Parametros actuales en la base:');
  for (const p of db.prepare('SELECT clave, valor FROM parametro ORDER BY clave').all() as Array<{
    clave: string;
    valor: number;
  }>) {
    const marca = OBSOLETOS.includes(p.clave) ? '  <- OBSOLETO, se borraria' : '';
    console.log(`  ${p.clave} = ${p.valor}${marca}`);
  }

  if (!confirmar) {
    console.log('\nSolo se mostro el diagnostico. Para borrar, correr con --confirmar');
    process.exit(0);
  }

  console.log('\nBorrando...');
  for (const clave of OBSOLETOS) {
    const r = db.prepare('DELETE FROM parametro WHERE clave = ?').run(clave);
    if (r.changes > 0) console.log(`  eliminado: ${clave}`);
  }

  console.log('\nParametros vigentes despues de la limpieza:');
  for (const p of db.prepare('SELECT clave, valor FROM parametro ORDER BY clave').all() as Array<{
    clave: string;
    valor: number;
  }>) {
    console.log(`  ${p.clave} = ${p.valor}`);
  }
} finally {
  db.close();
}
