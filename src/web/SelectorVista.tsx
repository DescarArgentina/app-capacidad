/**
 * Selector de "Vista" dentro de la pestaña Tablero (Resumen semanal / Detalle por
 * proyecto / Resumen trimestral). Vive en su propio archivo (en vez de en App.tsx)
 * porque cada componente de vista lo renderiza junto con sus propios Filtros, uno
 * arriba del otro (a pedido del usuario).
 */

/** Vistas dentro de la pestaña Tablero. */
export type VistaTablero = 'semanal' | 'proyectos' | 'trimestral';

export const VISTAS_TABLERO: Array<{ id: VistaTablero; etiqueta: string }> = [
  { id: 'semanal', etiqueta: 'Resumen semanal' },
  { id: 'proyectos', etiqueta: 'Detalle por proyecto' },
  { id: 'trimestral', etiqueta: 'Resumen trimestral' },
];

interface Props {
  vista: VistaTablero;
  onCambiarVista: (vista: VistaTablero) => void;
}

export function SelectorVista({ vista, onCambiarVista }: Props) {
  return (
    <section className="panel">
      <div className="cuerpo barra-vista">
        <div className="campo" style={{ minWidth: 0 }}>
          <label>Vista</label>
          <div className="segmentado">
            {VISTAS_TABLERO.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={vista === v.id}
                onClick={() => onCambiarVista(v.id)}
              >
                {v.etiqueta}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
