/**
 * Verificación de la importación: compara campo por campo lo que quedó en la base
 * contra lo que dice el Excel de origen, y reporta cualquier diferencia.
 *
 * No alcanza con que coincidan las cantidades de filas: acá se comparan los valores.
 *
 *   npm run verificar -- "<ruta al .xlsx>"
 */

import { rutaExcel } from '../servidor/config';
import { abrirBase, rutaBasePorOmision } from '../servidor/db';
import {
  cargarAsignacionesConfirmadas,
  cargarAusencias,
  cargarColaboradores,
  cargarCotizaciones,
  cargarExcepciones,
  cargarParametros,
  cargarProyectos,
  idsAsignacionesConFechaDerivada,
} from '../servidor/repositorio';
import { analizarImportacion } from './importador';

function argumentoConValor(nombre: string): string | undefined {
  const i = process.argv.indexOf(`--${nombre}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const posicionales = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const rutaBase = argumentoConValor('base') ?? rutaBasePorOmision();

let ruta: string;
try {
  // Sin argumento se usa la ruta de config.json.
  ruta = rutaExcel(posicionales[0]);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const diferencias: string[] = [];

function comparar(etiqueta: string, esperado: unknown, obtenido: unknown): void {
  const a = JSON.stringify(esperado ?? null);
  const b = JSON.stringify(obtenido ?? null);
  if (a !== b) diferencias.push(`${etiqueta}: Excel=${a}  base=${b}`);
}

/** Compara números con tolerancia, para que la aritmética de punto flotante no genere ruido. */
function compararNumero(etiqueta: string, esperado: number, obtenido: number): void {
  if (Math.abs(esperado - obtenido) > 1e-9) {
    diferencias.push(`${etiqueta}: Excel=${esperado}  base=${obtenido}`);
  }
}

const plan = await analizarImportacion(ruta);
const db = abrirBase({ ruta: rutaBase });

try {
  // ------------------------------------------------------------ colaboradores
  const colaboradores = cargarColaboradores(db);
  const colaboradorPorNombre = new Map(colaboradores.map((c) => [c.nombre, c]));
  comparar('Cantidad de colaboradores', plan.colaboradores.length, colaboradores.length);

  for (const esperado of plan.colaboradores) {
    const obtenido = colaboradorPorNombre.get(esperado.nombre);
    if (obtenido === undefined) {
      diferencias.push(`Colaborador "${esperado.nombre}" (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    const etiqueta = `Colaborador "${esperado.nombre}"`;
    comparar(`${etiqueta}.area`, esperado.area, obtenido.area);
    comparar(`${etiqueta}.subarea`, esperado.subarea, obtenido.subarea);
    compararNumero(`${etiqueta}.horasPorSemana`, esperado.horasPorSemana, obtenido.horasPorSemana);
    comparar(`${etiqueta}.fechaAlta`, esperado.fechaAlta, obtenido.fechaAlta);
    comparar(`${etiqueta}.fechaBaja`, esperado.fechaBaja, obtenido.fechaBaja);
  }

  // ----------------------------------------------------------------- ausencias
  const idANombre = new Map(colaboradores.map((c) => [c.id, c.nombre]));
  const ausencias = cargarAusencias(db);
  const ausenciaPorClave = new Map(
    ausencias.map((a) => [`${idANombre.get(a.colaboradorId) ?? a.colaboradorId}|${a.semana}`, a]),
  );
  comparar('Cantidad de ausencias', plan.ausencias.length, ausencias.length);

  for (const esperado of plan.ausencias) {
    const clave = `${esperado.nombrePersona}|${esperado.semana}`;
    const obtenido = ausenciaPorClave.get(clave);
    if (obtenido === undefined) {
      diferencias.push(`Ausencia ${clave} (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    compararNumero(`Ausencia ${clave}.horasExtra`, esperado.horasExtra, obtenido.horasExtra);
    // Solo se guardan los tipos con horas mayores a cero, en ambos lados.
    const tiposEsperados = Object.entries(esperado.horasPorTipo).filter(([, h]) => h > 0).sort();
    const tiposObtenidos = Object.entries(obtenido.horasPorTipo).filter(([, h]) => h > 0).sort();
    comparar(`Ausencia ${clave}.horasPorTipo`, tiposEsperados, tiposObtenidos);
  }

  // --------------------------------------------------------------- excepciones
  const excepciones = cargarExcepciones(db);
  const excepcionPorClave = new Map(excepciones.map((e) => [`${e.semana}|${e.motivo}`, e]));
  comparar('Cantidad de excepciones', plan.excepciones.length, excepciones.length);
  for (const esperado of plan.excepciones) {
    const clave = `${esperado.semana}|${esperado.motivo}`;
    const obtenido = excepcionPorClave.get(clave);
    if (obtenido === undefined) {
      diferencias.push(`Excepcion ${clave} (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    compararNumero(`Excepcion ${clave}.horas`, esperado.horasADescontar, obtenido.horasADescontar);
  }

  // ----------------------------------------------------------------- proyectos
  const proyectos = cargarProyectos(db);
  const proyectoPorNombre = new Map(proyectos.map((p) => [p.nombre, p]));
  comparar('Cantidad de proyectos', plan.proyectos.length, proyectos.length);
  for (const esperado of plan.proyectos) {
    const obtenido = proyectoPorNombre.get(esperado.nombre);
    if (obtenido === undefined) {
      diferencias.push(`Proyecto "${esperado.nombre}" (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    const etiqueta = `Proyecto "${esperado.nombre}"`;
    comparar(`${etiqueta}.area`, esperado.area, obtenido.area);
    comparar(`${etiqueta}.subarea`, esperado.subarea, obtenido.subarea);
    compararNumero(`${etiqueta}.horasTotales`, esperado.horasTotales, obtenido.horasTotales);
    comparar(`${etiqueta}.fechaInicio`, esperado.fechaInicio, obtenido.fechaInicio);
    comparar(`${etiqueta}.fechaDeadline`, esperado.fechaDeadline, obtenido.fechaDeadline);
    comparar(`${etiqueta}.fechaFinReal`, esperado.fechaFinReal, obtenido.fechaFinReal);
    comparar(`${etiqueta}.pesoPrioridad`, esperado.pesoPrioridad, obtenido.pesoPrioridad);
  }

  // -------------------------------------------------------------- cotizaciones
  const cotizaciones = cargarCotizaciones(db);
  const cotizacionPorNombre = new Map(cotizaciones.map((c) => [c.nombre, c]));
  comparar('Cantidad de cotizaciones', plan.cotizaciones.length, cotizaciones.length);
  for (const esperado of plan.cotizaciones) {
    const obtenido = cotizacionPorNombre.get(esperado.nombre);
    if (obtenido === undefined) {
      diferencias.push(`Cotizacion "${esperado.nombre}" (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    const etiqueta = `Cotizacion "${esperado.nombre}"`;
    comparar(`${etiqueta}.area`, esperado.area, obtenido.area);
    comparar(`${etiqueta}.subarea`, esperado.subarea, obtenido.subarea);
    compararNumero(`${etiqueta}.horasTotales`, esperado.horasTotales, obtenido.horasTotales);
    comparar(`${etiqueta}.fechaInicio`, esperado.fechaInicio, obtenido.fechaInicio);
    comparar(`${etiqueta}.fechaDeadline`, esperado.fechaDeadline, obtenido.fechaDeadline);
    comparar(`${etiqueta}.pesoPrioridad`, esperado.pesoPrioridad, obtenido.pesoPrioridad);
    comparar(`${etiqueta}.estado`, esperado.estado, obtenido.estado);
    // La probabilidad de ingreso no viene en el Excel: debe quedar vacia (seccion 15).
    comparar(`${etiqueta}.probabilidadIngreso`, null, obtenido.probabilidadIngreso);
  }

  // -------------------------------------------------------------- asignaciones
  const asignaciones = cargarAsignacionesConfirmadas(db);
  const derivadas = idsAsignacionesConFechaDerivada(db);
  const idProyectoANombre = new Map(proyectos.map((p) => [p.id, p.nombre]));
  const asignacionPorClave = new Map(
    asignaciones.map((a) => [
      `${idANombre.get(a.colaboradorId) ?? ''}|${idProyectoANombre.get(a.proyectoId ?? '') ?? ''}|${a.fechaDesde}`,
      a,
    ]),
  );
  comparar('Cantidad de asignaciones', plan.asignaciones.length, asignaciones.length);
  for (const esperado of plan.asignaciones) {
    const clave = `${esperado.nombrePersona}|${esperado.nombreProyecto}|${esperado.fechaDesde}`;
    const obtenido = asignacionPorClave.get(clave);
    if (obtenido === undefined) {
      diferencias.push(`Asignacion ${clave} (fila ${esperado.fila}) no esta en la base.`);
      continue;
    }
    const etiqueta = `Asignacion fila ${esperado.fila}`;
    comparar(`${etiqueta}.fechaHasta`, esperado.fechaHasta, obtenido.fechaHasta);
    comparar(`${etiqueta}.pesoDedicacion`, esperado.pesoDedicacion, obtenido.pesoDedicacion);
    comparar(`${etiqueta}.modo`, 'porcentaje', obtenido.modo);
    comparar(`${etiqueta}.fechaDerivada`, esperado.fechaDerivada, derivadas.has(obtenido.id));
  }

  // ---------------------------------------------------------------- parametros
  const parametros = cargarParametros(db);
  const esperadoPorClave = new Map(plan.parametros.map((p) => [p.clave, p.valor]));
  compararNumero('Parametro eficiencia_base', esperadoPorClave.get('eficiencia_base') ?? -1, parametros.eficienciaBase);
  compararNumero('Parametro horizonte_semanas', esperadoPorClave.get('horizonte_semanas') ?? -1, parametros.horizonteSemanas);
  compararNumero(
    'Parametro punto_equilibrio_porcentaje',
    esperadoPorClave.get('punto_equilibrio_porcentaje') ?? -1,
    parametros.puntoEquilibrioPorcentaje,
  );
  compararNumero('Parametro jornada_estandar_semanal', esperadoPorClave.get('jornada_estandar_semanal') ?? -1, parametros.jornadaEstandarSemanal);
  compararNumero('Parametro k_estacional', esperadoPorClave.get('k_estacional') ?? -1, parametros.kEstacional);

  // ------------------------------------------------------------------- informe
  const raya = '='.repeat(78);
  console.log(raya);
  console.log('VERIFICACION DE LA IMPORTACION (Excel vs. base de datos)');
  console.log(raya);
  console.log(`Excel: ${ruta}`);
  console.log(`Base:  ${rutaBase}`);
  console.log('');
  console.log(`  colaboradores          ${String(colaboradores.length).padStart(5)}`);
  console.log(`  ausencias              ${String(ausencias.length).padStart(5)}`);
  console.log(`  excepciones semanales  ${String(excepciones.length).padStart(5)}`);
  console.log(`  proyectos              ${String(proyectos.length).padStart(5)}`);
  console.log(`  cotizaciones           ${String(cotizaciones.length).padStart(5)}`);
  console.log(`  asignaciones           ${String(asignaciones.length).padStart(5)} (${derivadas.size} con fecha derivada)`);
  console.log('');
  console.log(`  eficiencia base           ${parametros.eficienciaBase}`);
  console.log(`  punto de equilibrio       ${parametros.puntoEquilibrioPorcentaje} % de la capacidad de cada semana`);
  console.log(`  horizonte                 ${parametros.horizonteSemanas} semanas`);
  console.log(`  jornada estandar          ${parametros.jornadaEstandarSemanal} h/semana`);
  console.log(`  k estacional              ${parametros.kEstacional} semanas`);
  console.log('');

  if (diferencias.length === 0) {
    console.log(raya);
    console.log('SIN DIFERENCIAS: todos los campos de la base coinciden con el Excel.');
    console.log(raya);
    process.exit(0);
  }

  console.log(raya);
  console.log(`${diferencias.length} DIFERENCIA(S) ENCONTRADA(S):`);
  console.log(raya);
  for (const d of diferencias.slice(0, 60)) console.log(`  - ${d}`);
  if (diferencias.length > 60) console.log(`  ... y ${diferencias.length - 60} mas`);
  process.exit(3);
} finally {
  db.close();
}
