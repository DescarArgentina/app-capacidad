/**
 * Alta y edición de cotizaciones (sección 21). Datos equivalentes a un proyecto, más
 * estado (Activo / Inactivo; "Proyecto en curso" lo pone solo la conversión). Las asignaciones potenciales (recursos) se cargan desde la pestaña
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
import { useAlDeshacer, useIdsRecreados, useRegistrarDeshacer } from '../deshacer';
import { formatearFecha, formatearNumero } from '../formato';
import {
  datosDeAreasParaEnviar,
  EditorDeAreas,
  FILA_DE_AREA_VACIA,
  validarFilasDeAreas,
  type FilaDeArea,
} from './EditorDeAreas';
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
  /** Una sola fila = cotizacion comun; dos o mas = cada area con sus horas. */
  areas: FilaDeArea[];
  horasTotales: number | null;
  fechaInicio: string | null;
  fechaDeadline: string | null;
  pesoPrioridad: number | null;
  estado: string;
  observaciones: string;
  idHubspot: string;
  fechaCotizada: string | null;
  modificadoEn: string | null;
  proyectoConvertidoId: string | null;
}

const ESTADO_INICIAL = 'Activo';
/** Lo asigna solo la conversion a proyecto: no se elige a mano. */
const ESTADO_PROYECTO_EN_CURSO = 'Proyecto en curso';

function vacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    numeroPresupuesto: '',
    clienteId: null,
    areas: [{ ...FILA_DE_AREA_VACIA }],
    horasTotales: null,
    fechaInicio: hoy,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: ESTADO_INICIAL,
    observaciones: '',
    idHubspot: '',
    fechaCotizada: null,
    modificadoEn: null,
    proyectoConvertidoId: null,
  };
}

/** Las areas de una cotizacion listada, como las pide el servidor (vacio si tiene una sola). */
function areasParaEnviar(c: CotizacionListada): Array<{ areaId: string; subareaId: string | null; horas: number }> {
  return c.areas.length >= 2 ? c.areas.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas })) : [];
}

export function PanelCotizaciones({ datos, hoy, onRecargar, onConfirmar, pedidoEdicion, onPedidoConsumido }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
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

  const opcionesCliente: Opcion[] = datos.clientes
    .filter((c) => c.activo)
    .map((c) => ({ valor: c.id, etiqueta: c.nombre }));

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.cotizaciones.find((c) => c.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.cotizaciones, borrador.id, borrador.modificadoEn]);

  const opcionesEstadoFormulario: Opcion[] = datos.estadosCotizacion
    .filter((e) => e.nombre !== ESTADO_PROYECTO_EN_CURSO)
    .map((e) => ({ valor: e.nombre, etiqueta: e.nombre }));
  const opcionesEstadoFiltro: Opcion[] = datos.estadosCotizacion.map((e) => ({ valor: e.nombre, etiqueta: e.nombre }));
  const estaConvertida = borrador.proyectoConvertidoId !== null;

  // ID de HubSpot: coincidencias con otras cotizaciones mientras se tipea (el ID es unico).
  const coincidenciasHubspot = useMemo(() => {
    const tipeado = borrador.idHubspot.trim();
    if (tipeado === '') return [];
    return datos.cotizaciones
      .filter((c) => c.id !== borrador.id && c.idHubspot !== null && c.idHubspot.startsWith(tipeado))
      .slice(0, 5);
  }, [datos.cotizaciones, borrador.idHubspot, borrador.id]);
  const hubspotRepetido = coincidenciasHubspot.find((c) => c.idHubspot === borrador.idHubspot.trim());

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.cotizaciones.filter((c) => {
      if (filtroEstado !== null && c.estado !== filtroEstado) return false;
      if (texto === '') return true;
      const campos = [
        c.numeroPresupuesto,
        c.idHubspot,
        c.nombre,
        c.cliente,
        ...c.areas.flatMap((a) => [a.area, a.subarea]),
        c.estado,
        c.observaciones,
      ];
      return campos.join(' ').toLowerCase().includes(texto);
    });
  }, [datos.cotizaciones, busqueda, filtroEstado]);

  const { ordenadas, encabezado } = useOrden<CotizacionListada>(visibles, 'fechaInicio');

  const editar = (c: CotizacionListada): void => {
    setBorrador({
      id: c.id,
      nombre: c.nombre,
      numeroPresupuesto: c.numeroPresupuesto ?? '',
      clienteId: c.clienteId,
      areas:
        c.areas.length >= 2
          ? c.areas.map((a) => ({ areaId: a.areaId, subareaId: a.subareaId, horas: a.horas }))
          : [{ areaId: c.areaId, subareaId: c.subareaId, horas: null }],
      horasTotales: c.horasTotales,
      fechaInicio: c.fechaInicio,
      fechaDeadline: c.fechaDeadline,
      pesoPrioridad: c.pesoPrioridad,
      estado: c.estado,
      observaciones: c.observaciones ?? '',
      idHubspot: c.idHubspot ?? '',
      fechaCotizada: c.fechaCotizada,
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
    locales.push(...validarFilasDeAreas(datos.areas, borrador.areas, borrador.horasTotales));
    if (borrador.horasTotales === null || borrador.horasTotales <= 0) {
      locales.push('Las horas totales tienen que ser mayores que cero.');
    }
    if (borrador.fechaInicio === null) locales.push('La fecha de inicio es obligatoria.');
    if (borrador.idHubspot.trim() !== '' && !/^\d+$/.test(borrador.idHubspot.trim())) {
      locales.push('El ID de HubSpot tiene que ser un número.');
    }
    if (hubspotRepetido !== undefined) {
      locales.push(`El ID de HubSpot ${borrador.idHubspot.trim()} ya está cargado en "${hubspotRepetido.nombre}".`);
    }
    if (locales.length > 0) {
      setAvisos([]);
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
        ...datosDeAreasParaEnviar(borrador.areas),
        horasTotales: borrador.horasTotales!,
        fechaInicio: borrador.fechaInicio!,
        fechaDeadline: borrador.fechaDeadline,
        pesoPrioridad: borrador.pesoPrioridad,
        estado: borrador.estado,
        observaciones: borrador.observaciones.trim() === '' ? null : borrador.observaciones,
        idHubspot: borrador.idHubspot.trim() === '' ? null : borrador.idHubspot.trim(),
        fechaCotizada: borrador.fechaCotizada,
      };
      if (borrador.id === null) {
        const { id } = await crearCotizacion(entrada);
        setAvisos([`Cotización "${entrada.nombre}" cargada.`]);
        registrarDeshacer({
          descripcion: `alta de cotización "${entrada.nombre}"`,
          deshacer: async () => {
            await borrarCotizacion(ids.actual(id));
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
              await actualizarCotizacion(ids.actual(idEditada), {
                nombre: antes.nombre,
                numeroPresupuesto: antes.numeroPresupuesto,
                clienteId: antes.clienteId,
                areaId: antes.areaId,
                subareaId: antes.subareaId,
                areas: areasParaEnviar(antes),
                horasTotales: antes.horasTotales,
                fechaInicio: antes.fechaInicio,
                fechaDeadline: antes.fechaDeadline,
                pesoPrioridad: antes.pesoPrioridad,
                estado: antes.estado,
                observaciones: antes.observaciones,
                idHubspot: antes.idHubspot,
                fechaCotizada: antes.fechaCotizada,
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
    onConfirmar({
      titulo: `Borrar "${c.nombre}"`,
      mensaje: 'Se borran también sus asignaciones potenciales (esas no se recuperan al deshacer).',
      textoConfirmar: 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarCotizacion(c.id);
        setErrores([]);
        await onRecargar();
        setAvisos([`"${c.nombre}" borrada.`]);
        registrarDeshacer({
          descripcion: `borrado de cotización "${c.nombre}"`,
          deshacer: async () => {
            // Vuelve con un id nuevo: lo que se haya anotado para deshacer con el id viejo apunta al nuevo.
            const { id: idNuevo } = await crearCotizacion({
              nombre: c.nombre,
              numeroPresupuesto: c.numeroPresupuesto,
              clienteId: c.clienteId,
              areaId: c.areaId,
              subareaId: c.subareaId,
              areas: areasParaEnviar(c),
              horasTotales: c.horasTotales,
              fechaInicio: c.fechaInicio,
              fechaDeadline: c.fechaDeadline,
              pesoPrioridad: c.pesoPrioridad,
              estado: c.estado,
              observaciones: c.observaciones,
              idHubspot: c.idHubspot,
              fechaCotizada: c.fechaCotizada,
            });
            ids.reemplazar(c.id, idNuevo);
            await onRecargar();
          },
        });
      },
    });
  };

  const pedirRevertirConversion = (c: Borrador): void => {
    onConfirmar({
      titulo: `Revertir la conversión de "${c.nombre}"`,
      mensaje:
        'Se borra el proyecto que se creó al convertir (y sus asignaciones confirmadas), y la cotización ' +
        'vuelve a quedar Activa. Esta acción no tiene deshacer.',
      detalle:
        'Si el proyecto ya tiene más asignaciones, seguimiento de avance, una pausa, o ya está cerrado, ' +
        'no se va a poder revertir la conversión, para no perder ese trabajo.',
      textoConfirmar: 'Revertir conversión',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await revertirConversion(c.id!);
        setErrores([]);
        setAvisos([`Se revirtió la conversión de "${c.nombre}": vuelve a ser una cotización Activa.`]);
        setBorrador(vacio(hoy));
        await onRecargar();
      },
    });
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nueva cotización' : `Editando: ${borrador.nombre}`}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta cotización mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />
          {estaConvertida && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Esta cotización ya fue convertida en proyecto: queda como historial y no se puede editar como
              cotización. Si hace falta, se puede revertir la conversión.
            </div>
          )}
          <fieldset disabled={estaConvertida} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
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
              ayuda="Opcional: normalmente todavía no tiene, se puede completar más adelante."
            />
            <div className="campo">
              <label htmlFor="cot-id-hubspot">ID HubSpot</label>
              <input
                id="cot-id-hubspot"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={borrador.idHubspot}
                onChange={(e) => {
                  const soloDigitos = e.target.value.replace(/\D/g, '');
                  setBorrador((b) => ({ ...b, idHubspot: soloDigitos }));
                }}
              />
              {hubspotRepetido !== undefined ? (
                <span className="ayuda-campo" style={{ color: 'var(--alerta)', fontWeight: 600 }}>
                  Ya está cargado en "{hubspotRepetido.nombre}": no se puede repetir.
                </span>
              ) : coincidenciasHubspot.length > 0 ? (
                <span className="ayuda-campo">
                  Ya existen: {coincidenciasHubspot.map((c) => `${c.idHubspot} (${c.nombre})`).join(', ')}
                </span>
              ) : (
                <span className="ayuda-campo">Opcional. Solo números; no puede repetirse entre cotizaciones.</span>
              )}
            </div>
            <SelectorUnico
              etiqueta="Estado"
              requerido
              valor={borrador.estado}
              opciones={estaConvertida ? opcionesEstadoFiltro : opcionesEstadoFormulario}
              textoVacio="Elegir estado..."
              onCambio={(estado) => setBorrador((b) => ({ ...b, estado: estado ?? ESTADO_INICIAL }))}
            />
            <SelectorUnico
              etiqueta="Cliente"
              valor={borrador.clienteId}
              opciones={opcionesCliente}
              textoVacio="Sin cliente"
              onCambio={(clienteId) => setBorrador((b) => ({ ...b, clienteId }))}
            />
            <CampoNumero
              etiqueta="Horas totales (potenciales)"
              requerido
              minimo={0}
              valor={borrador.horasTotales}
              onCambio={(horasTotales) => setBorrador((b) => ({ ...b, horasTotales }))}
              ayuda={borrador.areas.length >= 2 ? 'Total de la cotización: se reparte entre las áreas.' : undefined}
            />
            <EditorDeAreas
              catalogo={datos.areas}
              filas={borrador.areas}
              onCambio={(areas) => setBorrador((b) => ({ ...b, areas }))}
              horasTotales={borrador.horasTotales}
              etiquetaTotal="horas totales de la cotización"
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
              etiqueta="Fecha límite del cliente"
              valor={borrador.fechaDeadline}
              onCambio={(fechaDeadline) => setBorrador((b) => ({ ...b, fechaDeadline }))}
            />
            <CampoFecha
              etiqueta="Fecha cotizada"
              valor={borrador.fechaCotizada}
              onCambio={(fechaCotizada) => setBorrador((b) => ({ ...b, fechaCotizada }))}
              ayuda="Solo registro: no se usa en ningún cálculo."
            />
            <CampoTexto
              etiqueta="Observaciones"
              multilinea
              anchoTotal
              valor={borrador.observaciones}
              onCambio={(observaciones) => setBorrador((b) => ({ ...b, observaciones }))}
            />
          </div>
          </fieldset>
          <div className="acciones">
            {!estaConvertida && (
              <button type="button" className="boton-primario" onClick={() => void guardar()} disabled={guardando}>
                {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar cotización' : 'Guardar cambios'}
              </button>
            )}
            {borrador.id !== null && (
              <button
                type="button"
                className="boton-secundario"
                onClick={cancelarEdicion}
              >
                Cancelar edición
              </button>
            )}
            {borrador.id !== null && borrador.proyectoConvertidoId !== null && (
              <button
                type="button"
                className="boton-peligro"
                onClick={() => pedirRevertirConversion(borrador)}
                title="Borra el proyecto creado al convertir y vuelve esta cotización a Activa."
              >
                Revertir conversión
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Cotizaciones ({visibles.length} de {datos.cotizaciones.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador
            valor={busqueda}
            onCambio={setBusqueda}
            marcador="Nombre, cliente, área, subárea, ID HubSpot, número..."
          />
          <SelectorUnico
            etiqueta="Estado"
            valor={filtroEstado}
            opciones={opcionesEstadoFiltro}
            textoVacio="Todos"
            onCambio={setFiltroEstado}
          />
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('numeroPresupuesto', 'N° presupuesto')}
                {encabezado('idHubspot', 'ID HubSpot')}
                {encabezado('nombre', 'Nombre', { className: 'alinear-izquierda' })}
                {encabezado('cliente', 'Cliente', { className: 'alinear-izquierda' })}
                {encabezado('area', 'Área')}
                {encabezado('horasTotales', 'Horas')}
                {encabezado('fechaInicio', 'Inicio')}
                {encabezado('fechaCotizada', 'Fecha cotizada')}
                {encabezado('estado', 'Estado', {
                  titulo: 'Activo / Inactivo se elige al editar. "Proyecto en curso" lo pone solo la conversión.',
                })}
                {encabezado('asignaciones', 'Recursos')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((c) => (
                <tr key={c.id}>
                  <td style={{ textAlign: 'left' }}>{c.numeroPresupuesto ?? '—'}</td>
                  <td>{c.idHubspot ?? '—'}</td>
                  <td style={{ textAlign: 'left' }}>{c.nombre}</td>
                  <td style={{ textAlign: 'left' }}>{c.cliente ?? '—'}</td>
                  <td className="celda-areas">
                    {c.areas.map((a, i) => (
                      <div key={i}>
                        {a.area}
                        {a.subarea ? ` / ${a.subarea}` : ''}
                        {c.areas.length >= 2 ? ` (${formatearNumero(a.horas)} h)` : ''}
                      </div>
                    ))}
                  </td>
                  <td>{formatearNumero(c.horasTotales)}</td>
                  <td>{formatearFecha(c.fechaInicio)}</td>
                  <td>{c.fechaCotizada === null ? '—' : formatearFecha(c.fechaCotizada)}</td>
                  <td>{c.estado}</td>
                  <td>{c.asignaciones}</td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(c)}>
                      {c.proyectoConvertidoId === null ? 'Editar' : 'Ver'}
                    </button>
                    {/* Una cotizacion ya convertida se conserva como historial: no se puede borrar. */}
                    {c.proyectoConvertidoId === null && (
                      <button type="button" className="boton-fila peligro" onClick={() => pedirBorrado(c)}>
                        Borrar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ninguna cotización coincide con el filtro.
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
