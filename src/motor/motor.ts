/**
 * MOTOR ÚNICO DE CÁLCULO (sección 4).
 *
 * Una sola pieza de lógica calcula la capacidad, reparte las horas, determina las
 * fechas de finalización y detecta la sobreasignación. No existe un segundo algoritmo
 * "para cotizaciones": el modo se elige armando la lista de items que se le pasa
 * (ver `escenario.ts`), no cambiando la cuenta.
 *
 * Es una función pura y determinística: mismos datos de entrada, mismo resultado, sin
 * estado global escondido.
 *
 * Reglas de reparto que implementa, en este orden (secciones 6, 8, 8.1 y D18):
 *  1. Las asignaciones directas tienen prioridad y se reservan primero.
 *  2. El peso de dedicación es siempre POR PERSONA sobre su propia capacidad. Tres
 *     personas al 0,33 en un mismo proyecto le dan el 33 % de la capacidad de cada
 *     una, y a cada una le quedan 0,67 libres. Eso no es sobreasignación.
 *  3. Una asignación sin peso equivale a dedicación exclusiva: se reparte en partes
 *     iguales todo lo que no reservaron los pesos explícitos.
 *  4. Lo que la persona no reservó alimenta el pool de SU área / subárea (D12).
 *  5. El pool se reparte entre los items sin asignación directa, en proporción a su
 *     peso de prioridad, y el sobrante se redistribuye entre los que sigan necesitando
 *     horas.
 */

import {
  DIAS_HABILES_POR_SEMANA,
  diaDeCorteEnSemana,
  diasHabilesDeSemanaEn,
  diferenciaEnDias,
  finDelTrimestreSiguiente,
  lunesDe,
  restarIntervalos,
  semanasEntre,
  sumarDias,
  type Rango,
} from './calendario';
import {
  calcularCapacidadSemanal,
  claveAusencia,
  indexarAusencias,
  indexarExcepciones,
  type DetalleCapacidadSemanal,
} from './capacidad';
import { armarEscenario, type Escenario, type ItemPlanificable, type TipoItem } from './escenario';
import {
  calcularFactoresEstacionales,
  factorEstacionalAplicable,
  type FactorEstacional,
} from './estacional';
import type { Asignacion, Colaborador, DatosModelo, ISODate, Pausa, SemanaISO } from './tipos';

/** Tolerancia para comparar horas: evita el ruido del punto flotante. */
const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Opciones y resultado
// ---------------------------------------------------------------------------

export interface OpcionesMotor {
  /** Fecha de referencia. Determina qué semanas son pasadas y cuáles futuras. */
  hoy: ISODate;
  /** Semana de arranque. Por omisión, la del item más antiguo (reconstrucción, D10). */
  desde?: ISODate;
  /**
   * Semanas futuras a proyectar más allá de la actual. Por omisión (lo que usa la aplicación) el motor lo calcula solo:
   * sigue proyectando hasta que no queda trabajo pendiente y completa hasta el fin del trimestre siguiente (D54). Fijarlo sirve para
   * las pruebas y para comparar corridas.
   */
  horizonteSemanas?: number;
}

export interface SemanaDeItem {
  semana: SemanaISO;
  /** Horas recibidas por asignación directa de personas. */
  horasDirectas: number;
  /** Horas recibidas del pool del área / subárea. */
  horasPool: number;
  horasTotales: number;
  /** Horas acumuladas al cierre de esta semana. */
  horasAcumuladas: number;
  /**
   * Desglose de `horasPool` según de qué pool salieron, por clave de pool.
   * Permite atribuir esas horas al área de las personas que las aportaron (D12) al
   * agregar por Área/Subárea, sin que la vista tenga que recalcular nada.
   */
  horasPoolPorOrigen: Record<string, number>;
}

export interface ResultadoItem {
  id: string;
  tipo: TipoItem;
  nombre: string;
  numeroPresupuesto: string | null;
  cliente: string | null;
  area: string;
  subarea: string | null;
  horasTotales: number;
  /** Horas efectivamente repartidas al item en todo el horizonte. */
  horasAsignadas: number;
  /** Horas que quedaron sin cubrir dentro del horizonte calculado. */
  horasSinCubrir: number;
  fechaInicio: ISODate;
  fechaDeadline: ISODate | null;
  fechaFinReal: ISODate | null;
  /** Fecha exacta al día en que se agotan las horas totales (sección 10). */
  fechaFinEstimada: ISODate | null;
  /** `null` cuando el item no tiene fecha límite cargada. */
  cumpleDeadline: boolean | null;
  /** Semanas de atraso respecto de la fecha límite. 0 si llega en fecha. */
  semanasAtraso: number | null;
  /** Horas que faltarían para llegar a la fecha límite (sección 20.2). */
  horasFaltantesParaDeadline: number;
  /** `true` si el item nunca tuvo asignación directa activa en el horizonte. */
  soloPool: boolean;
  pesoPrioridad: number;
  pesoPrioridadNormalizada: boolean;
  porSemana: SemanaDeItem[];
  horasPresupuestadas: number | null;
  porcentajeAvance: number | null;
  horasConsumidas: number | null;
  porcentajeFacturacion: number | null;
  facturacionModificadoEn: string | null;
  /** Historial de pausas (D32; solo proyectos, siempre vacio en cotizaciones). */
  pausas: readonly Pausa[];
  /** Ver `ItemPlanificable.proyectoId`: el proyecto/cotizacion al que pertenece este item. */
  proyectoId: string;
  /** Horas totales (efectivas) del proyecto/cotizacion entero, sumando todas sus areas. */
  horasTotalesProyecto: number;
  /** Id del area si el item es una de varias de un proyecto; `null` si es de una sola area. */
  tramoId: string | null;
}

export interface SemanaDeColaborador {
  semana: SemanaISO;
  capacidad: DetalleCapacidadSemanal;
  /** Fracción de su capacidad que le piden las asignaciones directas. Puede pasar de 1. */
  demanda: number;
  /** Fracción efectivamente repartida a asignaciones directas. Nunca pasa de 1. */
  ocupacion: number;
  horasEnAsignaciones: number;
  /** Horas que la persona aportó al pool de su área / subárea. */
  horasAlPool: number;
  /**
   * Horas que la persona tenía reservadas para un item que ya no las necesitaba (el
   * item completó sus horas totales a mitad de semana). Quedan sin consumir.
   */
  horasNoConsumidas: number;
  sobreasignado: boolean;
  /** Puntos porcentuales de exceso. 0 si no hay sobreasignación. */
  excesoPuntos: number;
  /** Horas repartidas a cada item, por id de item. */
  horasPorItem: Record<string, number>;
}

export interface ResultadoColaborador {
  id: string;
  nombre: string;
  area: string;
  subarea: string | null;
  porSemana: SemanaDeColaborador[];
}

export interface AlertaSobreasignacion {
  colaboradorId: string;
  nombre: string;
  semana: SemanaISO;
  /** Ocupación solicitada en %. Puede superar 100 (sección 7.2). */
  porcentaje: number;
  excesoPuntos: number;
  /** Items que compiten por esa persona en esa semana. */
  items: Array<{ itemId: string; nombre: string; tipo: TipoItem; porcentaje: number }>;
}

export interface AgregadoSemanal {
  semana: SemanaISO;
  esFutura: boolean;
  capacidadTotal: number;
  /** Horas ocupadas por proyectos confirmados. */
  horasProyectos: number;
  /** Horas ocupadas por cotizaciones incorporadas al escenario. */
  horasCotizaciones: number;
  horasOcupadas: number;
  horasLibres: number;
}

export interface ResultadoMotor {
  semanas: SemanaISO[];
  semanaActual: SemanaISO;
  cotizacionesIncluidas: string[];
  items: ResultadoItem[];
  colaboradores: ResultadoColaborador[];
  agregadoPorSemana: AgregadoSemanal[];
  alertasSobreasignacion: AlertaSobreasignacion[];
  factoresEstacionales: FactorEstacional[];
  /** Situaciones que el usuario debería ver. No son errores (sección 19). */
  avisos: string[];
}

// ---------------------------------------------------------------------------
// Estructuras internas
// ---------------------------------------------------------------------------

interface AsignacionPreparada {
  itemId: string;
  colaboradorId: string;
  /**
   * `true` si cuelga de una cotización. Una cotización es un modelo paralelo: cuando concluye,
   * su parte liberada NO se reparte entre las asignaciones de proyectos reales (D18 vale solo
   * entre asignaciones de proyectos), así que nunca puede adelantarlos.
   */
  esDeCotizacion: boolean;
  /**
   * Vigencia efectiva: la de la asignación recortada por los tramos activos del item
   * (D20 más pausas, D32). Varios tramos porque una pausa en el medio corta la vigencia
   * en dos (o mas) pedazos separados por el hueco de la pausa.
   */
  rangos: Rango[];
  /**
   * Vigencia declarada: igual que la efectiva, pero SIN el recorte por el fin (real o
   * estimado) del item, ni por sus pausas. Sirve para detectar si esta asignación
   * alguna vez compartió fecha con otra de la misma persona que ya concluyó (D18, caso
   * Shapecorp/PRODISMO).
   */
  rangoDeclarado: Rango;
  /** Peso en escala 0 a 1. `null` = sin peso, o sea dedicación exclusiva (D18). */
  peso: number | null;
  /**
   * Horas que esta persona puede aportar como máximo a este item (tope de su parte del
   * proyecto x horas totales). `null` = sin tope. Al alcanzarlo deja de aportar y su
   * tiempo queda libre.
   */
  topeHoras: number | null;
  /** Horas que esta asignación ya aportó en las semanas cerradas. Solo se usa con tope. */
  consumidas: number;
}

/**
 * Lo que se calculó para un colaborador en una semana, antes de acotar las horas a lo
 * que cada item realmente necesitaba. Se completa recién después del Paso 2.
 */
interface RegistroColaborador {
  colaborador: Colaborador;
  detalle: DetalleCapacidadSemanal;
  horasPorItem: Map<string, number>;
  /** Lo mismo que `horasPorItem`, abierto por día: sirve para saber en qué días queda libre lo que el item no necesitó. */
  horasPorItemDia: Map<string, Map<ISODate, number>>;
  pesoPorItem: Map<string, number>;
  /** Lo mismo que `horasPorItem`, pero por asignación: sirve para llevar la cuenta de los topes. */
  horasPorAsignacion: Map<AsignacionPreparada, number>;
  horasAlPool: number;
  demandaAcumulada: number;
}

interface EstadoItem {
  item: ItemPlanificable;
  horasRestantes: number;
  horasAsignadas: number;
  porSemana: SemanaDeItem[];
  fechaFinEstimada: ISODate | null;
  tuvoAsignacionDirecta: boolean;
  /** Horas que le ofrecio cada dia su capacidad (no las que consumio): sirve para medir lo hecho hasta un dia puntual. */
  ofrecidoPorDia: Map<ISODate, number>;
}

/** Ventana en la que el item consume capacidad. Un proyecto terminado cierra en su fin real (D20). */
function ventanaItem(item: ItemPlanificable): Rango {
  return { desde: item.fechaInicio, hasta: item.fechaFinReal };
}

/**
 * Tramos en los que el item realmente consume capacidad: la ventana general (D20)
 * menos sus pausas (D32). Sin pausas, es exactamente `[ventanaItem(item)]` — el
 * comportamiento de siempre, sin cambios.
 */
function ventanasActivas(item: ItemPlanificable): Rango[] {
  return restarIntervalos(
    ventanaItem(item),
    item.pausas.map((p) => ({ desde: p.desde, hasta: p.hasta })),
  );
}

/** Dias habiles de la semana en los que el item esta activo (no pausado). */
function diasHabilesActivosDeSemana(semana: SemanaISO, item: ItemPlanificable): ISODate[] {
  const dias: ISODate[] = [];
  for (const rango of ventanasActivas(item)) {
    dias.push(...diasHabilesDeSemanaEn(semana, rango));
  }
  return dias;
}

function dentroDeRango(dia: ISODate, rango: Rango): boolean {
  if (rango.desde !== null && diferenciaEnDias(rango.desde, dia) < 0) return false;
  if (rango.hasta !== null && diferenciaEnDias(dia, rango.hasta) < 0) return false;
  return true;
}

function interseccion(a: Rango, b: Rango): Rango {
  const desde =
    a.desde === null ? b.desde
    : b.desde === null ? a.desde
    : diferenciaEnDias(a.desde, b.desde) > 0 ? b.desde : a.desde;
  const hasta =
    a.hasta === null ? b.hasta
    : b.hasta === null ? a.hasta
    : diferenciaEnDias(a.hasta, b.hasta) < 0 ? b.hasta : a.hasta;
  return { desde, hasta };
}

/** Clave del pool: la subárea del colaborador si tiene, o su área si no (D12, sección 8). */
export function clavePoolSubarea(area: string, subarea: string): string {
  return `S:${area}||${subarea}`;
}

export function clavePoolArea(area: string): string {
  return `A:${area}`;
}

/** Clave del pool al que aporta un colaborador, según tenga subárea o no. */
export function clavePoolDeColaborador(area: string, subarea: string | null): string {
  return subarea === null ? clavePoolArea(area) : clavePoolSubarea(area, subarea);
}

/** Descompone una clave de pool en el área y la subárea de las personas que lo alimentan. */
export function partesDeClavePool(clave: string): { area: string; subarea: string | null } {
  if (clave.startsWith('S:')) {
    const partes = clave.slice(2).split('||');
    return { area: partes[0] ?? '', subarea: partes[1] ?? null };
  }
  return { area: clave.startsWith('A:') ? clave.slice(2) : clave, subarea: null };
}

function acumular<K>(mapa: Map<K, number>, clave: K, valor: number): void {
  mapa.set(clave, (mapa.get(clave) ?? 0) + valor);
}

/** Suma `valor` en el día `dia` del mapa de `clave` (lo crea si hace falta). */
function acumularDia<K>(mapa: Map<K, Map<ISODate, number>>, clave: K, dia: ISODate, valor: number): void {
  let dias = mapa.get(clave);
  if (dias === undefined) {
    dias = new Map<ISODate, number>();
    mapa.set(clave, dias);
  }
  acumular(dias, dia, valor);
}

function sumaDeDias(dias: ReadonlyMap<ISODate, number>): number {
  let total = 0;
  for (const horas of dias.values()) total += horas;
  return total;
}

/**
 * Lo que un item no necesitó (porque terminó a mitad de semana) son las horas de los
 * últimos días en que la persona le aportaba: vuelven al pool desde el día siguiente a su
 * cierre (D45), no las de los primeros días.
 */
function liberarAlPool(
  pool: Map<ISODate, number>,
  horasPorDia: ReadonlyMap<ISODate, number> | undefined,
  horas: number,
): void {
  let faltan = horas;
  for (const [dia, aportadas] of [...(horasPorDia ?? [])].reverse()) {
    if (faltan <= EPS) break;
    const libres = Math.min(aportadas, faltan);
    acumular(pool, dia, libres);
    faltan -= libres;
  }
}

/**
 * Horas que todavia puede aportar una asignacion antes de llegar a su tope (lo ya cerrado
 * en semanas anteriores mas lo que lleva aportado en la semana en curso). Sin tope, no
 * hay limite.
 */
function restanteDelTope(p: AsignacionPreparada, aportadoEstaSemana: ReadonlyMap<AsignacionPreparada, number>): number {
  if (p.topeHoras === null) return Number.POSITIVE_INFINITY;
  return p.topeHoras - p.consumidas - (aportadoEstaSemana.get(p) ?? 0);
}

// ---------------------------------------------------------------------------
// Reparto proporcional con redistribución del sobrante (sección 8)
// ---------------------------------------------------------------------------

export interface Candidato {
  id: string;
  peso: number;
  necesidad: number;
  /** Días en los que puede recibir horas. Si no se indica, todos los días del pool. */
  dias?: ReadonlySet<string>;
}

export interface ResultadoReparto {
  /** Horas efectivamente entregadas, nunca más que la necesidad de cada uno. */
  repartido: Map<string, number>;
  /** Lo mismo que `repartido`, abierto por día. */
  repartidoPorDia: Map<string, Map<string, number>>;
  /**
   * Horas que le habría tocado a cada uno si su necesidad fuese ilimitada: la cuota de la
   * última ronda en la que participó, ya con lo que liberaron los que se saturaron antes.
   * Es el ritmo al que el pool venía alimentando al item, y es lo que permite calcular en
   * qué día exacto de la semana se agotan sus horas (sección 10).
   */
  ofrecido: Map<string, number>;
  /** Lo mismo que `ofrecido`, abierto por día. */
  ofrecidoPorDia: Map<string, Map<string, number>>;
  sobrante: number;
  /** Lo que sobró de cada día (también los días en que ningún candidato podía recibir). */
  sobrantePorDia: Map<string, number>;
}

/**
 * Reparte lo disponible de cada día entre los candidatos que pueden recibir ese día, en
 * proporción a su peso, sin darle a ninguno más de lo que necesita, y redistribuyendo
 * automáticamente el sobrante entre los que todavía necesitan horas (sección 8, tercer
 * punto). Un candidato solo recibe de los días en que está activo (D5): quien arranca el
 * miércoles no comparte lo que el pool tuvo el lunes y el martes.
 *
 * Cuando todos pueden recibir todos los días es el reparto proporcional de siempre sobre
 * el total de la semana.
 */
export function repartirPorDia(
  disponiblePorDia: ReadonlyMap<string, number>,
  candidatos: readonly Candidato[],
): ResultadoReparto {
  const repartidoPorDia = new Map<string, Map<string, number>>();
  const ofrecidoPorDia = new Map<string, Map<string, number>>();
  const restante = new Map(disponiblePorDia);
  let activos = candidatos.filter((c) => c.peso > 0 && c.necesidad > EPS);
  const recibeEseDia = (c: Candidato, dia: string): boolean => c.dias === undefined || c.dias.has(dia);

  const anotar = (mapa: Map<string, Map<string, number>>, id: string, dia: string, horas: number): void => {
    let dias = mapa.get(id);
    if (dias === undefined) {
      dias = new Map<string, number>();
      mapa.set(id, dias);
    }
    acumular(dias, dia, horas);
  };

  while (activos.length > 0) {
    // Peso de los que pueden recibir cada día: los días sin nadie no se reparten.
    const pesoDelDia = new Map<string, number>();
    for (const [dia, horas] of restante) {
      if (horas <= EPS) continue;
      const peso = activos.reduce((s, c) => (recibeEseDia(c, dia) ? s + c.peso : s), 0);
      if (peso > 0) pesoDelDia.set(dia, peso);
    }
    if (pesoDelDia.size === 0) break;

    // Cuota de cada uno en esta ronda, por día y en total.
    const cuotaPorDia = new Map<string, Map<string, number>>();
    const cuotaTotal = new Map<string, number>();
    for (const c of activos) {
      for (const [dia, pesoTotal] of pesoDelDia) {
        if (!recibeEseDia(c, dia)) continue;
        const cuota = (restante.get(dia)! * c.peso) / pesoTotal;
        anotar(cuotaPorDia, c.id, dia, cuota);
        acumular(cuotaTotal, c.id, cuota);
      }
    }
    for (const [id, dias] of cuotaPorDia) ofrecidoPorDia.set(id, dias);

    const saturados = activos.filter((c) => (cuotaTotal.get(c.id) ?? 0) >= c.necesidad - EPS);

    if (saturados.length === 0) {
      // Nadie alcanza a cubrir su necesidad: se reparte todo proporcionalmente.
      for (const c of activos) {
        for (const [dia, horas] of cuotaPorDia.get(c.id) ?? []) {
          anotar(repartidoPorDia, c.id, dia, horas);
          restante.set(dia, restante.get(dia)! - horas);
        }
      }
      break;
    }

    // Los saturados se llevan exactamente lo que necesitan, repartido entre los días en la
    // misma proporción de su cuota.
    for (const c of saturados) {
      const cuota = cuotaTotal.get(c.id)!;
      for (const [dia, horasCuota] of cuotaPorDia.get(c.id)!) {
        const horas = (c.necesidad * horasCuota) / cuota;
        anotar(repartidoPorDia, c.id, dia, horas);
        restante.set(dia, restante.get(dia)! - horas);
      }
    }
    const idsSaturados = new Set(saturados.map((c) => c.id));
    activos = activos.filter((c) => !idsSaturados.has(c.id));
  }

  const repartido = new Map<string, number>();
  for (const [id, dias] of repartidoPorDia) {
    repartido.set(id, [...dias.values()].reduce((s, h) => s + h, 0));
  }
  const ofrecido = new Map<string, number>();
  for (const [id, dias] of ofrecidoPorDia) {
    ofrecido.set(id, [...dias.values()].reduce((s, h) => s + h, 0));
  }
  const sobrantePorDia = new Map<string, number>();
  for (const [dia, horas] of restante) {
    if (horas > EPS) sobrantePorDia.set(dia, horas);
  }
  const sobrante = [...sobrantePorDia.values()].reduce((s, h) => s + h, 0);

  return { repartido, repartidoPorDia, ofrecido, ofrecidoPorDia, sobrante, sobrantePorDia };
}

/**
 * Reparte `disponible` entre los candidatos en proporción a su peso, sin darle a
 * ninguno más de lo que necesita, y redistribuyendo automáticamente el sobrante entre
 * los que todavía necesitan horas (sección 8, tercer punto). Es `repartirPorDia` sobre
 * un único día, para cuando no importa en qué días del período se entregan las horas.
 */
export function repartirPorPrioridad(
  disponible: number,
  candidatos: readonly Candidato[],
): ResultadoReparto {
  return repartirPorDia(new Map([['', disponible]]), candidatos);
}

// ---------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------

/** Tope de seguridad del horizonte automático: 5 años. Un proyecto que no termina antes de eso no termina (D54). */
export const TOPE_HORIZONTE_SEMANAS = 260;

const semanasHasta = (desde: ISODate, fecha: ISODate): number => Math.ceil(diferenciaEnDias(desde, fecha) / 7);

/**
 * Primer horizonte que se prueba en el modo automático: hasta la fecha más lejana que figura en lo cargado (inicio, fecha
 * límite y fechas de las asignaciones) más 8 semanas, entre 12 y 52. Solo es un punto de partida: si no alcanza, se duplica.
 */
function horizonteInicial(datos: DatosModelo, escenario: Escenario, semanaActual: ISODate): number {
  let ultima: ISODate = semanaActual;
  const ver = (f: ISODate | null): void => {
    if (f !== null && diferenciaEnDias(ultima, f) > 0) ultima = f;
  };
  for (const i of escenario.items) {
    ver(i.fechaInicio);
    ver(i.fechaDeadline);
  }
  for (const a of [...datos.asignaciones, ...datos.asignacionesCotizacion]) {
    ver(a.fechaDesde);
    ver(a.fechaHasta);
  }
  return Math.min(52, Math.max(12, semanasHasta(semanaActual, ultima) + 8));
}

/**
 * Calcula el escenario. Si `opciones.horizonteSemanas` no viene, el horizonte es automático (D54): se proyecta hasta que
 * todos los items terminan y, de ahí, hasta el fin del trimestre siguiente, con un tope de seguridad. Como el cálculo avanza siempre hacia adelante (las
 * semanas de antes no dependen de las de después), el horizonte no cambia ninguna fecha: solo cuánto se calcula.
 */
export function calcular(
  datos: DatosModelo,
  escenario: Escenario,
  opciones: OpcionesMotor,
): ResultadoMotor {
  if (opciones.horizonteSemanas !== undefined) {
    return calcularConHorizonte(datos, escenario, opciones, opciones.horizonteSemanas);
  }

  const semanaActual = lunesDe(opciones.hoy);
  const sinTerminar = (r: ResultadoMotor): ResultadoItem[] =>
    r.items.filter((i) => i.fechaFinReal === null && i.fechaFinEstimada === null);

  let horizonte = horizonteInicial(datos, escenario, semanaActual);
  let resultado = calcularConHorizonte(datos, escenario, opciones, horizonte);
  while (horizonte < TOPE_HORIZONTE_SEMANAS) {
    const pendientes = sinTerminar(resultado);
    if (pendientes.length === 0) break;
    horizonte = Math.min(TOPE_HORIZONTE_SEMANAS, horizonte * 2);
    resultado = calcularConHorizonte(datos, escenario, opciones, horizonte);
    // Si al ampliar ningún pendiente terminó ni recibió una sola hora más (sin capacidad, pausados, sin personas), seguir
    // no sirve: no se sigue hasta el tope.
    const ahora = new Map(resultado.items.map((i) => [i.id, i]));
    const avanzo = pendientes.some((p) => {
      const d = ahora.get(p.id);
      return d !== undefined && (d.fechaFinEstimada !== null || p.horasSinCubrir - d.horasSinCubrir > EPS);
    });
    if (!avanzo) break;
  }

  // Horizonte final: hasta el fin del trimestre siguiente a aquel en que está la última semana en que algún item recibe
  // horas (ahí está el último fin y también lo que no llega a terminar pero sigue avanzando).
  let ultimaConTrabajo: ISODate = semanaActual;
  for (const i of resultado.items) {
    for (const s of i.porSemana) {
      if (s.horasTotales > EPS && diferenciaEnDias(ultimaConTrabajo, s.semana) > 0) ultimaConTrabajo = s.semana;
    }
  }
  const final = Math.min(
    TOPE_HORIZONTE_SEMANAS,
    Math.max(1, semanasHasta(semanaActual, lunesDe(finDelTrimestreSiguiente(ultimaConTrabajo)))),
  );
  return final === horizonte ? resultado : calcularConHorizonte(datos, escenario, opciones, final);
}

function calcularConHorizonte(
  datos: DatosModelo,
  escenario: Escenario,
  opciones: OpcionesMotor,
  horizonte: number,
): ResultadoMotor {
  const avisos: string[] = [];
  const semanaActual = lunesDe(opciones.hoy);

  // ------------------------------------------------------------------ semanas
  const inicios = escenario.items.map((i) => i.fechaInicio);
  const arranqueNatural =
    inicios.length === 0
      ? semanaActual
      : inicios.reduce((min, f) => (diferenciaEnDias(f, min) > 0 ? f : min));
  const desde = lunesDe(opciones.desde ?? arranqueNatural);
  const hasta = sumarDias(semanaActual, Math.max(0, horizonte) * 7);
  const semanas = semanasEntre(desde, hasta);

  // -------------------------------------------------------- capacidad efectiva
  const indices = {
    ausencias: indexarAusencias(datos.ausencias),
    excepciones: indexarExcepciones(datos.excepciones),
  };
  const factores = calcularFactoresEstacionales(datos, semanaActual, indices);

  const capacidad = new Map<string, DetalleCapacidadSemanal>();
  for (const colaborador of datos.colaboradores) {
    for (const semana of semanas) {
      const detalle = calcularCapacidadSemanal({
        colaborador,
        semana,
        ausencia: indices.ausencias.get(claveAusencia(colaborador.id, semana)),
        horasExcepcion: indices.excepciones.get(semana) ?? 0,
        parametros: datos.parametros,
        semanaActual,
        factorEstacional: factorEstacionalAplicable(factores, colaborador, semana),
      });
      capacidad.set(claveAusencia(colaborador.id, semana), detalle);

      // Ausencia + feriado no deberian poder superar las horas normales de la persona
      // esa semana (a pedido del usuario): se puede llegar a 0, pero no pasarse. Hoy la
      // formula de D7 solo clampea en silencio (`Math.max(0, netas)`); esto avisa
      // cuando el clamp realmente entro en juego, sin cambiar el calculo en si.
      if (detalle.horasAusencia + detalle.horasFeriado > detalle.horasBase + EPS) {
        avisos.push(
          `${colaborador.nombre} tiene ${(detalle.horasAusencia + detalle.horasFeriado).toFixed(1)} h de ` +
            `ausencia/feriado cargadas en la semana del ${semana}, más de las ${detalle.horasBase.toFixed(1)} h ` +
            `que tiene esa semana.`,
        );
      }
    }
  }

  /**
   * Capacidad de una persona en una semana. Las del horizonte ya están calculadas; las de afuera (semanas anteriores al
   * arranque o posteriores al horizonte) se calculan al pedirlas, así la conversión de horas a porcentaje usa toda la
   * ventana de la asignación y no cambia con el horizonte elegido (D65).
   */
  const colaboradorPorId = new Map(datos.colaboradores.map((c) => [c.id, c]));
  const detalleDe = (colaboradorId: string, semana: SemanaISO): DetalleCapacidadSemanal | undefined => {
    const clave = claveAusencia(colaboradorId, semana);
    const hecho = capacidad.get(clave);
    if (hecho !== undefined) return hecho;
    const colaborador = colaboradorPorId.get(colaboradorId);
    if (colaborador === undefined) return undefined;
    const detalle = calcularCapacidadSemanal({
      colaborador,
      semana,
      ausencia: indices.ausencias.get(clave),
      horasExcepcion: indices.excepciones.get(semana) ?? 0,
      parametros: datos.parametros,
      semanaActual,
      factorEstacional: factorEstacionalAplicable(factores, colaborador, semana),
    });
    capacidad.set(clave, detalle);
    return detalle;
  };

  /** Horas por día hábil activo de una persona en una semana. */
  const horasPorDia = (colaboradorId: string, semana: SemanaISO): number => {
    const d = detalleDe(colaboradorId, semana);
    if (d === undefined || d.diasActivos.length === 0) return 0;
    return d.horasEfectivas / d.diasActivos.length;
  };

  /** Días hábiles de la semana en que la persona está vigente (alta / baja). */
  const diasVigentes = (colaboradorId: string, semana: SemanaISO): readonly ISODate[] =>
    detalleDe(colaboradorId, semana)?.diasActivos ?? [];

  // --------------------------------------------------- asignaciones preparadas
  const itemPorId = new Map(escenario.items.map((i) => [i.id, i]));
  const preparadas = prepararAsignaciones(escenario, itemPorId, semanas, horasPorDia, diasVigentes, avisos);

  const asignacionesPorColaborador = new Map<string, AsignacionPreparada[]>();
  for (const p of preparadas) {
    const lista = asignacionesPorColaborador.get(p.colaboradorId);
    if (lista === undefined) asignacionesPorColaborador.set(p.colaboradorId, [p]);
    else lista.push(p);
  }

  // -------------------------------------------------------------- estado inicial
  const estados = new Map<string, EstadoItem>();
  for (const item of escenario.items) {
    estados.set(item.id, {
      item,
      horasRestantes: item.horasTotales,
      horasAsignadas: 0,
      porSemana: [],
      fechaFinEstimada: null,
      tuvoAsignacionDirecta: false,
      ofrecidoPorDia: new Map(),
    });
  }

  const resultadoColaboradores = new Map<string, ResultadoColaborador>();
  for (const c of datos.colaboradores) {
    resultadoColaboradores.set(c.id, {
      id: c.id,
      nombre: c.nombre,
      area: c.area,
      subarea: c.subarea,
      porSemana: [],
    });
  }

  const alertas: AlertaSobreasignacion[] = [];
  const agregado: AgregadoSemanal[] = [];

  // --------------------------------------------------------------- bucle semanal
  for (const semana of semanas) {
    const acumuladoPrevio = new Map<string, number>();
    for (const [id, estado] of estados) acumuladoPrevio.set(id, estado.horasAsignadas);

    /** Días hábiles de esta semana en los que cada item está activo. */
    const diasActivosPorItem = new Map<string, ISODate[]>();
    for (const item of escenario.items) {
      const dias = diasHabilesActivosDeSemana(semana, item);
      if (dias.length > 0) diasActivosPorItem.set(item.id, dias);
    }

    /** Horas pedidas por asignación directa, antes de acotarlas a lo que falta. */
    const directasPedidas = new Map<string, number>();
    /** Horas de asignación directa efectivamente consumidas. */
    const directasAplicadas = new Map<string, number>();
    /**
     * Horas que cada item podría haber recibido cada día de esta semana si le faltara
     * trabajo. Es el ritmo de avance, y con él se calcula el día exacto de finalización.
     */
    const ofrecidoPorItemDia = new Map<string, Map<ISODate, number>>();
    const poolPorItem = new Map<string, number>();
    /** Por pool (clave de área / subárea), lo que sus personas dejaron libre cada día. */
    const poolDisponible = new Map<string, Map<ISODate, number>>();
    /** Por item, de qué pool salieron sus horas de pool esta semana. */
    const origenPoolPorItem = new Map<string, Map<string, number>>();
    /** Días de esta semana en que cada item recibe horas de una asignación directa (esos días no participa del pool). */
    const diasConDirecta = new Map<string, Set<ISODate>>();
    const anotarDirecta = (itemId: string, dia: ISODate): void => {
      let dias = diasConDirecta.get(itemId);
      if (dias === undefined) {
        dias = new Set<ISODate>();
        diasConDirecta.set(itemId, dias);
      }
      dias.add(dia);
    };
    /** Registros por colaborador, que se cierran en el Paso 2b una vez acotadas las horas. */
    const registros: RegistroColaborador[] = [];

    // ---- Paso 1: asignaciones directas, día por día. Tienen prioridad (sección 8).
    for (const colaborador of datos.colaboradores) {
      const detalle = capacidad.get(claveAusencia(colaborador.id, semana));
      if (detalle === undefined) continue;

      const porDia = horasPorDia(colaborador.id, semana);
      const asignaciones = asignacionesPorColaborador.get(colaborador.id) ?? [];
      const horasPorItemLocal = new Map<string, number>();
      const horasPorItemDiaLocal = new Map<string, Map<ISODate, number>>();
      const pesoAcumuladoPorItem = new Map<string, number>();
      const horasPorAsignacionLocal = new Map<AsignacionPreparada, number>();
      let horasEnAsignaciones = 0;
      let horasAlPool = 0;
      const poolPorDiaLocal = new Map<ISODate, number>();
      let demandaAcumulada = 0;

      /** Horas que la persona deja libres un día para el pool de su área / subárea. */
      const alPool = (dia: ISODate, horas: number): void => {
        horasAlPool += horas;
        acumular(poolPorDiaLocal, dia, horas);
      };

      for (const dia of detalle.diasActivos) {
        const activas = asignaciones.filter((p) => {
          if (!p.rangos.some((r) => dentroDeRango(dia, r))) return false;
          const estado = estados.get(p.itemId);
          // Un item que ya cubrió sus horas deja de consumir: su capacidad vuelve al pool.
          if (estado === undefined || estado.horasRestantes <= EPS) return false;
          // Lo mismo si la persona ya cubrió su parte del proyecto (tope): deja de aportar
          // y su tiempo queda libre, igual que cuando concluye otra asignacion.
          return restanteDelTope(p, horasPorAsignacionLocal) > EPS;
        });

        if (activas.length === 0) {
          alPool(dia, porDia);
          continue;
        }

        const explicitas = activas.filter((p) => p.peso !== null);
        const sinPeso = activas.filter((p) => p.peso === null);

        // Una asignación con porcentaje fijo mantiene SIEMPRE su porcentaje: cuando otra concluye (agotó sus
        // horas o cerró) no se reparte su parte entre las que quedan con porcentaje (D65, reemplaza a D18).
        // Lo que no reservan los porcentajes fijos lo usan las asignaciones sin porcentaje, en partes iguales;
        // si no hay ninguna, va al pool del área.
        const sumaExplicita = explicitas.reduce((s, p) => s + (p.peso ?? 0), 0);

        // Lo que no reservaron los pesos explícitos: se lo llevan las asignaciones sin
        // peso (en partes iguales), y si no hay ninguna, va al pool.
        const remanente = Math.max(0, 1 - sumaExplicita);
        demandaAcumulada += sumaExplicita + (sinPeso.length > 0 ? remanente : 0);

        // Con la suma por encima de 1 el reparto se vuelve proporcional: la persona no
        // puede entregar más horas de las que tiene. El exceso se informa como alerta
        // (sección 7.2), nunca se recorta en silencio.
        const divisor = Math.max(1, sumaExplicita);

        /** Acota las horas del dia al tope de la asignacion; lo que no aporta vuelve al pool. */
        const acotarAlTope = (p: AsignacionPreparada, pedidas: number): number => {
          const horas = Math.min(pedidas, Math.max(0, restanteDelTope(p, horasPorAsignacionLocal)));
          alPool(dia, pedidas - horas);
          acumular(horasPorAsignacionLocal, p, horas);
          return horas;
        };

        for (const p of explicitas) {
          const pesoEfectivo = p.peso ?? 0;
          const horas = acotarAlTope(p, (porDia * pesoEfectivo) / divisor);
          acumular(horasPorItemLocal, p.itemId, horas);
          acumularDia(horasPorItemDiaLocal, p.itemId, dia, horas);
          acumular(pesoAcumuladoPorItem, p.itemId, pesoEfectivo);
          horasEnAsignaciones += horas;
          anotarDirecta(p.itemId, dia);
        }

        if (sinPeso.length > 0) {
          const pesoCadaUna = remanente / sinPeso.length;
          for (const p of sinPeso) {
            const horas = acotarAlTope(p, (porDia * pesoCadaUna) / divisor);
            acumular(horasPorItemLocal, p.itemId, horas);
            acumularDia(horasPorItemDiaLocal, p.itemId, dia, horas);
            acumular(pesoAcumuladoPorItem, p.itemId, pesoCadaUna);
            horasEnAsignaciones += horas;
            anotarDirecta(p.itemId, dia);
          }
        } else {
          alPool(dia, (porDia * remanente) / divisor);
        }
      }

      // Lo que la persona no reservó alimenta el pool de SU área / subárea (D12), día por día.
      if (horasAlPool > EPS) {
        const clavePool = clavePoolDeColaborador(colaborador.area, colaborador.subarea);
        for (const [dia, horas] of poolPorDiaLocal) acumularDia(poolDisponible, clavePool, dia, horas);
      }

      for (const [itemId, horas] of horasPorItemLocal) acumular(directasPedidas, itemId, horas);
      // Lo pedido por asignación directa también es lo ofrecido, día por día.
      for (const [itemId, dias] of horasPorItemDiaLocal) {
        for (const [dia, horas] of dias) acumularDia(ofrecidoPorItemDia, itemId, dia, horas);
      }

      registros.push({
        colaborador,
        detalle,
        horasPorItem: horasPorItemLocal,
        horasPorItemDia: horasPorItemDiaLocal,
        pesoPorItem: pesoAcumuladoPorItem,
        horasPorAsignacion: horasPorAsignacionLocal,
        horasAlPool,
        demandaAcumulada,
      });
      void horasEnAsignaciones; // se recalcula despues de acotar, en el Paso 2b
    }

    // ---- Paso 2: consumir las horas directas, sin pasarse de lo que falta
    for (const [itemId, horas] of directasPedidas) {
      const estado = estados.get(itemId);
      if (estado === undefined) continue;
      const usadas = Math.min(horas, estado.horasRestantes);
      estado.horasRestantes -= usadas;
      estado.horasAsignadas += usadas;
      estado.tuvoAsignacionDirecta = true;
      directasAplicadas.set(itemId, usadas);
      // Si el item cubrió sus horas y sobraron horas de la persona, esas horas quedan
      // libres: aparecen como capacidad disponible en el agregado semanal, no se
      // reasignan a otro item dentro de la misma semana.
    }

    // ---- Paso 2b: cerrar el registro de cada colaborador con las horas ya acotadas.
    // Si un item necesitaba menos de lo que se le reservó, la parte no consumida se
    // descuenta a prorrata de cada persona que aportaba a ese item, para que sumar por
    // colaborador y sumar por proyecto den exactamente lo mismo.
    for (const registro of registros) {
      const horasPorItemAjustado: Record<string, number> = {};
      let horasConsumidas = 0;
      let horasNoConsumidas = 0;
      const clavePool = clavePoolDeColaborador(registro.colaborador.area, registro.colaborador.subarea);
      const liberadoPorDia = new Map<ISODate, number>();

      for (const [itemId, horas] of registro.horasPorItem) {
        const pedidas = directasPedidas.get(itemId) ?? 0;
        const usadas = directasAplicadas.get(itemId) ?? 0;
        const factor = pedidas <= EPS ? 0 : usadas / pedidas;
        const ajustado = horas * factor;
        if (ajustado > EPS) horasPorItemAjustado[itemId] = ajustado;
        horasConsumidas += ajustado;
        horasNoConsumidas += horas - ajustado;
        liberarAlPool(liberadoPorDia, registro.horasPorItemDia.get(itemId), horas - ajustado);
      }

      // Cuenta de los topes: lo que cada asignacion con tope aporto de verdad esta semana.
      for (const [p, horas] of registro.horasPorAsignacion) {
        if (p.topeHoras === null) continue;
        const pedidas = directasPedidas.get(p.itemId) ?? 0;
        const usadas = directasAplicadas.get(p.itemId) ?? 0;
        p.consumidas += pedidas <= EPS ? 0 : horas * (usadas / pedidas);
      }

      // El tiempo que el item ya no necesito (porque termino a mitad de semana) vuelve al pool del area
      // de la persona desde el dia siguiente: queda disponible para los items sin asignacion directa.
      if (horasNoConsumidas > EPS) {
        for (const [dia, horas] of liberadoPorDia) acumularDia(poolDisponible, clavePool, dia, horas);
      }

      const nDias = registro.detalle.diasActivos.length;
      const demanda = nDias === 0 ? 0 : registro.demandaAcumulada / nDias;
      const ocupacion =
        registro.detalle.horasEfectivas <= EPS
          ? 0
          : horasConsumidas / registro.detalle.horasEfectivas;
      const sobreasignado = demanda > 1 + 1e-6;

      resultadoColaboradores.get(registro.colaborador.id)!.porSemana.push({
        semana,
        capacidad: registro.detalle,
        demanda,
        ocupacion,
        horasEnAsignaciones: horasConsumidas,
        horasAlPool: registro.horasAlPool,
        horasNoConsumidas,
        sobreasignado,
        excesoPuntos: sobreasignado ? (demanda - 1) * 100 : 0,
        horasPorItem: horasPorItemAjustado,
      });

      if (sobreasignado) {
        alertas.push({
          colaboradorId: registro.colaborador.id,
          nombre: registro.colaborador.nombre,
          semana,
          porcentaje: demanda * 100,
          excesoPuntos: (demanda - 1) * 100,
          items: [...registro.pesoPorItem.entries()].map(([itemId, pesoTotal]) => {
            const item = itemPorId.get(itemId);
            return {
              itemId,
              nombre: item?.nombre ?? itemId,
              tipo: item?.tipo ?? 'proyecto',
              // El peso se acumuló por día: se promedia sobre los días activos.
              porcentaje: (pesoTotal / Math.max(1, nDias)) * 100,
            };
          }),
        });
      }
    }

    // ---- Paso 3: reparto del pool (sección 8): primero por subárea, después por área.
    // Un item con asignación directa solo queda afuera del pool los DÍAS en que esa asignación lo atiende (D5, día por día):
    // si la asignación termina o llega a su tope a mitad de semana, el resto de la semana ya participa del pool (D64).
    const diasDePoolPorItem = new Map<string, ISODate[]>();
    for (const [itemId, dias] of diasActivosPorItem) {
      const conDirecta = diasConDirecta.get(itemId);
      const libres = conDirecta === undefined ? dias : dias.filter((d) => !conDirecta.has(d));
      if (libres.length > 0) diasDePoolPorItem.set(itemId, libres);
    }
    repartirPool(
      escenario,
      estados,
      poolDisponible,
      diasDePoolPorItem,
      poolPorItem,
      ofrecidoPorItemDia,
      origenPoolPorItem,
    );

    // ---- Paso 4: registrar la semana de cada item y su fecha exacta de fin
    for (const estado of estados.values()) {
      const dias = diasActivosPorItem.get(estado.item.id);
      if (dias === undefined) continue; // el item no estaba activo esta semana

      const previo = acumuladoPrevio.get(estado.item.id) ?? 0;
      const totalSemana = estado.horasAsignadas - previo;
      const ofrecidoDeLaSemana = ofrecidoPorItemDia.get(estado.item.id) ?? new Map<ISODate, number>();
      for (const [dia, horas] of ofrecidoDeLaSemana) estado.ofrecidoPorDia.set(dia, horas);
      estado.porSemana.push({
        semana,
        horasDirectas: directasAplicadas.get(estado.item.id) ?? 0,
        horasPool: poolPorItem.get(estado.item.id) ?? 0,
        horasTotales: totalSemana,
        horasAcumuladas: estado.horasAsignadas,
        horasPoolPorOrigen: Object.fromEntries(origenPoolPorItem.get(estado.item.id) ?? []),
      });

      // Fecha exacta al día en que se agotan las horas totales (sección 10): se
      // interpola dentro de la última semana según qué proporción de ella se necesitó.
      //
      // El divisor son las horas OFRECIDAS, no las consumidas: si el item necesitaba
      // 27 h y la semana le ofrecía 45 h, ocupó 0,6 de la semana y termina el miércoles.
      // Usar las consumidas daría siempre proporción 1, o sea el viernes.
      if (
        estado.fechaFinEstimada === null &&
        estado.horasRestantes <= EPS &&
        estado.horasAsignadas > EPS
      ) {
        const faltabanAlEmpezar = estado.item.horasTotales - previo;
        estado.fechaFinEstimada = diaDeFinEnSemana(dias, ofrecidoDeLaSemana, faltabanAlEmpezar);
      }
    }

    // ---- Paso 5: agregado semanal
    let capacidadTotal = 0;
    for (const colaborador of datos.colaboradores) {
      capacidadTotal += capacidad.get(claveAusencia(colaborador.id, semana))?.horasEfectivas ?? 0;
    }
    let horasProyectos = 0;
    let horasCotizaciones = 0;
    for (const estado of estados.values()) {
      const ultima = estado.porSemana[estado.porSemana.length - 1];
      if (ultima === undefined || ultima.semana !== semana) continue;
      if (estado.item.tipo === 'proyecto') horasProyectos += ultima.horasTotales;
      else horasCotizaciones += ultima.horasTotales;
    }
    agregado.push({
      semana,
      esFutura: diferenciaEnDias(semanaActual, semana) > 0,
      capacidadTotal,
      horasProyectos,
      horasCotizaciones,
      horasOcupadas: horasProyectos + horasCotizaciones,
      horasLibres: Math.max(0, capacidadTotal - horasProyectos - horasCotizaciones),
    });
  }

  // -------------------------------------------------------------------- items
  const items = [...estados.values()].map(armarResultadoItem);

  for (const item of items) {
    if (item.horasSinCubrir <= EPS) continue;
    if (item.fechaFinReal !== null) {
      // Proyecto terminado: las horas no consumidas se descartan (D20). No es un
      // problema de capacidad, es una diferencia entre lo presupuestado y lo ejecutado.
      avisos.push(
        `"${item.nombre}" cerró el ${item.fechaFinReal} habiendo consumido ` +
          `${item.horasAsignadas.toFixed(1)} h de las ${item.horasTotales} h presupuestadas ` +
          `(${item.horasSinCubrir.toFixed(1)} h sin ejecutar).`,
      );
    } else {
      avisos.push(
        `"${item.nombre}" no llega a cubrir sus ${item.horasTotales} h en el plazo calculado: ` +
          `quedan ${item.horasSinCubrir.toFixed(1)} h sin capacidad asignada.`,
      );
    }
  }

  return {
    semanas,
    semanaActual,
    cotizacionesIncluidas: [...escenario.cotizacionesIncluidas],
    items,
    colaboradores: [...resultadoColaboradores.values()],
    agregadoPorSemana: agregado,
    alertasSobreasignacion: alertas,
    factoresEstacionales: [...factores.values()],
    avisos,
  };
}

// ---------------------------------------------------------------------------
// Auxiliares
// ---------------------------------------------------------------------------

/**
 * Convierte cada asignación a la forma que usa el bucle semanal, recortando su
 * vigencia por la ventana del item y resolviendo la dedicación cargada en horas.
 *
 * La conversión horas -> porcentaje usa la capacidad efectiva real de esa persona en
 * ese período puntual (sección 6): no hay una equivalencia fija tipo "50 % = 80 h".
 */
function prepararAsignaciones(
  escenario: Escenario,
  itemPorId: ReadonlyMap<string, ItemPlanificable>,
  semanas: readonly SemanaISO[],
  horasPorDia: (colaboradorId: string, semana: SemanaISO) => number,
  diasVigentes: (colaboradorId: string, semana: SemanaISO) => readonly ISODate[],
  avisos: string[],
): AsignacionPreparada[] {
  const preparadas: AsignacionPreparada[] = [];

  for (const asignacion of escenario.asignaciones) {
    const itemId = asignacion.proyectoId ?? asignacion.cotizacionId;
    if (itemId === null) continue;
    const item = itemPorId.get(itemId);
    if (item === undefined) continue;

    const rangoAsignacion = { desde: asignacion.fechaDesde, hasta: asignacion.fechaHasta };
    // Un tramo por cada ventana activa del item: si hay una pausa en el medio, la
    // vigencia de la asignacion queda partida en dos (o mas) pedazos (D32).
    const rangos = ventanasActivas(item).map((v) => interseccion(rangoAsignacion, v));
    // Sin el recorte por el fin del item ni por sus pausas: sigue "declarada" aunque el
    // item ya haya concluido, para poder distinguir eso de una asignacion que jamas
    // compartio nada.
    const rangoDeclarado = interseccion(rangoAsignacion, { desde: item.fechaInicio, hasta: null });

    // Cargada en horas y sin fecha "hasta": no lleva porcentaje fijo (no hay ventana para convertir las horas). Se
    // comporta como una dedicación sin peso (respeta los pesos explícitos de la persona, reparte en partes iguales
    // lo que queda y, si está sola, usa todo su tiempo) y termina sola al consumir esas horas (D53).
    const abiertaEnHoras = esAbiertaEnHoras(asignacion);
    // El porcentaje al que se convierten las horas se mide sobre la ventana declarada, SIN recortarla por el fin real
    // del proyecto: al cerrarse queda la "foto" como estaba y lo que cambia es de ahí en adelante (D65).
    const rangosParaConvertir = restarIntervalos(
      { desde: item.fechaInicio, hasta: null },
      item.pausas.map((p) => ({ desde: p.desde, hasta: p.hasta })),
    ).map((v) => interseccion(rangoAsignacion, v));
    const peso = abiertaEnHoras
      ? null
      : resolverPeso(asignacion, item, rangosParaConvertir, semanas, horasPorDia, diasVigentes, avisos);
    // La parte del proyecto, en % (sobre las horas totales de hoy) o en horas fijas.
    const topePorcentaje = asignacion.topePorcentajeProyecto ?? null;
    const topeDeclarado =
      asignacion.topeHorasProyecto ?? (topePorcentaje === null ? null : topePorcentaje * item.horasTotalesProyecto);
    const topeDeLasHoras = abiertaEnHoras ? horasDeCarga(asignacion, item.horasTotalesProyecto) : null;
    const topeHoras =
      topeDeclarado === null ? topeDeLasHoras : topeDeLasHoras === null ? topeDeclarado : Math.min(topeDeclarado, topeDeLasHoras);
    preparadas.push({
      itemId,
      esDeCotizacion: item.tipo === 'cotizacion',
      colaboradorId: asignacion.colaboradorId,
      rangos,
      rangoDeclarado,
      peso,
      topeHoras,
      consumidas: 0,
    });
  }

  return preparadas;
}

type CargaDeAsignacion = Pick<Asignacion, 'modo' | 'porcentajeSobre' | 'pesoDedicacion' | 'horasAsignadas' | 'fechaHasta'>;

/** Porcentaje del PROYECTO (carga vieja): se pasa a horas sobre las horas totales y de ahí se trata como horas. */
function esPorcentajeDelProyecto(a: CargaDeAsignacion): boolean {
  return a.modo === 'porcentaje' && a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null;
}

/** Horas que pide una asignación cargada en horas (o como % del proyecto, que son horas). */
export function horasDeCarga(a: CargaDeAsignacion, horasTotalesDelDestino: number): number {
  return esPorcentajeDelProyecto(a) ? a.pesoDedicacion! * horasTotalesDelDestino : (a.horasAsignadas ?? 0);
}

/**
 * Asignación cargada en horas (o como % del proyecto) y SIN fecha "hasta". No tiene un porcentaje fijo: reparte como
 * una dedicación sin peso y consume esas horas día a día hasta completarlas (D53). Con fecha "hasta" sí se convierte a
 * porcentaje con la capacidad de la persona en ese período.
 */
export function esAbiertaEnHoras(a: CargaDeAsignacion): boolean {
  return a.fechaHasta === null && (a.modo === 'horas' || esPorcentajeDelProyecto(a));
}

function resolverPeso(
  asignacion: Asignacion,
  item: ItemPlanificable,
  rangos: readonly Rango[],
  semanas: readonly SemanaISO[],
  horasPorDia: (colaboradorId: string, semana: SemanaISO) => number,
  diasVigentes: (colaboradorId: string, semana: SemanaISO) => readonly ISODate[],
  avisos: string[],
): number | null {
  // Porcentaje de la persona: es el peso tal cual. Porcentaje del PROYECTO: se pasa a
  // horas sobre las horas totales del proyecto entero y de ahi se trata como horas.
  const porcentajeDelProyecto = esPorcentajeDelProyecto(asignacion);
  if (asignacion.modo === 'porcentaje' && !porcentajeDelProyecto) return asignacion.pesoDedicacion;

  const horas = horasDeCarga(asignacion, item.horasTotalesProyecto);
  const disponible = capacidadEnRango(asignacion.colaboradorId, rangos, semanas, horasPorDia, diasVigentes);
  if (disponible <= EPS) {
    avisos.push(
      `La asignación cargada en horas de "${item.nombre}" no se puede convertir a dedicación: ` +
        `la persona no tiene capacidad disponible en ese período.`,
    );
    return 0;
  }
  const peso = horas / disponible;
  if (peso > 1) {
    avisos.push(
      `La asignación de ${horas} h en "${item.nombre}" supera la capacidad de la persona en ese ` +
        `período (${disponible.toFixed(1)} h disponibles): equivale al ${(peso * 100).toFixed(0)} %.`,
    );
  }
  return peso;
}

/**
 * Capacidad efectiva de una persona dentro de uno o mas tramos, sumando día hábil por día hábil.
 * Solo cuentan los días en que la persona está vigente (entre su alta y su baja): los de la semana de
 * ingreso o de egreso en que todavía no estaba o ya no está quedan fuera de la cuenta.
 */
function capacidadEnRango(
  colaboradorId: string,
  rangos: readonly Rango[],
  semanas: readonly SemanaISO[],
  horasPorDia: (colaboradorId: string, semana: SemanaISO) => number,
  diasVigentes: (colaboradorId: string, semana: SemanaISO) => readonly ISODate[],
): number {
  // Se recorre TODA la ventana de la asignación, no solo las semanas del horizonte calculado: así el porcentaje al que
  // se convierten las horas no depende de cuánto se proyecta (D65). `semanas` solo acota una ventana sin fin.
  const SEMANAS_MAXIMAS = 520;
  const ultimaDelHorizonte = semanas[semanas.length - 1];
  let total = 0;
  for (const rango of rangos) {
    if (rango.desde === null) continue;
    const fin = rango.hasta ?? ultimaDelHorizonte;
    if (fin === undefined || diferenciaEnDias(rango.desde, fin) < 0) continue;
    const delRango = semanasEntre(lunesDe(rango.desde), fin).slice(0, SEMANAS_MAXIMAS);
    for (const semana of delRango) {
      const vigentes = new Set(diasVigentes(colaboradorId, semana));
      const dias = diasHabilesDeSemanaEn(semana, rango).filter((d) => vigentes.has(d)).length;
      if (dias === 0) continue;
      total += horasPorDia(colaboradorId, semana) * dias;
    }
  }
  return total;
}

/**
 * Reparto del pool en dos etapas (sección 8, más la regla acordada para el caso mixto):
 *  1. Cada subárea reparte su capacidad libre entre los items de esa misma subárea que
 *     no tengan asignación directa activa esta semana.
 *  2. Lo que sobró de las subáreas, más la capacidad libre de los colaboradores sin
 *     subárea, se reparte entre los items del área que no tienen subárea definida.
 *
 * El pool se reparte día por día (D5): un item que arranca, cierra o se pausa a mitad de
 * semana solo comparte lo que el pool tuvo en los días en que está activo.
 */
function repartirPool(
  escenario: Escenario,
  estados: ReadonlyMap<string, EstadoItem>,
  poolDisponible: ReadonlyMap<string, ReadonlyMap<ISODate, number>>,
  diasDePoolPorItem: ReadonlyMap<string, ISODate[]>,
  poolPorItem: Map<string, number>,
  ofrecidoPorItemDia: Map<string, Map<ISODate, number>>,
  origenPorItem: Map<string, Map<string, number>>,
): void {
  /** Un item participa del pool esta semana si está activo, sin asignación directa y le falta trabajo. */
  const participa = (item: ItemPlanificable): boolean => {
    if (!diasDePoolPorItem.has(item.id)) return false;
    const estado = estados.get(item.id);
    return estado !== undefined && estado.horasRestantes > EPS;
  };

  /**
   * Entrega las horas de un pool a los candidatos y anota de qué origen salieron.
   * `composicion` dice cuántas horas del pool vienen de cada área / subárea, día por día:
   * el pool de un área puede mezclar horas de gente sin subárea con sobrantes de sus
   * subáreas, y en ese caso la atribución se hace en proporción a esa mezcla. Devuelve lo
   * que sobró de cada día.
   */
  const entregar = (
    composicion: ReadonlyMap<string, ReadonlyMap<ISODate, number>>,
    candidatos: readonly ItemPlanificable[],
  ): Map<ISODate, number> => {
    const disponiblePorDia = new Map<ISODate, number>();
    for (const horasPorDia of composicion.values()) {
      for (const [dia, horas] of horasPorDia) acumular(disponiblePorDia, dia, horas);
    }
    if (sumaDeDias(disponiblePorDia) <= EPS || candidatos.length === 0) return disponiblePorDia;

    const { repartidoPorDia, ofrecidoPorDia, sobrantePorDia } = repartirPorDia(
      disponiblePorDia,
      candidatos.map((item) => ({
        id: item.id,
        peso: item.pesoPrioridad,
        necesidad: estados.get(item.id)!.horasRestantes,
        dias: new Set(diasDePoolPorItem.get(item.id)),
      })),
    );
    for (const [itemId, dias] of ofrecidoPorDia) {
      for (const [dia, horas] of dias) acumularDia(ofrecidoPorItemDia, itemId, dia, horas);
    }

    for (const [itemId, horasPorDia] of repartidoPorDia) {
      const horas = sumaDeDias(horasPorDia);
      if (horas <= EPS) continue;
      const estado = estados.get(itemId)!;
      const usadas = Math.min(horas, estado.horasRestantes);
      estado.horasRestantes -= usadas;
      estado.horasAsignadas += usadas;
      acumular(poolPorItem, itemId, usadas);

      let origenes = origenPorItem.get(itemId);
      if (origenes === undefined) {
        origenes = new Map<string, number>();
        origenPorItem.set(itemId, origenes);
      }
      for (const [dia, horasDelDia] of horasPorDia) {
        const entregadasEseDia = (usadas * horasDelDia) / horas;
        const disponibleEseDia = disponiblePorDia.get(dia)!;
        for (const [clave, horasDeEseOrigen] of composicion) {
          acumular(origenes, clave, entregadasEseDia * ((horasDeEseOrigen.get(dia) ?? 0) / disponibleEseDia));
        }
      }
    }
    return sobrantePorDia;
  };

  // ---- Etapa 1: cada subárea reparte entre los items de su propia subárea
  const sobrantePorArea = new Map<string, Map<string, ReadonlyMap<ISODate, number>>>();
  const anotarSobrante = (area: string, origen: string, horasPorDia: ReadonlyMap<ISODate, number>): void => {
    let mapa = sobrantePorArea.get(area);
    if (mapa === undefined) {
      mapa = new Map<string, ReadonlyMap<ISODate, number>>();
      sobrantePorArea.set(area, mapa);
    }
    mapa.set(origen, horasPorDia);
  };

  for (const [clave, disponible] of poolDisponible) {
    if (!clave.startsWith('S:')) continue;
    const { area, subarea } = partesDeClavePool(clave);
    const candidatos = escenario.items.filter(
      (i) => i.area === area && i.subarea === subarea && participa(i),
    );
    const sobrante = entregar(new Map([[clave, disponible]]), candidatos);
    if (sumaDeDias(sobrante) > EPS) anotarSobrante(area, clave, sobrante);
  }

  // ---- Etapa 2: por área, sumando lo que sobró de las subáreas
  const areas = new Set<string>([
    ...[...poolDisponible.keys()].filter((k) => k.startsWith('A:')).map((k) => k.slice(2)),
    ...sobrantePorArea.keys(),
  ]);
  for (const area of areas) {
    const composicion = new Map<string, ReadonlyMap<ISODate, number>>(sobrantePorArea.get(area) ?? []);
    const propias = poolDisponible.get(clavePoolArea(area));
    if (propias !== undefined && sumaDeDias(propias) > EPS) composicion.set(clavePoolArea(area), propias);
    if ([...composicion.values()].reduce((t, horasPorDia) => t + sumaDeDias(horasPorDia), 0) <= EPS) continue;

    const candidatos = escenario.items.filter(
      (i) => i.area === area && i.subarea === null && participa(i),
    );
    entregar(composicion, candidatos);
  }
}

function armarResultadoItem(estado: EstadoItem): ResultadoItem {
  const item = estado.item;
  const horasSinCubrir = Math.max(0, item.horasTotales - estado.horasAsignadas);

  let cumpleDeadline: boolean | null = null;
  let semanasAtraso: number | null = null;
  let horasFaltantesParaDeadline = 0;

  if (item.fechaDeadline !== null) {
    if (item.fechaFinReal !== null) {
      // D20: un proyecto terminado ya tiene una fecha de cierre real y conocida. Si
      // cerró sin agotar sus horas presupuestadas (el caso normal), el motor nunca le
      // calcula una `fechaFinEstimada` (esa cuenta es solo para items que sí las agotan),
      // así que el cumplimiento se mide contra la fecha real, no contra una estimación
      // que nunca vino. No hay "horas extra necesarias" que calcular: ya no hay nada
      // pendiente de hacer.
      horasFaltantesParaDeadline = 0;
      const diasAtraso = diferenciaEnDias(item.fechaDeadline, item.fechaFinReal);
      cumpleDeadline = diasAtraso <= 0;
      semanasAtraso = diasAtraso <= 0 ? 0 : Math.ceil(diasAtraso / 7);
    } else {
      horasFaltantesParaDeadline = Math.max(
        0,
        item.horasTotales - acumuladoHasta(estado, item.fechaDeadline),
      );
      if (estado.fechaFinEstimada === null) {
        // Sin fecha de fin dentro del horizonte, no llega: no se disimula (sección 19).
        cumpleDeadline = false;
        semanasAtraso = null;
      } else {
        const diasAtraso = diferenciaEnDias(item.fechaDeadline, estado.fechaFinEstimada);
        cumpleDeadline = diasAtraso <= 0;
        semanasAtraso = diasAtraso <= 0 ? 0 : Math.ceil(diasAtraso / 7);
      }
    }
  }

  return {
    id: item.id,
    tipo: item.tipo,
    nombre: item.nombre,
    numeroPresupuesto: item.numeroPresupuesto,
    cliente: item.cliente,
    area: item.area,
    subarea: item.subarea,
    horasTotales: item.horasTotales,
    horasAsignadas: estado.horasAsignadas,
    horasSinCubrir,
    fechaInicio: item.fechaInicio,
    fechaDeadline: item.fechaDeadline,
    fechaFinReal: item.fechaFinReal,
    fechaFinEstimada: estado.fechaFinEstimada,
    cumpleDeadline,
    semanasAtraso,
    horasFaltantesParaDeadline,
    soloPool: !estado.tuvoAsignacionDirecta,
    pesoPrioridad: item.pesoPrioridad,
    pesoPrioridadNormalizada: item.pesoPrioridadNormalizada,
    porSemana: estado.porSemana,
    horasPresupuestadas: item.horasPresupuestadas,
    porcentajeAvance: item.porcentajeAvance,
    horasConsumidas: item.horasConsumidas,
    porcentajeFacturacion: item.porcentajeFacturacion,
    facturacionModificadoEn: item.facturacionModificadoEn,
    pausas: item.pausas,
    proyectoId: item.proyectoId,
    horasTotalesProyecto: item.horasTotalesProyecto,
    tramoId: item.tramoId,
  };
}

/**
 * Fecha exacta (al día) en que se agotan las horas dentro de la semana en que el item
 * termina, a partir de lo que su capacidad ofrecía cada día (sección 10).
 *
 * Si el aporte es parejo en los días en que hubo, es la proporción de siempre
 * (`diaDeCorteEnSemana`): lo que faltaba sobre lo ofrecido, ubicado entre esos días.
 * Si no es parejo (una asignación que arranca o termina a mitad de semana, una persona
 * que entra o se va, tramos partidos), se recorren los días sumando lo ofrecido hasta
 * cubrir lo que faltaba: nunca cae antes del primer día en que alguien trabaja ni después
 * de que el aporte terminó.
 */
function diaDeFinEnSemana(
  dias: readonly ISODate[],
  ofrecidoPorDia: ReadonlyMap<ISODate, number>,
  faltaban: number,
): ISODate | null {
  const conAporte = dias.filter((d) => (ofrecidoPorDia.get(d) ?? 0) > EPS);
  if (conAporte.length === 0) return diaDeCorteEnSemana(dias, 1);

  const aportes = conAporte.map((d) => ofrecidoPorDia.get(d)!);
  const total = aportes.reduce((s, h) => s + h, 0);
  const parejo = aportes.every((h) => Math.abs(h - aportes[0]!) <= 1e-9 * Math.max(1, aportes[0]!));
  if (parejo) return diaDeCorteEnSemana(conAporte, faltaban / total);

  let acumulado = 0;
  for (const dia of conAporte) {
    acumulado += ofrecidoPorDia.get(dia)!;
    if (acumulado >= faltaban - EPS) return dia;
  }
  return conAporte[conAporte.length - 1]!;
}

/**
 * Horas acumuladas al cierre de un día exacto. La semana en la que cae la fecha cuenta
 * solo lo que la capacidad ofrecía hasta ese día, así un deadline que cae martes solo
 * cuenta lo que se logra hasta ese martes (sección 10). Se suma lo que la capacidad
 * OFRECIA por dia (no lo consumido): un item que necesita 19 h y arranca el lunes con 9 h
 * por dia lleva 18 h hechas el martes, aunque la semana le haya dado solo 19 h en total.
 */
function acumuladoHasta(estado: EstadoItem, fecha: ISODate): number {
  let total = 0;
  for (const s of estado.porSemana) {
    const finSemanaHabil = sumarDias(s.semana, DIAS_HABILES_POR_SEMANA - 1);
    if (diferenciaEnDias(finSemanaHabil, fecha) >= 0) {
      total += s.horasTotales; // la semana entera quedó antes de la fecha
      continue;
    }
    if (diferenciaEnDias(s.semana, fecha) < 0) break; // la semana arranca después
    let ofrecido = 0;
    for (const dia of diasHabilesDeSemanaEn(s.semana, { desde: null, hasta: fecha })) {
      ofrecido += estado.ofrecidoPorDia.get(dia) ?? 0;
    }
    total += Math.min(s.horasTotales, ofrecido);
  }
  return total;
}

// ---------------------------------------------------------------------------
// Las dos formas de invocar el motor (sección 4)
// ---------------------------------------------------------------------------

/** Modo real: solo proyectos confirmados y asignaciones confirmadas. */
export function calcularModoReal(datos: DatosModelo, opciones: OpcionesMotor): ResultadoMotor {
  return calcular(datos, armarEscenario(datos, []), opciones);
}

/**
 * Escenario con cotización: proyectos confirmados y asignaciones confirmadas, más las
 * cotizaciones seleccionadas. Con la lista vacía tiene que dar exactamente lo mismo que
 * `calcularModoReal`, número por número (prueba obligatoria de la sección 24.3).
 */
export function calcularConCotizaciones(
  datos: DatosModelo,
  cotizacionesIncluidas: readonly string[],
  opciones: OpcionesMotor,
): ResultadoMotor {
  return calcular(datos, armarEscenario(datos, cotizacionesIncluidas), opciones);
}
