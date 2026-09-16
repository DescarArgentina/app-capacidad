/** Cliente del panel de carga y edición (sección 21). */

import { encabezadoUsuario } from '../usuario';
import type {
  AreaListada,
  AsignacionListada,
  AusenciaListada,
  ColaboradorListado,
  CotizacionListada,
  EntradaAsignacion,
  EntradaAusencia,
  EntradaColaborador,
  EntradaCotizacion,
  EntradaExcepcion,
  EntradaProyecto,
  ExcepcionListada,
  ParametroListado,
  ProyectoListado,
} from '../../servidor/crud';

export interface TodoLosDatos {
  areas: AreaListada[];
  colaboradores: ColaboradorListado[];
  ausencias: AusenciaListada[];
  excepciones: ExcepcionListada[];
  proyectos: ProyectoListado[];
  asignaciones: AsignacionListada[];
  cotizaciones: CotizacionListada[];
  estadosCotizacion: Array<{ nombre: string; esTerminal: boolean }>;
  parametros: ParametroListado[];
  tiposAusencia: Array<{ clave: string; etiqueta: string }>;
}

/** Error con los mensajes de validación que devolvió el servidor. */
export class ErrorServidor extends Error {
  constructor(
    mensaje: string,
    readonly errores: string[] = [],
  ) {
    super(mensaje);
    this.name = 'ErrorServidor';
  }
}

async function pedir<T>(ruta: string, opciones?: RequestInit): Promise<T> {
  const respuesta = await fetch(ruta, {
    headers: { 'Content-Type': 'application/json', ...encabezadoUsuario() },
    ...opciones,
  });
  if (!respuesta.ok) {
    let mensaje = `${respuesta.status} ${respuesta.statusText}`;
    let errores: string[] = [];
    try {
      const cuerpo = (await respuesta.json()) as { error?: string; errores?: string[] };
      if (typeof cuerpo.error === 'string') mensaje = cuerpo.error;
      if (Array.isArray(cuerpo.errores)) errores = cuerpo.errores;
    } catch {
      // Respuesta no JSON: queda el detalle del estado HTTP.
    }
    throw new ErrorServidor(mensaje, errores);
  }
  return (await respuesta.json()) as T;
}

const enviar = <T>(ruta: string, metodo: string, cuerpo?: unknown): Promise<T> =>
  pedir<T>(ruta, { method: metodo, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });

export const traerTodo = (): Promise<TodoLosDatos> => pedir<TodoLosDatos>('/api/datos/todo');

// ------------------------------------------------------------------ areas
export const crearArea = (nombre: string) => enviar<{ id: string }>('/api/datos/areas', 'POST', { nombre });
export const crearSubarea = (areaId: string, nombre: string) =>
  enviar<{ id: string }>('/api/datos/subareas', 'POST', { areaId, nombre });

// ---------------------------------------------------------- colaboradores
export const crearColaborador = (entrada: EntradaColaborador) =>
  enviar<{ id: string }>('/api/datos/colaboradores', 'POST', entrada);
export const actualizarColaborador = (
  id: string,
  entrada: EntradaColaborador & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/colaboradores/${id}`, 'PUT', entrada);
export const darDeBajaColaborador = (id: string, fechaBaja: string) =>
  enviar<unknown>(`/api/datos/colaboradores/${id}/baja`, 'POST', { fechaBaja });
export const reactivarColaborador = (id: string) =>
  enviar<unknown>(`/api/datos/colaboradores/${id}/reactivar`, 'POST');

// -------------------------------------------------------------- ausencias
export const crearAusencia = (entrada: EntradaAusencia) =>
  enviar<{ id: string }>('/api/datos/ausencias', 'POST', entrada);
export const actualizarAusencia = (
  id: string,
  entrada: EntradaAusencia & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/ausencias/${id}`, 'PUT', entrada);
export const crearAusenciasEnLote = (entrada: {
  colaboradorIds: string[];
  fecha: string;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
}) => enviar<{ creadas: number; omitidas: string[] }>('/api/datos/ausencias/lote', 'POST', entrada);
export const borrarAusencia = (id: string) => enviar<unknown>(`/api/datos/ausencias/${id}`, 'DELETE');

// ------------------------------------------------------------ excepciones
export const crearExcepcion = (entrada: EntradaExcepcion) =>
  enviar<{ id: string }>('/api/datos/excepciones', 'POST', entrada);
export const actualizarExcepcion = (
  id: string,
  entrada: EntradaExcepcion & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/excepciones/${id}`, 'PUT', entrada);
export const borrarExcepcion = (id: string) => enviar<unknown>(`/api/datos/excepciones/${id}`, 'DELETE');

// -------------------------------------------------------------- proyectos
export const crearProyecto = (entrada: EntradaProyecto) =>
  enviar<{ id: string }>('/api/datos/proyectos', 'POST', entrada);
export const actualizarProyecto = (
  id: string,
  entrada: EntradaProyecto & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/proyectos/${id}`, 'PUT', entrada);
export const cerrarProyecto = (id: string, fechaFinReal: string) =>
  enviar<unknown>(`/api/datos/proyectos/${id}/cerrar`, 'POST', { fechaFinReal });
export const borrarProyecto = (id: string) => enviar<unknown>(`/api/datos/proyectos/${id}`, 'DELETE');

// ------------------------------------------------------------ asignaciones
export const crearAsignacion = (entrada: EntradaAsignacion & { hoy?: string }) =>
  enviar<{ id: string; avisos: string[] }>('/api/datos/asignaciones', 'POST', entrada);
export const actualizarAsignacion = (
  id: string,
  entrada: EntradaAsignacion & { hoy?: string; modificadoEn?: string | null },
) => enviar<{ id: string; avisos: string[] }>(`/api/datos/asignaciones/${id}`, 'PUT', entrada);
export const borrarAsignacion = (id: string) =>
  enviar<unknown>(`/api/datos/asignaciones/${id}`, 'DELETE');

// ------------------------------------------------------------ cotizaciones
export const crearCotizacion = (entrada: EntradaCotizacion) =>
  enviar<{ id: string }>('/api/datos/cotizaciones', 'POST', entrada);
export const actualizarCotizacion = (
  id: string,
  entrada: EntradaCotizacion & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/cotizaciones/${id}`, 'PUT', entrada);
export const borrarCotizacion = (id: string) =>
  enviar<unknown>(`/api/datos/cotizaciones/${id}`, 'DELETE');

// ---------------------------------------------------------------- parametros
export const actualizarParametro = (
  clave: string,
  cambios: { valor?: number; descripcion?: string | null; modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/parametros/${clave}`, 'PUT', cambios);

export type {
  AreaListada,
  AsignacionListada,
  AusenciaListada,
  ColaboradorListado,
  CotizacionListada,
  EntradaAsignacion,
  EntradaAusencia,
  EntradaColaborador,
  EntradaCotizacion,
  EntradaExcepcion,
  EntradaProyecto,
  ExcepcionListada,
  ParametroListado,
  ProyectoListado,
};
