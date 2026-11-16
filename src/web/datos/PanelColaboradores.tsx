/** Alta, edición y baja lógica de colaboradores (sección 21). */

import { useMemo, useState } from 'react';

import {
  actualizarArea,
  actualizarColaborador,
  actualizarSubarea,
  borrarArea,
  borrarSubarea,
  crearArea,
  crearColaborador,
  crearSubarea,
  darDeBajaColaborador,
  ErrorServidor,
  reactivarColaborador,
  type ColaboradorListado,
  type TodoLosDatos,
} from './api';
import { useAlDeshacer, useRegistrarDeshacer } from '../deshacer';
import {
  bajaFutura,
  cantidadConNombre,
  colaboradorVigente,
  formatearFecha,
  formatearFechaOSino,
  formatearNumero,
} from '../formato';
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
}

interface Borrador {
  id: string | null;
  nombre: string;
  areaId: string | null;
  subareaId: string | null;
  horasPorSemana: number | null;
  fechaAlta: string | null;
  fechaBaja: string | null;
  modificadoEn: string | null;
}

function borradorVacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    areaId: null,
    subareaId: null,
    horasPorSemana: 45,
    fechaAlta: hoy,
    fechaBaja: null,
    modificadoEn: null,
  };
}

export function PanelColaboradores({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [borrador, setBorrador] = useState<Borrador>(() => borradorVacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [filtroArea, setFiltroArea] = useState<string | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<string | null>('activos');
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [nuevaArea, setNuevaArea] = useState<string | null>(null);
  const [nuevaSubarea, setNuevaSubarea] = useState<string | null>(null);
  const [renombrarAreaId, setRenombrarAreaId] = useState<string | null>(null);
  const [renombrarAreaTexto, setRenombrarAreaTexto] = useState('');
  const [renombrarSubareaId, setRenombrarSubareaId] = useState<string | null>(null);
  const [renombrarSubareaTexto, setRenombrarSubareaTexto] = useState('');
  // Los mensajes de lo que se acaba de deshacer ya no valen.
  useAlDeshacer(() => {
    setAvisos([]);
    setErrores([]);
  });

  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const opcionesSubarea: Opcion[] = useMemo(() => {
    const area = datos.areas.find((a) => a.id === borrador.areaId);
    return (area?.subareas ?? []).map((s) => ({ valor: s.id, etiqueta: s.nombre }));
  }, [datos.areas, borrador.areaId]);

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.colaboradores.find((c) => c.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.colaboradores, borrador.id, borrador.modificadoEn]);

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return datos.colaboradores.filter((c) => {
      if (filtroArea !== null && c.areaId !== filtroArea) return false;
      // Con una baja futura todavia trabaja: cuenta como activo hasta ese dia.
      if (filtroEstado === 'activos' && !colaboradorVigente(c, hoy)) return false;
      if (filtroEstado === 'inactivos' && colaboradorVigente(c, hoy)) return false;
      if (texto !== '' && !`${c.nombre} ${c.area} ${c.subarea ?? ''}`.toLowerCase().includes(texto)) {
        return false;
      }
      return true;
    });
  }, [datos.colaboradores, busqueda, filtroArea, filtroEstado, hoy]);

  const { ordenadas, encabezado } = useOrden<ColaboradorListado>(visibles, 'nombre');

  const editar = (c: ColaboradorListado): void => {
    setBorrador({
      id: c.id,
      nombre: c.nombre,
      areaId: c.areaId,
      subareaId: c.subareaId,
      horasPorSemana: c.horasPorSemana,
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
    if (borrador.areaId === null) locales.push('Hay que elegir un área.');
    if (borrador.horasPorSemana === null || borrador.horasPorSemana <= 0) {
      locales.push('Las horas por semana tienen que ser mayores que cero.');
    }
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
        areaId: borrador.areaId!,
        subareaId: borrador.subareaId,
        horasPorSemana: borrador.horasPorSemana!,
        fechaAlta: borrador.fechaAlta!,
        fechaBaja: borrador.fechaBaja,
      };
      if (borrador.id === null) {
        await crearColaborador(entrada);
        setAvisos([`Se dio de alta a ${entrada.nombre}.`]);
        // Sin deshacer: no existe un borrado fisico de colaboradores (solo baja
        // logica), asi que un alta no tiene una accion inversa limpia.
      } else {
        const antes = datos.colaboradores.find((c) => c.id === borrador.id);
        await actualizarColaborador(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos([`Se guardaron los cambios de ${entrada.nombre}.`]);
        if (antes !== undefined) {
          const idEditado = borrador.id;
          registrarDeshacer({
            descripcion: `edición de colaborador "${antes.nombre}"`,
            deshacer: async () => {
              await actualizarColaborador(idEditado, {
                nombre: antes.nombre,
                areaId: antes.areaId,
                subareaId: antes.subareaId,
                horasPorSemana: antes.horasPorSemana,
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

  const pedirBaja = (c: ColaboradorListado): void => {
    onConfirmar({
      titulo: `Dar de baja a ${c.nombre}`,
      mensaje: `El registro NO se borra: se conserva junto con ${cantidadConNombre(c.asignaciones, 'asignación', 'asignaciones')} y su historial de ausencias.`,
      detalle: 'Después de la fecha de baja, no va a aportar capacidad en las semanas posteriores a esa fecha.',
      textoConfirmar: 'Dar de baja',
      campoFecha: { etiqueta: 'Fecha de baja', valorInicial: hoy },
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async (fechaBaja) => {
        await darDeBajaColaborador(c.id, fechaBaja!);
        setErrores([]);
        await onRecargar();
        setAvisos([`${c.nombre} quedó con fecha de baja ${formatearFecha(fechaBaja!)}.`]);
        registrarDeshacer({
          descripcion: `baja de "${c.nombre}"`,
          deshacer: async () => {
            await reactivarColaborador(c.id);
            await onRecargar();
          },
        });
      },
    });
  };

  const reactivar = async (c: ColaboradorListado): Promise<void> => {
    setErrores([]);
    try {
      const fechaBajaAnterior = c.fechaBaja;
      await reactivarColaborador(c.id);
      await onRecargar();
      setAvisos([`Se quitó la fecha de baja de ${c.nombre}.`]);
      if (fechaBajaAnterior !== null) {
        registrarDeshacer({
          descripcion: `reactivacion de "${c.nombre}"`,
          deshacer: async () => {
            await darDeBajaColaborador(c.id, fechaBajaAnterior);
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

  const guardarRenombreArea = async (id: string): Promise<void> => {
    try {
      await actualizarArea(id, renombrarAreaTexto);
      setRenombrarAreaId(null);
      await onRecargar();
      setAvisos(['Área renombrada.']);
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    }
  };

  const pedirBorrarArea = (a: { id: string; nombre: string }): void => {
    onConfirmar({
      titulo: `Borrar área "${a.nombre}"`,
      mensaje: 'Esta acción no se puede deshacer.',
      textoConfirmar: 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarArea(a.id);
        if (borrador.areaId === a.id) setBorrador((b) => ({ ...b, areaId: null, subareaId: null }));
        if (filtroArea === a.id) setFiltroArea(null);
        setErrores([]);
        await onRecargar();
        setAvisos([`Área "${a.nombre}" borrada.`]);
      },
    });
  };

  const guardarRenombreSubarea = async (id: string): Promise<void> => {
    try {
      await actualizarSubarea(id, renombrarSubareaTexto);
      setRenombrarSubareaId(null);
      await onRecargar();
      setAvisos(['Subárea renombrada.']);
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    }
  };

  const pedirBorrarSubarea = (s: { id: string; nombre: string }): void => {
    onConfirmar({
      titulo: `Borrar subárea "${s.nombre}"`,
      mensaje: 'Esta acción no se puede deshacer.',
      textoConfirmar: 'Borrar',
      // Si falla, el motivo se ve en el propio modal (no se cierra): ver `Confirmacion`.
      alConfirmar: async () => {
        await borrarSubarea(s.id);
        if (borrador.subareaId === s.id) setBorrador((b) => ({ ...b, subareaId: null }));
        setErrores([]);
        await onRecargar();
        setAvisos([`Subárea "${s.nombre}" borrada.`]);
      },
    });
  };

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nuevo colaborador' : `Editando: ${borrador.nombre}`}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó este colaborador mientras lo editabas. Si guardás ahora, el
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
              ayuda="Nombre completo, como aparece en el resto del sistema."
            />
            <SelectorUnico
              etiqueta="Área"
              requerido
              valor={borrador.areaId}
              opciones={opcionesArea}
              textoVacio="Elegir área..."
              onCambio={(areaId) => setBorrador((b) => ({ ...b, areaId, subareaId: null }))}
            />
            <SelectorUnico
              etiqueta="Subárea"
              valor={borrador.subareaId}
              opciones={opcionesSubarea}
              textoVacio="Sin subárea"
              onCambio={(subareaId) => setBorrador((b) => ({ ...b, subareaId }))}
              ayuda={
                borrador.areaId === null
                  ? 'Elegí primero un área.'
                  : opcionesSubarea.length === 0
                    ? 'Esa área no tiene subáreas cargadas.'
                    : undefined
              }
            />
            <CampoNumero
              etiqueta="Horas por semana"
              requerido
              valor={borrador.horasPorSemana}
              onCambio={(horasPorSemana) => setBorrador((b) => ({ ...b, horasPorSemana }))}
              paso={0.5}
              minimo={0}
              ayuda="La jornada habitual es 45 h (lunes a viernes, 9 h por día)."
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
            <button
              type="button"
              className="boton-primario"
              onClick={() => void guardar()}
              disabled={guardando}
            >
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

            {/* Seccion 21: crear un area o subarea es una accion explicita. */}
            {nuevaArea === null ? (
              <button type="button" className="enlace-tenue" onClick={() => setNuevaArea('')}>
                + Crear área nueva
              </button>
            ) : (
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="text"
                  value={nuevaArea}
                  placeholder="Nombre del área"
                  onChange={(e) => setNuevaArea(e.target.value)}
                />
                <button
                  type="button"
                  className="boton-secundario"
                  onClick={async () => {
                    try {
                      const { id } = await crearArea(nuevaArea);
                      setNuevaArea(null);
                      await onRecargar();
                      setBorrador((b) => ({ ...b, areaId: id, subareaId: null }));
                      setAvisos(['Área creada.']);
                    } catch (e) {
                      setErrores([(e as Error).message]);
                    }
                  }}
                >
                  Crear
                </button>
                <button type="button" className="enlace-tenue" onClick={() => setNuevaArea(null)}>
                  Cancelar
                </button>
              </span>
            )}

            {borrador.areaId !== null &&
              (nuevaSubarea === null ? (
                <button type="button" className="enlace-tenue" onClick={() => setNuevaSubarea('')}>
                  + Crear subárea en esta área
                </button>
              ) : (
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="text"
                    value={nuevaSubarea}
                    placeholder="Nombre de la subárea"
                    onChange={(e) => setNuevaSubarea(e.target.value)}
                  />
                  <button
                    type="button"
                    className="boton-secundario"
                    onClick={async () => {
                      try {
                        const { id } = await crearSubarea(borrador.areaId!, nuevaSubarea);
                        setNuevaSubarea(null);
                        await onRecargar();
                        setBorrador((b) => ({ ...b, subareaId: id }));
                        setAvisos(['Subárea creada.']);
                      } catch (e) {
                        setErrores([(e as Error).message]);
                      }
                    }}
                  >
                    Crear
                  </button>
                  <button type="button" className="enlace-tenue" onClick={() => setNuevaSubarea(null)}>
                    Cancelar
                  </button>
                </span>
              ))}
          </div>

          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--borde)' }}>
            <div style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--texto-suave)', marginBottom: 8 }}>
              Áreas y subáreas cargadas
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {datos.areas.map((a) => (
                <div key={a.id}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {renombrarAreaId === a.id ? (
                      <>
                        <input
                          type="text"
                          value={renombrarAreaTexto}
                          onChange={(e) => setRenombrarAreaTexto(e.target.value)}
                          style={{ flex: '0 0 220px' }}
                        />
                        <button type="button" className="boton-fila" onClick={() => void guardarRenombreArea(a.id)}>
                          Guardar
                        </button>
                        <button type="button" className="enlace-tenue" onClick={() => setRenombrarAreaId(null)}>
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        <span style={{ flex: '0 0 220px', fontWeight: 600 }}>{a.nombre}</span>
                        <button
                          type="button"
                          className="boton-fila"
                          onClick={() => {
                            setRenombrarAreaId(a.id);
                            setRenombrarAreaTexto(a.nombre);
                          }}
                        >
                          Renombrar
                        </button>
                        <button type="button" className="boton-fila peligro" onClick={() => pedirBorrarArea(a)}>
                          Borrar
                        </button>
                      </>
                    )}
                  </div>
                  {a.subareas.map((s) => (
                    <div
                      key={s.id}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 24, marginTop: 4 }}
                    >
                      {renombrarSubareaId === s.id ? (
                        <>
                          <input
                            type="text"
                            value={renombrarSubareaTexto}
                            onChange={(e) => setRenombrarSubareaTexto(e.target.value)}
                            style={{ flex: '0 0 196px' }}
                          />
                          <button
                            type="button"
                            className="boton-fila"
                            onClick={() => void guardarRenombreSubarea(s.id)}
                          >
                            Guardar
                          </button>
                          <button type="button" className="enlace-tenue" onClick={() => setRenombrarSubareaId(null)}>
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <span style={{ flex: '0 0 196px', color: 'var(--texto-suave)' }}>{s.nombre}</span>
                          <button
                            type="button"
                            className="boton-fila"
                            onClick={() => {
                              setRenombrarSubareaId(s.id);
                              setRenombrarSubareaTexto(s.nombre);
                            }}
                          >
                            Renombrar
                          </button>
                          <button type="button" className="boton-fila peligro" onClick={() => pedirBorrarSubarea(s)}>
                            Borrar
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Colaboradores ({visibles.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Nombre, área o subárea" />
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
                {encabezado('area', 'Área')}
                {encabezado('subarea', 'Subárea')}
                {encabezado('horasPorSemana', 'h/semana')}
                {encabezado('fechaAlta', 'Alta')}
                {encabezado('fechaBaja', 'Baja')}
                {encabezado('asignaciones', 'Asign.')}
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((c) => (
                <tr key={c.id}>
                  <td>{c.nombre}</td>
                  <td>{c.area}</td>
                  <td>{c.subarea ?? '—'}</td>
                  <td>{formatearNumero(c.horasPorSemana)}</td>
                  <td>{formatearFecha(c.fechaAlta)}</td>
                  <td>{formatearFechaOSino(c.fechaBaja)}</td>
                  <td>{c.asignaciones}</td>
                  <td>
                    {/* "Con baja" solo si la baja ya empezo: con una baja futura sigue trabajando hasta esa fecha. */}
                    <span className={colaboradorVigente(c, hoy) ? 'marca-estado activo' : 'marca-estado inactivo'}>
                      {colaboradorVigente(c, hoy) ? 'Activo' : 'Con baja'}
                    </span>
                    {bajaFutura(c, hoy) !== null && (
                      <div className="subtexto">Baja el {formatearFecha(bajaFutura(c, hoy))}</div>
                    )}
                  </td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(c)}>
                      Editar
                    </button>
                    {c.fechaBaja === null ? (
                      <button
                        type="button"
                        className="boton-fila peligro"
                        onClick={() => pedirBaja(c)}
                      >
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
                  <td colSpan={9} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ningún colaborador coincide con el filtro.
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
