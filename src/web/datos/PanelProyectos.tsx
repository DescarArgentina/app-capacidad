/** Alta, edición y cierre de proyectos confirmados (sección 21). */

import { useMemo, useState } from 'react';

import {
  actualizarProyecto,
  borrarProyecto,
  cerrarProyecto,
  crearProyecto,
  ErrorServidor,
  type ProyectoListado,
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
  numeroPresupuesto: string;
  cliente: string;
  areaId: string | null;
  subareaId: string | null;
  horasPresupuestadas: number | null;
  fechaInicio: string | null;
  fechaDeadline: string | null;
  fechaFinReal: string | null;
  pesoPrioridad: number | null;
  observaciones: string;
  /** Sección 23: lo que vio esta pantalla al cargar, para detectar si alguien más lo cambió. */
  modificadoEn: string | null;
}

function vacio(hoy: string): Borrador {
  return {
    id: null,
    nombre: '',
    numeroPresupuesto: '',
    cliente: '',
    areaId: null,
    subareaId: null,
    horasPresupuestadas: null,
    fechaInicio: hoy,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: '',
    modificadoEn: null,
  };
}

export function PanelProyectos({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [filtroArea, setFiltroArea] = useState<string | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<string | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  const opcionesArea: Opcion[] = datos.areas.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const opcionesSubarea: Opcion[] = useMemo(() => {
    const area = datos.areas.find((a) => a.id === borrador.areaId);
    return (area?.subareas ?? []).map((s) => ({ valor: s.id, etiqueta: s.nombre }));
  }, [datos.areas, borrador.areaId]);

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
      if (filtroArea !== null && p.areaId !== filtroArea) return false;
      if (filtroEstado === 'curso' && p.fechaFinReal !== null) return false;
      if (filtroEstado === 'terminado' && p.fechaFinReal === null) return false;
      if (
        texto !== '' &&
        !`${p.numeroPresupuesto ?? ''} ${p.nombre} ${p.cliente ?? ''} ${p.area}`.toLowerCase().includes(texto)
      ) {
        return false;
      }
      return true;
    });
  }, [datos.proyectos, busqueda, filtroArea, filtroEstado]);

  const { ordenadas, encabezado } = useOrden<ProyectoListado>(visibles, 'fechaInicio');

  const editar = (p: ProyectoListado): void => {
    setBorrador({
      id: p.id,
      nombre: p.nombre,
      numeroPresupuesto: p.numeroPresupuesto ?? '',
      cliente: p.cliente ?? '',
      areaId: p.areaId,
      subareaId: p.subareaId,
      horasPresupuestadas: p.horasPresupuestadas,
      fechaInicio: p.fechaInicio,
      fechaDeadline: p.fechaDeadline,
      fechaFinReal: p.fechaFinReal,
      pesoPrioridad: p.pesoPrioridad,
      observaciones: p.observaciones ?? '',
      modificadoEn: p.modificadoEn,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.nombre.trim() === '') locales.push('El nombre es obligatorio.');
    if (borrador.areaId === null) locales.push('Hay que elegir un area.');
    if (borrador.horasPresupuestadas === null || borrador.horasPresupuestadas <= 0) {
      locales.push('Las horas presupuestadas tienen que ser mayores que cero.');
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
        horasPresupuestadas: borrador.horasPresupuestadas!,
        fechaInicio: borrador.fechaInicio!,
        fechaDeadline: borrador.fechaDeadline,
        fechaFinReal: borrador.fechaFinReal,
        pesoPrioridad: borrador.pesoPrioridad,
        observaciones: borrador.observaciones.trim() === '' ? null : borrador.observaciones,
      };
      if (borrador.id === null) {
        await crearProyecto(entrada);
        setAvisos([`Proyecto "${entrada.nombre}" dado de alta.`]);
      } else {
        await actualizarProyecto(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
        setAvisos(['Cambios guardados.']);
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

  const pedirCierre = (p: ProyectoListado): void => {
    onConfirmar({
      titulo: `Cerrar "${p.nombre}"`,
      mensaje: 'Despues de la fecha de fin real, el proyecto no consume mas capacidad (D20).',
      textoConfirmar: 'Cerrar proyecto',
      campoFecha: { etiqueta: 'Fecha de fin real', valorInicial: hoy },
      alConfirmar: async (fechaFinReal) => {
        try {
          await cerrarProyecto(p.id, fechaFinReal!);
          await onRecargar();
          setAvisos([`"${p.nombre}" cerrado el ${formatearFecha(fechaFinReal!)}.`]);
        } catch (e) {
          const error = e as ErrorServidor;
          setErrores(error.errores.length > 0 ? error.errores : [error.message]);
        }
      },
    });
  };

  const pedirBorrado = (p: ProyectoListado): void => {
    onConfirmar({
      titulo: `Borrar "${p.nombre}"`,
      mensaje:
        p.asignaciones > 0
          ? `Este proyecto tiene ${p.asignaciones} asignacion(es) cargadas. No se puede borrar hasta que las borres primero, o cerralo en vez de eliminarlo.`
          : 'Esta accion no se puede deshacer.',
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarProyecto(p.id);
          await onRecargar();
          setAvisos([`"${p.nombre}" borrado.`]);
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
              etiqueta="Numero de presupuesto"
              valor={borrador.numeroPresupuesto}
              onCambio={(numeroPresupuesto) => setBorrador((b) => ({ ...b, numeroPresupuesto }))}
              ayuda="Opcional: puede completarse mas adelante sin que deje de ser el mismo proyecto."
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
              etiqueta="Horas presupuestadas"
              requerido
              minimo={0}
              valor={borrador.horasPresupuestadas}
              onCambio={(horasPresupuestadas) => setBorrador((b) => ({ ...b, horasPresupuestadas }))}
            />
            <CampoNumero
              etiqueta="Peso de prioridad"
              valor={borrador.pesoPrioridad}
              onCambio={(pesoPrioridad) => setBorrador((b) => ({ ...b, pesoPrioridad }))}
              minimo={0}
              ayuda="Vacio = igual peso que los demas (D11). Solo aplica a proyectos sin asignacion directa."
            />
            <CampoFecha
              etiqueta="Fecha de inicio"
              requerido
              valor={borrador.fechaInicio}
              onCambio={(fechaInicio) => setBorrador((b) => ({ ...b, fechaInicio }))}
            />
            <CampoFecha
              etiqueta="Fecha limite"
              valor={borrador.fechaDeadline}
              onCambio={(fechaDeadline) => setBorrador((b) => ({ ...b, fechaDeadline }))}
            />
            <CampoFecha
              etiqueta="Fecha de fin real"
              valor={borrador.fechaFinReal}
              onCambio={(fechaFinReal) => setBorrador((b) => ({ ...b, fechaFinReal }))}
              ayuda="Completar solo cuando termina realmente."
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
              {guardando ? 'Guardando...' : borrador.id === null ? 'Dar de alta' : 'Guardar cambios'}
            </button>
            {borrador.id !== null && (
              <button type="button" className="boton-secundario" onClick={() => setBorrador(vacio(hoy))}>
                Cancelar edicion
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Proyectos ({visibles.length} de {datos.proyectos.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Numero, nombre, cliente o area" />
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
              { valor: 'curso', etiqueta: 'En curso' },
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
                {encabezado('nombre', 'Nombre')}
                {encabezado('area', 'Area')}
                {encabezado('horasPresupuestadas', 'Horas')}
                {encabezado('fechaInicio', 'Inicio')}
                {encabezado('fechaDeadline', 'Limite')}
                {encabezado('fechaFinReal', 'Fin real')}
                {encabezado('asignaciones', 'Asign.')}
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((p) => (
                <tr key={p.id}>
                  <td style={{ textAlign: 'left' }}>{p.numeroPresupuesto ?? '—'}</td>
                  <td style={{ textAlign: 'left' }}>{p.nombre}</td>
                  <td>{p.area}{p.subarea ? ` / ${p.subarea}` : ''}</td>
                  <td>{p.horasPresupuestadas}</td>
                  <td>{formatearFecha(p.fechaInicio)}</td>
                  <td>{formatearFechaOSino(p.fechaDeadline)}</td>
                  <td>{formatearFechaOSino(p.fechaFinReal)}</td>
                  <td>{p.asignaciones}</td>
                  <td>
                    <button type="button" className="boton-fila" onClick={() => editar(p)}>
                      Editar
                    </button>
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
                  <td colSpan={9} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ningun proyecto coincide con el filtro.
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
