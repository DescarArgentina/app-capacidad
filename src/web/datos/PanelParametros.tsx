/** Edición de los parámetros generales del modelo (sección 21). */

import { useEffect, useRef, useState } from 'react';

import { actualizarParametro, ErrorServidor, type ParametroListado, type TodoLosDatos } from './api';
import { useRegistrarDeshacer } from '../deshacer';
import { quitarReferenciasInternas } from '../formato';


interface Props {
  datos: TodoLosDatos;
  onRecargar: () => Promise<void>;
}

/** Nombre legible de cada parametro por su clave: tambien lo usa la pantalla de Auditoria. */
export const ETIQUETAS_PARAMETRO: Record<string, string> = {
  objetivo_ocupacion: 'Objetivo de ocupación (%)',
  // Los dos objetivos en horas ya no existen (D55): la etiqueta queda para que Auditoría muestre bien los cambios viejos.
  objetivo_horas_semana: 'Objetivo de horas ocupadas (h/semana)',
  objetivo_horas_trimestre: 'Objetivo de horas ocupadas (h/trimestre)',
  eficiencia_base: 'Eficiencia base (%)',
  horizonte_semanas: 'Horizonte de proyección (semanas)',
  jornada_estandar_semanal: 'Jornada estándar semanal (h)',
};
const ETIQUETAS = ETIQUETAS_PARAMETRO;

/**
 * La eficiencia base se escribe y se ve como porcentaje ("80" o "80 %"), aunque el sistema la guarda como
 * fraccion (0,8): la conversion se hace solo en esta pantalla.
 */
const esPorcentaje = (clave: string): boolean => clave === 'eficiencia_base' || clave === 'objetivo_ocupacion';

/** Lo que se muestra en el campo para el valor guardado. */
export function textoDeValor(clave: string, valor: number): string {
  if (!esPorcentaje(clave)) return String(valor);
  return `${String(Math.round(valor * 10000) / 100).replace('.', ',')} %`;
}

/** Lo que el usuario escribio, como numero guardable (NaN si no se entiende). "80", "80%", "80 %" y "80,5" valen. */
export function valorDeTexto(clave: string, texto: string): number {
  const limpio = texto.replace('%', '').replace(/\s/g, '').replace(',', '.');
  const numero = limpio === '' ? Number.NaN : Number(limpio);
  return esPorcentaje(clave) ? numero / 100 : numero;
}

const mismoValor = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/**
 * La aclaracion que se cargo en la base puede traer notas para quien programa ("(D6, D14)"):
 * en pantalla (y al editarla) se muestra sin ellas. Las de la eficiencia hablan en fracciones (0 a 1):
 * se muestran en porcentaje, que es como se carga.
 */
const descripcionParaMostrar = (descripcion: string | null, clave = ''): string | null => {
  if (descripcion === null) return null;
  const limpia = quitarReferenciasInternas(descripcion);
  return esPorcentaje(clave)
    ? limpia.replace('(0 a 1)', '(0 a 100 %)').replace(/0[.,]8 = 80 ?%/, '80 %')
    : limpia;
};

function Fila({
  parametro,
  onGuardado,
}: {
  parametro: ParametroListado;
  onGuardado: () => Promise<void>;
}) {
  const registrarDeshacer = useRegistrarDeshacer();
  const [texto, setTexto] = useState(textoDeValor(parametro.clave, parametro.valor));
  const [guardando, setGuardando] = useState(false);
  // Cada error se muestra junto al campo que lo causó: el del valor bajo el valor, el de la aclaración bajo la aclaración.
  const [errorValor, setErrorValor] = useState<string | null>(null);
  const [errorDescripcion, setErrorDescripcion] = useState<string | null>(null);
  const [conflictoValor, setConflictoValor] = useState(false);
  const valorMostrado = useRef(parametro.valor);
  const ignorarProximoValor = useRef(false);

  const [editandoDescripcion, setEditandoDescripcion] = useState(false);
  const [textoDescripcion, setTextoDescripcion] = useState(descripcionParaMostrar(parametro.descripcion, parametro.clave) ?? '');
  const [guardandoDescripcion, setGuardandoDescripcion] = useState(false);
  const [conflictoDescripcion, setConflictoDescripcion] = useState(false);
  const descripcionMostrada = useRef(parametro.descripcion);
  const ignorarProximaDescripcion = useRef(false);

  // Sección 23: si el auto-refresh de fondo trae un valor distinto al que se ve en
  // pantalla, y hay un cambio sin guardar, no lo pisa en silencio — avisa. Si no habia
  // ningun cambio propio, sincroniza sin problema (es lo que ya hacia antes). El propio
  // guardado de esta fila tambien cambia `parametro.valor` al recargar: se ignora esa
  // vuelta puntual (ver `ignorarProximoValor`) para no marcarse conflicto a si misma.
  useEffect(() => {
    if (parametro.valor === valorMostrado.current) return;
    if (ignorarProximoValor.current) {
      ignorarProximoValor.current = false;
    } else {
      const numeroTexto = valorDeTexto(parametro.clave, texto);
      const hayEdicionPropia = Number.isFinite(numeroTexto) && !mismoValor(numeroTexto, valorMostrado.current);
      if (hayEdicionPropia) setConflictoValor(true);
      else setTexto(textoDeValor(parametro.clave, parametro.valor));
    }
    valorMostrado.current = parametro.valor;
  }, [parametro.valor, parametro.clave, texto]);

  useEffect(() => {
    if (parametro.descripcion === descripcionMostrada.current) return;
    if (ignorarProximaDescripcion.current) {
      ignorarProximaDescripcion.current = false;
    } else if (editandoDescripcion) {
      setConflictoDescripcion(true);
    } else {
      setTextoDescripcion(descripcionParaMostrar(parametro.descripcion, parametro.clave) ?? '');
    }
    descripcionMostrada.current = parametro.descripcion;
  }, [parametro.descripcion, editandoDescripcion]);

  const cambio = !mismoValor(valorDeTexto(parametro.clave, texto), parametro.valor);

  const guardar = async (): Promise<void> => {
    const valor = valorDeTexto(parametro.clave, texto);
    if (!Number.isFinite(valor)) {
      setErrorValor('Tiene que ser un número.');
      return;
    }
    if (parametro.clave === 'eficiencia_base' && (valor <= 0 || valor > 1)) {
      setErrorValor('La eficiencia base va de más de 0 a 100 % (por ejemplo 80 %).');
      return;
    }
    if (parametro.clave === 'objetivo_ocupacion' && (valor < 0 || valor > 1)) {
      setErrorValor('El objetivo de ocupación va de 0 a 100 % (por ejemplo 80 %).');
      return;
    }
    const valorAnterior = parametro.valor;
    setGuardando(true);
    setErrorValor(null);
    try {
      await actualizarParametro(parametro.clave, { valor, modificadoEn: parametro.modificadoEn });
      ignorarProximoValor.current = true;
      setConflictoValor(false);
      setTexto(textoDeValor(parametro.clave, valor));
      await onGuardado();
      registrarDeshacer({
        descripcion: `edición de "${ETIQUETAS[parametro.clave] ?? parametro.clave}"`,
        deshacer: async () => {
          await actualizarParametro(parametro.clave, { valor: valorAnterior });
          await onGuardado();
        },
      });
    } catch (e) {
      setErrorValor((e as ErrorServidor).message);
    } finally {
      setGuardando(false);
    }
  };

  const guardarDescripcion = async (): Promise<void> => {
    setGuardandoDescripcion(true);
    setErrorDescripcion(null);
    try {
      await actualizarParametro(parametro.clave, { descripcion: textoDescripcion, modificadoEn: parametro.modificadoEn });
      ignorarProximaDescripcion.current = true;
      setConflictoDescripcion(false);
      await onGuardado();
      setEditandoDescripcion(false);
    } catch (e) {
      setErrorDescripcion((e as ErrorServidor).message);
    } finally {
      setGuardandoDescripcion(false);
    }
  };

  const cancelarDescripcion = (): void => {
    setTextoDescripcion(descripcionParaMostrar(parametro.descripcion, parametro.clave) ?? '');
    setEditandoDescripcion(false);
    setConflictoDescripcion(false);
    setErrorDescripcion(null);
  };

  return (
    <tr>
      <td style={{ textAlign: 'left', verticalAlign: 'top' }}>
        {ETIQUETAS[parametro.clave] ?? parametro.clave}
        {editandoDescripcion ? (
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 420 }}>
            <textarea
              value={textoDescripcion}
              onChange={(e) => setTextoDescripcion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') cancelarDescripcion();
              }}
              autoFocus
              style={{ fontSize: 16, minHeight: 50 }}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="boton-fila"
                onClick={() => void guardarDescripcion()}
                disabled={guardandoDescripcion}
              >
                {guardandoDescripcion ? 'Guardando...' : 'Guardar'}
              </button>
              <button type="button" className="boton-fila" onClick={cancelarDescripcion} disabled={guardandoDescripcion}>
                Cancelar
              </button>
            </div>
            {conflictoDescripcion && (
              <div style={{ color: '#9a5b12', fontSize: 14.5 }}>
                Alguien más cambió esta aclaración mientras la editabas. Si guardás ahora, no se va a
                guardar — cancelá y volvé a abrirla para ver la versión más reciente.
              </div>
            )}
          </div>
        ) : (
          <div
            className="ayuda-campo"
            style={{ marginTop: 3, cursor: 'pointer', maxWidth: 560 }}
            title="Doble click para editar esta aclaración"
            onDoubleClick={() => setEditandoDescripcion(true)}
          >
            {descripcionParaMostrar(parametro.descripcion, parametro.clave) ?? <em>(sin aclaración — doble click para agregar una)</em>}
          </div>
        )}
        {errorDescripcion !== null && <div className="error-celda">{errorDescripcion}</div>}
      </td>
      <td style={{ verticalAlign: 'top' }}>
        <input
          type="text"
          inputMode="decimal"
          value={texto}
          aria-label={`Valor de "${ETIQUETAS[parametro.clave] ?? parametro.clave}"`}
          onChange={(e) => {
            setTexto(e.target.value);
            setErrorValor(null);
          }}
          style={{ width: 110, textAlign: 'right' }}
        />
        {errorValor !== null && <div className="error-celda" style={{ maxWidth: 220 }}>{errorValor}</div>}
        {conflictoValor && (
          <div style={{ color: '#9a5b12', fontSize: 14, marginTop: 3, maxWidth: 220 }}>
            Alguien más cambió este valor mientras lo editabas. Guardar va a fallar.
          </div>
        )}
      </td>
      <td style={{ verticalAlign: 'top' }}>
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
      <h2>Parámetros generales</h2>
      <div className="cuerpo">
        <p style={{ color: 'var(--texto-suave)', fontSize: 16.5, marginTop: 0 }}>
          Estos valores los usa el motor único de cálculo en toda la aplicación. El objetivo de
          ocupación también se puede editar con doble click directamente desde el
          Resumen trimestral.
        </p>
        <div className="tabla-envoltorio">
          <table className="datos">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Parámetro</th>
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
