/**
 * Alta y edición de asignaciones colaborador ↔ proyecto o cotización (sección 21).
 *
 * El destino puede ser un proyecto (asignación confirmada) o una cotización
 * (asignación potencial, sección 7.2). La dedicación se carga en porcentaje o en
 * horas, a elección. Al guardar, el servidor aplica la regla de sobreasignación de
 * la sección 7: si es confirmada, el guardado se rechaza cuando la persona quedaría
 * por encima del 100 % de su capacidad; si es de cotización, solo avisa.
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
import { useRegistrarDeshacer } from '../deshacer';
import { formatearFecha, formatearFechaOSino } from '../formato';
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
  fila: Pick<AsignacionListada, 'modo' | 'pesoDedicacion' | 'horasAsignadas'>,
  horasPorSemana: number,
): number | null {
  if (fila.modo === 'porcentaje') return fila.pesoDedicacion;
  if (horasPorSemana <= 0) return null;
  return (fila.horasAsignadas ?? 0) / horasPorSemana;
}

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
      b.modo === 'porcentaje' &&
      b.pesoDedicacion === null &&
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
  const inicial =
    fila.modo === 'porcentaje'
      ? fila.pesoDedicacion === null
        ? ''
        : String(Math.round(fila.pesoDedicacion * 1000) / 10)
      : String(fila.horasAsignadas ?? '');
  const [texto, setTexto] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guardar = async (): Promise<void> => {
    const limpio = texto.trim();
    const numero = limpio === '' ? null : Number(limpio.replace(',', '.'));
    if (limpio !== '' && (numero === null || Number.isNaN(numero) || numero < 0)) {
      setError('Numero invalido.');
      return;
    }
    if (fila.modo === 'horas' && (numero === null || numero <= 0)) {
      setError('Las horas tienen que ser mayores que cero.');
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
      fila.modo === 'porcentaje' ? nuevoPeso : horasPorSemana <= 0 ? null : (nuevasHoras ?? 0) / horasPorSemana;
    if (limitarA100 && nuevoEquivalente !== null) {
      const total = sumaOtrasFija + nuevoEquivalente;
      if (total > 1 + 1e-9) {
        setError(
          `Con este valor, la dedicacion directa del proyecto quedaria en ${(total * 100).toFixed(0)} %, ` +
            'mas del 100 % (mas horas de las que necesita). Reduci el valor.',
        );
        return;
      }
    }

    setGuardando(true);
    onGuardandoCambio(true);
    setError(null);
    try {
      const entrada: EntradaAsignacion & { hoy?: string; modificadoEn?: string | null } = {
        colaboradorId: fila.colaboradorId,
        proyectoId: fila.tipoDestino === 'proyecto' ? fila.destinoId : null,
        cotizacionId: fila.tipoDestino === 'cotizacion' ? fila.destinoId : null,
        fechaDesde: fila.fechaDesde,
        fechaHasta: fila.fechaHasta,
        modo: fila.modo,
        pesoDedicacion: nuevoPeso,
        horasAsignadas: nuevasHoras,
        modificadoEn: fila.modificadoEn,
      };
      await actualizarAsignacion(fila.id, entrada);
      // No se limpia onGuardandoCambio hasta que la recarga termine: recien ahi
      // `datos` (y por lo tanto la cobertura del proyecto) queda al dia.
      await onGuardado();
      registrarDeshacer({
        descripcion: `edición de asignación de "${fila.colaborador}"`,
        deshacer: async () => {
          await actualizarAsignacion(fila.id, {
            colaboradorId: fila.colaboradorId,
            proyectoId: fila.tipoDestino === 'proyecto' ? fila.destinoId : null,
            cotizacionId: fila.tipoDestino === 'cotizacion' ? fila.destinoId : null,
            fechaDesde: fila.fechaDesde,
            fechaHasta: fila.fechaHasta,
            modo: fila.modo,
            pesoDedicacion: fila.pesoDedicacion,
            horasAsignadas: fila.horasAsignadas,
          });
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
      <td style={{ textAlign: 'left' }}>{etiqueta}</td>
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
          <span style={{ color: 'var(--texto-suave)' }}>{fila.modo === 'porcentaje' ? '%' : 'h'}</span>
        </span>
        {error !== null && <div className="error-celda">{error}</div>}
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
}: {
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
  const hayExclusiva = equivalentes.some((e) => e === null) || equivalenteBorrador === null;
  const suma = equivalentes.reduce((t: number, e) => t + (e ?? 0), 0) + (equivalenteBorrador ?? 0);

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--borde)' }}>
      <div style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--texto-suave)', marginBottom: 8 }}>{titulo}</div>
      {filas.length > 0 && (
        <table className="datos" style={{ width: 'auto', minWidth: 320 }}>
          <tbody>
            {filas.map((a, i) => {
              const otrosEquivalentes = equivalentes.filter((_, idx) => idx !== i);
              const hayExclusivaOtras = otrosEquivalentes.some((e) => e === null) || equivalenteBorrador === null;
              const sumaOtrasFija =
                otrosEquivalentes.reduce((t: number, e) => t + (e ?? 0), 0) + (equivalenteBorrador ?? 0);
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
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 0 }}>Todavia no hay nadie mas.</p>
      )}
      {!hayExclusiva && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 6 }}>
          Suma de dedicaciones (incluyendo lo que estas por guardar): {(suma * 100).toFixed(0)} %.
          {suma < 1 - 1e-9
            ? ` El ${((1 - suma) * 100).toFixed(0)} % restante puede cubrirse con el pool del area/subarea si no se asigna a nadie mas.`
            : ''}
        </p>
      )}
      {hayExclusiva && (
        <p style={{ fontSize: 15.5, color: 'var(--texto-tenue)', marginTop: 6 }}>
          Hay una dedicacion exclusiva en el grupo: se lleva lo que sobre, asi que no se muestra una suma.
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
  porcentaje: number | null; // en pantalla, escala 0-100; se convierte a 0-1 al guardar
  horas: number | null;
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
    modificadoEn: null,
  };
}

export function PanelAsignaciones({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [soloDerivadas, setSoloDerivadas] = useState(false);
  const [filtroEstadoProyecto, setFiltroEstadoProyecto] = useState<string | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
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

  const opcionesColaborador: Opcion[] = datos.colaboradores
    .filter((c) => c.activo)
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
  const equivalenteBorrador: number | null =
    borrador.modo === 'porcentaje'
      ? borrador.porcentaje === null
        ? null
        : borrador.porcentaje / 100
      : horasPorSemanaDelBorrador <= 0 || borrador.horas === null
        ? null
        : borrador.horas / horasPorSemanaDelBorrador;

  // Cobertura del destino con lo que se esta por guardar (a pedido del usuario): si
  // queda por debajo del 100%, se confirma antes de guardar en vez de guardar directo,
  // para que quede claro que el resto lo va a cubrir el pool del area/subarea.
  const coberturaDestino = useMemo(() => {
    if (borrador.destinoId === null) return null;
    const equivalentes = otrasPersonasDelDestino.map((a) =>
      equivalentePorcentaje(a, horasPorSemanaDeColaborador(a.colaboradorId)),
    );
    const hayExclusiva = equivalentes.some((e) => e === null) || equivalenteBorrador === null;
    const suma = equivalentes.reduce((t: number, e) => t + (e ?? 0), 0) + (equivalenteBorrador ?? 0);
    return { hayExclusiva, suma };
  }, [otrasPersonasDelDestino, equivalenteBorrador, borrador.destinoId]);

  const editar = (a: AsignacionListada): void => {
    setBorrador({
      id: a.id,
      colaboradorId: a.colaboradorId,
      tipoDestino: a.tipoDestino,
      destinoId: a.destinoId,
      fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta,
      modo: a.modo,
      porcentaje: a.pesoDedicacion !== null ? a.pesoDedicacion * 100 : null,
      horas: a.horasAsignadas,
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
      locales.push(borrador.tipoDestino === 'proyecto' ? 'Hay que elegir un proyecto.' : 'Hay que elegir una cotizacion.');
    }
    if (borrador.modo === 'porcentaje') {
      if (borrador.porcentaje !== null && (borrador.porcentaje < 0 || borrador.porcentaje > 100)) {
        locales.push('El porcentaje va de 0 a 100.');
      } else if (borrador.porcentaje === 0 && borrador.id === null) {
        // Al editar una existente, 0 % se maneja aparte: se pide confirmar el borrado
        // en vez de bloquear (ver mas abajo). Al cargar una nueva no hay nada que sacar.
        locales.push('La dedicacion no puede ser 0 %. Dejala vacia para dedicacion exclusiva, o cargá un valor mayor que cero.');
      }
    } else if (borrador.horas === null || borrador.horas <= 0) {
      locales.push('Las horas asignadas tienen que ser mayores que cero.');
    }
    if (locales.length > 0) {
      setErrores(locales);
      return;
    }
    if (filasGuardando.size > 0) {
      setErrores(['Espera a que termine de guardarse el cambio en la lista de abajo antes de continuar.']);
      return;
    }

    const nombreDestino =
      borrador.tipoDestino === 'proyecto'
        ? datos.proyectos.find((p) => p.id === borrador.destinoId)?.nombre
        : datos.cotizaciones.find((c) => c.id === borrador.destinoId)?.nombre;
    const areaDestino =
      borrador.tipoDestino === 'proyecto'
        ? datos.proyectos.find((p) => p.id === borrador.destinoId)?.area
        : datos.cotizaciones.find((c) => c.id === borrador.destinoId)?.area;
    const etiquetaGenerica = borrador.tipoDestino === 'proyecto' ? 'este proyecto' : 'esta cotizacion';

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
          titulo: 'Sacar esta asignacion',
          mensaje:
            `Dejar a ${colaborador?.nombre ?? 'esta persona'} en 0 % en "${nombreDestino ?? etiquetaGenerica}" ` +
            'equivale a sacarla: en vez de guardarse en 0 %, la asignacion se va a borrar. ¿Confirmar?',
          textoConfirmar: 'Borrar asignacion',
          alConfirmar: async () => {
            try {
              await borrarAsignacion(idAsignacion);
              setBorrador(vacio(hoy));
              await onRecargar();
              setAvisos(['Asignacion borrada: había quedado en 0 %.']);
            } catch (e) {
              const error = e as ErrorServidor;
              setErrores(error.errores.length > 0 ? error.errores : [error.message]);
            }
          },
        });
      }
      return;
    }

    // Cobertura por encima del 100% del destino (a pedido del usuario): esto SI
    // bloquea, nunca se guarda — significaria asignar directamente mas horas de las
    // que el destino necesita entre todas las personas.
    if (coberturaDestino !== null && !coberturaDestino.hayExclusiva && coberturaDestino.suma > 1 + 1e-9) {
      const cubierto = Math.round(coberturaDestino.suma * 1000) / 10;
      setErrores([
        `No se puede guardar: entre todas las personas asignadas directamente a "${nombreDestino ?? etiquetaGenerica}", ` +
          `la dedicacion sumaria ${cubierto} %, mas del 100 % (mas horas de las que necesita). ` +
          'Reduci el porcentaje o las horas antes de guardar.',
      ]);
      return;
    }

    // Cobertura por debajo del 100% del destino (a pedido del usuario): no bloquea,
    // pero confirma antes de guardar para que quede claro que el resto de las horas
    // las va a cubrir el pool del area/subarea, no otra persona asignada directamente.
    if (coberturaDestino !== null && !coberturaDestino.hayExclusiva && coberturaDestino.suma < 1 - 1e-9) {
      const colaborador = datos.colaboradores.find((c) => c.id === borrador.colaboradorId);
      const propio = Math.round((equivalenteBorrador ?? 0) * 1000) / 10;
      const cubierto = Math.round(coberturaDestino.suma * 1000) / 10;
      const restante = Math.round((1 - coberturaDestino.suma) * 1000) / 10;
      onConfirmar({
        titulo: 'Dedicacion menor al 100 %',
        mensaje:
          `Vas a guardar a ${colaborador?.nombre ?? 'esta persona'} al ${propio} % en ` +
          `"${nombreDestino ?? etiquetaGenerica}". Entre todas las personas asignadas directamente, ` +
          `queda cubierto en el ${cubierto} % — el ${restante} % restante se va a cubrir ` +
          `con el pool del area${areaDestino !== undefined ? ` ${areaDestino}` : ''}, no con otra persona asignada directamente.`,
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
        hoy,
      };
      const antes = borrador.id === null ? undefined : datos.asignaciones.find((a) => a.id === borrador.id);
      const resultado =
        borrador.id === null
          ? await crearAsignacion(entrada)
          : await actualizarAsignacion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
      setAvisos(
        resultado.avisos.length > 0
          ? resultado.avisos
          : [borrador.id === null ? 'Asignacion cargada.' : 'Asignacion actualizada.'],
      );
      if (borrador.id === null) {
        const idCreada = resultado.id;
        registrarDeshacer({
          descripcion: 'alta de asignación',
          deshacer: async () => {
            await borrarAsignacion(idCreada);
            await onRecargar();
          },
        });
      } else if (antes !== undefined) {
        const idEditada = borrador.id;
        registrarDeshacer({
          descripcion: `edición de asignación de "${antes.colaborador}"`,
          deshacer: async () => {
            await actualizarAsignacion(idEditada, {
              colaboradorId: antes.colaboradorId,
              proyectoId: antes.tipoDestino === 'proyecto' ? antes.destinoId : null,
              cotizacionId: antes.tipoDestino === 'cotizacion' ? antes.destinoId : null,
              fechaDesde: antes.fechaDesde,
              fechaHasta: antes.fechaHasta,
              modo: antes.modo,
              pesoDedicacion: antes.pesoDedicacion,
              horasAsignadas: antes.horasAsignadas,
            });
            await onRecargar();
          },
        });
      }
      setBorrador(vacio(hoy));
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
      titulo: opciones?.titulo ?? 'Borrar asignacion',
      mensaje:
        opciones?.mensaje ??
        `Se va a borrar la asignacion de ${a.colaborador} a "${a.destino}" (desde ${formatearFecha(a.fechaDesde)}).`,
      textoConfirmar: opciones?.textoConfirmar ?? 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarAsignacion(a.id);
          if (borrador.id === a.id) setBorrador(vacio(hoy));
          await onRecargar();
          setAvisos([opciones?.avisoOk ?? 'Asignacion borrada.']);
          registrarDeshacer({
            descripcion: `borrado de asignación de "${a.colaborador}"`,
            deshacer: async () => {
              await crearAsignacion({
                colaboradorId: a.colaboradorId,
                proyectoId: a.tipoDestino === 'proyecto' ? a.destinoId : null,
                cotizacionId: a.tipoDestino === 'cotizacion' ? a.destinoId : null,
                fechaDesde: a.fechaDesde,
                fechaHasta: a.fechaHasta,
                modo: a.modo,
                pesoDedicacion: a.pesoDedicacion,
                horasAsignadas: a.horasAsignadas,
              });
              await onRecargar();
            },
          });
        } catch (e) {
          const error = e as ErrorServidor;
          setErrores(error.errores.length > 0 ? error.errores : [error.message]);
        }
      },
    });
  };

  /** Dejar la dedicacion por porcentaje en 0 equivale a sacar la asignacion (a pedido
   * del usuario, aplica tanto al formulario principal como a la edicion en linea de
   * los grupos relacionados): en vez de guardarla en 0, se pide confirmar el borrado. */
  const pedirBorradoPorCero = (a: AsignacionListada): void => {
    pedirBorrado(a, {
      titulo: 'Sacar esta asignacion',
      mensaje: `Dejar a ${a.colaborador} en 0 % en "${a.destino}" equivale a sacarla: en vez de guardarse en 0 %, la asignacion se va a borrar. ¿Confirmar?`,
      textoConfirmar: 'Borrar asignacion',
      avisoOk: 'Asignacion borrada: había quedado en 0 %.',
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

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nueva asignacion' : 'Editando asignacion'}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta asignación mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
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
                  onClick={() => setBorrador((b) => (b.tipoDestino === 'proyecto' ? b : { ...b, tipoDestino: 'proyecto', destinoId: null }))}
                >
                  Proyecto
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.tipoDestino === 'cotizacion'}
                  onClick={() => setBorrador((b) => (b.tipoDestino === 'cotizacion' ? b : { ...b, tipoDestino: 'cotizacion', destinoId: null }))}
                >
                  Cotizacion
                </button>
              </div>
            </div>
            <SelectorUnico
              etiqueta={borrador.tipoDestino === 'proyecto' ? 'Proyecto' : 'Cotizacion'}
              requerido
              valor={borrador.destinoId}
              opciones={opcionesDestino}
              textoVacio={borrador.tipoDestino === 'proyecto' ? 'Elegir proyecto...' : 'Elegir cotizacion...'}
              onCambio={(destinoId) => setBorrador((b) => ({ ...b, destinoId }))}
            />
            <CampoFecha
              etiqueta="Fecha desde"
              valor={borrador.fechaDesde}
              onCambio={(fechaDesde) => setBorrador((b) => ({ ...b, fechaDesde }))}
              ayuda={
                borrador.tipoDestino === 'proyecto'
                  ? 'Vacio = fecha de inicio del proyecto, marcada como derivada.'
                  : 'Vacio = fecha de inicio de la cotizacion, marcada como derivada.'
              }
            />
            <CampoFecha
              etiqueta="Fecha hasta"
              valor={borrador.fechaHasta}
              onCambio={(fechaHasta) => setBorrador((b) => ({ ...b, fechaHasta }))}
              ayuda={
                borrador.tipoDestino === 'proyecto' ? 'Vacio = hasta que termine el proyecto.' : 'Vacio = hasta que termine la cotizacion.'
              }
            />

            <div className="campo">
              <label>Como cargar la dedicacion</label>
              <div className="segmentado">
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'porcentaje'}
                  onClick={() => setBorrador((b) => ({ ...b, modo: 'porcentaje' }))}
                >
                  Porcentaje
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'horas'}
                  onClick={() => setBorrador((b) => ({ ...b, modo: 'horas' }))}
                >
                  Horas
                </button>
              </div>
            </div>

            {borrador.modo === 'porcentaje' ? (
              <CampoNumero
                etiqueta="Dedicacion (%)"
                valor={borrador.porcentaje}
                onCambio={(porcentaje) => setBorrador((b) => ({ ...b, porcentaje }))}
                minimo={0}
                maximo={100}
                ayuda="Vacio = dedicacion exclusiva: se reparte todo lo que no reservaron otros pesos explicitos."
              />
            ) : (
              <CampoNumero
                etiqueta="Horas asignadas"
                requerido
                valor={borrador.horas}
                onCambio={(horas) => setBorrador((b) => ({ ...b, horas }))}
                minimo={0}
                ayuda="Se convierte a porcentaje usando la capacidad real de la persona en el periodo (seccion 6)."
              />
            )}
          </div>
          <div className="acciones">
            <button
              type="button"
              className="boton-primario"
              onClick={() => void guardar()}
              disabled={guardando || filasGuardando.size > 0}
              title={filasGuardando.size > 0 ? 'Espera a que termine de guardarse el cambio de abajo.' : undefined}
            >
              {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar asignacion' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button type="button" className="boton-secundario" onClick={() => setBorrador(vacio(hoy))}>
                Cancelar edicion
              </button>
            )}
          </div>

          <GrupoRelacionado
            titulo={`Otras personas en ${borrador.tipoDestino === 'proyecto' ? 'este proyecto' : 'esta cotizacion'}`}
            filas={otrasPersonasDelDestino}
            etiquetaDe={(a) => a.colaborador}
            horasPorSemanaDe={(a) => horasPorSemanaDeColaborador(a.colaboradorId)}
            equivalenteBorrador={equivalenteBorrador}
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
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Colaborador, proyecto o cotizacion" />
          <SelectorUnico
            etiqueta="Estado / tipo"
            valor={filtroEstadoProyecto}
            opciones={[
              { valor: 'curso', etiqueta: 'Proyecto en curso' },
              { valor: 'pausado', etiqueta: 'Proyecto pausado' },
              { valor: 'terminado', etiqueta: 'Proyecto terminado' },
              { valor: 'cotizacion', etiqueta: 'Cotizacion' },
            ]}
            textoVacio="Todos"
            onCambio={setFiltroEstadoProyecto}
            ayuda="Elegi 'Cotizacion' para ver solo las asignaciones a cotizaciones, sin importar su estado."
          />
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
                {encabezado('tipoDestino', 'Tipo', { titulo: 'P = Proyecto, C = Cotizacion' })}
                {encabezado('destino', 'Proyecto / Cotizacion', { className: 'alinear-izquierda' })}
                {encabezado('fechaDesde', 'Desde')}
                {encabezado('fechaHasta', 'Hasta')}
                <th>Dedicacion</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((a) => (
                <tr key={a.id}>
                  <td>{a.colaborador}</td>
                  <td>
                    <span
                      className={`marca-estado ${a.tipoDestino === 'cotizacion' ? 'inactivo' : 'activo'}`}
                      title={a.tipoDestino === 'cotizacion' ? 'Cotizacion' : 'Proyecto'}
                    >
                      {a.tipoDestino === 'cotizacion' ? 'C' : 'P'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'left' }}>{a.destino}</td>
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
                    {a.modo === 'porcentaje'
                      ? a.pesoDedicacion === null
                        ? etiquetaDedicacionNula(a, datos.asignaciones)
                        : `${(a.pesoDedicacion * 100).toFixed(0)} %`
                      : `${a.horasAsignadas} h`}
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
                    Ninguna asignacion coincide con el filtro.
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
