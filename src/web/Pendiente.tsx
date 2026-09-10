/**
 * Marcador de las vistas todavía no construidas.
 *
 * En lugar de una pantalla vacía, dice exactamente qué va a contener y de qué sección
 * del documento sale, para que se vea el alcance completo y qué falta.
 */

interface Props {
  titulo: string;
  seccion: string;
  descripcion: string;
  contenido: string[];
}

export function Pendiente({ titulo, seccion, descripcion, contenido }: Props) {
  return (
    <div className="pendiente">
      <span className="marca">Todavia no construida</span>
      <h3>{titulo}</h3>
      <p>
        {descripcion} ({seccion} del documento).
      </p>
      <p style={{ marginBottom: 8, fontWeight: 600, color: 'var(--texto)' }}>Va a incluir:</p>
      <ul>
        {contenido.map((linea) => (
          <li key={linea}>{linea}</li>
        ))}
      </ul>
    </div>
  );
}
