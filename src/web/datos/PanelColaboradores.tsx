/** Alta, edición y baja lógica de colaboradores (sección 21). */

import { useMemo, useState } from 'react';

import {
  actualizarColaborador,
  crearArea,
  crearColaborador,
  crearSubarea,
  darDeBajaColaborador,
  ErrorServidor,
  reactivarColaborador,
  type ColaboradorListado,
  type TodoLosDatos,
} from './api';
import { formatearFecha, formatearFechaOSino } from '../formato';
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
  const [borrador, setBorrador] = useState<Borrador>(() => borradorVacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [filtroArea, setFiltroArea] = useState<string | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<string | null>('activos');
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [nuevaArea, setNuevaArea] = useState<string | null>(null);
  const [nuevaSubarea, setNuevaSubarea] = useState<string | null>(null);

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
      if (filtroEstado === 'activos' && !c.activo) return false;
      if (filtroEstado === 'inactivos' && c.activo) return false;
      if (texto !== '' && !`${c.nombre} ${c.area} ${c.subarea ?? ''}`.toLowerCase().includes(texto)) {
        return false;
      }
      return true;
    });
  }, [datos.colaboradores, busqueda, filtroArea, filtroEstado]);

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
    if (borrador.areaId === null) locales.push('Hay que elegir un area.');
    if (borrador.horasPorSemana === null || borrador.horasPorSemana <= 0) {
      locales.push('Las horas por semana tienen que ser mayores que cero.');
    }
    if (borrador.fechaAlta === null) locales.push('La fecha de alta es obligatoria.');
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
        areaId: borrador.areaId!,
        subareaId: borrador.subareaId,
        horasPorSemana: borrador.horasPorSemana!,
        fechaAlta: borrador.fechaAlta!,
        fechaBaja: borrador.fechaBaja,
      };
      if (borrador.id === null) {
        await crearColaborador(entrada);
        setAvisos([`Se dio de alta a ${entrada.nombre}.`]);
      } else {
        await actualizarColaborador(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos([`Se guardaron los cambios de ${entrada.nombre}.`]);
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
      mensaje: `El registro NO se borra: se conserva junto con sus ${c.asignaciones} asignacion(es) y su historial de ausencias.`,
      detalle: 'Despues de la fecha de baja, no va a aportar capacidad en las semanas posteriores a esa fecha.',
      textoConfirmar: 'Dar de baja',
      campoFecha: { etiqueta: 'Fecha de baja', valorInicial: hoy },
      alConfirmar: async (fechaBaja) => {
        try {
          await darDeBajaColaborador(c.id, fechaBaja!);
          await onRecargar();
          setAvisos([`${c.nombre} quedo con fecha de baja ${formatearFecha(fechaBaja!)}.`]);
        } catch (e) {
          const error = e as ErrorServidor;
          setErrores(error.errores.length > 0 ? error.errores : [error.message]);
        }
      },
    });
  };

  const reactivar = async (c: ColaboradorListado): Promise<void> => {
    try {
      await reactivarColaborador(c.id);
      await onRecargar();
      setAvisos([`Se quito la fecha de baja de ${c.nombre}.`]);
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    }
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
              ayuda={
                borrador.areaId === null
                  ? 'Elegi primero un area.'
                  : opcionesSubarea.length === 0
                    ? 'Esa area no tiene subareas cargadas.'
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
              ayuda="La jornada habitual es 45 h (lunes a viernes, 9 h por dia)."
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
              ayuda="Vacio = sigue activo."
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
                }}
              >
                Cancelar edicion
              </button>
            )}

            {/* Seccion 21: crear un area o subarea es una accion explicita. */}
            {nuevaArea === null ? (
              <button type="button" className="enlace-tenue" onClick={() => setNuevaArea('')}>
                + Crear area nueva
              </button>
            ) : (
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="text"
                  value={nuevaArea}
                  placeholder="Nombre del area"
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
                      setAvisos(['Area creada.']);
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
                  + Crear subarea en esta area
                </button>
              ) : (
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="text"
                    value={nuevaSubarea}
                    placeholder="Nombre de la subarea"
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
                        setAvisos(['Subarea creada.']);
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
        </div>
      </section>

      <section className="panel">
        <h2>Colaboradores ({visibles.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Nombre, area o subarea" />
          <CampoSelect
            etiqueta="Area"
            valor={filtroArea}
            opciones={opcionesArea}
            textoVacio="Todas"
            onCambio={setFiltroArea}
          />
          <CampoSelect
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
                {encabezado('area', 'Area')}
                {encabezado('subarea', 'Subarea')}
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
                  <td>{c.horasPorSemana}</td>
                  <td>{formatearFecha(c.fechaAlta)}</td>
                  <td>{formatearFechaOSino(c.fechaBaja)}</td>
                  <td>{c.asignaciones}</td>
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
                    Ningun colaborador coincide con el filtro.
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
