/** Alta y edición de feriados / excepciones semanales (sección 21). Aplican a todos los colaboradores activos. */

import { useMemo, useState } from 'react';

import {
  actualizarExcepcion,
  borrarExcepcion,
  crearExcepcion,
  ErrorServidor,
  type ExcepcionListada,
  type TodoLosDatos,
} from './api';
import { useAlDeshacer, useIdsRecreados, useRegistrarDeshacer } from '../deshacer';
import { formatearFecha, formatearNumero } from '../formato';
import { CampoFecha, CampoNumero, CampoTexto, Mensajes, useOrden, type PedidoConfirmacion } from './primitivos';

interface Props {
  datos: TodoLosDatos;
  onRecargar: () => Promise<void>;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
}

interface Borrador {
  id: string | null;
  fecha: string | null;
  motivo: string;
  horasADescontar: number | null;
  modificadoEn: string | null;
}

const VACIO: Borrador = { id: null, fecha: null, motivo: '', horasADescontar: 9, modificadoEn: null };

export function PanelFeriados({ datos, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const [borrador, setBorrador] = useState<Borrador>(VACIO);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  // "Feriado cargado." describe algo que, tras Ctrl+Z, ya no es cierto.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });

  const { ordenadas, encabezado } = useOrden<ExcepcionListada>(datos.excepciones, 'semana');

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.excepciones.find((e) => e.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.excepciones, borrador.id, borrador.modificadoEn]);

  const cancelarEdicion = (): void => {
    setBorrador(VACIO);
    setErrores([]);
    setAvisos([]);
  };

  const editar = (e: ExcepcionListada): void => {
    setBorrador({
      id: e.id,
      fecha: e.semana,
      motivo: e.motivo,
      horasADescontar: e.horasADescontar,
      modificadoEn: e.modificadoEn,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.fecha === null) locales.push('La fecha es obligatoria.');
    if (borrador.motivo.trim() === '') locales.push('El motivo es obligatorio.');
    if (borrador.horasADescontar === null || borrador.horasADescontar <= 0) {
      locales.push('Las horas a descontar tienen que ser mayores que cero.');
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
        fecha: borrador.fecha!,
        motivo: borrador.motivo,
        horasADescontar: borrador.horasADescontar!,
      };
      if (borrador.id === null) {
        const { id } = await crearExcepcion(entrada);
        setAvisos(['Feriado cargado. Se aplica a todos los colaboradores activos esa semana.']);
        registrarDeshacer({
          descripcion: `alta de feriado "${entrada.motivo}"`,
          deshacer: async () => {
            await borrarExcepcion(ids.actual(id));
            await onRecargar();
          },
        });
      } else {
        const antes = datos.excepciones.find((e) => e.id === borrador.id);
        await actualizarExcepcion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos(['Feriado actualizado.']);
        if (antes !== undefined) {
          const idEditado = borrador.id;
          registrarDeshacer({
            descripcion: `edición de feriado "${antes.motivo}"`,
            deshacer: async () => {
              await actualizarExcepcion(ids.actual(idEditado), {
                fecha: antes.semana,
                motivo: antes.motivo,
                horasADescontar: antes.horasADescontar,
              });
              await onRecargar();
            },
          });
        }
      }
      setBorrador(VACIO);
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const pedirBorrado = (e: ExcepcionListada): void => {
    onConfirmar({
      titulo: `Borrar "${e.motivo}"`,
      mensaje: `Se va a borrar el feriado de la semana ${formatearFecha(e.semana)} (${formatearNumero(e.horasADescontar)} h a descontar).`,
      textoConfirmar: 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarExcepcion(e.id);
        setErrores([]);
        await onRecargar();
        setAvisos(['Feriado borrado.']);
        registrarDeshacer({
          descripcion: `borrado de feriado "${e.motivo}"`,
          deshacer: async () => {
            // Vuelve con un id nuevo: lo que se haya anotado para deshacer con el id viejo apunta al nuevo.
            const { id: idNuevo } = await crearExcepcion({
              fecha: e.semana,
              motivo: e.motivo,
              horasADescontar: e.horasADescontar,
            });
            ids.reemplazar(e.id, idNuevo);
            await onRecargar();
          },
        });
      },
    });
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nuevo feriado / excepción semanal' : 'Editando feriado'}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó este feriado mientras lo editabas. Si guardás ahora, el cambio
              no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />
          <div className="formulario">
            <CampoFecha
              etiqueta="Semana"
              requerido
              valor={borrador.fecha}
              onCambio={(fecha) => setBorrador((b) => ({ ...b, fecha }))}
              ayuda="Cualquier día de esa semana afectada."
            />
            <CampoTexto
              etiqueta="Motivo"
              requerido
              valor={borrador.motivo}
              onCambio={(motivo) => setBorrador((b) => ({ ...b, motivo }))}
              ayuda='Ej.: "Feriado 25 de Mayo"'
            />
            <CampoNumero
              etiqueta="Horas a descontar"
              requerido
              minimo={0}
              valor={borrador.horasADescontar}
              onCambio={(horasADescontar) => setBorrador((b) => ({ ...b, horasADescontar }))}
              ayuda="En la jornada estándar. Se escala por la jornada de cada persona."
            />
          </div>
          <div className="acciones">
            <button type="button" className="boton-primario" onClick={() => void guardar()} disabled={guardando}>
              {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar feriado' : 'Guardar cambios'}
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
        <h2>Feriados y excepciones ({datos.excepciones.length})</h2>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('semana', 'Semana')}
                {encabezado('motivo', 'Motivo', { className: 'alinear-izquierda' })}
                {encabezado('horasADescontar', 'Horas a descontar')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((e) => (
                <tr key={e.id}>
                  <td>{formatearFecha(e.semana)}</td>
                  <td style={{ textAlign: 'left' }}>{e.motivo}</td>
                  <td>{formatearNumero(e.horasADescontar)}</td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(e)}>
                      Editar
                    </button>
                    <button type="button" className="boton-fila peligro" onClick={() => pedirBorrado(e)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
              {ordenadas.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ningún feriado cargado.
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
