/**
 * Analisis estructural del Excel de origen: detecta la fila de encabezados real,
 * lista columnas y valores distintos, y cruza las claves naturales entre hojas
 * (nombres de persona y de proyecto que no coinciden), como pide la seccion 22.
 *
 * Uso: node scripts/analizar-excel.mjs "<ruta al .xlsx>"
 */
import ExcelJS from 'exceljs';

const ruta = process.argv[2];
if (!ruta) {
  console.error('Falta la ruta del archivo .xlsx');
  process.exit(1);
}

/** Texto plano de una celda, sea texto, rich text, formula o numero. */
function texto(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim();
    if ('text' in v) return String(v.text).trim();
    if ('result' in v) return v.result === null || v.result === undefined ? '' : String(v.result).trim();
    if ('error' in v) return `#${v.error}`;
    return '';
  }
  return String(v).trim();
}

/** Un encabezado tecnico es una sola palabra sin espacios ni puntuacion de frase. */
function pareceEncabezado(s) {
  return /^[A-Za-zÁÉÍÓÚáéíóúÑñ_]{4,30}$/.test(s) || /^[A-Za-z_]+$/.test(s);
}

function detectarFilaEncabezados(ws) {
  let mejor = { fila: 1, puntaje: -1 };
  const tope = Math.min(12, ws.actualRowCount);
  for (let r = 1; r <= tope; r += 1) {
    const fila = ws.getRow(r);
    let puntaje = 0;
    for (let c = 1; c <= ws.actualColumnCount; c += 1) {
      const s = texto(fila.getCell(c).value);
      if (s !== '' && pareceEncabezado(s)) puntaje += 1;
    }
    if (puntaje > mejor.puntaje) mejor = { fila: r, puntaje };
  }
  return mejor.fila;
}

function leerHoja(ws) {
  const filaEncabezados = detectarFilaEncabezados(ws);
  const encabezados = [];
  for (let c = 1; c <= ws.actualColumnCount; c += 1) {
    const nombre = texto(ws.getRow(filaEncabezados).getCell(c).value);
    encabezados.push({ col: c, nombre });
  }
  const filas = [];
  for (let r = filaEncabezados + 1; r <= ws.actualRowCount; r += 1) {
    const fila = ws.getRow(r);
    const registro = { __fila: r };
    let vacia = true;
    for (const h of encabezados) {
      if (h.nombre === '') continue;
      const valor = fila.getCell(h.col).value;
      registro[h.nombre] = valor;
      if (texto(valor) !== '') vacia = false;
    }
    if (!vacia) filas.push(registro);
  }
  return { nombre: ws.name, filaEncabezados, encabezados, filas };
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(ruta);

const hojas = new Map();
for (const ws of wb.worksheets) hojas.set(ws.name, leerHoja(ws));

console.log('='.repeat(78));
console.log('ESTRUCTURA DETECTADA');
console.log('='.repeat(78));
for (const h of hojas.values()) {
  const cols = h.encabezados.filter((c) => c.nombre !== '').map((c) => `${c.nombre}[${c.col}]`);
  console.log(`\n${h.nombre}: encabezados en fila ${h.filaEncabezados}, ${h.filas.length} filas de datos`);
  console.log(`  columnas: ${cols.join(', ')}`);
}

// --------------------------------------------------------------------------
console.log('\n' + '='.repeat(78));
console.log('PARAMETROS (valores reales del modelo)');
console.log('='.repeat(78));
const params = hojas.get('Parametros');
if (params) {
  for (const f of params.filas) {
    const claves = Object.keys(f).filter((k) => k !== '__fila');
    console.log(`  ${claves.map((k) => `${k}=${JSON.stringify(texto(f[k]))}`).join('  ')}`);
  }
}

// --------------------------------------------------------------------------
console.log('\n' + '='.repeat(78));
console.log('AREAS: patron "Area - Subarea" (seccion 22, nota de separacion)');
console.log('='.repeat(78));
const areasPorHoja = new Map();
for (const [nombreHoja, h] of hojas) {
  const set = new Map();
  for (const f of h.filas) {
    const a = texto(f.Area);
    if (a !== '') set.set(a, (set.get(a) ?? 0) + 1);
  }
  if (set.size > 0) areasPorHoja.set(nombreHoja, set);
}
for (const [nombreHoja, set] of areasPorHoja) {
  console.log(`\n  ${nombreHoja}:`);
  for (const [a, n] of [...set].sort()) {
    const separa = / - /.test(a);
    const [area, ...resto] = a.split(' - ');
    const propuesta = separa ? `Area="${area}"  Subarea="${resto.join(' - ')}"` : `Area="${a}"  Subarea=(ninguna)`;
    console.log(`    "${a}" (${n} filas)  ->  ${propuesta}`);
  }
}

// --------------------------------------------------------------------------
console.log('\n' + '='.repeat(78));
console.log('CRUCE DE CLAVES NATURALES (nombres que no coinciden entre hojas)');
console.log('='.repeat(78));

const colaboradores = hojas.get('Colaboradores')?.filas ?? [];
const proyectos = hojas.get('Proyectos')?.filas ?? [];
const cotizaciones = hojas.get('Proyectos_Cotizacion')?.filas ?? [];
const ausencias = hojas.get('Ausencias')?.filas ?? [];
const asignaciones = hojas.get('Asignaciones_Proyecto')?.filas ?? [];

const nombresColab = new Set(colaboradores.map((f) => texto(f.Nombre_Persona)));
const nombresProy = new Set(proyectos.map((f) => texto(f.Nombre_Proyecto)));

function reportarFaltantes(etiqueta, filas, campo, universo) {
  const faltan = new Map();
  for (const f of filas) {
    const v = texto(f[campo]);
    if (v === '') continue;
    if (!universo.has(v)) {
      if (!faltan.has(v)) faltan.set(v, []);
      faltan.get(v).push(f.__fila);
    }
  }
  console.log(`\n  ${etiqueta}: ${faltan.size === 0 ? 'todo coincide' : `${faltan.size} valor(es) sin correspondencia`}`);
  for (const [v, filasAfectadas] of faltan) {
    const lista = filasAfectadas.slice(0, 8).join(', ');
    console.log(`    "${v}"  filas: ${lista}${filasAfectadas.length > 8 ? ` (+${filasAfectadas.length - 8})` : ''}`);
  }
}

reportarFaltantes('Ausencias.Nombre_Persona vs Colaboradores', ausencias, 'Nombre_Persona', nombresColab);
reportarFaltantes('Asignaciones.Nombre_Persona vs Colaboradores', asignaciones, 'Nombre_Persona', nombresColab);
reportarFaltantes('Asignaciones.Nombre_Proyecto vs Proyectos', asignaciones, 'Nombre_Proyecto', nombresProy);

const areasColab = new Set(colaboradores.map((f) => texto(f.Area)));
reportarFaltantes('Proyectos.Area vs areas de Colaboradores', proyectos, 'Area', areasColab);
reportarFaltantes('Proyectos_Cotizacion.Area vs areas de Colaboradores', cotizaciones, 'Area', areasColab);

// Duplicados por clave natural
console.log('\n  Duplicados por clave natural:');
function duplicados(etiqueta, filas, clave) {
  const vistos = new Map();
  for (const f of filas) {
    const k = clave(f);
    if (k === '') continue;
    if (!vistos.has(k)) vistos.set(k, []);
    vistos.get(k).push(f.__fila);
  }
  const dups = [...vistos].filter(([, fs]) => fs.length > 1);
  console.log(`    ${etiqueta}: ${dups.length === 0 ? 'sin duplicados' : `${dups.length} repetido(s)`}`);
  for (const [k, fs] of dups.slice(0, 15)) console.log(`      "${k}" en filas ${fs.join(', ')}`);
}
duplicados('Colaboradores.Nombre_Persona', colaboradores, (f) => texto(f.Nombre_Persona));
duplicados('Proyectos.Nombre_Proyecto', proyectos, (f) => texto(f.Nombre_Proyecto));
duplicados('Ausencias (persona + semana)', ausencias, (f) => `${texto(f.Nombre_Persona)}|${texto(f.Fecha)}`);
duplicados(
  'Asignaciones (persona + proyecto + desde)',
  asignaciones,
  (f) => `${texto(f.Nombre_Persona)}|${texto(f.Nombre_Proyecto)}|${texto(f.Fecha_Desde)}`,
);

// --------------------------------------------------------------------------
console.log('\n' + '='.repeat(78));
console.log('CONSISTENCIA DE DATOS');
console.log('='.repeat(78));

function esFecha(v) {
  return v instanceof Date;
}

const problemas = [];
for (const f of colaboradores) {
  const h = f.Horas_Por_Semana;
  if (typeof h !== 'number' || h <= 0) problemas.push(`Colaboradores fila ${f.__fila}: Horas_Por_Semana invalida (${texto(h)})`);
  if (!esFecha(f.Fecha_Alta)) problemas.push(`Colaboradores fila ${f.__fila}: Fecha_Alta no es fecha (${texto(f.Fecha_Alta)})`);
  if (texto(f.Fecha_Baja) !== '' && !esFecha(f.Fecha_Baja)) problemas.push(`Colaboradores fila ${f.__fila}: Fecha_Baja no es fecha`);
  if (esFecha(f.Fecha_Alta) && esFecha(f.Fecha_Baja) && f.Fecha_Baja < f.Fecha_Alta)
    problemas.push(`Colaboradores fila ${f.__fila}: Fecha_Baja anterior a Fecha_Alta`);
}
for (const [etiqueta, filas] of [['Proyectos', proyectos], ['Proyectos_Cotizacion', cotizaciones]]) {
  for (const f of filas) {
    if (typeof f.Horas_Totales !== 'number' || f.Horas_Totales <= 0)
      problemas.push(`${etiqueta} fila ${f.__fila}: Horas_Totales invalida (${texto(f.Horas_Totales)})`);
    if (!esFecha(f.Fecha_Inicio)) problemas.push(`${etiqueta} fila ${f.__fila}: Fecha_Inicio no es fecha`);
    if (esFecha(f.Fecha_Inicio) && esFecha(f.Fecha_Deadline) && f.Fecha_Deadline < f.Fecha_Inicio)
      problemas.push(`${etiqueta} fila ${f.__fila}: Fecha_Deadline anterior a Fecha_Inicio`);
    if (esFecha(f.Fecha_Inicio) && esFecha(f.Fecha_Fin_Real) && f.Fecha_Fin_Real < f.Fecha_Inicio)
      problemas.push(`${etiqueta} fila ${f.__fila}: Fecha_Fin_Real anterior a Fecha_Inicio`);
  }
}
for (const f of asignaciones) {
  if (!esFecha(f.Fecha_Desde)) problemas.push(`Asignaciones fila ${f.__fila}: Fecha_Desde no es fecha (${texto(f.Fecha_Desde)})`);
  if (esFecha(f.Fecha_Desde) && esFecha(f.Fecha_Hasta) && f.Fecha_Hasta < f.Fecha_Desde)
    problemas.push(`Asignaciones fila ${f.__fila}: Fecha_Hasta anterior a Fecha_Desde`);
}
let ausenciasNegativas = 0;
let ausenciasSinFecha = 0;
for (const f of ausencias) {
  if (!esFecha(f.Fecha)) ausenciasSinFecha += 1;
  for (const k of Object.keys(f)) {
    if (k.startsWith('Horas_') && typeof f[k] === 'number' && f[k] < 0) ausenciasNegativas += 1;
  }
}
if (ausenciasSinFecha > 0) problemas.push(`Ausencias: ${ausenciasSinFecha} fila(s) con Fecha que no es fecha`);
if (ausenciasNegativas > 0) problemas.push(`Ausencias: ${ausenciasNegativas} valor(es) de horas negativos`);

console.log(`\n  ${problemas.length === 0 ? 'Sin problemas detectados.' : `${problemas.length} problema(s):`}`);
for (const p of problemas.slice(0, 40)) console.log(`    - ${p}`);
if (problemas.length > 40) console.log(`    ... y ${problemas.length - 40} mas`);

// --------------------------------------------------------------------------
console.log('\n' + '='.repeat(78));
console.log('MUESTRA DE ASIGNACIONES (las 26 filas completas)');
console.log('='.repeat(78));
for (const f of asignaciones) {
  const campos = Object.keys(f).filter((k) => k !== '__fila');
  console.log(`  fila ${f.__fila}: ${campos.map((k) => `${k}=${JSON.stringify(texto(f[k]))}`).join('  ')}`);
}

console.log('\n' + '='.repeat(78));
console.log('RANGOS DE FECHAS');
console.log('='.repeat(78));
function rango(etiqueta, filas, campo) {
  const fechas = filas.map((f) => f[campo]).filter(esFecha).sort((a, b) => a - b);
  if (fechas.length === 0) return console.log(`  ${etiqueta}: sin fechas`);
  console.log(
    `  ${etiqueta}: ${fechas[0].toISOString().slice(0, 10)} a ${fechas[fechas.length - 1].toISOString().slice(0, 10)} (${fechas.length} valores)`,
  );
}
rango('Colaboradores.Fecha_Alta', colaboradores, 'Fecha_Alta');
rango('Ausencias.Fecha', ausencias, 'Fecha');
rango('Proyectos.Fecha_Inicio', proyectos, 'Fecha_Inicio');
rango('Proyectos.Fecha_Deadline', proyectos, 'Fecha_Deadline');
rango('Proyectos.Fecha_Fin_Real', proyectos, 'Fecha_Fin_Real');
rango('Proyectos_Cotizacion.Fecha_Inicio', cotizaciones, 'Fecha_Inicio');
rango('Asignaciones.Fecha_Desde', asignaciones, 'Fecha_Desde');
