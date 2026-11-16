/**
 * Vista 20.4 — Detalle por colaborador (línea de tiempo / Gantt).
 *
 * Contenido obligatorio que implementa (sección 20.4):
 *  - una barra por proyecto asignado a cada colaborador, con su rango de fechas,
 *    coloreada según el estado del proyecto (en curso, en curso - atrasado,
 *    en curso - en plazo, terminado);
 *  - marcador de la semana/fecha actual (regla general de la sección 20);
 *  - filtros por Área/Subárea y por colaborador (selección múltiple).
 *
 * Todas las fechas y estados vienen del motor único a través de la capa de vistas.
 * Este archivo solo convierte fechas a posiciones en píxeles: no calcula fechas,
 * atrasos ni el estado de ningún proyecto (sección 24.5).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { claveSubarea, type EstadoGantt, type FilaSoloPool, type FiltroGantt } from '../motor/vistas';
import { traerVistaGantt, type Contexto, type RespuestaGantt } from './api';
import { etiquetaArea, formatearFecha, formatearNumero } from './formato';
import { subareasFiltradas } from './opcionesFiltradas';
import { SelectorMultiple } from './SelectorMultiple';
import { useAutoRefresh } from './useAutoRefresh';

const PX_POR_DIA = 7;
const ALTO_FILA = 30;
const ALTO_ENCABEZADO = 34;

const COLOR_ESTADO: Record<EstadoGantt, string> = {
  'en curso': 'var(--gantt-en-curso)',
  'en curso - atrasado': 'var(--gantt-atrasado)',
  'en curso - en plazo': 'var(--gantt-en-plazo)',
  terminado: 'var(--gantt-terminado)',
};

/** Texto de cada barra: oscuro sobre los tonos claros y blanco sobre el verde oscuro (contraste de al menos 4,5:1). */
const COLOR_TEXTO_ESTADO: Record<EstadoGantt, string> = {
  'en curso': 'var(--gantt-en-curso-texto)',
  'en curso - atrasado': 'var(--gantt-atrasado-texto)',
  'en curso - en plazo': 'var(--gantt-en-plazo-texto)',
  terminado: 'var(--gantt-terminado-texto)',
};

function aFechaUTC(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function diasEntre(desde: string, hasta: string): number {
  return Math.round((aFechaUTC(hasta).getTime() - aFechaUTC(desde).getTime()) / 86_400_000);
}

function sumarDias(iso: string, dias: number): string {
  const d = aFechaUTC(iso);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Chip de un item cubierto por el pool, con el detalle de la semana actual en un tooltip propio. Si abajo
 * (o a la derecha) no hay lugar para el tooltip, se abre hacia arriba (o hacia la izquierda) para que no se corte.
 */
function ChipSoloPool({ item }: { item: FilaSoloPool }) {
  const [arriba, setArriba] = useState(false);
  const [alineadoADerecha, setAlineadoADerecha] = useState(false);

  const elegirLado = (e: React.SyntheticEvent<HTMLDivElement>): void => {
    const chip = e.currentTarget;
    const globo = chip.querySelector<HTMLElement>('.solo-pool-tooltip');
    const caja = chip.getBoundingClientRect();
    const alto = globo?.offsetHeight || 260;
    const ancho = globo?.offsetWidth || 300;
    const lugarAbajo = window.innerHeight - caja.bottom;
    setArriba(lugarAbajo < alto + 16 && caja.top > lugarAbajo);
    setAlineadoADerecha(caja.left + ancho > window.innerWidth - 16);
  };

  return (
    <div className="solo-pool-chip" tabIndex={0} onMouseEnter={elegirLado} onFocus={elegirLado}>
      {item.nombre}
      <div
        className={`solo-pool-tooltip${arriba ? ' arriba' : ''}${alineadoADerecha ? ' a-la-derecha' : ''}`}
        role="tooltip"
      >
        <div className="titulo">{item.nombre}</div>
        <div className="subtitulo">{etiquetaArea(item.area, item.subarea)}</div>

        <div className="grupo">Aporta al pool esta semana</div>
        {item.contribuyentes.length === 0 ? (
          <p className="vacio">Nadie le está aportando horas al pool esta semana.</p>
        ) : (
          <ul>
            {item.contribuyentes.map((c) => (
              <li key={c.colaboradorId}>
                <span>{c.colaborador}</span>
              </li>
            ))}
          </ul>
        )}

        {item.proyectos.length > 0 && (
          <>
            <div className="grupo">También se cubre con este mismo pool</div>
            <ul>
              {item.proyectos.map((p) => (
                <li key={p.itemId}>
                  <span>{p.nombre}</span>
                  <span className="horas">{formatearNumero(p.horas)} h</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

/** Lunes de la semana de una fecha, para alinear los ticks del encabezado. */
function lunesDe(iso: string): string {
  const d = aFechaUTC(iso);
  const dow = d.getUTCDay();
  const offset = dow === 0 ? 6 : dow - 1;
  return sumarDias(iso, -offset);
}

interface Props {
  contexto: Contexto;
}

export function VistaGantt({ contexto }: Props) {
  const [filtro, setFiltro] = useState<FiltroGantt>({ areas: [], subareas: [], colaboradorIds: [] });
  const [datos, setDatos] = useState<RespuestaGantt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const peticion = useRef(0);
  const pistasRef = useRef<HTMLDivElement>(null);

  // Sincronizado con Area/Subarea (a pedido del usuario, mismo criterio que el resto
  // de la app): elegir un Area/Subarea acota a quienes pertenecen a ella, en vez de
  // seguir ofreciendo a todo el mundo en el desplegable de Colaborador.
  const subareasDisponibles = useMemo(
    () => subareasFiltradas(contexto.opciones, filtro),
    [contexto.opciones, filtro.areas],
  );
  const opcionesColaborador = useMemo(
    () =>
      contexto.colaboradores
        .filter((c) => {
          if (filtro.areas.length > 0 && !filtro.areas.includes(c.area)) return false;
          if (filtro.subareas.length > 0 && !filtro.subareas.includes(claveSubarea(c.area, c.subarea))) {
            return false;
          }
          return true;
        })
        .map((c) => ({
          valor: c.id,
          etiqueta: `${c.nombre} (${c.area}${c.subarea ? ` / ${c.subarea}` : ''})${
            c.fechaBaja !== null ? ` — baja ${formatearFecha(c.fechaBaja)}` : ''
          }`,
        })),
    [contexto.colaboradores, filtro.areas, filtro.subareas],
  );

  // Si al cambiar Área o Subárea alguno de los colaboradores elegidos deja de estar entre las
  // opciones, se descarta (a pedido del usuario): si no, el filtro quedaba con alguien que ya no
  // se ve en la lista, la tabla en "Sin resultados" y el botón mostrando un texto interno.
  useEffect(() => {
    const validos = new Set(opcionesColaborador.map((o) => o.valor));
    if (filtro.colaboradorIds.some((id) => !validos.has(id))) {
      setFiltro((f) => ({ ...f, colaboradorIds: f.colaboradorIds.filter((id) => validos.has(id)) }));
    }
  }, [opcionesColaborador]);

  // Lo mismo con las subáreas elegidas cuando se cambia el Área (igual que en el Tablero).
  useEffect(() => {
    const validas = new Set(subareasDisponibles.map((s) => s.valor));
    if (filtro.subareas.some((s) => !validas.has(s))) {
      setFiltro((f) => ({ ...f, subareas: f.subareas.filter((s) => validas.has(s)) }));
    }
  }, [subareasDisponibles]);

  const recargar = useCallback(async () => {
    const propia = ++peticion.current;
    setCargando(true);
    try {
      const respuesta = await traerVistaGantt({ filtro, hoy: contexto.hoy });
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

  const filas = datos?.filas ?? [];

  const { inicioEscala, finEscala, anchoTotal, ticks } = useMemo(() => {
    if (filas.length === 0) {
      const hoy = contexto.semanaActual;
      const desde = lunesDe(sumarDias(hoy, -28));
      const hasta = sumarDias(hoy, 56);
      return armarEscala(desde, hasta);
    }
    const desdes = filas.map((f) => f.fechaInicio).concat(contexto.semanaActual);
    const hastas = filas.map((f) => f.fechaFin).concat(contexto.semanaActual);
    const desde = lunesDe(desdes.reduce((min, d) => (d < min ? d : min)));
    const hasta = sumarDias(hastas.reduce((max, d) => (d > max ? d : max)), 7);
    return armarEscala(desde, hasta);
  }, [filas, contexto.semanaActual]);

  const xDe = useCallback(
    (iso: string): number => Math.max(0, diasEntre(inicioEscala, iso)) * PX_POR_DIA,
    [inicioEscala],
  );

  // Puede haber proyectos muy antiguos que estiran la escala hacia atras (D28): el scroll
  // arranca centrado en la semana actual en vez de en el proyecto mas viejo, para que lo
  // vigente se vea sin tener que buscarlo.
  useLayoutEffect(() => {
    if (datos === null) return;
    const el = pistasRef.current;
    if (el === null) return;
    const xHoy = xDe(contexto.semanaActual);
    el.scrollLeft = Math.max(0, xHoy - el.clientWidth / 3);
  }, [datos, xDe, contexto.semanaActual]);

  // La barra de scroll horizontal nativa de gantt-pistas le come altura propia (varia
  // segun SO/navegador: 0 con scrollbars superpuestas, ~15px con las clasicas de
  // Windows). Como gantt-pistas ya no puede scrollear verticalmente por su cuenta
  // (tiene que pasar siempre por gantt-envoltorio), gantt-nombres y gantt-pistas
  // reciben la MISMA altura explicita (en vez de depender del stretch de flexbox, que
  // con overflow-y:hidden en un lado y overflow:visible en el otro daba alturas
  // distintas y recortaba la ultima fila).
  const [altoScrollbarHorizontal, setAltoScrollbarHorizontal] = useState(0);
  useLayoutEffect(() => {
    const el = pistasRef.current;
    if (el === null) return;
    setAltoScrollbarHorizontal(el.offsetHeight - el.clientHeight);
  }, [datos]);
  const alturaColumnas = ALTO_ENCABEZADO + Math.max(1, filas.length) * ALTO_FILA + altoScrollbarHorizontal;

  return (
    <>
      <section className="panel">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <SelectorMultiple
            etiqueta="Área"
            opciones={contexto.opciones.areas}
            seleccion={filtro.areas}
            onCambio={(areas) => setFiltro((f) => ({ ...f, areas }))}
          />
          <SelectorMultiple
            etiqueta="Subárea"
            opciones={subareasDisponibles}
            seleccion={filtro.subareas}
            onCambio={(subareas) => setFiltro((f) => ({ ...f, subareas }))}
            anchoMinimo={230}
          />
          <SelectorMultiple
            etiqueta="Colaborador"
            opciones={opcionesColaborador}
            seleccion={filtro.colaboradorIds}
            onCambio={(colaboradorIds) => setFiltro((f) => ({ ...f, colaboradorIds }))}
            textoVacio="Todos"
            anchoMinimo={260}
          />
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => setFiltro({ areas: [], subareas: [], colaboradorIds: [] })}
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo calcular la vista: {error}</div>}

      {datos !== null && (
        <section className="panel">
          <h2>Proyectos por colaborador ({filas.length})</h2>
          <div className="gantt-envoltorio">
            <div className="gantt-nombres" style={{ height: alturaColumnas }}>
              <div className="gantt-espaciador" style={{ height: ALTO_ENCABEZADO }} />
              {filas.map((f, i) => (
                <div
                  key={`${f.colaboradorId}|${f.itemId}|${i}`}
                  className="gantt-nombre-fila"
                  style={{ height: ALTO_FILA }}
                  title={f.colaborador}
                >
                  {f.colaborador}
                </div>
              ))}
              {filas.length === 0 && (
                <div className="gantt-nombre-fila" style={{ height: ALTO_FILA, color: 'var(--texto-tenue)' }}>
                  {cargando ? 'Calculando...' : 'Sin resultados'}
                </div>
              )}
            </div>

            <div className="gantt-pistas" ref={pistasRef} style={{ height: alturaColumnas }}>
              <div style={{ width: anchoTotal, position: 'relative' }}>
                <div className="gantt-ticks" style={{ height: ALTO_ENCABEZADO }}>
                  {ticks.map((t) => (
                    <div key={t.iso} className="gantt-tick" style={{ left: xDe(t.iso) }}>
                      {t.etiqueta}
                    </div>
                  ))}
                </div>
                <div className="gantt-filas" style={{ height: Math.max(1, filas.length) * ALTO_FILA }}>
                  {filas.map((f, i) => {
                    const izq = xDe(f.fechaInicio);
                    const ancho = Math.max(4, xDe(f.fechaFin) - izq);
                    return (
                      <div
                        key={`${f.colaboradorId}|${f.itemId}|${i}`}
                        className="gantt-fila-fondo"
                        style={{ position: 'absolute', top: i * ALTO_FILA, left: 0, right: 0, height: ALTO_FILA }}
                      >
                        <div
                          className="gantt-barra"
                          style={{
                            left: izq,
                            width: ancho,
                            top: 4,
                            height: ALTO_FILA - 8,
                            background: COLOR_ESTADO[f.estado],
                            color: COLOR_TEXTO_ESTADO[f.estado],
                          }}
                          title={`${f.nombre} · ${f.estado} · ${formatearFecha(f.fechaInicio)} a ${formatearFecha(f.fechaFin)}`}
                        >
                          {f.nombre}
                          {f.pausas.map((p) => (
                            <div
                              key={`${p.desde}|${p.hasta}`}
                              className="gantt-barra-pausa"
                              style={{ left: xDe(p.desde) - izq, width: Math.max(2, xDe(p.hasta) - xDe(p.desde)) }}
                              title={`Pausado del ${formatearFecha(p.desde)} al ${formatearFecha(p.hasta)}`}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  <div
                    className="gantt-hoy"
                    style={{ left: xDe(contexto.semanaActual), height: Math.max(1, filas.length) * ALTO_FILA }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="leyenda" style={{ padding: '12px 16px' }}>
            <span className="clave">
              <span className="muestra" style={{ background: 'var(--gantt-en-curso)' }} />
              En curso
            </span>
            <span className="clave">
              <span className="muestra" style={{ background: 'var(--gantt-atrasado)' }} />
              En curso - atrasado
            </span>
            <span className="clave">
              <span className="muestra" style={{ background: 'var(--gantt-en-plazo)' }} />
              En curso - en plazo
            </span>
            <span className="clave">
              <span className="muestra" style={{ background: 'var(--gantt-terminado)' }} />
              Terminado
            </span>
            <span className="clave">
              <span className="muestra gantt-muestra-pausa" />
              Pausado
            </span>
            <span className="clave">
              <span className="muestra vertical" />
              Semana en curso
            </span>
          </div>
        </section>
      )}

      {datos !== null && datos.soloPool.length > 0 && (
        <section className="panel">
          <h2>Cubiertos por el pool, sin asignación directa ({datos.soloPool.length})</h2>
          <div className="cuerpo">
            <p style={{ margin: '0 0 12px', fontSize: 15, color: 'var(--texto-tenue)' }}>
              No tienen una persona puntual asignada: se cubren con el sobrante de su área o subárea.
              Pasar el mouse sobre cada uno para ver quién le aporta horas al pool esta semana y con
              qué otros proyectos lo comparte.
            </p>
            <div className="solo-pool-lista">
              {datos.soloPool.map((p) => (
                <ChipSoloPool key={p.itemId} item={p} />
              ))}
            </div>
          </div>
        </section>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}

interface Tick {
  iso: string;
  etiqueta: string;
}

function armarEscala(
  desde: string,
  hasta: string,
): { inicioEscala: string; finEscala: string; anchoTotal: number; ticks: Tick[] } {
  const dias = Math.max(7, diasEntre(desde, hasta));
  const anchoTotal = dias * PX_POR_DIA;
  const cantidadSemanas = Math.ceil(dias / 7);
  // Si hay muchas semanas en el rango, se muestra un tick cada dos para no amontonar.
  const paso = cantidadSemanas > 26 ? 2 : 1;
  const ticks: Tick[] = [];
  for (let i = 0; i <= cantidadSemanas; i += paso) {
    const iso = sumarDias(desde, i * 7);
    if (iso > hasta) break;
    const d = aFechaUTC(iso);
    ticks.push({
      iso,
      etiqueta: d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
    });
  }
  return { inicioEscala: desde, finEscala: hasta, anchoTotal, ticks };
}
