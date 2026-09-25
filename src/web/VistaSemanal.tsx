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
import { traerVistaSemanal, type Contexto, type RespuestaSemanal } from './api';
import { formatearFecha } from './formato';
import {
  clientesFiltrados,
  FILTRO_PROYECTO_VACIO,
  itemIdsPorFiltroProyecto,
  nombresFiltrados,
  numerosPresupuestoFiltrados,
  subareasFiltradas,
  type FiltroProyecto,
} from './opcionesFiltradas';
import { SelectorMultiple } from './SelectorMultiple';
import { SelectorVista, type VistaTablero } from './SelectorVista';
import { useAutoRefresh } from './useAutoRefresh';

// "Cotizacion" no se ofrece acá (a pedido del usuario): esta vista siempre pide el
// escenario con `cotizacionesIncluidas: []`, así que ningún item puede tener ese estado
// — mostrarlo como opción sería un filtro que nunca encuentra nada. Las cotizaciones
// solo se filtran/muestran en la pestaña Cotizaciones. "Pausado" (D32) sí es un estado
// real y filtrable, distinto de "en curso".
const ESTADOS: Array<{ valor: EstadoItemVista; etiqueta: string }> = [
  { valor: 'en curso', etiqueta: 'En curso' },
  { valor: 'pausado', etiqueta: 'Pausado' },
  { valor: 'terminado', etiqueta: 'Terminado' },
];

/** Formas disponibles del grafico semanal. La linea de equilibrio y el marcador de
 *  semana en curso se mantienen en las dos. */
type TipoGrafico = 'apiladas' | 'lineas';

const TIPOS_GRAFICO: Array<{ id: TipoGrafico; etiqueta: string; ayuda: string }> = [
  {
    id: 'apiladas',
    etiqueta: 'Barras apiladas',
    ayuda: 'La barra completa es la capacidad de la semana: lo ocupado abajo y lo libre arriba.',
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
  /** Compartido con Detalle por proyecto y Resumen trimestral (a pedido del usuario). */
  filtro: FiltroVista;
  onCambiarFiltro: (actualizar: (previo: FiltroVista) => FiltroVista) => void;
  /** N° de presupuesto / Nombre / Cliente (a pedido del usuario), compartido con Detalle por proyecto. */
  filtroProyecto: FiltroProyecto;
  onCambiarFiltroProyecto: (actualizar: (previo: FiltroProyecto) => FiltroProyecto) => void;
  /** Selector de Vista, mostrado al lado de Filtros (a pedido del usuario). */
  vista: VistaTablero;
  onCambiarVista: (vista: VistaTablero) => void;
}

export function VistaSemanal({
  contexto,
  filtro,
  onCambiarFiltro,
  filtroProyecto,
  onCambiarFiltroProyecto,
  vista,
  onCambiarVista,
}: Props) {
  // Se edita solo desde Parametros (Datos): tenerlo tambien acá era redundante (a
  // pedido del usuario). El valor guardado ya llega actualizado por la misma cadena de
  // recarga que usa el resto del contexto.
  const objetivo = contexto.parametros.objetivoHorasSemana;
  const [tipoGrafico, setTipoGrafico] = useState<TipoGrafico>('apiladas');
  const [datos, setDatos] = useState<RespuestaSemanal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const peticion = useRef(0);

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
  useAutoRefresh(recargar);

  const filas = useMemo(
    () =>
      (datos?.semanas ?? []).map((s) => ({
        ...s,
        etiqueta: etiquetaSemana(s.semana),
      })),
    [datos],
  );

  const semanaActualEnRango = filas.some((f) => f.esSemanaActual);
  const proporcionMedia =
    filas.length === 0 ? 1 : filas.reduce((t, f) => t + f.proporcionFiltrada, 0) / filas.length;
  const hayCotizaciones = filas.some((f) => f.horasCotizaciones > 0.01);
  const prorrateado = datos?.objetivoProrrateado === true;

  // Filtros sincronizados entre si (a pedido del usuario): Subarea se acota por el
  // Area elegida, y N° de presupuesto / Nombre / Cliente por Area/Subarea/Estado
  // elegidos (y entre si: elegir un Cliente acota los Nombres y N° disponibles).
  const subareasDisponibles = useMemo(
    () => subareasFiltradas(contexto.opciones, filtro),
    [contexto.opciones, filtro.areas],
  );
  const numerosDisponibles = useMemo(
    () => numerosPresupuestoFiltrados(contexto.opciones, filtro, filtroProyecto),
    [contexto.opciones, filtro.areas, filtro.subareas, filtro.estados, filtroProyecto],
  );
  const nombresDisponibles = useMemo(
    () => nombresFiltrados(contexto.opciones, filtro, filtroProyecto),
    [contexto.opciones, filtro.areas, filtro.subareas, filtro.estados, filtroProyecto],
  );
  const clientesDisponibles = useMemo(
    () => clientesFiltrados(contexto.opciones, filtro, filtroProyecto),
    [contexto.opciones, filtro.areas, filtro.subareas, filtro.estados, filtroProyecto],
  );

  // Si al acotar las opciones alguna seleccion previa deja de ser valida, se descarta
  // (si no, quedaria "elegida" pero invisible en la lista, sin forma facil de sacarla).
  useEffect(() => {
    const validas = new Set(subareasDisponibles.map((s) => s.valor));
    const podada = filtro.subareas.filter((s) => validas.has(s));
    if (podada.length !== filtro.subareas.length) {
      onCambiarFiltro((f) => ({ ...f, subareas: podada }));
    }
  }, [subareasDisponibles]);

  useEffect(() => {
    const validos = new Set(numerosDisponibles.map((o) => o.valor));
    const podados = filtroProyecto.numerosPresupuesto.filter((v) => validos.has(v));
    if (podados.length !== filtroProyecto.numerosPresupuesto.length) {
      onCambiarFiltroProyecto((f) => ({ ...f, numerosPresupuesto: podados }));
    }
  }, [numerosDisponibles]);

  useEffect(() => {
    const validos = new Set(nombresDisponibles.map((o) => o.valor));
    const podados = filtroProyecto.nombres.filter((v) => validos.has(v));
    if (podados.length !== filtroProyecto.nombres.length) {
      onCambiarFiltroProyecto((f) => ({ ...f, nombres: podados }));
    }
  }, [nombresDisponibles]);

  useEffect(() => {
    const validos = new Set(clientesDisponibles.map((o) => o.valor));
    const podados = filtroProyecto.clientes.filter((v) => validos.has(v));
    if (podados.length !== filtroProyecto.clientes.length) {
      onCambiarFiltroProyecto((f) => ({ ...f, clientes: podados }));
    }
  }, [clientesDisponibles]);

  // Los itemIds efectivos (los que de verdad se mandan al motor) son enteramente
  // derivados de N°/Nombre/Cliente: se recalculan cada vez que cambia cualquiera de
  // los tres, o el recorte de Area/Subarea/Estado.
  useEffect(() => {
    const nuevos = itemIdsPorFiltroProyecto(contexto.opciones, filtro, filtroProyecto);
    const igual =
      nuevos.length === filtro.itemIds.length && new Set(nuevos).size === new Set([...nuevos, ...filtro.itemIds]).size;
    if (!igual) onCambiarFiltro((f) => ({ ...f, itemIds: nuevos }));
  }, [contexto.opciones, filtro.areas, filtro.subareas, filtro.estados, filtroProyecto]);

  return (
    <>
      <SelectorVista vista={vista} onCambiarVista={onCambiarVista} />
      <section className="panel panel-filtros">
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
            opciones={subareasDisponibles}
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
            etiqueta="N° presupuesto"
            opciones={numerosDisponibles}
            seleccion={filtroProyecto.numerosPresupuesto}
            onCambio={(numerosPresupuesto) => onCambiarFiltroProyecto((f) => ({ ...f, numerosPresupuesto }))}
            textoVacio="Todos"
            anchoMinimo={150}
          />
          <SelectorMultiple
            etiqueta="Proyecto"
            opciones={nombresDisponibles}
            seleccion={filtroProyecto.nombres}
            onCambio={(nombres) => onCambiarFiltroProyecto((f) => ({ ...f, nombres }))}
            textoVacio="Todos"
            anchoMinimo={200}
            anchoMaximo={200}
          />
          <SelectorMultiple
            etiqueta="Cliente"
            opciones={clientesDisponibles}
            seleccion={filtroProyecto.clientes}
            onCambio={(clientes) => onCambiarFiltroProyecto((f) => ({ ...f, clientes }))}
            textoVacio="Todos"
            anchoMinimo={170}
          />

          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="desde">Desde</label>
            <input
              id="desde"
              type="date"
              value={filtro.desde ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, desde: e.target.value || null }))}
            />
          </div>
          <div className="campo" style={{ minWidth: 145 }}>
            <label htmlFor="hasta">Hasta</label>
            <input
              id="hasta"
              type="date"
              value={filtro.hasta ?? ''}
              onChange={(e) => onCambiarFiltro((f) => ({ ...f, hasta: e.target.value || null }))}
            />
          </div>

          <button
            type="button"
            className="enlace-tenue"
            onClick={() => {
              onCambiarFiltro(() => ({
                areas: [],
                subareas: [],
                itemIds: [],
                estados: [],
                desde: sumarSemanas(contexto.semanaActual, -26),
                hasta: sumarSemanas(contexto.semanaActual, 52),
              }));
              onCambiarFiltroProyecto(() => FILTRO_PROYECTO_VACIO);
            }}
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}

      {datos !== null && (
        <>
          <div className="fila-resumen">
            <section className="panel panel-grafico">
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
                <span style={{ fontSize: 16, color: 'var(--texto-tenue)', paddingBottom: 8 }}>
                  {TIPOS_GRAFICO.find((t) => t.id === tipoGrafico)?.ayuda}
                </span>
              </div>
              <div className="grafico">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={filas} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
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
                      tickFormatter={(v: number) => horas.format(v)}
                      label={{
                        value: 'horas',
                        angle: -90,
                        position: 'insideLeft',
                        style: { fontSize: 14, fill: 'var(--texto-tenue)' },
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
                          style: { fontSize: 14, fill: 'var(--semana-actual)' },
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
                etiqueta="Horas p/ vender y llegar al objetivo"
                valor={datos.kpis.horasFaltantesParaObjetivo}
                nota={
                  datos.kpis.semanasBajoObjetivo > 0
                    ? `${datos.kpis.semanasBajoObjetivo} de ${datos.kpis.semanasConsideradas} semanas bajo el objetivo`
                    : 'Todas las semanas alcanzan el objetivo'
                }
                aviso={datos.kpis.horasFaltantesParaObjetivo > 0}
              />
              <Tarjeta
                etiqueta="Eficiencia del proyecto"
                valor={datos.kpis.eficienciaProyecto}
                unidad="%"
                formatoValor={(v) => horasFinas.format(v)}
                nota={
                  datos.kpis.eficienciaProyecto === null
                    ? 'Filtrá un unico proyecto con avance cargado'
                    : 'Hs presupuestadas / hs finales estimadas'
                }
              />
            </div>
          </div>
        </>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}

// ---------------------------------------------------------------------------

interface PropsTarjeta {
  etiqueta: string;
  /** `null` cuando el dato no aplica (ej. Eficiencia sin un unico proyecto filtrado). */
  valor: number | null;
  unidad?: string;
  nota?: string;
  aviso?: boolean;
  enteroSinUnidad?: boolean;
  formatoValor?: (valor: number) => string;
}

function Tarjeta({ etiqueta, valor, unidad, nota, aviso, enteroSinUnidad, formatoValor }: PropsTarjeta) {
  return (
    <div className={aviso === true ? 'tarjeta aviso' : 'tarjeta'}>
      <div className="etiqueta">{etiqueta}</div>
      <div className="valor">
        {valor === null ? '—' : (formatoValor ?? horas.format)(valor)}
        {valor !== null && (
          <span className="unidad">{unidad ?? (enteroSinUnidad === true ? '' : 'h')}</span>
        )}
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
