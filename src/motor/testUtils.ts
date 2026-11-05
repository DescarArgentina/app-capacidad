/**
 * Builders y helpers compartidos para los tests del motor (Fase 3 del plan de QA,
 * docs/test-plan.md). No es codigo de produccion: solo lo usan los `*.test.ts`.
 *
 * Los tests existentes (calendario/capacidad/estacional/motor/reglas/vistas.test.ts)
 * ya tenian sus propios builders locales, muy similares entre si; no se tocaron para
 * no arriesgar los 242 tests que ya pasaban. Los tests nuevos de las categorias A-H
 * usan estos en su lugar.
 */

import { expect } from 'vitest';

import { sumarDias } from './calendario';
import type { ResultadoMotor } from './motor';
import {
  PARAMETROS_INICIALES,
  type Asignacion,
  type Ausencia,
  type Colaborador,
  type Cotizacion,
  type DatosModelo,
  type ExcepcionSemanal,
  type Parametros,
  type Pausa,
  type Proyecto,
} from './tipos';

/** Semana de referencia: un lunes cualquiera, sin feriados ni fin de trimestre cerca. */
export const W1 = '2026-01-05';
/** `hoy` por defecto: la semana en curso (W1) usa datos reales, sin factor estacional. */
export const HOY = W1;

/** La semana (lunes) que arranca `n` semanas despues de `desde` (0 = la misma semana). */
export function semana(n: number, desde: string = W1): string {
  return sumarDias(desde, n * 7);
}

export function colaborador(id: string, over: Partial<Colaborador> = {}): Colaborador {
  return {
    id,
    nombre: id,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPorSemana: 45, // 9 h por dia, lunes a viernes (D6)
    fechaAlta: '2025-01-06',
    fechaBaja: null,
    ...over,
  };
}

export function proyecto(id: string, over: Partial<Proyecto> = {}): Proyecto {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPresupuestadas: 45,
    fechaInicio: W1,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    porcentajeAvance: null,
    horasConsumidas: null,
    porcentajeFacturacion: null,
    facturacionModificadoEn: null,
    pausas: [],
    ...over,
  };
}

export function cotizacion(id: string, over: Partial<Cotizacion> = {}): Cotizacion {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasTotales: 45,
    fechaInicio: W1,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    idHubspot: null,
    fechaCotizada: null,
    proyectoConvertidoId: null,
    ...over,
  };
}

/** Asignacion a un PROYECTO. Sin `pesoDedicacion` = dedicacion exclusiva (D18). */
export function asignacion(
  id: string,
  colaboradorId: string,
  proyectoId: string,
  over: Partial<Asignacion> = {},
): Asignacion {
  return {
    id,
    colaboradorId,
    proyectoId,
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: null,
    horasAsignadas: null,
    ...over,
  };
}

/** Asignacion a una COTIZACION (mismo campo `over`, pero `cotizacionId` en vez de `proyectoId`). */
export function asignacionCotizacion(
  id: string,
  colaboradorId: string,
  cotizacionId: string,
  over: Partial<Asignacion> = {},
): Asignacion {
  return {
    id,
    colaboradorId,
    proyectoId: null,
    cotizacionId,
    fechaDesde: W1,
    fechaHasta: null,
    modo: 'porcentaje',
    pesoDedicacion: null,
    horasAsignadas: null,
    ...over,
  };
}

export function ausencia(
  colaboradorId: string,
  semanaISO: string,
  horasPorTipo: Record<string, number>,
  horasExtra = 0,
): Ausencia {
  return { colaboradorId, semana: semanaISO, horasPorTipo, horasExtra };
}

export function excepcion(semanaISO: string, horasADescontar: number, motivo = 'Feriado'): ExcepcionSemanal {
  return { semana: semanaISO, motivo, horasADescontar };
}

export function pausa(id: string, desde: string, hasta: string | null = null): Pausa {
  return { id, desde, hasta };
}

/** Eficiencia 1 y sin historial por defecto, para que los numeros den redondos a mano. */
export function parametros(over: Partial<Parametros> = {}): Parametros {
  return { ...PARAMETROS_INICIALES, eficienciaBase: 1, ...over };
}

export function datos(over: Partial<DatosModelo> = {}): DatosModelo {
  return {
    colaboradores: [],
    ausencias: [],
    excepciones: [],
    proyectos: [],
    asignaciones: [],
    cotizaciones: [],
    asignacionesCotizacion: [],
    parametros: parametros(),
    ...over,
  };
}

export function semanaDeItem(r: ResultadoMotor, itemId: string, semanaISO: string) {
  const item = r.items.find((i) => i.id === itemId);
  expect(item, `no se encontro el item ${itemId}`).toBeDefined();
  return item!.porSemana.find((s) => s.semana === semanaISO);
}

export function semanaDeColaborador(r: ResultadoMotor, colaboradorId: string, semanaISO: string) {
  const c = r.colaboradores.find((x) => x.id === colaboradorId);
  expect(c, `no se encontro el colaborador ${colaboradorId}`).toBeDefined();
  return c!.porSemana.find((s) => s.semana === semanaISO);
}
