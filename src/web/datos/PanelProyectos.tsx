/** Alta, edición y cierre de proyectos confirmados (sección 21). */

import { useEffect, useMemo, useState } from 'react';

import {
  actualizarProyecto,
  borrarProyecto,
  actualizarAsignacion,
  cerrarProyecto,
  crearAsignacionesEnLote,
  crearProyecto,
  ErrorServidor,
  pausarProyecto,
  reanudarProyecto,
  volverAVincularProyecto,
  type ProyectoListado,
  type TodoLosDatos,
} from './api';
import { entradaDe } from './PanelAsignaciones';
import { useAlDeshacer, useIdsRecreados, useRegistrarDeshacer } from '../deshacer';
import {
  datosDeAreasParaEnviar,
  EditorDeAreas,
  FILA_DE_AREA_VACIA,
  validarFilasDeAreas,
  type FilaDeArea,
} from './EditorDeAreas';
import {
  cantidadConNombre,
  colaboradorVigente,
  fechaSugeridaDeReanudacion,
  formatearFecha,
  formatearFechaOSino,
  formatearNumero,
} from '../formato';
import { SelectorMultiple, SelectorUnico } from '../SelectorMultiple';
import {
  Buscador,
  CampoFecha,
  CampoNumero,
  CampoTexto,
  Mensajes,
  useOrden,
  type Opcion,
  type PedidoConfirmacion,
} from './primitivos';

interface Props {
  datos: TodoLosDatos;
  hoy: string;
  onRecargar: () => Promise<void>;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
  /** Pedido de "editar este proyecto" desde la pestaña de análisis (cambia de token en cada click). */
  pedidoEdicion?: { id: string; token: number } | null;
  /** Avisa al pedirlo consumido (a pedido del usuario): sin esto, el pedido queda "vivo" en
   *  el padre y se vuelve a aplicar solo si esta pantalla se desmonta y se remonta despues
   *  (p. ej. cambiando de pestaña y volviendo), aunque ya se haya guardado o cancelado. */
  onPedidoConsumido?: () => void;
}

interface Borrador {
  id: string | null;
  nombre: string;
  numeroPresupuesto: string;
  clienteId: string | null;
  /** Una sola fila = proyecto comun; dos o mas = cada area con sus horas. */
  areas: FilaDeArea[];
  horasPresupuestadas: number | null;
  fechaInicio: string | null;
  fechaDeadline: string | null;
  fechaFinReal: string | null;
  pesoPrioridad: number | null;
  observaciones: string;
  /** Sección 23: lo que vio esta pantalla al cargar, para detectar si alguien más lo cambió. */
  modificadoEn: string | null;
  /**
   * Solo se usa al dar de alta (a pedido del usuario): asignar de una vez a varios
   * colaboradores, con dedicacion vacia (exclusiva) en cada uno. Se ignora al editar
   * un proyecto ya existente.
   */
  colaboradoresIds: string[];
}

function vacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    numeroPresupuesto: '',
    clienteId: null,
    areas: [{ ...FILA_DE_AREA_VACIA }],
    horasPresupuestadas: null,
    fechaInicio: hoy,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: '',
    modificadoEn: null,
    colaboradoresIds: [],
  };
}

/** Las columnas del origen ordenan por lo que muestran (el dato crudo es un objeto). */
const VALORES_DE_ORDEN: Partial<Record<string, (p: ProyectoListado) => string | number | null>> = {
  idHubspot: (p) => p.cotizacionOrigen?.idHubspot ?? null,
  cotizacionOrigen: (p) => p.cotizacionOrigen?.nombre ?? null,
};

/** Las areas de un proyecto listado, como las pide el servidor (vacio si tiene una sola). */
function areasParaEnviar(p: ProyectoListado): Array<{ areaId: string; subareaId: string | null; horas: number }> {
  return p.areas.length >= 2 ? p.areas.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas })) : [];
}

export function PanelProyectos({ datos, hoy, onRecargar, onConfirmar, pedidoEdicion, onPedidoConsumido }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [filtroArea, setFiltroArea] = useState<string | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<string | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  // Los mensajes de lo que se acaba de deshacer ya no valen.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });

  const cancelarEdicion = (): void => {
    setBorrador(vacio(hoy));
    setErrores([]);
    setAvisos([]);
  };

  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const opcionesCliente: Opcion[] = datos.clientes
    .filter((c) => c.activo)
    .map((c) => ({ valor: c.id, etiqueta: c.nombre }));
  // Con fecha de baja futura todavia trabaja: solo quedan afuera los que ya estan de baja hoy o antes.
  const opcionesColaborador: Opcion[] = datos.colaboradores
    .filter((c) => colaboradorVigente(c, hoy))
    .map((c) => ({ valor: c.id, etiqueta: `${c.nombre} (${c.area}${c.subarea ? ` / ${c.subarea}` : ''})` }));

  // Sección 23: si el auto-refresh de fondo trae una version distinta a la que se esta
  // editando, avisa en vez de pisarla en silencio al guardar (eso ya lo bloquea el
  // servidor con 409, pero conviene que se entere antes de terminar de escribir).
  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.proyectos.find((p) => p.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.proyectos, borrador.id, borrador.modificadoEn]);

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.proyectos.filter((p) => {
      if (filtroArea !== null && !p.areas.some((a) => a.areaId === filtroArea)) return false;
      // Los mismos tres estados que usa el resto de la app: terminado, pausado (pausa abierta) y en curso.
      if (filtroEstado === 'curso' && (p.fechaFinReal !== null || p.pausaActiva !== null)) return false;
      if (filtroEstado === 'pausado' && (p.fechaFinReal !== null || p.pausaActiva === null)) return false;
      if (filtroEstado === 'terminado' && p.fechaFinReal === null) return false;
      if (
        texto !== '' &&
        !`${p.numeroPresupuesto ?? ''} ${p.cotizacionOrigen?.idHubspot ?? ''} ${p.cotizacionOrigen?.nombre ?? ''} ${p.nombre} ${p.cliente ?? ''} ${p.areas.map((a) => `${a.area} ${a.subarea ?? ''}`).join(' ')}`
          .toLowerCase()
          .includes(texto)
      ) {
        return false;
      }
      return true;
    });
  }, [datos.proyectos, busqueda, filtroArea, filtroEstado]);

  const { ordenadas, encabezado } = useOrden<ProyectoListado>(visibles, 'fechaInicio', true, VALORES_DE_ORDEN);

  const editar = (p: ProyectoListado): void => {
    setBorrador({
      id: p.id,
      nombre: p.nombre,
      numeroPresupuesto: p.numeroPresupuesto ?? '',
      clienteId: p.clienteId,
      areas:
        p.areas.length >= 2
          ? p.areas.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas }))
          : [{ areaId: p.areaId, subareaId: p.subareaId, horas: null }],
      horasPresupuestadas: p.horasPresupuestadas,
      fechaInicio: p.fechaInicio,
      fechaDeadline: p.fechaDeadline,
      fechaFinReal: p.fechaFinReal,
      pesoPrioridad: p.pesoPrioridad,
      observaciones: p.observaciones ?? '',
      modificadoEn: p.modificadoEn,
      colaboradoresIds: [],
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Depende solo del token, a proposito: aplica el pedido una vez, no en cada render
  // (y solo si el proyecto pedido ya esta en la lista cargada).
  useEffect(() => {
    if (pedidoEdicion === null || pedidoEdicion === undefined) return;
    const p = datos.proyectos.find((x) => x.id === pedidoEdicion.id);
    if (p !== undefined) editar(p);
    onPedidoConsumido?.();
  }, [pedidoEdicion?.token]);

  /** Asignaciones del proyecto que terminan el día del cierre (las abiertas o que terminan después; D61). */
  const asignacionesQueTerminan = (proyectoId: string, fechaFinReal: string) =>
    datos.asignaciones.filter(
      (a) =>
        a.tipoDestino === 'proyecto' &&
        a.destinoId === proyectoId &&
        a.fechaDesde <= fechaFinReal &&
        (a.fechaHasta === null || a.fechaHasta > fechaFinReal),
    );

  /** Asignaciones del proyecto que empiezan después del cierre: no serían contempladas (D61). */
  const asignacionesPosterioresAlCierre = (proyectoId: string, fechaFinReal: string) =>
    datos.asignaciones.filter(
      (a) => a.tipoDestino === 'proyecto' && a.destinoId === proyectoId && a.fechaDesde > fechaFinReal,
    );

  const textoDeAsignaciones = (filas: ReturnType<typeof asignacionesQueTerminan>): string =>
    filas
      .map((a) => `${a.colaborador} (desde ${formatearFecha(a.fechaDesde)}, ${a.fechaHasta === null ? 'sin fecha hasta' : 'hasta ' + formatearFecha(a.fechaHasta)})`)
      .join(', ');

  /** Vuelve a dejar las asignaciones como estaban antes del cierre (para deshacer). */
  const restaurarAsignaciones = async (previas: ReturnType<typeof asignacionesQueTerminan>): Promise<void> => {
    for (const a of previas) {
      const entrada = entradaDe(a);
      await actualizarAsignacion(ids.actual(a.id), {
        ...entrada,
        proyectoId: entrada.proyectoId === null ? null : ids.actual(entrada.proyectoId),
      });
    }
  };

  const guardar = (): Promise<void> => guardarCon(undefined);

  /** `reabrir`: la decisión de reabrir también las asignaciones (solo al reabrir un proyecto); `undefined` = todavía no se preguntó. */
  const guardarCon = async (reabrir: boolean | undefined): Promise<void> => {
    const locales: string[] = [];
    if (borrador.nombre.trim() === '') locales.push('El nombre es obligatorio.');
    locales.push(...validarFilasDeAreas(datos.areas, borrador.areas, borrador.horasPresupuestadas));
    if (borrador.horasPresupuestadas === null || borrador.horasPresupuestadas <= 0) {
      locales.push('Las horas presupuestadas tienen que ser mayores que cero.');
    }
    if (borrador.fechaInicio === null) locales.push('La fecha de inicio es obligatoria.');
    // Nunca se permite una fecha limite ni una fecha de fin real anterior a la fecha de
    // inicio (a pedido del usuario): se chequea aca ademas del `min` del selector, por si
    // la fecha de inicio cambio despues de haber elegido la otra.
    if (
      borrador.fechaInicio !== null &&
      borrador.fechaDeadline !== null &&
      borrador.fechaDeadline < borrador.fechaInicio
    ) {
      locales.push('La fecha límite no puede ser anterior a la fecha de inicio.');
    }
    if (
      borrador.fechaInicio !== null &&
      borrador.fechaFinReal !== null &&
      borrador.fechaFinReal < borrador.fechaInicio
    ) {
      locales.push('La fecha de fin real no puede ser anterior a la fecha de inicio.');
    }
    if (locales.length > 0) {
      setAvisos([]);
      setErrores(locales);
      return;
    }

    // Reabrir un proyecto cerrado a mano: se pregunta si también se reabren las asignaciones que terminaron con el cierre.
    if (reabrir === undefined && borrador.id !== null) {
      const antesDeReabrir = datos.proyectos.find((p) => p.id === borrador.id);
      if (antesDeReabrir !== undefined && antesDeReabrir.fechaFinReal !== null && borrador.fechaFinReal === null) {
        const finAnterior = antesDeReabrir.fechaFinReal;
        const candidatas = datos.asignaciones.filter(
          (a) => a.tipoDestino === 'proyecto' && a.destinoId === borrador.id && a.fechaHasta === finAnterior,
        );
        if (candidatas.length > 0) {
          onConfirmar({
            titulo: `Reabrir "${antesDeReabrir.nombre}"`,
            mensaje: `Al cerrarse el ${formatearFecha(finAnterior)}, ${cantidadConNombre(candidatas.length, 'asignación terminó', 'asignaciones terminaron')} ese día.`,
            detalle: textoDeAsignaciones(candidatas),
            textoConfirmar: 'Reabrir proyecto',
            casilla: {
              etiqueta: 'Reabrir también esas asignaciones (vuelven a la fecha hasta que tenían antes del cierre)',
              valorInicial: true,
            },
            alConfirmar: async (_fecha, marcada) => {
              await guardarCon(marcada === true);
            },
          });
          return;
        }
      }
    }

    setGuardando(true);
    setErrores([]);
    setAvisos([]);
    try {
      const entrada = {
        nombre: borrador.nombre,
        numeroPresupuesto: borrador.numeroPresupuesto.trim() === '' ? null : borrador.numeroPresupuesto,
        clienteId: borrador.clienteId,
        ...datosDeAreasParaEnviar(borrador.areas),
        horasPresupuestadas: borrador.horasPresupuestadas!,
        fechaInicio: borrador.fechaInicio!,
        fechaDeadline: borrador.fechaDeadline,
        fechaFinReal: borrador.fechaFinReal,
        pesoPrioridad: borrador.pesoPrioridad,
        observaciones: borrador.observaciones.trim() === '' ? null : borrador.observaciones,
        ...(reabrir === true ? { reabrirAsignaciones: true } : {}),
      };
      if (borrador.id === null) {
        const { id } = await crearProyecto(entrada);
        const avisos = [`Proyecto "${entrada.nombre}" dado de alta.`];
        const sinAsignacionesDeAlta = borrador.colaboradoresIds.length === 0;
        if (!sinAsignacionesDeAlta) {
          const resultado = await crearAsignacionesEnLote({
            proyectoId: id,
            colaboradorIds: borrador.colaboradoresIds,
            fechaDesde: entrada.fechaInicio,
          });
          if (resultado.creadas > 0) {
            avisos.push(
              `${cantidadConNombre(resultado.creadas, 'asignación creada', 'asignaciones creadas')}, con dedicación vacía (exclusiva) cada una.`,
            );
          }
          if (resultado.omitidas.length > 0) {
            avisos.push(`No se pudo asignar a: ${resultado.omitidas.join(' / ')}`);
          }
        }
        setAvisos(avisos);
        // Sin deshacer si se asigno gente de una (a pedido del usuario, alcance
        // acotado): el lote no devuelve los ids de las asignaciones creadas, y
        // borrar el proyecto fallaria mientras tenga asignaciones cargadas.
        if (sinAsignacionesDeAlta) {
          registrarDeshacer({
            descripcion: `alta de proyecto "${entrada.nombre}"`,
            deshacer: async () => {
              await borrarProyecto(ids.actual(id));
              await onRecargar();
            },
          });
        }
      } else {
        const antes = datos.proyectos.find((p) => p.id === borrador.id);
        const previasAlCierre =
          antes !== undefined && entrada.fechaFinReal !== null && antes.fechaFinReal !== entrada.fechaFinReal
            ? asignacionesQueTerminan(borrador.id, entrada.fechaFinReal)
            : [];
        await actualizarProyecto(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos([
          'Cambios guardados.',
          ...(previasAlCierre.length > 0
            ? [`${cantidadConNombre(previasAlCierre.length, 'asignación terminó', 'asignaciones terminaron')} el ${formatearFecha(entrada.fechaFinReal!)}, con el cierre del proyecto.`]
            : []),
        ]);
        if (antes !== undefined) {
          const idEditado = borrador.id;
          registrarDeshacer({
            descripcion: `edición de proyecto "${antes.nombre}"`,
            deshacer: async () => {
              await actualizarProyecto(ids.actual(idEditado), {
                nombre: antes.nombre,
                numeroPresupuesto: antes.numeroPresupuesto,
                clienteId: antes.clienteId,
                areaId: antes.areaId,
                subareaId: antes.subareaId,
                horasPresupuestadas: antes.horasPresupuestadas,
                fechaInicio: antes.fechaInicio,
                fechaDeadline: antes.fechaDeadline,
                fechaFinReal: antes.fechaFinReal,
                pesoPrioridad: antes.pesoPrioridad,
                observaciones: antes.observaciones,
                areas: areasParaEnviar(antes),
              });
              await restaurarAsignaciones(previasAlCierre);
              await onRecargar();
            },
          });
        }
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

  // Cierre, pausa, reanudación y borrado: si el servidor los rechaza, el motivo se ve en el propio
  // modal (no se cierra): ver `Confirmacion`.
  const pedirCierre = (p: ProyectoListado): void => {
    onConfirmar({
      titulo: `Cerrar "${p.nombre}"`,
      mensaje:
        'Después de la fecha de fin real, el proyecto no consume más capacidad. ' +
        'Además, todas sus asignaciones que sigan abiertas terminan esa fecha.',
      detalleSegunFecha: (fecha) => {
        const terminan = asignacionesQueTerminan(p.id, fecha);
        const posteriores = asignacionesPosterioresAlCierre(p.id, fecha);
        const partes = [
          terminan.length === 0 ? null : `Terminan el ${formatearFecha(fecha)}: ${textoDeAsignaciones(terminan)}.`,
          posteriores.length === 0
            ? null
            : `Empiezan después de esa fecha y no están siendo contempladas (el proyecto ya habrá cerrado): ${textoDeAsignaciones(posteriores)}.`,
        ].filter((x): x is string => x !== null);
        return partes.length === 0 ? undefined : partes.join(' ');
      },
      textoConfirmar: 'Cerrar proyecto',
      campoFecha: { etiqueta: 'Fecha de fin real', valorInicial: hoy },
      alConfirmar: async (fechaFinReal) => {
        const previas = asignacionesQueTerminan(p.id, fechaFinReal!);
        await cerrarProyecto(p.id, fechaFinReal!);
        setErrores([]);
        await onRecargar();
        const posteriores = asignacionesPosterioresAlCierre(p.id, fechaFinReal!);
        setAvisos([
          `"${p.nombre}" cerrado el ${formatearFecha(fechaFinReal!)}.`,
          ...(previas.length > 0
            ? [`${cantidadConNombre(previas.length, 'asignación terminó', 'asignaciones terminaron')} ese día.`]
            : []),
          ...(posteriores.length > 0
            ? [`Empiezan después del cierre y no están siendo contempladas: ${textoDeAsignaciones(posteriores)}.`]
            : []),
        ]);
        registrarDeshacer({
          descripcion: `cierre de "${p.nombre}"`,
          deshacer: async () => {
            await actualizarProyecto(ids.actual(p.id), {
              nombre: p.nombre,
              numeroPresupuesto: p.numeroPresupuesto,
              clienteId: p.clienteId,
              areaId: p.areaId,
              subareaId: p.subareaId,
              horasPresupuestadas: p.horasPresupuestadas,
              fechaInicio: p.fechaInicio,
              fechaDeadline: p.fechaDeadline,
              fechaFinReal: null,
              pesoPrioridad: p.pesoPrioridad,
              observaciones: p.observaciones,
              areas: areasParaEnviar(p),
            });
            await restaurarAsignaciones(previas);
            await onRecargar();
          },
        });
      },
    });
  };

  const pedirPausa = (p: ProyectoListado): void => {
    onConfirmar({
      titulo: `Pausar "${p.nombre}"`,
      mensaje:
        'Mientras esté pausado, el proyecto no consume capacidad ni cuenta atraso de fecha límite ' +
        '(si tenía una cargada, se borra: no se puede seguir midiendo el cumplimiento sin saber ' +
        'cuándo se reanuda). Al reanudarlo, retoma exactamente con las horas que le quedaban.',
      textoConfirmar: 'Pausar proyecto',
      campoFecha: { etiqueta: 'Fecha de pausa', valorInicial: hoy },
      alConfirmar: async (fechaDesde) => {
        await pausarProyecto(p.id, fechaDesde!);
        setErrores([]);
        await onRecargar();
        setAvisos([`"${p.nombre}" pausado desde el ${formatearFecha(fechaDesde!)}.`]);
        registrarDeshacer({
          descripcion: `pausa de "${p.nombre}"`,
          deshacer: async () => {
            await reanudarProyecto(ids.actual(p.id), fechaDesde!);
            // Pausar borra la fecha limite (D32): se restaura la que tenia antes,
            // ademas de reanudar, para que el deshacer sea completo.
            if (p.fechaDeadline !== null) {
              await actualizarProyecto(ids.actual(p.id), {
                nombre: p.nombre,
                numeroPresupuesto: p.numeroPresupuesto,
                clienteId: p.clienteId,
                areaId: p.areaId,
                subareaId: p.subareaId,
                horasPresupuestadas: p.horasPresupuestadas,
                fechaInicio: p.fechaInicio,
                fechaDeadline: p.fechaDeadline,
                fechaFinReal: p.fechaFinReal,
                pesoPrioridad: p.pesoPrioridad,
                observaciones: p.observaciones,
                areas: areasParaEnviar(p),
              });
            }
            await onRecargar();
          },
        });
      },
    });
  };

  const pedirReanudacion = (p: ProyectoListado): void => {
    onConfirmar({
      titulo: `Reanudar "${p.nombre}"`,
      mensaje: 'El proyecto vuelve a consumir capacidad desde esta fecha, con las horas que le quedaban pendientes.',
      textoConfirmar: 'Reanudar proyecto',
      // Hoy, salvo que la pausa empiece despues (pausa futura): no se puede reanudar antes de que empiece.
      campoFecha: { etiqueta: 'Fecha de reanudación', valorInicial: fechaSugeridaDeReanudacion(hoy, p.pausaActiva?.desde) },
      alConfirmar: async (fechaHasta) => {
        await reanudarProyecto(p.id, fechaHasta!);
        setErrores([]);
        await onRecargar();
        setAvisos([`"${p.nombre}" reanudado el ${formatearFecha(fechaHasta!)}.`]);
        if (p.pausaActiva !== null) {
          const pausaDesde = p.pausaActiva.desde;
          registrarDeshacer({
            descripcion: `reanudación de "${p.nombre}"`,
            deshacer: async () => {
              await pausarProyecto(ids.actual(p.id), pausaDesde);
              await onRecargar();
            },
          });
        }
      },
    });
  };

  const pedirBorrado = (p: ProyectoListado): void => {
    // Con asignaciones no se puede borrar: se explica por qué, sin ofrecer el botón de borrar.
    if (p.asignaciones > 0) {
      onConfirmar({
        titulo: `No se puede borrar "${p.nombre}"`,
        mensaje: `Este proyecto tiene ${cantidadConNombre(p.asignaciones, 'asignación cargada', 'asignaciones cargadas')}. No se puede borrar hasta que las borres primero, o cerralo en vez de eliminarlo.`,
        textoConfirmar: 'Entendido',
        soloAviso: true,
        alConfirmar: () => {},
      });
      return;
    }
    onConfirmar({
      titulo: `Borrar "${p.nombre}"`,
      mensaje: 'Si tuvo pausas, ese historial no se recupera al deshacer.',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        const { cotizacionOrigenId } = await borrarProyecto(p.id);
        setErrores([]);
        await onRecargar();
        setAvisos([
          cotizacionOrigenId
            ? `"${p.nombre}" borrado. Su cotización quedó Inactiva y sin proyecto.`
            : `"${p.nombre}" borrado.`,
        ]);
        registrarDeshacer({
          descripcion: `borrado de proyecto "${p.nombre}"`,
          deshacer: async () => {
            // Vuelve con un id nuevo: lo que se haya anotado para deshacer con el id viejo apunta al nuevo.
            const { id: idNuevo } = await crearProyecto({
              nombre: p.nombre,
              numeroPresupuesto: p.numeroPresupuesto,
              clienteId: p.clienteId,
              areaId: p.areaId,
              subareaId: p.subareaId,
              horasPresupuestadas: p.horasPresupuestadas,
              fechaInicio: p.fechaInicio,
              fechaDeadline: p.fechaDeadline,
              fechaFinReal: p.fechaFinReal,
              pesoPrioridad: p.pesoPrioridad,
              observaciones: p.observaciones,
              areas: areasParaEnviar(p),
            });
            ids.reemplazar(p.id, idNuevo);
            // Si nacio de una cotizacion, vuelve a quedar vinculado como estaba. Si la cotizacion
            // ya cambio, el proyecto igual vuelve y se avisa (no se deshace a medias en silencio).
            if (cotizacionOrigenId) {
              try {
                await volverAVincularProyecto(idNuevo, cotizacionOrigenId);
              } catch (e) {
                setAvisos([
                  `"${p.nombre}" volvió, pero no se pudo volver a vincular con su cotización: ${(e as Error).message}`,
                ]);
              }
            }
            await onRecargar();
          },
        });
      },
    });
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nuevo proyecto' : `Editando: ${borrador.nombre}`}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó este proyecto mientras lo editabas. Si guardás ahora, el cambio
              no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />
          <div className="formulario">
            <CampoTexto
              etiqueta="Nombre"
              requerido
              valor={borrador.nombre}
              onCambio={(nombre) => setBorrador((b) => ({ ...b, nombre }))}
            />
            <CampoTexto
              etiqueta="Número de presupuesto"
              valor={borrador.numeroPresupuesto}
              onCambio={(numeroPresupuesto) => setBorrador((b) => ({ ...b, numeroPresupuesto }))}
              ayuda="Opcional: puede completarse más adelante sin que deje de ser el mismo proyecto."
            />
            <SelectorUnico
              etiqueta="Cliente"
              valor={borrador.clienteId}
              opciones={opcionesCliente}
              textoVacio="Sin cliente"
              onCambio={(clienteId) => setBorrador((b) => ({ ...b, clienteId }))}
            />
            <CampoNumero
              etiqueta="Horas presupuestadas"
              requerido
              minimo={0}
              valor={borrador.horasPresupuestadas}
              onCambio={(horasPresupuestadas) => setBorrador((b) => ({ ...b, horasPresupuestadas }))}
              ayuda={borrador.areas.length >= 2 ? 'Total del proyecto: se reparte entre las áreas.' : undefined}
            />
            <EditorDeAreas
              catalogo={datos.areas}
              filas={borrador.areas}
              onCambio={(areas) => setBorrador((b) => ({ ...b, areas }))}
              horasTotales={borrador.horasPresupuestadas}
              etiquetaTotal="horas presupuestadas del proyecto"
            />
            <CampoNumero
              etiqueta="Peso de prioridad"
              valor={borrador.pesoPrioridad}
              onCambio={(pesoPrioridad) => setBorrador((b) => ({ ...b, pesoPrioridad }))}
              minimo={0}
              ayuda="Vacío = igual peso que los demás. Solo aplica a proyectos sin asignación directa."
            />
            <CampoFecha
              etiqueta="Fecha de inicio"
              requerido
              valor={borrador.fechaInicio}
              onCambio={(fechaInicio) => setBorrador((b) => ({ ...b, fechaInicio }))}
            />
            <CampoFecha
              etiqueta="Fecha límite"
              valor={borrador.fechaDeadline}
              minimo={borrador.fechaInicio}
              onCambio={(fechaDeadline) => setBorrador((b) => ({ ...b, fechaDeadline }))}
            />
            <CampoFecha
              etiqueta="Fecha de fin real"
              valor={borrador.fechaFinReal}
              minimo={borrador.fechaInicio}
              onCambio={(fechaFinReal) => setBorrador((b) => ({ ...b, fechaFinReal }))}
              ayuda="Completar solo cuando termina realmente."
            />
            {borrador.id === null && (
              <SelectorMultiple
                etiqueta="Colaboradores"
                opciones={opcionesColaborador}
                seleccion={borrador.colaboradoresIds}
                onCambio={(colaboradoresIds) => setBorrador((b) => ({ ...b, colaboradoresIds }))}
                textoVacio="Sin asignar"
                anchoMinimo={230}
                ayuda="Opcional: crea una asignación por persona, con la dedicación vacía (exclusiva)."
              />
            )}
            <CampoTexto
              etiqueta="Observaciones"
              multilinea
              anchoTotal
              valor={borrador.observaciones}
              onCambio={(observaciones) => setBorrador((b) => ({ ...b, observaciones }))}
            />
          </div>
          <div className="acciones">
            <button type="button" className="boton-primario" onClick={() => void guardar()} disabled={guardando}>
              {guardando ? 'Guardando...' : borrador.id === null ? 'Dar de alta' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button type="button" className="boton-secundario" onClick={cancelarEdicion}>
                Cancelar edición
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Proyectos ({visibles.length} de {datos.proyectos.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Número, ID HubSpot, nombre, cliente o área" />
          <SelectorUnico
            etiqueta="Área"
            valor={filtroArea}
            opciones={opcionesArea}
            textoVacio="Todas"
            onCambio={setFiltroArea}
          />
          <SelectorUnico
            etiqueta="Estado"
            valor={filtroEstado}
            opciones={[
              { valor: 'curso', etiqueta: 'En curso' },
              { valor: 'pausado', etiqueta: 'Pausado' },
              { valor: 'terminado', etiqueta: 'Terminado' },
            ]}
            textoVacio="Todos"
            onCambio={setFiltroEstado}
          />
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 520 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('numeroPresupuesto', 'N° presupuesto')}
                {encabezado('idHubspot', 'ID HubSpot', { titulo: 'ID HubSpot de la cotización de la que nació el proyecto' })}
                {encabezado('cotizacionOrigen', 'Cotización de origen', { className: 'alinear-izquierda' })}
                {encabezado('nombre', 'Nombre', { className: 'alinear-izquierda' })}
                {encabezado('cliente', 'Cliente', { className: 'alinear-izquierda' })}
                {encabezado('area', 'Área')}
                {encabezado('horasPresupuestadas', 'Horas')}
                {encabezado('fechaInicio', 'Inicio')}
                {encabezado('fechaDeadline', 'Límite')}
                {encabezado('fechaFinReal', 'Fin real')}
                {encabezado('asignaciones', 'Asign.')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((p) => (
                <tr key={p.id}>
                  <td style={{ textAlign: 'left' }}>{p.numeroPresupuesto ?? '—'}</td>
                  <td>{p.cotizacionOrigen?.idHubspot ?? '—'}</td>
                  <td
                    style={{ textAlign: 'left' }}
                    title={
                      p.cotizacionOrigen === null
                        ? 'Este proyecto no nació de una cotización'
                        : `Cotización convertida: ${p.cotizacionOrigen.nombre}${p.cotizacionOrigen.numeroPresupuesto !== null ? ` (N° de presupuesto ${p.cotizacionOrigen.numeroPresupuesto})` : ''}`
                    }
                  >
                    {p.cotizacionOrigen?.nombre ?? '—'}
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    {p.nombre}
                    {p.pausaActiva !== null && (
                      <span
                        className="marca-pausado"
                        title={`Pausado desde el ${formatearFecha(p.pausaActiva.desde)}`}
                      >
                        {' '}
                        Pausado
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: 'left' }}>{p.cliente ?? '—'}</td>
                  <td className="celda-areas">
                    {p.areas.map((a, i) => (
                      <div key={i}>
                        {a.area}
                        {a.subarea ? ` / ${a.subarea}` : ''}
                        {p.areas.length >= 2 ? ` (${formatearNumero(a.horas)} h)` : ''}
                      </div>
                    ))}
                  </td>
                  <td>{formatearNumero(p.horasPresupuestadas)}</td>
                  <td>{formatearFecha(p.fechaInicio)}</td>
                  <td>{formatearFechaOSino(p.fechaDeadline)}</td>
                  <td>{formatearFechaOSino(p.fechaFinReal)}</td>
                  <td>{p.asignaciones}</td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(p)}>
                      Editar
                    </button>
                    {p.fechaFinReal === null && p.pausaActiva === null && (
                      <button type="button" className="boton-fila" onClick={() => pedirPausa(p)}>
                        Pausar
                      </button>
                    )}
                    {p.fechaFinReal === null && p.pausaActiva !== null && (
                      <button type="button" className="boton-fila" onClick={() => pedirReanudacion(p)}>
                        Reanudar
                      </button>
                    )}
                    {p.fechaFinReal === null && (
                      <button type="button" className="boton-fila" onClick={() => pedirCierre(p)}>
                        Cerrar
                      </button>
                    )}
                    <button type="button" className="boton-fila peligro" onClick={() => pedirBorrado(p)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ningún proyecto coincide con el filtro.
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
