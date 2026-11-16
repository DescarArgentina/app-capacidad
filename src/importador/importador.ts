/**
 * Importación del Excel de origen al modelo (sección 22).
 *
 * Funciona en dos fases, para no aplicar nada en silencio:
 *  1. `analizarImportacion` lee el archivo, propone la separación Área/Subárea, arma
 *     los registros y junta TODOS los problemas encontrados. No escribe nada.
 *  2. `aplicarImportacion` recién entonces escribe en la base, y solo si no hay errores.
 *
 * Aplica las mismas validaciones que el resto del sistema (sección 24.6): horas y fechas
 * de los feriados y las reglas de asignación (baja del colaborador, topes de horas y la
 * sobreasignación de la sección 7.1), que son las mismas funciones del motor que usa el panel.
 */

import { diaDeSemanaISO, diferenciaEnDias, lunesDe } from '../motor/calendario';
import { validarContraFechaDeBaja, validarHorasPositivas, validarRangoDeParametro } from '../motor/reglas';
import type { ISODate } from '../motor/tipos';
import { abrirBase, USUARIO_IMPORTACION } from '../servidor/db';
import { escribirPlan } from './aplicar';
import { problemasDeAsignaciones } from './validarAsignaciones';
import {
  celdaVacia,
  fechaDeCelda,
  leerPlanilla,
  numeroDeCelda,
  textoDeCelda,
  type FilaPlanilla,
  type Planilla,
} from './planilla';

// ---------------------------------------------------------------------------
// Resultado del análisis
// ---------------------------------------------------------------------------

export type Gravedad = 'error' | 'aviso';

export interface Problema {
  gravedad: Gravedad;
  hoja: string;
  /** `null` cuando el problema no es de una fila puntual. */
  fila: number | null;
  campo: string | null;
  mensaje: string;
}

/** Propuesta de separación del texto del campo `Area` (sección 22, nota de separación). */
export interface SeparacionArea {
  textoOriginal: string;
  area: string;
  subarea: string | null;
  /** Cantidad de filas del archivo que usan este texto. */
  ocurrencias: number;
  hojas: string[];
}

export interface ColaboradorImportado {
  nombre: string;
  area: string;
  subarea: string | null;
  horasPorSemana: number;
  fechaAlta: ISODate;
  fechaBaja: ISODate | null;
  fila: number;
}

export interface AusenciaImportada {
  nombrePersona: string;
  semana: ISODate;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
  fila: number;
}

export interface ExcepcionImportada {
  semana: ISODate;
  motivo: string;
  horasADescontar: number;
  fila: number;
}

export interface ProyectoImportado {
  nombre: string;
  area: string;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  fechaFinReal: ISODate | null;
  pesoPrioridad: number | null;
  observaciones: string | null;
  fila: number;
}

export interface CotizacionImportada {
  nombre: string;
  area: string;
  subarea: string | null;
  horasTotales: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  pesoPrioridad: number | null;
  estado: string;
  fila: number;
}

export interface AsignacionImportada {
  nombrePersona: string;
  nombreProyecto: string;
  fechaDesde: ISODate;
  fechaHasta: ISODate | null;
  /** Escala 0 a 1 (D18). `null` = dedicación exclusiva, a completar por el usuario. */
  pesoDedicacion: number | null;
  /** `true` si `Fecha_Desde` no venía en el origen y se tomó del proyecto (D19). */
  fechaDerivada: boolean;
  fila: number;
}

export interface ParametroImportado {
  clave: string;
  valor: number;
  descripcion: string | null;
}

export interface PlanImportacion {
  ruta: string;
  hojasEncontradas: string[];
  separaciones: SeparacionArea[];
  colaboradores: ColaboradorImportado[];
  ausencias: AusenciaImportada[];
  excepciones: ExcepcionImportada[];
  proyectos: ProyectoImportado[];
  cotizaciones: CotizacionImportada[];
  asignaciones: AsignacionImportada[];
  parametros: ParametroImportado[];
  problemas: Problema[];
}

/** Estado con el que entran las cotizaciones importadas: el Excel no trae columna de estado. */
export const ESTADO_COTIZACION_POR_OMISION = 'Activo';

/** Hoja de documentación del archivo de origen: no se importa. */
const HOJAS_IGNORADAS = new Set(['INSTRUCTIVO']);

// ---------------------------------------------------------------------------
// Separación Área / Subárea
// ---------------------------------------------------------------------------

const SEPARADOR_AREA = ' - ';

export function separarArea(texto: string): { area: string; subarea: string | null } {
  const limpio = texto.trim();
  const posicion = limpio.indexOf(SEPARADOR_AREA);
  if (posicion === -1) return { area: limpio, subarea: null };
  const area = limpio.slice(0, posicion).trim();
  const subarea = limpio.slice(posicion + SEPARADOR_AREA.length).trim();
  if (area === '' || subarea === '') return { area: limpio, subarea: null };
  return { area, subarea };
}

// ---------------------------------------------------------------------------
// Análisis
// ---------------------------------------------------------------------------

export async function analizarImportacion(ruta: string): Promise<PlanImportacion> {
  const planilla = await leerPlanilla(ruta);
  const problemas: Problema[] = [];

  const plan: PlanImportacion = {
    ruta,
    hojasEncontradas: [...planilla.keys()],
    separaciones: recolectarSeparaciones(planilla),
    colaboradores: [],
    ausencias: [],
    excepciones: [],
    proyectos: [],
    cotizaciones: [],
    asignaciones: [],
    parametros: [],
    problemas,
  };

  for (const nombreHoja of planilla.keys()) {
    if (HOJAS_IGNORADAS.has(nombreHoja)) continue;
    const esperada = ['Colaboradores', 'Ausencias', 'Excepciones_Semanales', 'Proyectos', 'Proyectos_Cotizacion', 'Asignaciones_Proyecto', 'Parametros'];
    if (!esperada.includes(nombreHoja)) {
      problemas.push({
        gravedad: 'aviso',
        hoja: nombreHoja,
        fila: null,
        campo: null,
        mensaje: `Hoja no prevista en la seccion 22; no se importa.`,
      });
    }
  }

  plan.colaboradores = mapearColaboradores(planilla, problemas);
  plan.proyectos = mapearProyectos(planilla, problemas);
  plan.cotizaciones = mapearCotizaciones(planilla, problemas);
  plan.excepciones = mapearExcepciones(planilla, problemas);
  plan.ausencias = mapearAusencias(planilla, problemas);
  plan.asignaciones = mapearAsignaciones(planilla, plan.proyectos, problemas);
  plan.parametros = mapearParametros(planilla, problemas);

  validarReferencias(plan, problemas);
  validarAsignacionesContraElMotor(plan, problemas);

  return plan;
}

function recolectarSeparaciones(planilla: Planilla): SeparacionArea[] {
  const mapa = new Map<string, SeparacionArea>();
  for (const hoja of planilla.values()) {
    if (HOJAS_IGNORADAS.has(hoja.nombre)) continue;
    if (!hoja.encabezados.includes('Area')) continue;
    for (const fila of hoja.filas) {
      const texto = textoDeCelda(fila.valores['Area']);
      if (texto === '') continue;
      let entrada = mapa.get(texto);
      if (entrada === undefined) {
        const { area, subarea } = separarArea(texto);
        entrada = { textoOriginal: texto, area, subarea, ocurrencias: 0, hojas: [] };
        mapa.set(texto, entrada);
      }
      entrada.ocurrencias += 1;
      if (!entrada.hojas.includes(hoja.nombre)) entrada.hojas.push(hoja.nombre);
    }
  }
  return [...mapa.values()].sort((a, b) => a.textoOriginal.localeCompare(b.textoOriginal, 'es'));
}

// ---------------------------------------------------------------------------
// Lectores por hoja
// ---------------------------------------------------------------------------

interface LectorContexto {
  hoja: string;
  fila: FilaPlanilla;
  problemas: Problema[];
}

function error(ctx: LectorContexto, campo: string, mensaje: string): void {
  ctx.problemas.push({ gravedad: 'error', hoja: ctx.hoja, fila: ctx.fila.fila, campo, mensaje });
}

function aviso(ctx: LectorContexto, campo: string, mensaje: string): void {
  ctx.problemas.push({ gravedad: 'aviso', hoja: ctx.hoja, fila: ctx.fila.fila, campo, mensaje });
}

function textoObligatorio(ctx: LectorContexto, campo: string): string | null {
  const v = textoDeCelda(ctx.fila.valores[campo]);
  if (v === '') {
    error(ctx, campo, 'Campo obligatorio vacio.');
    return null;
  }
  return v;
}

function fechaObligatoria(ctx: LectorContexto, campo: string): ISODate | null {
  const v = fechaDeCelda(ctx.fila.valores[campo]);
  if (v === undefined) {
    error(ctx, campo, `No se puede interpretar como fecha: "${textoDeCelda(ctx.fila.valores[campo])}".`);
    return null;
  }
  if (v === null) {
    error(ctx, campo, 'Fecha obligatoria vacia.');
    return null;
  }
  return v;
}

function fechaOpcional(ctx: LectorContexto, campo: string): ISODate | null | undefined {
  const v = fechaDeCelda(ctx.fila.valores[campo]);
  if (v === undefined) {
    error(ctx, campo, `No se puede interpretar como fecha: "${textoDeCelda(ctx.fila.valores[campo])}".`);
    return undefined;
  }
  return v;
}

function numeroPositivoObligatorio(ctx: LectorContexto, campo: string): number | null {
  const v = numeroDeCelda(ctx.fila.valores[campo]);
  if (v === undefined) {
    error(ctx, campo, `No se puede interpretar como numero: "${textoDeCelda(ctx.fila.valores[campo])}".`);
    return null;
  }
  if (v === null) {
    error(ctx, campo, 'Valor obligatorio vacio.');
    return null;
  }
  if (v <= 0) {
    error(ctx, campo, `Debe ser mayor que cero (valor recibido: ${v}).`);
    return null;
  }
  return v;
}

function numeroNoNegativoOpcional(ctx: LectorContexto, campo: string): number | null | undefined {
  const v = numeroDeCelda(ctx.fila.valores[campo]);
  if (v === undefined) {
    error(ctx, campo, `No se puede interpretar como numero: "${textoDeCelda(ctx.fila.valores[campo])}".`);
    return undefined;
  }
  if (v !== null && v < 0) {
    error(ctx, campo, `No puede ser negativo (valor recibido: ${v}).`);
    return undefined;
  }
  return v;
}

function hojaDe(planilla: Planilla, nombre: string, problemas: Problema[]) {
  const hoja = planilla.get(nombre);
  if (hoja === undefined) {
    problemas.push({
      gravedad: 'error',
      hoja: nombre,
      fila: null,
      campo: null,
      mensaje: 'Falta la hoja en el archivo.',
    });
  }
  return hoja;
}

function mapearColaboradores(planilla: Planilla, problemas: Problema[]): ColaboradorImportado[] {
  const hoja = hojaDe(planilla, 'Colaboradores', problemas);
  if (hoja === undefined) return [];
  const resultado: ColaboradorImportado[] = [];

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const nombre = textoObligatorio(ctx, 'Nombre_Persona');
    const areaTexto = textoObligatorio(ctx, 'Area');
    const horas = numeroPositivoObligatorio(ctx, 'Horas_Por_Semana');
    const fechaAlta = fechaObligatoria(ctx, 'Fecha_Alta');
    const fechaBaja = fechaOpcional(ctx, 'Fecha_Baja');
    if (nombre === null || areaTexto === null || horas === null || fechaAlta === null || fechaBaja === undefined) {
      continue;
    }
    if (fechaBaja !== null && diferenciaEnDias(fechaAlta, fechaBaja) < 0) {
      error(ctx, 'Fecha_Baja', `Fecha_Baja (${fechaBaja}) es anterior a Fecha_Alta (${fechaAlta}).`);
      continue;
    }
    const { area, subarea } = separarArea(areaTexto);
    resultado.push({ nombre, area, subarea, horasPorSemana: horas, fechaAlta, fechaBaja, fila: fila.fila });
  }
  return resultado;
}

function mapearProyectos(planilla: Planilla, problemas: Problema[]): ProyectoImportado[] {
  const hoja = hojaDe(planilla, 'Proyectos', problemas);
  if (hoja === undefined) return [];
  const resultado: ProyectoImportado[] = [];

  // Columna extra del archivo, no prevista en la seccion 22: se preserva como observacion.
  const columnaAclaracion = hoja.encabezados.find((h) => /^aclaracion/i.test(h));

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const nombre = textoObligatorio(ctx, 'Nombre_Proyecto');
    const areaTexto = textoObligatorio(ctx, 'Area');
    const horas = numeroPositivoObligatorio(ctx, 'Horas_Totales');
    const fechaInicio = fechaObligatoria(ctx, 'Fecha_Inicio');
    const fechaDeadline = fechaOpcional(ctx, 'Fecha_Deadline');
    const fechaFinReal = fechaOpcional(ctx, 'Fecha_Fin_Real');
    const peso = numeroNoNegativoOpcional(ctx, 'Peso_Prioridad');
    if (
      nombre === null || areaTexto === null || horas === null || fechaInicio === null ||
      fechaDeadline === undefined || fechaFinReal === undefined || peso === undefined
    ) {
      continue;
    }
    if (fechaDeadline !== null && diferenciaEnDias(fechaInicio, fechaDeadline) < 0) {
      error(ctx, 'Fecha_Deadline', `Fecha_Deadline (${fechaDeadline}) es anterior a Fecha_Inicio (${fechaInicio}).`);
      continue;
    }
    if (fechaFinReal !== null && diferenciaEnDias(fechaInicio, fechaFinReal) < 0) {
      error(ctx, 'Fecha_Fin_Real', `Fecha_Fin_Real (${fechaFinReal}) es anterior a Fecha_Inicio (${fechaInicio}).`);
      continue;
    }
    if (peso === 0) {
      aviso(ctx, 'Peso_Prioridad', 'Peso_Prioridad en cero: se trata como 1 (peso neutro), segun D11.');
    }
    const { area, subarea } = separarArea(areaTexto);
    const aclaracion = columnaAclaracion === undefined ? '' : textoDeCelda(fila.valores[columnaAclaracion]);
    resultado.push({
      nombre,
      area,
      subarea,
      horasTotales: horas,
      fechaInicio,
      fechaDeadline,
      fechaFinReal,
      pesoPrioridad: peso,
      observaciones: aclaracion === '' ? null : aclaracion,
      fila: fila.fila,
    });
  }
  return resultado;
}

function mapearCotizaciones(planilla: Planilla, problemas: Problema[]): CotizacionImportada[] {
  const hoja = hojaDe(planilla, 'Proyectos_Cotizacion', problemas);
  if (hoja === undefined) return [];
  const resultado: CotizacionImportada[] = [];

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const nombre = textoObligatorio(ctx, 'Nombre_Proyecto');
    const areaTexto = textoObligatorio(ctx, 'Area');
    const horas = numeroPositivoObligatorio(ctx, 'Horas_Totales');
    const fechaInicio = fechaObligatoria(ctx, 'Fecha_Inicio');
    const fechaDeadline = fechaOpcional(ctx, 'Fecha_Deadline');
    const peso = numeroNoNegativoOpcional(ctx, 'Peso_Prioridad');
    if (
      nombre === null || areaTexto === null || horas === null || fechaInicio === null ||
      fechaDeadline === undefined || peso === undefined
    ) {
      continue;
    }
    if (fechaDeadline !== null && diferenciaEnDias(fechaInicio, fechaDeadline) < 0) {
      error(ctx, 'Fecha_Deadline', `Fecha_Deadline (${fechaDeadline}) es anterior a Fecha_Inicio (${fechaInicio}).`);
      continue;
    }
    const { area, subarea } = separarArea(areaTexto);
    resultado.push({
      nombre,
      area,
      subarea,
      horasTotales: horas,
      fechaInicio,
      fechaDeadline,
      pesoPrioridad: peso,
      estado: ESTADO_COTIZACION_POR_OMISION,
      fila: fila.fila,
    });
  }
  return resultado;
}

function mapearExcepciones(planilla: Planilla, problemas: Problema[]): ExcepcionImportada[] {
  const hoja = hojaDe(planilla, 'Excepciones_Semanales', problemas);
  if (hoja === undefined) return [];
  const resultado: ExcepcionImportada[] = [];

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const fecha = fechaObligatoria(ctx, 'Fecha');
    const motivo = textoObligatorio(ctx, 'Motivo');
    const horas = numeroNoNegativoOpcional(ctx, 'Horas_A_Descontar');
    if (fecha === null || motivo === null || horas === undefined) continue;
    if (horas === null) {
      error(ctx, 'Horas_A_Descontar', 'Valor obligatorio vacio.');
      continue;
    }
    // Mismas reglas que el panel (crud.ts): un feriado cae en un dia habil y descuenta horas.
    const finDeSemana = diaDeSemanaISO(fecha) >= 6; // 1 = lunes ... 7 = domingo
    const erroresHoras = validarHorasPositivas(horas, 'Horas_A_Descontar', true);
    if (finDeSemana) {
      error(ctx, 'Fecha', 'La fecha cae sabado o domingo: un feriado tiene que caer en un dia habil.');
    }
    for (const mensaje of erroresHoras) error(ctx, 'Horas_A_Descontar', mensaje);
    if (finDeSemana || erroresHoras.length > 0) continue;
    resultado.push({ semana: lunesDe(fecha), motivo, horasADescontar: horas, fila: fila.fila });
  }
  return resultado;
}

/** Toda columna `Horas_*` que no sea `Horas_Extra_Semana` es un tipo de ausencia (sección 22). */
function tipoDeAusenciaDeColumna(encabezado: string): string | null {
  if (encabezado === 'Horas_Extra_Semana') return null;
  const m = /^Horas_(.+)$/.exec(encabezado);
  if (m === null) return null;
  return m[1]!.toLowerCase();
}

function mapearAusencias(planilla: Planilla, problemas: Problema[]): AusenciaImportada[] {
  const hoja = hojaDe(planilla, 'Ausencias', problemas);
  if (hoja === undefined) return [];
  const resultado: AusenciaImportada[] = [];

  const columnasTipo = hoja.encabezados
    .map((h) => ({ encabezado: h, tipo: tipoDeAusenciaDeColumna(h) }))
    .filter((c): c is { encabezado: string; tipo: string } => c.tipo !== null);

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const fecha = fechaObligatoria(ctx, 'Fecha');
    const nombre = textoObligatorio(ctx, 'Nombre_Persona');
    if (fecha === null || nombre === null) continue;

    const horasPorTipo: Record<string, number> = {};
    let invalida = false;
    for (const { encabezado, tipo } of columnasTipo) {
      const v = numeroNoNegativoOpcional(ctx, encabezado);
      if (v === undefined) {
        invalida = true;
        continue;
      }
      if (v !== null && v > 0) horasPorTipo[tipo] = (horasPorTipo[tipo] ?? 0) + v;
    }
    const extra = numeroNoNegativoOpcional(ctx, 'Horas_Extra_Semana');
    if (extra === undefined) invalida = true;
    if (invalida) continue;

    resultado.push({
      nombrePersona: nombre,
      semana: lunesDe(fecha),
      horasPorTipo,
      horasExtra: extra ?? 0,
      fila: fila.fila,
    });
  }
  return resultado;
}

function mapearAsignaciones(
  planilla: Planilla,
  proyectos: readonly ProyectoImportado[],
  problemas: Problema[],
): AsignacionImportada[] {
  const hoja = hojaDe(planilla, 'Asignaciones_Proyecto', problemas);
  if (hoja === undefined) return [];
  const resultado: AsignacionImportada[] = [];
  const porNombre = new Map(proyectos.map((p) => [p.nombre, p]));

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const nombrePersona = textoObligatorio(ctx, 'Nombre_Persona');
    const nombreProyecto = textoObligatorio(ctx, 'Nombre_Proyecto');
    if (nombrePersona === null || nombreProyecto === null) continue;

    const desdeCargado = fechaOpcional(ctx, 'Fecha_Desde');
    const hasta = fechaOpcional(ctx, 'Fecha_Hasta');
    const peso = numeroNoNegativoOpcional(ctx, 'Peso_Dedicacion');
    if (desdeCargado === undefined || hasta === undefined || peso === undefined) continue;

    // D19: si no viene Fecha_Desde, se toma la Fecha_Inicio del proyecto y se marca.
    let fechaDesde = desdeCargado;
    let fechaDerivada = false;
    if (fechaDesde === null) {
      const proyecto = porNombre.get(nombreProyecto);
      if (proyecto === undefined) {
        error(ctx, 'Fecha_Desde', 'Sin Fecha_Desde y el proyecto no existe, no se puede derivar la fecha.');
        continue;
      }
      fechaDesde = proyecto.fechaInicio;
      fechaDerivada = true;
      aviso(
        ctx,
        'Fecha_Desde',
        `Sin Fecha_Desde en el origen: se toma la Fecha_Inicio del proyecto (${fechaDesde}) y queda marcada para revisar (D19).`,
      );
    }

    if (hasta !== null && diferenciaEnDias(fechaDesde, hasta) < 0) {
      error(ctx, 'Fecha_Hasta', `Fecha_Hasta (${hasta}) es anterior a Fecha_Desde (${fechaDesde}).`);
      continue;
    }
    if (peso !== null && peso > 1) {
      error(
        ctx,
        'Peso_Dedicacion',
        `Peso_Dedicacion ${peso} fuera de la escala 0 a 1 acordada en D18. Un 50 % se carga como 0,5.`,
      );
      continue;
    }

    resultado.push({
      nombrePersona,
      nombreProyecto,
      fechaDesde,
      fechaHasta: hasta,
      pesoDedicacion: peso,
      fechaDerivada,
      fila: fila.fila,
    });
  }
  return resultado;
}

/** Traduce las claves del Excel a las claves internas de Parámetros. */
const CLAVES_PARAMETRO: Record<string, string> = {
  // Las horas del punto de equilibrio del Excel son directamente el objetivo de horas
  // ocupadas por semana del modelo (D22).
  punto_de_equilibrio_horas: 'objetivo_horas_semana',
  eficiencia_inicial: 'eficiencia_base',
};

/** Parametros que un Excel viejo puede traer y que el modelo ya no usa: se avisa y no se importan. */
const PARAMETROS_YA_NO_USADOS: Readonly<Record<string, string>> = {
  horizonte_semanas: 'El horizonte de proyeccion ya no es un parametro: el motor lo calcula solo (D54). No se importa.',
};

/** Parámetros que el Excel no trae y el modelo necesita (D6, D8, D22). */
const PARAMETROS_AGREGADOS: ReadonlyArray<ParametroImportado> = [
  {
    clave: 'jornada_estandar_semanal',
    valor: 45,
    descripcion: 'Jornada semanal estandar (lunes a viernes, 9 h por dia). Escala las horas de feriado por jornada (D6, D14).',
  },
  {
    // Solo se usa si el Excel no trae `punto_de_equilibrio_horas`.
    clave: 'objetivo_horas_semana',
    valor: 680,
    descripcion:
      'Objetivo de horas ocupadas por semana (D22). Valor absoluto en horas, editable desde la ' +
      'aplicacion. Al filtrar un area se prorratea segun la capacidad de lo filtrado.',
  },
];

function mapearParametros(planilla: Planilla, problemas: Problema[]): ParametroImportado[] {
  const hoja = hojaDe(planilla, 'Parametros', problemas);
  if (hoja === undefined) return [...PARAMETROS_AGREGADOS];
  const resultado: ParametroImportado[] = [];

  for (const fila of hoja.filas) {
    const ctx = { hoja: hoja.nombre, fila, problemas };
    const claveOrigen = textoObligatorio(ctx, 'parametro');
    if (claveOrigen === null) continue;
    const yaNoSeUsa = PARAMETROS_YA_NO_USADOS[claveOrigen];
    if (yaNoSeUsa !== undefined) {
      aviso(ctx, 'parametro', yaNoSeUsa);
      continue;
    }
    const valor = numeroDeCelda(fila.valores['valor']);
    if (valor === undefined || valor === null) {
      error(ctx, 'valor', `Valor no numerico: "${textoDeCelda(fila.valores['valor'])}".`);
      continue;
    }
    const clave = CLAVES_PARAMETRO[claveOrigen];
    // Mismos rangos que el panel de Parametros (una eficiencia negativa romperia todo el calculo).
    const fueraDeRango = validarRangoDeParametro(clave ?? claveOrigen, valor);
    if (fueraDeRango.length > 0) {
      error(ctx, 'valor', fueraDeRango.join(' '));
      continue;
    }
    if (clave === undefined) {
      aviso(ctx, 'parametro', `Parametro "${claveOrigen}" no reconocido: se importa tal cual.`);
    }
    const descripcion = textoDeCelda(fila.valores['descripcion']);
    resultado.push({
      clave: clave ?? claveOrigen,
      valor,
      descripcion: descripcion === '' ? null : descripcion,
    });
  }

  for (const agregado of PARAMETROS_AGREGADOS) {
    if (!resultado.some((p) => p.clave === agregado.clave)) resultado.push(agregado);
  }
  return resultado;
}

// ---------------------------------------------------------------------------
// Validaciones cruzadas
// ---------------------------------------------------------------------------

function validarReferencias(plan: PlanImportacion, problemas: Problema[]): void {
  const colaboradores = new Map(plan.colaboradores.map((c) => [c.nombre, c]));
  const proyectos = new Map(plan.proyectos.map((p) => [p.nombre, p]));

  // Claves naturales duplicadas: nunca se debe duplicar en silencio (sección 22).
  detectarDuplicados(plan.colaboradores, (c) => c.nombre, 'Colaboradores', 'Nombre_Persona', problemas);
  detectarDuplicados(plan.proyectos, (p) => p.nombre, 'Proyectos', 'Nombre_Proyecto', problemas);
  detectarDuplicados(plan.cotizaciones, (c) => c.nombre, 'Proyectos_Cotizacion', 'Nombre_Proyecto', problemas);
  detectarDuplicados(
    plan.ausencias,
    (a) => `${a.nombrePersona}|${a.semana}`,
    'Ausencias',
    'Nombre_Persona + semana',
    problemas,
    ausenciasIguales,
  );
  detectarDuplicados(
    plan.asignaciones,
    (a) => `${a.nombrePersona}|${a.nombreProyecto}|${a.fechaDesde}`,
    'Asignaciones_Proyecto',
    'Nombre_Persona + Nombre_Proyecto + Fecha_Desde',
    problemas,
  );

  for (const a of plan.ausencias) {
    if (!colaboradores.has(a.nombrePersona)) {
      problemas.push({
        gravedad: 'error',
        hoja: 'Ausencias',
        fila: a.fila,
        campo: 'Nombre_Persona',
        mensaje: `"${a.nombrePersona}" no existe en la hoja Colaboradores.`,
      });
    }
  }

  for (const a of plan.asignaciones) {
    const colaborador = colaboradores.get(a.nombrePersona);
    if (colaborador === undefined) {
      problemas.push({
        gravedad: 'error',
        hoja: 'Asignaciones_Proyecto',
        fila: a.fila,
        campo: 'Nombre_Persona',
        mensaje: `"${a.nombrePersona}" no existe en la hoja Colaboradores.`,
      });
    } else {
      // Sección 21: no se puede asignar a alguien en un rango posterior a su baja, y la
      // asignación tiene que terminar a más tardar ese día (misma regla que el panel).
      const mensajes = validarContraFechaDeBaja({ id: colaborador.nombre, ...colaborador }, a.fechaDesde, a.fechaHasta, true);
      const campo = colaborador.fechaBaja !== null && diferenciaEnDias(colaborador.fechaBaja, a.fechaDesde) > 0 ? 'Fecha_Desde' : 'Fecha_Hasta';
      for (const mensaje of mensajes) {
        problemas.push({ gravedad: 'error', hoja: 'Asignaciones_Proyecto', fila: a.fila, campo, mensaje });
      }
    }
    if (!proyectos.has(a.nombreProyecto)) {
      problemas.push({
        gravedad: 'error',
        hoja: 'Asignaciones_Proyecto',
        fila: a.fila,
        campo: 'Nombre_Proyecto',
        mensaje: `"${a.nombreProyecto}" no existe en la hoja Proyectos.`,
      });
    }
  }

  // Sección 21: el Área/Subárea de un proyecto o cotización debe existir en el maestro.
  const areasDeColaboradores = new Set(
    plan.colaboradores.map((c) => claveAreaSubarea(c.area, c.subarea)),
  );
  const areasSueltas = new Set(plan.colaboradores.map((c) => c.area));
  for (const [hoja, filas] of [
    ['Proyectos', plan.proyectos] as const,
    ['Proyectos_Cotizacion', plan.cotizaciones] as const,
  ]) {
    for (const p of filas) {
      if (areasDeColaboradores.has(claveAreaSubarea(p.area, p.subarea))) continue;
      const gravedad: Gravedad = areasSueltas.has(p.area) ? 'aviso' : 'error';
      problemas.push({
        gravedad,
        hoja,
        fila: p.fila,
        campo: 'Area',
        mensaje:
          gravedad === 'aviso'
            ? `La subarea "${p.subarea ?? '(ninguna)'}" del area "${p.area}" no tiene colaboradores cargados: el proyecto no va a recibir horas del pool.`
            : `El area "${p.area}" no existe entre las areas de Colaboradores.`,
      });
    }
  }
}

function claveAreaSubarea(area: string, subarea: string | null): string {
  return `${area}|${subarea ?? ''}`;
}

/**
 * Detecta filas con la misma clave natural. Si además son idénticas en todo lo demás
 * (mismo copy-paste repetido por error en el Excel) y se pasó `sonIguales`, se cuenta
 * una sola vez con un aviso en vez de bloquear la importación: no hay ninguna
 * ambigüedad que resolver, las dos filas dicen exactamente lo mismo. Si difieren en
 * algo, sigue siendo un error: nunca se decide en silencio cuál de las dos vale.
 */
function detectarDuplicados<T extends { fila: number }>(
  filas: readonly T[],
  clave: (f: T) => string,
  hoja: string,
  campo: string,
  problemas: Problema[],
  sonIguales?: (a: T, b: T) => boolean,
): void {
  const vistos = new Map<string, T[]>();
  for (const f of filas) {
    const k = clave(f);
    const lista = vistos.get(k);
    if (lista === undefined) vistos.set(k, [f]);
    else lista.push(f);
  }
  for (const [k, lista] of vistos) {
    if (lista.length <= 1) continue;
    const numerosFila = lista.map((f) => f.fila);
    const primera = lista[0]!;
    const todasIdenticas = sonIguales !== undefined && lista.every((f) => sonIguales(f, primera));
    if (todasIdenticas) {
      problemas.push({
        gravedad: 'aviso',
        hoja,
        fila: numerosFila[1]!,
        campo,
        mensaje: `Clave natural duplicada ("${k}") en las filas ${numerosFila.join(', ')}, pero con los mismos valores: se cuenta una sola vez.`,
      });
      continue;
    }
    problemas.push({
      gravedad: 'error',
      hoja,
      fila: numerosFila[1]!,
      campo,
      mensaje: `Clave natural duplicada ("${k}") en las filas ${numerosFila.join(', ')}. No se importa nada duplicado en silencio.`,
    });
  }
}

/** Compara dos ausencias importadas campo a campo (para tolerar un copy-paste exacto). */
function ausenciasIguales(a: AusenciaImportada, b: AusenciaImportada): boolean {
  if (a.horasExtra !== b.horasExtra) return false;
  const tiposA = Object.keys(a.horasPorTipo).sort();
  const tiposB = Object.keys(b.horasPorTipo).sort();
  if (tiposA.length !== tiposB.length || tiposA.some((t, i) => t !== tiposB[i])) return false;
  return tiposA.every((t) => a.horasPorTipo[t] === b.horasPorTipo[t]);
}

/**
 * Reglas de asignación del panel aplicadas a las asignaciones que llegan por importación
 * (sección 24.6: la importación no puede meter un dato que el sistema rechazaría si se
 * cargara a mano), en particular la sobreasignación de la sección 7.1.
 *
 * No repite las reglas: escribe el plan en una base en memoria y le pasa cada asignación a
 * `validarAsignacion` del motor, la misma que usa el panel (incluido su criterio de cierre
 * efectivo cuando el proyecto vence antes del inicio de la asignación). Las asignaciones sin
 * peso se reparten lo que quedó libre y por sí solas nunca sobreasignan (D18).
 *
 * Acá se evalúa solo contra lo que trae el Excel; contra lo que ya hay en la base se
 * vuelve a comprobar al aplicar (`aplicarImportacion`), en los modos omitir y actualizar.
 */
function validarAsignacionesContraElMotor(plan: PlanImportacion, problemas: Problema[]): void {
  if (plan.asignaciones.length === 0) return;
  const db = abrirBase({ enMemoria: true });
  try {
    const { asignaciones } = escribirPlan(db, plan, 'reemplazar', USUARIO_IMPORTACION);
    problemas.push(...problemasDeAsignaciones(db, asignaciones, problemas));
  } catch (error) {
    problemas.push({
      gravedad: 'aviso',
      hoja: 'Asignaciones_Proyecto',
      fila: null,
      campo: null,
      mensaje: `No se pudieron comprobar las reglas de asignacion (sobreasignacion, seccion 7.1): ${(error as Error).message}`,
    });
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Resumen
// ---------------------------------------------------------------------------

export interface ResumenImportacion {
  porHoja: Array<{ hoja: string; filas: number }>;
  errores: number;
  avisos: number;
  fechasDerivadas: number;
  asignacionesSinPeso: number;
}

export function resumir(plan: PlanImportacion): ResumenImportacion {
  return {
    porHoja: [
      { hoja: 'Colaboradores', filas: plan.colaboradores.length },
      { hoja: 'Ausencias', filas: plan.ausencias.length },
      { hoja: 'Excepciones_Semanales', filas: plan.excepciones.length },
      { hoja: 'Proyectos', filas: plan.proyectos.length },
      { hoja: 'Proyectos_Cotizacion', filas: plan.cotizaciones.length },
      { hoja: 'Asignaciones_Proyecto', filas: plan.asignaciones.length },
      { hoja: 'Parametros', filas: plan.parametros.length },
    ],
    errores: plan.problemas.filter((p) => p.gravedad === 'error').length,
    avisos: plan.problemas.filter((p) => p.gravedad === 'aviso').length,
    fechasDerivadas: plan.asignaciones.filter((a) => a.fechaDerivada).length,
    asignacionesSinPeso: plan.asignaciones.filter((a) => a.pesoDedicacion === null).length,
  };
}

export { celdaVacia };
