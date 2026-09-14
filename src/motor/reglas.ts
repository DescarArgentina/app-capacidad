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
): string[] {
  if (colaborador.fechaBaja === null) return [];
  if (diferenciaEnDias(colaborador.fechaBaja, fechaDesde) > 0) {
    return [
      `${colaborador.nombre} tiene fecha de baja ${colaborador.fechaBaja}, anterior al inicio de la asignacion (${fechaDesde}).`,
    ];
  }
  return [];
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

function rangoDeAsignacion(a: Asignacion | AsignacionPropuesta): Rango {
  return { desde: a.fechaDesde, hasta: a.fechaHasta };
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
    if (a.modo === 'porcentaje') return a.pesoDedicacion;
    // Cargada en horas: se convierte usando la capacidad real del rango completo.
    const horas = a.horasAsignadas ?? 0;
    let disponible = 0;
    for (const s of semanasEntre(lunesDe(a.fechaDesde), a.fechaHasta ?? hasta)) {
      const dias = diasHabilesDeSemanaEn(s, rangoDeAsignacion(a)).length;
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
      if (!rangoTocaSemana(semana, rangoDeAsignacion(a))) continue;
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
    errores.push(...validarContraFechaDeBaja(colaborador, propuesta.fechaDesde));
  }

  if (errores.length > 0) {
    return { valido: false, errores, avisos, violaciones: [] };
  }

  const violaciones = validarSobreasignacion(datos, propuesta, hoy);
  const esConfirmada = propuesta.proyectoId !== null;

  if (violaciones.length > 0) {
    const peor = violaciones.reduce((p, v) => (v.excesoPuntos > p.excesoPuntos ? v : p));
    const mensaje =
      `${colaborador?.nombre ?? 'El colaborador'} quedaria al ${peor.porcentajeTotal.toFixed(0)} % ` +
      `en la semana del ${peor.semana}: excede en ${peor.excesoPuntos.toFixed(0)} puntos ` +
      `(${peor.horasDeExceso.toFixed(1)} h). Capacidad libre real esa semana: ` +
      `${peor.horasLibres.toFixed(1)} h de ${peor.capacidadHoras.toFixed(1)} h. ` +
      `Afecta ${violaciones.length} semana(s).`;

    if (esConfirmada) {
      // Sección 7.1: no hay forma de forzar el guardado.
      errores.push(`${mensaje} Ajusta el porcentaje o las fechas antes de guardar.`);
      return { valido: false, errores, avisos, violaciones };
    }
    avisos.push(mensaje);
  }

  return { valido: true, errores, avisos, violaciones };
}
