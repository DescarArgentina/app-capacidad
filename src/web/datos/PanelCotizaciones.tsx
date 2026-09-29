/**
 * Alta y edición de cotizaciones (sección 21). Datos equivalentes a un proyecto, más
 * estado. Las asignaciones potenciales (recursos) se cargan desde la pestaña
 * Cotizaciones, junto al resto del análisis (secciones 14 a 17).
 */

import { useEffect, useMemo, useState } from 'react';

import {
  actualizarCotizacion,
  borrarCotizacion,
  crearCotizacion,
  ErrorServidor,
  revertirConversion,
  type CotizacionListada,
  type TodoLosDatos,
} from './api';
import { useRegistrarDeshacer } from '../deshacer';
import { formatearFecha } from '../formato';
import { SelectorUnico } from '../SelectorMultiple';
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
  /** Pedido de "editar esta cotización" desde la pestaña de análisis (cambia de token en cada click). */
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
  areaId: string | null;
  subareaId: string | null;
  horasTotales: number | null;
  fechaInicio: string | null;
  fechaDeadline: string | null;
  pesoPrioridad: number | null;
  estado: string;
  observaciones: string;
  modificadoEn: string | null;
  proyectoConvertidoId: string | null;
}

/** Unica opcion posible al dar de alta: el estado despues es de solo lectura en la
 * tabla (Borrador o Convertida en proyecto, segun el registro) — a pedido del
 * usuario, no se elige a mano. */
const ESTADO_INICIAL = 'Borrador';

function vacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    numeroPresupuesto: '',
    clienteId: null,
    areaId: null,
    subareaId: null,
    horasTotales: null,
    fechaInicio: hoy,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: ESTADO_INICIAL,
    observaciones: '',
    modificadoEn: null,
    proyectoConvertidoId: null,
  };
}

export function PanelCotizaciones({ datos, hoy, onRecargar, onConfirmar, pedidoEdicion, onPedidoConsumido }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const opcionesSubarea: Opcion[] = useMemo(() => {
    const area = datos.areas.find((a) => a.id === borrador.areaId);
    return (area?.subareas ?? []).map((s) => ({ valor: s.id, etiqueta: s.nombre }));
  }, [datos.areas, borrador.areaId]);
  const opcionesCliente: Opcion[] = datos.clientes
    .filter((c) => c.activo)
    .map((c) => ({ valor: c.id, etiqueta: c.nombre }));

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.cotizaciones.find((c) => c.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.cotizaciones, borrador.id, borrador.modificadoEn]);

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.cotizaciones.filter(
      (c) =>
        texto === '' ||
        `${c.numeroPresupuesto ?? ''} ${c.nombre} ${c.cliente ?? ''} ${c.area}`.toLowerCase().includes(texto),
    );
  }, [datos.cotizaciones, busqueda]);

  const { ordenadas, encabezado } = useOrden<CotizacionListada>(visibles, 'fechaInicio');

  const editar = (c: CotizacionListada): void => {
    setBorrador({
      id: c.id,
      nombre: c.nombre,
      numeroPresupuesto: c.numeroPresupuesto ?? '',
      clienteId: c.clienteId,
      areaId: c.areaId,
      subareaId: c.subareaId,
      horasTotales: c.horasTotales,
      fechaInicio: c.fechaInicio,
      fechaDeadline: c.fechaDeadline,
      pesoPrioridad: c.pesoPrioridad,
      estado: c.estado,
      observaciones: c.observaciones ?? '',
      modificadoEn: c.modificadoEn,
      proyectoConvertidoId: c.proyectoConvertidoId,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Depende solo del token, a proposito: aplica el pedido una vez, no en cada render
  // (y solo si la cotizacion pedida ya esta en la lista cargada).
  useEffect(() => {
    if (pedidoEdicion === null || pedidoEdicion === undefined) return;
    const c = datos.cotizaciones.find((x) => x.id === pedidoEdicion.id);
    if (c !== undefined) editar(c);
    onPedidoConsumido?.();
  }, [pedidoEdicion?.token]);

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.nombre.trim() === '') locales.push('El nombre es obligatorio.');
    if (borrador.areaId === null) locales.push('Hay que elegir un area.');
    if (borrador.horasTotales === null || borrador.horasTotales <= 0) {
      locales.push('Las horas totales tienen que ser mayores que cero.');
    }
    if (borrador.fechaInicio === null) locales.push('La fecha de inicio es obligatoria.');
    if (locales.length > 0) {
      setErrores(locales);
      return;
    }

    setGuardando(true);
    setErrores([]);
    setAvisos([]);
    try {
      const entrada = {
        nombre: borrador.nombre,
        numeroPresupuesto: borrador.numeroPresupuesto.trim() === '' ? null : borrador.numeroPresupuesto,
        clienteId: borrador.clienteId,
        areaId: borrador.areaId!,
        subareaId: borrador.subareaId,
        horasTotales: borrador.horasTotales!,
        fechaInicio: borrador.fechaInicio!,
        fechaDeadline: borrador.fechaDeadline,
        pesoPrioridad: borrador.pesoPrioridad,
        estado: borrador.estado,
        observaciones: borrador.observaciones.trim() === '' ? null : borrador.observaciones,
      };
      if (borrador.id === null) {
        const { id } = await crearCotizacion(entrada);
        setAvisos([`Cotizacion "${entrada.nombre}" cargada.`]);
        registrarDeshacer({
          descripcion: `alta de cotización "${entrada.nombre}"`,
          deshacer: async () => {
            await borrarCotizacion(id);
            await onRecargar();
          },
        });
      } else {
        const antes = datos.cotizaciones.find((c) => c.id === borrador.id);
        await actualizarCotizacion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos(['Cambios guardados.']);
        if (antes !== undefined) {
          const idEditada = borrador.id;
          registrarDeshacer({
            descripcion: `edición de cotización "${antes.nombre}"`,
            deshacer: async () => {
              await actualizarCotizacion(idEditada, {
                nombre: antes.nombre,
                numeroPresupuesto: antes.numeroPresupuesto,
                clienteId: antes.clienteId,
                areaId: antes.areaId,
                subareaId: antes.subareaId,
                horasTotales: antes.horasTotales,
                fechaInicio: antes.fechaInicio,
                fechaDeadline: antes.fechaDeadline,
                pesoPrioridad: antes.pesoPrioridad,
                estado: antes.estado,
                observaciones: antes.observaciones,
              });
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

  const pedirBorrado = (c: CotizacionListada): void => {
    if (c.proyectoConvertidoId !== null) {
      onConfirmar({
        titulo: 'No se puede borrar',
        mensaje: `"${c.nombre}" ya fue convertida en proyecto y se conserva como historial (seccion 13).`,
        textoConfirmar: 'Entendido',
        alConfirmar: () => {},
      });
      return;
    }
    onConfirmar({
      titulo: `Borrar "${c.nombre}"`,
      mensaje: 'Se borran tambien sus asignaciones potenciales (esas no se recuperan al deshacer).',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarCotizacion(c.id);
          await onRecargar();
          setAvisos([`"${c.nombre}" borrada.`]);
          registrarDeshacer({
            descripcion: `borrado de cotización "${c.nombre}"`,
            deshacer: async () => {
              await crearCotizacion({
                nombre: c.nombre,
                numeroPresupuesto: c.numeroPresupuesto,
                clienteId: c.clienteId,
                areaId: c.areaId,
                subareaId: c.subareaId,
                horasTotales: c.horasTotales,
                fechaInicio: c.fechaInicio,
                fechaDeadline: c.fechaDeadline,
                pesoPrioridad: c.pesoPrioridad,
                estado: c.estado,
                observaciones: c.observaciones,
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

  const pedirRevertirConversion = (c: Borrador): void => {
    onConfirmar({
      titulo: `Revertir la conversion de "${c.nombre}"`,
      mensaje:
        'Se borra el proyecto que se creo al convertir (y sus asignaciones confirmadas), y la cotizacion ' +
        'vuelve a quedar en Borrador. Esta accion no tiene deshacer.',
      detalle:
        'Si el proyecto ya tiene mas asignaciones, seguimiento de avance, una pausa, o ya esta cerrado, ' +
        'el servidor va a rechazar la reversion para no perder ese trabajo.',
      textoConfirmar: 'Revertir conversion',
      alConfirmar: async () => {
        try {
          await revertirConversion(c.id!);
          setAvisos([`Se revirtio la conversion de "${c.nombre}": vuelve a ser una cotizacion en Borrador.`]);
          setBorrador(vacio(hoy));
          await onRecargar();
        } catch (e) {
          const error = e as ErrorServidor;
          setErrores(error.errores.length > 0 ? error.errores : [error.message]);
        }
      },
    });
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nueva cotizacion' : `Editando: ${borrador.nombre}`}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta cotización mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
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
              etiqueta="Numero de presupuesto"
              valor={borrador.numeroPresupuesto}
              onCambio={(numeroPresupuesto) => setBorrador((b) => ({ ...b, numeroPresupuesto }))}
              ayuda="Opcional: normalmente todavia no tiene, se puede completar mas adelante."
            />
            <SelectorUnico
              etiqueta="Cliente"
              valor={borrador.clienteId}
              opciones={opcionesCliente}
              textoVacio="Sin cliente"
              onCambio={(clienteId) => setBorrador((b) => ({ ...b, clienteId }))}
            />
            <SelectorUnico
              etiqueta="Area"
              requerido
              valor={borrador.areaId}
              opciones={opcionesArea}
              textoVacio="Elegir area..."
              onCambio={(areaId) => setBorrador((b) => ({ ...b, areaId, subareaId: null }))}
            />
            <SelectorUnico
              etiqueta="Subarea"
              valor={borrador.subareaId}
              opciones={opcionesSubarea}
              textoVacio="Sin subarea"
              onCambio={(subareaId) => setBorrador((b) => ({ ...b, subareaId }))}
            />
            <CampoNumero
              etiqueta="Horas totales (potenciales)"
              requerido
              minimo={0}
              valor={borrador.horasTotales}
              onCambio={(horasTotales) => setBorrador((b) => ({ ...b, horasTotales }))}
            />
            <CampoNumero
              etiqueta="Peso de prioridad"
              valor={borrador.pesoPrioridad}
              onCambio={(pesoPrioridad) => setBorrador((b) => ({ ...b, pesoPrioridad }))}
              minimo={0}
            />
            <CampoFecha
              etiqueta="Fecha de inicio estimada"
              requerido
              valor={borrador.fechaInicio}
              onCambio={(fechaInicio) => setBorrador((b) => ({ ...b, fechaInicio }))}
            />
            <CampoFecha
              etiqueta="Fecha limite del cliente"
              valor={borrador.fechaDeadline}
              onCambio={(fechaDeadline) => setBorrador((b) => ({ ...b, fechaDeadline }))}
            />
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
              {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar cotizacion' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button
                type="button"
                className="boton-secundario"
                onClick={() => setBorrador(vacio(hoy))}
              >
                Cancelar edicion
              </button>
            )}
            {borrador.id !== null && borrador.proyectoConvertidoId !== null && (
              <button
                type="button"
                className="boton-peligro"
                onClick={() => pedirRevertirConversion(borrador)}
                title="Borra el proyecto creado al convertir y vuelve esta cotizacion a Borrador."
              >
                Revertir conversion
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Cotizaciones ({visibles.length} de {datos.cotizaciones.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Numero, nombre, cliente o area" />
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('numeroPresupuesto', 'N° presupuesto')}
                {encabezado('nombre', 'Nombre', { className: 'alinear-izquierda' })}
                {encabezado('cliente', 'Cliente', { className: 'alinear-izquierda' })}
                {encabezado('area', 'Area')}
                {encabezado('horasTotales', 'Horas')}
                {encabezado('fechaInicio', 'Inicio')}
                {encabezado('estado', 'Estado', {
                  titulo: 'Solo lectura: Borrador, o Convertida en proyecto despues de convertirla.',
                })}
                {encabezado('asignaciones', 'Recursos')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((c) => (
                <tr key={c.id}>
                  <td style={{ textAlign: 'left' }}>{c.numeroPresupuesto ?? '—'}</td>
                  <td style={{ textAlign: 'left' }}>{c.nombre}</td>
                  <td style={{ textAlign: 'left' }}>{c.cliente ?? '—'}</td>
                  <td>{c.area}{c.subarea ? ` / ${c.subarea}` : ''}</td>
                  <td>{c.horasTotales}</td>
                  <td>{formatearFecha(c.fechaInicio)}</td>
                  <td>{c.estado}</td>
                  <td>{c.asignaciones}</td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(c)}>
                      Editar
                    </button>
                    <button type="button" className="boton-fila peligro" onClick={() => pedirBorrado(c)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ninguna cotizacion coincide con el filtro.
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
