/**
 * Piezas compartidas por los gráficos semanales (Resumen semanal, sección 20.1, e impacto de
 * cotizaciones, 20.3): la línea del objetivo, el marcador de la semana en curso que exige
 * la sección 20, las tarjetas y el globo con el detalle de cada semana. Un solo lugar, para
 * que las dos pantallas se vean y se comporten igual.
 */

import { Line, ReferenceLine, type TooltipContentProps } from 'recharts';

import { formatearFecha, formatearNumero } from './formato';

/** `dd/mm` de una semana: la etiqueta corta del eje horizontal. */
export function etiquetaSemana(semana: string): string {
  const [, mes, dia] = semana.split('-');
  return `${dia}/${mes}`;
}

/** Línea del objetivo (o punto de equilibrio) de horas ocupadas, escalonada semana a semana. */
export function elementoObjetivo(dataKey = 'objetivoHoras') {
  return (
    <Line
      key="objetivo"
      type="stepAfter"
      dataKey={dataKey}
      name="Objetivo"
      stroke="var(--equilibrio)"
      strokeWidth={2}
      dot={false}
      activeDot={false}
    />
  );
}

/** Línea vertical que marca dónde está parada la semana en curso (`x` es el valor del eje). */
export function elementoSemanaActual(x: string) {
  return (
    <ReferenceLine
      key="semana-actual"
      x={x}
      stroke="var(--semana-actual)"
      strokeDasharray="5 4"
      strokeWidth={1.5}
      label={{
        value: 'semana en curso',
        position: 'insideTopRight',
        style: { fontSize: 14, fill: 'var(--semana-actual)' },
      }}
    />
  );
}

interface PropsTarjeta {
  etiqueta: string;
  /** `null` cuando el dato no aplica (ej. Eficiencia sin un unico proyecto filtrado). */
  valor: number | null;
  unidad?: string;
  nota?: string;
  aviso?: boolean;
  enteroSinUnidad?: boolean;
  formatoValor?: (valor: number) => string;
}

export function Tarjeta({ etiqueta, valor, unidad, nota, aviso, enteroSinUnidad, formatoValor }: PropsTarjeta) {
  return (
    <div className={aviso === true ? 'tarjeta aviso' : 'tarjeta'}>
      <div className="etiqueta">{etiqueta}</div>
      <div className="valor">
        {valor === null ? '—' : (formatoValor ?? ((v: number) => formatearNumero(v, 0)))(valor)}
        {valor !== null && (unidad ?? (enteroSinUnidad === true ? '' : 'h')) !== '' && (
          // Espacio duro entre el numero y la unidad: "55,4 %", "680 h".
          <span className="unidad">{'\u00a0'}{unidad ?? 'h'}</span>
        )}
      </div>
      {nota !== undefined && <div className="nota">{nota}</div>}
    </div>
  );
}

/** Cómo se llama cada parte de la barra en el globo (cambia entre el Tablero y Cotizaciones). */
export interface EtiquetasGlobo {
  proyectos: string;
  cotizaciones: string;
  libres: string;
  /** Si es `true`, la fila de cotizaciones se muestra siempre y no solo cuando hay horas. */
  siempreCotizaciones?: boolean;
}

const ETIQUETAS_TABLERO: EtiquetasGlobo = {
  proyectos: 'Ocupadas por proyectos',
  cotizaciones: 'De cotizaciones',
  libres: 'Libres',
};

/** Globo con el detalle de una semana al pasar el mouse sobre el gráfico. */
export function Globo({
  active,
  payload,
  etiquetas = ETIQUETAS_TABLERO,
}: Partial<TooltipContentProps<number, string>> & { etiquetas?: EtiquetasGlobo }) {
  if (active !== true || payload === undefined || payload.length === 0) return null;
  const fila = payload[0]?.payload as
    | {
        semana: string;
        capacidadTotal: number;
        horasProyectos: number;
        horasCotizaciones: number;
        horasOcupadas: number;
        horasLibres: number;
        objetivoHoras: number;
        bajoObjetivo: boolean;
        horasFaltantesParaObjetivo: number;
        esSemanaActual: boolean;
      }
    | undefined;
  if (fila === undefined) return null;
  const h = (v: number): string => `${formatearNumero(v, 1)} h`;

  return (
    <div className="tooltip">
      <div className="titulo">
        Semana del {formatearFecha(fila.semana)}
        {fila.esSemanaActual && ' · en curso'}
      </div>
      <div className="fila">
        <span>Capacidad</span>
        <span className="n">{h(fila.capacidadTotal)}</span>
      </div>
      <div className="fila">
        <span>{etiquetas.proyectos}</span>
        <span className="n">{h(fila.horasProyectos)}</span>
      </div>
      {(etiquetas.siempreCotizaciones === true || fila.horasCotizaciones > 0.01) && (
        <div className="fila">
          <span>{etiquetas.cotizaciones}</span>
          <span className="n">{h(fila.horasCotizaciones)}</span>
        </div>
      )}
      <div className="fila">
        <span>{etiquetas.libres}</span>
        <span className="n">{h(fila.horasLibres)}</span>
      </div>
      <div className="fila">
        <span>Objetivo</span>
        <span className="n">{h(fila.objetivoHoras)}</span>
      </div>
      {fila.bajoObjetivo && (
        <div className="fila destacado">
          <span>Faltan para el objetivo</span>
          <span className="n">{h(fila.horasFaltantesParaObjetivo)}</span>
        </div>
      )}
    </div>
  );
}
