/**
 * Pestaña Datos — panel de carga y edición (sección 21).
 *
 * Es el mecanismo principal y cotidiano de carga: reemplaza el uso diario del Excel.
 * Una sub-pestaña por entidad, cada una con su listado filtrable y su formulario.
 */

import { useCallback, useEffect, useState } from 'react';

import { traerTodo, type TodoLosDatos } from './api';
import { useAutoRefresh } from '../useAutoRefresh';
import { PanelAsignaciones } from './PanelAsignaciones';
import { PanelAusencias } from './PanelAusencias';
import { PanelClientes } from './PanelClientes';
import { PanelColaboradores } from './PanelColaboradores';
import { PanelCotizaciones } from './PanelCotizaciones';
import { PanelFeriados } from './PanelFeriados';
import { PanelParametros } from './PanelParametros';
import { PanelProyectos } from './PanelProyectos';
import { Confirmacion, type PedidoConfirmacion } from './primitivos';

type Entidad =
  | 'colaboradores'
  | 'clientes'
  | 'ausencias'
  | 'feriados'
  | 'proyectos'
  | 'asignaciones'
  | 'cotizaciones'
  | 'parametros';

interface Props {
  hoy: string;
  /** Se llama después de cada escritura, para que el resto de la aplicación se refresque. */
  onDatosCambiados: () => void;
  /** Pedido de "editar esta cotización" desde la pestaña de análisis (cambia de token en cada click). */
  pedidoEdicionCotizacion?: { id: string; token: number } | null;
  /** Pedido de "editar este proyecto" desde Detalle por proyecto (cambia de token en cada click). */
  pedidoEdicionProyecto?: { id: string; token: number } | null;
  /** Avisan al padre (App.tsx) que ya se aplico el pedido, para que lo limpie y no se
   *  vuelva a disparar solo si esta pantalla se desmonta y se remonta (a pedido del usuario). */
  onPedidoEdicionCotizacionConsumido?: () => void;
  onPedidoEdicionProyectoConsumido?: () => void;
}

export function VistaDatos({
  hoy,
  onDatosCambiados,
  pedidoEdicionCotizacion,
  pedidoEdicionProyecto,
  onPedidoEdicionCotizacionConsumido,
  onPedidoEdicionProyectoConsumido,
}: Props) {
  const [entidad, setEntidad] = useState<Entidad>('proyectos');
  const [datos, setDatos] = useState<TodoLosDatos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<PedidoConfirmacion | null>(null);

  const cargar = useCallback(async () => {
    try {
      setDatos(await traerTodo());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);
  // Sección 23: refresca solo en segundo plano (nunca pisa un formulario abierto, que
  // vive en un estado separado del "borrador" de cada panel) para poder avisar si
  // alguien más cambió el registro que se está editando en este momento.
  useAutoRefresh(cargar);

  // Depende solo del token, a proposito: dispara la sub-pestaña una vez por pedido,
  // no en cada render (el objeto pedidoEdicionCotizacion cambia de referencia seguido).
  useEffect(() => {
    if (pedidoEdicionCotizacion !== null && pedidoEdicionCotizacion !== undefined) {
      setEntidad('cotizaciones');
    }
  }, [pedidoEdicionCotizacion?.token]);

  useEffect(() => {
    if (pedidoEdicionProyecto !== null && pedidoEdicionProyecto !== undefined) {
      setEntidad('proyectos');
    }
  }, [pedidoEdicionProyecto?.token]);

  const recargar = useCallback(async () => {
    await cargar();
    onDatosCambiados();
  }, [cargar, onDatosCambiados]);

  if (error !== null) {
    return <div className="mensaje error">No se pudieron cargar los datos: {error}</div>;
  }
  if (datos === null) {
    return <div className="cargando">Cargando datos...</div>;
  }

  const entidades: Array<{ id: Entidad; etiqueta: string; cuenta: number }> = [
    { id: 'proyectos', etiqueta: 'Proyectos', cuenta: datos.proyectos.length },
    { id: 'asignaciones', etiqueta: 'Asignaciones', cuenta: datos.asignaciones.length },
    { id: 'cotizaciones', etiqueta: 'Cotizaciones', cuenta: datos.cotizaciones.length },
    { id: 'clientes', etiqueta: 'Clientes', cuenta: datos.clientes.length },
    { id: 'ausencias', etiqueta: 'Ajustes de horas', cuenta: datos.ausencias.length },
    { id: 'feriados', etiqueta: 'Feriados', cuenta: datos.excepciones.length },
    { id: 'colaboradores', etiqueta: 'Colaboradores', cuenta: datos.colaboradores.length },
    { id: 'parametros', etiqueta: 'Parámetros', cuenta: datos.parametros.length },
  ];

  return (
    <>
      <section className="panel">
        <div className="subpestanas">
          {entidades.map((e) => (
            <button
              key={e.id}
              type="button"
              aria-current={entidad === e.id}
              onClick={() => setEntidad(e.id)}
            >
              {e.etiqueta}
              <span className="cuenta">{e.cuenta}</span>
            </button>
          ))}
        </div>
      </section>

      {entidad === 'colaboradores' && (
        <PanelColaboradores datos={datos} hoy={hoy} onRecargar={recargar} onConfirmar={setConfirmacion} />
      )}

      {entidad === 'clientes' && (
        <PanelClientes datos={datos} hoy={hoy} onRecargar={recargar} onConfirmar={setConfirmacion} />
      )}

      {entidad === 'ausencias' && (
        <PanelAusencias datos={datos} hoy={hoy} onRecargar={recargar} onConfirmar={setConfirmacion} />
      )}

      {entidad === 'feriados' && (
        <PanelFeriados datos={datos} onRecargar={recargar} onConfirmar={setConfirmacion} />
      )}

      {entidad === 'proyectos' && (
        <PanelProyectos
          datos={datos}
          hoy={hoy}
          onRecargar={recargar}
          onConfirmar={setConfirmacion}
          pedidoEdicion={pedidoEdicionProyecto}
          onPedidoConsumido={onPedidoEdicionProyectoConsumido}
        />
      )}

      {entidad === 'asignaciones' && (
        <PanelAsignaciones datos={datos} hoy={hoy} onRecargar={recargar} onConfirmar={setConfirmacion} />
      )}

      {entidad === 'cotizaciones' && (
        <PanelCotizaciones
          datos={datos}
          hoy={hoy}
          onRecargar={recargar}
          onConfirmar={setConfirmacion}
          pedidoEdicion={pedidoEdicionCotizacion}
          onPedidoConsumido={onPedidoEdicionCotizacionConsumido}
        />
      )}

      {entidad === 'parametros' && <PanelParametros datos={datos} onRecargar={recargar} />}

      <Confirmacion pedido={confirmacion} onCerrar={() => setConfirmacion(null)} />
    </>
  );
}
