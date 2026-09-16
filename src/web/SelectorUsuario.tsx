/**
 * "¿Quién sos?" (sección 23): identificación sin contraseña para un servidor
 * compartido. No es autenticación real — solo evita que todo cambio quede a nombre
 * de un usuario genérico, para que la auditoría y la detección de conflictos sepan
 * a quién atribuir cada edición.
 */

import { useEffect, useState } from 'react';

import { crearUsuario, listarUsuarios, type UsuarioListado } from './api';
import { guardarUsuarioActivo, type UsuarioActivo } from './usuario';

export function SelectorUsuario({ onListo }: { onListo: (usuario: UsuarioActivo) => void }) {
  const [usuarios, setUsuarios] = useState<UsuarioListado[]>([]);
  const [seleccionId, setSeleccionId] = useState('');
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setUsuarios(await listarUsuarios());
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
        <h3>¿Quién sos?</h3>
        <p>
          Elegí tu nombre para identificar tus cambios en un servidor compartido. No hace falta
          contraseña.
        </p>
        {error !== null && <p style={{ color: 'var(--alerta)', fontSize: 13 }}>{error}</p>}
        {cargando ? (
          <p style={{ color: 'var(--texto-tenue)' }}>Cargando...</p>
        ) : (
          <>
            {usuarios.length > 0 && (
              <div className="campo">
                <label htmlFor="usuario-existente">Ya estoy en la lista</label>
                <select
                  id="usuario-existente"
                  value={seleccionId}
                  onChange={(e) => setSeleccionId(e.target.value)}
                >
                  <option value="">Elegir...</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="campo">
              <label htmlFor="usuario-nuevo">{usuarios.length > 0 ? 'O soy nuevo' : 'Tu nombre'}</label>
              <input
                id="usuario-nuevo"
                type="text"
                value={nombreNuevo}
                onChange={(e) => setNombreNuevo(e.target.value)}
                placeholder="Ej: Martina"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void crearYContinuar();
                }}
              />
            </div>
            <div className="acciones">
              {usuarios.length > 0 && (
                <button
                  type="button"
                  className="boton-secundario"
                  disabled={ocupado || seleccionId === ''}
                  onClick={continuarConExistente}
                >
                  Continuar
                </button>
              )}
              <button
                type="button"
                disabled={ocupado || nombreNuevo.trim() === ''}
                onClick={() => void crearYContinuar()}
              >
                {ocupado ? 'Creando...' : 'Empezar'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
