/**
 * Botón "Columnas" de Detalle por proyecto: lista desplegable con una casilla por columna
 * para mostrarla u ocultarla. La columna obligatoria ("Proyecto") se ve tildada y
 * deshabilitada, con el motivo en el texto de ayuda.
 */

import { useEffect, useId, useRef, useState } from 'react';

import {
  alternarColumna,
  cantidadVisibles,
  COLUMNAS_DETALLE,
  esObligatoria,
  type ClaveColumna,
} from './columnasDetalle';

interface Props {
  ocultas: ReadonlySet<ClaveColumna>;
  onCambio: (ocultas: Set<ClaveColumna>) => void;
}

export function SelectorColumnas({ ocultas, onCambio }: Props) {
  const [abierto, setAbierto] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);
  const idBoton = useId();

  useEffect(() => {
    if (!abierto) return;
    const alClickAfuera = (evento: MouseEvent): void => {
      if (contenedor.current !== null && !contenedor.current.contains(evento.target as Node)) {
        setAbierto(false);
      }
    };
    const alEscape = (evento: KeyboardEvent): void => {
      if (evento.key === 'Escape') setAbierto(false);
    };
    document.addEventListener('mousedown', alClickAfuera);
    document.addEventListener('keydown', alEscape);
    return () => {
      document.removeEventListener('mousedown', alClickAfuera);
      document.removeEventListener('keydown', alEscape);
    };
  }, [abierto]);

  return (
    <div className="selector selector-columnas" ref={contenedor}>
      <button
        id={idBoton}
        type="button"
        className="selector-boton"
        aria-expanded={abierto}
        aria-haspopup="true"
        title="Elegir qué columnas se ven en la tabla"
        onClick={() => setAbierto(!abierto)}
      >
        <span>
          Columnas ({cantidadVisibles(ocultas)} de {COLUMNAS_DETALLE.length})
        </span>
        <span className="flecha">{abierto ? '▲' : '▼'}</span>
      </button>

      {abierto && (
        <div className="selector-lista" role="group" aria-label="Columnas visibles">
          <button
            type="button"
            className="enlace-tenue"
            disabled={ocultas.size === 0}
            onClick={() => onCambio(new Set())}
          >
            Mostrar todas
          </button>
          <div className="separador" />
          {COLUMNAS_DETALLE.map((c) => {
            const obligatoria = esObligatoria(c.clave);
            return (
              <label
                className="opcion"
                key={c.clave}
                title={obligatoria ? 'No se puede ocultar: identifica a cada fila de la tabla.' : undefined}
              >
                <input
                  type="checkbox"
                  checked={!ocultas.has(c.clave)}
                  disabled={obligatoria}
                  onChange={() => onCambio(alternarColumna(ocultas, c.clave))}
                />
                <span style={obligatoria ? { color: 'var(--texto-tenue)' } : undefined}>
                  {c.etiqueta}
                  {obligatoria && ' (siempre visible)'}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
