/**
 * Piezas de formulario del panel de carga.
 *
 * Cumplen los requisitos de la sección 21: todo campo que deba coincidir con un dato
 * existente se elige de un desplegable y nunca se tipea, las fechas usan selector de
 * calendario, y cualquier acción destructiva pide confirmación explícita.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------

interface BaseCampo {
  etiqueta: string;
  ayuda?: string;
  anchoTotal?: boolean;
  requerido?: boolean;
}

function Envoltorio({
  etiqueta,
  ayuda,
  anchoTotal,
  requerido,
  children,
}: BaseCampo & { children: ReactNode }) {
  return (
    <div className={anchoTotal === true ? 'campo ancho-total' : 'campo'}>
      <label>
        {etiqueta}
        {requerido === true && <span style={{ color: 'var(--alerta)' }}> *</span>}
      </label>
      {children}
      {ayuda !== undefined && <span className="ayuda-campo">{ayuda}</span>}
    </div>
  );
}

export function CampoTexto({
  valor,
  onCambio,
  multilinea,
  ...base
}: BaseCampo & { valor: string; onCambio: (v: string) => void; multilinea?: boolean }) {
  return (
    <Envoltorio {...base}>
      {multilinea === true ? (
        <textarea value={valor} onChange={(e) => onCambio(e.target.value)} />
      ) : (
        <input type="text" value={valor} onChange={(e) => onCambio(e.target.value)} />
      )}
    </Envoltorio>
  );
}

/**
 * Campo numérico. Guarda el texto mientras se escribe y solo avisa el número cuando es
 * válido, así se puede tipear "0," sin que el campo se pelee con el usuario.
 */
export function CampoNumero({
  valor,
  onCambio,
  paso = 1,
  minimo,
  maximo,
  ...base
}: BaseCampo & {
  valor: number | null;
  onCambio: (v: number | null) => void;
  paso?: number;
  minimo?: number;
  maximo?: number;
}) {
  const [texto, setTexto] = useState(valor === null ? '' : String(valor));

  useEffect(() => {
    setTexto(valor === null ? '' : String(valor));
  }, [valor]);

  return (
    <Envoltorio {...base}>
      <input
        type="number"
        step={paso}
        min={minimo}
        max={maximo}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          const limpio = e.target.value.replace(',', '.');
          if (limpio.trim() === '') onCambio(null);
          else if (Number.isFinite(Number(limpio))) onCambio(Number(limpio));
        }}
      />
    </Envoltorio>
  );
}

export function CampoFecha({
  valor,
  onCambio,
  ...base
}: BaseCampo & { valor: string | null; onCambio: (v: string | null) => void }) {
  return (
    <Envoltorio {...base}>
      <input
        type="date"
        value={valor ?? ''}
        onChange={(e) => onCambio(e.target.value === '' ? null : e.target.value)}
      />
    </Envoltorio>
  );
}

export interface Opcion {
  valor: string;
  etiqueta: string;
}

export function CampoSelect({
  valor,
  onCambio,
  opciones,
  textoVacio,
  ...base
}: BaseCampo & {
  valor: string | null;
  onCambio: (v: string | null) => void;
  opciones: readonly Opcion[];
  /** Texto de la opción vacía. Si no se pasa, el campo no admite vacío. */
  textoVacio?: string;
}) {
  return (
    <Envoltorio {...base}>
      <select
        value={valor ?? ''}
        onChange={(e) => onCambio(e.target.value === '' ? null : e.target.value)}
      >
        {textoVacio !== undefined && <option value="">{textoVacio}</option>}
        {opciones.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.etiqueta}
          </option>
        ))}
      </select>
    </Envoltorio>
  );
}

// ---------------------------------------------------------------------------
// Confirmación de acciones destructivas (sección 21)
// ---------------------------------------------------------------------------

export interface PedidoConfirmacion {
  titulo: string;
  mensaje: string;
  detalle?: string;
  textoConfirmar: string;
  /**
   * Si se pasa, el modal muestra un selector de fecha editable (para "dar de baja" o
   * "cerrar proyecto": la fecha real puede ser anterior a hoy, el dia que se carga no
   * tiene por que coincidir con el dia en que ocurrio). El valor elegido se manda a
   * `alConfirmar`.
   */
  campoFecha?: { etiqueta: string; valorInicial: string };
  alConfirmar: (fecha?: string) => void | Promise<void>;
}

export function Confirmacion({
  pedido,
  onCerrar,
}: {
  pedido: PedidoConfirmacion | null;
  onCerrar: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [fecha, setFecha] = useState('');

  useEffect(() => {
    setFecha(pedido?.campoFecha?.valorInicial ?? '');
  }, [pedido]);

  if (pedido === null) return null;

  return (
    <div
      className="fondo-modal"
      role="dialog"
      aria-modal="true"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCerrar();
      }}
    >
      <div className="modal">
        <h3>{pedido.titulo}</h3>
        <p>{pedido.mensaje}</p>
        {pedido.detalle !== undefined && (
          <p style={{ color: 'var(--texto-tenue)', fontSize: 13 }}>{pedido.detalle}</p>
        )}
        {pedido.campoFecha !== undefined && (
          <div className="campo" style={{ marginTop: 10 }}>
            <label htmlFor="confirmacion-fecha">{pedido.campoFecha.etiqueta}</label>
            <input
              id="confirmacion-fecha"
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
            />
          </div>
        )}
        <div className="acciones">
          <button type="button" className="boton-secundario" onClick={onCerrar} disabled={ocupado}>
            Cancelar
          </button>
          <button
            type="button"
            className="boton-peligro"
            disabled={ocupado || (pedido.campoFecha !== undefined && fecha === '')}
            onClick={async () => {
              setOcupado(true);
              try {
                await pedido.alConfirmar(pedido.campoFecha !== undefined ? fecha : undefined);
                onCerrar();
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? 'Aplicando...' : pedido.textoConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Buscador y ordenamiento de listados (sección 21)
// ---------------------------------------------------------------------------

export function Buscador({
  valor,
  onCambio,
  marcador = 'Buscar...',
}: {
  valor: string;
  onCambio: (v: string) => void;
  marcador?: string;
}) {
  return (
    <div className="campo" style={{ minWidth: 220 }}>
      <label>Buscar</label>
      <input
        type="text"
        value={valor}
        placeholder={marcador}
        onChange={(e) => onCambio(e.target.value)}
      />
    </div>
  );
}

/** Ordena una lista por una columna, con soporte de texto y número. */
export function useOrden<T>(filas: readonly T[], inicial: keyof T & string) {
  const [columna, setColumna] = useState<string>(inicial);
  const [ascendente, setAscendente] = useState(true);

  const ordenadas = useMemo(() => {
    const copia = [...filas];
    copia.sort((a, b) => {
      const va = (a as Record<string, unknown>)[columna];
      const vb = (b as Record<string, unknown>)[columna];
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'number' && typeof vb === 'number') return ascendente ? va - vb : vb - va;
      const ca = String(va);
      const cb = String(vb);
      return ascendente ? ca.localeCompare(cb, 'es') : cb.localeCompare(ca, 'es');
    });
    return copia;
  }, [filas, columna, ascendente]);

  const alternar = (nueva: string): void => {
    if (nueva === columna) setAscendente(!ascendente);
    else {
      setColumna(nueva);
      setAscendente(true);
    }
  };

  const encabezado = (clave: string, etiqueta: string): ReactNode => (
    <th
      style={{ cursor: 'pointer', userSelect: 'none' }}
      onClick={() => alternar(clave)}
      title="Ordenar por esta columna"
    >
      {etiqueta}
      {columna === clave && (ascendente ? ' ▲' : ' ▼')}
    </th>
  );

  return { ordenadas, encabezado };
}

// ---------------------------------------------------------------------------
// Mensajes
// ---------------------------------------------------------------------------

export function Mensajes({ errores, avisos }: { errores: string[]; avisos: string[] }) {
  if (errores.length === 0 && avisos.length === 0) return null;
  return (
    <>
      {errores.length > 0 && (
        <div className="mensaje error" style={{ marginBottom: 12 }}>
          {errores.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
      {avisos.length > 0 && (
        <div className="mensaje info" style={{ marginBottom: 12 }}>
          {avisos.map((a) => (
            <div key={a}>{a}</div>
          ))}
        </div>
      )}
    </>
  );
}
