/**
 * Cliente del servidor local. Los tipos se importan del motor, así que si cambia el
 * cálculo la interfaz no compila hasta adaptarse: no hay contratos duplicados.
 */

import type { Parametros } from '../motor/tipos';
import type { FiltroVista, OpcionesDeFiltro, ResumenSemanal } from '../motor/vistas';

export interface CotizacionListada {
  id: string;
  nombre: string;
  estado: string;
  horasTotales: number;
  fechaInicio: string;
  fechaDeadline: string | null;
  probabilidadIngreso: number | null;
  yaConvertida: boolean;
}

export interface Contexto {
  hoy: string;
  semanaActual: string;
  semanas: string[];
  parametros: Parametros;
  opciones: OpcionesDeFiltro;
  cotizaciones: CotizacionListada[];
  resumen: {
    colaboradores: number;
    proyectos: number;
    cotizaciones: number;
    asignaciones: number;
  };
}

export interface RespuestaSemanal extends ResumenSemanal {
  avisos: string[];
  alertasSobreasignacion: number;
}

async function pedir<T>(ruta: string, opciones?: RequestInit): Promise<T> {
  const respuesta = await fetch(ruta, {
    headers: { 'Content-Type': 'application/json' },
    ...opciones,
  });
  if (!respuesta.ok) {
    let detalle = `${respuesta.status} ${respuesta.statusText}`;
    try {
      const cuerpo = (await respuesta.json()) as { error?: string };
      if (typeof cuerpo.error === 'string') detalle = cuerpo.error;
    } catch {
      // La respuesta no era JSON: se queda el detalle del estado HTTP.
    }
    throw new Error(detalle);
  }
  return (await respuesta.json()) as T;
}

export function traerContexto(hoy?: string): Promise<Contexto> {
  const consulta = hoy === undefined ? '' : `?hoy=${encodeURIComponent(hoy)}`;
  return pedir<Contexto>(`/api/contexto${consulta}`);
}

export function traerVistaSemanal(args: {
  filtro: FiltroVista;
  cotizacionesIncluidas: string[];
  hoy?: string;
  /** Porcentaje a usar solo para esta consulta, sin guardarlo (vista previa en vivo). */
  puntoEquilibrioPorcentaje?: number;
}): Promise<RespuestaSemanal> {
  return pedir<RespuestaSemanal>('/api/vista/semanal', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function guardarPuntoEquilibrio(porcentaje: number): Promise<{ parametros: Parametros }> {
  return pedir<{ parametros: Parametros }>('/api/parametros', {
    method: 'PUT',
    body: JSON.stringify({ puntoEquilibrioPorcentaje: porcentaje }),
  });
}
