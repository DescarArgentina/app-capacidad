/** Edición de los parámetros generales del modelo (sección 21). */

import { useEffect, useState } from 'react';

import { actualizarParametro, ErrorServidor, type ParametroListado, type TodoLosDatos } from './api';

interface Props {
  datos: TodoLosDatos;
  onRecargar: () => Promise<void>;
}

const ETIQUETAS: Record<string, string> = {
  objetivo_horas_semana: 'Objetivo de horas ocupadas (h/semana)',
  eficiencia_base: 'Eficiencia base (0 a 1)',
  horizonte_semanas: 'Horizonte de proyeccion (semanas)',
  jornada_estandar_semanal: 'Jornada estandar semanal (h)',
  k_estacional: 'Ponderacion del factor estacional (k, en semanas)',
};

function Fila({
  parametro,
  onGuardado,
}: {
  parametro: ParametroListado;
  onGuardado: () => Promise<void>;
}) {
  const [texto, setTexto] = useState(String(parametro.valor));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTexto(String(parametro.valor));
  }, [parametro.valor]);

  const cambio = Number(texto.replace(',', '.')) !== parametro.valor;

  const guardar = async (): Promise<void> => {
    const valor = Number(texto.replace(',', '.'));
    if (!Number.isFinite(valor)) {
      setError('Tiene que ser un numero.');
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      await actualizarParametro(parametro.clave, valor);
      await onGuardado();
    } catch (e) {
      setError((e as ErrorServidor).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <tr>
      <td style={{ textAlign: 'left' }}>
        {ETIQUETAS[parametro.clave] ?? parametro.clave}
        {parametro.descripcion !== null && (
          <div className="ayuda-campo" style={{ marginTop: 3 }}>
            {parametro.descripcion}
          </div>
        )}
        {error !== null && <div style={{ color: 'var(--alerta)', fontSize: 12, marginTop: 3 }}>{error}</div>}
      </td>
      <td>
        <input
          type="text"
          inputMode="decimal"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          style={{ width: 110, textAlign: 'right' }}
        />
      </td>
      <td>
        <button
          type="button"
          className="boton-fila"
          onClick={() => void guardar()}
          disabled={guardando || !cambio}
        >
          {guardando ? 'Guardando...' : 'Guardar'}
        </button>
      </td>
    </tr>
  );
}

export function PanelParametros({ datos, onRecargar }: Props) {
  return (
    <section className="panel">
      <h2>Parametros generales</h2>
      <div className="cuerpo">
        <p style={{ color: 'var(--texto-suave)', fontSize: 13, marginTop: 0 }}>
          Estos valores los usa el motor unico de calculo en toda la aplicacion. El objetivo de
          horas tambien se puede editar directamente desde el Tablero.
        </p>
        <div className="tabla-envoltorio">
          <table className="datos">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Parametro</th>
                <th>Valor</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {datos.parametros.map((p) => (
                <Fila key={p.clave} parametro={p} onGuardado={onRecargar} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
