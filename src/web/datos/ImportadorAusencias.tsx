/**
 * Importar ausencias y horas extra desde un Excel (Datos > Ajustes de horas).
 *
 * Flujo: descargar la plantilla (o usar un Excel con el mismo formato) -> elegir el archivo -> VISTA PREVIA
 * (no guarda nada) -> decidir lo que haga falta -> confirmar. Nunca se duplica ni se pisa nada en silencio:
 *  - semana ya cargada en la aplicacion: omitir (por omision), reemplazar o sumar;
 *  - persona y semana repetidas dentro del Excel: hay que elegir sumar las filas u omitirlas.
 */

import { useMemo, useRef, useState } from 'react';

import {
  analizarExcelDeAusencias,
  confirmarImportacionDeAusencias,
  descargarPlantillaAusencias,
  type AnalisisAusencias,
  type DecisionGrupo,
  type TodoLosDatos,
} from './api';
import { formatearFecha, formatearNumero } from '../formato';

type DecisionRepetida = 'sumar' | 'omitir';
type DecisionExistente = 'reemplazar' | 'sumar' | 'omitir';
type Grupo = AnalisisAusencias['grupos'][number];

const claveDe = (g: Pick<Grupo, 'colaboradorId' | 'semana'>): string => `${g.colaboradorId}|${g.semana}`;

interface Props {
  datos: TodoLosDatos;
  onRecargar: () => Promise<void>;
}

export function ImportadorAusencias({ datos, onRecargar }: Props) {
  const entrada = useRef<HTMLInputElement>(null);
  const [analisis, setAnalisis] = useState<AnalisisAusencias | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState('');
  const [repetidas, setRepetidas] = useState<Record<string, DecisionRepetida | undefined>>({});
  const [existentes, setExistentes] = useState<Record<string, DecisionExistente>>({});
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string[] | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const etiquetaDeTipo = useMemo(() => new Map(datos.tiposAusencia.map((t) => [t.clave, t.etiqueta])), [datos.tiposAusencia]);

  const textoDeHoras = (horasPorTipo: Record<string, number>, horasExtra: number): string => {
    const partes = [
      ...Object.entries(horasPorTipo).map(([tipo, h]) => `${etiquetaDeTipo.get(tipo) ?? tipo} ${formatearNumero(h, 2)} h`),
      ...(horasExtra > 0 ? [`Horas extra ${formatearNumero(horasExtra, 2)} h`] : []),
    ];
    return partes.length === 0 ? '—' : partes.join(', ');
  };

  const elegirArchivo = async (archivo: File | undefined): Promise<void> => {
    if (archivo === undefined) return;
    setLeyendo(true);
    setError(null);
    setResultado(null);
    try {
      const a = await analizarExcelDeAusencias(archivo);
      setAnalisis(a);
      setNombreArchivo(archivo.name);
      setRepetidas({});
      // Por omision, lo que ya esta cargado no se toca.
      setExistentes(Object.fromEntries(a.grupos.filter((g) => g.existente !== null).map((g) => [claveDe(g), 'omitir' as const])));
    } catch (e) {
      setAnalisis(null);
      setError((e as Error).message);
    } finally {
      setLeyendo(false);
      if (entrada.current !== null) entrada.current.value = '';
    }
  };

  const cancelar = (): void => {
    setAnalisis(null);
    setError(null);
  };

  const grupos = analisis?.grupos ?? [];
  const cantidadNuevas = grupos.filter((g) => g.existente === null).length;
  const cantidadExistentes = grupos.filter((g) => g.existente !== null).length;
  const cantidadRepetidas = grupos.filter((g) => g.repetida).length;
  const sinElegir = grupos.filter((g) => g.repetida && repetidas[claveDe(g)] === undefined).length;

  /** Que va a pasar con cada grupo segun lo elegido (para el resumen del boton). */
  const plan = useMemo(() => {
    const cuenta = { nuevas: 0, reemplazar: 0, sumar: 0, omitir: 0 };
    for (const g of grupos) {
      if (g.repetida && repetidas[claveDe(g)] === 'omitir') {
        cuenta.omitir += 1;
      } else if (g.existente === null) {
        cuenta.nuevas += 1;
      } else {
        cuenta[existentes[claveDe(g)] ?? 'omitir'] += 1;
      }
    }
    return cuenta;
  }, [grupos, repetidas, existentes]);

  const aplicarAExistentes = (decision: DecisionExistente): void => {
    setExistentes(Object.fromEntries(grupos.filter((g) => g.existente !== null).map((g) => [claveDe(g), decision])));
  };

  const confirmar = async (): Promise<void> => {
    if (analisis === null || sinElegir > 0) return;
    setGuardando(true);
    setError(null);
    try {
      const decisiones: DecisionGrupo[] = grupos.map((g) => ({
        colaboradorId: g.colaboradorId,
        semana: g.semana,
        filas: g.filas.map((f) => ({ horasPorTipo: f.horasPorTipo, horasExtra: f.horasExtra })),
        ...(g.repetida ? { repetida: repetidas[claveDe(g)] } : {}),
        ...(g.existente !== null ? { existente: existentes[claveDe(g)] ?? 'omitir' } : {}),
      }));
      const r = await confirmarImportacionDeAusencias(decisiones);
      const lineas = [
        `Importación terminada: ${r.nuevas} nuevas, ${r.reemplazadas} reemplazadas, ${r.sumadas} sumadas, ${r.omitidas} omitidas.`,
        ...r.errores.map((e) => `No se cargó — ${e}`),
      ];
      setResultado(lineas);
      setAnalisis(null);
      await onRecargar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className="panel">
      <h2>Importar ausencias y horas extra desde Excel</h2>
      <div className="cuerpo">
        <p style={{ marginTop: 0, color: 'var(--texto-suave)', fontSize: 16.5 }}>
          Cargá muchas ausencias y horas extra de una sola vez. Primero se muestra una vista previa y recién ahí se confirma:
          nada se guarda ni se duplica sin que lo decidas.
        </p>
        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer' }}>Ver el formato exacto del Excel</summary>
          <div style={{ fontSize: 16, lineHeight: 1.5, marginTop: 8 }}>
            <p style={{ margin: '4px 0' }}>
              Una hoja con los encabezados <strong>en la fila 1</strong>, tal cual (la plantilla ya los trae), y los datos desde la fila 2:
            </p>
            <div className="tabla-envoltorio">
              <table className="datos">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Nombre_Persona</th>
                    {datos.tiposAusencia.map((t) => (
                      <th key={t.clave}>Horas_{t.etiqueta.replace(/[^A-Za-z0-9]/g, '')}</th>
                    ))}
                    <th>Horas_Extra_Semana</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>03/03/2026</td>
                    <td>Juan Pérez</td>
                    {datos.tiposAusencia.map((t, i) => (
                      <td key={t.clave}>{i === 0 ? '16' : ''}</td>
                    ))}
                    <td>4</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul style={{ margin: '8px 0', paddingLeft: 20 }}>
              <li>
                <strong>Fecha:</strong> cualquier día de la semana (dd/mm/aaaa, aaaa-mm-dd o fecha de Excel). Se asigna a la semana de ese día.
              </li>
              <li>
                <strong>Nombre_Persona:</strong> el nombre del colaborador como figura en la aplicación (no distingue mayúsculas ni tildes).
              </li>
              <li>
                <strong>Horas_…:</strong> una columna por tipo de ausencia, con las horas de esa semana (se pueden dejar vacías). <strong>Horas_Extra_Semana:</strong> horas
                extra de esa semana.
              </li>
              <li>Una fila = una persona en una semana, con al menos una hora. Las horas no pueden ser negativas.</li>
            </ul>
          </div>
        </details>

        <div className="acciones" style={{ marginTop: 0 }}>
          <button type="button" className="boton-secundario" onClick={() => void descargarPlantillaAusencias().catch((e: Error) => setError(e.message))}>
            Descargar plantilla de Excel
          </button>
          <button type="button" className="boton-primario" disabled={leyendo || guardando} onClick={() => entrada.current?.click()}>
            {leyendo ? 'Leyendo el Excel...' : 'Importar desde Excel'}
          </button>
          <input
            ref={entrada}
            type="file"
            accept=".xlsx"
            style={{ display: 'none' }}
            aria-label="Elegir el Excel de ausencias y horas extra"
            onChange={(e) => void elegirArchivo(e.target.files?.[0])}
          />
        </div>

        {error !== null && (
          <div className="mensaje error" style={{ marginTop: 12 }}>
            {error}
          </div>
        )}
        {resultado !== null && (
          <div className={resultado.length > 1 ? 'mensaje advertencia' : 'mensaje info'} style={{ marginTop: 12 }}>
            {resultado.map((l) => (
              <div key={l}>{l}</div>
            ))}
          </div>
        )}

        {analisis !== null && (
          <div style={{ marginTop: 16 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>Vista previa de “{nombreArchivo}”</h3>
            <p style={{ margin: '0 0 8px' }}>
              Se leyeron {analisis.filasLeidas} filas: <strong>{cantidadNuevas}</strong> semanas nuevas, <strong>{cantidadExistentes}</strong> ya cargadas en la aplicación,{' '}
              <strong>{cantidadRepetidas}</strong> repetidas dentro del Excel y <strong>{analisis.problemas.filter((p) => p.fila !== null).length}</strong> filas con problemas
              (esas no se importan).
            </p>

            {analisis.problemas.length > 0 && (
              <div className="mensaje error" style={{ marginBottom: 12, maxHeight: 180, overflow: 'auto' }}>
                {analisis.problemas.map((p, i) => (
                  <div key={i}>{p.fila === null ? p.mensaje : `Fila ${p.fila}: ${p.mensaje}`}</div>
                ))}
              </div>
            )}

            {grupos.length > 0 && (
              <>
                {cantidadExistentes > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span>Para todas las semanas ya cargadas:</span>
                    <div className="segmentado">
                      {(
                        [
                          ['omitir', 'Omitir'],
                          ['reemplazar', 'Reemplazar'],
                          ['sumar', 'Sumar'],
                        ] as const
                      ).map(([valor, etiqueta]) => (
                        <button key={valor} type="button" onClick={() => aplicarAExistentes(valor)}>
                          {etiqueta}
                        </button>
                      ))}
                    </div>
                    <span style={{ color: 'var(--texto-tenue)', fontSize: 15 }}>
                      Omitir = no se toca · Reemplazar = pisa las horas de esa semana · Sumar = se agregan a lo que ya hay
                    </span>
                  </div>
                )}

                <div className="tabla-envoltorio" style={{ maxHeight: 460 }}>
                  <table className="datos">
                    <thead>
                      <tr>
                        <th className="alinear-izquierda">Persona</th>
                        <th>Semana (lunes)</th>
                        <th className="alinear-izquierda">Lo que trae el Excel</th>
                        <th className="alinear-izquierda">Ya cargado</th>
                        <th className="alinear-izquierda">Qué hacer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grupos.map((g) => {
                        const k = claveDe(g);
                        return (
                          <tr key={k}>
                            <td style={{ textAlign: 'left' }}>{g.colaborador}</td>
                            <td>{formatearFecha(g.semana)}</td>
                            <td style={{ textAlign: 'left' }}>
                              {g.filas.map((f) => (
                                <div key={f.fila}>
                                  {g.repetida && <span style={{ color: 'var(--texto-tenue)' }}>Fila {f.fila}: </span>}
                                  {textoDeHoras(f.horasPorTipo, f.horasExtra)}
                                </div>
                              ))}
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              {g.existente === null ? (
                                <span className="marca-estado activo">Nueva</span>
                              ) : (
                                <>
                                  <span className="marca-estado revisar">Ya cargada</span>
                                  <div>{textoDeHoras(g.existente.horasPorTipo, g.existente.horasExtra)}</div>
                                </>
                              )}
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              {g.repetida && (
                                <div style={{ marginBottom: g.existente !== null ? 6 : 0 }}>
                                  <div style={{ color: 'var(--alerta)', fontSize: 14.5, whiteSpace: 'normal', maxWidth: 300 }}>
                                    Error: el Excel repite a esta persona en la misma semana (filas {g.filas.map((f) => f.fila).join(' y ')}).
                                  </div>
                                  <select
                                    value={repetidas[k] ?? ''}
                                    aria-label={`Qué hacer con las filas repetidas de ${g.colaborador}`}
                                    onChange={(e) => setRepetidas((prev) => ({ ...prev, [k]: (e.target.value || undefined) as DecisionRepetida | undefined }))}
                                  >
                                    <option value="">Elegir…</option>
                                    <option value="sumar">Sumar las filas</option>
                                    <option value="omitir">Omitir (la cargo a mano)</option>
                                  </select>
                                </div>
                              )}
                              {g.existente !== null && !(g.repetida && repetidas[k] === 'omitir') && (
                                <select
                                  value={existentes[k] ?? 'omitir'}
                                  aria-label={`Qué hacer con la semana ya cargada de ${g.colaborador}`}
                                  onChange={(e) => setExistentes((prev) => ({ ...prev, [k]: e.target.value as DecisionExistente }))}
                                >
                                  <option value="omitir">Omitir (no se toca)</option>
                                  <option value="reemplazar">Reemplazar las horas</option>
                                  <option value="sumar">Sumar a lo que hay</option>
                                </select>
                              )}
                              {g.existente === null && !g.repetida && <span style={{ color: 'var(--texto-tenue)' }}>Se carga</span>}
                              {g.existente === null && g.repetida && repetidas[k] === 'sumar' && (
                                <span style={{ color: 'var(--texto-tenue)' }}>Se carga la suma</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {sinElegir > 0 && (
                  <div className="mensaje advertencia" style={{ marginTop: 10 }}>
                    Hay {sinElegir} {sinElegir === 1 ? 'persona repetida' : 'personas repetidas'} en el Excel: elegí si sumar las filas u omitirlas para poder
                    importar.
                  </div>
                )}
              </>
            )}

            <div className="acciones">
              <button type="button" className="boton-primario" disabled={guardando || sinElegir > 0 || grupos.length === 0} onClick={() => void confirmar()}>
                {guardando
                  ? 'Importando...'
                  : `Importar (${plan.nuevas} nuevas, ${plan.reemplazar} a reemplazar, ${plan.sumar} a sumar, ${plan.omitir} omitidas)`}
              </button>
              <button type="button" className="boton-secundario" disabled={guardando} onClick={cancelar}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
