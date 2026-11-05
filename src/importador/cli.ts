/**
 * Línea de comandos de la importación.
 *
 * Sin `--confirmar` solo analiza y muestra el informe: cuántas filas se crearían por
 * hoja, la separación Área/Subárea propuesta y la lista de filas con problemas
 * (sección 22). Nada se escribe hasta que el usuario confirme.
 *
 *   npm run importar -- "<ruta al .xlsx>"
 *   npm run importar -- "<ruta al .xlsx>" --confirmar
 *   npm run importar -- "<ruta al .xlsx>" --confirmar --modo actualizar
 */

import { abrirBase, rutaBasePorOmision } from '../servidor/db';
import { aplicarImportacion, type ModoConflicto } from './aplicar';
import { analizarImportacion, resumir, type Problema } from './importador';
import { rutaDelExcelOSalir } from './rutaDelExcel';

function argumentoConValor(nombre: string): string | undefined {
  const i = process.argv.indexOf(`--${nombre}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const posicionales = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const confirmar = process.argv.includes('--confirmar');
const modo = (argumentoConValor('modo') ?? 'reemplazar') as ModoConflicto;
const rutaBase = argumentoConValor('base') ?? rutaBasePorOmision();

// Sin argumento se usa la ruta de config.json, para no tipear rutas con acentos.
const ruta = rutaDelExcelOSalir(posicionales[0]);

if (!['reemplazar', 'actualizar', 'omitir'].includes(modo)) {
  console.error(`Modo desconocido: "${modo}". Valores validos: reemplazar, actualizar, omitir.`);
  process.exit(1);
}

const raya = '='.repeat(78);

function imprimirProblemas(titulo: string, problemas: readonly Problema[]): void {
  if (problemas.length === 0) return;
  console.log(`\n${titulo} (${problemas.length}):`);
  for (const p of problemas) {
    const ubicacion = p.fila === null ? p.hoja : `${p.hoja} fila ${p.fila}`;
    const campo = p.campo === null ? '' : ` [${p.campo}]`;
    console.log(`  - ${ubicacion}${campo}: ${p.mensaje}`);
  }
}

const plan = await analizarImportacion(ruta);
const resumen = resumir(plan);

console.log(raya);
console.log('INFORME DE IMPORTACION (nada se escribio todavia)');
console.log(raya);
console.log(`Archivo: ${plan.ruta}`);
console.log(`Hojas encontradas: ${plan.hojasEncontradas.join(', ')}`);

console.log('\nFILAS LEIDAS POR HOJA (segun el modo se crean, se actualizan o se omiten):');
for (const { hoja, filas } of resumen.porHoja) {
  console.log(`  ${hoja.padEnd(24)} ${String(filas).padStart(5)}`);
}

console.log('\nSEPARACION AREA / SUBAREA PROPUESTA');
console.log('(revisala antes de confirmar: no se aplica en silencio, seccion 22)');
for (const s of plan.separaciones) {
  const destino = s.subarea === null
    ? `Area="${s.area}"  Subarea=(ninguna)`
    : `Area="${s.area}"  Subarea="${s.subarea}"`;
  console.log(`  "${s.textoOriginal}"  (${s.ocurrencias} filas en ${s.hojas.join(', ')})`);
  console.log(`      -> ${destino}`);
}

if (resumen.fechasDerivadas > 0) {
  console.log(`\nFECHAS DERIVADAS: ${resumen.fechasDerivadas} asignacion(es) sin Fecha_Desde tomaron la Fecha_Inicio de su proyecto (D19).`);
  for (const a of plan.asignaciones.filter((x) => x.fechaDerivada)) {
    console.log(`  - fila ${a.fila}: ${a.nombrePersona} -> ${a.nombreProyecto}, desde ${a.fechaDesde}`);
  }
}

if (resumen.asignacionesSinPeso > 0) {
  console.log(
    `\nDEDICACION SIN CARGAR: ${resumen.asignacionesSinPeso} de ${plan.asignaciones.length} asignaciones quedan con Peso_Dedicacion vacio.`,
  );
  console.log('  Se importan vacias, como pediste. Significan dedicacion exclusiva hasta que cargues el porcentaje (D18).');
}

imprimirProblemas('ERRORES QUE HAY QUE CORREGIR ANTES DE IMPORTAR', plan.problemas.filter((p) => p.gravedad === 'error'));
imprimirProblemas('AVISOS', plan.problemas.filter((p) => p.gravedad === 'aviso'));

console.log(`\n${raya}`);
console.log(`RESULTADO DEL ANALISIS: ${resumen.errores} error(es), ${resumen.avisos} aviso(s).`);
console.log(raya);

if (resumen.errores > 0) {
  console.log('\nNo se escribio nada. Corregi los errores de arriba y volve a correr la importacion.');
  process.exit(2);
}

if (!confirmar) {
  console.log('\nAnalisis sin errores. Para escribir en la base, volve a correr agregando --confirmar');
  console.log(`Base de datos destino: ${rutaBase}`);
  process.exit(0);
}

const db = abrirBase({ ruta: rutaBase });
try {
  const aplicado = aplicarImportacion(db, plan, { modo });
  console.log(`\nIMPORTACION APLICADA (modo "${modo}") en ${rutaBase}`);
  if (aplicado.respaldo !== null) {
    console.log(`Respaldo de la base antes de reemplazar: ${aplicado.respaldo}`);
  }
  for (const [etiqueta, mapa] of [
    ['Creados', aplicado.creados],
    ['Actualizados', aplicado.actualizados],
    ['Omitidos', aplicado.omitidos],
  ] as const) {
    const entradas = Object.entries(mapa);
    if (entradas.length === 0) continue;
    console.log(`  ${etiqueta}:`);
    for (const [entidad, cantidad] of entradas.sort()) {
      console.log(`    ${entidad.padEnd(20)} ${String(cantidad).padStart(5)}`);
    }
  }
} catch (error) {
  // Todo se hace en una transaccion: si algo falla (por ejemplo, una sobreasignacion
  // contra lo que ya hay en la base), no queda nada a medias.
  console.error(`\nNo se importo nada.\n${(error as Error).message}`);
  process.exitCode = 2;
} finally {
  db.close();
}
