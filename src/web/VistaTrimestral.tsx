/**
 * Vista 20.5 — Resumen trimestral.
 *
 * Contenido obligatorio que implementa (sección 20.5):
 *  - gráfico de horas ocupadas vs. libres por trimestre / período fiscal;
 *  - tarjeta de horas disponibles totales del período (y de la capacidad ocupada);
 *  - factor estacional, en un pivot Área × Trimestre (a pedido del usuario, igual en
 *    diseño al tablero de referencia existente en Power BI);
 *  - filtros por Área/Subárea y por Trimestre.
 *
 * A diferencia de Resumen semanal y Detalle por proyecto, esta vista NO tiene selector
 * de Período (Desde/Hasta), aunque sí comparte Área/Subárea con el resto del Tablero (a
 * pedido del usuario): un "Desde"/"Hasta" que no coincide con un límite de trimestre
 * fiscal corta el primer o el último trimestre a la mitad, mostrando una barra mucho
 * más baja que no refleja una caída real de capacidad — solo que ese trimestre quedó
 * incompleto en el rango filtrado. El mismo problema puede pasar sin ningún filtro de
 * fechas: el trimestre en el borde del horizonte calculado (el motor lo calcula solo, D54)
 * también queda a medias. Por eso, además de no tener Desde/Hasta, esta
 * vista descarta cualquier trimestre que no reciba TODAS las semanas que le
 * corresponderían si estuviera completo (`semanasEnTrimestre`, sección de calendario) —
 * nunca se muestra una barra corta que en realidad es un trimestre recortado.
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este
 * archivo no calcula capacidad, ocupación ni el factor estacional (sección 24.5).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { semanasEnTrimestre } from '../motor/calendario';
import type { FiltroVista } from '../motor/vistas';
import { traerVistaTrimestral, type Contexto, type RespuestaTrimestral } from './api';
import { actualizarParametro, ErrorServidor } from './datos/api';
import { useOrden } from './datos/primitivos';
import { useRegistrarDeshacer } from './deshacer';
import { cantidadConNombre, formatearFecha, formatearNumero, formatearPorcentaje } from './formato';
import { subareasFiltradas } from './opcionesFiltradas';
import { SelectorMultiple } from './SelectorMultiple';
import { SelectorVista, type VistaTablero } from './SelectorVista';
import { useAutoRefresh } from './useAutoRefresh';

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

function formatoFactor(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : formatearPorcentaje(v * 100);
}

interface Props {
  contexto: Contexto;
  /**
   * Compartido con Resumen semanal y Detalle por proyecto (a pedido del usuario), pero
   * solo para Area/Subarea: esta vista no tiene Desde/Hasta ni selector de Estado o de
   * Proyecto, asi que esos campos se ignoran aca aunque vengan seteados desde otra
   * pestana (decision del usuario, para que el filtro nunca actue "invisible").
   */
  filtro: FiltroVista;
  onCambiarFiltro: (actualizar: (previo: FiltroVista) => FiltroVista) => void;
  /** Selector de Vista, mostrado al lado de Filtros (a pedido del usuario). */
  vista: VistaTablero;
  onCambiarVista: (vista: VistaTablero) => void;
  /** Para refrescar el contexto de la app despues de guardar el objetivo trimestral. */
  onDatosCambiados: () => void;
}

export function VistaTrimestral({
  contexto,
  filtro,
  onCambiarFiltro,
  vista,
  onCambiarVista,
  onDatosCambiados,
}: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [datos, setDatos] = useState<RespuestaTrimestral | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [trimestresElegidos, setTrimestresElegidos] = useState<string[]>([]);
  const peticion = useRef(0);

  // Objetivo de horas ocupadas por trimestre (a pedido del usuario): valor propio,
  // independiente del semanal, editable con doble click desde aca mismo.
  const objetivoTrimestre = contexto.parametros.objetivoHorasTrimestre;
  const [editandoObjetivo, setEditandoObjetivo] = useState(false);
  const [textoObjetivo, setTextoObjetivo] = useState('');
  const [guardandoObjetivo, setGuardandoObjetivo] = useState(false);
  const [errorObjetivo, setErrorObjetivo] = useState<string | null>(null);
  // Enter (o Escape) cierra el campo y eso le saca el foco: sin esto el blur volvia a guardar y se enviaba dos veces.
  const edicionObjetivoTerminada = useRef(false);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      // Sin recorte de fecha (ver comentario del archivo): siempre se piden TODAS las
      // semanas que calculo el motor unico, para que ningun trimestre quede a medias.
      const filtroEfectivo: FiltroVista = { ...filtro, itemIds: [], estados: [], desde: null, hasta: null };
      const respuesta = await traerVistaTrimestral({
        filtro: filtroEfectivo,
        cotizacionesIncluidas: [],
        hoy: contexto.hoy,
        objetivoHorasTrimestre: objetivoTrimestre,
      });
      if (propia !== peticion.current) return;
      setDatos(respuesta);
      setError(null);
    } catch (e) {
      if (propia !== peticion.current) return;
      setError((e as Error).message);
    } finally {
      if (propia === peticion.current) setCargando(false);
    }
  }, [filtro, contexto.hoy, objetivoTrimestre]);

  useEffect(() => {
    void recargar();
  }, [recargar]);
  useAutoRefresh(recargar);

  // Subarea se acota por el Area elegida (a pedido del usuario, filtros sincronizados).
  const subareasDisponibles = useMemo(
    () => subareasFiltradas(contexto.opciones, filtro),
    [contexto.opciones, filtro.areas],
  );
  useEffect(() => {
    const validas = new Set(subareasDisponibles.map((s) => s.valor));
    const podada = filtro.subareas.filter((s) => validas.has(s));
    if (podada.length !== filtro.subareas.length) {
      onCambiarFiltro((f) => ({ ...f, subareas: podada }));
    }
  }, [subareasDisponibles]);

  const empezarEdicionObjetivo = (): void => {
    setTextoObjetivo(String(objetivoTrimestre));
    setErrorObjetivo(null);
    edicionObjetivoTerminada.current = false;
    setEditandoObjetivo(true);
  };

  const cancelarEdicionObjetivo = (): void => {
    edicionObjetivoTerminada.current = true;
    setEditandoObjetivo(false);
  };

  const confirmarObjetivo = async (): Promise<void> => {
    if (edicionObjetivoTerminada.current) return;
    const limpio = textoObjetivo.trim();
    const nuevo = Number(limpio.replace(',', '.'));
    if (limpio === '' || !Number.isFinite(nuevo) || nuevo < 0) {
      setErrorObjetivo('Tiene que ser un número mayor o igual a cero.');
      return;
    }
    if (nuevo === objetivoTrimestre) {
      cancelarEdicionObjetivo();
      return;
    }
    const anterior = objetivoTrimestre;
    edicionObjetivoTerminada.current = true;
    setGuardandoObjetivo(true);
    setErrorObjetivo(null);
    try {
      await actualizarParametro('objetivo_horas_trimestre', { valor: nuevo });
      setEditandoObjetivo(false);
      onDatosCambiados();
      registrarDeshacer({
        descripcion: 'edición de "Objetivo de horas ocupadas (h/trimestre)"',
        deshacer: async () => {
          await actualizarParametro('objetivo_horas_trimestre', { valor: anterior });
          onDatosCambiados();
        },
      });
    } catch (e) {
      // Sigue abierto para corregir el valor: puede volver a guardar.
      edicionObjetivoTerminada.current = false;
      setErrorObjetivo((e as ErrorServidor).message);
    } finally {
      setGuardandoObjetivo(false);
    }
  };

  // Se descarta cualquier trimestre incompleto (ver comentario del archivo): ni
  // siquiera aparece como opcion para elegir en el filtro de Trimestre.
  const trimestresCompletos = (datos?.trimestres ?? []).filter(
    (t) => t.semanas === semanasEnTrimestre(t.anio, t.numeroTrimestre),
  );
  const opcionesTrimestre = trimestresCompletos.map((t) => ({ valor: t.clave, etiqueta: t.clave }));
  const filas = trimestresCompletos
    .filter((t) => trimestresElegidos.length === 0 || trimestresElegidos.includes(t.clave))
    .map((t) => ({
      ...t,
      etiqueta: `${t.clave}`,
      // Campo plano para poder ordenar la tabla por esta columna (es un valor calculado,
      // no una propiedad propia de la fila).
      porcentajeOcupacion: t.capacidadTotal > 0 ? (t.horasOcupadas / t.capacidadTotal) * 100 : null,
    }));
  const totalCapacidad = filas.reduce((s, f) => s + f.capacidadTotal, 0);
  const totalOcupadas = filas.reduce((s, f) => s + f.horasOcupadas, 0);
  const prorrateado = datos?.objetivoProrrateado === true;
  const proporcionMedia =
    !prorrateado || filas.length === 0 || objetivoTrimestre <= 0
      ? 1
      : filas.reduce((s, f) => s + f.objetivoHoras / objetivoTrimestre, 0) / filas.length;

  // Idem: cada trimestre fiscal como campo plano propio, para poder ordenar por Q1..Q4.
  // La fila "Total Empresa" se ordena aparte y siempre va al final (es un resumen, no un
  // area mas: mezclarla en el ordenamiento la haria saltar de lugar segun la columna elegida).
  const filasFactorEstacionalTodas = (datos?.factorEstacionalPorArea ?? []).map((fila) => ({
    ...fila,
    q1: fila.porTrimestre[1] ?? null,
    q2: fila.porTrimestre[2] ?? null,
    q3: fila.porTrimestre[3] ?? null,
    q4: fila.porTrimestre[4] ?? null,
  }));
  const filasFactorEstacional = filasFactorEstacionalTodas.filter((f) => !f.esTotalEmpresa);
  const filaTotalEmpresa = filasFactorEstacionalTodas.find((f) => f.esTotalEmpresa);

  const ordenFactor = useOrden(filasFactorEstacional, 'area');
  const ordenDetalle = useOrden(filas, 'clave');

  return (
    <>
      <SelectorVista vista={vista} onCambiarVista={onCambiarVista} />
      <section className="panel panel-filtros">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <SelectorMultiple
            etiqueta="Área"
            opciones={contexto.opciones.areas}
            seleccion={filtro.areas}
            onCambio={(areas) => onCambiarFiltro((f) => ({ ...f, areas }))}
          />
          <SelectorMultiple
            etiqueta="Subárea"
            opciones={subareasDisponibles}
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
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => {
              onCambiarFiltro((f) => ({ ...f, areas: [], subareas: [] }));
              setTrimestresElegidos([]);
            }}
          >
            Restablecer filtros
          </button>

          <div className="campo" style={{ minWidth: 190, marginLeft: 'auto' }}>
            <label>Objetivo trimestral</label>
            {!editandoObjetivo ? (
              <button
                type="button"
                className="selector-boton"
                title="Doble click para editar"
                onDoubleClick={empezarEdicionObjetivo}
              >
                {horas.format(objetivoTrimestre)} h
              </button>
            ) : (
              <input
                type="number"
                autoFocus
                min={0}
                step="any"
                disabled={guardandoObjetivo}
                value={textoObjetivo}
                onChange={(e) => setTextoObjetivo(e.target.value)}
                onBlur={() => void confirmarObjetivo()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void confirmarObjetivo();
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelarEdicionObjetivo();
                  }
                }}
              />
            )}
            {errorObjetivo !== null && <div className="error-celda">{errorObjetivo}</div>}
          </div>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}

      {datos !== null && (
        <>
          <div className="tarjetas">
            <div className="tarjeta">
              <div className="etiqueta">Horas disponibles del período</div>
              <div className="valor">
                {horas.format(totalCapacidad)}
                <span className="unidad">h</span>
              </div>
              <div className="nota">
                {cantidadConNombre(filas.length, 'trimestre', 'trimestres')} en el rango filtrado
              </div>
            </div>
            <div className="tarjeta">
              <div className="etiqueta">Horas ocupadas del período</div>
              <div className="valor">
                {horas.format(totalOcupadas)}
                <span className="unidad">h</span>
              </div>
              <div className="nota">
                {totalCapacidad > 0 ? `${formatearPorcentaje((totalOcupadas / totalCapacidad) * 100)} de la capacidad` : '—'}
              </div>
            </div>
            <div className="tarjeta">
              <div className="etiqueta">Trimestre en curso</div>
              <div className="valor" style={{ fontSize: 25 }}>
                Q{datos.numeroTrimestreActual}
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
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 15.5, fill: 'var(--texto-suave)' }} stroke="var(--borde-fuerte)" />
                    <YAxis
                      tick={{ fontSize: 14, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      tickFormatter={(v: number) => horas.format(v)}
                    />
                    <Tooltip
                      formatter={(value, name) => [`${horas.format(Number(value))} h`, String(name)]}
                      labelFormatter={(label) => `Trimestre ${String(label)}`}
                    />
                    <Bar dataKey="horasOcupadas" stackId="t" name="Ocupadas" fill="var(--ocupado)" maxBarSize={60} />
                    <Bar dataKey="horasLibres" stackId="t" name="Libres" fill="var(--capacidad)" maxBarSize={60} />
                    <Line
                      type="monotone"
                      dataKey="objetivoHoras"
                      name="Objetivo"
                      stroke="var(--equilibrio)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={false}
                    />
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
              <span className="clave">
                <span className="muestra linea" />
                Objetivo ({horas.format(objetivoTrimestre)} h/trimestre
                {prorrateado && `, prorrateado al ${formatearNumero(proporcionMedia * 100, 0)} %`})
              </span>
            </div>
          </section>

          <div className="fila-dos-columnas">
            <section className="panel">
              <h2>Factor estacional por Área</h2>
              <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 16.5 }}>
                Calculado por el sistema a partir del historial de licencias, ausencias y feriados:
                horas efectivamente disponibles sobre horas base teóricas, promediado por
                trimestre fiscal (Q1 = set-oct-nov, Q2 = dic-ene-feb, Q3 = mar-abr-may, Q4 = jun-jul-ago).
              </p>
              <div className="tabla-envoltorio">
                <table className="datos">
                  <thead>
                    <tr>
                      {ordenFactor.encabezado('area', 'Área')}
                      {ordenFactor.encabezado('q1', 'Q1')}
                      {ordenFactor.encabezado('q2', 'Q2')}
                      {ordenFactor.encabezado('q3', 'Q3')}
                      {ordenFactor.encabezado('q4', 'Q4')}
                    </tr>
                  </thead>
                  <tbody>
                    {ordenFactor.ordenadas.map((fila) => (
                      <tr key={fila.area}>
                        <td style={{ textAlign: 'left' }}>{fila.area}</td>
                        <td className="sin-corte">{formatoFactor(fila.q1)}</td>
                        <td className="sin-corte">{formatoFactor(fila.q2)}</td>
                        <td className="sin-corte">{formatoFactor(fila.q3)}</td>
                        <td className="sin-corte">{formatoFactor(fila.q4)}</td>
                      </tr>
                    ))}
                    {filaTotalEmpresa !== undefined && (
                      <tr key={filaTotalEmpresa.area} style={{ fontWeight: 600 }}>
                        <td style={{ textAlign: 'left' }}>{filaTotalEmpresa.area}</td>
                        <td className="sin-corte">{formatoFactor(filaTotalEmpresa.q1)}</td>
                        <td className="sin-corte">{formatoFactor(filaTotalEmpresa.q2)}</td>
                        <td className="sin-corte">{formatoFactor(filaTotalEmpresa.q3)}</td>
                        <td className="sin-corte">{formatoFactor(filaTotalEmpresa.q4)}</td>
                      </tr>
                    )}
                    {datos.factorEstacionalPorArea.length === 0 && (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                          Todavía no hay historial suficiente para calcular el factor estacional.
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
                      {ordenDetalle.encabezado('clave', 'Trimestre')}
                      {ordenDetalle.encabezado('capacidadTotal', 'Capacidad')}
                      {ordenDetalle.encabezado('horasOcupadas', 'Ocupadas')}
                      {ordenDetalle.encabezado('horasLibres', 'Libres')}
                      {ordenDetalle.encabezado('porcentajeOcupacion', '% ocupación')}
                    </tr>
                  </thead>
                  <tbody>
                    {ordenDetalle.ordenadas.map((f) => (
                      <tr key={f.clave} className={f.esActual ? 'actual' : undefined}>
                        <td style={{ textAlign: 'left' }}>
                          {f.clave}
                          {f.esActual && ' · en curso'}
                        </td>
                        <td>{horas.format(f.capacidadTotal)}</td>
                        <td>{horas.format(f.horasOcupadas)}</td>
                        <td>{horas.format(f.horasLibres)}</td>
                        <td className="sin-corte">{formatearPorcentaje(f.porcentajeOcupacion)}</td>
                      </tr>
                    ))}
                    {filas.length === 0 && (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                          {cargando ? 'Calculando...' : 'El filtro no deja ningún trimestre.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}
