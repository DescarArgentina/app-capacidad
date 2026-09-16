/**
 * Refresco automático (sección 23): en un servidor compartido, otra persona puede
 * cambiar algo mientras esta pantalla sigue abierta. Vuelve a pedir los datos cada
 * `intervaloMs` para que eso se vea sin tener que cambiar de pestaña ni recargar a
 * mano. Se pausa mientras la pestaña del navegador está oculta, para no gastar
 * pedidos de fondo sin que nadie los vea.
 */

import { useEffect } from 'react';

export function useAutoRefresh(recargar: () => void, intervaloMs = 10_000): void {
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') recargar();
    }, intervaloMs);
    return () => clearInterval(id);
  }, [recargar, intervaloMs]);
}
