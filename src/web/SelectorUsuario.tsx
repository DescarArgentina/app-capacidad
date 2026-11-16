/**
 * Ingreso sin contraseña (sección 23): identifica quién usa el sistema en un servidor
 * compartido, para que la auditoría y la detección de conflictos sepan a quién
 * atribuir cada cambio. No es autenticación real.
 */

import { useEffect, useState } from 'react';

import { crearUsuario, listarUsuarios, type UsuarioListado } from './api';
import { guardarUsuarioActivo, type UsuarioActivo } from './usuario';

export function SelectorUsuario({
  onListo,
  onCancelar,
}: {
  onListo: (usuario: UsuarioActivo) => void;
  /** Solo al cambiar de usuario estando ya adentro: permite volver sin elegir a nadie. */
  onCancelar?: () => void;
}) {
  const [usuarios, setUsuarios] = useState<UsuarioListado[]>([]);
  const [seleccionId, setSeleccionId] = useState('');
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [agregandoUsuario, setAgregandoUsuario] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const lista = await listarUsuarios();
        setUsuarios([...lista].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setCargando(false);
      }
    })();
  }, []);

  const elegir = (usuario: UsuarioActivo): void => {
    guardarUsuarioActivo(usuario);
    onListo(usuario);
  };

  const continuarConExistente = (): void => {
    const usuario = usuarios.find((u) => u.id === seleccionId);
    if (usuario !== undefined) elegir(usuario);
  };

  const crearYContinuar = async (): Promise<void> => {
    const limpio = nombreNuevo.trim();
    if (limpio === '') return;
    setOcupado(true);
    setError(null);
    try {
      const { id } = await crearUsuario(limpio);
      elegir({ id, nombre: limpio });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="fondo-modal" role="dialog" aria-modal="true">
      <div className="modal">
        <h3>Ingresá tu usuario</h3>
        {error !== null && <p style={{ color: 'var(--alerta)', fontSize: 16.5 }}>{error}</p>}
        {cargando ? (
          <p style={{ color: 'var(--texto-tenue)' }}>Cargando...</p>
        ) : !agregandoUsuario ? (
          <>
            <div className="campo">
              <label htmlFor="usuario-existente">Usuario</label>
              <select
                id="usuario-existente"
                value={seleccionId}
                onChange={(e) => setSeleccionId(e.target.value)}
                autoFocus
              >
                <option value="">Elegir...</option>
                {usuarios.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre}
                  </option>
                ))}
              </select>
              <span className="ayuda-campo">
                ¿No estás en la lista?{' '}
                <button type="button" className="enlace-tenue" onClick={() => setAgregandoUsuario(true)}>
                  Agregar nuevo usuario
                </button>
              </span>
            </div>
            <div className="acciones">
              {onCancelar !== undefined && (
                <button type="button" className="boton-secundario" onClick={onCancelar}>
                  Cancelar
                </button>
              )}
              <button
                type="button"
                className="boton-primario"
                disabled={ocupado || seleccionId === ''}
                onClick={continuarConExistente}
              >
                Ingresar
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="campo">
              <label htmlFor="usuario-nuevo">Nombre y apellido</label>
              <input
                id="usuario-nuevo"
                type="text"
                value={nombreNuevo}
                onChange={(e) => setNombreNuevo(e.target.value)}
                placeholder="Ej: Martina Gómez"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void crearYContinuar();
                }}
              />
            </div>
            <div className="acciones">
              <button
                type="button"
                className="boton-secundario"
                disabled={ocupado}
                onClick={() => setAgregandoUsuario(false)}
              >
                Volver
              </button>
              <button
                type="button"
                className="boton-primario"
                disabled={ocupado || nombreNuevo.trim() === ''}
                onClick={() => void crearYContinuar()}
              >
                {ocupado ? 'Ingresando...' : 'Ingresar'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
