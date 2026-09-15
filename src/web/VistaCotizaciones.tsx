/**
 * Pestaña de Cotizaciones — proyectos potenciales (secciones 11, 12, 13, 14, 16 y 20.3).
 *
 * Pestaña separada del Tablero: tildar o destildar una cotización acá NUNCA cambia el
 * cálculo de los proyectos reales (esas vistas siempre piden el escenario con
 * `cotizacionesIncluidas: []`). Lo que hace esta pantalla es comparar dos resultados ya
 * calculados por el motor único — el real y el que incorpora las cotizaciones tildadas
 * usando la capacidad real como base — para ver aproximadamente cuándo terminaría cada
 * cotización si ingresara, y qué efecto tendría sobre los proyectos y las personas. No
 * hay probabilidad de ingreso ponderando nada: todas las cotizaciones se tratan por
 * igual (a pedido del usuario).
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este archivo
 * no calcula fechas, ocupación ni sobreasignación (sección 24.5).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import type { FiltroVista } from '../motor/vistas';
import {
  convertirCotizacion,
  traerVistaCotizaciones,
  type Contexto,
  type RespuestaCotizaciones,
} from './api';
import { borrarCotizacion, ErrorServidor } from './datos/api';
import { Confirmacion, type PedidoConfirmacion } from './datos/primitivos';
import { formatearFecha, formatearFechaOSino } from './formato';
import { SelectorMultiple } from './SelectorMultiple';

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

function formatoOcupacion(v: number): string {
  return `${(v * 100).toFixed(0)} %`;
}

function filtroInicial(semanaActual: string): FiltroVista {
  return {
    areas: [],
    subareas: [],
    itemIds: [],
    estados: [],
    desde: sumarSemanas(semanaActual, -8),
    hasta: sumarSemanas(semanaActual, 52),
  };
}

interface Props {
  contexto: Contexto;
  onDatosCambiados: () => void;
  onEditarCotizacion: (id: string) => void;
}

export function VistaCotizaciones({ contexto, onDatosCambiados, onEditarCotizacion }: Props) {
  const [filtro, setFiltro] = useState<FiltroVista>(() => filtroInicial(contexto.semanaActual));
  const [seleccionadas, setSeleccionadas] = useState<string[]>([]);
  const [datos, setDatos] = useState<RespuestaCotizaciones | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [convirtiendoId, setConvirtiendoId] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<PedidoConfirmacion | null>(null);
  const peticion = useRef(0);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      const respuesta = await traerVistaCotizaciones({
        filtro,
        cotizacionesSeleccionadas: seleccionadas,
        hoy: contexto.hoy,
      });
      if (propia !== peticion.current) return;
      setDatos(respuesta);
      // Una cotizacion puede haber sido borrada o convertida desde el panel de Datos,
      // en otra pestaña: se descarta de la seleccion si ya no aparece en la respuesta.
      // Mantiene la misma referencia cuando no cambia nada, para no disparar una
      // nueva recarga en bucle (recargar depende de `seleccionadas`).
      const idsVigentes = new Set(respuesta.cotizaciones.map((c) => c.id));
      setSeleccionadas((prev) => {
        const filtradas = prev.filter((id) => idsVigentes.has(id));
        return filtradas.length === prev.length ? prev : filtradas;
      });
      setError(null);
    } catch (e) {
      if (propia !== peticion.current) return;
      setError((e as Error).message);
    } finally {
      if (propia === peticion.current) setCargando(false);
    }
  }, [filtro, seleccionadas, contexto.hoy]);

  useEffect(() => {
    void recargar();
  }, [recargar]);

  const alternar = (id: string): void => {
    setSeleccionadas((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pedirConversion = (id: string, nombre: string): void => {
    setConfirmacion({
      titulo: `Convertir "${nombre}" en proyecto`,
      mensaje:
        'Se crea un proyecto confirmado con estos mismos datos y se copian las asignaciones de colaboradores que ya tenia cargadas, como asignaciones confirmadas sobre el proyecto nuevo.',
      detalle: 'La cotizacion original se conserva, marcada como convertida (seccion 13).',
      textoConfirmar: 'Convertir',
      alConfirmar: async () => {
        setConvirtiendoId(id);
        try {
          await convertirCotizacion(id);
          setAviso(`"${nombre}" convertida en proyecto.`);
          onDatosCambiados();
          await recargar();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setConvirtiendoId(null);
        }
      },
    });
  };

  const pedirBorrado = (id: string, nombre: string): void => {
    setConfirmacion({
      titulo: `Borrar "${nombre}"`,
      mensaje: 'Esta accion no se puede deshacer. Se borran tambien sus asignaciones potenciales.',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarCotizacion(id);
          setAviso(`"${nombre}" borrada.`);
          onDatosCambiados();
          await recargar();
        } catch (e) {
          const error = e as ErrorServidor;
          setError(error.errores.length > 0 ? error.errores.join(' ') : error.message);
        }
      },
    });
  };

  const filas = datos?.cotizaciones ?? [];
  const seleccionadasSet = useMemo(() => new Set(seleccionadas), [seleccionadas]);
  const horasPotenciales = filas
    .filter((c) => seleccionadasSet.has(c.id))
    .reduce((acc, c) => acc + c.horasTotales, 0);
  const enRiesgo = filas.filter((c) => seleccionadasSet.has(c.id) && c.cumpleDeadline === false).length;

  const semanas = datos?.semanal.semanas ?? [];
  const impactoProyectos = (datos?.impactoProyectos ?? []).filter((p) => {
    // Se descartan los que no cambian: misma fecha exacta, o "no llega en el
    // horizonte" en los dos escenarios por igual (diasDeDiferencia da null en ambos
    // casos, hay que distinguirlos mirando las fechas).
    if (p.diasDeDiferencia === 0) return false;
    if (p.fechaFinEstimadaSinCotizaciones === null && p.fechaFinEstimadaConCotizaciones === null) return false;
    return true;
  });
  const impactoColaboradores = datos?.impactoColaboradores ?? [];

  return (
    <>
      <Confirmacion pedido={confirmacion} onCerrar={() => setConfirmacion(null)} />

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
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde-cot">Periodo desde</label>
            <input
              id="desde-cot"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta-cot">Periodo hasta</label>
            <input
              id="hasta-cot"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => setFiltro(filtroInicial(contexto.semanaActual))}
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}
      {aviso !== null && <div className="mensaje info">{aviso}</div>}

      {datos !== null && (
        <>
          <section className="panel">
            <h2>Cotizaciones ({filas.length})</h2>
            <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 13 }}>
              Tildá una o varias para incorporarlas al cálculo: se recalcula todo automáticamente, usando
              la capacidad real disponible como base (esta pestaña nunca afecta el cálculo de los proyectos
              reales del Tablero ni de Colaboradores).
            </p>
            <div className="tabla-envoltorio" style={{ maxHeight: 420 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th></th>
                    <th style={{ textAlign: 'left' }}>Cotizacion</th>
                    <th style={{ textAlign: 'left' }}>Area</th>
                    <th>Horas potenciales</th>
                    <th>Inicio estimado</th>
                    <th>Fecha limite</th>
                    <th>Fecha estimada de fin</th>
                    <th>Cumple</th>
                    <th style={{ textAlign: 'left' }}>Estado</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={c.seleccionada}
                          onChange={() => alternar(c.id)}
                          aria-label={`Incorporar "${c.nombre}" al calculo`}
                        />
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        {c.nombre}
                        {c.cliente !== null && (
                          <div style={{ color: 'var(--texto-tenue)', fontSize: 11.5 }}>{c.cliente}</div>
                        )}
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        {c.area}
                        {c.subarea ? ` - ${c.subarea}` : ''}
                      </td>
                      <td>{horas.format(c.horasTotales)}</td>
                      <td>{formatearFecha(c.fechaInicio)}</td>
                      <td>{formatearFechaOSino(c.fechaDeadline)}</td>
                      <td>
                        {!c.seleccionada ? (
                          <span style={{ color: 'var(--texto-tenue)' }}>—</span>
                        ) : c.fechaFinEstimada !== null ? (
                          formatearFecha(c.fechaFinEstimada)
                        ) : (
                          <span title="No se agotan las horas totales dentro del horizonte calculado, al ritmo actual de asignacion.">
                            no llega en el horizonte
                          </span>
                        )}
                      </td>
                      <td>
                        {c.cumpleDeadline === null ? (
                          '—'
                        ) : c.cumpleDeadline ? (
                          <span className="icono-cumple si">✓</span>
                        ) : (
                          <span className="icono-cumple no">✗</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'left' }}>{c.estado}</td>
                      <td>
                        <button type="button" className="boton-fila" onClick={() => onEditarCotizacion(c.id)}>
                          Editar
                        </button>
                        <button
                          type="button"
                          className="boton-fila"
                          disabled={convirtiendoId !== null}
                          onClick={() => pedirConversion(c.id, c.nombre)}
                        >
                          {convirtiendoId === c.id ? 'Convirtiendo...' : 'Convertir a proyecto'}
                        </button>
                        <button
                          type="button"
                          className="boton-fila peligro"
                          onClick={() => pedirBorrado(c.id, c.nombre)}
                        >
                          Borrar
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filas.length === 0 && (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'No hay cotizaciones cargadas todavia.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="tarjetas">
            <div className="tarjeta">
              <div className="etiqueta">Cotizaciones incorporadas</div>
              <div className="valor">{seleccionadas.length}</div>
              <div className="nota">de {filas.length} disponibles</div>
            </div>
            <div className="tarjeta">
              <div className="etiqueta">Horas potenciales incorporadas</div>
              <div className="valor">
                {horas.format(horasPotenciales)}
                <span className="unidad">h</span>
              </div>
              <div className="nota">Suma sin ponderar: todas las cotizaciones cuentan por igual</div>
            </div>
            <div className={`tarjeta${enRiesgo > 0 ? ' aviso' : ''}`}>
              <div className="etiqueta">Cotizaciones incorporadas en riesgo</div>
              <div className="valor">{enRiesgo}</div>
              <div className="nota">No llegarian a la fecha limite del cliente, al ritmo actual</div>
            </div>
          </div>

          <section className="panel">
            <h2>Capacidad real vs. con las cotizaciones incorporadas</h2>
            <div className="cuerpo" style={{ paddingBottom: 4 }}>
              <div className="grafico" style={{ height: 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={semanas} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="var(--borde)" vertical={false} />
                    <XAxis
                      dataKey="semana"
                      tickFormatter={(v: string) => formatearFecha(v)}
                      tick={{ fontSize: 11, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      tickFormatter={(v: number) => horas.format(v)}
                    />
                    <Tooltip
                      labelFormatter={(label) => formatearFecha(String(label))}
                      formatter={(value, name) => [`${horas.format(Number(value))} h`, String(name)]}
                    />
                    <Bar dataKey="horasProyectos" stackId="s" name="Proyectos reales" fill="var(--ocupado)" />
                    <Bar dataKey="horasCotizaciones" stackId="s" name="Cotizaciones" fill="var(--cotizacion)" />
                    <Bar dataKey="horasLibres" stackId="s" name="Libres" fill="var(--capacidad)" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="leyenda">
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--ocupado)' }} />
                Proyectos reales
              </span>
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--cotizacion)' }} />
                Cotizaciones incorporadas
              </span>
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--capacidad)' }} />
                Libres
              </span>
            </div>
          </section>

          <section className="panel">
            <h2>Impacto en proyectos reales ({impactoProyectos.length})</h2>
            <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 13 }}>
              Compara, proyecto por proyecto, la fecha estimada de fin sin incorporar ninguna cotizacion
              contra la fecha con las cotizaciones tildadas incorporadas. Solo se listan los que cambian.
            </p>
            <div className="tabla-envoltorio" style={{ maxHeight: 360 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Proyecto</th>
                    <th style={{ textAlign: 'left' }}>Area</th>
                    <th>Fin sin cotizaciones</th>
                    <th>Fin con cotizaciones</th>
                    <th>Diferencia</th>
                  </tr>
                </thead>
                <tbody>
                  {impactoProyectos.map((p) => (
                    <tr key={p.id}>
                      <td style={{ textAlign: 'left' }}>{p.nombre}</td>
                      <td style={{ textAlign: 'left' }}>
                        {p.area}
                        {p.subarea ? ` - ${p.subarea}` : ''}
                      </td>
                      <td>
                        {p.fechaFinEstimadaSinCotizaciones !== null
                          ? formatearFecha(p.fechaFinEstimadaSinCotizaciones)
                          : 'no llega en el horizonte'}
                      </td>
                      <td>
                        {p.fechaFinEstimadaConCotizaciones !== null
                          ? formatearFecha(p.fechaFinEstimadaConCotizaciones)
                          : 'no llega en el horizonte'}
                      </td>
                      <td className={p.diasDeDiferencia !== null && p.diasDeDiferencia > 0 ? 'bajo' : undefined}>
                        {p.diasDeDiferencia === null
                          ? '—'
                          : p.diasDeDiferencia > 0
                            ? `+${p.diasDeDiferencia} dias`
                            : `${p.diasDeDiferencia} dias`}
                      </td>
                    </tr>
                  ))}
                  {impactoProyectos.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {seleccionadas.length === 0
                          ? 'Tilda una cotizacion para ver el impacto.'
                          : 'Ningun proyecto real cambia de fecha con la seleccion actual.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2>Impacto por colaborador ({impactoColaboradores.length})</h2>
            <div className="tabla-envoltorio" style={{ maxHeight: 360 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Colaborador</th>
                    <th style={{ textAlign: 'left' }}>Area</th>
                    <th>Ocupacion pico sin cotizaciones</th>
                    <th>Ocupacion pico con cotizaciones</th>
                    <th>Alerta</th>
                  </tr>
                </thead>
                <tbody>
                  {impactoColaboradores.map((c) => (
                    <tr key={c.colaboradorId}>
                      <td style={{ textAlign: 'left' }}>{c.nombre}</td>
                      <td style={{ textAlign: 'left' }}>
                        {c.area}
                        {c.subarea ? ` - ${c.subarea}` : ''}
                      </td>
                      <td>{formatoOcupacion(c.ocupacionPicoSinCotizaciones)}</td>
                      <td className={c.semanasSobreasignado > 0 ? 'bajo' : undefined}>
                        {formatoOcupacion(c.ocupacionPicoConCotizaciones)}
                      </td>
                      <td>
                        {c.semanasSobreasignado > 0 ? (
                          <span className="marca-estado revisar">
                            Sobreasignado {c.semanasSobreasignado} sem.
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                  {impactoColaboradores.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'No hay colaboradores activos en el filtro.'}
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
