/**
 * Herramienta de diagnostico: muestra la estructura real de un Excel de origen
 * (hojas, encabezados, tipos de dato y filas de muestra) antes de mapearlo.
 *
 * Uso: node scripts/inspeccionar-excel.mjs "<ruta al .xlsx>" [filasDeMuestra]
 */
import ExcelJS from 'exceljs';

const ruta = process.argv[2];
const filasMuestra = Number(process.argv[3] ?? 6);

if (!ruta) {
  console.error('Falta la ruta del archivo .xlsx');
  process.exit(1);
}

function describirValor(v) {
  if (v === null || v === undefined) return 'vacio';
  if (v instanceof Date) return `fecha(${v.toISOString().slice(0, 10)})`;
  if (typeof v === 'number') return `numero(${v})`;
  if (typeof v === 'boolean') return `booleano(${v})`;
  if (typeof v === 'object') {
    if ('formula' in v) return `formula(=${v.formula} -> ${JSON.stringify(v.result ?? null)})`;
    if ('richText' in v) return `texto("${v.richText.map((t) => t.text).join('')}")`;
    if ('text' in v) return `texto("${v.text}")`;
    if ('error' in v) return `ERROR(${v.error})`;
    return `objeto(${JSON.stringify(v)})`;
  }
  return `texto("${v}")`;
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(ruta);

console.log(`ARCHIVO: ${ruta}`);
console.log(`HOJAS (${wb.worksheets.length}): ${wb.worksheets.map((w) => w.name).join(' | ')}`);

for (const ws of wb.worksheets) {
  console.log('\n' + '='.repeat(78));
  console.log(`HOJA "${ws.name}"  filas=${ws.actualRowCount}  columnas=${ws.actualColumnCount}  estado=${ws.state}`);
  console.log('='.repeat(78));

  if (ws.actualRowCount === 0) {
    console.log('  (hoja vacia)');
    continue;
  }

  const encabezado = ws.getRow(1);
  const columnas = [];
  encabezado.eachCell({ includeEmpty: true }, (celda, col) => {
    const v = celda.value;
    const nombre = v === null || v === undefined ? '' : typeof v === 'object' && 'text' in v ? v.text : String(v);
    columnas.push({ col, nombre: nombre.trim() });
  });
  console.log('ENCABEZADOS:');
  for (const c of columnas) console.log(`  [${c.col}] ${c.nombre === '' ? '(vacio)' : c.nombre}`);

  console.log(`FILAS DE MUESTRA (hasta ${filasMuestra}):`);
  let mostradas = 0;
  for (let r = 2; r <= ws.actualRowCount && mostradas < filasMuestra; r += 1) {
    const fila = ws.getRow(r);
    const partes = columnas.map((c) => `${c.nombre || `col${c.col}`}=${describirValor(fila.getCell(c.col).value)}`);
    console.log(`  fila ${r}: ${partes.join('  ')}`);
    mostradas += 1;
  }

  // Conteo de vacios por columna, para ver que campos vienen incompletos.
  console.log('COMPLETITUD (filas con dato / total de filas de datos):');
  const totalDatos = ws.actualRowCount - 1;
  for (const c of columnas) {
    if (c.nombre === '') continue;
    let conDato = 0;
    const valoresDistintos = new Set();
    for (let r = 2; r <= ws.actualRowCount; r += 1) {
      const v = ws.getRow(r).getCell(c.col).value;
      if (v !== null && v !== undefined && v !== '') {
        conDato += 1;
        if (valoresDistintos.size < 40) valoresDistintos.add(typeof v === 'object' ? describirValor(v) : String(v));
      }
    }
    const muestra = valoresDistintos.size <= 12 ? ` -> {${[...valoresDistintos].join(', ')}}` : ` -> ${valoresDistintos.size}+ valores distintos`;
    console.log(`  ${c.nombre}: ${conDato}/${totalDatos}${muestra}`);
  }
}
