/**
 * Selector de varias opciones con casillas. Cumple el requisito de la sección 21:
 * todo campo que deba coincidir con un dato existente se elige de una lista, nunca
 * se tipea.
 */

import { useEffect, useRef, useState } from 'react';

export interface OpcionSelector {
  valor: string;
  etiqueta: string;
}

interface Props {
  etiqueta: string;
  opciones: readonly OpcionSelector[];
  seleccion: readonly string[];
  onCambio: (seleccion: string[]) => void;
  /** Texto cuando no hay nada elegido. Por omisión, "Todas". */
  textoVacio?: string;
  anchoMinimo?: number;
}

export function SelectorMultiple({
  etiqueta,
  opciones,
  seleccion,
  onCambio,
  textoVacio = 'Todas',
  anchoMinimo = 180,
}: Props) {
  const [abierto, setAbierto] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);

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

  const alternar = (valor: string): void => {
    onCambio(
      seleccion.includes(valor)
        ? seleccion.filter((v) => v !== valor)
        : [...seleccion, valor],
    );
  };

  const resumen =
    seleccion.length === 0
      ? textoVacio
      : seleccion.length === 1
        ? (opciones.find((o) => o.valor === seleccion[0])?.etiqueta ?? seleccion[0]!)
        : `${seleccion.length} seleccionadas`;

  return (
    <div className="campo" style={{ minWidth: anchoMinimo }}>
      <label>{etiqueta}</label>
      <div className="selector" ref={contenedor}>
        <button
          type="button"
          className="selector-boton"
          aria-expanded={abierto}
          onClick={() => setAbierto(!abierto)}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{resumen}</span>
          <span className="flecha">{abierto ? '▲' : '▼'}</span>
        </button>

        {abierto && (
          <div className="selector-lista" role="group" aria-label={etiqueta}>
            {seleccion.length > 0 && (
              <>
                <button type="button" className="enlace-tenue" onClick={() => onCambio([])}>
                  Limpiar seleccion
                </button>
                <div className="separador" />
              </>
            )}
            {opciones.length === 0 && (
              <div className="opcion" style={{ color: 'var(--texto-tenue)' }}>
                Sin opciones
              </div>
            )}
            {opciones.map((o) => (
              <label className="opcion" key={o.valor}>
                <input
                  type="checkbox"
                  checked={seleccion.includes(o.valor)}
                  onChange={() => alternar(o.valor)}
                />
                <span>{o.etiqueta}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
