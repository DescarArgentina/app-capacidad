/**
 * Pestaña de Cotizaciones — proyectos potenciales (secciones 11, 13, 14 y 16).
 *
 * Pestaña separada del Tablero: tildar o destildar una cotización acá NUNCA cambia el
 * cálculo de los proyectos reales (esas vistas siempre piden el escenario con
 * `cotizacionesIncluidas: []`). Lo que hace esta pantalla es comparar dos resultados ya
 * calculados por el motor único — el real y el que incorpora las cotizaciones tildadas
 * usando la capacidad real como base — para ver aproximadamente cuándo terminaría cada
 * cotización si ingresara y qué efecto tendría sobre los proyectos reales. No hay
 * probabilidad de ingreso ponderando nada: todas las cotizaciones se tratan por igual
 * (a pedido del usuario).
 *
 * A pedido del usuario (2026-11-05) la pestaña se ve como siempre: lista con selección,
 * tres tarjetas, gráfico de capacidad real vs. con cotizaciones e impacto en proyectos
 * reales (más ID HubSpot y Fecha cotizada, que son datos de registro). Las funciones de
 * `vistas.ts` para alertas e impacto por colaborador / área quedan disponibles pero no se
 * muestran acá.
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este archivo
 * no calcula fechas, ocupación ni sobreasignación (sección 24.5): solo da formato.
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
import { borrarCotizacion } from './datos/api';
import { Confirmacion, type PedidoConfirmacion, useOrden } from './datos/primitivos';
import { etiquetaArea, formatearFecha, formatearFechaOSino, formatearHoras } from './formato';
import { Globo, Tarjeta } from './graficoSemanal';
import { subareasFiltradas } from './opcionesFiltradas';
import { rangoFechasPorOmision, type RangoFechas } from './rangoFechas';
import { SelectorMultiple } from './SelectorMultiple';
import { useAutoRefresh } from './useAutoRefresh';

type FiltroBase = Omit<FiltroVista, 'desde' | 'hasta'>;

const FILTRO_BASE_VACIO: FiltroBase = { areas: [], subareas: [], itemIds: [], estados: [] };

/** Cómo se llama cada parte de la barra y del globo del gráfico semanal. */
const ETIQUETAS_GRAFICO = {
  proyectos: 'Proyectos reales',
  cotizaciones: 'Cotizaciones incorporadas',
  libres: 'Libres',
  siempreCotizaciones: true,
};

interface Props {
  contexto: Contexto;
  /** Desde/Hasta compartido con el Tablero (sección 25): se recuerda entre visitas y
   * cambiarlo acá también se ve reflejado allá. */
  rangoFechas: RangoFechas;
  onCambiarRangoFechas: (rango: RangoFechas) => void;
  onDatosCambiados: () => void;
  onEditarCotizacion: (id: string) => void;
}

export function VistaCotizaciones({
  contexto,
  rangoFechas,
  onCambiarRangoFechas,
  onDatosCambiados,
  onEditarCotizacion,
}: Props) {
  const [filtroBase, setFiltroBase] = useState<FiltroBase>(FILTRO_BASE_VACIO);
  // Memoizado: si se armara de nuevo en cada render, el efecto que pide los datos se dispararia
  // sin parar (un pedido por cada respuesta).
  const filtro: FiltroVista = useMemo(
    () => ({ ...filtroBase, desde: rangoFechas.desde, hasta: rangoFechas.hasta }),
    [filtroBase, rangoFechas.desde, rangoFechas.hasta],
  );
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
  useAutoRefresh(recargar);

  // Subárea se acota por el Área elegida, igual que en el Tablero (a pedido del usuario); si al
  // cambiar el Área alguna subárea elegida deja de corresponder, se descarta.
  const subareasDisponibles = useMemo(
    () => subareasFiltradas(contexto.opciones, filtroBase),
    [contexto.opciones, filtroBase.areas],
  );
  useEffect(() => {
    const validas = new Set(subareasDisponibles.map((s) => s.valor));
    if (filtroBase.subareas.some((s) => !validas.has(s))) {
      setFiltroBase((f) => ({ ...f, subareas: f.subareas.filter((s) => validas.has(s)) }));
    }
  }, [subareasDisponibles]);

  const alternar = (id: string): void => {
    setAviso(null);
    setSeleccionadas((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
  const pedirConversion = (id: string, nombre: string): void => {
    setConfirmacion({
      titulo: `Convertir "${nombre}" en proyecto`,
      mensaje:
        'Se crea un proyecto confirmado con estos mismos datos y se copian las asignaciones de colaboradores que ya tenía cargadas, como asignaciones confirmadas sobre el proyecto nuevo.',
      detalle: 'La cotización original se conserva, marcada como convertida.',
      textoConfirmar: 'Convertir',
      alConfirmar: async () => {
        setConvirtiendoId(id);
        try {
          await convertirCotizacion(id);
        } finally {
          setConvirtiendoId(null);
        }
        setAviso(`"${nombre}" convertida en proyecto.`);
        onDatosCambiados();
        await recargar();
      },
    });
  };

  const pedirBorrado = (id: string, nombre: string): void => {
    setConfirmacion({
      titulo: `Borrar "${nombre}"`,
      mensaje: 'Esta acción no se puede deshacer. Se borran también sus asignaciones potenciales.',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        await borrarCotizacion(id);
        setAviso(`"${nombre}" borrada.`);
        onDatosCambiados();
        await recargar();
      },
    });
  };

  const filas = datos?.cotizaciones ?? [];
  const seleccionadasSet = useMemo(() => new Set(seleccionadas), [seleccionadas]);
  const horasPotenciales = filas
    .filter((c) => seleccionadasSet.has(c.id))
    .reduce((acc, c) => acc + c.horasTotales, 0);
  const enRiesgo = filas.filter((c) => seleccionadasSet.has(c.id) && c.cumpleDeadline === false).length;

  const semanas = useMemo(
    () => (datos?.semanal.semanas ?? []).map((s) => ({ ...s, etiqueta: formatearFecha(s.semana) })),
    [datos],
  );

  const impactoProyectos = (datos?.impactoProyectos ?? []).filter((p) => {
    // Se descartan los que no cambian: misma fecha exacta, o "no llega en el
    // horizonte" en los dos escenarios por igual (diasDeDiferencia da null en ambos
    // casos, hay que distinguirlos mirando las fechas).
    if (p.diasDeDiferencia === 0) return false;
    if (p.fechaFinEstimadaSinCotizaciones === null && p.fechaFinEstimadaConCotizaciones === null) return false;
    return true;
  });
  // Area ordena por lo que se ve (todas las áreas con su subárea), no solo por el área principal.
  const ordenCotizaciones = useOrden(filas, 'fechaInicio', true, {
    area: (c) => c.areas.map((a) => etiquetaArea(a.area, a.subarea)).join(' | '),
  });
  const ordenImpacto = useOrden(impactoProyectos, 'nombre', true, {
    area: (p) => etiquetaArea(p.area, p.subarea),
  });

  return (
    <>
      <Confirmacion pedido={confirmacion} onCerrar={() => setConfirmacion(null)} />

      <section className="panel">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <SelectorMultiple
            etiqueta="Área"
            opciones={contexto.opciones.areas}
            seleccion={filtro.areas}
            onCambio={(areas) => setFiltroBase((f) => ({ ...f, areas }))}
          />
          <SelectorMultiple
            etiqueta="Subárea"
            opciones={subareasDisponibles}
            seleccion={filtro.subareas}
            onCambio={(subareas) => setFiltroBase((f) => ({ ...f, subareas }))}
            anchoMinimo={230}
          />
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde-cot">Período desde</label>
            <input
              id="desde-cot"
              type="date"
              value={rangoFechas.desde ?? ''}
              onChange={(e) => onCambiarRangoFechas({ ...rangoFechas, desde: e.target.value || null })}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta-cot">Período hasta</label>
            <input
              id="hasta-cot"
              type="date"
              value={rangoFechas.hasta ?? ''}
              onChange={(e) => onCambiarRangoFechas({ ...rangoFechas, hasta: e.target.value || null })}
            />
          </div>
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => {
              setFiltroBase(FILTRO_BASE_VACIO);
              // El mismo rango que restablece el Tablero: es compartido entre las dos pantallas.
              onCambiarRangoFechas(rangoFechasPorOmision(contexto.semanaActual));
            }}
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
            <p className="subtitulo-panel">
              Tildá una o varias para incorporarlas al cálculo: se recalcula todo automáticamente, usando la
              capacidad real disponible como base (esta pestaña nunca afecta el cálculo de los proyectos reales del
              Tablero ni de Colaboradores).
            </p>
            <div className="tabla-envoltorio" style={{ maxHeight: 420 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th></th>
                    {ordenCotizaciones.encabezado('nombre', 'Cotización', { className: 'alinear-izquierda' })}
                    {ordenCotizaciones.encabezado('idHubspot', 'ID HubSpot')}
                    {ordenCotizaciones.encabezado('area', 'Área', { className: 'alinear-izquierda' })}
                    {ordenCotizaciones.encabezado('horasTotales', 'Horas potenciales')}
                    {ordenCotizaciones.encabezado('fechaCotizada', 'Fecha cotizada', {
                      titulo: 'Solo de registro: no interviene en ningún cálculo',
                    })}
                    {ordenCotizaciones.encabezado('fechaInicio', 'Inicio estimado')}
                    {ordenCotizaciones.encabezado('fechaDeadline', 'Fecha límite')}
                    {ordenCotizaciones.encabezado('fechaFinEstimada', 'Fecha estimada de fin')}
                    {ordenCotizaciones.encabezado('cumpleDeadline', 'Cumple')}
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ordenCotizaciones.ordenadas.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={c.seleccionada}
                          onChange={() => alternar(c.id)}
                          aria-label={`Incorporar "${c.nombre}" al cálculo`}
                        />
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        {c.nombre}
                        {c.cliente !== null && (
                          <div style={{ color: 'var(--texto-tenue)', fontSize: 14.5 }}>{c.cliente}</div>
                        )}
                        {c.fueraDelFiltro && (
                          <div
                            style={{ color: 'var(--texto-tenue)', fontSize: 14.5 }}
                            title="Está tildada, por eso sigue en el listado aunque no cumpla el Área, la Subárea o el período elegidos."
                          >
                            Tildada, fuera del filtro actual
                          </div>
                        )}
                      </td>
                      <td>{c.idHubspot ?? '—'}</td>
                      <td className="celda-areas" style={{ textAlign: 'left' }}>
                        {c.areas.map((a, i) => (
                          <div key={i}>{etiquetaArea(a.area, a.subarea)}</div>
                        ))}
                      </td>
                      <td>{formatearHoras(c.horasTotales)}</td>
                      <td>{formatearFechaOSino(c.fechaCotizada)}</td>
                      <td>{formatearFecha(c.fechaInicio)}</td>
                      <td>{formatearFechaOSino(c.fechaDeadline)}</td>
                      <td>
                        {!c.seleccionada ? (
                          <span style={{ color: 'var(--texto-tenue)' }}>—</span>
                        ) : c.fechaFinEstimada !== null ? (
                          formatearFecha(c.fechaFinEstimada)
                        ) : (
                          <span title="Nadie lo trabaja o el ritmo actual de asignación no alcanza para completar sus horas totales en los próximos 5 años.">
                            no tiene capacidad suficiente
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
                        {cargando ? 'Calculando...' : 'No hay cotizaciones cargadas todavía.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="tarjetas">
            <Tarjeta
              etiqueta="Cotizaciones incorporadas"
              valor={seleccionadas.length}
              enteroSinUnidad
              nota={`de ${filas.length} disponibles`}
            />
            <Tarjeta
              etiqueta="Horas potenciales incorporadas"
              valor={horasPotenciales}
              nota="Suma sin ponderar: todas las cotizaciones cuentan por igual"
            />
            <Tarjeta
              etiqueta="Cotizaciones incorporadas en riesgo"
              valor={enRiesgo}
              enteroSinUnidad
              aviso={enRiesgo > 0}
              nota="No llegarían a la fecha límite del cliente, al ritmo actual"
            />
          </div>

          <section className="panel">
            <h2>Capacidad real vs. con las cotizaciones incorporadas</h2>
            <div className="cuerpo" style={{ paddingBottom: 4 }}>
              <div className="grafico" style={{ height: 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={semanas} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="var(--borde)" vertical={false} />
                    <XAxis
                      dataKey="etiqueta"
                      tick={{ fontSize: 14, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      interval="preserveStartEnd"
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 14, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      tickFormatter={(v: number) => formatearHoras(v)}
                      label={{
                        value: 'horas',
                        angle: -90,
                        position: 'insideLeft',
                        style: { fontSize: 14, fill: 'var(--texto-tenue)' },
                      }}
                    />
                    <Tooltip content={<Globo etiquetas={ETIQUETAS_GRAFICO} />} />
                    <Bar
                      dataKey="horasProyectos"
                      stackId="s"
                      name="Proyectos reales"
                      fill="var(--ocupado)"
                      maxBarSize={26}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="horasCotizaciones"
                      stackId="s"
                      name="Cotizaciones incorporadas"
                      fill="var(--cotizacion)"
                      maxBarSize={26}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="horasLibres"
                      stackId="s"
                      name="Libres"
                      fill="var(--capacidad)"
                      maxBarSize={26}
                      isAnimationActive={false}
                    />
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
            <p className="subtitulo-panel">
              Compara, proyecto por proyecto, la fecha estimada de fin sin incorporar ninguna cotización contra la
              fecha con las cotizaciones tildadas incorporadas. Solo se listan los que cambian.
            </p>
            <div className="tabla-envoltorio" style={{ maxHeight: 360 }}>
              <table className="datos">
                <thead>
                  <tr>
                    {ordenImpacto.encabezado('nombre', 'Proyecto', { className: 'alinear-izquierda' })}
                    {ordenImpacto.encabezado('area', 'Área', { className: 'alinear-izquierda' })}
                    {ordenImpacto.encabezado('fechaFinEstimadaSinCotizaciones', 'Fin sin cotizaciones')}
                    {ordenImpacto.encabezado('fechaFinEstimadaConCotizaciones', 'Fin con cotizaciones')}
                    {ordenImpacto.encabezado('diasDeDiferencia', 'Diferencia')}
                  </tr>
                </thead>
                <tbody>
                  {ordenImpacto.ordenadas.map((p) => (
                    <tr key={p.id}>
                      <td style={{ textAlign: 'left' }}>{p.nombre}</td>
                      <td style={{ textAlign: 'left' }}>{etiquetaArea(p.area, p.subarea)}</td>
                      <td>
                        {p.fechaFinEstimadaSinCotizaciones !== null
                          ? formatearFecha(p.fechaFinEstimadaSinCotizaciones)
                          : 'no tiene capacidad suficiente'}
                      </td>
                      <td>
                        {p.fechaFinEstimadaConCotizaciones !== null
                          ? formatearFecha(p.fechaFinEstimadaConCotizaciones)
                          : 'no tiene capacidad suficiente'}
                      </td>
                      <td className={p.diasDeDiferencia !== null && p.diasDeDiferencia > 0 ? 'bajo' : undefined}>
                        {p.diasDeDiferencia === null
                          ? '—'
                          : p.diasDeDiferencia > 0
                            ? `+${p.diasDeDiferencia} días`
                            : `${p.diasDeDiferencia} días`}
                      </td>
                    </tr>
                  ))}
                  {impactoProyectos.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {seleccionadas.length === 0
                          ? 'Tildá una cotización para ver el impacto.'
                          : 'Ningún proyecto real cambia de fecha con la selección actual.'}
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
