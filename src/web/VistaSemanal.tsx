/**
 * Vista 20.1 — Resumen de capacidad semanal.
 *
 * Contenido obligatorio que implementa (sección 20.1):
 *  - gráfico de horas ocupadas vs. horas disponibles por semana, en un rango navegable;
 *  - línea de referencia del objetivo de horas ocupadas (acá, un valor tipeable en
 *    horas por semana, D22 revisada) y marcador de la semana en curso;
 *  - filtros por Área/Subárea, período, estado del proyecto y proyecto (selección múltiple);
 *  - tarjetas: horas por vender, horas ocupadas, horas disponibles y capacidad total,
 *    recalculadas según los filtros activos.
 *
 * Todos los números vienen del motor único a través de la capa de vistas. Este archivo
 * no calcula capacidad, ocupación ni umbrales (sección 24.5).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';

import type { EstadoItemVista, FiltroVista } from '../motor/vistas';
import {
  guardarObjetivo,
  traerVistaSemanal,
  type Contexto,
  type RespuestaSemanal,
} from './api';
import { formatearFecha } from './formato';
import { SelectorMultiple } from './SelectorMultiple';

const ESTADOS: Array<{ valor: EstadoItemVista; etiqueta: string }> = [
  { valor: 'en curso', etiqueta: 'En curso' },
  { valor: 'terminado', etiqueta: 'Terminado' },
  { valor: 'cotizacion', etiqueta: 'Cotizacion' },
];

/** Formas disponibles del grafico semanal. La linea de equilibrio y el marcador de
 *  semana en curso se mantienen en las tres. */
type TipoGrafico = 'apiladas' | 'agrupadas' | 'lineas';

const TIPOS_GRAFICO: Array<{ id: TipoGrafico; etiqueta: string; ayuda: string }> = [
  {
    id: 'apiladas',
    etiqueta: 'Barras apiladas',
    ayuda: 'La barra completa es la capacidad de la semana: lo ocupado abajo y lo libre arriba.',
  },
  {
    id: 'agrupadas',
    etiqueta: 'Barras agrupadas',
    ayuda: 'Horas ocupadas y horas disponibles una al lado de la otra, para comparar magnitudes.',
  },
  {
    id: 'lineas',
    etiqueta: 'Lineas',
    ayuda: 'Capacidad y ocupacion como lineas: mejor para ver la tendencia en rangos largos.',
  },
];

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const horasFinas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });

function etiquetaSemana(semana: string): string {
  const [, mes, dia] = semana.split('-');
  return `${dia}/${mes}`;
}

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

interface Props {
  contexto: Contexto;
  onParametrosCambiados: (porcentaje: number) => void;
}

export function VistaSemanal({ contexto, onParametrosCambiados }: Props) {
  // Rango inicial: unas semanas de historia y medio año hacia adelante, para que el
  // gráfico se lea. El usuario lo amplía con los campos de período.
  const [filtro, setFiltro] = useState<FiltroVista>(() => ({
    areas: [],
    subareas: [],
    itemIds: [],
    estados: [],
    desde: sumarSemanas(contexto.semanaActual, -8),
    hasta: sumarSemanas(contexto.semanaActual, 25),
  }));

  const guardado = contexto.parametros.objetivoHorasSemana;
  const [objetivo, setObjetivo] = useState<number>(guardado);
  const [texto, setTexto] = useState<string>(String(guardado));
  const [tipoGrafico, setTipoGrafico] = useState<TipoGrafico>('apiladas');
  const [datos, setDatos] = useState<RespuestaSemanal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const peticion = useRef(0);

  useEffect(() => {
    setObjetivo(guardado);
    setTexto(String(guardado));
  }, [guardado]);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      const respuesta = await traerVistaSemanal({
        filtro,
        cotizacionesIncluidas: [],
        hoy: contexto.hoy,
        objetivoHorasSemana: objetivo,
      });
      // Descarta respuestas viejas que llegan fuera de orden.
      if (propia !== peticion.current) return;
      setDatos(respuesta);
      setError(null);
    } catch (e) {
      if (propia !== peticion.current) return;
      setError((e as Error).message);
    } finally {
      if (propia === peticion.current) setCargando(false);
    }
  }, [filtro, objetivo, contexto.hoy]);

  useEffect(() => {
    void recargar();
  }, [recargar]);

  const aplicarTexto = (): void => {
    const valor = Number(texto.replace(',', '.'));
    if (!Number.isFinite(valor) || valor < 0) {
      setTexto(String(objetivo));
      return;
    }
    setObjetivo(valor);
  };

  const persistir = async (): Promise<void> => {
    setGuardando(true);
    try {
      const { parametros } = await guardarObjetivo(objetivo);
      onParametrosCambiados(parametros.objetivoHorasSemana);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const filas = useMemo(
    () =>
      (datos?.semanas ?? []).map((s) => ({
        ...s,
        etiqueta: etiquetaSemana(s.semana),
      })),
    [datos],
  );

  const semanaActualEnRango = filas.some((f) => f.esSemanaActual);
  const promedioObjetivo =
    filas.length === 0 ? 0 : filas.reduce((t, f) => t + f.objetivoHoras, 0) / filas.length;
  const proporcionMedia =
    filas.length === 0 ? 1 : filas.reduce((t, f) => t + f.proporcionFiltrada, 0) / filas.length;
  const hayCotizaciones = filas.some((f) => f.horasCotizaciones > 0.01);
  const sinCambiosPorGuardar = objetivo === guardado;
  const prorrateado = datos?.objetivoProrrateado === true;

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
            <label htmlFor="desde">Desde</label>
            <input
              id="desde"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta">Hasta</label>
            <input
              id="hasta"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => setFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>

          <div className="campo equilibrio" style={{ minWidth: 290 }}>
            <label htmlFor="objetivo">Objetivo de horas ocupadas</label>
            <div className="entrada">
              <input
                id="objetivo"
                type="number"
                min={0}
                step={10}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onBlur={aplicarTexto}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') aplicarTexto();
                }}
              />
              <span className="signo">h/semana</span>
              <button
                type="button"
                className="boton-primario"
                onClick={() => void persistir()}
                disabled={guardando || sinCambiosPorGuardar}
                title={
                  sinCambiosPorGuardar
                    ? 'El valor actual ya esta guardado'
                    : 'Guardar este objetivo como el valor del modelo'
                }
              >
                {guardando ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
            <span className="equivalencia">
              {prorrateado ? (
                <>
                  Filtro activo: el objetivo se prorratea al{' '}
                  {(proporcionMedia * 100).toFixed(0)} % de la capacidad de la empresa, o sea{' '}
                  {horas.format(promedioObjetivo)} h/semana en promedio
                </>
              ) : (
                <>Objetivo para toda la empresa, igual en todas las semanas</>
              )}
              {!sinCambiosPorGuardar && ` · guardado: ${horas.format(guardado)} h`}
            </span>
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
                desde: sumarSemanas(contexto.semanaActual, -8),
                hasta: sumarSemanas(contexto.semanaActual, 25),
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
          <div className="tarjetas">
            <Tarjeta
              etiqueta="Horas por vender"
              valor={datos.kpis.horasPorVender}
              nota="Capacidad libre en el periodo filtrado"
            />
            <Tarjeta
              etiqueta="Horas ocupadas"
              valor={datos.kpis.horasOcupadas}
              nota={`${horasFinas.format(datos.kpis.porcentajeOcupacion)} % de la capacidad`}
            />
            <Tarjeta
              etiqueta="Capacidad total"
              valor={datos.kpis.capacidadTotal}
              nota={`${datos.kpis.semanasConsideradas} semanas`}
            />
            <Tarjeta
              etiqueta="Semanas bajo el objetivo"
              valor={datos.kpis.semanasBajoObjetivo}
              unidad={`de ${datos.kpis.semanasConsideradas}`}
              nota={
                datos.kpis.semanasBajoObjetivo > 0
                  ? `Faltan ${horas.format(datos.kpis.horasFaltantesParaObjetivo)} h en total`
                  : 'Todas las semanas alcanzan el objetivo'
              }
              aviso={datos.kpis.semanasBajoObjetivo > 0}
              enteroSinUnidad
            />
          </div>

          <section className="panel">
            <h2>Horas ocupadas vs. horas disponibles, por semana</h2>
            <div className="cuerpo" style={{ paddingBottom: 4 }}>
              <div className="barra-vista" style={{ marginBottom: 14 }}>
                <div className="campo" style={{ minWidth: 0 }}>
                  <label>Tipo de grafico</label>
                  <div className="segmentado">
                    {TIPOS_GRAFICO.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={tipoGrafico === t.id}
                        title={t.ayuda}
                        onClick={() => setTipoGrafico(t.id)}
                      >
                        {t.etiqueta}
                      </button>
                    ))}
                  </div>
                </div>
                <span style={{ fontSize: 12.5, color: 'var(--texto-tenue)', paddingBottom: 8 }}>
                  {TIPOS_GRAFICO.find((t) => t.id === tipoGrafico)?.ayuda}
                </span>
              </div>
              <div className="grafico">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={filas} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="var(--borde)" vertical={false} />
                    <XAxis
                      dataKey="etiqueta"
                      tick={{ fontSize: 11, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      interval="preserveStartEnd"
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: 'var(--texto-suave)' }}
                      stroke="var(--borde-fuerte)"
                      tickFormatter={(v: number) => horas.format(v)}
                      label={{
                        value: 'horas',
                        angle: -90,
                        position: 'insideLeft',
                        style: { fontSize: 11, fill: 'var(--texto-tenue)' },
                      }}
                    />
                    <Tooltip content={<Globo />} />

                    {/* Apiladas: la barra completa es la capacidad de la semana, con lo
                        ocupado abajo y lo libre arriba. */}
                    {tipoGrafico === 'apiladas' && (
                      <Bar
                        dataKey="horasProyectos"
                        stackId="capacidad"
                        name="Proyectos"
                        fill="var(--ocupado)"
                        maxBarSize={26}
                      />
                    )}
                    {tipoGrafico === 'apiladas' && hayCotizaciones && (
                      <Bar
                        dataKey="horasCotizaciones"
                        stackId="capacidad"
                        name="Cotizaciones"
                        fill="var(--cotizacion)"
                        maxBarSize={26}
                      />
                    )}
                    {tipoGrafico === 'apiladas' && (
                      <Bar
                        dataKey="horasLibres"
                        stackId="capacidad"
                        name="Libres"
                        fill="var(--capacidad)"
                        maxBarSize={26}
                      />
                    )}

                    {/* Agrupadas: ocupadas y disponibles una al lado de la otra. */}
                    {tipoGrafico === 'agrupadas' && (
                      <Bar
                        dataKey="horasOcupadas"
                        name="Ocupadas"
                        fill="var(--ocupado)"
                        maxBarSize={14}
                      />
                    )}
                    {tipoGrafico === 'agrupadas' && (
                      <Bar
                        dataKey="horasLibres"
                        name="Disponibles"
                        fill="var(--capacidad)"
                        maxBarSize={14}
                      />
                    )}

                    {/* Lineas: capacidad y ocupacion como tendencia. */}
                    {tipoGrafico === 'lineas' && (
                      <Line
                        type="monotone"
                        dataKey="capacidadTotal"
                        name="Capacidad"
                        stroke="var(--borde-fuerte)"
                        strokeWidth={2}
                        dot={false}
                        activeDot={false}
                      />
                    )}
                    {tipoGrafico === 'lineas' && (
                      <Line
                        type="monotone"
                        dataKey="horasOcupadas"
                        name="Ocupadas"
                        stroke="var(--ocupado)"
                        strokeWidth={2.5}
                        dot={false}
                        activeDot={{ r: 3 }}
                      />
                    )}

                    <Line
                      type="stepAfter"
                      dataKey="objetivoHoras"
                      name="Objetivo"
                      stroke="var(--equilibrio)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={false}
                    />

                    {semanaActualEnRango && (
                      <ReferenceLine
                        x={etiquetaSemana(contexto.semanaActual)}
                        stroke="var(--semana-actual)"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        label={{
                          value: 'semana en curso',
                          position: 'insideTopRight',
                          style: { fontSize: 11, fill: 'var(--semana-actual)' },
                        }}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="leyenda">
              <span className="clave">
                <span className="muestra" style={{ background: 'var(--ocupado)' }} />
                {tipoGrafico === 'apiladas' ? 'Horas ocupadas por proyectos' : 'Horas ocupadas'}
              </span>
              {tipoGrafico === 'apiladas' && hayCotizaciones && (
                <span className="clave">
                  <span className="muestra" style={{ background: 'var(--cotizacion)' }} />
                  Horas de cotizaciones
                </span>
              )}
              {tipoGrafico !== 'lineas' && (
                <span className="clave">
                  <span className="muestra" style={{ background: 'var(--capacidad)' }} />
                  Horas disponibles
                </span>
              )}
              {tipoGrafico === 'lineas' && (
                <span className="clave">
                  <span
                    className="muestra linea"
                    style={{ borderTopColor: 'var(--borde-fuerte)' }}
                  />
                  Capacidad total
                </span>
              )}
              <span className="clave">
                <span className="muestra linea" />
                Objetivo ({horas.format(objetivo)} h/semana
                {prorrateado && `, prorrateado al ${(proporcionMedia * 100).toFixed(0)} %`})
              </span>
              <span className="clave">
                <span className="muestra vertical" />
                Semana en curso
              </span>
            </div>
          </section>

          <section className="panel">
            <h2>Detalle semanal</h2>
            <div className="tabla-envoltorio" style={{ maxHeight: 420 }}>
              <table className="datos">
                <thead>
                  <tr>
                    <th>Semana</th>
                    <th>Capacidad (h)</th>
                    <th>Ocupadas (h)</th>
                    <th>Libres (h)</th>
                    <th>% ocupacion</th>
                    <th>Objetivo (h)</th>
                    <th>Falta p/ objetivo (h)</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr
                      key={f.semana}
                      className={f.esSemanaActual ? 'actual' : !f.esFutura ? 'pasada' : undefined}
                    >
                      <td>
                        {formatearFecha(f.semana)}
                        {f.esSemanaActual && ' · en curso'}
                      </td>
                      <td>{horas.format(f.capacidadTotal)}</td>
                      <td>{horas.format(f.horasOcupadas)}</td>
                      <td>{horas.format(f.horasLibres)}</td>
                      <td>
                        {f.capacidadTotal <= 0
                          ? '—'
                          : `${horasFinas.format((f.horasOcupadas / f.capacidadTotal) * 100)} %`}
                      </td>
                      <td>{horas.format(f.objetivoHoras)}</td>
                      <td className={f.bajoObjetivo ? 'bajo' : undefined}>
                        {f.bajoObjetivo ? horas.format(f.horasFaltantesParaObjetivo) : '—'}
                      </td>
                    </tr>
                  ))}
                  {filas.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'El filtro no deja ninguna semana.'}
                      </td>
                    </tr>
                  )}
                </tbody>
                {filas.length > 0 && (
                  <tfoot>
                    <tr className="fila-total">
                      <td>Total del periodo filtrado</td>
                      <td>{horas.format(datos.kpis.capacidadTotal)}</td>
                      <td>{horas.format(datos.kpis.horasOcupadas)}</td>
                      <td>{horas.format(datos.kpis.horasPorVender)}</td>
                      <td>
                        {datos.kpis.capacidadTotal <= 0
                          ? '—'
                          : `${horasFinas.format(datos.kpis.porcentajeOcupacion)} %`}
                      </td>
                      <td>{horas.format(datos.kpis.objetivoHoras)}</td>
                      <td>{horas.format(datos.kpis.horasFaltantesParaObjetivo)}</td>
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

// ---------------------------------------------------------------------------

interface PropsTarjeta {
  etiqueta: string;
  valor: number;
  unidad?: string;
  nota?: string;
  aviso?: boolean;
  enteroSinUnidad?: boolean;
}

function Tarjeta({ etiqueta, valor, unidad, nota, aviso, enteroSinUnidad }: PropsTarjeta) {
  return (
    <div className={aviso === true ? 'tarjeta aviso' : 'tarjeta'}>
      <div className="etiqueta">{etiqueta}</div>
      <div className="valor">
        {horas.format(valor)}
        <span className="unidad">{unidad ?? (enteroSinUnidad === true ? '' : 'h')}</span>
      </div>
      {nota !== undefined && <div className="nota">{nota}</div>}
    </div>
  );
}

function Globo({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  if (active !== true || payload === undefined || payload.length === 0) return null;
  const fila = payload[0]?.payload as
    | {
        semana: string;
        capacidadTotal: number;
        horasProyectos: number;
        horasCotizaciones: number;
        horasOcupadas: number;
        horasLibres: number;
        objetivoHoras: number;
        bajoObjetivo: boolean;
        horasFaltantesParaObjetivo: number;
        esSemanaActual: boolean;
      }
    | undefined;
  if (fila === undefined) return null;

  return (
    <div className="tooltip">
      <div className="titulo">
        Semana del {formatearFecha(fila.semana)}
        {fila.esSemanaActual && ' · en curso'}
      </div>
      <div className="fila">
        <span>Capacidad</span>
        <span className="n">{horasFinas.format(fila.capacidadTotal)} h</span>
      </div>
      <div className="fila">
        <span>Ocupadas por proyectos</span>
        <span className="n">{horasFinas.format(fila.horasProyectos)} h</span>
      </div>
      {fila.horasCotizaciones > 0.01 && (
        <div className="fila">
          <span>De cotizaciones</span>
          <span className="n">{horasFinas.format(fila.horasCotizaciones)} h</span>
        </div>
      )}
      <div className="fila">
        <span>Libres</span>
        <span className="n">{horasFinas.format(fila.horasLibres)} h</span>
      </div>
      <div className="fila">
        <span>Objetivo</span>
        <span className="n">{horasFinas.format(fila.objetivoHoras)} h</span>
      </div>
      {fila.bajoObjetivo && (
        <div className="fila destacado">
          <span>Faltan para el objetivo</span>
          <span className="n">{horasFinas.format(fila.horasFaltantesParaObjetivo)} h</span>
        </div>
      )}
    </div>
  );
}
