/**
 * Limpieza puntual: borra de la tabla `parametro` la clave `k_estacional`, que dejo
 * de existir a pedido del usuario (D8 revisado: el factor estacional ya no se pondera
 * contra el neutro, es directamente el cociente historico).
 *
 *   npx tsx scripts/limpiar-k-estacional.ts            (solo muestra)
 *   npx tsx scripts/limpiar-k-estacional.ts --confirmar (borra)
 */

import { abrirBase, rutaBasePorOmision } from '../src/servidor/db';

const confirmar = process.argv.includes('--confirmar');
const db = abrirBase({ ruta: rutaBasePorOmision() });

try {
  console.log('Parametros actuales en la base:');
  for (const p of db.prepare('SELECT clave, valor FROM parametro ORDER BY clave').all() as Array<{
    clave: string;
    valor: number;
  }>) {
    const marca = p.clave === 'k_estacional' ? '  <- OBSOLETO, se borraria' : '';
    console.log(`  ${p.clave} = ${p.valor}${marca}`);
  }

  if (!confirmar) {
    console.log('\nSolo se mostro el diagnostico. Para borrar, correr con --confirmar');
    process.exit(0);
  }

  const r = db.prepare("DELETE FROM parametro WHERE clave = 'k_estacional'").run();
  console.log(`\nBorrado: ${r.changes} fila(s).`);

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
