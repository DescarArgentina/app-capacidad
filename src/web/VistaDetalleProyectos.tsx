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

import type { EstadoItemVista, FiltroVista } from '../motor/vistas';
import { traerVistaProyectos, type Contexto, type RespuestaProyectos } from './api';
import { SelectorMultiple } from './SelectorMultiple';

const ESTADOS: Array<{ valor: EstadoItemVista; etiqueta: string }> = [
  { valor: 'en curso', etiqueta: 'En curso' },
  { valor: 'terminado', etiqueta: 'Terminado' },
  { valor: 'cotizacion', etiqueta: 'Cotizacion' },
];

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

interface Props {
  contexto: Contexto;
}

export function VistaDetalleProyectos({ contexto }: Props) {
  const [filtro, setFiltro] = useState<FiltroVista>(() => ({
    areas: [],
    subareas: [],
    itemIds: [],
    estados: [],
    desde: sumarSemanas(contexto.semanaActual, -26),
    hasta: sumarSemanas(contexto.semanaActual, 52),
  }));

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

  return (
    <>
      <section className="panel">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <SelectorMultiple
            etiqueta="Area"
            opciones={contexto.opciones.areas}
            seleccion={filtro.areas}
            onCambio={(areas) => setFiltro((f) => ({ ...f, areas }))}
          />
          <SelectorMultiple
            etiqueta="Subarea"
            opciones={contexto.opciones.subareas}
            seleccion={filtro.subareas}
            onCambio={(subareas) => setFiltro((f) => ({ ...f, subareas }))}
            anchoMinimo={230}
          />
          <SelectorMultiple
            etiqueta="Estado del proyecto"
            opciones={ESTADOS.map((e) => ({ valor: e.valor, etiqueta: e.etiqueta }))}
            seleccion={filtro.estados}
            onCambio={(estados) => setFiltro((f) => ({ ...f, estados: estados as EstadoItemVista[] }))}
            textoVacio="Todos"
            anchoMinimo={170}
          />
          <SelectorMultiple
            etiqueta="Proyecto"
            opciones={contexto.opciones.items}
            seleccion={filtro.itemIds}
            onCambio={(itemIds) => setFiltro((f) => ({ ...f, itemIds }))}
            textoVacio="Todos"
            anchoMinimo={230}
          />
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde-proy">Inicio desde</label>
            <input
              id="desde-proy"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta-proy">Inicio hasta</label>
            <input
              id="hasta-proy"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>
          <button
            type="button"
            className="enlace-tenue"
            onClick={() =>
              setFiltro({
                areas: [],
                subareas: [],
                itemIds: [],
                estados: [],
                desde: sumarSemanas(contexto.semanaActual, -26),
                hasta: sumarSemanas(contexto.semanaActual, 52),
              })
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
            <div className="tabla-envoltorio" style={{ maxHeight: 520 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Proyecto</th>
                    <th>Area / Subarea</th>
                    <th>Estado</th>
                    <th>Horas</th>
                    <th>Ocupadas</th>
                    <th>Inicio</th>
                    <th>Limite</th>
                    <th>Fin estimado</th>
                    <th>Cumple</th>
                    <th>Atraso</th>
                    <th>Horas extra p/ cumplir</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.proyectos.map((p) => (
                    <tr key={p.id}>
                      <td style={{ textAlign: 'left' }}>{p.nombre}</td>
                      <td>{p.area}{p.subarea ? ` / ${p.subarea}` : ''}</td>
                      <td>
                        <span
                          className={
                            p.estado === 'en curso'
                              ? 'marca-estado activo'
                              : p.estado === 'cotizacion'
                                ? 'marca-estado revisar'
                                : 'marca-estado inactivo'
                          }
                        >
                          {p.estado}
                        </span>
                      </td>
                      <td>{horas.format(p.horasTotales)}</td>
                      <td>{horas.format(p.horasAsignadas)}</td>
                      <td>{p.fechaInicio}</td>
                      <td>{p.fechaDeadline ?? '—'}</td>
                      <td>{p.fechaFinEstimada ?? 'no llega'}</td>
                      <td>
                        {p.cumpleDeadline === null ? (
                          '—'
                        ) : p.cumpleDeadline ? (
                          <span className="marca-estado activo">Si</span>
                        ) : (
                          <span className="marca-estado revisar">No</span>
                        )}
                      </td>
                      <td className={p.semanasAtraso !== null && p.semanasAtraso > 0 ? 'bajo' : undefined}>
                        {p.semanasAtraso === null ? '—' : `${p.semanasAtraso} sem.`}
                      </td>
                      <td className={p.horasFaltantesParaDeadline > 0 ? 'bajo' : undefined}>
                        {p.horasFaltantesParaDeadline > 0 ? horas.format(p.horasFaltantesParaDeadline) : '—'}
                      </td>
                    </tr>
                  ))}
                  {datos.proyectos.length === 0 && (
                    <tr>
                      <td colSpan={11} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'El filtro no deja ningun proyecto.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2>Factor estacional calculado (auditable)</h2>
            <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 13 }}>
              Calculado por el sistema a partir del historial de licencias, ausencias y feriados
              (sección 9). El factor "crudo" es el patrón medido; el "aplicado" lo pondera contra el
              neutro 1,00 según cuánta historia (<code>n</code>) haya, con la ponderación{' '}
              <code>k</code> configurada.
            </p>
            <div className="tabla-envoltorio" style={{ maxHeight: 420 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Area / Subarea</th>
                    <th>Trimestre</th>
                    <th>Factor aplicado</th>
                    <th>Factor crudo</th>
                    <th>Semanas de historia (n)</th>
                    <th>Ponderacion (k)</th>
                    <th>Horas base historicas</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.factoresEstacionales.map((f) => (
                    <tr key={`${f.area}|${f.subarea ?? ''}|${f.numeroTrimestre}`}>
                      <td style={{ textAlign: 'left' }}>
                        {f.area}
                        {f.subarea !== null ? ` / ${f.subarea}` : ' (toda el area)'}
                      </td>
                      <td>T{f.numeroTrimestre}</td>
                      <td>{(f.factor * 100).toFixed(1)} %</td>
                      <td>{(f.factorHistorico * 100).toFixed(1)} %</td>
                      <td>{f.n}</td>
                      <td>{f.k}</td>
                      <td>{horas.format(f.horasBaseHistoricas)}</td>
                    </tr>
                  ))}
                  {datos.factoresEstacionales.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        Todavia no hay historial suficiente para calcular el factor estacional.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}
