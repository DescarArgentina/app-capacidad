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
  lunesDe,
  rangoTocaSemana,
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
import { horasFinalesEstimadasDe } from './escenario';
import { calcularFactoresEstacionales, factorEstacionalAplicable } from './estacional';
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

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function validarRangoDeFechas(
  desde: ISODate | null,
  hasta: ISODate | null,
  etiquetaDesde = 'Fecha desde',
  etiquetaHasta = 'Fecha hasta',
): string[] {
  const errores: string[] = [];
  if (desde !== null && !RE_FECHA.test(desde)) errores.push(`${etiquetaDesde} no es una fecha valida.`);
  if (hasta !== null && !RE_FECHA.test(hasta)) errores.push(`${etiquetaHasta} no es una fecha valida.`);
  if (
    desde !== null &&
    hasta !== null &&
    RE_FECHA.test(desde) &&
    RE_FECHA.test(hasta) &&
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
  if (!Number.isFinite(valor)) return [`${etiqueta} no es un numero.`];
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
      `${colaborador.nombre} tiene fecha de baja ${colaborador.fechaBaja}, anterior al inicio de la asignacion (${fechaDesde}).`,
    ];
  }
  // Una asignacion que sigue despues de la baja (o que no tiene fin) cae en un rango en el que el colaborador ya no esta.
  if (controlarFin && (fechaHasta === null || diferenciaEnDias(colaborador.fechaBaja, fechaHasta) > 0)) {
    return [
      `${colaborador.nombre} tiene fecha de baja ${colaborador.fechaBaja}: la asignacion tiene que terminar ese dia o antes ` +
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
        : ['La eficiencia base tiene que ser mayor que 0 y como maximo 1 (0,8 equivale al 80 %).'];
    case 'jornada_estandar_semanal':
      return valor > 0 ? [] : ['La jornada semanal estandar tiene que ser mayor que 0.'];
    case 'objetivo_horas_semana':
    case 'objetivo_horas_trimestre':
      return valor >= 0 ? [] : ['El objetivo de horas no puede ser negativo.'];
    case 'horizonte_semanas':
      return Number.isInteger(valor) && valor > 0 ? [] : ['El horizonte tiene que ser un numero entero de semanas, mayor que 0.'];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Regla de sobreasignación (secciones 7.1 y 7.2, con el criterio de D18)
// ---------------------------------------------------------------------------

/**
 * Cierre efectivo de una asignación de vigencia abierta, para poder revisarla.
 *
 * El resultado nunca puede ser anterior a `fechaDesde`: si el proyecto tiene una
 * fecha límite o de fin real que ya quedó en el pasado respecto del inicio de esta
 * asignación (por ejemplo, se está cargando una asignación nueva sobre un proyecto
 * cuyo deadline ya venció), devolver esa fecha pasada dejaría la ventana de revisión
 * vacía y la sobreasignación se saltearía en silencio. En ese caso se usa al menos
 * la propia semana de `fechaDesde`, para que esa semana sí se valide.
 */
function cierreEfectivo(propuesta: AsignacionPropuesta, datos: DatosModelo): ISODate {
  const candidato = ((): ISODate => {
    if (propuesta.fechaHasta !== null) return propuesta.fechaHasta;
    if (propuesta.proyectoId !== null) {
      const proyecto = datos.proyectos.find((p) => p.id === propuesta.proyectoId);
      if (proyecto?.fechaFinReal != null) return proyecto.fechaFinReal;
      if (proyecto?.fechaDeadline != null) return proyecto.fechaDeadline;
    }
    if (propuesta.cotizacionId !== null) {
      const cotizacion = datos.cotizaciones.find((c) => c.id === propuesta.cotizacionId);
      if (cotizacion?.fechaDeadline != null) return cotizacion.fechaDeadline;
    }
    return sumarDias(propuesta.fechaDesde, SEMANAS_MAXIMAS_A_REVISAR * 7);
  })();
  return diferenciaEnDias(propuesta.fechaDesde, candidato) < 0 ? propuesta.fechaDesde : candidato;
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

  const capacidadDe = (semana: SemanaISO): { horas: number; porDia: number; dias: number } => {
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
    };
  };

  // Solo las asignaciones CONFIRMADAS de esa persona compiten en esta validación: una
  // asignación real no se rechaza por lo que pida una cotización (sección 7.2).
  const existentes = datos.asignaciones.filter(
    (a) => a.colaboradorId === propuesta.colaboradorId && a.id !== propuesta.id,
  );

  const desde = lunesDe(propuesta.fechaDesde);
  const hasta = cierreEfectivo(propuesta, datos);
  const semanas = semanasEntre(desde, hasta).slice(0, SEMANAS_MAXIMAS_A_REVISAR);

  const pesoEn = (
    a: Asignacion | AsignacionPropuesta,
    semana: SemanaISO,
    capacidad: { porDia: number },
  ): number | null => {
    const porcentajeDelProyecto = a.modo === 'porcentaje' && a.porcentajeSobre === 'proyecto' && a.pesoDedicacion !== null;
    if (a.modo === 'porcentaje' && !porcentajeDelProyecto) return a.pesoDedicacion;
    // Cargada en horas (o como % del proyecto, que son horas): se convierte usando la
    // capacidad real del rango completo.
    const horas = porcentajeDelProyecto ? a.pesoDedicacion! * horasTotalesDelDestino(datos, a) : (a.horasAsignadas ?? 0);
    const rango = rangoEfectivo(a, datos);
    if (rango === null) return null;
    let disponible = 0;
    for (const s of semanasEntre(lunesDe(a.fechaDesde), rango.hasta ?? hasta)) {
      const dias = diasHabilesDeSemanaEn(s, rango).length;
      if (dias === 0) continue;
      disponible += capacidadDe(s).porDia * dias;
    }
    void semana;
    void capacidad;
    return disponible <= 0 ? null : horas / disponible;
  };

  const violaciones: ViolacionSobreasignacion[] = [];

  for (const semana of semanas) {
    if (!rangoTocaSemana(semana, rangoDeAsignacion(propuesta))) continue;
    const capacidad = capacidadDe(semana);
    if (capacidad.dias === 0) continue;

    const activas: Array<{ id: string; nombre: string; peso: number }> = [];

    for (const a of existentes) {
      const rango = rangoEfectivo(a, datos);
      if (rango === null || !rangoTocaSemana(semana, rango)) continue;
      const peso = pesoEn(a, semana, capacidad);
      if (peso === null) continue; // sin peso explicito: se lleva el remanente, no sobreasigna
      activas.push({ id: a.id, nombre: nombreDelDestino(a, datos), peso });
    }

    const pesoPropuesto = pesoEn(propuesta, semana, capacidad);
    if (pesoPropuesto === null) continue;
    activas.push({
      id: propuesta.id ?? 'nueva',
      nombre: nombreDelDestino(propuesta, datos),
      peso: pesoPropuesto,
    });

    const suma = activas.reduce((t, a) => t + a.peso, 0);
    if (suma <= 1 + 1e-9) continue;

    const sumaPrevia = suma - pesoPropuesto;
    violaciones.push({
      semana,
      porcentajeTotal: suma * 100,
      excesoPuntos: (suma - 1) * 100,
      capacidadHoras: capacidad.horas,
      horasLibres: Math.max(0, capacidad.horas * (1 - sumaPrevia)),
      horasDeExceso: capacidad.horas * (suma - 1),
      detalle: activas.map((a) => ({
        asignacionId: a.id,
        nombre: a.nombre,
        porcentaje: a.peso * 100,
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
    errores.push('La asignacion tiene que colgar de un proyecto o de una cotizacion, no de ambos.');
  }
  if (propuesta.proyectoId !== null && !datos.proyectos.some((p) => p.id === propuesta.proyectoId)) {
    errores.push('El proyecto indicado no existe.');
  }
  if (propuesta.cotizacionId !== null && !datos.cotizaciones.some((c) => c.id === propuesta.cotizacionId)) {
    errores.push('La cotizacion indicada no existe.');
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
      errores.push('El porcentaje del proyecto se carga en su propio campo, junto a la dedicacion de la persona.');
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
        errores.push('La dedicacion no puede ser negativa.');
      } else if (propuesta.pesoDedicacion > 1) {
        errores.push('La dedicacion se carga en escala 0 a 1: un 50 % es 0,5.');
      }
    }
    if (propuesta.horasAsignadas !== null) {
      errores.push('Con dedicacion por porcentaje no se cargan horas asignadas.');
    }
  } else {
    errores.push(...validarHorasPositivas(propuesta.horasAsignadas, 'Horas asignadas', true));
    if (propuesta.pesoDedicacion !== null) {
      errores.push('Con dedicacion por horas no se carga porcentaje.');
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
      if (!existe) errores.push('El area que representa la persona no es una de las areas de este proyecto.');
    } else if (colaborador !== undefined && !areasDelProyecto.some((t) => t.area === colaborador.area)) {
      errores.push(
        `${colaborador.nombre} es de ${colaborador.area}, que no es una de las areas de este proyecto: elegi cual representa.`,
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
        `Las horas asignadas a personas en "${nombre}" sumarian ${suma.toFixed(1)} h, el ${((suma / total) * 100).toFixed(0)} % de las ` +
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
      `${colaborador?.nombre ?? 'El colaborador'} quedaria al ${peor.porcentajeTotal.toFixed(0)} % ` +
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
