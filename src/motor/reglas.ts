/**
 * Reglas de validación que se aplican al guardar, no al recalcular (sección 21).
 *
 * Viven acá, junto al motor, para que el panel de carga y el importador de Excel usen
 * exactamente las mismas: no debe ser posible cargar desde una pantalla un dato que
 * otra rechazaría (sección 24.6).
 */

import {
  diasHabilesDeSemanaEn,
  diferenciaEnDias,
  esFechaReal,
  lunesDe,
  rangoTocaSemana,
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
} from './capacidad';
import { horasFinalesEstimadasDe, resolutorDeItemId } from './escenario';
import { calcularFactoresEstacionales, factorEstacionalAplicable } from './estacional';
import { calcularConCotizaciones, calcularModoReal, esAbiertaEnHoras } from './motor';
import type { Asignacion, Colaborador, DatosModelo, ISODate, SemanaISO } from './tipos';

/** Cuántas semanas hacia adelante se revisa una asignación de vigencia abierta. */
const SEMANAS_MAXIMAS_A_REVISAR = 104;

export interface ViolacionSobreasignacion {
  semana: SemanaISO;
  /** Ocupación total pedida, en %. Siempre mayor que 100. */
  porcentajeTotal: number;
  excesoPuntos: number;
  /** Capacidad efectiva de la persona en esa semana. */
  capacidadHoras: number;
  /** Horas que la persona tiene realmente libres antes de esta asignación. */
  horasLibres: number;
  /** Horas por las que el pedido se excede. */
  horasDeExceso: number;
  /** Qué le está pidiendo cada asignación en esa semana. */
  detalle: Array<{ asignacionId: string; nombre: string; porcentaje: number }>;
}

export interface AsignacionPropuesta {
  /** Presente cuando se está editando una asignación existente: se la excluye del cálculo. */
  id?: string;
  colaboradorId: string;
  proyectoId: string | null;
  cotizacionId: string | null;
  fechaDesde: ISODate;
  fechaHasta: ISODate | null;
  modo: 'porcentaje' | 'horas';
  pesoDedicacion: number | null;
  horasAsignadas: number | null;
  /** Con `modo: 'porcentaje'`: de la persona (lo de siempre) o de las horas del proyecto. */
  porcentajeSobre?: 'persona' | 'proyecto';
  /** Tope de la parte del proyecto de esta persona (0 a 1 de las horas totales). Convive con la dedicacion. */
  topePorcentajeProyecto?: number | null;
  /** Lo mismo en horas fijas del proyecto. Una u otra, no las dos. */
  topeHorasProyecto?: number | null;
  /** Area que representa la persona en un proyecto con varias areas (nombre). */
  areaRepresentada?: string | null;
  subareaRepresentada?: string | null;
}

export interface ResultadoValidacion {
  /** `true` si el guardado puede seguir adelante. */
  valido: boolean;
  /** Motivos que impiden guardar. */
  errores: string[];
  /** Situaciones a mostrar sin bloquear (por ejemplo, en cotizaciones). */
  avisos: string[];
  violaciones: ViolacionSobreasignacion[];
}

// ---------------------------------------------------------------------------
// Validaciones de campos (sección 21)
// ---------------------------------------------------------------------------

export function validarRangoDeFechas(
  desde: ISODate | null,
  hasta: ISODate | null,
  etiquetaDesde = 'Fecha desde',
  etiquetaHasta = 'Fecha hasta',
): string[] {
  const errores: string[] = [];
  if (desde !== null && !esFechaReal(desde)) errores.push(`${etiquetaDesde} no es una fecha válida.`);
  if (hasta !== null && !esFechaReal(hasta)) errores.push(`${etiquetaHasta} no es una fecha válida.`);
  if (
    desde !== null &&
    hasta !== null &&
    esFechaReal(desde) &&
    esFechaReal(hasta) &&
    diferenciaEnDias(desde, hasta) < 0
  ) {
    errores.push(`${etiquetaDesde} (${desde}) no puede ser posterior a ${etiquetaHasta.toLowerCase()} (${hasta}).`);
  }
  return errores;
}

export function validarHorasPositivas(valor: number | null, etiqueta: string, obligatorio: boolean): string[] {
  if (valor === null) {
    return obligatorio ? [`${etiqueta} es obligatorio.`] : [];
  }
  if (!Number.isFinite(valor)) return [`${etiqueta} no es un número.`];
  if (valor < 0) return [`${etiqueta} no puede ser negativo.`];
  if (obligatorio && valor === 0) return [`${etiqueta} no puede ser cero.`];
  return [];
}

/**
 * Sección 21: no se puede asignar un colaborador a un proyecto en un rango de fechas
 * donde ya tiene fecha de baja cargada.
 */
export function validarContraFechaDeBaja(
  colaborador: Colaborador,
  fechaDesde: ISODate,
  fechaHasta: ISODate | null = null,
  controlarFin = false,
): string[] {
  if (colaborador.fechaBaja === null) return [];
  if (diferenciaEnDias(colaborador.fechaBaja, fechaDesde) > 0) {
    return [
      `${colaborador.nombre} tiene fecha de baja ${colaborador.fechaBaja}, anterior al inicio de la asignación (${fechaDesde}).`,
    ];
  }
  // Una asignacion que sigue despues de la baja (o que no tiene fin) cae en un rango en el que el colaborador ya no esta.
  if (controlarFin && (fechaHasta === null || diferenciaEnDias(colaborador.fechaBaja, fechaHasta) > 0)) {
    return [
      `${colaborador.nombre} tiene fecha de baja ${colaborador.fechaBaja}: la asignación tiene que terminar ese día o antes ` +
        '(completa la Fecha hasta).',
    ];
  }
  return [];
}

/**
 * Un parametro fuera de rango rompe el calculo de todo el modelo (una eficiencia negativa deja
 * la capacidad en negativo; una jornada en 0 se usa como divisor). Rangos acordados con el usuario.
 */
export function validarRangoDeParametro(clave: string, valor: number): string[] {
  switch (clave) {
    case 'eficiencia_base':
      return valor > 0 && valor <= 1
        ? []
        : ['La eficiencia base tiene que ser mayor que 0 y como máximo 1 (0,8 equivale al 80 %).'];
    case 'jornada_estandar_semanal':
      return valor > 0 ? [] : ['La jornada semanal estándar tiene que ser mayor que 0.'];
    case 'objetivo_ocupacion':
      return valor >= 0 && valor <= 1 ? [] : ['El objetivo de ocupación tiene que ir de 0 a 100 % (por ejemplo 80 %).'];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Regla de sobreasignación (secciones 7.1 y 7.2, con el criterio de D18)
// ---------------------------------------------------------------------------

/** Lo mínimo de una asignación que hace falta para saber a qué item (proyecto, cotización o una de sus áreas) cuelga. */
type AsignacionConDestino = Pick<
  Asignacion,
  'colaboradorId' | 'proyectoId' | 'cotizacionId' | 'areaRepresentada' | 'subareaRepresentada'
>;

/** Identificador con el que la asignación que se está por guardar entra en la corrida del motor. */
const ID_ASIGNACION_PROPUESTA = '__propuesta__';

/**
 * Fin de cada item (el real si el proyecto ya cerró, si no el estimado) tal como lo calcula el motor con lo que ya está
 * cargado MÁS la asignación que se está por guardar. Una asignación sin fecha "hasta" dura hasta ese fin, no hasta la fecha
 * límite del proyecto (decisión del usuario, N-1): así el cierre de cada asignación depende solo de ella y de su proyecto,
 * y no de cuál se cargó antes.
 *
 * Devuelve `null` para un item que el motor no llega a terminar. La corrida del motor se hace recién
 * cuando hace falta (una asignación con fecha "hasta" cargada en porcentaje, sin otras abiertas, no la necesita).
 */
function crearBuscadorDeFin(
  datos: DatosModelo,
  propuesta: AsignacionPropuesta,
  hoy: ISODate,
): (a: AsignacionConDestino) => ISODate | null {
  let finPorItem: Map<string, ISODate | null> | null = null;
  let itemDe: ((a: Asignacion) => string | null) | null = null;

  const calcular = (): void => {
    const propia: Asignacion = {
      id: propuesta.id ?? ID_ASIGNACION_PROPUESTA,
      colaboradorId: propuesta.colaboradorId,
      proyectoId: propuesta.proyectoId,
      cotizacionId: propuesta.cotizacionId,
      fechaDesde: propuesta.fechaDesde,
      fechaHasta: propuesta.fechaHasta,
      modo: propuesta.modo,
      pesoDedicacion: propuesta.pesoDedicacion,
      horasAsignadas: propuesta.horasAsignadas,
      porcentajeSobre: propuesta.porcentajeSobre,
      topePorcentajeProyecto: propuesta.topePorcentajeProyecto,
      topeHorasProyecto: propuesta.topeHorasProyecto,
      areaRepresentada: propuesta.areaRepresentada,
      subareaRepresentada: propuesta.subareaRepresentada,
    };
    const esDeProyecto = propuesta.proyectoId !== null;
    const conPropuesta: DatosModelo = {
      ...datos,
      asignaciones: esDeProyecto
        ? [...datos.asignaciones.filter((a) => a.id !== propia.id), propia]
        : datos.asignaciones,
      asignacionesCotizacion: esDeProyecto
        ? datos.asignacionesCotizacion
        : [...datos.asignacionesCotizacion.filter((a) => a.id !== propia.id), propia],
    };
    const opciones = { hoy };
    const mapa = new Map<string, ISODate | null>();
    // Los proyectos reales se miden sin ninguna cotización: una cotización nunca los mueve (N-3).
    const real = calcularModoReal(conPropuesta, opciones);
    for (const i of real.items) mapa.set(i.id, i.fechaFinReal ?? i.fechaFinEstimada);
    // La asignación propuesta a una cotización: el fin de esa cotización sale de su propio escenario.
    if (!esDeProyecto) {
      const escenario = calcularConCotizaciones(conPropuesta, [propuesta.cotizacionId!], opciones);
      for (const i of escenario.items) if (i.tipo === 'cotizacion') mapa.set(i.id, i.fechaFinEstimada);
    }
    finPorItem = mapa;
    itemDe = resolutorDeItemId(conPropuesta);
  };

  return (a) => {
    if (finPorItem === null || itemDe === null) calcular();
    const itemId = itemDe!(a as Asignacion);
    return itemId === null ? null : (finPorItem!.get(itemId) ?? null);
  };
}

type Destino = Pick<AsignacionPropuesta, 'proyectoId' | 'cotizacionId'>;

/**
 * Horas totales del proyecto o cotizacion al que apunta la asignacion, sumando todas sus
 * areas: las mismas que usa el motor (la proyeccion de cada area si tiene consumidas y
 * avance, o su presupuesto si no).
 */
export function horasTotalesDelDestino(datos: DatosModelo, destino: Destino): number {
  if (destino.proyectoId !== null) {
    const p = datos.proyectos.find((x) => x.id === destino.proyectoId);
    if (p === undefined) return 0;
    const tramos = p.tramos ?? [];
    if (tramos.length >= 2) {
      return tramos.reduce((s, t) => s + (horasFinalesEstimadasDe(t) ?? t.horasPresupuestadas), 0);
    }
    return horasFinalesEstimadasDe(p) ?? p.horasPresupuestadas;
  }
  const c = datos.cotizaciones.find((x) => x.id === destino.cotizacionId);
  if (c === undefined) return 0;
  const tramos = c.tramos ?? [];
  return tramos.length >= 2 ? tramos.reduce((s, t) => s + t.horasTotales, 0) : c.horasTotales;
}

/** Areas del proyecto o cotizacion cuando tiene varias; vacio si tiene una sola. */
function areasDelDestino(datos: DatosModelo, destino: Destino): Array<{ area: string; subarea: string | null }> {
  const tramos =
    destino.proyectoId !== null
      ? datos.proyectos.find((x) => x.id === destino.proyectoId)?.tramos
      : datos.cotizaciones.find((x) => x.id === destino.cotizacionId)?.tramos;
  return tramos !== undefined && tramos.length >= 2 ? tramos.map((t) => ({ area: t.area, subarea: t.subarea })) : [];
}

/** Horas del destino que esta asignacion "toma" a nombre de una persona (las de persona en % no se cuentan: dependen del tiempo). */
function horasFijasDeAsignacion(a: Asignacion | AsignacionPropuesta, totalDelDestino: number): number {
  const tope = a.topePorcentajeProyecto ?? null;
  const horasDelTope = a.topeHorasProyecto ?? (tope === null ? null : tope * totalDelDestino);
  if (a.modo === 'horas') {
    const horas = a.horasAsignadas ?? 0;
    return horasDelTope === null ? horas : Math.min(horas, horasDelTope);
  }
  if (a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null) return a.pesoDedicacion * totalDelDestino;
  return horasDelTope ?? 0;
}

/** Dedicación sin número fijo: sin porcentaje cargado, o en horas sin fecha "hasta" (ver `esAbiertaEnHoras`). */
function esSinPeso(a: Asignacion | AsignacionPropuesta): boolean {
  if (esAbiertaEnHoras(a)) return true;
  return a.modo === 'porcentaje' && a.pesoDedicacion === null;
}

function rangoDeAsignacion(a: Asignacion | AsignacionPropuesta): Rango {
  return { desde: a.fechaDesde, hasta: a.fechaHasta };
}

/**
 * Vigencia real de una asignacion: la declarada, recortada por la fecha de fin real del proyecto
 * (un proyecto terminado ya no consume la capacidad de nadie, D20). `null` si el proyecto cerro
 * antes de que la asignacion empezara.
 */
function rangoEfectivo(a: Asignacion | AsignacionPropuesta, datos: DatosModelo): Rango | null {
  const base = rangoDeAsignacion(a);
  if (a.proyectoId === null) return base;
  const fin = datos.proyectos.find((p) => p.id === a.proyectoId)?.fechaFinReal ?? null;
  if (fin === null) return base;
  if (diferenciaEnDias(a.fechaDesde, fin) < 0) return null;
  if (base.hasta === null || diferenciaEnDias(fin, base.hasta) > 0) return { desde: base.desde, hasta: fin };
  return base;
}

/**
 * Tramos en los que el destino de la asignación consume capacidad, igual que el motor (`ventanasActivas`): desde el inicio
 * del proyecto o cotización, hasta su fin real, menos las pausas (D20, D32). Sin esto, la conversión de horas a porcentaje
 * contaba días anteriores al inicio o pausados, que el motor descarta (H-HORAS-VENTANA).
 */
function ventanasDelDestino(a: Asignacion | AsignacionPropuesta, datos: DatosModelo, conFinReal = true): Rango[] {
  if (a.proyectoId !== null) {
    const p = datos.proyectos.find((x) => x.id === a.proyectoId);
    if (p === undefined) return [{ desde: null, hasta: null }];
    return restarIntervalos(
      { desde: p.fechaInicio, hasta: conFinReal ? (p.fechaFinReal ?? null) : null },
      p.pausas.map((x) => ({ desde: x.desde, hasta: x.hasta })),
    );
  }
  const c = datos.cotizaciones.find((x) => x.id === a.cotizacionId);
  return [{ desde: c?.fechaInicio ?? null, hasta: null }];
}

/** Intersección de dos rangos (`null` = sin límite); `null` si no se tocan. */
function interseccionDeRangos(a: Rango, b: Rango): Rango | null {
  const desde =
    a.desde === null ? b.desde : b.desde === null ? a.desde : diferenciaEnDias(a.desde, b.desde) > 0 ? b.desde : a.desde;
  const hasta =
    a.hasta === null ? b.hasta : b.hasta === null ? a.hasta : diferenciaEnDias(a.hasta, b.hasta) < 0 ? b.hasta : a.hasta;
  if (desde !== null && hasta !== null && diferenciaEnDias(desde, hasta) < 0) return null;
  return { desde, hasta };
}

function nombreDelDestino(a: Asignacion | AsignacionPropuesta, datos: DatosModelo): string {
  if (a.proyectoId !== null) {
    return datos.proyectos.find((p) => p.id === a.proyectoId)?.nombre ?? 'proyecto';
  }
  return datos.cotizaciones.find((c) => c.id === a.cotizacionId)?.nombre ?? 'cotizacion';
}

/**
 * Comprueba la regla del 100 % para una asignación que se está por guardar.
 *
 * Según D18, la violación existe cuando la suma de los pesos **explícitos** de esa
 * persona supera 1,00 en alguna semana. Las asignaciones sin peso se reparten lo que
 * quedó libre, así que por sí solas nunca sobreasignan.
 *
 * Una dedicación cargada en horas se convierte a porcentaje con la capacidad efectiva
 * real de esa persona en ese período puntual (sección 6).
 */
export function validarSobreasignacion(
  datos: DatosModelo,
  propuesta: AsignacionPropuesta,
  hoy: ISODate,
): ViolacionSobreasignacion[] {
  const colaborador = datos.colaboradores.find((c) => c.id === propuesta.colaboradorId);
  if (colaborador === undefined) return [];

  const indices = {
    ausencias: indexarAusencias(datos.ausencias),
    excepciones: indexarExcepciones(datos.excepciones),
  };
  const semanaActual = lunesDe(hoy);
  const factores = calcularFactoresEstacionales(datos, semanaActual, indices);

  // Una dedicación sin peso (exclusiva) nunca suma un número fijo: por sí sola no sobreasigna, no hay nada que revisar.
  // Incluye las cargadas en horas sin fecha "hasta" (D53).
  if (esSinPeso(propuesta)) return [];

  const finDe = crearBuscadorDeFin(datos, propuesta, hoy);
  /**
   * Vigencia con la que cuenta una asignación: la declarada recortada por el fin real del proyecto y, si no tiene fecha
   * "hasta", por el fin estimado de su proyecto (N-1). Cada asignación se cierra con lo suyo, así el resultado no
   * cambia según cuál se haya cargado primero. `null` = ya había terminado cuando empezaba. Para la asignación que se
   * está por guardar nunca queda vacía: se revisa al menos su primer día, para que esa semana se valide.
   */
  const vigencias = new Map<Asignacion | AsignacionPropuesta, Rango | null>();
  const vigenciaDe = (a: Asignacion | AsignacionPropuesta): Rango | null => {
    if (vigencias.has(a)) return vigencias.get(a)!;
    const base = rangoEfectivo(a, datos);
    let vigencia: Rango | null = null;
    if (base !== null) {
      const hasta = base.hasta ?? finDe(a) ?? sumarDias(a.fechaDesde, SEMANAS_MAXIMAS_A_REVISAR * 7);
      vigencia = diferenciaEnDias(a.fechaDesde, hasta) < 0 ? null : { desde: base.desde, hasta };
    }
    if (vigencia === null && a === propuesta) vigencia = { desde: a.fechaDesde, hasta: a.fechaDesde };
    vigencias.set(a, vigencia);
    return vigencia;
  };

  const capacidadDe = (
    semana: SemanaISO,
  ): { horas: number; porDia: number; dias: number; diasActivos: readonly ISODate[] } => {
    const detalle = calcularCapacidadSemanal({
      colaborador,
      semana,
      ausencia: indices.ausencias.get(claveAusencia(colaborador.id, semana)),
      horasExcepcion: indices.excepciones.get(semana) ?? 0,
      parametros: datos.parametros,
      semanaActual,
      factorEstacional: factorEstacionalAplicable(factores, colaborador, semana),
    });
    const dias = detalle.diasActivos.length;
    return {
      horas: detalle.horasEfectivas,
      porDia: dias === 0 ? 0 : detalle.horasEfectivas / dias,
      dias,
      diasActivos: detalle.diasActivos,
    };
  };

  // Solo las asignaciones CONFIRMADAS de esa persona compiten en esta validación: una
  // asignación real no se rechaza por lo que pida una cotización (sección 7.2).
  const existentes = datos.asignaciones.filter(
    (a) => a.colaboradorId === propuesta.colaboradorId && a.id !== propuesta.id,
  );

  const desde = lunesDe(propuesta.fechaDesde);
  const hasta = vigenciaDe(propuesta)!.hasta!;
  const semanas = semanasEntre(desde, hasta).slice(0, SEMANAS_MAXIMAS_A_REVISAR);

  const pesoEn = (
    a: Asignacion | AsignacionPropuesta,
    semana: SemanaISO,
    capacidad: { porDia: number },
  ): number | null => {
    // Sin peso: porcentaje vacío, o cargada en horas sin fecha "hasta" (D53). Se lleva el remanente, no sobreasigna.
    if (esSinPeso(a)) return null;
    const porcentajeDelProyecto = a.modo === 'porcentaje' && a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null;
    if (a.modo === 'porcentaje' && !porcentajeDelProyecto) return a.pesoDedicacion;
    // Cargada en horas (o como % del proyecto, que son horas) CON fecha "hasta": se convierte usando la
    // capacidad real del rango completo.
    const horas = porcentajeDelProyecto ? a.pesoDedicacion! * horasTotalesDelDestino(datos, a) : (a.horasAsignadas ?? 0);
    // Un proyecto que cerró antes de que la asignación empezara no le pide nada a la persona.
    const base = rangoEfectivo(a, datos);
    if (base === null) return null;
    // Igual que el motor: el porcentaje se mide sobre la ventana DECLARADA, sin recortarla por el fin real del proyecto
    // (al cerrarse queda la "foto" como estaba, D65). Con fecha "hasta" la ventana siempre está cerrada.
    const rango: Rango = { desde: a.fechaDesde, hasta: a.fechaHasta ?? base.hasta };
    if (rango.hasta === null || diferenciaEnDias(a.fechaDesde, rango.hasta) < 0) return null;
    // Igual que el motor: solo cuentan los días en que el destino está activo (desde su inicio, sin pausas).
    const rangos = ventanasDelDestino(a, datos, false)
      .map((v) => interseccionDeRangos(rango, v))
      .filter((r): r is Rango => r !== null);
    let disponible = 0;
    for (const s of semanasEntre(lunesDe(a.fechaDesde), rango.hasta!)) {
      const { porDia, diasActivos } = capacidadDe(s);
      // Solo cuentan los días en que la persona está vigente (alta / baja): los demás no suman capacidad (N-2).
      let dias = 0;
      for (const r of rangos) dias += diasHabilesDeSemanaEn(s, r).filter((d) => diasActivos.includes(d)).length;
      if (dias === 0) continue;
      disponible += porDia * dias;
    }
    void semana;
    void capacidad;
    return disponible <= 0 ? null : horas / disponible;
  };

  const violaciones: ViolacionSobreasignacion[] = [];

  /** Días en que el destino de la asignación está en curso (desde su inicio, sin pausas): fuera de ellos no pide nada. */
  const ventanasPorAsignacion = new Map<Asignacion | AsignacionPropuesta, Rango[]>();
  const ventanasDe = (a: Asignacion | AsignacionPropuesta): Rango[] => {
    let v = ventanasPorAsignacion.get(a);
    if (v === undefined) {
      v = ventanasDelDestino(a, datos);
      ventanasPorAsignacion.set(a, v);
    }
    return v;
  };
  for (const semana of semanas) {
    if (!rangoTocaSemana(semana, rangoDeAsignacion(propuesta))) continue;
    const capacidad = capacidadDe(semana);
    if (capacidad.dias === 0) continue;

    // Pesos de la semana: cada asignación pesa lo mismo todos sus días; lo que cambia día a día es cuáles están en curso.
    const delaSemana: Array<{ a: Asignacion | AsignacionPropuesta; vigencia: Rango; id: string; nombre: string; peso: number }> = [];
    for (const a of existentes) {
      const rango = vigenciaDe(a);
      if (rango === null || !rangoTocaSemana(semana, rango)) continue;
      const peso = pesoEn(a, semana, capacidad);
      if (peso === null) continue; // sin peso explicito: se lleva el remanente, no sobreasigna
      delaSemana.push({ a, vigencia: rango, id: a.id, nombre: nombreDelDestino(a, datos), peso });
    }
    const pesoPropuesto = pesoEn(propuesta, semana, capacidad);
    if (pesoPropuesto === null) continue;
    delaSemana.push({
      a: propuesta,
      vigencia: vigenciaDe(propuesta)!,
      id: propuesta.id ?? 'nueva',
      nombre: nombreDelDestino(propuesta, datos),
      peso: pesoPropuesto,
    });

    // La semana se mide completa: solo compiten las asignaciones cuyo proyecto o cotización está en curso
    // en algún momento de ESA semana dentro de su vigencia (un proyecto que todavía no empezó, o que está pausado toda
    // la semana, no le pide nada a la persona). Los pesos no se achican por día: lun-mie 80 % + jue-vie 80 % se rechaza.
    const activas = delaSemana.filter((x) =>
      ventanasDe(x.a).some((v) => {
        const comun = interseccionDeRangos(x.vigencia, v);
        return comun !== null && rangoTocaSemana(semana, comun);
      }),
    );
    if (!activas.some((x) => x.a === propuesta)) continue;
    const suma = activas.reduce((t, x) => t + x.peso, 0);
    if (suma <= 1 + 1e-9) continue;

    const sumaPrevia = suma - pesoPropuesto;
    violaciones.push({
      semana,
      porcentajeTotal: suma * 100,
      excesoPuntos: (suma - 1) * 100,
      capacidadHoras: capacidad.horas,
      horasLibres: Math.max(0, capacidad.horas * (1 - sumaPrevia)),
      horasDeExceso: capacidad.horas * (suma - 1),
      detalle: activas.map((x) => ({
        asignacionId: x.id,
        nombre: x.nombre,
        porcentaje: x.peso * 100,
      })),
    });
  }

  return violaciones;
}

/**
 * Valida una asignación completa antes de guardarla.
 *
 * - Si es CONFIRMADA (cuelga de un proyecto), la sobreasignación **bloquea** el
 *   guardado y el mensaje dice cuánta capacidad libre queda y por cuánto se excede
 *   (sección 7.1).
 * - Si es POTENCIAL (cuelga de una cotización), la sobreasignación solo **avisa**:
 *   mostrar el riesgo es justamente para lo que existe el módulo (sección 7.2).
 */
export function validarAsignacion(
  datos: DatosModelo,
  propuesta: AsignacionPropuesta,
  hoy: ISODate,
): ResultadoValidacion {
  const errores: string[] = [];
  const avisos: string[] = [];

  const colaborador = datos.colaboradores.find((c) => c.id === propuesta.colaboradorId);
  if (colaborador === undefined) {
    errores.push('El colaborador indicado no existe.');
  }
  if ((propuesta.proyectoId === null) === (propuesta.cotizacionId === null)) {
    errores.push('La asignación tiene que colgar de un proyecto o de una cotización, no de ambos.');
  }
  if (propuesta.proyectoId !== null && !datos.proyectos.some((p) => p.id === propuesta.proyectoId)) {
    errores.push('El proyecto indicado no existe.');
  }
  if (propuesta.cotizacionId !== null && !datos.cotizaciones.some((c) => c.id === propuesta.cotizacionId)) {
    errores.push('La cotización indicada no existe.');
  }

  errores.push(...validarRangoDeFechas(propuesta.fechaDesde, propuesta.fechaHasta, 'Fecha desde', 'Fecha hasta'));

  if (propuesta.porcentajeSobre === 'proyecto' && propuesta.modo !== 'porcentaje') {
    errores.push('El porcentaje del proyecto solo se carga como porcentaje, no en horas.');
  }
  if (propuesta.modo === 'porcentaje' && propuesta.porcentajeSobre === 'proyecto') {
    if (propuesta.pesoDedicacion === null || propuesta.pesoDedicacion <= 0) {
      errores.push('El porcentaje del proyecto es obligatorio y tiene que ser mayor que cero.');
    }
  }
  const tope = propuesta.topePorcentajeProyecto ?? null;
  const topeHoras = propuesta.topeHorasProyecto ?? null;
  if (tope !== null && topeHoras !== null) {
    errores.push('La parte del proyecto se carga en porcentaje o en horas, no en las dos.');
  }
  if (topeHoras !== null && (!Number.isFinite(topeHoras) || topeHoras <= 0)) {
    errores.push('Las horas de la parte del proyecto tienen que ser mayores que cero.');
  }
  if (tope !== null) {
    if (propuesta.porcentajeSobre === 'proyecto') {
      errores.push('El porcentaje del proyecto se carga en su propio campo, junto a la dedicación de la persona.');
    }
    if (!Number.isFinite(tope) || tope <= 0) {
      errores.push('El porcentaje del proyecto tiene que ser mayor que cero.');
    } else if (tope > 1) {
      errores.push('El porcentaje del proyecto no puede pasar del 100 %.');
    }
  }
  if (propuesta.modo === 'porcentaje') {
    if (propuesta.pesoDedicacion !== null) {
      if (!Number.isFinite(propuesta.pesoDedicacion) || propuesta.pesoDedicacion < 0) {
        errores.push('La dedicación no puede ser negativa.');
      } else if (propuesta.pesoDedicacion > 1) {
        errores.push('La dedicación se carga en escala 0 a 1: un 50 % es 0,5.');
      }
    }
    if (propuesta.horasAsignadas !== null) {
      errores.push('Con dedicación por porcentaje no se cargan horas asignadas.');
    }
  } else {
    errores.push(...validarHorasPositivas(propuesta.horasAsignadas, 'Horas asignadas', true));
    if (propuesta.pesoDedicacion !== null) {
      errores.push('Con dedicación por horas no se carga porcentaje.');
    }
  }

  if (colaborador !== undefined) {
    errores.push(...validarContraFechaDeBaja(colaborador, propuesta.fechaDesde, propuesta.fechaHasta, true));
  }

  // Proyecto o cotizacion con varias areas: la persona aporta al area que representa.
  const areasDelProyecto = areasDelDestino(datos, propuesta);
  if (areasDelProyecto.length >= 2) {
    const representada = propuesta.areaRepresentada ?? null;
    if (representada !== null) {
      const subarea = propuesta.subareaRepresentada ?? null;
      const existe = areasDelProyecto.some((t) => t.area === representada && (subarea === null || t.subarea === subarea));
      if (!existe) errores.push('El área que representa la persona no es una de las áreas de este proyecto.');
    } else if (colaborador !== undefined && !areasDelProyecto.some((t) => t.area === colaborador.area)) {
      errores.push(
        `${colaborador.nombre} es de ${colaborador.area}, que no es una de las áreas de este proyecto: elegí cuál representa.`,
      );
    }
  }

  if (errores.length > 0) {
    return { valido: false, errores, avisos, violaciones: [] };
  }

  // Tope de horas del proyecto: lo que se les asigna a las personas en horas, o como % del
  // proyecto, no puede pasar de las horas del proyecto (100 %).
  const propias = horasFijasDeAsignacion(propuesta, horasTotalesDelDestino(datos, propuesta));
  if (propias > 0) {
    const total = horasTotalesDelDestino(datos, propuesta);
    const hermanas =
      propuesta.proyectoId !== null
        ? datos.asignaciones.filter((a) => a.proyectoId === propuesta.proyectoId)
        : datos.asignacionesCotizacion.filter((a) => a.cotizacionId === propuesta.cotizacionId);
    const suma = propias + hermanas.filter((a) => a.id !== propuesta.id).reduce((s, a) => s + horasFijasDeAsignacion(a, total), 0);
    if (suma > total + 1e-6) {
      const nombre = nombreDelDestino(propuesta, datos);
      const mensaje =
        `Las horas asignadas a personas en "${nombre}" sumarían ${suma.toFixed(1)} h, el ${((suma / total) * 100).toFixed(0)} % de las ` +
        `${total.toFixed(1)} h del proyecto: no pueden superar el 100 %.`;
      // Bloquea tanto en proyectos como en cotizaciones (decision del usuario, D45).
      errores.push(`${mensaje} Ajusta las horas o el porcentaje antes de guardar.`);
      return { valido: false, errores, avisos, violaciones: [] };
    }
  }

  const violaciones = validarSobreasignacion(datos, propuesta, hoy);

  if (violaciones.length > 0) {
    const peor = violaciones.reduce((p, v) => (v.excesoPuntos > p.excesoPuntos ? v : p));
    const mensaje =
      `${colaborador?.nombre ?? 'El colaborador'} quedaría al ${peor.porcentajeTotal.toFixed(0)} % ` +
      `en la semana del ${peor.semana}: excede en ${peor.excesoPuntos.toFixed(0)} puntos ` +
      `(${peor.horasDeExceso.toFixed(1)} h). Capacidad libre real esa semana: ` +
      `${peor.horasLibres.toFixed(1)} h de ${peor.capacidadHoras.toFixed(1)} h. ` +
      `Afecta ${violaciones.length} semana(s).`;

    // Sección 7.1: en un proyecto no hay forma de forzar el guardado. Decisión del usuario (2026-11-05):
    // en una cotización también se rechaza, para que lo corrija quien la carga (antes solo avisaba, 7.2).
    errores.push(`${mensaje} Ajusta el porcentaje o las fechas antes de guardar.`);
    return { valido: false, errores, avisos, violaciones };
  }

  return { valido: true, errores, avisos, violaciones };
}
