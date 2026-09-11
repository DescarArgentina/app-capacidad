/**
 * Informe de control por línea de comandos.
 *
 * Corre el motor único contra los datos reales de la base y muestra los números, para
 * poder compararlos contra el Power BI actual antes de construir la interfaz (D4).
 * Incluye la prueba de consistencia obligatoria de la sección 24.3 sobre datos reales.
 *
 *   npm run informe
 *   npm run informe -- --hoy 2026-09-10 --semanas 8
 */

import {
  calcularConCotizaciones,
  calcularModoReal,
  type ResultadoMotor,
} from '../motor/motor';
import { FILTRO_VACIO, resumenSemanal } from '../motor/vistas';
import { abrirBase, rutaBasePorOmision } from './db';
import { cargarDatosModelo } from './repositorio';

function argumento(nombre: string): string | undefined {
  const i = process.argv.indexOf(`--${nombre}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const hoy = argumento('hoy') ?? new Date().toISOString().slice(0, 10);
const semanasAMostrar = Number(argumento('semanas') ?? 10);
const rutaBase = argumento('base') ?? rutaBasePorOmision();
const raya = '='.repeat(96);

const db = abrirBase({ ruta: rutaBase });

try {
  const datos = cargarDatosModelo(db);
  const opciones = { hoy };

  console.log(raya);
  console.log('INFORME DE CAPACIDAD');
  console.log(raya);
  console.log(`Base:  ${rutaBase}`);
  console.log(`Hoy:   ${hoy}`);
  console.log(
    `Datos: ${datos.colaboradores.length} colaboradores, ${datos.proyectos.length} proyectos, ` +
      `${datos.cotizaciones.length} cotizaciones, ${datos.asignaciones.length} asignaciones, ` +
      `${datos.ausencias.length} ausencias`,
  );
  console.log(
    `Parametros: eficiencia ${datos.parametros.eficienciaBase}, objetivo ` +
      `${datos.parametros.objetivoHorasSemana} h/semana, ` +
      `horizonte ${datos.parametros.horizonteSemanas} sem, k estacional ${datos.parametros.kEstacional}`,
  );

  // ------------------------------------------------- prueba de consistencia
  const real = calcularModoReal(datos, opciones);
  const sinCotizaciones = calcularConCotizaciones(datos, [], opciones);
  const consistente = JSON.stringify(real) === JSON.stringify(sinCotizaciones);

  console.log(`\n${raya}`);
  console.log('PRUEBA DE CONSISTENCIA DEL MOTOR UNICO (seccion 24.3), sobre datos reales');
  console.log(raya);
  console.log(
    consistente
      ? '  OK: el escenario con cotizacion sin cotizaciones seleccionadas da identico al modo real.'
      : '  FALLA: los dos modos difieren. Hay un error de implementacion que corregir.',
  );
  console.log(`  Semanas calculadas: ${real.semanas.length} (${real.semanas[0]} a ${real.semanas[real.semanas.length - 1]})`);
  console.log(`  Semana en curso: ${real.semanaActual}`);

  // ----------------------------------------------------- agregado semanal
  console.log(`\n${raya}`);
  console.log('CAPACIDAD SEMANAL ALREDEDOR DE LA SEMANA EN CURSO');
  console.log(raya);
  // Se usa la misma capa de agregacion que las pantallas (seccion 24.5).
  const resumen = resumenSemanal(real, FILTRO_VACIO, datos.parametros.objetivoHorasSemana);
  console.log(
    '  semana       cap.total   ocupadas    libres   % ocup.    objetivo   falta p/obj.',
  );
  const indiceActual = resumen.semanas.findIndex((s) => s.esSemanaActual);
  const desdeIdx = Math.max(0, indiceActual - 2);
  for (const s of resumen.semanas.slice(desdeIdx, desdeIdx + semanasAMostrar)) {
    const pct = s.capacidadTotal <= 0 ? 0 : (s.horasOcupadas / s.capacidadTotal) * 100;
    const marca = s.esSemanaActual ? ' <== semana en curso' : '';
    console.log(
      `  ${s.semana}  ${s.capacidadTotal.toFixed(1).padStart(9)}  ${s.horasOcupadas.toFixed(1).padStart(9)}` +
        `  ${s.horasLibres.toFixed(1).padStart(8)}  ${pct.toFixed(1).padStart(7)} %  ` +
        `${s.objetivoHoras.toFixed(1).padStart(10)}  ${s.horasFaltantesParaObjetivo.toFixed(1).padStart(12)}${marca}`,
    );
  }
  console.log(
    `\n  Del periodo completo: ${resumen.kpis.semanasBajoObjetivo} de ${resumen.kpis.semanasConsideradas} ` +
      `semanas quedan por debajo del objetivo de ${resumen.objetivoHorasSemana} h/semana ` +
      `(faltan ${resumen.kpis.horasFaltantesParaObjetivo.toFixed(0)} h en total).`,
  );
  console.log(
    `  Horas por vender para llenar la capacidad del periodo: ${resumen.kpis.horasPorVender.toFixed(0)} h ` +
      `(ocupacion ${resumen.kpis.porcentajeOcupacion.toFixed(1)} %).`,
  );

  // ------------------------------------------------------------ proyectos
  console.log(`\n${raya}`);
  console.log('PROYECTOS: fecha estimada de fin y cumplimiento de la fecha limite');
  console.log(raya);
  console.log(
    '  estado  horas  asign.  inicio      deadline    fin estim.  cumple  atraso  falta h  proyecto',
  );
  const orden = (t: string): number => (t === 'en curso' ? 0 : 1);
  const conEstado = real.items.map((i) => ({
    item: i,
    estado: i.fechaFinReal !== null ? 'terminado' : 'en curso',
  }));
  conEstado.sort((a, b) => orden(a.estado) - orden(b.estado) || a.item.fechaInicio.localeCompare(b.item.fechaInicio));

  for (const { item, estado } of conEstado) {
    const cumple = item.cumpleDeadline === null ? '  -  ' : item.cumpleDeadline ? ' si  ' : ' NO  ';
    const atraso = item.semanasAtraso === null ? '   -' : String(item.semanasAtraso).padStart(4);
    console.log(
      `  ${estado === 'terminado' ? 'term.' : 'curso'}  ${item.horasTotales.toFixed(0).padStart(5)}` +
        `  ${item.horasAsignadas.toFixed(0).padStart(6)}  ${item.fechaInicio}  ` +
        `${(item.fechaDeadline ?? '    -     ').padEnd(10)}  ${(item.fechaFinEstimada ?? '    -     ').padEnd(10)}` +
        `  ${cumple}  ${atraso}  ${item.horasFaltantesParaDeadline.toFixed(0).padStart(7)}  ${item.nombre.slice(0, 46)}`,
    );
  }

  // -------------------------------------------------------- sobreasignacion
  console.log(`\n${raya}`);
  console.log('SOBREASIGNACION DETECTADA EN EL MODO REAL');
  console.log(raya);
  if (real.alertasSobreasignacion.length === 0) {
    console.log('  Ninguna: ningun colaborador supera el 100 % de su capacidad con las asignaciones reales.');
  } else {
    const porPersona = new Map<string, number>();
    for (const a of real.alertasSobreasignacion) {
      porPersona.set(a.nombre, (porPersona.get(a.nombre) ?? 0) + 1);
    }
    for (const [nombre, semanas] of porPersona) {
      console.log(`  ${nombre}: ${semanas} semana(s) por encima del 100 %`);
    }
    for (const a of real.alertasSobreasignacion.slice(0, 10)) {
      console.log(
        `    ${a.semana} ${a.nombre} quedaria al ${a.porcentaje.toFixed(0)} % ` +
          `(excede en ${a.excesoPuntos.toFixed(0)} puntos): ` +
          a.items.map((i) => `${i.nombre.slice(0, 30)} ${i.porcentaje.toFixed(0)} %`).join(' + '),
      );
    }
  }

  // ------------------------------------------------------ factor estacional
  console.log(`\n${raya}`);
  console.log('FACTOR ESTACIONAL CALCULADO (seccion 9) — auditable');
  console.log(raya);
  console.log('  area / subarea                        trim  factor  crudo    n   k  base h   netas h');
  const factores = [...real.factoresEstacionales].sort(
    (a, b) =>
      a.area.localeCompare(b.area) ||
      (a.subarea ?? '').localeCompare(b.subarea ?? '') ||
      a.numeroTrimestre - b.numeroTrimestre,
  );
  for (const f of factores) {
    const etiqueta = `${f.area}${f.subarea === null ? ' (toda el area)' : ` / ${f.subarea}`}`;
    console.log(
      `  ${etiqueta.padEnd(36)}  T${f.numeroTrimestre}   ${f.factor.toFixed(3)}  ${f.factorHistorico.toFixed(3)}` +
        ` ${String(f.n).padStart(4)} ${String(f.k).padStart(3)}  ${f.horasBaseHistoricas.toFixed(0).padStart(6)}  ${f.horasNetasHistoricas.toFixed(0).padStart(8)}`,
    );
  }

  // --------------------------------------------- impacto de las cotizaciones
  const todas = datos.cotizaciones.filter((c) => c.proyectoConvertidoId === null).map((c) => c.id);
  if (todas.length > 0) {
    const conCotizacion = calcularConCotizaciones(datos, todas, opciones);
    console.log(`\n${raya}`);
    console.log('IMPACTO DE INCORPORAR TODAS LAS COTIZACIONES CARGADAS');
    console.log(raya);
    for (const id of todas) {
      const item = conCotizacion.items.find((i) => i.id === id)!;
      console.log(
        `  ${item.nombre}\n    ${item.horasTotales} h potenciales, inicio ${item.fechaInicio}, ` +
          `deadline ${item.fechaDeadline ?? '(sin deadline)'}\n    fin estimado ${item.fechaFinEstimada ?? 'no llega dentro del horizonte'}` +
          `, cumple deadline: ${item.cumpleDeadline === null ? 'sin deadline cargado' : item.cumpleDeadline ? 'si' : 'NO'}` +
          `, horas que faltarian: ${item.horasFaltantesParaDeadline.toFixed(0)}`,
      );
    }
    mostrarProyectosRetrasados(real, conCotizacion);
    console.log(
      `\n  Sobreasignaciones: ${real.alertasSobreasignacion.length} en el modo real, ` +
        `${conCotizacion.alertasSobreasignacion.length} con las cotizaciones incorporadas.`,
    );
  }

  if (real.avisos.length > 0) {
    console.log(`\n${raya}`);
    console.log(`AVISOS (${real.avisos.length}) — situaciones visibles, no errores (seccion 19)`);
    console.log(raya);
    for (const a of real.avisos.slice(0, 15)) console.log(`  - ${a}`);
    if (real.avisos.length > 15) console.log(`  ... y ${real.avisos.length - 15} mas`);
  }

  process.exit(consistente ? 0 : 4);
} finally {
  db.close();
}

/** Sección 11: qué proyectos reales se retrasarían al incorporar las cotizaciones. */
function mostrarProyectosRetrasados(real: ResultadoMotor, conCotizacion: ResultadoMotor): void {
  const finReal = new Map(real.items.map((i) => [i.id, i.fechaFinEstimada]));
  const retrasados = conCotizacion.items.filter((i) => {
    if (i.tipo !== 'proyecto') return false;
    const antes = finReal.get(i.id);
    return antes !== i.fechaFinEstimada;
  });

  console.log('\n  Impacto en las fechas de proyectos reales (seccion 11):');
  if (retrasados.length === 0) {
    console.log('    Ninguno: incorporar las cotizaciones no mueve la fecha de fin de ningun proyecto real.');
    return;
  }
  for (const i of retrasados) {
    console.log(
      `    ${i.nombre.slice(0, 50)}\n      sin cotizacion: ${finReal.get(i.id) ?? 'no llega'}  ->  ` +
        `con cotizacion: ${i.fechaFinEstimada ?? 'no llega'}`,
    );
  }
}
