/** Alta, edición y baja lógica de clientes (sección 21), mismo patrón que Colaboradores. */

import { useMemo, useState } from 'react';

import {
  actualizarCliente,
  crearCliente,
  darDeBajaCliente,
  ErrorServidor,
  reactivarCliente,
  type ClienteListado,
  type TodoLosDatos,
} from './api';
import { useAlDeshacer, useRegistrarDeshacer } from '../deshacer';
import { cantidadConNombre, formatearFecha, formatearFechaOSino } from '../formato';
import { SelectorUnico } from '../SelectorMultiple';
import { Buscador, CampoFecha, CampoTexto, Mensajes, useOrden, type PedidoConfirmacion } from './primitivos';

interface Props {
  datos: TodoLosDatos;
  hoy: string;
  onRecargar: () => Promise<void>;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
}

interface Borrador {
  id: string | null;
  nombre: string;
  fechaAlta: string | null;
  fechaBaja: string | null;
  modificadoEn: string | null;
}

function borradorVacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    fechaAlta: hoy,
    fechaBaja: null,
    modificadoEn: null,
  };
}

export function PanelClientes({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [borrador, setBorrador] = useState<Borrador>(() => borradorVacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<string | null>('activos');
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  // Los mensajes de lo que se acaba de deshacer ya no valen.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.clientes.find((c) => c.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.clientes, borrador.id, borrador.modificadoEn]);

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.clientes.filter((c) => {
      if (filtroEstado === 'activos' && !c.activo) return false;
      if (filtroEstado === 'inactivos' && c.activo) return false;
      if (texto !== '' && !c.nombre.toLowerCase().includes(texto)) return false;
      return true;
    });
  }, [datos.clientes, busqueda, filtroEstado]);

  const { ordenadas, encabezado } = useOrden<ClienteListado>(visibles, 'nombre');

  const editar = (c: ClienteListado): void => {
    setBorrador({
      id: c.id,
      nombre: c.nombre,
      fechaAlta: c.fechaAlta,
      fechaBaja: c.fechaBaja,
      modificadoEn: c.modificadoEn,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.nombre.trim() === '') locales.push('El nombre es obligatorio.');
    if (borrador.fechaAlta === null) locales.push('La fecha de alta es obligatoria.');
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
        fechaAlta: borrador.fechaAlta!,
        fechaBaja: borrador.fechaBaja,
      };
      if (borrador.id === null) {
        await crearCliente(entrada);
        setAvisos([`Se dio de alta a ${entrada.nombre}.`]);
        // Sin deshacer: no existe un borrado fisico de clientes (solo baja logica).
      } else {
        const antes = datos.clientes.find((c) => c.id === borrador.id);
        await actualizarCliente(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos([`Se guardaron los cambios de ${entrada.nombre}.`]);
        if (antes !== undefined) {
          const idEditado = borrador.id;
          registrarDeshacer({
            descripcion: `edición de cliente "${antes.nombre}"`,
            deshacer: async () => {
              await actualizarCliente(idEditado, {
                nombre: antes.nombre,
                fechaAlta: antes.fechaAlta,
                fechaBaja: antes.fechaBaja,
              });
              await onRecargar();
            },
          });
        }
      }
      setBorrador(borradorVacio(hoy));
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const pedirBaja = (c: ClienteListado): void => {
    onConfirmar({
      titulo: `Dar de baja a ${c.nombre}`,
      mensaje: `El registro NO se borra: se conserva junto con ${cantidadConNombre(c.proyectos, 'proyecto', 'proyectos')} y ${cantidadConNombre(c.cotizaciones, 'cotizacion', 'cotizaciones')}.`,
      detalle: 'Un cliente con baja deja de aparecer para elegir en proyectos y cotizaciones nuevos.',
      textoConfirmar: 'Dar de baja',
      campoFecha: { etiqueta: 'Fecha de baja', valorInicial: hoy },
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async (fechaBaja) => {
        await darDeBajaCliente(c.id, fechaBaja!);
        setErrores([]);
        await onRecargar();
        setAvisos([`${c.nombre} quedó con fecha de baja ${formatearFecha(fechaBaja!)}.`]);
        registrarDeshacer({
          descripcion: `baja de "${c.nombre}"`,
          deshacer: async () => {
            await reactivarCliente(c.id);
            await onRecargar();
          },
        });
      },
    });
  };

  const reactivar = async (c: ClienteListado): Promise<void> => {
    setErrores([]);
    try {
      const fechaBajaAnterior = c.fechaBaja;
      await reactivarCliente(c.id);
      await onRecargar();
      setAvisos([`Se quitó la fecha de baja de ${c.nombre}.`]);
      if (fechaBajaAnterior !== null) {
        registrarDeshacer({
          descripcion: `reactivacion de "${c.nombre}"`,
          deshacer: async () => {
            await darDeBajaCliente(c.id, fechaBajaAnterior);
            await onRecargar();
          },
        });
      }
    } catch (e) {
      // La lista queda lejos del formulario donde se ven los errores: se sube la pantalla.
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nuevo cliente' : `Editando: ${borrador.nombre}`}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó este cliente mientras lo editabas. Si guardás ahora, el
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
            <CampoFecha
              etiqueta="Fecha de alta"
              requerido
              valor={borrador.fechaAlta}
              onCambio={(fechaAlta) => setBorrador((b) => ({ ...b, fechaAlta }))}
            />
            <CampoFecha
              etiqueta="Fecha de baja"
              valor={borrador.fechaBaja}
              onCambio={(fechaBaja) => setBorrador((b) => ({ ...b, fechaBaja }))}
              ayuda="Vacío = sigue activo."
            />
          </div>

          <div className="acciones">
            <button type="button" className="boton-primario" onClick={() => void guardar()} disabled={guardando}>
              {guardando ? 'Guardando...' : borrador.id === null ? 'Dar de alta' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button
                type="button"
                className="boton-secundario"
                onClick={() => {
                  setBorrador(borradorVacio(hoy));
                  setErrores([]);
                  setAvisos([]);
                }}
              >
                Cancelar edición
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Clientes ({visibles.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Nombre" />
          <SelectorUnico
            etiqueta="Estado"
            valor={filtroEstado}
            opciones={[
              { valor: 'activos', etiqueta: 'Solo activos' },
              { valor: 'inactivos', etiqueta: 'Solo con baja' },
            ]}
            textoVacio="Todos"
            onCambio={setFiltroEstado}
          />
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 520 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('nombre', 'Nombre')}
                {encabezado('fechaAlta', 'Alta')}
                {encabezado('fechaBaja', 'Baja')}
                {encabezado('proyectos', 'Proyectos')}
                {encabezado('cotizaciones', 'Cotizaciones')}
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((c) => (
                <tr key={c.id}>
                  <td style={{ textAlign: 'left' }}>{c.nombre}</td>
                  <td>{formatearFecha(c.fechaAlta)}</td>
                  <td>{formatearFechaOSino(c.fechaBaja)}</td>
                  <td>{c.proyectos}</td>
                  <td>{c.cotizaciones}</td>
                  <td>
                    <span className={c.activo ? 'marca-estado activo' : 'marca-estado inactivo'}>
                      {c.activo ? 'Activo' : 'Con baja'}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(c)}>
                      Editar
                    </button>
                    {c.activo ? (
                      <button type="button" className="boton-fila peligro" onClick={() => pedirBaja(c)}>
                        Dar de baja
                      </button>
                    ) : (
                      <button type="button" className="boton-fila" onClick={() => void reactivar(c)}>
                        Reactivar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ningún cliente coincide con el filtro.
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
