/**
 * Alta y edición de ausencias por colaborador y semana (sección 21).
 *
 * Cubre las dos formas de carga que pide el documento:
 *  - alta rápida para una sola persona (sin salir de esta vista);
 *  - carga en lote para varias personas afectadas por un mismo evento
 *    (ej.: un corte de semana puntual de un grupo).
 */

import { useMemo, useState } from 'react';

import {
  actualizarAusencia,
  borrarAusencia,
  crearAusencia,
  crearAusenciasEnLote,
  ErrorServidor,
  type AusenciaListada,
  type TodoLosDatos,
} from './api';
import { useAlDeshacer, useIdsRecreados, useRegistrarDeshacer } from '../deshacer';
import { cantidadConNombre, colaboradorVigente, formatearFecha, formatearNumero } from '../formato';
import {
  Buscador,
  CampoFecha,
  CampoNumero,
  Mensajes,
  useOrden,
  type Opcion,
  type PedidoConfirmacion,
} from './primitivos';
import { SelectorMultiple, SelectorUnico } from '../SelectorMultiple';
import { ImportadorAusencias } from './ImportadorAusencias';

interface Props {
  datos: TodoLosDatos;
  hoy: string;
  onRecargar: () => Promise<void>;
  onConfirmar: (pedido: PedidoConfirmacion) => void;
}

type ModoCarga = 'individual' | 'lote';

function horasVacias(datos: TodoLosDatos): Record<string, number | null> {
  return Object.fromEntries(datos.tiposAusencia.map((t) => [t.clave, null]));
}

export function PanelAusencias({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const ids = useIdsRecreados();
  const [modo, setModo] = useState<ModoCarga>('individual');
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [modificadoEnEditando, setModificadoEnEditando] = useState<string | null>(null);
  const [colaboradorId, setColaboradorId] = useState<string | null>(null);
  const [colaboradorIds, setColaboradorIds] = useState<string[]>([]);
  const [fecha, setFecha] = useState<string | null>(null);
  const [horas, setHoras] = useState<Record<string, number | null>>(() => horasVacias(datos));
  const [horasExtra, setHorasExtra] = useState<number | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  // "Ausencia cargada." describe algo que, tras Ctrl+Z, ya no es cierto.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });

  const [busqueda, setBusqueda] = useState('');
  const [filtroArea, setFiltroArea] = useState<string | null>(null);

  // Con fecha de baja futura todavia trabaja (y puede tener ausencias): solo quedan afuera los que
  // ya estan de baja hoy o antes (salvo el de la ausencia que se esta editando).
  const opcionesColaborador: Opcion[] = datos.colaboradores
    .filter((c) => colaboradorVigente(c, hoy) || c.id === colaboradorId || colaboradorIds.includes(c.id))
    .map((c) => ({ valor: c.id, etiqueta: `${c.nombre} (${c.area}${c.subarea ? ` / ${c.subarea}` : ''})` }));
  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));

  const conflicto = useMemo(() => {
    if (editandoId === null) return false;
    const actual = datos.ausencias.find((a) => a.id === editandoId);
    return actual !== undefined && actual.modificadoEn !== modificadoEnEditando;
  }, [datos.ausencias, editandoId, modificadoEnEditando]);

  const limpiarFormulario = (): void => {
    setEditandoId(null);
    setModificadoEnEditando(null);
    setColaboradorId(null);
    setColaboradorIds([]);
    setFecha(null);
    setHoras(horasVacias(datos));
    setHorasExtra(null);
  };

  const cancelarEdicion = (): void => {
    limpiarFormulario();
    setErrores([]);
    setAvisos([]);
  };

  const cambiarModo = (nuevo: ModoCarga): void => {
    setModo(nuevo);
    setErrores([]);
    setAvisos([]);
  };

  const editar = (a: AusenciaListada): void => {
    setModo('individual');
    setEditandoId(a.id);
    setModificadoEnEditando(a.modificadoEn);
    setColaboradorId(a.colaboradorId);
    setFecha(a.semana);
    setHoras({ ...horasVacias(datos), ...a.horasPorTipo });
    setHorasExtra(a.horasExtra || null);
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const horasLimpias = (): Record<string, number> => {
    const salida: Record<string, number> = {};
    for (const [tipo, valor] of Object.entries(horas)) {
      if (valor !== null && valor > 0) salida[tipo] = valor;
    }
    return salida;
  };

  const guardarIndividual = async (): Promise<void> => {
    const locales: string[] = [];
    if (colaboradorId === null) locales.push('Hay que elegir un colaborador.');
    if (fecha === null) locales.push('La fecha es obligatoria.');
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
        colaboradorId: colaboradorId!,
        fecha: fecha!,
        horasPorTipo: horasLimpias(),
        horasExtra: horasExtra ?? 0,
      };
      if (editandoId === null) {
        const { id } = await crearAusencia(entrada);
        setAvisos(['Ausencia cargada.']);
        registrarDeshacer({
          descripcion: 'alta de ausencia',
          deshacer: async () => {
            await borrarAusencia(ids.actual(id));
            await onRecargar();
          },
        });
      } else {
        const antes = datos.ausencias.find((a) => a.id === editandoId);
        await actualizarAusencia(editandoId, { ...entrada, modificadoEn: modificadoEnEditando });
        setAvisos(['Ausencia actualizada.']);
        if (antes !== undefined) {
          const idEditada = editandoId;
          registrarDeshacer({
            descripcion: `edición de ausencia de "${antes.colaborador}"`,
            deshacer: async () => {
              await actualizarAusencia(ids.actual(idEditada), {
                colaboradorId: antes.colaboradorId,
                fecha: antes.semana,
                horasPorTipo: antes.horasPorTipo,
                horasExtra: antes.horasExtra,
              });
              await onRecargar();
            },
          });
        }
      }
      limpiarFormulario();
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const guardarLote = async (): Promise<void> => {
    const locales: string[] = [];
    if (colaboradorIds.length === 0) locales.push('Hay que elegir al menos un colaborador.');
    if (fecha === null) locales.push('La fecha es obligatoria.');
    if (locales.length > 0) {
      setAvisos([]);
      setErrores(locales);
      return;
    }

    setGuardando(true);
    setErrores([]);
    setAvisos([]);
    try {
      const resultado = await crearAusenciasEnLote({
        colaboradorIds,
        fecha: fecha!,
        horasPorTipo: horasLimpias(),
        horasExtra: horasExtra ?? 0,
      });
      const mensajes = [`${cantidadConNombre(resultado.creadas, 'ausencia cargada', 'ausencias cargadas')}.`];
      if (resultado.omitidas.length > 0) {
        mensajes.push(
          `${cantidadConNombre(resultado.omitidas.length, 'omitida', 'omitidas')}: ${resultado.omitidas.join(' | ')}`,
        );
      }
      setAvisos(mensajes);
      limpiarFormulario();
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const pedirBorrado = (a: AusenciaListada): void => {
    onConfirmar({
      titulo: `Borrar la ausencia de ${a.colaborador}`,
      mensaje: `Se va a borrar la ausencia de la semana ${formatearFecha(a.semana)} (${formatearNumero(a.horasTotales)} h).`,
      textoConfirmar: 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarAusencia(a.id);
        setErrores([]);
        await onRecargar();
        setAvisos(['Ausencia borrada.']);
        registrarDeshacer({
          descripcion: `borrado de ausencia de "${a.colaborador}"`,
          deshacer: async () => {
            // Vuelve con un id nuevo: lo que se haya anotado para deshacer con el id viejo apunta al nuevo.
            const { id: idNuevo } = await crearAusencia({
              colaboradorId: a.colaboradorId,
              fecha: a.semana,
              horasPorTipo: a.horasPorTipo,
              horasExtra: a.horasExtra,
            });
            ids.reemplazar(a.id, idNuevo);
            await onRecargar();
          },
        });
      },
    });
  };

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.ausencias.filter((a) => {
      if (filtroArea !== null && datos.colaboradores.find((c) => c.id === a.colaboradorId)?.areaId !== filtroArea) {
        return false;
      }
      if (texto !== '' && !`${a.colaborador} ${a.area} ${a.subarea ?? ''}`.toLowerCase().includes(texto)) {
        return false;
      }
      return true;
    });
  }, [datos.ausencias, datos.colaboradores, busqueda, filtroArea]);

  const { ordenadas, encabezado } = useOrden<AusenciaListada>(visibles, 'semana');

  return (
    <>
      <section className="panel">
        <h2>{editandoId === null ? 'Nueva ausencia' : 'Editando ausencia'}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta ausencia mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />

          {editandoId === null && (
            <div className="segmentado" style={{ marginBottom: 16 }}>
              <button type="button" aria-pressed={modo === 'individual'} onClick={() => cambiarModo('individual')}>
                Una persona
              </button>
              <button type="button" aria-pressed={modo === 'lote'} onClick={() => cambiarModo('lote')}>
                Varias personas (lote)
              </button>
            </div>
          )}

          <div className="formulario">
            {modo === 'individual' || editandoId !== null ? (
              <SelectorUnico
                etiqueta="Colaborador"
                requerido
                valor={colaboradorId}
                opciones={opcionesColaborador}
                textoVacio="Elegir colaborador..."
                onCambio={setColaboradorId}
                anchoTotal
              />
            ) : (
              <div className="campo ancho-total">
                <SelectorMultiple
                  etiqueta="Colaboradores afectados"
                  opciones={opcionesColaborador}
                  seleccion={colaboradorIds}
                  onCambio={setColaboradorIds}
                  textoVacio="Elegir uno o varios..."
                  anchoMinimo={320}
                />
              </div>
            )}

            <CampoFecha
              etiqueta="Semana"
              requerido
              valor={fecha}
              onCambio={setFecha}
              ayuda="Cualquier día de esa semana: el sistema busca el lunes."
            />
            <CampoNumero
              etiqueta="Horas extra"
              valor={horasExtra}
              onCambio={setHorasExtra}
              minimo={0}
              ayuda="Ej.: un sábado trabajado. Se suman a la capacidad."
            />

            {datos.tiposAusencia.map((t) => (
              <CampoNumero
                key={t.clave}
                etiqueta={t.etiqueta}
                valor={horas[t.clave] ?? null}
                onCambio={(v) => setHoras((h) => ({ ...h, [t.clave]: v }))}
                minimo={0}
              />
            ))}
          </div>

          <div className="acciones">
            <button
              type="button"
              className="boton-primario"
              onClick={() => void (modo === 'individual' || editandoId !== null ? guardarIndividual() : guardarLote())}
              disabled={guardando}
            >
              {guardando
                ? 'Guardando...'
                : editandoId !== null
                  ? 'Guardar cambios'
                  : modo === 'individual'
                    ? 'Cargar ausencia'
                    : `Cargar para ${cantidadConNombre(colaboradorIds.length, 'persona', 'personas')}`}
            </button>
            {editandoId !== null && (
              <button type="button" className="boton-secundario" onClick={cancelarEdicion}>
                Cancelar edición
              </button>
            )}
          </div>
        </div>
      </section>

      <ImportadorAusencias datos={datos} onRecargar={onRecargar} />

      <section className="panel">
        <h2>Ajustes de horas ({visibles.length} de {datos.ausencias.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Colaborador, área o subárea" />
          <SelectorUnico
            etiqueta="Área"
            valor={filtroArea}
            opciones={opcionesArea}
            textoVacio="Todas"
            onCambio={setFiltroArea}
          />
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('semana', 'Semana')}
                {encabezado('colaborador', 'Colaborador')}
                {encabezado('area', 'Área')}
                <th>Detalle</th>
                {encabezado('horasTotales', 'Total')}
                {encabezado('horasExtra', 'Extra')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.slice(0, 300).map((a) => (
                <tr key={a.id}>
                  <td>{formatearFecha(a.semana)}</td>
                  <td>{a.colaborador}</td>
                  <td>{a.area}{a.subarea ? ` / ${a.subarea}` : ''}</td>
                  <td>
                    {Object.entries(a.horasPorTipo)
                      .map(([tipo, h]) => `${tipo} ${formatearNumero(h)}h`)
                      .join(', ') || '—'}
                  </td>
                  <td>{formatearNumero(a.horasTotales)}</td>
                  <td>{a.horasExtra ? formatearNumero(a.horasExtra) : '—'}</td>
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
                    Ninguna ausencia coincide con el filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {ordenadas.length > 300 && (
          <div className="cuerpo" style={{ paddingTop: 0, color: 'var(--texto-tenue)', fontSize: 16 }}>
            Mostrando las primeras 300 de {ordenadas.length}. Usá el buscador para acotar.
          </div>
        )}
      </section>
    </>
  );
}
