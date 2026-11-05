/**
 * Cliente del servidor local. Los tipos se importan del motor, así que si cambia el
 * cálculo la interfaz no compila hasta adaptarse: no hay contratos duplicados.
 */

import type { AlertaSobreasignacion } from '../motor/motor';
import type { Parametros } from '../motor/tipos';
import type { CambiosSeguimientoProyecto } from '../servidor/crud';
import { formatearMensaje } from './formato';
import { encabezadoUsuario } from './usuario';
import type {
  AlertasSobreasignacion,
  DeficitCotizaciones,
  FilaAuditoriaFactor,
  FilaCotizacion,
  FilaDetalleProyecto,
  FilaGantt,
  FilaImpactoArea,
  FilaImpactoColaborador,
  FilaImpactoProyecto,
  FilaPivotFactor,
  FilaSoloPool,
  FiltroGantt,
  FiltroVista,
  OpcionesDeFiltro,
  PeriodoDeCotizaciones,
  ResumenSemanal,
  ResumenTrimestral,
} from '../motor/vistas';

export interface CotizacionListada {
  id: string;
  nombre: string;
  estado: string;
  horasTotales: number;
  fechaInicio: string;
  fechaDeadline: string | null;
  yaConvertida: boolean;
}

export interface ColaboradorContexto {
  id: string;
  nombre: string;
  area: string;
  subarea: string | null;
}

export interface Contexto {
  hoy: string;
  semanaActual: string;
  semanas: string[];
  parametros: Parametros;
  opciones: OpcionesDeFiltro;
  colaboradores: ColaboradorContexto[];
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
    headers: { 'Content-Type': 'application/json', ...encabezadoUsuario() },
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
    // Fechas dd/mm/aaaa y decimales con coma, aunque el servidor las arme en ISO / con punto.
    throw new Error(formatearMensaje(detalle));
  }
  return (await respuesta.json()) as T;
}

export function traerContexto(hoy?: string): Promise<Contexto> {
  const consulta = hoy === undefined ? '' : `?hoy=${encodeURIComponent(hoy)}`;
  return pedir<Contexto>(`/api/contexto${consulta}`);
}

export interface UsuarioListado {
  id: string;
  nombre: string;
}

export function listarUsuarios(): Promise<UsuarioListado[]> {
  return pedir<UsuarioListado[]>('/api/usuarios');
}

export function crearUsuario(nombre: string): Promise<{ id: string }> {
  return pedir<{ id: string }>('/api/usuarios', { method: 'POST', body: JSON.stringify({ nombre }) });
}

export interface FilaAuditoria {
  id: number;
  entidad: string;
  entidadId: string;
  accion: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  detalle: string | null;
}

export function traerAuditoria(): Promise<FilaAuditoria[]> {
  return pedir<FilaAuditoria[]>('/api/auditoria');
}

export type FormatoInforme = 'pdf' | 'xlsx';

/** Pide el informe completo al servidor y lo baja como archivo (formato a elegir). */
export async function descargarInforme(formato: FormatoInforme): Promise<string> {
  const respuesta = await fetch(`/api/informe/exportar?formato=${formato}`, { headers: encabezadoUsuario() });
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
  const nombre = /filename="([^"]+)"/.exec(respuesta.headers.get('Content-Disposition') ?? '')?.[1] ?? `Informe.${formato}`;
  const url = URL.createObjectURL(await respuesta.blob());
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
  return nombre;
}

export function traerVistaSemanal(args: {
  filtro: FiltroVista;
  cotizacionesIncluidas: string[];
  hoy?: string;
  /** Objetivo a usar solo para esta consulta, sin guardarlo (vista previa en vivo). */
  objetivoHorasSemana?: number;
}): Promise<RespuestaSemanal> {
  return pedir<RespuestaSemanal>('/api/vista/semanal', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export interface RespuestaProyectos {
  semanaActual: string;
  proyectos: FilaDetalleProyecto[];
  totalProyectosSinFiltrar: number;
  /** Factor estacional por area / subarea y trimestre, con su base historica (secciones 9 y 20.2). */
  factoresEstacionales: FilaAuditoriaFactor[];
}

export function traerVistaProyectos(args: {
  filtro: FiltroVista;
  cotizacionesIncluidas: string[];
  hoy?: string;
}): Promise<RespuestaProyectos> {
  return pedir<RespuestaProyectos>('/api/vista/proyectos', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

/** Edición puntual de % avance / hs consumidas, con doble click desde Detalle por proyecto. */
export function actualizarSeguimientoProyecto(
  id: string,
  cambios: CambiosSeguimientoProyecto,
): Promise<unknown> {
  return pedir<unknown>(`/api/datos/proyectos/${id}/seguimiento`, {
    method: 'PUT',
    body: JSON.stringify(cambios),
  });
}

export interface RespuestaTrimestral extends ResumenTrimestral {
  factorEstacionalPorArea: FilaPivotFactor[];
  factoresEstacionales: FilaAuditoriaFactor[];
}

export function traerVistaTrimestral(args: {
  filtro: FiltroVista;
  cotizacionesIncluidas: string[];
  hoy?: string;
  objetivoHorasTrimestre?: number;
}): Promise<RespuestaTrimestral> {
  return pedir<RespuestaTrimestral>('/api/vista/trimestral', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export interface RespuestaGantt {
  semanaActual: string;
  filas: FilaGantt[];
  soloPool: FilaSoloPool[];
}

export function traerVistaGantt(args: { filtro: FiltroGantt; hoy?: string }): Promise<RespuestaGantt> {
  return pedir<RespuestaGantt>('/api/vista/gantt', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export interface RespuestaCotizaciones {
  semanaActual: string;
  cotizaciones: FilaCotizacion[];
  semanal: ResumenSemanal;
  impactoProyectos: FilaImpactoProyecto[];
  alertasSobreasignacion: AlertaSobreasignacion[];
  /** Las mismas alertas, agrupadas por persona y por periodo (seccion 7.2). */
  alertasPorColaborador: AlertasSobreasignacion;
  /** Avisos del motor que aparecen por incorporar las cotizaciones. */
  avisos: string[];
  impactoColaboradores: FilaImpactoColaborador[];
  impactoAreas: FilaImpactoArea[];
  deficit: DeficitCotizaciones;
  /** Semanas en que estan activas las cotizaciones tildadas; `null` si no hay ninguna. */
  periodoCotizaciones: PeriodoDeCotizaciones | null;
}

export function traerVistaCotizaciones(args: {
  filtro?: FiltroVista;
  cotizacionesSeleccionadas: string[];
  hoy?: string;
}): Promise<RespuestaCotizaciones> {
  return pedir<RespuestaCotizaciones>('/api/vista/cotizaciones', {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function convertirCotizacion(id: string): Promise<{ proyectoId: string; asignacionesCopiadas: number }> {
  return pedir(`/api/datos/cotizaciones/${id}/convertir`, { method: 'POST' });
}
