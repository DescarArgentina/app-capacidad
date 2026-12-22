/**
 * Piezas de formulario del panel de carga.
 *
 * Cumplen los requisitos de la sección 21: todo campo que deba coincidir con un dato
 * existente se elige de un desplegable y nunca se tipea, las fechas usan selector de
 * calendario, y cualquier acción destructiva pide confirmación explícita.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { ErrorServidor } from './api';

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
  minimo,
  ...base
}: BaseCampo & {
  valor: string | null;
  onCambio: (v: string | null) => void;
  /** Fecha ISO minima seleccionable (p. ej. la fecha de inicio del proyecto). */
  minimo?: string | null;
}) {
  return (
    <Envoltorio {...base}>
      <input
        type="date"
        value={valor ?? ''}
        min={minimo ?? undefined}
        onChange={(e) => onCambio(e.target.value === '' ? null : e.target.value)}
      />
    </Envoltorio>
  );
}

export interface Opcion {
  valor: string;
  etiqueta: string;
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
  /**
   * Si falla (lanza), el modal NO se cierra: muestra el motivo ahi mismo, a la vista, para
   * corregir y reintentar o cancelar. Solo se cierra cuando termina bien.
   */
  alConfirmar: (fecha?: string, casilla?: boolean) => void | Promise<void>;
  /** Texto de detalle que depende de la fecha elegida en el selector (se recalcula al cambiarla). */
  detalleSegunFecha?: (fecha: string) => string | undefined;
  /** Casilla de verificación opcional (p. ej. "reabrir también las asignaciones"); su valor llega a `alConfirmar`. */
  casilla?: { etiqueta: string; valorInicial: boolean };
  /** Se llama si se cierra sin confirmar (boton Cancelar o Escape). */
  alCancelar?: () => void;
  /**
   * Solo informa que la accion no se puede hacer: un unico boton para cerrar (con el texto de
   * `textoConfirmar`, p. ej. "Entendido"), sin ofrecer el boton de la accion.
   */
  soloAviso?: boolean;
}

/** El motivo de un error del servidor para mostrarlo en pantalla, junto o en lugar de su mensaje. */
export function mensajeDeError(e: unknown): string {
  if (e instanceof ErrorServidor && e.errores.length > 0) return e.errores.join(' ');
  return e instanceof Error ? e.message : String(e);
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
  const [marcada, setMarcada] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFecha(pedido?.campoFecha?.valorInicial ?? '');
    setMarcada(pedido?.casilla?.valorInicial ?? false);
    setError(null);
  }, [pedido]);

  if (pedido === null) return null;

  return (
    <div
      className="fondo-modal"
      role="dialog"
      aria-modal="true"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          pedido.alCancelar?.();
          onCerrar();
        }
      }}
    >
      <div className="modal">
        <h3>{pedido.titulo}</h3>
        <p>{pedido.mensaje}</p>
        {pedido.detalle !== undefined && (
          <p style={{ color: 'var(--texto-tenue)', fontSize: 16.5 }}>{pedido.detalle}</p>
        )}
        {pedido.detalleSegunFecha !== undefined && fecha !== '' && pedido.detalleSegunFecha(fecha) !== undefined && (
          <p style={{ color: 'var(--texto-tenue)', fontSize: 16.5 }}>{pedido.detalleSegunFecha(fecha)}</p>
        )}
        {pedido.soloAviso !== true && pedido.casilla !== undefined && (
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
            <input type="checkbox" checked={marcada} onChange={(e) => setMarcada(e.target.checked)} />
            {pedido.casilla.etiqueta}
          </label>
        )}
        {pedido.soloAviso !== true && pedido.campoFecha !== undefined && (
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
        {error !== null && (
          <div className="mensaje error" role="alert" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}
        <div className="acciones">
          {pedido.soloAviso === true ? (
            <button
              type="button"
              className="boton-secundario"
              onClick={() => {
                pedido.alCancelar?.();
                onCerrar();
              }}
            >
              {pedido.textoConfirmar}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="boton-secundario"
                onClick={() => {
                  pedido.alCancelar?.();
                  onCerrar();
                }}
                disabled={ocupado}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="boton-peligro"
                disabled={ocupado || (pedido.campoFecha !== undefined && fecha === '')}
                onClick={async () => {
                  setOcupado(true);
                  setError(null);
                  try {
                    await pedido.alConfirmar(
                      pedido.campoFecha !== undefined ? fecha : undefined,
                      pedido.casilla !== undefined ? marcada : undefined,
                    );
                    onCerrar();
                  } catch (e) {
                    setError(mensajeDeError(e));
                  } finally {
                    setOcupado(false);
                  }
                }}
              >
                {ocupado ? 'Aplicando...' : pedido.textoConfirmar}
              </button>
            </>
          )}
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
export function useOrden<T>(
  filas: readonly T[],
  inicial: keyof T & string,
  ascendenteInicial = true,
  /**
   * Valor por el que se ordena una columna cuando lo que se ve en pantalla no es el campo crudo
   * (p. ej. "(real)" en lugar de la fecha estimada, o el nombre del estado en lugar de su clave):
   * la columna tiene que ordenar por lo que muestra. `null` queda siempre al final.
   */
  valoresDeOrden: Partial<Record<string, (fila: T) => string | number | null>> = {},
) {
  const [columna, setColumna] = useState<string>(inicial);
  const [ascendente, setAscendente] = useState(ascendenteInicial);

  const ordenadas = useMemo(() => {
    const copia = [...filas];
    copia.sort((a, b) => {
      const derivado = valoresDeOrden[columna];
      const va = derivado !== undefined ? derivado(a) : (a as Record<string, unknown>)[columna];
      const vb = derivado !== undefined ? derivado(b) : (b as Record<string, unknown>)[columna];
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

  const encabezado = (
    clave: string,
    etiqueta: string,
    opciones?: { className?: string; titulo?: string },
  ): ReactNode => (
    <th
      className={opciones?.className}
      style={{ cursor: 'pointer', userSelect: 'none' }}
      onClick={() => alternar(clave)}
      title={opciones?.titulo ?? 'Ordenar por esta columna'}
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
