/**
 * Alta y edición de asignaciones colaborador ↔ proyecto (sección 21).
 *
 * La dedicación se carga en porcentaje o en horas, a elección. Al guardar, el
 * servidor aplica la regla de sobreasignación de la sección 7.1: si la persona
 * quedaría por encima del 100 % de su capacidad, el guardado se rechaza con el
 * detalle de cuánta capacidad libre le queda y por cuánto se excede.
 */

import { useMemo, useState } from 'react';

import {
  actualizarAsignacion,
  borrarAsignacion,
  crearAsignacion,
  ErrorServidor,
  type AsignacionListada,
  type TodoLosDatos,
} from './api';
import { formatearFecha, formatearFechaOSino } from '../formato';
import {
  Buscador,
  CampoFecha,
  CampoNumero,
  CampoSelect,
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

type Modo = 'porcentaje' | 'horas';

interface Borrador {
  id: string | null;
  colaboradorId: string | null;
  proyectoId: string | null;
  fechaDesde: string | null;
  fechaHasta: string | null;
  modo: Modo;
  porcentaje: number | null; // en pantalla, escala 0-100; se convierte a 0-1 al guardar
  horas: number | null;
  modificadoEn: string | null;
}

function vacio(hoy: string): Borrador {
  return {
    id: null,
    colaboradorId: null,
    proyectoId: null,
    fechaDesde: hoy,
    fechaHasta: null,
    modo: 'porcentaje',
    porcentaje: null,
    horas: null,
    modificadoEn: null,
  };
}

export function PanelAsignaciones({ datos, hoy, onRecargar, onConfirmar }: Props) {
  const [borrador, setBorrador] = useState<Borrador>(() => vacio(hoy));
  const [busqueda, setBusqueda] = useState('');
  const [soloDerivadas, setSoloDerivadas] = useState(false);
  const [errores, setErrores] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  const opcionesColaborador: Opcion[] = datos.colaboradores
    .filter((c) => c.activo)
    .map((c) => ({ valor: c.id, etiqueta: `${c.nombre} (${c.area}${c.subarea ? ` / ${c.subarea}` : ''})` }));
  const opcionesProyecto: Opcion[] = datos.proyectos.map((p) => ({
    valor: p.id,
    etiqueta: `${p.nombre}${p.fechaFinReal !== null ? ' (terminado)' : ''}`,
  }));

  const conflicto = useMemo(() => {
    if (borrador.id === null) return false;
    const actual = datos.asignaciones.find((a) => a.id === borrador.id);
    return actual !== undefined && actual.modificadoEn !== borrador.modificadoEn;
  }, [datos.asignaciones, borrador.id, borrador.modificadoEn]);

  const asignacionesDeProyectos = datos.asignaciones.filter((a) => a.tipoDestino === 'proyecto');

  const editar = (a: AsignacionListada): void => {
    setBorrador({
      id: a.id,
      colaboradorId: a.colaboradorId,
      proyectoId: a.destinoId,
      fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta,
      modo: a.modo,
      porcentaje: a.pesoDedicacion !== null ? a.pesoDedicacion * 100 : null,
      horas: a.horasAsignadas,
      modificadoEn: a.modificadoEn,
    });
    setErrores([]);
    setAvisos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const guardar = async (): Promise<void> => {
    const locales: string[] = [];
    if (borrador.colaboradorId === null) locales.push('Hay que elegir un colaborador.');
    if (borrador.proyectoId === null) locales.push('Hay que elegir un proyecto.');
    if (borrador.fechaDesde === null) locales.push('La fecha desde es obligatoria.');
    if (borrador.modo === 'porcentaje') {
      if (borrador.porcentaje !== null && (borrador.porcentaje < 0 || borrador.porcentaje > 100)) {
        locales.push('El porcentaje va de 0 a 100.');
      }
    } else if (borrador.horas === null || borrador.horas <= 0) {
      locales.push('Las horas asignadas tienen que ser mayores que cero.');
    }
    if (locales.length > 0) {
      setErrores(locales);
      return;
    }

    setGuardando(true);
    setErrores([]);
    setAvisos([]);
    try {
      const entrada = {
        colaboradorId: borrador.colaboradorId!,
        proyectoId: borrador.proyectoId,
        cotizacionId: null,
        fechaDesde: borrador.fechaDesde!,
        fechaHasta: borrador.fechaHasta,
        modo: borrador.modo,
        pesoDedicacion: borrador.modo === 'porcentaje' ? (borrador.porcentaje === null ? null : borrador.porcentaje / 100) : null,
        horasAsignadas: borrador.modo === 'horas' ? borrador.horas : null,
        hoy,
      };
      const resultado =
        borrador.id === null
          ? await crearAsignacion(entrada)
          : await actualizarAsignacion(borrador.id, { ...entrada, modificadoEn: borrador.modificadoEn });
      setAvisos(
        resultado.avisos.length > 0
          ? resultado.avisos
          : [borrador.id === null ? 'Asignacion cargada.' : 'Asignacion actualizada.'],
      );
      setBorrador(vacio(hoy));
      await onRecargar();
    } catch (e) {
      const error = e as ErrorServidor;
      setErrores(error.errores.length > 0 ? error.errores : [error.message]);
    } finally {
      setGuardando(false);
    }
  };

  const pedirBorrado = (a: AsignacionListada): void => {
    onConfirmar({
      titulo: `Borrar asignacion`,
      mensaje: `Se va a borrar la asignacion de ${a.colaborador} a "${a.destino}" (desde ${formatearFecha(a.fechaDesde)}). Esta accion no se puede deshacer.`,
      textoConfirmar: 'Borrar',
      alConfirmar: async () => {
        try {
          await borrarAsignacion(a.id);
          await onRecargar();
          setAvisos(['Asignacion borrada.']);
        } catch (e) {
          const error = e as ErrorServidor;
          setErrores(error.errores.length > 0 ? error.errores : [error.message]);
        }
      },
    });
  };

  const visibles = asignacionesDeProyectos.filter((a) => {
    if (soloDerivadas && !a.fechaDerivada) return false;
    const texto = busqueda.trim().toLowerCase();
    if (texto !== '' && !`${a.colaborador} ${a.destino}`.toLowerCase().includes(texto)) return false;
    return true;
  });

  const { ordenadas, encabezado } = useOrden<AsignacionListada>(visibles, 'fechaDesde');
  const cantidadDerivadas = asignacionesDeProyectos.filter((a) => a.fechaDerivada).length;

  return (
    <>
      <section className="panel">
        <h2>{borrador.id === null ? 'Nueva asignacion' : 'Editando asignacion'}</h2>
        <div className="cuerpo">
          {conflicto && (
            <div className="mensaje advertencia" style={{ marginBottom: 12 }}>
              Alguien más modificó esta asignación mientras la editabas. Si guardás ahora, el
              cambio no se va a aplicar — recargá la página para ver la versión más reciente.
            </div>
          )}
          <Mensajes errores={errores} avisos={avisos} />
          <div className="formulario">
            <CampoSelect
              etiqueta="Colaborador"
              requerido
              valor={borrador.colaboradorId}
              opciones={opcionesColaborador}
              textoVacio="Elegir colaborador..."
              onCambio={(colaboradorId) => setBorrador((b) => ({ ...b, colaboradorId }))}
            />
            <CampoSelect
              etiqueta="Proyecto"
              requerido
              valor={borrador.proyectoId}
              opciones={opcionesProyecto}
              textoVacio="Elegir proyecto..."
              onCambio={(proyectoId) => setBorrador((b) => ({ ...b, proyectoId }))}
            />
            <CampoFecha
              etiqueta="Fecha desde"
              requerido
              valor={borrador.fechaDesde}
              onCambio={(fechaDesde) => setBorrador((b) => ({ ...b, fechaDesde }))}
            />
            <CampoFecha
              etiqueta="Fecha hasta"
              valor={borrador.fechaHasta}
              onCambio={(fechaHasta) => setBorrador((b) => ({ ...b, fechaHasta }))}
              ayuda="Vacio = hasta que termine el proyecto."
            />

            <div className="campo">
              <label>Como cargar la dedicacion</label>
              <div className="segmentado">
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'porcentaje'}
                  onClick={() => setBorrador((b) => ({ ...b, modo: 'porcentaje' }))}
                >
                  Porcentaje
                </button>
                <button
                  type="button"
                  aria-pressed={borrador.modo === 'horas'}
                  onClick={() => setBorrador((b) => ({ ...b, modo: 'horas' }))}
                >
                  Horas
                </button>
              </div>
            </div>

            {borrador.modo === 'porcentaje' ? (
              <CampoNumero
                etiqueta="Dedicacion (%)"
                valor={borrador.porcentaje}
                onCambio={(porcentaje) => setBorrador((b) => ({ ...b, porcentaje }))}
                minimo={0}
                maximo={100}
                ayuda="Vacio = dedicacion exclusiva: se reparte todo lo que no reservaron otros pesos explicitos (D18)."
              />
            ) : (
              <CampoNumero
                etiqueta="Horas asignadas"
                requerido
                valor={borrador.horas}
                onCambio={(horas) => setBorrador((b) => ({ ...b, horas }))}
                minimo={0}
                ayuda="Se convierte a porcentaje usando la capacidad real de la persona en el periodo (seccion 6)."
              />
            )}
          </div>
          <div className="acciones">
            <button type="button" className="boton-primario" onClick={() => void guardar()} disabled={guardando}>
              {guardando ? 'Guardando...' : borrador.id === null ? 'Cargar asignacion' : 'Guardar cambios'}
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
        <h2>Asignaciones ({visibles.length} de {asignacionesDeProyectos.length})</h2>
        <div className="cuerpo filtros" style={{ paddingBottom: 12 }}>
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Colaborador o proyecto" />
          {cantidadDerivadas > 0 && (
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 6, height: 33, fontSize: 13 }}
            >
              <input
                type="checkbox"
                checked={soloDerivadas}
                onChange={(e) => setSoloDerivadas(e.target.checked)}
              />
              Solo con fecha derivada ({cantidadDerivadas})
            </label>
          )}
        </div>
        <div className="tabla-envoltorio" style={{ maxHeight: 480 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('colaborador', 'Colaborador')}
                {encabezado('destino', 'Proyecto')}
                {encabezado('fechaDesde', 'Desde')}
                {encabezado('fechaHasta', 'Hasta')}
                <th>Dedicacion</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((a) => (
                <tr key={a.id}>
                  <td>{a.colaborador}</td>
                  <td style={{ textAlign: 'left' }}>{a.destino}</td>
                  <td>
                    {formatearFecha(a.fechaDesde)}
                    {a.fechaDerivada && (
                      <span className="marca-estado revisar" style={{ marginLeft: 6 }}>
                        derivada
                      </span>
                    )}
                  </td>
                  <td>{formatearFechaOSino(a.fechaHasta)}</td>
                  <td>
                    {a.modo === 'porcentaje'
                      ? a.pesoDedicacion === null
                        ? 'exclusiva'
                        : `${(a.pesoDedicacion * 100).toFixed(0)} %`
                      : `${a.horasAsignadas} h`}
                  </td>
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
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    Ninguna asignacion coincide con el filtro.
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
