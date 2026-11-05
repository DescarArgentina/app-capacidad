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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { lunesDe } from '../motor/calendario';
import {
  estadoGantt,
  type EstadoGantt,
  type EstadoItemVista,
  type FilaDetalleProyecto,
  type FiltroVista,
} from '../motor/vistas';
import { actualizarSeguimientoProyecto, traerVistaProyectos, type Contexto, type RespuestaProyectos } from './api';
import { cerrarProyecto, pausarProyecto, reanudarProyecto } from './datos/api';
import { Confirmacion, useOrden, type PedidoConfirmacion } from './datos/primitivos';
import { useRegistrarDeshacer } from './deshacer';
import { etiquetaArea, formatearFecha, formatearFechaOSino } from './formato';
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
import { TablaFactorEstacional } from './TablaFactorEstacional';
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

const ETIQUETA_ESTADO_GANTT: Record<EstadoGantt, string> = {
  'en curso': 'En curso',
  'en curso - atrasado': 'En curso - atrasado',
  'en curso - en plazo': 'En curso - en plazo',
  terminado: 'Terminado',
};

const horas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const horasFinas = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

function formatearHoras(valor: number | null): string {
  return valor === null ? '—' : horas.format(valor);
}

function formatearPorcentaje(valor: number | null): string {
  return valor === null ? '—' : `${horasFinas.format(valor)} %`;
}

/**
 * Fondo de la celda de Facturacion (a pedido del usuario): en blanco salvo 0 % (rojo),
 * 100 % (verde), o si cambio de valor esta semana (amarillo, lunes a lunes). Los dos
 * primeros ganan sobre el tercero si coinciden (son el estado mas definitivo del dato).
 */
function claseFacturacion(p: Pick<FilaDetalleProyecto, 'porcentajeFacturacion' | 'facturacionModificadoEn'>, hoy: string): string | undefined {
  if (p.porcentajeFacturacion === 0) return 'fondo-alerta';
  if (p.porcentajeFacturacion === 100) return 'fondo-ok';
  if (p.facturacionModificadoEn !== null) {
    const lunesActual = lunesDe(hoy);
    if (p.facturacionModificadoEn.slice(0, 10) >= lunesActual) return 'fondo-revisar';
  }
  return undefined;
}

/**
 * Celda de % de avance / hs consumidas (sección 20.2, a pedido del usuario): doble
 * click para editar, en vez de un formulario aparte, porque son datos que se van a
 * actualizar seguido (y más adelante, según el usuario, podrían venir de un sistema de
 * logueo interno en vez de tipearse a mano).
 */
function CeldaEditableDobleClick<T extends number | string>({
  valor,
  formatear,
  onGuardar,
  minimo,
  maximo,
  tipo = 'numero',
  requerido = false,
  descripcion,
  claseCelda,
  advertencia,
  pedirConfirmacion,
  sinDeshacer = false,
}: {
  /**
   * Si viene, antes de guardar se muestra este aviso con "Guardar igual" / "Cancelar"
   * (p. ej. cuando se edita un proyecto con varias areas sin haber filtrado una).
   */
  advertencia?: string;
  pedirConfirmacion?: (pedido: PedidoConfirmacion) => void;
  /** No registra "deshacer": cuando volver a poner el valor anterior no devuelve lo que habia. */
  sinDeshacer?: boolean;
  valor: T | null;
  formatear: (valor: T | null) => string;
  onGuardar: (valor: T | null) => Promise<void>;
  /** Clase extra en modo lectura (p. ej. para pintar el fondo segun el valor). */
  claseCelda?: string;
  minimo?: number;
  maximo?: number;
  /** 'fecha' usa un input de fecha en vez de numero. Por omision, 'numero'. */
  tipo?: 'numero' | 'fecha';
  /** Si es true, no se puede dejar vacio (el servidor igual lo valida; esto solo evita el viaje). */
  requerido?: boolean;
  /** Para el aviso de "se deshizo: ...", p. ej. "% avance de \"Proyecto X\"". */
  descripcion: string;
}) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Mientras espera la confirmacion, perder el foco (al tocar el aviso) no debe volver a guardar.
  const esperandoConfirmacion = useRef(false);

  useEffect(() => {
    if (editando) inputRef.current?.focus();
  }, [editando]);

  const empezar = (): void => {
    setTexto(valor === null ? '' : String(valor));
    setError(null);
    setEditando(true);
  };

  const confirmar = async (): Promise<void> => {
    const limpio = texto.trim();
    if (limpio === '' && requerido) {
      setError('Este campo es obligatorio');
      return;
    }
    let nuevo: T | null;
    if (tipo === 'fecha') {
      nuevo = (limpio === '' ? null : limpio) as T | null;
    } else {
      const numerico = limpio === '' ? null : Number(limpio);
      if (numerico !== null && Number.isNaN(numerico)) {
        setError('Numero invalido');
        return;
      }
      nuevo = numerico as T | null;
    }
    if (nuevo === valor) {
      setEditando(false);
      return;
    }
    if (advertencia !== undefined && pedirConfirmacion !== undefined) {
      esperandoConfirmacion.current = true;
      pedirConfirmacion({
        titulo: 'Estas editando el proyecto entero',
        mensaje: advertencia,
        textoConfirmar: 'Guardar igual',
        alConfirmar: async () => {
          esperandoConfirmacion.current = false;
          await guardar(nuevo);
        },
        alCancelar: () => {
          esperandoConfirmacion.current = false;
          setEditando(false);
        },
      });
      return;
    }
    await guardar(nuevo);
  };

  const guardar = async (nuevo: T | null): Promise<void> => {
    setGuardando(true);
    setError(null);
    try {
      const valorAnterior = valor;
      await onGuardar(nuevo);
      setEditando(false);
      if (!sinDeshacer) {
        registrarDeshacer({
          descripcion: `edición de ${descripcion}`,
          deshacer: () => onGuardar(valorAnterior),
        });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  if (!editando) {
    return (
      <td
        className={`celda-editable${claseCelda !== undefined ? ` ${claseCelda}` : ''}`}
        title="Doble click para editar"
        onDoubleClick={empezar}
      >
        {formatear(valor)}
      </td>
    );
  }

  return (
    <td className="celda-editable editando">
      <input
        ref={inputRef}
        type={tipo === 'fecha' ? 'date' : 'number'}
        min={tipo === 'numero' ? minimo : undefined}
        max={tipo === 'numero' ? maximo : undefined}
        step={tipo === 'numero' ? 'any' : undefined}
        value={texto}
        disabled={guardando}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => {
          if (!esperandoConfirmacion.current) void confirmar();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void confirmar();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            esperandoConfirmacion.current = false;
            setEditando(false);
          }
        }}
      />
      {error !== null && <div className="error-celda">{error}</div>}
    </td>
  );
}

/**
 * Fila propia (en vez de inline en el `map`) para que el estado de edición de las
 * celdas de doble click no se pierda cuando el auto-refresh de 10 s trae datos nuevos:
 * React la reconcilia por `key` en vez de recrearla.
 */
function FilaTablaProyecto({
  p,
  hoy,
  seleccionada,
  onSeleccionar,
  onCambiado,
  onCerrar,
  onPausar,
  onReanudar,
  onEditar,
  pedirConfirmacion,
}: {
  pedirConfirmacion: (pedido: PedidoConfirmacion) => void;
  p: FilaDetalleProyecto;
  /** Para "cambio esta semana" en la columna Facturacion (lunes a lunes). */
  hoy: string;
  /** `true` si el usuario clickeo esta fila para marcarla (a pedido del usuario: para
   * poder ubicarla despues de desplazarse horizontalmente por la tabla). */
  seleccionada: boolean;
  onSeleccionar: (id: string) => void;
  onCambiado: () => void;
  onCerrar: (p: FilaDetalleProyecto) => void;
  onPausar: (p: FilaDetalleProyecto) => void;
  onReanudar: (p: FilaDetalleProyecto) => void;
  onEditar: (p: FilaDetalleProyecto) => void;
}) {
  const estado = estadoGantt(p);
  // Proyecto con varias areas y sin un area filtrada: lo que se edita es el proyecto entero.
  const edicionDelProyectoEntero = p.esMultiarea && p.tramoId === null;
  const avisoProyectoEntero = edicionDelProyectoEntero
    ? `Este proyecto tiene ${p.cantidadAreas} areas (${p.areas.map((a) => a.area).join(', ')}) y no hay una area filtrada: el cambio es sobre el proyecto entero. ` +
      'El % de avance se aplica igual a todas las areas, las horas consumidas se reparten segun el presupuesto de cada una y las horas presupuestadas se escalan en proporcion. ' +
      'Para cargar los datos de una sola area, filtra por esa area.'
    : undefined;
  const opcionesEdicion = {
    advertencia: avisoProyectoEntero,
    pedirConfirmacion,
    sinDeshacer: edicionDelProyectoEntero,
  };
  // Con un area filtrada de un proyecto con varias, el cambio es solo de esa area.
  const deEstaArea = p.tramoId === null ? {} : { tramoId: p.tramoId };
  const atrasado = p.semanasAtraso !== null && p.semanasAtraso > 0;
  const conExtra = p.horasFaltantesParaDeadline > 0;
  const clases = [
    p.pausaActiva !== null ? 'fila-pausada' : null,
    seleccionada ? 'fila-seleccionada' : null,
  ]
    .filter((c) => c !== null)
    .join(' ');

  return (
    <tr className={clases || undefined} onClick={() => onSeleccionar(p.id)}>
      <td style={{ textAlign: 'left' }}>{p.numeroPresupuesto ?? '—'}</td>
      <td className="columna-proyecto" style={{ textAlign: 'left' }}>
        <div className="texto-proyecto" title={p.nombre}>
          {p.nombre}
        </div>
      </td>
      <td style={{ textAlign: 'left' }}>{p.cliente ?? '—'}</td>
      <CeldaEditableDobleClick
        valor={p.horasPresupuestadas}
        formatear={formatearHoras}
        minimo={0}
        requerido
        descripcion={`horas presupuestadas de "${p.nombre}"`}
        {...opcionesEdicion}
        onGuardar={async (nuevo) => {
          await actualizarSeguimientoProyecto(p.id, { horasPresupuestadas: nuevo!, ...deEstaArea });
          onCambiado();
        }}
      />
      <CeldaEditableDobleClick
        valor={p.horasConsumidas}
        formatear={formatearHoras}
        minimo={0}
        descripcion={`horas consumidas de "${p.nombre}"`}
        {...opcionesEdicion}
        onGuardar={async (nuevo) => {
          await actualizarSeguimientoProyecto(p.id, { horasConsumidas: nuevo, ...deEstaArea });
          onCambiado();
        }}
      />
      <CeldaEditableDobleClick
        valor={p.porcentajeAvance}
        formatear={formatearPorcentaje}
        minimo={0}
        maximo={100}
        descripcion={`% avance de "${p.nombre}"`}
        {...opcionesEdicion}
        onGuardar={async (nuevo) => {
          await actualizarSeguimientoProyecto(p.id, { porcentajeAvance: nuevo, ...deEstaArea });
          onCambiado();
        }}
      />
      <td>{formatearPorcentaje(p.eficiencia)}</td>
      <td>{formatearHoras(p.horasFinalesEstimadas)}</td>
      <td className={p.semanasAtraso === null ? undefined : atrasado ? 'fondo-alerta' : 'fondo-ok'}>
        {p.semanasAtraso ?? '—'}
      </td>
      <td>
        {p.fechaFinReal === null && p.pausaActiva !== null ? (
          // Pausado: no se sigue proyectando capacidad hacia adelante, asi que
          // cualquier fecha (o "no llega en el horizonte") queda enganosa. Se
          // deja vacio hasta que se reanude.
          '—'
        ) : (
          <span className={`marca-fecha-fin ${estado.replace(/ /g, '-')}`}>
            {p.fechaFinReal !== null ? (
              // Proyecto terminado: la fecha real ya se conoce, no hace
              // falta estimarla. Si cerro sin agotar sus horas (D20), no
              // hay "fecha en que se agotarian": la real es la respuesta.
              <>{formatearFecha(p.fechaFinReal)} (real)</>
            ) : p.fechaFinEstimada !== null ? (
              formatearFecha(p.fechaFinEstimada)
            ) : (
              <span title="No se agotan las horas totales dentro del horizonte calculado, al ritmo actual de asignación.">
                no llega en el horizonte
              </span>
            )}
          </span>
        )}
      </td>
      <CeldaEditableDobleClick
        valor={p.porcentajeFacturacion}
        formatear={formatearPorcentaje}
        minimo={0}
        maximo={100}
        descripcion={`facturacion de "${p.nombre}"`}
        claseCelda={claseFacturacion(p, hoy)}
        onGuardar={async (nuevo) => {
          await actualizarSeguimientoProyecto(p.id, { porcentajeFacturacion: nuevo });
          onCambiado();
        }}
      />
      <CeldaEditableDobleClick
        valor={p.fechaDeadline}
        formatear={formatearFechaOSino}
        tipo="fecha"
        descripcion={`fecha limite de "${p.nombre}"`}
        onGuardar={async (nuevo) => {
          await actualizarSeguimientoProyecto(p.id, { fechaDeadline: nuevo });
          onCambiado();
        }}
      />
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
        <span className={`marca-estado-gantt ${estado.replace(/ /g, '-')}`}>{ETIQUETA_ESTADO_GANTT[estado]}</span>
        {p.pausaActiva !== null && (
          <span className="marca-pausado" title={`Pausado desde el ${formatearFecha(p.pausaActiva.desde)}`}>
            {' '}
            Pausado
          </span>
        )}
      </td>
      <td className="celda-areas">
        {p.areas.map((a, i) => (
          <div key={i}>{etiquetaArea(a.area, a.subarea)}</div>
        ))}
      </td>
      <td style={{ textAlign: 'left' }}>
        <button type="button" className="boton-fila" onClick={() => onEditar(p)}>
          Editar
        </button>
        {p.fechaFinReal === null && p.pausaActiva === null && (
          <button type="button" className="boton-fila" onClick={() => onPausar(p)}>
            Pausar
          </button>
        )}
        {p.fechaFinReal === null && p.pausaActiva !== null && (
          <button type="button" className="boton-fila" onClick={() => onReanudar(p)}>
            Reanudar
          </button>
        )}
        {p.fechaFinReal === null && (
          <button type="button" className="boton-fila" onClick={() => onCerrar(p)}>
            Cerrar
          </button>
        )}
      </td>
    </tr>
  );
}

interface Props {
  contexto: Contexto;
  /** Compartido con Resumen semanal y Resumen trimestral (a pedido del usuario). */
  filtro: FiltroVista;
  onCambiarFiltro: (actualizar: (previo: FiltroVista) => FiltroVista) => void;
  /** N° de presupuesto / Nombre / Cliente (a pedido del usuario), compartido con Resumen semanal. */
  filtroProyecto: FiltroProyecto;
  onCambiarFiltroProyecto: (actualizar: (previo: FiltroProyecto) => FiltroProyecto) => void;
  /** Selector de Vista, mostrado al lado de Filtros (a pedido del usuario). */
  vista: VistaTablero;
  onCambiarVista: (vista: VistaTablero) => void;
  /** "Editar" en Acciones lleva a Datos > Proyectos, igual que al editar una cotización. */
  onEditarProyecto: (id: string) => void;
}

export function VistaDetalleProyectos({
  contexto,
  filtro,
  onCambiarFiltro,
  filtroProyecto,
  onCambiarFiltroProyecto,
  vista,
  onCambiarVista,
  onEditarProyecto,
}: Props) {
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

  const [confirmacion, setConfirmacion] = useState<PedidoConfirmacion | null>(null);
  // Fila marcada por el usuario (a pedido del usuario: para ubicarla despues de
  // desplazarse horizontalmente por la tabla, que es bastante ancha). Un click mas la
  // desmarca; clickear otra fila mueve la marca.
  const [filaSeleccionada, setFilaSeleccionada] = useState<string | null>(null);
  const alternarSeleccion = useCallback((id: string) => {
    setFilaSeleccionada((previa) => (previa === id ? null : id));
  }, []);

  const pedirCierre = (p: FilaDetalleProyecto): void => {
    setConfirmacion({
      titulo: `Cerrar "${p.nombre}"`,
      mensaje: 'Despues de la fecha de fin real, el proyecto no consume mas capacidad.',
      textoConfirmar: 'Cerrar proyecto',
      campoFecha: { etiqueta: 'Fecha de fin real', valorInicial: contexto.hoy },
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async (fechaFinReal) => {
        await cerrarProyecto(p.id, fechaFinReal!);
        await recargar();
      },
    });
  };

  const pedirPausa = (p: FilaDetalleProyecto): void => {
    setConfirmacion({
      titulo: `Pausar "${p.nombre}"`,
      mensaje:
        'Mientras este pausado, el proyecto no consume capacidad ni cuenta atraso de fecha limite ' +
        '(si tenia una cargada, se borra: no se puede seguir midiendo el cumplimiento sin saber ' +
        'cuando se reanuda). Al reanudarlo, retoma exactamente con las horas que le quedaban.',
      textoConfirmar: 'Pausar proyecto',
      campoFecha: { etiqueta: 'Fecha de pausa', valorInicial: contexto.hoy },
      alConfirmar: async (fechaDesde) => {
        await pausarProyecto(p.id, fechaDesde!);
        await recargar();
      },
    });
  };

  const pedirReanudacion = (p: FilaDetalleProyecto): void => {
    setConfirmacion({
      titulo: `Reanudar "${p.nombre}"`,
      mensaje: 'El proyecto vuelve a consumir capacidad desde esta fecha, con las horas que le quedaban pendientes.',
      textoConfirmar: 'Reanudar proyecto',
      campoFecha: { etiqueta: 'Fecha de reanudacion', valorInicial: contexto.hoy },
      alConfirmar: async (fechaHasta) => {
        await reanudarProyecto(p.id, fechaHasta!);
        await recargar();
      },
    });
  };

  useEffect(() => {
    void recargar();
  }, [recargar]);
  useAutoRefresh(recargar);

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

  useEffect(() => {
    const nuevos = itemIdsPorFiltroProyecto(contexto.opciones, filtro, filtroProyecto);
    const igual =
      nuevos.length === filtro.itemIds.length && new Set(nuevos).size === new Set([...nuevos, ...filtro.itemIds]).size;
    if (!igual) onCambiarFiltro((f) => ({ ...f, itemIds: nuevos }));
  }, [contexto.opciones, filtro.areas, filtro.subareas, filtro.estados, filtroProyecto]);

  const { ordenadas, encabezado } = useOrden<FilaDetalleProyecto>(datos?.proyectos ?? [], 'fechaInicio');

  return (
    <>
      <Confirmacion pedido={confirmacion} onCerrar={() => setConfirmacion(null)} />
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
          <section className="panel">
            <h2>Detalle por proyecto ({datos.proyectos.length})</h2>
            <div className="tabla-envoltorio" style={{ maxHeight: 560 }}>
              <table className="datos tabla-proyectos">
                <thead>
                  <tr>
                    {encabezado('numeroPresupuesto', 'N° Presupuesto', { className: 'alinear-izquierda' })}
                    {encabezado('nombre', 'Proyecto', { className: 'alinear-izquierda columna-proyecto' })}
                    {encabezado('cliente', 'Cliente', { className: 'alinear-izquierda' })}
                    {encabezado('horasPresupuestadas', 'Hs Presupuestadas', {
                      className: 'encabezado-angosto',
                      titulo: 'Doble click en la celda para editar',
                    })}
                    {encabezado('horasConsumidas', 'Hs Consumidas', {
                      className: 'encabezado-angosto',
                      titulo:
                        'Horas totales logueadas hasta el momento en el proyecto. ' +
                        'Doble click en la celda para editar',
                    })}
                    {encabezado('porcentajeAvance', '% Avance', {
                      titulo: '% de avance estimado del proyecto. Doble click en la celda para editar',
                    })}
                    {encabezado('eficiencia', 'Eficiencia', {
                      // Formula real (confirmada en motor/vistas.ts::eficienciaProyecto):
                      // Hs Presupuestadas / Hs Finales Estimadas x 100 - al reves de como se
                      // suele nombrar la relacion, ya que compara contra lo presupuestado.
                      titulo: 'Eficiencia = Hs Presupuestadas / Hs Finales Estimadas x 100',
                    })}
                    {encabezado('horasFinalesEstimadas', 'Hs Finales Estimadas', {
                      className: 'encabezado-angosto',
                      titulo: 'Hs Finales Estimadas = Hs Consumidas x 100 / % Avance',
                    })}
                    {encabezado('semanasAtraso', 'Semanas Atraso', { className: 'encabezado-angosto' })}
                    {encabezado('fechaFinEstimada', 'Fecha Estimada Fin', {
                      titulo:
                        'Se calcula proyectando las Hs Finales Estimadas (o Hs Presupuestadas, si todavia ' +
                        'no hay avance cargado) sobre la capacidad disponible (asignación directa + pool).',
                    })}
                    {encabezado('porcentajeFacturacion', 'Facturacion', {
                      className: 'encabezado-angosto',
                      titulo: 'Hs a facturar solicitadas por áreas de servicio. Doble click en la celda para editar',
                    })}
                    {encabezado('fechaDeadline', 'Fecha Limite', {
                      titulo: 'Fecha de entrega. Doble click en la celda para editar',
                    })}
                    {encabezado('cumpleDeadline', 'Cumple Fecha Limite', { className: 'encabezado-angosto' })}
                    {encabezado('horasFaltantesParaDeadline', 'Hs Extra')}
                    {encabezado('estado', 'Estado Proyecto', { className: 'alinear-izquierda' })}
                    {encabezado('area', 'Area', { className: 'alinear-izquierda' })}
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {ordenadas.map((p) => (
                    <FilaTablaProyecto
                      key={p.id}
                      p={p}
                      hoy={contexto.hoy}
                      seleccionada={filaSeleccionada === p.id}
                      onSeleccionar={alternarSeleccion}
                      onCambiado={recargar}
                      onCerrar={pedirCierre}
                      onPausar={pedirPausa}
                      onReanudar={pedirReanudacion}
                      onEditar={(item) => onEditarProyecto(item.id)}
                      pedirConfirmacion={setConfirmacion}
                    />
                  ))}
                  {datos.proyectos.length === 0 && (
                    <tr>
                      <td colSpan={17} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                        {cargando ? 'Calculando...' : 'El filtro no deja ningun proyecto.'}
                      </td>
                    </tr>
                  )}
                </tbody>
                {datos.proyectos.length > 0 && (
                  <tfoot>
                    <tr className="fila-total">
                      <td style={{ textAlign: 'left' }}>
                        Total (
                        {datos.proyectos.length === datos.totalProyectosSinFiltrar
                          ? `${datos.proyectos.length} proyectos`
                          : `${datos.proyectos.length} de ${datos.totalProyectosSinFiltrar} proyectos`}
                        )
                      </td>
                      <td />
                      <td />
                      <td>
                        {horas.format(
                          datos.proyectos.reduce((acc, p) => acc + (p.horasPresupuestadas ?? 0), 0),
                        )}
                      </td>
                      <td>
                        {horas.format(datos.proyectos.reduce((acc, p) => acc + (p.horasConsumidas ?? 0), 0))}
                      </td>
                      <td />
                      <td />
                      <td />
                      <td />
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
                      <td />
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>

          <TablaFactorEstacional filas={datos.factoresEstacionales} />
        </>
      )}

      {datos === null && cargando && <div className="cargando">Calculando...</div>}
    </>
  );
}
