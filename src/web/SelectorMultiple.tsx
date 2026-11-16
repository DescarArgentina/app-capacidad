/**
 * Selector de varias opciones con casillas. Cumple el requisito de la sección 21:
 * todo campo que deba coincidir con un dato existente se elige de una lista, nunca
 * se tipea.
 */

import { useEffect, useId, useRef, useState } from 'react';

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
  /** Si se pasa, el campo no crece mas alla de este ancho: el texto largo se corta con "...". */
  anchoMaximo?: number;
  ayuda?: string;
}

export function SelectorMultiple({
  etiqueta,
  opciones,
  seleccion,
  onCambio,
  textoVacio = 'Todas',
  anchoMinimo = 180,
  anchoMaximo,
  ayuda,
}: Props) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const contenedor = useRef<HTMLDivElement>(null);
  const inputBusqueda = useRef<HTMLInputElement>(null);
  const idEtiqueta = useId();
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

  // Al abrir: arranca con la busqueda vacia y el foco puesto ahi, para poder escribir
  // de una (a pedido del usuario, para encontrar mas rapido en listas largas).
  useEffect(() => {
    if (abierto) {
      setBusqueda('');
      inputBusqueda.current?.focus();
    }
  }, [abierto]);

  const opcionesFiltradas =
    busqueda.trim() === ''
      ? opciones
      : opciones.filter((o) => o.etiqueta.toLowerCase().includes(busqueda.trim().toLowerCase()));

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
    <div className="campo" style={{ minWidth: anchoMinimo, maxWidth: anchoMaximo }}>
      <label id={idEtiqueta}>{etiqueta}</label>
      <div className="selector" ref={contenedor}>
        <button
          id={idBoton}
          type="button"
          className="selector-boton"
          aria-expanded={abierto}
          aria-haspopup="true"
          aria-labelledby={`${idEtiqueta} ${idBoton}`}
          onClick={() => setAbierto(!abierto)}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1 }}>{resumen}</span>
          <span className="flecha">{abierto ? '▲' : '▼'}</span>
        </button>

        {abierto && (
          <div className="selector-lista" role="group" aria-label={etiqueta}>
            {opciones.length > 1 && (
              <input
                ref={inputBusqueda}
                type="text"
                className="selector-buscador"
                placeholder="Buscar..."
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            )}
            {/* Siempre presente (solo deshabilitado sin selección): si aparece recién
                al tildar la primera opción, empuja abajo a las demás opciones justo
                cuando el usuario esta por seguir tildando. */}
            <button
              type="button"
              className="enlace-tenue"
              disabled={seleccion.length === 0}
              onClick={() => onCambio([])}
            >
              Limpiar selección
            </button>
            <div className="separador" />
            {opciones.length === 0 && (
              <div className="opcion" style={{ color: 'var(--texto-tenue)' }}>
                Sin opciones
              </div>
            )}
            {opciones.length > 0 && opcionesFiltradas.length === 0 && (
              <div className="opcion" style={{ color: 'var(--texto-tenue)' }}>
                Sin resultados para "{busqueda}"
              </div>
            )}
            {opcionesFiltradas.map((o) => (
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
      {ayuda !== undefined && <span className="ayuda-campo">{ayuda}</span>}
    </div>
  );
}

/**
 * Igual que `SelectorMultiple`, pero de una sola opcion a la vez (para filtros que hoy
 * usan un `<select>` simple, a pedido del usuario: buscador en todos los filtros, no
 * solo en los de seleccion multiple). Elegir una opcion cierra la lista sola.
 */
interface PropsUnico {
  etiqueta: string;
  opciones: readonly OpcionSelector[];
  valor: string | null;
  onCambio: (valor: string | null) => void;
  /** Texto de la opcion vacia (y la habilita). Sin pasar, el campo no admite vacio —
   * para reemplazar tambien los `<select>` nativos de alta/baja con un enum fijo
   * (por ejemplo "Estado" de una cotizacion), no solo los filtros con "Todas". */
  textoVacio?: string;
  anchoMinimo?: number;
  anchoMaximo?: number;
  ayuda?: string;
  /** Marca el campo como obligatorio (asterisco rojo), para poder reemplazar tambien
   * los `<select>` nativos de los formularios de alta/edicion, no solo los filtros. */
  requerido?: boolean;
  anchoTotal?: boolean;
}

export function SelectorUnico({
  etiqueta,
  opciones,
  valor,
  onCambio,
  textoVacio,
  anchoMinimo = 180,
  anchoMaximo,
  ayuda,
  requerido,
  anchoTotal,
}: PropsUnico) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const contenedor = useRef<HTMLDivElement>(null);
  const inputBusqueda = useRef<HTMLInputElement>(null);
  const idEtiqueta = useId();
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

  useEffect(() => {
    if (abierto) {
      setBusqueda('');
      inputBusqueda.current?.focus();
    }
  }, [abierto]);

  const opcionesFiltradas =
    busqueda.trim() === ''
      ? opciones
      : opciones.filter((o) => o.etiqueta.toLowerCase().includes(busqueda.trim().toLowerCase()));

  const elegir = (nuevoValor: string | null): void => {
    onCambio(nuevoValor);
    setAbierto(false);
  };

  const resumen =
    valor === null ? (textoVacio ?? '') : (opciones.find((o) => o.valor === valor)?.etiqueta ?? valor);

  return (
    <div className={anchoTotal === true ? 'campo ancho-total' : 'campo'} style={{ minWidth: anchoMinimo, maxWidth: anchoMaximo }}>
      <label id={idEtiqueta}>
        {etiqueta}
        {requerido === true && <span style={{ color: 'var(--alerta)' }}> *</span>}
      </label>
      <div className="selector" ref={contenedor}>
        <button
          id={idBoton}
          type="button"
          className="selector-boton"
          aria-expanded={abierto}
          aria-haspopup="true"
          aria-labelledby={`${idEtiqueta} ${idBoton}`}
          onClick={() => setAbierto(!abierto)}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1 }}>{resumen}</span>
          <span className="flecha">{abierto ? '▲' : '▼'}</span>
        </button>

        {abierto && (
          <div className="selector-lista" role="group" aria-label={etiqueta}>
            {opciones.length > 1 && (
              <input
                ref={inputBusqueda}
                type="text"
                className="selector-buscador"
                placeholder="Buscar..."
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            )}
            {textoVacio !== undefined && (
              <>
                <label className="opcion">
                  <input type="radio" checked={valor === null} onChange={() => elegir(null)} />
                  <span>{textoVacio}</span>
                </label>
                <div className="separador" />
              </>
            )}
            {opciones.length > 0 && opcionesFiltradas.length === 0 && (
              <div className="opcion" style={{ color: 'var(--texto-tenue)' }}>
                Sin resultados para "{busqueda}"
              </div>
            )}
            {opcionesFiltradas.map((o) => (
              <label className="opcion" key={o.valor}>
                <input type="radio" checked={valor === o.valor} onChange={() => elegir(o.valor)} />
                <span>{o.etiqueta}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      {ayuda !== undefined && <span className="ayuda-campo">{ayuda}</span>}
    </div>
  );
}
