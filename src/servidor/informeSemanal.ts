/**
 * Informe de toda la app (Tablero + Datos + cambios significativos), independiente del
 * formato de salida. Solo LEE: no recalcula nada, toma lo que ya produce el motor único
 * y las capas de vistas (sección 24.5). Los formatos (PDF / Excel) viven en
 * `informeFormatos.ts`.
 */

import { diferenciaEnDias, trimestreDe } from '../motor/calendario';
import { calcularConCotizaciones, type ResultadoMotor } from '../motor/motor';
import type { SemanaISO } from '../motor/tipos';
import {
  detalleProyectos,
  FILTRO_VACIO,
  resumenSemanal,
  resumenTrimestral,
  type EstadoItemVista,
} from '../motor/vistas';
import {
  listarAsignaciones,
  listarColaboradores,
  listarCotizaciones,
  listarProyectos,
} from './crud';
import type { BaseDatos } from './db';
import { cargarDatosModelo, cargarParametros } from './repositorio';
import {
  COLORES,
  graficoBarrasApiladas,
  graficoBarrasAgrupadas,
  graficoBarrasVerticales,
  type GraficoInforme,
} from './informeGraficos';

// ---------------------------------------------------------------------------
// Umbrales de "cambio significativo" (definidos por el usuario)
// ---------------------------------------------------------------------------

export const UMBRAL_EFICIENCIA_PUNTOS = 10;
export const UMBRAL_FECHA_FIN_DIAS = 14;
export const UMBRAL_OCUPACION_AREA_PUNTOS = 10;

// ---------------------------------------------------------------------------
// Estructura del informe
// ---------------------------------------------------------------------------

export type Celda = string | number | null;

export interface TablaInforme {
  titulo: string;
  nota?: string;
  columnas: string[];
  filas: Celda[][];
}

export interface Informe {
  titulo: string;
  /** Fecha (local) en que se arma el informe. */
  hoy: string;
  /** Fecha de la foto contra la que se compararon los cambios; `null` si es el primero. */
  comparadoCon: string | null;
  secciones: TablaInforme[];
  /** Graficos del Tablero (se dibujan al armar cada formato). */
  graficos: GraficoInforme[];
  /** Foto de los indicadores de este informe (la que se guarda para la semana siguiente). */
  foto: FotoInforme;
}

const SEMANAS_ATRAS_EN_GRAFICO = 4;
const SEMANAS_ADELANTE_EN_GRAFICO = 26;
const MAXIMO_DE_PROYECTOS_EN_GRAFICO = 15;

export interface FotoProyecto {
  nombre: string;
  estado: EstadoItemVista;
  horasPresupuestadas: number | null;
  horasEstimadas: number;
  fechaFinEstimada: SemanaISO | null;
  eficiencia: number | null;
}

export interface FotoInforme {
  fecha: string;
  proyectos: Record<string, FotoProyecto>;
  /** Ocupacion (%) de cada area en todo el horizonte calculado. */
  ocupacionPorArea: Record<string, number>;
}

export interface CambioSignificativo {
  tipo: 'proyecto nuevo' | 'proyecto terminado' | 'proyecto pausado' | 'eficiencia' | 'fecha de fin' | 'ocupacion de area';
  referencia: string;
  detalle: string;
}

// ---------------------------------------------------------------------------
// Utilidades de formato (texto legible, no numeros crudos)
// ---------------------------------------------------------------------------

export function fechaLegible(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m === null ? iso : `${m[3]}/${m[2]}/${m[1]}`;
}

function redondear(n: number | null, decimales = 1): number | null {
  if (n === null) return null;
  const f = 10 ** decimales;
  return Math.round(n * f) / f;
}

function numeroTexto(n: number, decimales = 1): string {
  return n.toLocaleString('es-AR', { maximumFractionDigits: decimales });
}

// ---------------------------------------------------------------------------
// Foto y comparacion
// ---------------------------------------------------------------------------

export function tomarFoto(db: BaseDatos, hoy: string): FotoInforme {
  const datos = cargarDatosModelo(db);
  const r = calcularConCotizaciones(datos, [], { hoy });
  const objetivo = datos.parametros.objetivoOcupacion;

  const proyectos: Record<string, FotoProyecto> = {};
  for (const f of detalleProyectos(r, FILTRO_VACIO)) {
    proyectos[f.id] = {
      nombre: f.nombre,
      estado: f.estado,
      horasPresupuestadas: f.horasPresupuestadas,
      horasEstimadas: f.horasFinalesEstimadas ?? f.horasTotales,
      fechaFinEstimada: f.fechaFinEstimada,
      eficiencia: f.eficiencia,
    };
  }

  const ocupacionPorArea: Record<string, number> = {};
  const areas = new Set(r.colaboradores.map((c) => c.area));
  for (const area of [...areas].sort((a, b) => a.localeCompare(b, 'es'))) {
    const kpis = resumenSemanal(r, { ...FILTRO_VACIO, areas: [area] }, objetivo).kpis;
    ocupacionPorArea[area] = kpis.porcentajeOcupacion;
  }

  return { fecha: hoy, proyectos, ocupacionPorArea };
}

/**
 * Compara dos fotos y lista lo que cruza los umbrales. Pura (sin base ni reloj), para
 * poder probarla con numeros chicos.
 */
export function compararFotos(anterior: FotoInforme, actual: FotoInforme): CambioSignificativo[] {
  const cambios: CambioSignificativo[] = [];

  for (const [id, p] of Object.entries(actual.proyectos)) {
    const antes = anterior.proyectos[id];
    if (antes === undefined) {
      cambios.push({ tipo: 'proyecto nuevo', referencia: p.nombre, detalle: `Proyecto nuevo (${p.estado}).` });
      continue;
    }

    if (antes.estado !== 'terminado' && p.estado === 'terminado') {
      cambios.push({ tipo: 'proyecto terminado', referencia: p.nombre, detalle: 'El proyecto se termino.' });
    }
    if (antes.estado !== 'pausado' && p.estado === 'pausado') {
      cambios.push({ tipo: 'proyecto pausado', referencia: p.nombre, detalle: 'El proyecto se pauso.' });
    }

    if (antes.eficiencia !== null && p.eficiencia !== null) {
      const d = p.eficiencia - antes.eficiencia;
      if (Math.abs(d) >= UMBRAL_EFICIENCIA_PUNTOS) {
        cambios.push({
          tipo: 'eficiencia',
          referencia: p.nombre,
          detalle:
            `Eficiencia ${numeroTexto(antes.eficiencia)} % -> ${numeroTexto(p.eficiencia)} % ` +
            `(${d > 0 ? '+' : ''}${numeroTexto(d)} puntos).`,
        });
      }
    }

    if (antes.fechaFinEstimada !== p.fechaFinEstimada) {
      if (antes.fechaFinEstimada !== null && p.fechaFinEstimada !== null) {
        const dias = diferenciaEnDias(antes.fechaFinEstimada, p.fechaFinEstimada);
        if (Math.abs(dias) >= UMBRAL_FECHA_FIN_DIAS) {
          cambios.push({
            tipo: 'fecha de fin',
            referencia: p.nombre,
            detalle:
              `Fecha estimada de fin ${fechaLegible(antes.fechaFinEstimada)} -> ${fechaLegible(p.fechaFinEstimada)} ` +
              `(${dias > 0 ? 'se atrasa' : 'se adelanta'} ${Math.abs(dias)} dias).`,
          });
        }
      } else {
        const antesTxt = antes.fechaFinEstimada === null ? 'no tiene capacidad suficiente' : fechaLegible(antes.fechaFinEstimada);
        const ahoraTxt = p.fechaFinEstimada === null ? 'no tiene capacidad suficiente' : fechaLegible(p.fechaFinEstimada);
        cambios.push({
          tipo: 'fecha de fin',
          referencia: p.nombre,
          detalle: `Fecha estimada de fin: ${antesTxt} -> ${ahoraTxt}.`,
        });
      }
    }
  }

  for (const [area, ocupacion] of Object.entries(actual.ocupacionPorArea)) {
    const antes = anterior.ocupacionPorArea[area];
    if (antes === undefined) continue;
    const d = ocupacion - antes;
    if (Math.abs(d) >= UMBRAL_OCUPACION_AREA_PUNTOS) {
      cambios.push({
        tipo: 'ocupacion de area',
        referencia: area,
        detalle: `Ocupacion ${numeroTexto(antes)} % -> ${numeroTexto(ocupacion)} % (${d > 0 ? '+' : ''}${numeroTexto(d)} puntos).`,
      });
    }
  }

  return cambios;
}

// ---------------------------------------------------------------------------
// Ocupacion de cada area en cada mes del trimestre fiscal en curso
// ---------------------------------------------------------------------------

const NOMBRES_DE_MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** Mes (0 = enero) con el que arranca cada trimestre fiscal: set, dic, mar, jun. */
const MES_DE_INICIO_POR_TRIMESTRE = [8, 11, 2, 5];

export interface OcupacionMensualDeArea {
  area: string;
  /** % de ocupacion de cada uno de los 3 meses del trimestre; `null` si el area no tiene semanas ese mes. */
  porMes: Array<number | null>;
  /** % de ocupacion de todo el trimestre. */
  trimestre: number | null;
}

export interface OcupacionMensualPorArea {
  /** Clave del trimestre fiscal en curso, ej. "2026-Q1". */
  trimestre: string;
  /** Nombres de los 3 meses, en orden fiscal (ej. Sep, Oct, Nov). */
  meses: string[];
  areas: OcupacionMensualDeArea[];
}

/**
 * Ocupacion (horas ocupadas sobre capacidad) de cada area en cada mes del trimestre fiscal
 * en curso, mas el total del trimestre. Cada semana cuenta en el trimestre y en el mes de su
 * lunes, igual que el resumen trimestral del Tablero. Solo suma lo que ya calculo el motor.
 */
export function ocupacionPorAreaYMes(r: ResultadoMotor, objetivoOcupacion: number): OcupacionMensualPorArea {
  const actual = trimestreDe(r.semanaActual);
  const mesInicio = MES_DE_INICIO_POR_TRIMESTRE[actual.numero - 1]!;
  const mesesDelTrimestre = [0, 1, 2].map((k) => (mesInicio + k) % 12);
  const areas = [...new Set(r.colaboradores.map((c) => c.area))].sort((a, b) => a.localeCompare(b, 'es'));

  const porcentaje = (ocupadas: number, capacidad: number): number | null =>
    capacidad > 0 ? (ocupadas / capacidad) * 100 : null;

  return {
    trimestre: actual.clave,
    meses: mesesDelTrimestre.map((m) => NOMBRES_DE_MES[m]!),
    areas: areas.map((area) => {
      const semanas = resumenSemanal(r, { ...FILTRO_VACIO, areas: [area] }, objetivoOcupacion).semanas.filter(
        (s) => trimestreDe(s.semana).clave === actual.clave,
      );
      const acumulado = mesesDelTrimestre.map(() => ({ ocupadas: 0, capacidad: 0 }));
      let ocupadasTotal = 0;
      let capacidadTotal = 0;
      for (const s of semanas) {
        const indice = mesesDelTrimestre.indexOf(Number(s.semana.slice(5, 7)) - 1);
        if (indice >= 0) {
          acumulado[indice]!.ocupadas += s.horasOcupadas;
          acumulado[indice]!.capacidad += s.capacidadTotal;
        }
        ocupadasTotal += s.horasOcupadas;
        capacidadTotal += s.capacidadTotal;
      }
      return {
        area,
        porMes: acumulado.map((a) => porcentaje(a.ocupadas, a.capacidad)),
        trimestre: porcentaje(ocupadasTotal, capacidadTotal),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Armado del informe
// ---------------------------------------------------------------------------

export function armarInforme(
  db: BaseDatos,
  hoy: string,
  fotoAnterior: FotoInforme | null,
): Informe {
  const datos = cargarDatosModelo(db);
  const r = calcularConCotizaciones(datos, [], { hoy });
  const parametros = cargarParametros(db);

  const secciones: TablaInforme[] = [];

  // ------------------------------------------------ cambios significativos
  const foto = tomarFoto(db, hoy);
  if (fotoAnterior === null) {
    secciones.push({
      titulo: 'Cambios significativos',
      nota: 'Es el primer informe guardado: todavia no hay una semana anterior con la que comparar.',
      columnas: ['Tipo', 'Referencia', 'Detalle'],
      filas: [],
    });
  } else {
    const cambios = compararFotos(fotoAnterior, foto);
    secciones.push({
      titulo: 'Cambios significativos',
      nota:
        `Comparado con el informe del ${fechaLegible(fotoAnterior.fecha)}. Se marcan: eficiencia de un proyecto +/- ` +
        `${UMBRAL_EFICIENCIA_PUNTOS} puntos, fecha estimada de fin +/- ` +
        `${UMBRAL_FECHA_FIN_DIAS} dias, ocupacion de un area +/- ${UMBRAL_OCUPACION_AREA_PUNTOS} puntos, y proyectos ` +
        'nuevos, pausados o terminados.' +
        (cambios.length === 0 ? ' No hubo cambios que cumplan esos criterios.' : ''),
      columnas: ['Tipo', 'Referencia', 'Detalle'],
      filas: cambios.map((c) => [c.tipo, c.referencia, c.detalle]),
    });
  }

  // ------------------------------------------------------ resumen semanal
  const semanal = resumenSemanal(r, FILTRO_VACIO, parametros.objetivoOcupacion);
  secciones.push({
    titulo: 'Tablero - Resumen semanal',
    nota:
      `Ocupacion del periodo ${numeroTexto(semanal.kpis.porcentajeOcupacion)} %; horas por vender ` +
      `${numeroTexto(semanal.kpis.horasPorVender, 0)} h; ${semanal.kpis.semanasBajoObjetivo} de ` +
      `${semanal.kpis.semanasConsideradas} semanas bajo el objetivo de ${numeroTexto(semanal.objetivoOcupacion * 100, 1)} % de la capacidad base.`,
    columnas: ['Semana', 'Capacidad (h)', 'Ocupadas (h)', 'Libres (h)', '% ocupacion', 'Objetivo (h)', 'Falta p/ objetivo (h)'],
    filas: semanal.semanas.map((s) => [
      fechaLegible(s.semana) + (s.esSemanaActual ? ' (actual)' : ''),
      redondear(s.capacidadTotal),
      redondear(s.horasOcupadas),
      redondear(s.horasLibres),
      redondear(s.capacidadTotal <= 0 ? 0 : (s.horasOcupadas / s.capacidadTotal) * 100),
      redondear(s.objetivoHoras),
      redondear(s.horasFaltantesParaObjetivo),
    ]),
  });

  // ------------------------------------------------- detalle por proyecto
  const detalle = detalleProyectos(r, FILTRO_VACIO);
  secciones.push({
    titulo: 'Tablero - Detalle por proyecto',
    columnas: [
      'N° presupuesto',
      'Proyecto',
      'Cliente',
      'Area',
      'Estado',
      'Hs presupuestadas',
      'Hs consumidas',
      '% avance',
      'Hs estimadas',
      'Eficiencia %',
      'Inicio',
      'Fecha limite',
      'Fin estimado',
      'Cumple',
      'Facturacion %',
    ],
    filas: detalle.map((f) => [
      f.numeroPresupuesto,
      f.nombre,
      f.cliente,
      f.areas.map((a) => a.area + (a.subarea !== null ? ` / ${a.subarea}` : '')).join(', '),
      f.estado,
      redondear(f.horasPresupuestadas),
      redondear(f.horasConsumidas),
      redondear(f.porcentajeAvance),
      redondear(f.horasFinalesEstimadas),
      redondear(f.eficiencia),
      fechaLegible(f.fechaInicio),
      fechaLegible(f.fechaDeadline),
      f.fechaFinEstimada === null ? 'no llega' : fechaLegible(f.fechaFinEstimada),
      f.cumpleDeadline === null ? '' : f.cumpleDeadline ? 'si' : 'no',
      redondear(f.porcentajeFacturacion),
    ]),
  });

  // ---------------------------------------------------- resumen trimestral
  const trimestral = resumenTrimestral(r, FILTRO_VACIO, parametros.objetivoOcupacion);
  secciones.push({
    titulo: 'Tablero - Resumen trimestral',
    nota: `Objetivo: ${numeroTexto(trimestral.objetivoOcupacion * 100, 1)} % de la capacidad base. Trimestres fiscales (Q1 = set-oct-nov).`,
    columnas: ['Trimestre', 'Capacidad (h)', 'Ocupadas (h)', 'Libres (h)', '% ocupacion', 'Objetivo (h)', 'Semanas'],
    filas: trimestral.trimestres.map((t) => [
      t.clave + (t.esActual ? ' (actual)' : ''),
      redondear(t.capacidadTotal),
      redondear(t.horasOcupadas),
      redondear(t.horasLibres),
      redondear(t.capacidadTotal <= 0 ? 0 : (t.horasOcupadas / t.capacidadTotal) * 100),
      redondear(t.objetivoHoras),
      t.semanas,
    ]),
  });

  // ------------------------------------- ocupacion por area y mes del trimestre
  const porAreaYMes = ocupacionPorAreaYMes(r, parametros.objetivoOcupacion);
  secciones.push({
    titulo: 'Tablero - Ocupacion area y mes',
    nota: `Trimestre fiscal en curso (${porAreaYMes.trimestre}). Ocupacion = horas ocupadas sobre capacidad de cada area; cada semana cuenta en el mes de su lunes.`,
    columnas: ['Area', ...porAreaYMes.meses.map((m) => `${m} (%)`), 'Trimestre (%)'],
    filas: porAreaYMes.areas.map((a) => [a.area, ...a.porMes.map((v) => redondear(v)), redondear(a.trimestre)]),
  });

  // ------------------------------------------------------- tablas de Datos
  secciones.push({
    titulo: 'Datos - Proyectos',
    columnas: ['N° presupuesto', 'Proyecto', 'Cliente', 'Area', 'Hs presupuestadas', 'Inicio', 'Fecha limite', 'Fin real', 'Prioridad', 'Asignaciones'],
    filas: listarProyectos(db).map((p) => [
      p.numeroPresupuesto,
      p.nombre,
      p.cliente,
      p.areas
        .map((a) => a.area + (a.subarea !== null ? ` / ${a.subarea}` : '') + (p.areas.length >= 2 ? ` (${a.horas} h)` : ''))
        .join(', '),
      p.horasPresupuestadas,
      fechaLegible(p.fechaInicio),
      fechaLegible(p.fechaDeadline),
      fechaLegible(p.fechaFinReal),
      p.pesoPrioridad,
      p.asignaciones,
    ]),
  });

  secciones.push({
    titulo: 'Datos - Asignaciones',
    columnas: ['Colaborador', 'Area', 'Asignada a', 'Tipo', 'Representa', 'Desde', 'Hasta', 'Dedicacion'],
    filas: listarAsignaciones(db).map((a) => [
      a.colaborador,
      a.area + (a.subarea !== null ? ` / ${a.subarea}` : ''),
      a.destino,
      a.tipoDestino,
      a.areaRepresentada === null ? '' : a.areaRepresentada + (a.subareaRepresentada !== null ? ` / ${a.subareaRepresentada}` : ''),
      fechaLegible(a.fechaDesde),
      fechaLegible(a.fechaHasta),
      (a.modo === 'porcentaje'
        ? a.pesoDedicacion === null
          ? 'exclusiva (vacio)'
          : `${numeroTexto(a.pesoDedicacion * 100)} %${a.porcentajeSobre === 'proyecto' ? ' del proyecto' : ''}`
        : `${numeroTexto(a.horasAsignadas ?? 0)} h`) +
        (a.topePorcentajeProyecto !== null
          ? ` + ${numeroTexto(a.topePorcentajeProyecto * 100)} % del proyecto`
          : a.topeHorasProyecto !== null
            ? ` + ${numeroTexto(a.topeHorasProyecto)} h del proyecto`
            : ''),
    ]),
  });

  secciones.push({
    titulo: 'Datos - Cotizaciones',
    columnas: ['ID HubSpot', 'N° presupuesto', 'Cotizacion', 'Cliente', 'Area', 'Hs potenciales', 'Inicio estimado', 'Fecha cotizada', 'Estado', 'Recursos'],
    filas: listarCotizaciones(db).map((c) => [
      c.idHubspot,
      c.numeroPresupuesto,
      c.nombre,
      c.cliente,
      c.areas
        .map((a) => a.area + (a.subarea !== null ? ` / ${a.subarea}` : '') + (c.areas.length >= 2 ? ` (${a.horas} h)` : ''))
        .join(', '),
      c.horasTotales,
      fechaLegible(c.fechaInicio),
      fechaLegible(c.fechaCotizada),
      c.estado,
      c.asignaciones,
    ]),
  });

  secciones.push({
    titulo: 'Datos - Colaboradores',
    columnas: ['Colaborador', 'Area', 'Horas por semana', 'Alta', 'Baja', 'Asignaciones'],
    filas: listarColaboradores(db).map((c) => [
      c.nombre,
      c.area + (c.subarea !== null ? ` / ${c.subarea}` : ''),
      c.horasPorSemana,
      fechaLegible(c.fechaAlta),
      fechaLegible(c.fechaBaja),
      c.asignaciones,
    ]),
  });

  // ----------------------------------------------------------------- graficos
  const graficos: GraficoInforme[] = [];
  /** Horas ocupadas y libres por semana (con el objetivo), de toda la empresa o de un area. */
  const graficoSemanal = (titulo: string, resumen: typeof semanal): GraficoInforme | null => {
    const indiceActual = Math.max(0, resumen.semanas.findIndex((s) => s.esSemanaActual));
    const ventana = resumen.semanas.slice(
      Math.max(0, indiceActual - SEMANAS_ATRAS_EN_GRAFICO),
      indiceActual + SEMANAS_ADELANTE_EN_GRAFICO + 1,
    );
    if (ventana.length === 0) return null;
    return graficoBarrasApiladas({
      titulo: `${titulo} (desde ${fechaLegible(ventana[0]!.semana)})`,
      categorias: ventana.map((s) => fechaLegible(s.semana).slice(0, 5)),
      series: [
        { nombre: 'Horas ocupadas', color: COLORES.ocupado, valores: ventana.map((s) => s.horasOcupadas) },
        { nombre: 'Horas libres', color: COLORES.libre, valores: ventana.map((s) => s.horasLibres) },
      ],
      linea: { nombre: 'Objetivo semanal', color: COLORES.objetivo, valores: ventana.map((s) => s.objetivoHoras) },
      unidad: 'horas',
    });
  };
  const semanalGeneral = graficoSemanal('Horas ocupadas y libres por semana', semanal);
  if (semanalGeneral !== null) graficos.push(semanalGeneral);
  for (const { area } of porAreaYMes.areas) {
    const deLaArea = graficoSemanal(
      `Horas ocupadas y libres por semana - ${area}`,
      resumenSemanal(r, { ...FILTRO_VACIO, areas: [area] }, parametros.objetivoOcupacion),
    );
    if (deLaArea !== null) graficos.push(deLaArea);
  }
  if (trimestral.trimestres.length > 0) {
    graficos.push(
      graficoBarrasApiladas({
        titulo: 'Horas ocupadas y libres por trimestre',
        categorias: trimestral.trimestres.map((t) => t.clave),
        series: [
          { nombre: 'Horas ocupadas', color: COLORES.ocupado, valores: trimestral.trimestres.map((t) => t.horasOcupadas) },
          { nombre: 'Horas libres', color: COLORES.libre, valores: trimestral.trimestres.map((t) => t.horasLibres) },
        ],
        linea: { nombre: 'Objetivo trimestral', color: COLORES.objetivo, valores: trimestral.trimestres.map((t) => t.objetivoHoras) },
        unidad: 'horas',
        etiquetaCada: 1,
      }),
    );
  }
  if (porAreaYMes.areas.length > 0) {
    graficos.push(
      graficoBarrasAgrupadas({
        titulo: `Ocupacion por area - trimestre ${porAreaYMes.trimestre}, por mes`,
        categorias: porAreaYMes.areas.map((a) => a.area),
        series: [
          ...porAreaYMes.meses.map((mes, i) => ({
            nombre: mes,
            color: ['#7fb0d4', '#4f8fbd', '#2f6f9f'][i]!,
            valores: porAreaYMes.areas.map((a) => a.porMes[i] ?? 0),
          })),
          { nombre: 'Trimestre', color: '#1c2f44', valores: porAreaYMes.areas.map((a) => a.trimestre ?? 0) },
        ],
        sufijo: ' %',
      }),
    );
  }
  const conEficiencia = detalle
    .filter((f) => f.eficiencia !== null)
    .sort((a, b) => a.eficiencia! - b.eficiencia!)
    .slice(0, MAXIMO_DE_PROYECTOS_EN_GRAFICO);
  if (conEficiencia.length > 0) {
    graficos.push(
      graficoBarrasVerticales({
        titulo: `Eficiencia por proyecto (los ${conEficiencia.length} mas bajos)`,
        barras: conEficiencia.map((f) => ({
          etiqueta: f.nombre,
          valor: f.eficiencia!,
          color: f.eficiencia! < 100 ? COLORES.mal : COLORES.bien,
        })),
        referencia: { valor: 100, etiqueta: '100 %' },
        sufijo: ' %',
      }),
    );
  }

  return {
    titulo: 'Analisis de Capacidad - Informe semanal',
    hoy,
    comparadoCon: fotoAnterior?.fecha ?? null,
    secciones,
    graficos,
    foto,
  };
}
