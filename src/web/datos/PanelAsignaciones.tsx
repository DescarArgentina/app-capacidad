/**
 * Alta y edición de asignaciones colaborador ↔ proyecto o cotización (sección 21).
 *
 * El destino puede ser un proyecto (asignación confirmada) o una cotización
 * (asignación potencial, sección 7.2). La dedicación se carga en porcentaje o en
 * horas, a elección. Al guardar, el servidor aplica la regla de sobreasignación de
 * la sección 7: el guardado se rechaza cuando la persona quedaría por encima del
 * 100 % de su capacidad, tanto en un proyecto como en una cotización (D47).
 *
 * Además, este panel (a pedido del usuario) bloquea del lado del cliente que la
 * dedicación directa de un mismo destino, sumada entre todas las personas
 * asignadas, supere el 100 % (más horas de las que necesita): eso no es
 * sobreasignación de ninguna persona (sección 8.1, varias personas en un mismo
 * destino no compiten entre sí), pero tampoco tiene sentido dejarlo pasar sin
 * avisar. Aplica tanto al alta/edición del formulario principal como a la edición
 * en línea de los grupos relacionados de abajo.
 */

import { useMemo, useState } from 'react';

import {
  actualizarAsignacion,
  borrarAsignacion,
  crearAsignacion,
  ErrorServidor,
  type AsignacionListada,
  type EntradaAsignacion,
  type TodoLosDatos,
} from './api';
import { useAlDeshacer, useIdsRecreados, useRegistrarDeshacer } from '../deshacer';
import type { RegistroDeIdsRecreados } from '../idsRecreados';
import { colaboradorVigente, formatearFecha, formatearFechaOSino, formatearNumero } from '../formato';
import { avisosDeFechasDeAsignacion } from './avisosDeFechas';
import { SelectorUnico } from '../SelectorMultiple';
import {
  Buscador,
  CampoFecha,
  CampoNumero,
  Mensajes,
  useOrden,
  type Opcion,
  type PedidoConfirmacion,
} from './primitivos';

/**
 * Dedicacion de una asignacion, expresada como fraccion (0 a 1) de la capacidad de ESA
 * persona, para poder sumar filas cargadas en horas junto con filas cargadas en % (a
 * pedido del usuario). `null` = dedicacion exclusiva (se lleva el remanente del pool,
 * D18): no participa de la suma porque no tiene un numero fijo.
 */
function equivalentePorcentaje(
  fila: Pick<AsignacionListada, 'modo' | 'pesoDedicacion' | 'horasAsignadas' | 'fechaHasta'>,
  horasPorSemana: number,
): number | null {
  if (fila.modo === 'porcentaje') return fila.pesoDedicacion;
  // En horas y sin fecha "hasta" no tiene un número fijo: reparte como una dedicación sin peso hasta consumir sus horas.
  if (fila.fechaHasta === null) return null;
  if (horasPorSemana <= 0) return null;
  return (fila.horasAsignadas ?? 0) / horasPorSemana;
}

type Base = 'persona' | 'proyecto';

/**
 * De donde sale el porcentaje de dedicacion: de la capacidad de la persona (lo normal) o,
 * en las filas viejas cargadas solo como "% del proyecto", de las horas del proyecto. Las
 * asignaciones nuevas siempre son de la persona y llevan el % del proyecto aparte, como tope.
 */
const baseDe = (a: Pick<AsignacionListada, 'modo' | 'porcentajeSobre'>): Base =>
  a.modo === 'porcentaje' && a.porcentajeSobre === 'proyecto' ? 'proyecto' : 'persona';

/**
 * Parte de las horas del proyecto que le toca a la persona (fraccion 0 a 1), o null si no tiene.
 * Si se cargo en horas se pasa a fraccion con las horas totales del proyecto (`totalHoras`).
 */
const parteDelProyectoDe = (
  a: Pick<AsignacionListada, 'modo' | 'porcentajeSobre' | 'pesoDedicacion' | 'topePorcentajeProyecto' | 'topeHorasProyecto'>,
  totalHoras: number,
): number | null => {
  if (baseDe(a) === 'proyecto') return a.pesoDedicacion;
  if (a.topePorcentajeProyecto !== null) return a.topePorcentajeProyecto;
  if (a.topeHorasProyecto !== null) return totalHoras > 0 ? a.topeHorasProyecto / totalHoras : null;
  return null;
};

const TEXTO_PENDIENTE =
  'Esta asignación quedó cargada como se hacía antes. Abrila con Editar, revisá la dedicación de la persona (Persona → Proyecto) ' +
  'y la parte del proyecto (Proyecto → Persona) y guardala: así deja de figurar como pendiente.';

/** "del proyecto" o "de la cotización", según el destino de la asignación. */
const delDestino = (tipo: 'proyecto' | 'cotizacion'): string => (tipo === 'cotizacion' ? 'de la cotización' : 'del proyecto');

/** Triangulo amarillo de "asignacion pendiente de actualizar a la nueva forma de carga". */
function MarcaPendiente({ conTexto = true }: { conTexto?: boolean }) {
  return (
    <span className="marca-estado revisar" title={TEXTO_PENDIENTE} style={{ marginLeft: 6 }}>
      ⚠{conTexto ? ' Actualizar' : ''}
    </span>
  );
}

/** Texto de la parte del proyecto de una asignación ("50 % del proyecto" o "400 h del proyecto"); vacío si no tiene. */
const textoDeParte = (
  a: Pick<AsignacionListada, 'tipoDestino' | 'topePorcentajeProyecto' | 'topeHorasProyecto'>,
): string =>
  a.topePorcentajeProyecto !== null
    ? `${formatearNumero(a.topePorcentajeProyecto * 100)} % ${delDestino(a.tipoDestino)}`
    : a.topeHorasProyecto !== null
      ? `${formatearNumero(a.topeHorasProyecto)} h ${delDestino(a.tipoDestino)}`
      : '';

/** Mismas horas totales que usa el motor: la proyeccion de cada area si tiene consumidas y avance, o su presupuesto. */
function horasTotalesDeAreas(
  areas: ReadonlyArray<{ horas: number; porcentajeAvance?: number | null; horasConsumidas?: number | null }>,
): number {
  return areas.reduce((suma, a) => {
    const proyectadas =
      a.horasConsumidas != null && a.porcentajeAvance != null && a.porcentajeAvance > 0
        ? (a.horasConsumidas * 100) / a.porcentajeAvance
        : null;
    return suma + (proyectadas ?? a.horas);
  }, 0);
}

/** Texto de la dedicacion de una asignacion, con su parte del proyecto si la tiene. */
function textoDeDedicacion(a: AsignacionListada, todas: readonly AsignacionListada[]): string {
  const parte = textoDeParte(a);
  if (a.modo === 'porcentaje' && a.pesoDedicacion !== null && baseDe(a) === 'proyecto') {
    return `${formatearNumero(a.pesoDedicacion * 100, 0)} % ${delDestino(a.tipoDestino)}`;
  }
  const persona =
    a.modo === 'horas'
      ? `${formatearNumero(a.horasAsignadas ?? 0)} h`
      : a.pesoDedicacion === null
        ? etiquetaDedicacionNula(a, todas)
        : `${formatearNumero(a.pesoDedicacion * 100, 0)} %`;
  return parte === '' ? persona : `${persona} · ${parte}`;
}

/**
 * Lo que se manda al servidor para una asignacion ya cargada, con TODOS sus campos. Todo
 * lugar que vuelva a guardar una asignacion existente (edicion en linea, deshacer) parte de
 * esto: asi no se pierde el "porcentaje del proyecto" ni el area que representa.
 */
export function entradaDe(a: AsignacionListada): EntradaAsignacion {
  return {
    colaboradorId: a.colaboradorId,
    proyectoId: a.tipoDestino === 'proyecto' ? a.destinoId : null,
    cotizacionId: a.tipoDestino === 'cotizacion' ? a.destinoId : null,
    fechaDesde: a.fechaDesde,
    fechaHasta: a.fechaHasta,
    modo: a.modo,
    pesoDedicacion: a.pesoDedicacion,
    horasAsignadas: a.horasAsignadas,
    porcentajeSobre: a.porcentajeSobre,
    topePorcentajeProyecto: a.topePorcentajeProyecto,
    topeHorasProyecto: a.topeHorasProyecto,
    // Una edicion en linea o un deshacer no la "actualizan": se conserva como estaba.
    actualizada: !a.pendienteDeActualizar,
    areaRepresentadaId: a.areaRepresentadaId,
    subareaRepresentadaId: a.subareaRepresentadaId,
  };
}

/**
 * Lo mismo que `entradaDe`, para volver a guardar o recrear la asignacion al deshacer: el proyecto o la
 * cotizacion de destino va con su id vigente (puede haberse recreado al deshacer un borrado).
 */
function entradaVigente(a: AsignacionListada, ids: RegistroDeIdsRecreados): EntradaAsignacion {
  const entrada = entradaDe(a);
  return {
    ...entrada,
    proyectoId: entrada.proyectoId === null ? null : ids.actual(entrada.proyectoId),
    cotizacionId: entrada.cotizacionId === null ? null : ids.actual(entrada.cotizacionId),
  };
}

/** Clave de una opcion de area: `area|subarea`. */
const claveArea = (areaId: string, subareaId: string | null): string => `${areaId}|${subareaId ?? ''}`;

function seSuperponen(
  aDesde: string,
  aHasta: string | null,
  bDesde: string,
  bHasta: string | null,
): boolean {
  if (aHasta !== null && bDesde > aHasta) return false;
  if (bHasta !== null && aDesde > bHasta) return false;
  return true;
}

/**
 * Etiqueta de una dedicacion sin porcentaje cargado (a pedido del usuario: "exclusiva"
 * solo si de verdad se lleva el 100 %, no cuando en realidad se reparte con otra).
 * Si esta misma persona tiene otra asignacion, a otro destino, tambien sin porcentaje y
 * con fechas superpuestas, el remanente se reparte entre ambas (D18): en ese caso no es
 * "exclusiva", es "dividido en partes iguales".
 */
function etiquetaDedicacionNula(a: AsignacionListada, todas: readonly AsignacionListada[]): string {
  const compartida = todas.some(
    (b) =>
      b.id !== a.id &&
      b.colaboradorId === a.colaboradorId &&
      ((b.modo === 'porcentaje' && b.pesoDedicacion === null) || (b.modo === 'horas' && b.fechaHasta === null)) &&
      seSuperponen(a.fechaDesde, a.fechaHasta, b.fechaDesde, b.fechaHasta),
  );
  return compartida ? 'dividido en partes iguales' : 'exclusiva';
}

/**
 * Una fila de un grupo relacionado (sección 21, a pedido del usuario): editable en el
 * lugar, para poder reacomodar varias dedicaciones sin ir de a una pantalla por vez.
 * Guarda con el mismo endpoint de siempre (`actualizarAsignacion`): no hay validacion
 * nueva, solo una forma mas comoda de llegar a la edicion de cada una.
 */
function FilaGrupoRelacionado({
  fila,
  etiqueta,
  horasPorSemana,
  limitarA100,
  sumaOtrasFija,
  onGuardado,
  onGuardandoCambio,
  onPedirBorradoPorCero,
  etiquetaVacio,
}: {
  fila: AsignacionListada;
  etiqueta: string;
  horasPorSemana: number;
  /** true solo en el grupo "otras personas en este destino" (a pedido del usuario:
   * el tope del 100% es por destino (proyecto o cotizacion), no por persona — varias
   * personas en un mismo destino no es sobreasignacion, seccion 8.1, pero entre todas
   * no pueden sumar mas del 100% de la dedicacion directa del destino). */
  limitarA100: boolean;
  /** Suma fija de las demas dedicaciones del grupo (todas menos esta fila), ya
   * incluyendo lo que se este cargando en el formulario principal si corresponde. */
  sumaOtrasFija: number;
  onGuardado: () => Promise<void>;
  /**
   * Avisa al panel cuando esta fila empieza/termina de guardar (a pedido del usuario:
   * el boton principal se bloquea mientras tanto, para que el mensaje de confirmacion
   * de "menos del 100%" nunca se arme con datos de otra fila que todavia no se guardo).
   */
  onGuardandoCambio: (guardando: boolean) => void;
  /** Dejar la dedicacion por porcentaje en 0 equivale a sacar la asignacion (a pedido
   * del usuario): en vez de guardarla en 0, se pide confirmar el borrado. */
  onPedirBorradoPorCero: (fila: AsignacionListada) => void;
  /** "exclusiva" o "dividido en partes iguales" (ver `etiquetaDedicacionNula`): que
   * placeholder mostrar cuando el campo esta vacio (dedicacion sin porcentaje). */
  etiquetaVacio: string;
}) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const inicial =
    fila.modo === 'porcentaje'
      ? fila.pesoDedicacion === null
        ? ''
        : String(Math.round(fila.pesoDedicacion * 1000) / 10)
      : String(fila.horasAsignadas ?? '');
  const [texto, setTexto] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardadoOk, setGuardadoOk] = useState(false);

  const guardar = async (): Promise<void> => {
    const limpio = texto.trim();
    const numero = limpio === '' ? null : Number(limpio.replace(',', '.'));
    if (limpio !== '' && (numero === null || Number.isNaN(numero) || numero < 0)) {
      setError('Número inválido.');
      return;
    }
    if (fila.modo === 'horas' && (numero === null || numero <= 0)) {
      setError('Las horas tienen que ser mayores que cero.');
      return;
    }
    if (fila.modo === 'porcentaje' && numero !== null && numero > 100) {
      setError('La dedicación va de 0 a 100 %.');
      return;
    }
    if (fila.modo === 'porcentaje' && numero === 0) {
      onPedirBorradoPorCero(fila);
      return;
    }
    const nuevoPeso = fila.modo === 'porcentaje' ? (numero === null ? null : numero / 100) : fila.pesoDedicacion;
    const nuevasHoras = fila.modo === 'horas' ? numero : fila.horasAsignadas;
    if (nuevoPeso === fila.pesoDedicacion && nuevasHoras === fila.horasAsignadas) return;

    const nuevoEquivalente =
      fila.modo === 'porcentaje'
        ? nuevoPeso
        : fila.fechaHasta === null || horasPorSemana <= 0
          ? null
          : (nuevasHoras ?? 0) / horasPorSemana;
    if (limitarA100 && nuevoEquivalente !== null) {
      const total = sumaOtrasFija + nuevoEquivalente;
      if (total > 1 + 1e-9) {
        setError(
          `Con este valor, la dedicación directa ${delDestino(fila.tipoDestino)} quedaría en ${formatearNumero(total * 100, 0)} %, ` +
            'más del 100 % (más horas de las que necesita). Reducí el valor.',
        );
        return;
      }
    }

    setGuardando(true);
    onGuardandoCambio(true);
    setError(null);
    try {
      const entrada: EntradaAsignacion & { hoy?: string; modificadoEn?: string | null } = {
        ...entradaDe(fila),
        pesoDedicacion: nuevoPeso,
        horasAsignadas: nuevasHoras,
        modificadoEn: fila.modificadoEn,
      };
      await actualizarAsignacion(fila.id, entrada);
      // No se limpia onGuardandoCambio hasta que la recarga termine: recien ahi
      // `datos` (y por lo tanto la cobertura del proyecto) queda al dia.
      await onGuardado();
      setGuardadoOk(true);
      setTimeout(() => setGuardadoOk(false), 5000);
      registrarDeshacer({
        descripcion: `edición de asignación de "${fila.colaborador}"`,
        deshacer: async () => {
          await actualizarAsignacion(ids.actual(fila.id), entradaVigente(fila, ids));
          await onGuardado();
        },
      });
    } catch (e) {
      setError((e as ErrorServidor).message);
    } finally {
      setGuardando(false);
      onGuardandoCambio(false);
    }
  };

  return (
    <tr>
      <td style={{ textAlign: 'left' }}>
        {etiqueta}
        {fila.pendienteDeActualizar && <MarcaPendiente conTexto={false} />}
      </td>
      <td>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <input
            type="number"
            min={0}
            max={fila.modo === 'porcentaje' ? 100 : undefined}
            step="any"
            value={texto}
            disabled={guardando}
            style={{ width: 70, textAlign: 'right' }}
            placeholder={fila.modo === 'porcentaje' ? etiquetaVacio : ''}
            onChange={(e) => setTexto(e.target.value)}
            onBlur={() => void guardar()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void guardar();
              }
            }}
          />
          <span style={{ color: 'var(--texto-suave)' }}>
            {fila.modo === 'porcentaje' ? (baseDe(fila) === 'proyecto' ? `% ${delDestino(fila.tipoDestino)}` : '%') : 'h'}
            {textoDeParte(fila) !== '' && ` · tope ${textoDeParte(fila)}`}
          </span>
        </span>
        {error !== null && <div className="error-celda">{error}</div>}
        {guardadoOk && error === null && <div className="ok-celda">Guardado: {fila.colaborador} → {fila.destino}</div>}
      </td>
    </tr>
  );
}

function GrupoRelacionado({
  titulo,
  filas,
  etiquetaDe,
  horasPorSemanaDe,
  equivalenteBorrador,
  limitarA100,
  onGuardado,
  onGuardandoCambio,
  onPedirBorradoPorCero,
  todasLasAsignaciones,
  parteBorrador,
  totalHorasDelDestino,
}: {
  /** Horas totales del destino que se esta cargando (para pasar a fraccion las partes cargadas en horas). */
  totalHorasDelDestino: number;
  /** Parte del proyecto (0 a 1) de lo que se esta cargando arriba; null = sin tope. */
  parteBorrador: number | null;
  titulo: string;
  filas: AsignacionListada[];
  etiquetaDe: (a: AsignacionListada) => string;
  horasPorSemanaDe: (a: AsignacionListada) => number;
  /** Dedicacion del formulario que se esta cargando/editando ahora mismo (en vivo). */
  equivalenteBorrador: number | null;
  /** true solo para el grupo "otras personas en este proyecto": ver FilaGrupoRelacionado. */
  limitarA100: boolean;
  onGuardado: () => Promise<void>;
  onGuardandoCambio: (id: string, guardando: boolean) => void;
  onPedirBorradoPorCero: (fila: AsignacionListada) => void;
  /** Para `etiquetaDedicacionNula`: hace falta el listado completo, no solo este grupo. */
  todasLasAsignaciones: readonly AsignacionListada[];
}) {
  // Se muestra el grupo (aunque no haya hermanas todavia) mientras haya algo con que
  // calcular una cobertura: la fila que se esta por guardar. Sin eso y sin hermanas no
  // hay nada util que mostrar.
  if (filas.length === 0 && equivalenteBorrador === null) return null;

  const equivalentes = filas.map((a) => equivalentePorcentaje(a, horasPorSemanaDe(a)));
  const bases = filas.map(baseDe);
  // Solo se suman entre si las dedicaciones de la misma clase: el % de la capacidad de cada
  // persona no se mezcla con el % de las horas del proyecto (filas viejas), y lo que se esta
  // cargando arriba siempre es de la persona.
  const propiosDePersona = equivalentes.filter((_, i) => bases[i] === 'persona');
  const hayExclusiva = propiosDePersona.some((e) => e === null) || equivalenteBorrador === null;
  const suma = propiosDePersona.reduce((t: number, e) => t + (e ?? 0), 0) + (equivalenteBorrador ?? 0);
  // Partes del proyecto: solo tiene sentido sumarlas entre las personas de un mismo destino.
  const partes = filas.map((a) => parteDelProyectoDe(a, totalHorasDelDestino));
  const hayPartes = limitarA100 && (partes.some((p) => p !== null) || parteBorrador !== null);
  const sumaPartes = partes.reduce((t: number, p) => t + (p ?? 0), 0) + (parteBorrador ?? 0);

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--borde)' }}>
      <div style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--texto-suave)', marginBottom: 8 }}>{titulo}</div>
      {filas.length > 0 && (
        <table className="datos" style={{ width: 'auto', minWidth: 320 }}>
          <tbody>
            {filas.map((a, i) => {
              // Las otras filas de la misma clase (y lo que se esta cargando arriba, si es de esa clase).
              const otrosEquivalentes = equivalentes.filter((_, idx) => idx !== i && bases[idx] === bases[i]);
              const conBorrador = bases[i] === 'persona';
              const hayExclusivaOtras =
                otrosEquivalentes.some((e) => e === null) || (conBorrador && equivalenteBorrador === null);
              const sumaOtrasFija =
                otrosEquivalentes.reduce((t: number, e) => t + (e ?? 0), 0) + (conBorrador ? (equivalenteBorrador ?? 0) : 0);
              return (
                <FilaGrupoRelacionado
                  key={a.id}
                  fila={a}
                  etiqueta={etiquetaDe(a)}
                  horasPorSemana={horasPorSemanaDe(a)}
                  limitarA100={limitarA100 && !hayExclusivaOtras}
                  sumaOtrasFija={sumaOtrasFija}
                  onGuardado={onGuardado}
                  onGuardandoCambio={(guardando) => onGuardandoCambio(a.id, guardando)}
                  onPedirBorradoPorCero={onPedirBorradoPorCero}
                  etiquetaVacio={etiquetaDedicacionNula(a, todasLasAsignaciones)}
                />
              );
            })}
          </tbody>
        </table>
      )}
      {filas.length === 0 && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 0 }}>Todavía no hay nadie más.</p>
      )}
      {hayPartes && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 6 }}>
          Suma de partes del proyecto (incluyendo lo que estás por guardar): {formatearNumero(sumaPartes * 100, 0)} %
          {sumaPartes < 1 - 1e-9
            ? ` — el ${formatearNumero((1 - sumaPartes) * 100, 0)} % restante de las horas lo cubren las demás personas o el pool de las áreas.`
            : '.'}
        </p>
      )}
      {!hayExclusiva && filas.some((a) => baseDe(a) === 'persona') && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 6 }}>
          Suma de dedicaciones (incluyendo lo que estás por guardar): {formatearNumero(suma * 100, 0)} %.
          {suma < 1 - 1e-9
            ? ` El ${formatearNumero((1 - suma) * 100, 0)} % restante puede cubrirse con el pool del área/subárea si no se asigna a nadie más.`
            : ''}
        </p>
      )}
      {hayExclusiva && filas.some((a) => baseDe(a) === 'persona') && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 6 }}>
          Hay una dedicación exclusiva en el grupo: se lleva lo que sobre, así que no se muestra una suma.
        </p>
      )}
    </div>
  );
}

interface Props {
  datos: TodoLosDatos;
  hoy: string;
  onRecargar: () => Promise<void>;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
}

type Modo = 'porcentaje' | 'horas';

type TipoDestino = 'proyecto' | 'cotizacion';

interface Borrador {
  id: string | null;
  colaboradorId: string | null;
  tipoDestino: TipoDestino;
  destinoId: string | null;
  fechaDesde: string | null;
  fechaHasta: string | null;
  modo: Modo;
  /** Dedicacion de la persona (Persona → Proyecto) en %, escala 0-100; se convierte a 0-1 al guardar. */
  porcentaje: number | null;
  horas: number | null;
  /** Parte de las horas del proyecto que le toca a la persona (Proyecto → Persona), en %, escala 0-100. Vacio = sin tope. */
  topeProyecto: number | null;
  /** La parte del proyecto se carga en % o en horas. */
  unidadTope: 'porcentaje' | 'horas';
  /** Parte del proyecto en horas (cuando `unidadTope` es 'horas'). */
  topeHoras: number | null;
  /** Area que representa la persona en un proyecto con varias areas (`area|subarea`); null = la suya. */
  areaRepresentada: string | null;
  modificadoEn: string | null;
}

function vacio(_hoy: string): Borrador {
  return {
    id: null,
    colaboradorId: null,
    tipoDestino: 'proyecto',
    destinoId: null,
    // Vacio (D19, a pedido del usuario): si no se completa, el servidor deriva la
    // fecha de inicio del proyecto/cotizacion y la asignacion queda marcada como derivada.
    fechaDesde: null,
    fechaHasta: null,
    modo: 'porcentaje',
    porcentaje: null,
    horas: null,
    topeProyecto: null,
    unidadTope: 'porcentaje',
    topeHoras: null,
    areaRepresentada: null,
    modificadoEn: null,
  };
}

export function PanelAsignaciones({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [soloDerivadas, setSoloDerivadas] = useState(false);
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [filtroEstadoProyecto, setFiltroEstadoProyecto] = useState<string | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  // "Asignación cargada." describe algo que, tras Ctrl+Z, ya no es cierto.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });
  const limpiarMensajes = (): void => {
    setErrores([]);
    setAvisos([]);
  };
  const cancelarEdicion = (): void => {
    setBorrador(vacio(hoy));
    limpiarMensajes();
  };
  // Filas de los grupos relacionados que estan guardando en este momento (a pedido del
  // usuario): mientras haya alguna, se bloquea el guardado principal, para que el
  // mensaje de "cobertura del proyecto" nunca se arme con datos de otra fila que
  // todavia no se termino de guardar (evita el mensaje desactualizado del modal).
  const [filasGuardando, setFilasGuardando] = useState<Set<string>>(new Set());
  const marcarFilaGuardando = (id: string, guardandoFila: boolean): void => {
    setFilasGuardando((prev) => {
      const nuevo = new Set(prev);
      if (guardandoFila) nuevo.add(id);
      else nuevo.delete(id);
      return nuevo;
    });
  };

  // Con fecha de baja futura todavia trabaja hasta ese dia: sigue en la lista. Solo quedan
  // afuera los que ya estan de baja hoy o antes (salvo el de la asignacion que se esta editando).
  const opcionesColaborador: Opcion[] = datos.colaboradores
    .filter((c) => colaboradorVigente(c, hoy) || c.id === borrador.colaboradorId)
    .map((c) => ({ valor: c.id, etiqueta: `${c.nombre} (${c.area}${c.subarea ? ` / ${c.subarea}` : ''})` }));
  // Solo proyectos activos (a pedido del usuario): uno terminado no deberia recibir
  // asignaciones nuevas. Si se esta editando una asignacion existente que ya apunta a
  // un proyecto cerrado, ese proyecto se deja igual en la lista para no romper el
  // valor cargado (si no, el desplegable quedaria en blanco al abrir esa edicion).
  const destinoActual = borrador.destinoId;
  const opcionesProyecto: Opcion[] = datos.proyectos
    .filter((p) => p.fechaFinReal === null || (borrador.tipoDestino === 'proyecto' && p.id === destinoActual))
    .map((p) => ({
      valor: p.id,
      etiqueta: `${p.nombre}${p.fechaFinReal !== null ? ' (terminado)' : ''}`,
    }));
  // Mismo criterio que con los proyectos: se ocultan las cotizaciones en un estado
  // terminal (Rechazada, Cancelada, Convertida en proyecto — seccion 15), salvo la que
  // ya esta cargada en la asignacion que se esta editando.
  const estadosTerminalesCotizacion = new Set(
    datos.estadosCotizacion.filter((e) => e.esTerminal).map((e) => e.nombre),
  );
  const opcionesCotizacion: Opcion[] = datos.cotizaciones
    .filter(
      (c) =>
        !estadosTerminalesCotizacion.has(c.estado) || (borrador.tipoDestino === 'cotizacion' && c.id === destinoActual),
    )
    .map((c) => ({ valor: c.id, etiqueta: c.nombre }));
  const opcionesDestino = borrador.tipoDestino === 'proyecto' ? opcionesProyecto : opcionesCotizacion;
  // Rotulos del formulario: hablan de "proyecto" o de "cotizacion" segun lo que se este cargando.
  const esCotizacion = borrador.tipoDestino === 'cotizacion';
  const destinoCap = esCotizacion ? 'Cotización' : 'Proyecto';
  const deLaDestino = delDestino(borrador.tipoDestino);
  const alDestino = esCotizacion ? 'a esta cotización' : 'a este proyecto';

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.asignaciones.find((a) => a.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.asignaciones, borrador.id, borrador.modificadoEn]);

  const horasPorSemanaDeColaborador = (colaboradorId: string): number =>
    datos.colaboradores.find((c) => c.id === colaboradorId)?.horasPorSemana ?? 0;

  // Grupos relacionados (a pedido del usuario): las otras personas de este mismo
  // destino, y los otros proyectos/cotizaciones de esta misma persona, para poder
  // reacomodar varias dedicaciones a la vez sin ir de a una pantalla por vez. Se
  // recalculan en cada render con los datos ya cargados: no piden nada nuevo al servidor.
  const otrasPersonasDelDestino =
    borrador.destinoId === null
      ? []
      : datos.asignaciones.filter(
          (a) => a.tipoDestino === borrador.tipoDestino && a.destinoId === borrador.destinoId && a.id !== borrador.id,
        );

  // Areas del destino (si tiene varias): la persona puede aportar a cualquiera de ellas.
  const destinoElegido =
    borrador.destinoId === null
      ? undefined
      : borrador.tipoDestino === 'proyecto'
        ? datos.proyectos.find((p) => p.id === borrador.destinoId)
        : datos.cotizaciones.find((c) => c.id === borrador.destinoId);
  const areasDelDestino = (destinoElegido?.areas.length ?? 0) >= 2 ? destinoElegido!.areas : [];
  const colaboradorElegido = datos.colaboradores.find((c) => c.id === borrador.colaboradorId);
  const opcionesAreaRepresentada: Opcion[] = areasDelDestino.map((a) => ({
    valor: claveArea(a.areaId, a.subareaId),
    etiqueta: `${a.area}${a.subarea !== null ? ` / ${a.subarea}` : ''}`,
  }));
  const areaDeLaPersonaEstaEnElDestino =
    colaboradorElegido !== undefined && areasDelDestino.some((a) => a.area === colaboradorElegido.area);
  // Un proyecto ya cerrado no consume mas capacidad (D20): editar su dedicacion aca no
  // tendria ningun efecto real, asi que no tiene sentido mostrarlo como si se pudiera
  // reacomodar (a pedido del usuario). Las cotizaciones no tienen fecha de fin real, asi
  // que siempre pasan este filtro.
  const destinoSigueActivo = (a: AsignacionListada): boolean =>
    a.tipoDestino !== 'proyecto' || datos.proyectos.find((p) => p.id === a.destinoId)?.fechaFinReal === null;
  const otrosProyectosDeLaPersona =
    borrador.colaboradorId === null
      ? []
      : datos.asignaciones.filter(
          (a) => a.colaboradorId === borrador.colaboradorId && a.id !== borrador.id && destinoSigueActivo(a),
        );

  const horasPorSemanaDelBorrador =
    borrador.colaboradorId === null ? 0 : horasPorSemanaDeColaborador(borrador.colaboradorId);
  const totalHorasDelDestino = destinoElegido === undefined ? 0 : horasTotalesDeAreas(destinoElegido.areas);
  const horasDeLaParte =
    borrador.unidadTope === 'horas'
      ? borrador.topeHoras
      : borrador.topeProyecto === null
        ? null
        : (borrador.topeProyecto / 100) * totalHorasDelDestino;
  const parteBorrador =
    borrador.unidadTope === 'horas'
      ? borrador.topeHoras === null || totalHorasDelDestino <= 0
        ? null
        : borrador.topeHoras / totalHorasDelDestino
      : borrador.topeProyecto === null
        ? null
        : borrador.topeProyecto / 100;
  const equivalenteBorrador: number | null =
    borrador.modo === 'porcentaje'
      ? borrador.porcentaje === null
        ? null
        : borrador.porcentaje / 100
      : borrador.fechaHasta === null || horasPorSemanaDelBorrador <= 0 || borrador.horas === null
        ? null
        : borrador.horas / horasPorSemanaDelBorrador;

  // Cobertura del destino con lo que se esta por guardar (a pedido del usuario): si
  // queda por debajo del 100%, se confirma antes de guardar en vez de guardar directo,
  // para que quede claro que el resto lo va a cubrir el pool del area/subarea.
  const coberturaDestino = useMemo(() => {
    if (borrador.destinoId === null) return null;
    // Solo cuentan las de la misma clase: % de la persona con % de la persona.
    const equivalentes = otrasPersonasDelDestino
      .filter((a) => baseDe(a) === 'persona')
      .map((a) => equivalentePorcentaje(a, horasPorSemanaDeColaborador(a.colaboradorId)));
    const hayExclusiva = equivalentes.some((e) => e === null) || equivalenteBorrador === null;
    const suma = equivalentes.reduce((t: number, e) => t + (e ?? 0), 0) + (equivalenteBorrador ?? 0);
    // Partes del proyecto de todas las personas del destino, incluida la que se esta cargando.
    const sumaPartes =
      otrasPersonasDelDestino.reduce((t: number, a) => t + (parteDelProyectoDe(a, totalHorasDelDestino) ?? 0), 0) +
      (parteBorrador ?? 0);
    return { hayExclusiva, suma, sumaPartes };
  }, [otrasPersonasDelDestino, equivalenteBorrador, borrador.destinoId, parteBorrador, totalHorasDelDestino]);

  const editar = (a: AsignacionListada): void => {
    setBorrador({
      id: a.id,
      colaboradorId: a.colaboradorId,
      tipoDestino: a.tipoDestino,
      destinoId: a.destinoId,
      fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta,
      modo: a.modo,
      // Una fila vieja cargada solo como "% del proyecto" se muestra en el campo de la parte del proyecto.
      porcentaje: a.pesoDedicacion !== null && baseDe(a) === 'persona' ? a.pesoDedicacion * 100 : null,
      horas: a.horasAsignadas,
      // Una fila vieja cargada solo como "% del proyecto" se muestra en el campo de la parte del proyecto.
      topeProyecto: (() => {
        const parte = baseDe(a) === 'proyecto' ? a.pesoDedicacion : a.topePorcentajeProyecto;
        return parte === null ? null : Math.round(parte * 10000) / 100;
      })(),
      unidadTope: a.topeHorasProyecto !== null ? 'horas' : 'porcentaje',
      topeHoras: a.topeHorasProyecto,
      areaRepresentada: a.areaRepresentadaId === null ? null : claveArea(a.areaRepresentadaId, a.subareaRepresentadaId),
      modificadoEn: a.modificadoEn,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.colaboradorId === null) locales.push('Hay que elegir un colaborador.');
    if (borrador.destinoId === null) {
      locales.push(borrador.tipoDestino === 'proyecto' ? 'Hay que elegir un proyecto.' : 'Hay que elegir una cotización.');
    }
    if (areasDelDestino.length >= 2 && borrador.areaRepresentada === null && !areaDeLaPersonaEstaEnElDestino) {
      locales.push(
        `${colaboradorElegido?.nombre ?? 'La persona'} no es de ninguna de las áreas de este proyecto: elegí cuál representa.`,
      );
    }
    // Con la fecha desde vacia vale el inicio del destino (se deriva al guardar).
    const desdeEfectivo = borrador.fechaDesde ?? destinoElegido?.fechaInicio ?? null;
    if (desdeEfectivo !== null && borrador.fechaHasta !== null && borrador.fechaHasta < desdeEfectivo) {
      locales.push(
        `La fecha hasta (${formatearFecha(borrador.fechaHasta)}) no puede ser anterior a la fecha desde (${formatearFecha(desdeEfectivo)})` +
          `${borrador.fechaDesde === null ? ` ni al inicio ${deLaDestino}` : ''}.`,
      );
    }
    if (borrador.unidadTope === 'porcentaje' && borrador.topeProyecto !== null && (borrador.topeProyecto <= 0 || borrador.topeProyecto > 100)) {
      locales.push('La parte del proyecto va de más de 0 a 100 %. Dejala vacía si no tiene tope.');
    }
    if (borrador.unidadTope === 'horas' && borrador.topeHoras !== null && borrador.topeHoras <= 0) {
      locales.push('Las horas de la parte del proyecto tienen que ser mayores que cero. Dejalas vacías si no tiene tope.');
    }
    if (borrador.modo === 'porcentaje') {
      if (borrador.porcentaje !== null && (borrador.porcentaje < 0 || borrador.porcentaje > 100)) {
        locales.push('El porcentaje va de 0 a 100.');
      } else if (borrador.porcentaje === 0 && borrador.id === null) {
        // Al editar una existente, 0 % se maneja aparte: se pide confirmar el borrado
        // en vez de bloquear (ver mas abajo). Al cargar una nueva no hay nada que sacar.
        locales.push('La dedicación no puede ser 0 %. Dejala vacía para dedicación exclusiva, o cargá un valor mayor que cero.');
      }
    } else if (borrador.horas === null || borrador.horas <= 0) {
      locales.push('Las horas asignadas tienen que ser mayores que cero.');
    }
    if (locales.length > 0) {
      setAvisos([]);
      setErrores(locales);
      return;
    }
    if (filasGuardando.size > 0) {
      setAvisos([]);
      setErrores(['Esperá a que termine de guardarse el cambio en la lista de abajo antes de continuar.']);
      return;
    }
    // Los datos ya pasaron los controles: el error de un intento anterior no vale mas (si hay
    // que confirmar antes de guardar, tampoco tiene que quedar a la vista mientras tanto).
    limpiarMensajes();

    const nombreDestino =
      borrador.tipoDestino === 'proyecto'
        ? datos.proyectos.find((p) => p.id === borrador.destinoId)?.nombre
        : datos.cotizaciones.find((c) => c.id === borrador.destinoId)?.nombre;
    // Con varias areas, el pool que cubre el resto es el de todas ellas.
    const areaDestino =
      destinoElegido === undefined ? undefined : [...new Set(destinoElegido.areas.map((a) => a.area))].join(', ');
    const etiquetaGenerica = borrador.tipoDestino === 'proyecto' ? 'este proyecto' : 'esta cotización';

    // Dejar una asignacion existente en 0 % equivale a sacarla del todo (a pedido del
    // usuario): en vez de guardarse en 0, se pide confirmar el borrado.
    if (borrador.modo === 'porcentaje' && borrador.porcentaje === 0 && borrador.id !== null) {
      const actual = datos.asignaciones.find((a) => a.id === borrador.id);
      if (actual !== undefined) {
        pedirBorradoPorCero(actual);
      } else {
        const colaborador = datos.colaboradores.find((c) => c.id === borrador.colaboradorId);
        const idAsignacion = borrador.id;
        onConfirmar({
          titulo: 'Sacar esta asignación',
          mensaje:
            `Dejar a ${colaborador?.nombre ?? 'esta persona'} en 0 % en "${nombreDestino ?? etiquetaGenerica}" ` +
            'equivale a sacarla: en vez de guardarse en 0 %, la asignación se va a borrar. ¿Confirmar?',
          textoConfirmar: 'Borrar asignación',
          // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
          alConfirmar: async () => {
            await borrarAsignacion(idAsignacion);
            setBorrador(vacio(hoy));
            setErrores([]);
            await onRecargar();
            setAvisos(['Asignación borrada: había quedado en 0 %.']);
          },
        });
      }
      return;
    }

    // Las partes del proyecto de todas las personas no pueden pasar del 100 % de sus horas.
    if (coberturaDestino !== null && coberturaDestino.sumaPartes > 1 + 1e-9) {
      const cubierto = formatearNumero(coberturaDestino.sumaPartes * 100);
      setAvisos([]);
      setErrores([
        `No se puede guardar: entre todas las personas asignadas a "${nombreDestino ?? etiquetaGenerica}", ` +
          `las partes ${delDestino(borrador.tipoDestino)} (en % o en horas) sumarían ${cubierto} %, más del 100 % de sus ${formatearNumero(totalHorasDelDestino)} h. ` +
          `Reducí la parte ${delDestino(borrador.tipoDestino)} antes de guardar.`,
      ]);
      return;
    }

    // Cobertura por encima del 100% del destino (a pedido del usuario): esto SI
    // bloquea, nunca se guarda — significaria asignar directamente mas horas de las
    // que el destino necesita entre todas las personas.
    if (coberturaDestino !== null && !coberturaDestino.hayExclusiva && coberturaDestino.suma > 1 + 1e-9) {
      const cubierto = formatearNumero(coberturaDestino.suma * 100);
      setAvisos([]);
      setErrores([
        `No se puede guardar: entre todas las personas asignadas directamente a "${nombreDestino ?? etiquetaGenerica}", ` +
          `la dedicación sumaría ${cubierto} %, más del 100 % (más horas de las que necesita). ` +
          'Reducí el porcentaje o las horas antes de guardar.',
      ]);
      return;
    }

    // Cobertura por debajo del 100% del destino (a pedido del usuario): no bloquea,
    // pero confirma antes de guardar para que quede claro que el resto de las horas
    // las va a cubrir el pool del area/subarea, no otra persona asignada directamente.
    // Fechas que no corresponden con las del proyecto (a pedido del usuario, 2026-11-19): tampoco
    // bloquea, avisa y se puede guardar igual. Va en el mismo cartel que el de cobertura (si ambos
    // aplican) porque un cartel no puede abrir otro al confirmarse.
    const proyectoElegido = borrador.tipoDestino === 'proyecto' ? datos.proyectos.find((p) => p.id === borrador.destinoId) : undefined;
    const cotizacionElegida =
      borrador.tipoDestino === 'cotizacion' ? datos.cotizaciones.find((c) => c.id === borrador.destinoId) : undefined;
    const avisosFecha =
      cotizacionElegida !== undefined
        ? avisosDeFechasDeAsignacion({
            desde: borrador.fechaDesde,
            hasta: borrador.fechaHasta,
            inicioProyecto: null,
            limiteProyecto: null,
            finEstimado: cotizacionElegida.fechaFinEstimada ?? null,
            hoy,
            destino: 'cotización',
          })
        : proyectoElegido === undefined
        ? []
        : avisosDeFechasDeAsignacion({
            desde: borrador.fechaDesde,
            hasta: borrador.fechaHasta,
            inicioProyecto: proyectoElegido.fechaInicio,
            limiteProyecto: proyectoElegido.fechaDeadline,
            finEstimado: proyectoElegido.pausaActiva === null ? (proyectoElegido.fechaFinEstimada ?? null) : null,
            hoy,
          });
    const textoFecha = avisosFecha.length === 0 ? null : avisosFecha.join(' ');

    let textoCobertura: string | null = null;
    if (coberturaDestino !== null && !coberturaDestino.hayExclusiva && coberturaDestino.suma < 1 - 1e-9) {
      const colaborador = datos.colaboradores.find((c) => c.id === borrador.colaboradorId);
      const propio = formatearNumero((equivalenteBorrador ?? 0) * 100);
      const cubierto = formatearNumero(coberturaDestino.suma * 100);
      const restante = formatearNumero((1 - coberturaDestino.suma) * 100);
      textoCobertura =
        `Vas a guardar a ${colaborador?.nombre ?? 'esta persona'} al ${propio} % en ` +
        `"${nombreDestino ?? etiquetaGenerica}". Entre todas las personas asignadas directamente, ` +
        `queda cubierto en el ${cubierto} % — el ${restante} % restante se va a cubrir ` +
        `con el pool del área${areaDestino !== undefined ? ` ${areaDestino}` : ''}, no con otra persona asignada directamente.`;
    }
    if (textoFecha !== null || textoCobertura !== null) {
      onConfirmar({
        titulo:
          textoFecha !== null && textoCobertura !== null
            ? 'Fechas fuera del proyecto y dedicación menor al 100 %'
            : textoFecha !== null
              ? 'Las fechas no corresponden con el proyecto'
              : 'Dedicación menor al 100 %',
        mensaje: (textoFecha ?? textoCobertura)!,
        detalle: textoFecha !== null && textoCobertura !== null ? textoCobertura : undefined,
        textoConfirmar: 'Guardar igual',
        alConfirmar: () => ejecutarGuardado(),
      });
      return;
    }

    await ejecutarGuardado();
  };

  const ejecutarGuardado = async (): Promise<void> => {
    setGuardando(true);
    setErrores([]);
    setAvisos([]);
    try {
      const entrada = {
        colaboradorId: borrador.colaboradorId!,
        proyectoId: borrador.tipoDestino === 'proyecto' ? borrador.destinoId : null,
        cotizacionId: borrador.tipoDestino === 'cotizacion' ? borrador.destinoId : null,
        fechaDesde: borrador.fechaDesde,
        fechaHasta: borrador.fechaHasta,
        modo: borrador.modo,
        pesoDedicacion: borrador.modo === 'porcentaje' ? (borrador.porcentaje === null ? null : borrador.porcentaje / 100) : null,
        horasAsignadas: borrador.modo === 'horas' ? borrador.horas : null,
        porcentajeSobre: 'persona' as Base,
        topePorcentajeProyecto:
          borrador.unidadTope === 'porcentaje' && borrador.topeProyecto !== null ? borrador.topeProyecto / 100 : null,
        topeHorasProyecto: borrador.unidadTope === 'horas' ? borrador.topeHoras : null,
        actualizada: true,
        // El area que representa solo cuenta si el destino tiene varias; si no, no se manda.
        areaRepresentadaId:
          areasDelDestino.length >= 2 && borrador.areaRepresentada !== null ? borrador.areaRepresentada.split('|')[0]! : null,
        subareaRepresentadaId:
          areasDelDestino.length >= 2 && borrador.areaRepresentada !== null
            ? borrador.areaRepresentada.split('|')[1] || null
            : null,
        hoy,
      };
      const antes = borrador.id === null ? undefined : datos.asignaciones.find((a) => a.id === borrador.id);
      const resultado =
        borrador.id === null
          ? await crearAsignacion(entrada)
          : await actualizarAsignacion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
      const colaboradorNombre = datos.colaboradores.find((c) => c.id === borrador.colaboradorId)?.nombre ?? '';
      const destinoNombre =
        borrador.tipoDestino === 'proyecto'
          ? datos.proyectos.find((p) => p.id === borrador.destinoId)?.nombre
          : datos.cotizaciones.find((c) => c.id === borrador.destinoId)?.nombre;
      // El cartel de lo cargado se ve siempre, junto con los avisos de sobreasignacion si los hay;
      // solo se borra solo a los 5 segundos cuando no hay nada mas que leer.
      const cartel = `${borrador.id === null ? 'Asignación cargada' : 'Asignación actualizada'}: ${colaboradorNombre} → ${destinoNombre ?? ''}`;
      const mensajes = [cartel, ...resultado.avisos];
      setAvisos(mensajes);
      if (resultado.avisos.length === 0) {
        setTimeout(() => setAvisos((actuales) => (actuales === mensajes ? [] : actuales)), 5000);
      }
      if (borrador.id === null) {
        const idCreada = resultado.id;
        registrarDeshacer({
          descripcion: 'alta de asignación',
          deshacer: async () => {
            await borrarAsignacion(ids.actual(idCreada));
            await onRecargar();
          },
        });
      } else if (antes !== undefined) {
        const idEditada = borrador.id;
        registrarDeshacer({
          descripcion: `edición de asignación de "${antes.colaborador}"`,
          deshacer: async () => {
            await actualizarAsignacion(ids.actual(idEditada), entradaVigente(antes, ids));
            await onRecargar();
          },
        });
      }
      // El formulario se vacia, pero si se estaba cargando a una cotizacion se sigue en "Cotizacion".
      setBorrador({ ...vacio(hoy), tipoDestino: borrador.tipoDestino });
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const pedirBorrado = (
    a: AsignacionListada,
    opciones?: { titulo?: string; mensaje?: string; textoConfirmar?: string; avisoOk?: string },
  ): void => {
    onConfirmar({
      titulo: opciones?.titulo ?? 'Borrar asignación',
      mensaje:
        opciones?.mensaje ??
        `Se va a borrar la asignación de ${a.colaborador} a "${a.destino}" (desde ${formatearFecha(a.fechaDesde)}).`,
      textoConfirmar: opciones?.textoConfirmar ?? 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarAsignacion(a.id);
        if (borrador.id === a.id) setBorrador(vacio(hoy));
        setErrores([]);
        await onRecargar();
        setAvisos([opciones?.avisoOk ?? 'Asignación borrada.']);
        registrarDeshacer({
          descripcion: `borrado de asignación de "${a.colaborador}"`,
          deshacer: async () => {
            // Vuelve con un id nuevo: lo que se haya anotado para deshacer con el id viejo apunta al nuevo.
            const { id: idNuevo } = await crearAsignacion(entradaVigente(a, ids));
            ids.reemplazar(a.id, idNuevo);
            await onRecargar();
          },
        });
      },
    });
  };

  /** Dejar la dedicacion por porcentaje en 0 equivale a sacar la asignacion (a pedido
   * del usuario, aplica tanto al formulario principal como a la edicion en linea de
   * los grupos relacionados): en vez de guardarla en 0, se pide confirmar el borrado. */
  const pedirBorradoPorCero = (a: AsignacionListada): void => {
    pedirBorrado(a, {
      titulo: 'Sacar esta asignación',
      mensaje: `Dejar a ${a.colaborador} en 0 % en "${a.destino}" equivale a sacarla: en vez de guardarse en 0 %, la asignación se va a borrar. ¿Confirmar?`,
      textoConfirmar: 'Borrar asignación',
      avisoOk: 'Asignación borrada: había quedado en 0 %.',
    });
  };

  // Estado del PROYECTO destino (a pedido del usuario, mismo criterio que Datos >
  // Proyectos): las cotizaciones no tienen cerrado/pausado, asi que no pasan ningun
  // filtro puntual — solo se ven con "Todos". No se muestra como editable en ningun
  // lado (ver `destinoSigueActivo`), pero en este listado general si tienen que
  // aparecer todas, para poder auditar/filtrar el historial completo.
  const estadoProyectoDe = (a: AsignacionListada): 'curso' | 'terminado' | 'pausado' | null => {
    if (a.tipoDestino !== 'proyecto') return null;
    const proyecto = datos.proyectos.find((p) => p.id === a.destinoId);
    if (proyecto === undefined) return null;
    if (proyecto.fechaFinReal !== null) return 'terminado';
    if (proyecto.pausaActiva !== null) return 'pausado';
    return 'curso';
  };

  const visibles = datos.asignaciones.filter((a) => {
    if (soloDerivadas && !a.fechaDerivada) return false;
    if (soloPendientes && !a.pendienteDeActualizar) return false;
    if (filtroEstadoProyecto === 'cotizacion') {
      if (a.tipoDestino !== 'cotizacion') return false;
    } else if (filtroEstadoProyecto !== null && estadoProyectoDe(a) !== filtroEstadoProyecto) {
      return false;
    }
    const texto = busqueda.trim().toLowerCase();
    if (texto !== '' && !`${a.colaborador} ${a.destino}`.toLowerCase().includes(texto)) return false;
    return true;
  });

  const { ordenadas, encabezado } = useOrden<AsignacionListada>(visibles, 'fechaDesde');
  const cantidadDerivadas = datos.asignaciones.filter((a) => a.fechaDerivada).length;
  const cantidadPendientes = datos.asignaciones.filter((a) => a.pendienteDeActualizar).length;
  const editandoPendiente = borrador.id !== null && datos.asignaciones.find((a) => a.id === borrador.id)?.pendienteDeActualizar === true;

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nueva asignación' : 'Editando asignación'}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta asignación mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          {editandoPendiente && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              ⚠ Esta asignación quedó cargada como se hacía antes. Revisá la dedicación de la persona (Persona → Proyecto) y,
              si corresponde, la parte del proyecto (Proyecto → Persona), y guardala para actualizarla.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />
          <div className="formulario">
            <SelectorUnico
              etiqueta="Colaborador"
              requerido
              valor={borrador.colaboradorId}
              opciones={opcionesColaborador}
              textoVacio="Elegir colaborador..."
              onCambio={(colaboradorId) => setBorrador((b) => ({ ...b, colaboradorId }))}
            />
            <div className="campo">
              <label>Asignar a</label>
              <div className="segmentado">
                <button
                  type="button"
                  aria-pressed={borrador.tipoDestino === 'proyecto'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => (b.tipoDestino === 'proyecto' ? b : { ...b, tipoDestino: 'proyecto', destinoId: null }));
                  }}
                >
                  Proyecto
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.tipoDestino === 'cotizacion'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => (b.tipoDestino === 'cotizacion' ? b : { ...b, tipoDestino: 'cotizacion', destinoId: null }));
                  }}
                >
                  Cotización
                </button>
              </div>
            </div>
            <SelectorUnico
              etiqueta={borrador.tipoDestino === 'proyecto' ? 'Proyecto' : 'Cotización'}
              requerido
              valor={borrador.destinoId}
              opciones={opcionesDestino}
              textoVacio={borrador.tipoDestino === 'proyecto' ? 'Elegir proyecto...' : 'Elegir cotización...'}
              onCambio={(destinoId) => setBorrador((b) => ({ ...b, destinoId }))}
            />
            {areasDelDestino.length >= 2 && (
              <SelectorUnico
                etiqueta="Área que representa"
                requerido={!areaDeLaPersonaEstaEnElDestino}
                valor={borrador.areaRepresentada}
                opciones={opcionesAreaRepresentada}
                textoVacio={
                  areaDeLaPersonaEstaEnElDestino
                    ? `La suya (${colaboradorElegido?.area ?? ''})`
                    : 'Elegir área...'
                }
                onCambio={(areaRepresentada) => setBorrador((b) => ({ ...b, areaRepresentada }))}
                ayuda="Esta persona suma su capacidad a esa área del proyecto y se descuenta de la disponibilidad de su propia área."
              />
            )}
            <CampoFecha
              etiqueta="Fecha desde"
              valor={borrador.fechaDesde}
              onCambio={(fechaDesde) => setBorrador((b) => ({ ...b, fechaDesde }))}
              ayuda={
                borrador.tipoDestino === 'proyecto'
                  ? 'Vacío = fecha de inicio del proyecto, marcada como derivada.'
                  : 'Vacío = fecha de inicio de la cotización, marcada como derivada.'
              }
            />
            <CampoFecha
              etiqueta="Fecha hasta"
              valor={borrador.fechaHasta}
              minimo={borrador.fechaDesde}
              onCambio={(fechaHasta) => setBorrador((b) => ({ ...b, fechaHasta }))}
              ayuda={
                borrador.tipoDestino === 'proyecto' ? 'Vacío = hasta que termine el proyecto.' : 'Vacío = hasta que termine la cotización.'
              }
            />

            <div className="campo">
              <label>Cómo cargar la dedicación de la persona</label>
              <div className="segmentado">
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'porcentaje'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => ({ ...b, modo: 'porcentaje' }));
                  }}
                >
                  Porcentaje
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'horas'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => ({ ...b, modo: 'horas' }));
                  }}
                >
                  Horas
                </button>
              </div>
            </div>

            {borrador.modo === 'porcentaje' ? (
              <CampoNumero
                etiqueta={`Persona → ${destinoCap}: dedicación (%)`}
                valor={borrador.porcentaje}
                onCambio={(porcentaje) => setBorrador((b) => ({ ...b, porcentaje }))}
                minimo={0}
                maximo={100}
                ayuda={`Cuánto de su tiempo le dedica la persona ${alDestino}. Vacío = dedicación exclusiva: se reparte todo lo que no reservaron otros pesos explícitos.`}
              />
            ) : (
              <CampoNumero
                etiqueta={`Persona → ${destinoCap}: horas asignadas`}
                requerido
                valor={borrador.horas}
                onCambio={(horas) => setBorrador((b) => ({ ...b, horas }))}
                minimo={0}
                ayuda={
                  borrador.fechaHasta === null
                    ? 'Sin fecha «hasta» no lleva un porcentaje fijo: respeta los porcentajes que la persona ya tiene en otras asignaciones, comparte en partes iguales lo que le queda y, si no tiene otras, usa todo su tiempo. Consume estas horas día a día y termina al completarlas.'
                    : 'Con fecha «hasta» se convierte a porcentaje usando la capacidad real de la persona en el período.'
                }
              />
            )}

            <div className="campo">
              <label>{`${destinoCap} → Persona: cómo cargar la parte ${deLaDestino}`}</label>
              <div className="segmentado">
                <button
                  type="button"
                  aria-pressed={borrador.unidadTope === 'porcentaje'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => ({ ...b, unidadTope: 'porcentaje' }));
                  }}
                >
                  Porcentaje
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.unidadTope === 'horas'}
                  onClick={() => {
                    limpiarMensajes();
                    setBorrador((b) => ({ ...b, unidadTope: 'horas' }));
                  }}
                >
                  Horas
                </button>
              </div>
            </div>
            {borrador.unidadTope === 'porcentaje' ? (
              <CampoNumero
                etiqueta={`${destinoCap} → Persona: parte ${deLaDestino} (%)`}
                valor={borrador.topeProyecto}
                onCambio={(topeProyecto) => setBorrador((b) => ({ ...b, topeProyecto }))}
                minimo={0}
                maximo={100}
                ayuda={`Qué parte de las horas totales ${deLaDestino} le toca a esta persona. Se usa junto con la dedicación: aporta a su ritmo hasta cubrir su parte y ahí deja de aportar. Vacío = sin tope. Entre todas las personas no puede pasar del 100 %.`}
              />
            ) : (
              <CampoNumero
                etiqueta={`${destinoCap} → Persona: horas ${deLaDestino}`}
                valor={borrador.topeHoras}
                onCambio={(topeHoras) => setBorrador((b) => ({ ...b, topeHoras }))}
                minimo={0}
                ayuda={`Cuántas horas ${deLaDestino} le tocan a esta persona. Son horas fijas: no cambian si cambian las horas ${deLaDestino}. Entre todas las personas no pueden pasar de las horas totales ${deLaDestino}.`}
              />
            )}
          </div>
          {horasDeLaParte !== null && totalHorasDelDestino > 0 && (
            <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 4 }}>
              Le tocan {formatearNumero(horasDeLaParte)} h de las {formatearNumero(totalHorasDelDestino)} h {deLaDestino}
              {borrador.modo === 'porcentaje' && borrador.porcentaje !== null && borrador.porcentaje > 0 && horasPorSemanaDelBorrador > 0
                ? `; a ${formatearNumero((horasPorSemanaDelBorrador * borrador.porcentaje) / 100)} h por semana de su tiempo, ` +
                  `las cubre en unas ${Math.ceil(horasDeLaParte / ((horasPorSemanaDelBorrador * borrador.porcentaje) / 100))} semanas.`
                : '.'}
            </p>
          )}
          <div className="acciones">
            <button
              type="button"
              className="boton-primario"
              onClick={() => void guardar()}
              disabled={guardando || filasGuardando.size > 0}
              title={filasGuardando.size > 0 ? 'Esperá a que termine de guardarse el cambio de abajo.' : undefined}
            >
              {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar asignación' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button type="button" className="boton-secundario" onClick={cancelarEdicion}>
                Cancelar edición
              </button>
            )}
          </div>

          <GrupoRelacionado
            titulo={`Otras personas en ${borrador.tipoDestino === 'proyecto' ? 'este proyecto' : 'esta cotización'}`}
            filas={otrasPersonasDelDestino}
            etiquetaDe={(a) => a.colaborador}
            horasPorSemanaDe={(a) => horasPorSemanaDeColaborador(a.colaboradorId)}
            equivalenteBorrador={equivalenteBorrador}
            parteBorrador={parteBorrador}
            totalHorasDelDestino={totalHorasDelDestino}
            limitarA100
            onGuardado={onRecargar}
            onGuardandoCambio={marcarFilaGuardando}
            onPedirBorradoPorCero={pedirBorradoPorCero}
            todasLasAsignaciones={datos.asignaciones}
          />
          <GrupoRelacionado
            titulo="Otros proyectos o cotizaciones de esta persona"
            filas={otrosProyectosDeLaPersona}
            etiquetaDe={(a) => a.destino}
            horasPorSemanaDe={() => horasPorSemanaDelBorrador}
            equivalenteBorrador={equivalenteBorrador}
            parteBorrador={parteBorrador}
            totalHorasDelDestino={totalHorasDelDestino}
            limitarA100={false}
            onGuardado={onRecargar}
            onGuardandoCambio={marcarFilaGuardando}
            onPedirBorradoPorCero={pedirBorradoPorCero}
            todasLasAsignaciones={datos.asignaciones}
          />
        </div>
      </section>

      <section className="panel">
        <h2>Asignaciones ({visibles.length} de {datos.asignaciones.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Colaborador, proyecto o cotización" />
          <SelectorUnico
            etiqueta="Estado / tipo"
            valor={filtroEstadoProyecto}
            opciones={[
              { valor: 'curso', etiqueta: 'Proyecto en curso' },
              { valor: 'pausado', etiqueta: 'Proyecto pausado' },
              { valor: 'terminado', etiqueta: 'Proyecto terminado' },
              { valor: 'cotizacion', etiqueta: 'Cotización' },
            ]}
            textoVacio="Todos"
            onCambio={setFiltroEstadoProyecto}
            ayuda="Elegí 'Cotización' para ver solo las asignaciones a cotizaciones, sin importar su estado."
          />
          {cantidadPendientes > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, height: 33, fontSize: 16.5 }}>
              <input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} />
              ⚠ Solo pendientes de actualizar ({cantidadPendientes})
            </label>
          )}
          {cantidadDerivadas > 0 && (
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 6, height: 33, fontSize: 16.5 }}
            >
              <input
                type="checkbox"
                checked={soloDerivadas}
                onChange={(e) => setSoloDerivadas(e.target.checked)}
              />
              Solo con fecha derivada ({cantidadDerivadas})
            </label>
          )}
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('colaborador', 'Colaborador')}
                {encabezado('tipoDestino', 'Tipo', { titulo: 'P = Proyecto, C = Cotización' })}
                {encabezado('destino', 'Proyecto / Cotización', { className: 'alinear-izquierda' })}
                {encabezado('fechaDesde', 'Desde')}
                {encabezado('fechaHasta', 'Hasta')}
                <th>Dedicación</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.colaborador}
                    {a.pendienteDeActualizar && <MarcaPendiente conTexto={false} />}
                  </td>
                  <td>
                    <span
                      className={`marca-estado ${a.tipoDestino === 'cotizacion' ? 'inactivo' : 'activo'}`}
                      title={a.tipoDestino === 'cotizacion' ? 'Cotizacion' : 'Proyecto'}
                    >
                      {a.tipoDestino === 'cotizacion' ? 'C' : 'P'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    {a.destino}
                    {a.areaRepresentada !== null && (
                      <div style={{ color: 'var(--texto-tenue)', fontSize: 14.5 }}>
                        representa a {a.areaRepresentada}
                        {a.subareaRepresentada !== null ? ` / ${a.subareaRepresentada}` : ''}
                      </div>
                    )}
                  </td>
                  <td>
                    {formatearFecha(a.fechaDesde)}
                    {a.fechaDerivada && (
                      <span className="marca-estado revisar" style={{ marginLeft: 6 }}>
                        derivada
                      </span>
                    )}
                  </td>
                  <td>{formatearFechaOSino(a.fechaHasta)}</td>
                  <td>
                    {textoDeDedicacion(a, datos.asignaciones)}
                    {a.pendienteDeActualizar && <MarcaPendiente />}
                  </td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(a)}>
                      Editar
                    </button>
                    <button type="button" className="boton-fila peligro" onClick={() => pedirBorrado(a)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ninguna asignación coincide con el filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
