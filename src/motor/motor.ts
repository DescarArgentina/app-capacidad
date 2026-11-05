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
  /** Semanas futuras a proyectar más allá de la actual. Por omisión, el parámetro del modelo. */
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
  /** Horas que le ofrecio cada semana su capacidad (no las que consumio): sirve para medir lo hecho hasta un dia puntual. */
  ofrecidoPorSemana: Map<SemanaISO, number>;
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
}

export interface ResultadoReparto {
  /** Horas efectivamente entregadas, nunca más que la necesidad de cada uno. */
  repartido: Map<string, number>;
  /**
   * Horas que le habría tocado a cada uno si su necesidad fuese ilimitada. Es el ritmo
   * al que el pool venía alimentando al item, y es lo que permite calcular en qué día
   * exacto de la semana se agotan sus horas (sección 10).
   */
  ofrecido: Map<string, number>;
  sobrante: number;
}

/**
 * Reparte `disponible` entre los candidatos en proporción a su peso, sin darle a
 * ninguno más de lo que necesita, y redistribuyendo automáticamente el sobrante entre
 * los que todavía necesitan horas (sección 8, tercer punto).
 */
export function repartirPorPrioridad(
  disponible: number,
  candidatos: readonly Candidato[],
): ResultadoReparto {
  const repartido = new Map<string, number>();
  const ofrecido = new Map<string, number>();
  let restante = disponible;
  let activos = candidatos.filter((c) => c.peso > 0 && c.necesidad > EPS);

  while (restante > EPS && activos.length > 0) {
    const totalPeso = activos.reduce((s, c) => s + c.peso, 0);
    if (totalPeso <= 0) break;

    const saturados = new Set<string>();
    let entregadoEnRonda = 0;

    for (const c of activos) {
      const cuota = (restante * c.peso) / totalPeso;
      acumular(ofrecido, c.id, cuota);
      const falta = c.necesidad - (repartido.get(c.id) ?? 0);
      if (cuota >= falta - EPS) {
        repartido.set(c.id, c.necesidad);
        entregadoEnRonda += falta;
        saturados.add(c.id);
      }
    }

    if (saturados.size === 0) {
      // Nadie alcanza a cubrir su necesidad: se reparte todo proporcionalmente.
      for (const c of activos) {
        acumular(repartido, c.id, (restante * c.peso) / totalPeso);
      }
      return { repartido, ofrecido, sobrante: 0 };
    }

    restante -= entregadoEnRonda;
    activos = activos.filter((c) => !saturados.has(c.id));
  }

  return { repartido, ofrecido, sobrante: Math.max(0, restante) };
}

// ---------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------

export function calcular(
  datos: DatosModelo,
  escenario: Escenario,
  opciones: OpcionesMotor,
): ResultadoMotor {
  const avisos: string[] = [];
  const semanaActual = lunesDe(opciones.hoy);
  const horizonte = opciones.horizonteSemanas ?? datos.parametros.horizonteSemanas;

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
            `ausencia/feriado cargadas en la semana del ${semana}, mas de las ${detalle.horasBase.toFixed(1)} h ` +
            `que tiene esa semana.`,
        );
      }
    }
  }

  /** Horas por día hábil activo de una persona en una semana. */
  const horasPorDia = (colaboradorId: string, semana: SemanaISO): number => {
    const d = capacidad.get(claveAusencia(colaboradorId, semana));
    if (d === undefined || d.diasActivos.length === 0) return 0;
    return d.horasEfectivas / d.diasActivos.length;
  };

  // --------------------------------------------------- asignaciones preparadas
  const itemPorId = new Map(escenario.items.map((i) => [i.id, i]));
  const preparadas = prepararAsignaciones(escenario, itemPorId, semanas, horasPorDia, avisos);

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
      ofrecidoPorSemana: new Map(),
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
     * Horas que cada item podría haber recibido esta semana si le faltara trabajo. Es
     * el ritmo de avance, y con él se calcula el día exacto de finalización.
     */
    const ofrecidoPorItem = new Map<string, number>();
    const poolPorItem = new Map<string, number>();
    const poolDisponible = new Map<string, number>();
    /** Por item, de qué pool salieron sus horas de pool esta semana. */
    const origenPoolPorItem = new Map<string, Map<string, number>>();
    const itemsConDirecta = new Set<string>();
    /** Registros por colaborador, que se cierran en el Paso 2b una vez acotadas las horas. */
    const registros: RegistroColaborador[] = [];

    // ---- Paso 1: asignaciones directas, día por día. Tienen prioridad (sección 8).
    for (const colaborador of datos.colaboradores) {
      const detalle = capacidad.get(claveAusencia(colaborador.id, semana));
      if (detalle === undefined) continue;

      const porDia = horasPorDia(colaborador.id, semana);
      const asignaciones = asignacionesPorColaborador.get(colaborador.id) ?? [];
      const horasPorItemLocal = new Map<string, number>();
      const pesoAcumuladoPorItem = new Map<string, number>();
      const horasPorAsignacionLocal = new Map<AsignacionPreparada, number>();
      let horasEnAsignaciones = 0;
      let horasAlPool = 0;
      let demandaAcumulada = 0;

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
          horasAlPool += porDia;
          continue;
        }

        const explicitas = activas.filter((p) => p.peso !== null);
        const sinPeso = activas.filter((p) => p.peso === null);

        // Si entre las asignaciones con peso explicito que compartian esta fecha con las
        // que siguen activas hoy hay alguna que ya concluyo (agoto sus horas o cerro), su
        // parte liberada se reparte entre las que quedan activas, proporcional al peso de
        // cada una — nunca al pool mientras siga habiendo alguna activa con la que
        // compartia (D18, caso Shapecorp/PRODISMO, generalizado a N asignaciones). Si esta
        // asignacion siempre fue la unica de la persona, se preserva el diseno original:
        // su remanente sigue yendo al pool del area.
        const vigentesDeclaradas = asignaciones.filter(
          (p) => p.peso !== null && dentroDeRango(dia, p.rangoDeclarado),
        );
        const sumaExplicitaOriginal = explicitas.reduce((s, p) => s + (p.peso ?? 0), 0);
        const huboConcluidas = vigentesDeclaradas.length > explicitas.length;
        // Solo se redistribuye hacia ARRIBA: si las que siguen activas ya suman 1 o mas, se queda
        // como esta y la sobreasignacion se ve (nunca se achica un exceso real a 100 %, seccion 19).
        const factorRedistribucion =
          huboConcluidas && sumaExplicitaOriginal > EPS && sumaExplicitaOriginal < 1 ? 1 / sumaExplicitaOriginal : 1;
        const sumaExplicita = sumaExplicitaOriginal * factorRedistribucion;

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
          horasAlPool += pedidas - horas;
          acumular(horasPorAsignacionLocal, p, horas);
          return horas;
        };

        for (const p of explicitas) {
          const pesoEfectivo = (p.peso ?? 0) * factorRedistribucion;
          const horas = acotarAlTope(p, (porDia * pesoEfectivo) / divisor);
          acumular(horasPorItemLocal, p.itemId, horas);
          acumular(pesoAcumuladoPorItem, p.itemId, pesoEfectivo);
          horasEnAsignaciones += horas;
          itemsConDirecta.add(p.itemId);
        }

        if (sinPeso.length > 0) {
          const pesoCadaUna = remanente / sinPeso.length;
          for (const p of sinPeso) {
            const horas = acotarAlTope(p, (porDia * pesoCadaUna) / divisor);
            acumular(horasPorItemLocal, p.itemId, horas);
            acumular(pesoAcumuladoPorItem, p.itemId, pesoCadaUna);
            horasEnAsignaciones += horas;
            itemsConDirecta.add(p.itemId);
          }
        } else {
          horasAlPool += (porDia * remanente) / divisor;
        }
      }

      // Lo que la persona no reservó alimenta el pool de SU área / subárea (D12).
      if (horasAlPool > EPS) {
        acumular(
          poolDisponible,
          clavePoolDeColaborador(colaborador.area, colaborador.subarea),
          horasAlPool,
        );
      }

      for (const [itemId, horas] of horasPorItemLocal) acumular(directasPedidas, itemId, horas);

      registros.push({
        colaborador,
        detalle,
        horasPorItem: horasPorItemLocal,
        pesoPorItem: pesoAcumuladoPorItem,
        horasPorAsignacion: horasPorAsignacionLocal,
        horasAlPool,
        demandaAcumulada,
      });
      void horasEnAsignaciones; // se recalcula despues de acotar, en el Paso 2b
    }

    // ---- Paso 2: consumir las horas directas, sin pasarse de lo que falta
    for (const [itemId, horas] of directasPedidas) acumular(ofrecidoPorItem, itemId, horas);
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

      for (const [itemId, horas] of registro.horasPorItem) {
        const pedidas = directasPedidas.get(itemId) ?? 0;
        const usadas = directasAplicadas.get(itemId) ?? 0;
        const factor = pedidas <= EPS ? 0 : usadas / pedidas;
        const ajustado = horas * factor;
        if (ajustado > EPS) horasPorItemAjustado[itemId] = ajustado;
        horasConsumidas += ajustado;
        horasNoConsumidas += horas - ajustado;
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
        acumular(
          poolDisponible,
          clavePoolDeColaborador(registro.colaborador.area, registro.colaborador.subarea),
          horasNoConsumidas,
        );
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

    // ---- Paso 3: reparto del pool (sección 8): primero por subárea, después por área
    repartirPool(
      escenario,
      estados,
      poolDisponible,
      diasActivosPorItem,
      itemsConDirecta,
      poolPorItem,
      ofrecidoPorItem,
      origenPoolPorItem,
    );

    // ---- Paso 4: registrar la semana de cada item y su fecha exacta de fin
    for (const estado of estados.values()) {
      const dias = diasActivosPorItem.get(estado.item.id);
      if (dias === undefined) continue; // el item no estaba activo esta semana

      const previo = acumuladoPrevio.get(estado.item.id) ?? 0;
      const totalSemana = estado.horasAsignadas - previo;
      estado.ofrecidoPorSemana.set(semana, ofrecidoPorItem.get(estado.item.id) ?? totalSemana);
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
        const ofrecido = ofrecidoPorItem.get(estado.item.id) ?? totalSemana;
        const proporcion = ofrecido <= EPS ? 1 : faltabanAlEmpezar / ofrecido;
        estado.fechaFinEstimada = diaDeCorteEnSemana(dias, proporcion);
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
        `"${item.nombre}" cerro el ${item.fechaFinReal} habiendo consumido ` +
          `${item.horasAsignadas.toFixed(1)} h de las ${item.horasTotales} h presupuestadas ` +
          `(${item.horasSinCubrir.toFixed(1)} h sin ejecutar).`,
      );
    } else {
      avisos.push(
        `"${item.nombre}" no llega a cubrir sus ${item.horasTotales} h dentro del horizonte calculado: ` +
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

    const peso = resolverPeso(asignacion, item, rangos, semanas, horasPorDia, avisos);
    // La parte del proyecto, en % (sobre las horas totales de hoy) o en horas fijas.
    const topePorcentaje = asignacion.topePorcentajeProyecto ?? null;
    const topeHoras =
      asignacion.topeHorasProyecto ?? (topePorcentaje === null ? null : topePorcentaje * item.horasTotalesProyecto);
    preparadas.push({
      itemId,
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

function resolverPeso(
  asignacion: Asignacion,
  item: ItemPlanificable,
  rangos: readonly Rango[],
  semanas: readonly SemanaISO[],
  horasPorDia: (colaboradorId: string, semana: SemanaISO) => number,
  avisos: string[],
): number | null {
  // Porcentaje de la persona: es el peso tal cual. Porcentaje del PROYECTO: se pasa a
  // horas sobre las horas totales del proyecto entero y de ahi se trata como horas.
  const porcentajeDelProyecto =
    asignacion.modo === 'porcentaje' && asignacion.porcentajeSobre === 'proyecto' && asignacion.pesoDedicacion !== null;
  if (asignacion.modo === 'porcentaje' && !porcentajeDelProyecto) return asignacion.pesoDedicacion;

  const horas = porcentajeDelProyecto
    ? asignacion.pesoDedicacion! * item.horasTotalesProyecto
    : (asignacion.horasAsignadas ?? 0);
  const disponible = capacidadEnRango(asignacion.colaboradorId, rangos, semanas, horasPorDia);
  if (disponible <= EPS) {
    avisos.push(
      `La asignacion cargada en horas de "${item.nombre}" no se puede convertir a dedicacion: ` +
        `la persona no tiene capacidad disponible en ese periodo.`,
    );
    return 0;
  }
  const peso = horas / disponible;
  if (peso > 1) {
    avisos.push(
      `La asignacion de ${horas} h en "${item.nombre}" supera la capacidad de la persona en ese ` +
        `periodo (${disponible.toFixed(1)} h disponibles): equivale al ${(peso * 100).toFixed(0)} %.`,
    );
  }
  return peso;
}

/** Capacidad efectiva de una persona dentro de uno o mas tramos, sumando día hábil por día hábil. */
function capacidadEnRango(
  colaboradorId: string,
  rangos: readonly Rango[],
  semanas: readonly SemanaISO[],
  horasPorDia: (colaboradorId: string, semana: SemanaISO) => number,
): number {
  let total = 0;
  for (const semana of semanas) {
    let dias = 0;
    for (const rango of rangos) dias += diasHabilesDeSemanaEn(semana, rango).length;
    if (dias === 0) continue;
    total += horasPorDia(colaboradorId, semana) * dias;
  }
  return total;
}

/**
 * Reparto del pool en dos etapas (sección 8, más la regla acordada para el caso mixto):
 *  1. Cada subárea reparte su capacidad libre entre los items de esa misma subárea que
 *     no tengan asignación directa activa esta semana.
 *  2. Lo que sobró de las subáreas, más la capacidad libre de los colaboradores sin
 *     subárea, se reparte entre los items del área que no tienen subárea definida.
 */
function repartirPool(
  escenario: Escenario,
  estados: ReadonlyMap<string, EstadoItem>,
  poolDisponible: ReadonlyMap<string, number>,
  diasActivosPorItem: ReadonlyMap<string, ISODate[]>,
  itemsConDirecta: ReadonlySet<string>,
  poolPorItem: Map<string, number>,
  ofrecidoPorItem: Map<string, number>,
  origenPorItem: Map<string, Map<string, number>>,
): void {
  /** Un item participa del pool esta semana si está activo, sin asignación directa y le falta trabajo. */
  const participa = (item: ItemPlanificable): boolean => {
    if (!diasActivosPorItem.has(item.id)) return false;
    if (itemsConDirecta.has(item.id)) return false;
    const estado = estados.get(item.id);
    return estado !== undefined && estado.horasRestantes > EPS;
  };

  /**
   * Entrega las horas de un pool a los candidatos y anota de qué origen salieron.
   * `composicion` dice cuántas horas del pool vienen de cada área / subárea: el pool de
   * un área puede mezclar horas de gente sin subárea con sobrantes de sus subáreas, y
   * en ese caso la atribución se hace en proporción a esa mezcla.
   */
  const entregar = (
    composicion: ReadonlyMap<string, number>,
    candidatos: readonly ItemPlanificable[],
  ): number => {
    const disponible = [...composicion.values()].reduce((s, h) => s + h, 0);
    if (disponible <= EPS || candidatos.length === 0) return disponible;

    const { repartido, ofrecido, sobrante } = repartirPorPrioridad(
      disponible,
      candidatos.map((item) => ({
        id: item.id,
        peso: item.pesoPrioridad,
        necesidad: estados.get(item.id)!.horasRestantes,
      })),
    );
    for (const [itemId, horas] of ofrecido) acumular(ofrecidoPorItem, itemId, horas);

    for (const [itemId, horas] of repartido) {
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
      for (const [clave, horasDeEseOrigen] of composicion) {
        acumular(origenes, clave, usadas * (horasDeEseOrigen / disponible));
      }
    }
    return sobrante;
  };

  // ---- Etapa 1: cada subárea reparte entre los items de su propia subárea
  const sobrantePorArea = new Map<string, Map<string, number>>();
  const anotarSobrante = (area: string, origen: string, horas: number): void => {
    let mapa = sobrantePorArea.get(area);
    if (mapa === undefined) {
      mapa = new Map<string, number>();
      sobrantePorArea.set(area, mapa);
    }
    acumular(mapa, origen, horas);
  };

  for (const [clave, disponible] of poolDisponible) {
    if (!clave.startsWith('S:')) continue;
    const { area, subarea } = partesDeClavePool(clave);
    const candidatos = escenario.items.filter(
      (i) => i.area === area && i.subarea === subarea && participa(i),
    );
    const sobrante = entregar(new Map([[clave, disponible]]), candidatos);
    if (sobrante > EPS) anotarSobrante(area, clave, sobrante);
  }

  // ---- Etapa 2: por área, sumando lo que sobró de las subáreas
  const areas = new Set<string>([
    ...[...poolDisponible.keys()].filter((k) => k.startsWith('A:')).map((k) => k.slice(2)),
    ...sobrantePorArea.keys(),
  ]);
  for (const area of areas) {
    const composicion = new Map<string, number>(sobrantePorArea.get(area) ?? []);
    const propias = poolDisponible.get(clavePoolArea(area)) ?? 0;
    if (propias > EPS) acumular(composicion, clavePoolArea(area), propias);
    if ([...composicion.values()].reduce((s, h) => s + h, 0) <= EPS) continue;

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
 * Horas acumuladas al cierre de un día exacto. La semana en la que cae la fecha se
 * prorratea por sus días hábiles hasta ese día, así un deadline que cae martes solo
 * cuenta lo que se logra hasta ese martes (sección 10). Se reparte lo que la capacidad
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
    const diasHastaFecha = diasHabilesDeSemanaEn(s.semana, { desde: null, hasta: fecha }).length;
    const diasDeLaSemana = diasHabilesActivosDeSemana(s.semana, estado.item).length;
    const fraccion = diasDeLaSemana === 0 ? 0 : Math.min(1, diasHastaFecha / diasDeLaSemana);
    const ofrecido = estado.ofrecidoPorSemana.get(s.semana) ?? s.horasTotales;
    total += Math.min(s.horasTotales, ofrecido * fraccion);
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
