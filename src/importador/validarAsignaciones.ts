/**
 * Reglas de asignación del panel (sección 21 y regla de sobreasignación de la sección 7.1)
 * aplicadas a lo que escribe la importación (sección 24.6: la importación no puede meter un
 * dato que el sistema rechazaría si se cargara a mano).
 *
 * No duplica nada: llama a `validarAsignacion` del motor, la misma función que usa el panel al
 * guardar. Para eso trabaja sobre una base donde las asignaciones ya fueron escritas, así que
 * evalúa cada una contra TODAS las demás de la persona: las que vienen en el Excel y las que
 * ya existían (modos `omitir` y `actualizar`).
 */

import { validarAsignacion } from '../motor/reglas';
import type { DatosModelo } from '../motor/tipos';
import { ahora, type BaseDatos } from '../servidor/db';
import { cargarDatosModelo } from '../servidor/repositorio';
import type { Problema } from './importador';

/** Una asignación que la importación acaba de crear o actualizar en la base. */
export interface AsignacionEscrita {
  id: string;
  nombrePersona: string;
  /** Fila del Excel de la que salió, para poder señalarla. */
  fila: number;
}

/**
 * Devuelve los errores que el panel le pondría a cada una de las asignaciones indicadas.
 * La sobreasignación se informa una sola vez por persona: el detalle ya indica la semana y los
 * proyectos que chocan. Un error que ya figura en `problemasPrevios` (misma fila y mismo
 * mensaje) no se repite.
 */
export function problemasDeAsignaciones(
  db: BaseDatos,
  escritas: readonly AsignacionEscrita[],
  problemasPrevios: readonly Problema[] = [],
): Problema[] {
  const problemas: Problema[] = [];
  const datos = cargarDatosModelo(db);
  const hoy = ahora().slice(0, 10);
  const porId = new Map(datos.asignaciones.map((a) => [a.id, a]));
  const datosPorPersona = new Map<string, DatosModelo>();
  const personasInformadas = new Set<string>();

  /**
   * `validarSobreasignacion` calcula el factor estacional de TODA la plantilla en cada llamada
   * (cientos de milisegundos). Si todas las asignaciones de la persona son un porcentaje de la
   * persona, el factor no interviene (solo cuenta cuántos días está activa, que sale de su alta y
   * su baja), así que se le pasa solo esa persona y el resultado es el mismo, mucho más rápido.
   */
  const datosPara = (colaboradorId: string): DatosModelo => {
    const guardado = datosPorPersona.get(colaboradorId);
    if (guardado !== undefined) return guardado;
    const colaborador = datos.colaboradores.find((c) => c.id === colaboradorId);
    const soloPorcentajeDePersona = datos.asignaciones
      .filter((a) => a.colaboradorId === colaboradorId)
      .every((a) => a.modo === 'porcentaje' && a.porcentajeSobre !== 'proyecto');
    const elegidos =
      colaborador !== undefined && soloPorcentajeDePersona
        ? {
            ...datos,
            colaboradores: [colaborador],
            ausencias: datos.ausencias.filter((a) => a.colaboradorId === colaboradorId),
          }
        : datos;
    datosPorPersona.set(colaboradorId, elegidos);
    return elegidos;
  };

  for (const escrita of escritas) {
    const asignacion = porId.get(escrita.id);
    if (asignacion === undefined) continue;
    if (personasInformadas.has(asignacion.colaboradorId)) continue;

    const resultado = validarAsignacion(datosPara(asignacion.colaboradorId), asignacion, hoy);
    if (resultado.valido) continue;

    if (resultado.violaciones.length > 0) {
      personasInformadas.add(asignacion.colaboradorId);
      const peor = resultado.violaciones.reduce((p, v) => (v.excesoPuntos > p.excesoPuntos ? v : p));
      const detalle = peor.detalle.map((d) => `${d.nombre} ${d.porcentaje.toFixed(0)} %`).join(' + ');
      problemas.push({
        gravedad: 'error',
        hoja: 'Asignaciones_Proyecto',
        fila: escrita.fila,
        campo: 'Peso_Dedicacion',
        mensaje:
          `Sobreasignacion confirmada (seccion 7.1): ${escrita.nombrePersona} llega al ${peor.porcentajeTotal.toFixed(0)} % ` +
          `en la semana del ${peor.semana} (${detalle}). Excede en ${peor.excesoPuntos.toFixed(0)} puntos. ` +
          `Afecta ${resultado.violaciones.length} semana(s). Hay que corregir el porcentaje o las fechas antes de importar.`,
      });
      continue;
    }

    for (const mensaje of resultado.errores) {
      const repetido = problemasPrevios.some((p) => p.fila === escrita.fila && p.mensaje === mensaje);
      if (repetido) continue;
      problemas.push({
        gravedad: 'error',
        hoja: 'Asignaciones_Proyecto',
        fila: escrita.fila,
        campo: null,
        mensaje,
      });
    }
  }
  return problemas;
}
