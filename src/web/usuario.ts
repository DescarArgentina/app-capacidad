/**
 * Identificación sin contraseña (sección 23): un selector de "quién sos" para que la
 * auditoría y la detección de conflictos sepan quién hizo cada cambio en un servidor
 * compartido. No es autenticación real — cualquiera puede elegir cualquier nombre —,
 * solo evita que todo quede a nombre de un usuario genérico.
 */

const CLAVE_USUARIO_ID = 'capacidad.usuarioId';
const CLAVE_USUARIO_NOMBRE = 'capacidad.usuarioNombre';

export interface UsuarioActivo {
  id: string;
  nombre: string;
}

export function leerUsuarioActivo(): UsuarioActivo | null {
  try {
    const id = localStorage.getItem(CLAVE_USUARIO_ID);
    const nombre = localStorage.getItem(CLAVE_USUARIO_NOMBRE);
    if (id === null || nombre === null) return null;
    return { id, nombre };
  } catch {
    // Navegador con localStorage bloqueado (modo privado, etc.): no persiste entre
    // sesiones, pero la app sigue funcionando, solo hay que elegir usuario cada vez.
    return null;
  }
}

export function guardarUsuarioActivo(usuario: UsuarioActivo): void {
  try {
    localStorage.setItem(CLAVE_USUARIO_ID, usuario.id);
    localStorage.setItem(CLAVE_USUARIO_NOMBRE, usuario.nombre);
  } catch {
    // Ver comentario de arriba.
  }
}

export function olvidarUsuarioActivo(): void {
  try {
    localStorage.removeItem(CLAVE_USUARIO_ID);
    localStorage.removeItem(CLAVE_USUARIO_NOMBRE);
  } catch {
    // Ver comentario de arriba.
  }
}

/** Encabezado a mandar en cada pedido al servidor, para que sepa quién lo hace. */
export function encabezadoUsuario(): Record<string, string> {
  const usuario = leerUsuarioActivo();
  return usuario === null ? {} : { 'x-usuario-id': usuario.id };
}
