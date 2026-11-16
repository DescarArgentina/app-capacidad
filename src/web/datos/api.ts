/** Cliente del panel de carga y edición (sección 21). */

import type { AnalisisAusencias, DecisionGrupo, ResultadoImportacionAusencias } from '../../servidor/importarAusencias';
import { formatearMensaje } from '../formato';
import { encabezadoUsuario } from '../usuario';
import type {
  AreaListada,
  AsignacionListada,
  AusenciaListada,
  ClienteListado,
  ColaboradorListado,
  CotizacionListada,
  EntradaAsignacion,
  EntradaAusencia,
  EntradaCliente,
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
  clientes: ClienteListado[];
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
    // Fechas dd/mm/aaaa y decimales con coma, aunque el servidor las arme en ISO / con punto.
    throw new ErrorServidor(formatearMensaje(mensaje), errores.map(formatearMensaje));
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
export const actualizarArea = (id: string, nombre: string) =>
  enviar<unknown>(`/api/datos/areas/${id}`, 'PUT', { nombre });
export const borrarArea = (id: string) => enviar<unknown>(`/api/datos/areas/${id}`, 'DELETE');
export const actualizarSubarea = (id: string, nombre: string) =>
  enviar<unknown>(`/api/datos/subareas/${id}`, 'PUT', { nombre });
export const borrarSubarea = (id: string) => enviar<unknown>(`/api/datos/subareas/${id}`, 'DELETE');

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

// ---------------------------------------------------------------- clientes
export const crearCliente = (entrada: EntradaCliente) =>
  enviar<{ id: string }>('/api/datos/clientes', 'POST', entrada);
export const actualizarCliente = (
  id: string,
  entrada: EntradaCliente & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/clientes/${id}`, 'PUT', entrada);
export const darDeBajaCliente = (id: string, fechaBaja: string) =>
  enviar<unknown>(`/api/datos/clientes/${id}/baja`, 'POST', { fechaBaja });
export const reactivarCliente = (id: string) =>
  enviar<unknown>(`/api/datos/clientes/${id}/reactivar`, 'POST');

// -------------------------------------------------------------- ausencias
export const crearAusencia = (entrada: EntradaAusencia) =>
  enviar<{ id: string }>('/api/datos/ausencias', 'POST', entrada);
export const actualizarAusencia = (
  id: string,
  entrada: EntradaAusencia & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/ausencias/${id}`, 'PUT', entrada);
/** El resultado de una carga en lote, con los motivos de lo omitido ya en formato de pantalla. */
const conOmitidasLegibles = (r: { creadas: number; omitidas: string[] }): { creadas: number; omitidas: string[] } => ({
  ...r,
  omitidas: r.omitidas.map(formatearMensaje),
});
export const crearAusenciasEnLote = async (entrada: {
  colaboradorIds: string[];
  fecha: string;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
}) =>
  conOmitidasLegibles(
    await enviar<{ creadas: number; omitidas: string[] }>('/api/datos/ausencias/lote', 'POST', entrada),
  );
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
export const pausarProyecto = (id: string, fechaDesde: string) =>
  enviar<unknown>(`/api/datos/proyectos/${id}/pausar`, 'POST', { fechaDesde });
export const reanudarProyecto = (id: string, fechaHasta: string) =>
  enviar<unknown>(`/api/datos/proyectos/${id}/reanudar`, 'POST', { fechaHasta });
export const borrarProyecto = (id: string) =>
  enviar<{ cotizacionOrigenId?: string | null }>(`/api/datos/proyectos/${id}`, 'DELETE');
/** Deshacer el borrado de un proyecto nacido de una cotizacion: la vuelve a vincular. */
export const volverAVincularProyecto = (id: string, cotizacionId: string) =>
  enviar<unknown>(`/api/datos/proyectos/${id}/volver-a-vincular`, 'POST', { cotizacionId });

// ------------------------------------------------------------ asignaciones
/** Los avisos que devuelve el servidor al guardar una asignacion, ya en formato de pantalla. */
const conAvisosLegibles = (r: { id: string; avisos: string[] }): { id: string; avisos: string[] } => ({
  ...r,
  avisos: r.avisos.map(formatearMensaje),
});
export const crearAsignacion = async (entrada: EntradaAsignacion & { hoy?: string }) =>
  conAvisosLegibles(await enviar<{ id: string; avisos: string[] }>('/api/datos/asignaciones', 'POST', entrada));
export const actualizarAsignacion = async (
  id: string,
  entrada: EntradaAsignacion & { hoy?: string; modificadoEn?: string | null },
) => conAvisosLegibles(await enviar<{ id: string; avisos: string[] }>(`/api/datos/asignaciones/${id}`, 'PUT', entrada));
export const borrarAsignacion = (id: string) =>
  enviar<unknown>(`/api/datos/asignaciones/${id}`, 'DELETE');
export const crearAsignacionesEnLote = async (entrada: {
  proyectoId: string;
  colaboradorIds: string[];
  fechaDesde: string;
  hoy?: string;
}) =>
  conOmitidasLegibles(
    await enviar<{ creadas: number; omitidas: string[] }>('/api/datos/asignaciones/lote-proyecto', 'POST', entrada),
  );

// ------------------------------------------------------------ cotizaciones
export const crearCotizacion = (entrada: EntradaCotizacion) =>
  enviar<{ id: string }>('/api/datos/cotizaciones', 'POST', entrada);
export const actualizarCotizacion = (
  id: string,
  entrada: EntradaCotizacion & { modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/cotizaciones/${id}`, 'PUT', entrada);
export const borrarCotizacion = (id: string) =>
  enviar<unknown>(`/api/datos/cotizaciones/${id}`, 'DELETE');
export const revertirConversion = (id: string) =>
  enviar<unknown>(`/api/datos/cotizaciones/${id}/revertir-conversion`, 'POST');

// ---------------------------------------------------------------- parametros
export const actualizarParametro = (
  clave: string,
  cambios: { valor?: number; descripcion?: string | null; modificadoEn?: string | null },
) => enviar<unknown>(`/api/datos/parametros/${clave}`, 'PUT', cambios);

// ----------------------------------------------- importacion de ausencias desde Excel
async function errorDeRespuesta(respuesta: Response): Promise<ErrorServidor> {
  let mensaje = `${respuesta.status} ${respuesta.statusText}`;
  let errores: string[] = [];
  try {
    const cuerpo = (await respuesta.json()) as { error?: string; errores?: string[] };
    if (typeof cuerpo.error === 'string') mensaje = cuerpo.error;
    if (Array.isArray(cuerpo.errores)) errores = cuerpo.errores;
  } catch {
    // La respuesta no era JSON: queda el detalle del estado HTTP.
  }
  return new ErrorServidor(formatearMensaje(mensaje), errores.map(formatearMensaje));
}

/** Baja el Excel vacio, con los encabezados exactos, para completarlo. */
export async function descargarPlantillaAusencias(): Promise<void> {
  const respuesta = await fetch('/api/datos/ausencias/plantilla', { headers: encabezadoUsuario() });
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  const url = URL.createObjectURL(await respuesta.blob());
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = 'Plantilla Ausencias y Horas Extra.xlsx';
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}

/** Sube el Excel y devuelve la vista previa (no guarda nada). */
export async function analizarExcelDeAusencias(archivo: File): Promise<AnalisisAusencias> {
  const respuesta = await fetch('/api/datos/ausencias/importar/analizar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...encabezadoUsuario() },
    body: await archivo.arrayBuffer(),
  });
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  return (await respuesta.json()) as AnalisisAusencias;
}

export const confirmarImportacionDeAusencias = (decisiones: DecisionGrupo[]) =>
  enviar<ResultadoImportacionAusencias>('/api/datos/ausencias/importar/confirmar', 'POST', { decisiones });

export type {
  AnalisisAusencias,
  DecisionGrupo,
  ResultadoImportacionAusencias,
  AreaListada,
  AsignacionListada,
  AusenciaListada,
  ClienteListado,
  ColaboradorListado,
  CotizacionListada,
  EntradaAsignacion,
  EntradaAusencia,
  EntradaCliente,
  EntradaColaborador,
  EntradaCotizacion,
  EntradaExcepcion,
  EntradaProyecto,
  ExcepcionListada,
  ParametroListado,
  ProyectoListado,
};
