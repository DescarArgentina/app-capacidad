/**
 * Tabla auditable del factor estacional (secciones 9 y 20.2): por área / subárea y trimestre
 * fiscal, el factor que calculó el motor y la base histórica con la que lo calculó (semanas de
 * historia, horas base y horas netas), para poder auditar el número y no solo confiar en él.
 *
 * Se muestra en Detalle por proyecto (donde la sección 20.2 la pide) y en Resumen trimestral,
 * junto al pivot Área × Trimestre. Solo da formato: todos los números vienen del motor único
 * a través de la capa de vistas (sección 24.5).
 */

import { useMemo } from 'react';

import type { FilaAuditoriaFactor } from '../motor/vistas';
import { useOrden } from './datos/primitivos';
import { formatearFecha, formatearFechaOSino, formatearNumero, formatearPorcentaje } from './formato';

/** Trimestre fiscal (D8 revisado): Q1 arranca en septiembre. */
const ETIQUETA_TRIMESTRE: Record<number, string> = {
  1: 'Q1 (set-nov)',
  2: 'Q2 (dic-feb)',
  3: 'Q3 (mar-may)',
  4: 'Q4 (jun-ago)',
};

function origenDelFactor(f: FilaAuditoriaFactor): string {
  if (f.semanasDeHistoria > 0) return 'Historial propio';
  return f.usaFactorDelArea ? 'Sin historia propia: usa el del área' : 'Sin historia: neutro (100 %)';
}

export function TablaFactorEstacional({ filas }: { filas: FilaAuditoriaFactor[] }) {
  const ordenables = useMemo(
    () =>
      filas.map((f) => ({
        ...f,
        subareaNombre: f.subarea ?? '',
        trimestre: ETIQUETA_TRIMESTRE[f.numeroTrimestre] ?? `Q${f.numeroTrimestre}`,
        origen: origenDelFactor(f),
      })),
    [filas],
  );
  const { ordenadas, encabezado } = useOrden(ordenables, 'area');

  return (
    <section className="panel">
      <h2>Factor estacional: base histórica por área / subárea y trimestre</h2>
      <p className="subtitulo-panel">
        Para cada área y subárea, el factor que el sistema aplica a las semanas futuras de cada trimestre fiscal (horas
        efectivamente disponibles sobre horas base teóricas del historial, sección 9) y la base con la que lo calculó:
        cuántas semanas de historia, cuántas horas base y cuántas horas netas. Donde todavía no hay historia se ve
        explícito: la subárea usa el factor de su área, y el área el neutro (100 %).
      </p>
      <div className="tabla-envoltorio" style={{ maxHeight: 460 }}>
        <table className="datos">
          <thead>
            <tr>
              {encabezado('area', 'Area', { className: 'alinear-izquierda' })}
              {encabezado('subareaNombre', 'Subarea', { className: 'alinear-izquierda' })}
              {encabezado('numeroTrimestre', 'Trimestre', { className: 'alinear-izquierda' })}
              {encabezado('factor', 'Factor')}
              {encabezado('semanasDeHistoria', 'Semanas de historia', {
                titulo: 'Cantidad de semanas ya transcurridas con las que se calculó el factor (n)',
              })}
              {encabezado('horasBase', 'Horas base históricas', {
                titulo: 'Horas teóricas de esas semanas, sin descuentos',
              })}
              {encabezado('horasNetas', 'Horas netas históricas', {
                titulo: 'Horas efectivamente disponibles en esas semanas, netas de ausencias y horas extra',
              })}
              {encabezado('primeraSemana', 'Primera semana')}
              {encabezado('ultimaSemana', 'Última semana')}
              {encabezado('origen', 'Origen del factor', { className: 'alinear-izquierda' })}
            </tr>
          </thead>
          <tbody>
            {ordenadas.map((f) => (
              <tr
                key={`${f.area}|${f.subarea ?? ''}|${f.numeroTrimestre}`}
                className={f.semanasDeHistoria === 0 ? 'factor-sin-historia' : undefined}
              >
                <td style={{ textAlign: 'left' }}>{f.area}</td>
                <td style={{ textAlign: 'left' }}>{f.subarea ?? 'Toda el área'}</td>
                <td style={{ textAlign: 'left' }}>{f.trimestre}</td>
                <td>{formatearPorcentaje(f.factor * 100)}</td>
                <td>{f.semanasDeHistoria}</td>
                <td>{f.semanasDeHistoria === 0 ? '—' : formatearNumero(f.horasBase, 1)}</td>
                <td>{f.semanasDeHistoria === 0 ? '—' : formatearNumero(f.horasNetas, 1)}</td>
                <td>{f.primeraSemana === null ? '—' : formatearFecha(f.primeraSemana)}</td>
                <td>{formatearFechaOSino(f.ultimaSemana)}</td>
                <td style={{ textAlign: 'left' }}>{f.origen}</td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={10} style={{ textAlign: 'center', color: 'var(--texto-tenue)' }}>
                  Todavía no hay historial suficiente para calcular el factor estacional.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
