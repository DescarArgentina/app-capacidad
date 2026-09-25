/**
 * Deshacer global con Ctrl+Z (a pedido del usuario): hasta 2 acciones hacia atras,
 * en memoria del navegador (se pierde al recargar la pagina, a pedido del usuario).
 * Cubre cualquier alta/edicion/borrado del panel de Datos y las celdas editables con
 * doble click del Tablero — cualquier componente envuelto por `ProveedorDeshacer`
 * puede registrar una accion con `useRegistrarDeshacer()`, sin pasar props de mano en
 * mano por el arbol.
 *
 * Al deshacer un borrado, el registro se vuelve a crear pero con un id interno nuevo
 * (no hay forma de restaurar el id exacto sin cambiar a borrado logico): el resto de
 * los campos queda identico, confirmado como aceptable por el usuario.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export interface AccionDeshacer {
  /** Se muestra en el aviso despues de deshacer, p. ej. "alta de Proyecto \"X\"". */
  descripcion: string;
  deshacer: () => Promise<void>;
}

interface ContextoDeshacer {
  registrar: (accion: AccionDeshacer) => void;
}

const Contexto = createContext<ContextoDeshacer | null>(null);

const MAX_ACCIONES = 2;

/** Si el foco esta en un campo de texto en edicion, Ctrl+Z queda para el undo nativo
 * del navegador (el ultimo tipeo), no para deshacer una fila ya guardada. */
function elementoEsEditable(el: Element | null): boolean {
  if (el === null) return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
}

export function ProveedorDeshacer({ children }: { children: ReactNode }) {
  const pilaRef = useRef<AccionDeshacer[]>([]);
  const [deshaciendo, setDeshaciendo] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const registrar = useCallback((accion: AccionDeshacer) => {
    pilaRef.current = [...pilaRef.current, accion].slice(-MAX_ACCIONES);
  }, []);

  useEffect(() => {
    const alPresionarTecla = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey || e.altKey) return;
      if (elementoEsEditable(document.activeElement)) return;
      if (deshaciendo || pilaRef.current.length === 0) return;
      e.preventDefault();
      const accion = pilaRef.current[pilaRef.current.length - 1]!;
      pilaRef.current = pilaRef.current.slice(0, -1);
      setDeshaciendo(true);
      accion
        .deshacer()
        .then(() => setAviso(`Se deshizo: ${accion.descripcion}`))
        .catch((err: unknown) => setAviso(`No se pudo deshacer (${accion.descripcion}): ${(err as Error).message}`))
        .finally(() => setDeshaciendo(false));
    };
    window.addEventListener('keydown', alPresionarTecla);
    return () => window.removeEventListener('keydown', alPresionarTecla);
  }, [deshaciendo]);

  useEffect(() => {
    if (aviso === null) return;
    const id = setTimeout(() => setAviso(null), 5000);
    return () => clearTimeout(id);
  }, [aviso]);

  return (
    <Contexto.Provider value={{ registrar }}>
      {children}
      {aviso !== null && (
        <div className="aviso-deshacer" role="status">
          {aviso}
        </div>
      )}
    </Contexto.Provider>
  );
}

/** Devuelve la funcion para registrar la accion inversa de lo que se acaba de guardar. */
export function useRegistrarDeshacer(): (accion: AccionDeshacer) => void {
  const ctx = useContext(Contexto);
  if (ctx === null) throw new Error('useRegistrarDeshacer debe usarse dentro de ProveedorDeshacer.');
  return ctx.registrar;
}
