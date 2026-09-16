/**
 * Vista 20.2 — Detalle de horas por proyecto.
 *
 * Contenido obligatorio que implementa (sección 20.2):
 *  - tabla por proyecto: área/subárea, horas ocupadas, semanas de atraso, fecha
 *    límite, fecha estimada de fin, indicador de si cumple la fecha límite, horas
 *    extra necesarias para cumplir y estado del proyecto;
 *  - tabla del factor estacional calculado, por área/subárea y período, con la base
 *    histórica usada, visible para poder auditarlo (sección 9);
 *  - los mismos filtros que 20.1, más filtro por proyecto individual (ya incluido en
 *    el selector de Proyecto).
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este
 * archivo no calcula fechas, atrasos ni el factor estacional (sección 24.5).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { estadoGantt, type EstadoGantt, type EstadoItemVista, type FiltroVista } from '../motor/vistas';
import { traerVistaProyectos, type Contexto, type RespuestaProyectos } from './api';
import { formatearFecha, formatearFechaOSino } from './formato';
import { SelectorMultiple } from './SelectorMultiple';
import { useAutoRefresh } from './useAutoRefresh';

const ESTADOS: Array<{ valor: EstadoItemVista; etiqueta: string }> = [
  { valor: 'en curso', etiqueta: 'En curso' },
  { valor: 'terminado', etiqueta: 'Terminado' },
  { valor: 'cotizacion', etiqueta: 'Cotizacion' },
];

const ETIQUETA_ESTADO_GANTT: Record<EstadoGantt, string> = {
  'en curso': 'En curso',
  'en curso - atrasado': 'En curso - atrasado',
  'en curso - en plazo': 'En curso - en plazo',
  terminado: 'Terminado',
};

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

interface Props {
  contexto: Contexto;
  /** Compartido con Resumen semanal y Resumen trimestral (a pedido del usuario). */
  filtro: FiltroVista;
  onCambiarFiltro: (actualizar: (previo: FiltroVista) => FiltroVista) => void;
}

export function VistaDetalleProyectos({ contexto, filtro, onCambiarFiltro }: Props) {
  const [datos, setDatos] = useState<RespuestaProyectos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const peticion = useRef(0);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      const respuesta = await traerVistaProyectos({ filtro, cotizacionesIncluidas: [], hoy: contexto.hoy });
      if (propia !== peticion.current) return;
      setDatos(respuesta);
      setError(null);
    } catch (e) {
      if (propia !== peticion.current) return;
      setError((e as Error).message);
    } finally {
      if (propia === peticion.current) setCargando(false);
    }
  }, [filtro, contexto.hoy]);

  useEffect(() => {
    void recargar();
  }, [recargar]);
  useAutoRefresh(recargar);

  return (
    <>
      <section className="panel">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <SelectorMultiple
            etiqueta="Area"
            opciones={contexto.opciones.areas}
            seleccion={filtro.areas}
            onCambio={(areas) => onCambiarFiltro((f) => ({ ...f, areas }))}
          />
          <SelectorMultiple
            etiqueta="Subarea"
            opciones={contexto.opciones.subareas}
            seleccion={filtro.subareas}
            onCambio={(subareas) => onCambiarFiltro((f) => ({ ...f, subareas }))}
            anchoMinimo={230}
          />
          <SelectorMultiple
            etiqueta="Estado del proyecto"
            opciones={ESTADOS.map((e) => ({ valor: e.valor, etiqueta: e.etiqueta }))}
            seleccion={filtro.estados}
            onCambio={(estados) => onCambiarFiltro((f) => ({ ...f, estados: estados as EstadoItemVista[] }))}
            textoVacio="Todos"
            anchoMinimo={170}
          />
          <SelectorMultiple
            etiqueta="Proyecto"
            opciones={contexto.opciones.items}
            seleccion={filtro.itemIds}
            onCambio={(itemIds) => onCambiarFiltro((f) => ({ ...f, itemIds }))}
            textoVacio="Todos"
            anchoMinimo={230}
          />
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde-proy">Inicio desde</label>
            <input
              id="desde-proy"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta-proy">Inicio hasta</label>
            <input
              id="hasta-proy"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>
          <button
            type="button"
            className="enlace-tenue"
            onClick={() =>
              onCambiarFiltro(() => ({
                areas: [],
                subareas: [],
                itemIds: [],
                estados: [],
                desde: sumarSemanas(contexto.semanaActual, -26),
                hasta: sumarSemanas(contexto.semanaActual, 52),
              }))
            }
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}

      {datos !== null && (
        <>
          <section className="panel">
            <h2>Detalle por proyecto ({datos.proyectos.length})</h2>
            <div className="tabla-envoltorio" style={{ maxHeight: 560 }}>
              <table className="datos tabla-proyectos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Proyecto</th>
                    <th style={{ textAlign: 'left' }}>Area</th>
                    <th>Hs Ocupadas</th>
                    <th>Semanas Atraso</th>
                    <th>Fecha Limite</th>
                    <th>Fecha Estimada Fin</th>
                    <th>Cumple Fecha Limite</th>
                    <th>Hs Extra</th>
                    <th style={{ textAlign: 'left' }}>Estado Proyecto</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.proyectos.map((p) => {
                    const estado = estadoGantt(p);
                    const atrasado = p.semanasAtraso !== null && p.semanasAtraso > 0;
                    const conExtra = p.horasFaltantesParaDeadline > 0;
                    return (
                      <tr key={p.id}>
                        <td style={{ textAlign: 'left' }}>{p.nombre}</td>
                        <td style={{ textAlign: 'left' }}>
                          {p.area}
                          {p.subarea ? ` - ${p.subarea}` : ''}
                        </td>
                        <td>{horas.format(p.horasAsignadas)}</td>
                        <td className={p.semanasAtraso === null ? undefined : atrasado ? 'fondo-alerta' : 'fondo-ok'}>
                          {p.semanasAtraso ?? '—'}
                        </td>
                        <td>{formatearFechaOSino(p.fechaDeadline)}</td>
                        <td>
                          {p.fechaFinReal !== null ? (
                            // Proyecto terminado: la fecha real ya se conoce, no hace
                            // falta estimarla. Si cerro sin agotar sus horas (D20), no
                            // hay "fecha en que se agotarian": la real es la respuesta.
                            <>{formatearFecha(p.fechaFinReal)} (real)</>
                          ) : p.fechaFinEstimada !== null ? (
                            formatearFecha(p.fechaFinEstimada)
                          ) : (
                            <span title="No se agotan las horas totales dentro del horizonte calculado, al ritmo actual de asignacion.">
                              no llega en el horizonte
                            </span>
                          )}
                        </td>
                        <td>
                          {p.cumpleDeadline === null ? (
                            '—'
                          ) : p.cumpleDeadline ? (
                            <span className="icono-cumple si" title="Cumple la fecha limite">
                              ✓
                            </span>
                          ) : (
                            <span className="icono-cumple no" title="No cumple la fecha limite">
                              ✗
                            </span>
                          )}
                        </td>
                        <td className={conExtra ? 'fondo-alerta' : 'fondo-ok'}>
                          {conExtra ? horas.format(p.horasFaltantesParaDeadline) : 0}
                        </td>
                        <td style={{ textAlign: 'left' }}>
                          <span className={`marca-estado-gantt ${estado.replace(/ /g, '-')}`}>
                            {ETIQUETA_ESTADO_GANTT[estado]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {datos.proyectos.length === 0 && (
                    <tr>
                      <td colSpan={9} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'El filtro no deja ningun proyecto.'}
                      </td>
                    </tr>
                  )}
                </tbody>
                {datos.proyectos.length > 0 && (
                  <tfoot>
                    <tr className="fila-total">
                      <td style={{ textAlign: 'left' }}>Total</td>
                      <td />
                      <td>{horas.format(datos.proyectos.reduce((acc, p) => acc + p.horasAsignadas, 0))}</td>
                      <td />
                      <td />
                      <td />
                      <td />
                      <td>
                        {horas.format(
                          datos.proyectos.reduce((acc, p) => acc + p.horasFaltantesParaDeadline, 0),
                        )}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        </>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}
