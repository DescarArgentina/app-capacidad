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
 * los campos queda identico, confirmado como aceptable por el usuario. Para que deshacer
 * en cadena no use el id viejo, quien recrea un registro lo anota en `useIdsRecreados()`
 * y las acciones de deshacer piden el id vigente justo antes de ejecutarse.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { RegistroDeIdsRecreados } from './idsRecreados';

export interface AccionDeshacer {
  /** Se muestra en el aviso despues de deshacer, p. ej. "alta de Proyecto \"X\"". */
  descripcion: string;
  deshacer: () => Promise<void>;
}

interface ContextoDeshacer {
  registrar: (accion: AccionDeshacer) => void;
  /** Avisa cada vez que se termina de deshacer algo; devuelve la funcion para dejar de avisar. */
  suscribir: (alDeshacer: () => void) => () => void;
  ids: RegistroDeIdsRecreados;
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
  const oyentesRef = useRef(new Set<() => void>());
  const idsRef = useRef(new RegistroDeIdsRecreados());

  const registrar = useCallback((accion: AccionDeshacer) => {
    pilaRef.current = [...pilaRef.current, accion].slice(-MAX_ACCIONES);
  }, []);

  const suscribir = useCallback((alDeshacer: () => void) => {
    oyentesRef.current.add(alDeshacer);
    return () => {
      oyentesRef.current.delete(alDeshacer);
    };
  }, []);
  const valor = useMemo(() => ({ registrar, suscribir, ids: idsRef.current }), [registrar, suscribir]);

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
        .then(() => {
          // Los mensajes de lo que se acaba de deshacer ("Ausencia cargada.") ya no valen.
          for (const alDeshacer of oyentesRef.current) alDeshacer();
          setAviso(`Se deshizo: ${accion.descripcion}`);
        })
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
    <Contexto.Provider value={valor}>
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

/** Para anotar (`reemplazar`) y consultar (`actual`) los ids de los registros recreados al deshacer un borrado. */
export function useIdsRecreados(): RegistroDeIdsRecreados {
  const ctx = useContext(Contexto);
  if (ctx === null) throw new Error('useIdsRecreados debe usarse dentro de ProveedorDeshacer.');
  return ctx.ids;
}

/**
 * Para que un panel limpie los mensajes que muestra ("Ausencia cargada.", un error viejo) cuando
 * se deshace algo con Ctrl+Z: el mensaje describe lo que se hizo, y ya no es cierto.
 */
export function useAlDeshacer(alDeshacer: () => void): void {
  const ctx = useContext(Contexto);
  if (ctx === null) throw new Error('useAlDeshacer debe usarse dentro de ProveedorDeshacer.');
  const ultimo = useRef(alDeshacer);
  ultimo.current = alDeshacer;
  const { suscribir } = ctx;
  useEffect(() => suscribir(() => ultimo.current()), [suscribir]);
}
