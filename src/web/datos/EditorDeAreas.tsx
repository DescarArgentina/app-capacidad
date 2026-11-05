/**
 * Editor de las areas de un proyecto o cotizacion. Con una sola area es el par Area /
 * Subarea de siempre. Con varias, cada una lleva sus horas (o su porcentaje del total, que
 * son dos formas de cargar lo mismo): todas tienen que sumar las horas del proyecto.
 */

import { formatearNumero } from '../formato';
import { SelectorUnico } from '../SelectorMultiple';
import type { AreaListada } from './api';
import { CampoNumero } from './primitivos';

export interface FilaDeArea {
  areaId: string | null;
  subareaId: string | null;
  /** Solo se usa con 2 o mas areas. */
  horas: number | null;
}

export const FILA_DE_AREA_VACIA: FilaDeArea = { areaId: null, subareaId: null, horas: null };

const TOLERANCIA = 0.005;
const redondear = (n: number): number => Math.round(n * 100) / 100;

/** Lo que hay que mandarle al servidor: el area principal y la lista (vacia si es una sola). */
export function datosDeAreasParaEnviar(filas: readonly FilaDeArea[]): { areaId: string; subareaId: string | null; areas: Array<{ areaId: string; subareaId: string | null; horas: number }> } {
  const primera = filas[0]!;
  return {
    areaId: primera.areaId!,
    subareaId: primera.subareaId,
    areas:
      filas.length >= 2
        ? filas.map((f) => ({ areaId: f.areaId!, subareaId: f.subareaId, horas: f.horas! }))
        : [],
  };
}

/** Errores de las areas antes de mandarlas (el servidor vuelve a validar todo). */
export function validarFilasDeAreas(
  catalogo: readonly AreaListada[],
  filas: readonly FilaDeArea[],
  horasTotales: number | null,
): string[] {
  const errores: string[] = [];
  if (filas.length === 0 || filas.some((f) => f.areaId === null)) {
    errores.push(filas.length >= 2 ? 'Todas las areas tienen que tener un area elegida.' : 'Hay que elegir un area.');
    return errores;
  }
  if (filas.length < 2) return errores;

  const nombre = (id: string | null): string => catalogo.find((a) => a.id === id)?.nombre ?? 'area';
  const vistas = new Set<string>();
  for (const f of filas) {
    const clave = `${f.areaId}|${f.subareaId ?? ''}`;
    if (vistas.has(clave)) errores.push(`${nombre(f.areaId)} esta repetida: cada area o subarea va una sola vez.`);
    vistas.add(clave);
    if (f.horas === null || f.horas <= 0) errores.push(`Las horas de ${nombre(f.areaId)} tienen que ser mayores que cero.`);
  }
  if (horasTotales !== null && errores.length === 0) {
    const suma = filas.reduce((s, f) => s + (f.horas ?? 0), 0);
    if (Math.abs(suma - horasTotales) > TOLERANCIA) {
      errores.push(
        `Las horas de las areas suman ${formatearNumero(suma, 2)} h y tienen que sumar exactamente las ${formatearNumero(horasTotales, 2)} h del total.`,
      );
    }
  }
  return errores;
}

interface Props {
  catalogo: readonly AreaListada[];
  filas: readonly FilaDeArea[];
  onCambio: (filas: FilaDeArea[]) => void;
  /** Horas totales del proyecto/cotizacion (para los porcentajes y el control de la suma). */
  horasTotales: number | null;
  /** "Horas presupuestadas" o "Horas totales": para el texto de ayuda. */
  etiquetaTotal: string;
}

export function EditorDeAreas({ catalogo, filas, onCambio, horasTotales, etiquetaTotal }: Props) {
  const opcionesArea = catalogo.map((a) => ({ valor: a.id, etiqueta: a.nombre }));
  const subareasDe = (areaId: string | null) =>
    (catalogo.find((a) => a.id === areaId)?.subareas ?? []).map((s) => ({ valor: s.id, etiqueta: s.nombre }));
  const varias = filas.length >= 2;
  const suma = filas.reduce((s, f) => s + (f.horas ?? 0), 0);
  const diferencia = horasTotales === null ? null : redondear(horasTotales - suma);

  const cambiar = (indice: number, cambios: Partial<FilaDeArea>): void =>
    onCambio(filas.map((f, i) => (i === indice ? { ...f, ...cambios } : f)));

  const agregar = (): void => {
    // Al pasar de una a dos areas, la primera se queda con todas las horas: de ahi se reparte.
    const primera = filas.length === 1 ? [{ ...filas[0]!, horas: horasTotales }] : [...filas];
    onCambio([...primera, { ...FILA_DE_AREA_VACIA }]);
  };

  const quitar = (indice: number): void => {
    const restantes = filas.filter((_, i) => i !== indice);
    // Si queda una sola, vuelve a ser un proyecto comun (sus horas son el total).
    onCambio(restantes.length === 1 ? [{ ...restantes[0]!, horas: null }] : restantes);
  };

  return (
    <div className="campo ancho-total editor-areas">
      <div className="editor-areas-filas">
        {filas.map((f, i) => (
          <div className={varias ? 'editor-areas-fila con-horas' : 'editor-areas-fila'} key={i}>
            <SelectorUnico
              etiqueta="Area"
              requerido
              anchoMinimo={120}
              valor={f.areaId}
              opciones={opcionesArea}
              textoVacio="Elegir area..."
              onCambio={(areaId) => cambiar(i, { areaId, subareaId: null })}
            />
            <SelectorUnico
              etiqueta="Subarea"
              anchoMinimo={120}
              valor={f.subareaId}
              opciones={subareasDe(f.areaId)}
              textoVacio="Sin subarea"
              onCambio={(subareaId) => cambiar(i, { subareaId })}
            />
            {varias && (
              <>
                <CampoNumero
                  etiqueta="Horas"
                  minimo={0}
                  valor={f.horas}
                  onCambio={(horas) => cambiar(i, { horas })}
                />
                <CampoNumero
                  etiqueta="% del total"
                  minimo={0}
                  maximo={100}
                  paso={0.01}
                  valor={horasTotales !== null && horasTotales > 0 && f.horas !== null ? redondear((f.horas / horasTotales) * 100) : null}
                  onCambio={(porcentaje) =>
                    cambiar(i, {
                      horas: porcentaje === null || horasTotales === null ? null : redondear((porcentaje * horasTotales) / 100),
                    })
                  }
                />
                <div className="campo campo-quitar">
                  <label>&nbsp;</label>
                  <button type="button" className="boton-fila peligro" onClick={() => quitar(i)}>
                    Quitar
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="editor-areas-pie">
        <button type="button" className="boton-secundario" onClick={agregar}>
          + Agregar otra area
        </button>
        {varias && horasTotales !== null && (
          <span
            className={diferencia !== null && Math.abs(diferencia) <= TOLERANCIA ? 'suma-ok' : 'suma-mal'}
            role="status"
          >
            {diferencia === null || Math.abs(diferencia) <= TOLERANCIA
              ? `Repartidas las ${formatearNumero(horasTotales, 2)} h`
              : diferencia > 0
                ? `Faltan repartir ${formatearNumero(diferencia, 2)} h de las ${formatearNumero(horasTotales, 2)} h`
                : `Te pasaste por ${formatearNumero(-diferencia, 2)} h sobre las ${formatearNumero(horasTotales, 2)} h`}
          </span>
        )}
      </div>
      <span className="ayuda-campo">
        {varias
          ? `Cada area cubre su parte con la capacidad de su propia area. Las horas de todas tienen que sumar las ${etiquetaTotal}.`
          : 'Si el trabajo lo hacen varias areas, agregalas y repartí las horas entre ellas.'}
      </span>
    </div>
  );
}
