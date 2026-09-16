/**
 * Vista 20.5 — Resumen trimestral.
 *
 * Contenido obligatorio que implementa (sección 20.5):
 *  - gráfico de horas ocupadas vs. libres por trimestre / período fiscal;
 *  - tarjeta de horas disponibles totales del período (y de la capacidad ocupada);
 *  - factor estacional, en un pivot Área × Trimestre (a pedido del usuario, igual en
 *    diseño al tablero de referencia existente en Power BI);
 *  - filtros por Área/Subárea y período.
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este
 * archivo no calcula capacidad, ocupación ni el factor estacional (sección 24.5).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import type { FiltroVista } from '../motor/vistas';
import { traerVistaTrimestral, type Contexto, type RespuestaTrimestral } from './api';
import { formatearFecha } from './formato';
import { SelectorMultiple } from './SelectorMultiple';
import { useAutoRefresh } from './useAutoRefresh';

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

function formatoFactor(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : `${(v * 100).toFixed(2)} %`;
}

interface Props {
  contexto: Contexto;
  /**
   * Compartido con Resumen semanal y Detalle por proyecto (a pedido del usuario), pero
   * solo para Area/Subarea/Periodo: esta vista no tiene selector de Estado ni de
   * Proyecto, asi que itemIds/estados se ignoran aca aunque vengan seteados desde otra
   * pestana (decision del usuario, para que el filtro nunca actue "invisible").
   */
  filtro: FiltroVista;
  onCambiarFiltro: (actualizar: (previo: FiltroVista) => FiltroVista) => void;
}

export function VistaTrimestral({ contexto, filtro, onCambiarFiltro }: Props) {
  const [datos, setDatos] = useState<RespuestaTrimestral | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [trimestresElegidos, setTrimestresElegidos] = useState<string[]>([]);
  const peticion = useRef(0);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      const filtroEfectivo: FiltroVista = { ...filtro, itemIds: [], estados: [] };
      const respuesta = await traerVistaTrimestral({ filtro: filtroEfectivo, cotizacionesIncluidas: [], hoy: contexto.hoy });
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

  const opcionesTrimestre = (datos?.trimestres ?? []).map((t) => ({ valor: t.clave, etiqueta: t.clave }));
  const filas = (datos?.trimestres ?? [])
    .filter((t) => trimestresElegidos.length === 0 || trimestresElegidos.includes(t.clave))
    .map((t) => ({ ...t, etiqueta: `${t.clave}` }));
  const totalCapacidad = filas.reduce((s, f) => s + f.capacidadTotal, 0);
  const totalOcupadas = filas.reduce((s, f) => s + f.horasOcupadas, 0);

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
            etiqueta="Trimestre"
            opciones={opcionesTrimestre}
            seleccion={trimestresElegidos}
            onCambio={setTrimestresElegidos}
            textoVacio="Todos"
            anchoMinimo={200}
          />
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde-tri">Periodo desde</label>
            <input
              id="desde-tri"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta-tri">Periodo hasta</label>
            <input
              id="hasta-tri"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => {
              onCambiarFiltro((f) => ({
                ...f,
                areas: [],
                subareas: [],
                desde: sumarSemanas(contexto.semanaActual, -52),
                hasta: sumarSemanas(contexto.semanaActual, 52),
              }));
              setTrimestresElegidos([]);
            }}
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}

      {datos !== null && (
        <>
          <div className="tarjetas">
            <div className="tarjeta">
              <div className="etiqueta">Horas disponibles del periodo</div>
              <div className="valor">
                {horas.format(totalCapacidad)}
                <span className="unidad">h</span>
              </div>
              <div className="nota">{filas.length} trimestre(s) en el rango filtrado</div>
            </div>
            <div className="tarjeta">
              <div className="etiqueta">Horas ocupadas del periodo</div>
              <div className="valor">
                {horas.format(totalOcupadas)}
                <span className="unidad">h</span>
              </div>
              <div className="nota">
                {totalCapacidad > 0 ? `${((totalOcupadas / totalCapacidad) * 100).toFixed(1)} % de la capacidad` : '—'}
              </div>
            </div>
            <div className="tarjeta">
              <div className="etiqueta">Trimestre en curso</div>
              <div className="valor" style={{ fontSize: 20 }}>
                T{datos.numeroTrimestreActual}
              </div>
              <div className="nota">Semana en curso: {formatearFecha(contexto.semanaActual)}</div>
            </div>
          </div>

          <section className="panel">
            <h2>Horas ocupadas vs. libres por trimestre</h2>
            <div className="cuerpo" style={{ paddingBottom: 4 }}>
              <div className="grafico" style={{ height: 340 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={filas} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="var(--borde)" vertical={false} />
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 12, fill: 'var(--texto-suave)' }} stroke="var(--borde-fuerte)" />
                    <YAxis
                      tick={{ fontSize: 11, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      tickFormatter={(v: number) => horas.format(v)}
                    />
                    <Tooltip
                      formatter={(value, name) => [`${horas.format(Number(value))} h`, String(name)]}
                      labelFormatter={(label) => `Trimestre ${String(label)}`}
                    />
                    <Bar dataKey="horasOcupadas" stackId="t" name="Ocupadas" fill="var(--ocupado)" maxBarSize={60} />
                    <Bar dataKey="horasLibres" stackId="t" name="Libres" fill="var(--capacidad)" maxBarSize={60} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="leyenda">
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--ocupado)' }} />
                Horas ocupadas
              </span>
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--capacidad)' }} />
                Horas libres
              </span>
            </div>
          </section>

          <section className="panel">
            <h2>Factor estacional por Área</h2>
            <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 13 }}>
              Calculado por el sistema a partir del historial de licencias, ausencias y feriados
              (sección 9): horas efectivamente disponibles sobre horas base teóricas, promediado por
              trimestre fiscal (T1 = set-oct-nov, T2 = dic-ene-feb, T3 = mar-abr-may, T4 = jun-jul-ago).
              Sin historial todavía, se muestra 100 %.
            </p>
            <div className="tabla-envoltorio">
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Area</th>
                    <th>Q1</th>
                    <th>Q2</th>
                    <th>Q3</th>
                    <th>Q4</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.factorEstacionalPorArea.map((fila) => (
                    <tr key={fila.area} style={fila.esTotalEmpresa ? { fontWeight: 600 } : undefined}>
                      <td style={{ textAlign: 'left' }}>{fila.area}</td>
                      <td>{formatoFactor(fila.porTrimestre[1])}</td>
                      <td>{formatoFactor(fila.porTrimestre[2])}</td>
                      <td>{formatoFactor(fila.porTrimestre[3])}</td>
                      <td>{formatoFactor(fila.porTrimestre[4])}</td>
                    </tr>
                  ))}
                  {datos.factorEstacionalPorArea.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        Todavia no hay historial suficiente para calcular el factor estacional.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2>Detalle por trimestre</h2>
            <div className="tabla-envoltorio">
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Trimestre</th>
                    <th>Capacidad</th>
                    <th>Ocupadas</th>
                    <th>Libres</th>
                    <th>% ocupacion</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr key={f.clave} className={f.esActual ? 'actual' : undefined}>
                      <td style={{ textAlign: 'left' }}>
                        {f.clave}
                        {f.esActual && ' · en curso'}
                      </td>
                      <td>{horas.format(f.capacidadTotal)}</td>
                      <td>{horas.format(f.horasOcupadas)}</td>
                      <td>{horas.format(f.horasLibres)}</td>
                      <td>
                        {f.capacidadTotal > 0 ? `${((f.horasOcupadas / f.capacidadTotal) * 100).toFixed(1)} %` : '—'}
                      </td>
                    </tr>
                  ))}
                  {filas.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'El filtro no deja ningun trimestre.'}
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
