/**
 * Alta y edición de cotizaciones (sección 21). Datos equivalentes a un proyecto, más
 * probabilidad de ingreso y estado. Las asignaciones potenciales (recursos) se cargan
 * desde la pestaña Cotizaciones, junto al resto del análisis (secciones 14 a 17).
 */

import { useEffect, useMemo, useState } from 'react';

import {
  actualizarCotizacion,
  borrarCotizacion,
  crearCotizacion,
  ErrorServidor,
  type CotizacionListada,
  type TodoLosDatos,
} from './api';
import { formatearFecha } from '../formato';
import {
  Buscador,
  CampoFecha,
  CampoNumero,
  CampoSelect,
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
}

interface Borrador {
  id: string | null;
  nombre: string;
  numeroPresupuesto: string;
  cliente: string;
  areaId: string | null;
  subareaId: string | null;
  horasTotales: number | null;
  fechaInicio: string | null;
  fechaDeadline: string | null;
  pesoPrioridad: number | null;
  probabilidadIngreso: number | null;
  estado: string;
  observaciones: string;
  modificadoEn: string | null;
}

function vacio(hoy: string, estadoInicial: string): Borrador {
  return {
    id: null,
    nombre: '',
    numeroPresupuesto: '',
    cliente: '',
    areaId: null,
    subareaId: null,
    horasTotales: null,
    fechaInicio: hoy,
    fechaDeadline: null,
    pesoPrioridad: null,
    probabilidadIngreso: null,
    estado: estadoInicial,
    observaciones: '',
    modificadoEn: null,
  };
}

export function PanelCotizaciones({ datos, hoy, onRecargar, onConfirmar, pedidoEdicion }: Props) {
  const estadoInicial = datos.estadosCotizacion[0]?.nombre ?? 'Borrador';
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy, estadoInicial));
  const [busqueda, setBusqueda] = useState('');
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const opcionesSubarea: Opcion[] = useMemo(() => {
    const area = datos.areas.find((a) => a.id === borrador.areaId);
    return (area?.subareas ?? []).map((s) => ({ valor: s.id, etiqueta: s.nombre }));
  }, [datos.areas, borrador.areaId]);
  const opcionesEstado: Opcion[] = datos.estadosCotizacion.map((e) => ({ valor: e.nombre, etiqueta: e.nombre }));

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
      cliente: c.cliente ?? '',
      areaId: c.areaId,
      subareaId: c.subareaId,
      horasTotales: c.horasTotales,
      fechaInicio: c.fechaInicio,
      fechaDeadline: c.fechaDeadline,
      pesoPrioridad: c.pesoPrioridad,
      probabilidadIngreso: c.probabilidadIngreso,
      estado: c.estado,
      observaciones: c.observaciones ?? '',
      modificadoEn: c.modificadoEn,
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
        cliente: borrador.cliente.trim() === '' ? null : borrador.cliente,
        areaId: borrador.areaId!,
        subareaId: borrador.subareaId,
        horasTotales: borrador.horasTotales!,
        fechaInicio: borrador.fechaInicio!,
        fechaDeadline: borrador.fechaDeadline,
        pesoPrioridad: borrador.pesoPrioridad,
        probabilidadIngreso: borrador.probabilidadIngreso,
        estado: borrador.estado,
        observaciones: borrador.observaciones.trim() === '' ? null : borrador.observaciones,
      };
      if (borrador.id === null) {
        await crearCotizacion(entrada);
        setAvisos([`Cotizacion "${entrada.nombre}" cargada.`]);
      } else {
        await actualizarCotizacion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos(['Cambios guardados.']);
      }
      setBorrador(vacio(hoy, estadoInicial));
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
      mensaje: 'Esta accion no se puede deshacer. Se borran tambien sus asignaciones potenciales.',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarCotizacion(c.id);
          await onRecargar();
          setAvisos([`"${c.nombre}" borrada.`]);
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
            <CampoTexto
              etiqueta="Cliente"
              valor={borrador.cliente}
              onCambio={(cliente) => setBorrador((b) => ({ ...b, cliente }))}
            />
            <CampoSelect
              etiqueta="Area"
              requerido
              valor={borrador.areaId}
              opciones={opcionesArea}
              textoVacio="Elegir area..."
              onCambio={(areaId) => setBorrador((b) => ({ ...b, areaId, subareaId: null }))}
            />
            <CampoSelect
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
            <CampoNumero
              etiqueta="Probabilidad de ingreso (%)"
              valor={borrador.probabilidadIngreso}
              onCambio={(probabilidadIngreso) => setBorrador((b) => ({ ...b, probabilidadIngreso }))}
              minimo={0}
              maximo={100}
              ayuda="Nunca pondera las horas del calculo estandar (seccion 15)."
            />
            <CampoSelect
              etiqueta="Estado"
              requerido
              valor={borrador.estado}
              opciones={opcionesEstado}
              onCambio={(estado) => setBorrador((b) => ({ ...b, estado: estado ?? estadoInicial }))}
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
                onClick={() => setBorrador(vacio(hoy, estadoInicial))}
              >
                Cancelar edicion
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
                {encabezado('nombre', 'Nombre')}
                {encabezado('area', 'Area')}
                {encabezado('horasTotales', 'Horas')}
                {encabezado('fechaInicio', 'Inicio')}
                {encabezado('estado', 'Estado')}
                {encabezado('asignaciones', 'Recursos')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((c) => (
                <tr key={c.id}>
                  <td style={{ textAlign: 'left' }}>{c.numeroPresupuesto ?? '—'}</td>
                  <td style={{ textAlign: 'left' }}>{c.nombre}</td>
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
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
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
