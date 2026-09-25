/**
 * Auditoría (sección 23): quién cambió qué y cuándo. Pestaña de solo lectura sobre
 * la tabla `auditoria`, que ya se completa en cada alta/edición/baja del panel de
 * carga — acá solo se muestra, no se calcula ni se agrega nada nuevo.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { traerAuditoria, type FilaAuditoria } from './api';
import { Buscador, useOrden } from './datos/primitivos';
import { SelectorMultiple } from './SelectorMultiple';
import { useAutoRefresh } from './useAutoRefresh';

const ETIQUETA_ACCION: Record<string, string> = {
  alta: 'Alta',
  edicion: 'Edición',
  baja: 'Baja',
  importacion: 'Importación',
  conversion: 'Conversión',
};

const ETIQUETA_ENTIDAD: Record<string, string> = {
  area: 'Área',
  subarea: 'Subárea',
  colaborador: 'Colaborador',
  ausencia: 'Ausencia',
  excepcion_semanal: 'Excepción semanal',
  proyecto: 'Proyecto',
  cotizacion: 'Cotización',
  asignacion: 'Asignación',
  parametro: 'Parámetro',
};

function formatoFecha(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
}

export function VistaAuditoria() {
  const [filas, setFilas] = useState<FilaAuditoria[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [entidades, setEntidades] = useState<string[]>([]);
  const [acciones, setAcciones] = useState<string[]>([]);
  const [usuarios, setUsuarios] = useState<string[]>([]);

  const recargar = useCallback(async (): Promise<void> => {
    setCargando(true);
    try {
      setFilas(await traerAuditoria());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void recargar();
  }, [recargar]);
  useAutoRefresh(recargar);

  const opcionesEntidad = useMemo(() => {
    const vistas = new Set((filas ?? []).map((f) => f.entidad));
    return [...vistas].sort().map((e) => ({ valor: e, etiqueta: ETIQUETA_ENTIDAD[e] ?? e }));
  }, [filas]);

  const opcionesAccion = useMemo(() => {
    const vistas = new Set((filas ?? []).map((f) => f.accion));
    return [...vistas].sort().map((a) => ({ valor: a, etiqueta: ETIQUETA_ACCION[a] ?? a }));
  }, [filas]);

  const opcionesUsuario = useMemo(() => {
    const vistos = new Map((filas ?? []).map((f) => [f.usuarioId, f.usuarioNombre]));
    return [...vistos.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], 'es'))
      .map(([id, nombre]) => ({ valor: id, etiqueta: nombre }));
  }, [filas]);

  const filtradas = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return (filas ?? []).filter((f) => {
      if (entidades.length > 0 && !entidades.includes(f.entidad)) return false;
      if (acciones.length > 0 && !acciones.includes(f.accion)) return false;
      if (usuarios.length > 0 && !usuarios.includes(f.usuarioId)) return false;
      if (texto === '') return true;
      return (
        f.usuarioNombre.toLowerCase().includes(texto) ||
        f.entidad.toLowerCase().includes(texto) ||
        f.entidadId.toLowerCase().includes(texto) ||
        (f.detalle ?? '').toLowerCase().includes(texto)
      );
    });
  }, [filas, busqueda, entidades, acciones, usuarios]);

  // Campos planos con la etiqueta en español ya resuelta, para poder ordenar la tabla
  // por lo que el usuario realmente ve (y no por el código interno de la fila cruda).
  const filasOrdenables = useMemo(
    () =>
      filtradas.map((f) => ({
        ...f,
        entidadEtiqueta: ETIQUETA_ENTIDAD[f.entidad] ?? f.entidad,
        accionEtiqueta: ETIQUETA_ACCION[f.accion] ?? f.accion,
      })),
    [filtradas],
  );
  const { ordenadas, encabezado } = useOrden(filasOrdenables, 'fecha', false);

  return (
    <>
      <section className="panel">
        <h2>Filtros</h2>
        <div className="cuerpo filtros">
          <Buscador valor={busqueda} onCambio={setBusqueda} marcador="Usuario, detalle, id..." />
          <SelectorMultiple
            etiqueta="Entidad"
            opciones={opcionesEntidad}
            seleccion={entidades}
            onCambio={setEntidades}
            textoVacio="Todas"
          />
          <SelectorMultiple
            etiqueta="Acción"
            opciones={opcionesAccion}
            seleccion={acciones}
            onCambio={setAcciones}
            textoVacio="Todas"
          />
          <SelectorMultiple
            etiqueta="Usuario"
            opciones={opcionesUsuario}
            seleccion={usuarios}
            onCambio={setUsuarios}
            textoVacio="Todos"
            anchoMinimo={200}
          />
          <button
            type="button"
            className="enlace-tenue"
            onClick={() => {
              setBusqueda('');
              setEntidades([]);
              setAcciones([]);
              setUsuarios([]);
            }}
          >
            Restablecer filtros
          </button>
        </div>
      </section>

      {error !== null && <div className="mensaje error">No se pudo traer la auditoría: {error}</div>}

      <section className="panel">
        <h2>
          Auditoría ({filtradas.length}
          {filas !== null && filtradas.length !== filas.length ? ` de ${filas.length}` : ''})
        </h2>
        <p style={{ padding: '0 16px', margin: '10px 0', color: 'var(--texto-suave)', fontSize: 16.5 }}>
          Se muestran los últimos {filas?.length ?? 0} cambios registrados. No hay borrado ni edición
          acá: es un historial de solo lectura.
        </p>
        <div className="tabla-envoltorio" style={{ maxHeight: 560 }}>
          <table className="datos">
            <thead>
              <tr>
                {encabezado('fecha', 'Fecha', { className: 'alinear-izquierda' })}
                {encabezado('usuarioNombre', 'Usuario', { className: 'alinear-izquierda' })}
                {encabezado('entidadEtiqueta', 'Entidad', { className: 'alinear-izquierda' })}
                {encabezado('accionEtiqueta', 'Acción', { className: 'alinear-izquierda' })}
                {encabezado('detalle', 'Detalle', { className: 'alinear-izquierda' })}
                {encabezado('entidadId', 'Id', { className: 'alinear-izquierda' })}
              </tr>
            </thead>
            <tbody>
              {ordenadas.map((f) => (
                <tr key={f.id}>
                  <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>{formatoFecha(f.fecha)}</td>
                  <td style={{ textAlign: 'left' }}>{f.usuarioNombre}</td>
                  <td style={{ textAlign: 'left' }}>{f.entidadEtiqueta}</td>
                  <td style={{ textAlign: 'left' }}>{f.accionEtiqueta}</td>
                  <td style={{ textAlign: 'left' }}>{f.detalle ?? <span style={{ color: 'var(--texto-tenue)' }}>—</span>}</td>
                  <td style={{ textAlign: 'left', fontSize: 14, color: 'var(--texto-tenue)' }} title={f.entidadId}>
                    {f.entidadId.slice(0, 8)}
                  </td>
                </tr>
              ))}
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                    {cargando ? 'Cargando...' : 'No hay registros con este filtro.'}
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
