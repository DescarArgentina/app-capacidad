import { describe, expect, it } from 'vitest';

import { resumenImportacionTerminada, resumenVistaPrevia, textoBotonImportar } from './textosImportacion';

describe('importador de ausencias: concordancia de singular y plural', () => {
  it('el resumen final no dice "1 nuevas"', () => {
    expect(resumenImportacionTerminada({ nuevas: 1, reemplazadas: 1, sumadas: 1, omitidas: 1 })).toBe(
      'Importación terminada: 1 nueva, 1 reemplazada, 1 sumada, 1 omitida.',
    );
    expect(resumenImportacionTerminada({ nuevas: 3, reemplazadas: 0, sumadas: 2, omitidas: 12 })).toBe(
      'Importación terminada: 3 nuevas, 0 reemplazadas, 2 sumadas, 12 omitidas.',
    );
  });

  it('la vista previa concuerda con cada cantidad', () => {
    expect(
      resumenVistaPrevia({ filasLeidas: 1, nuevas: 1, existentes: 0, repetidas: 1, filasConProblemas: 1 }),
    ).toBe(
      'Se leyó 1 fila: 1 semana nueva, 0 ya cargadas en la aplicación, 1 repetida dentro del Excel y 1 fila con problemas (esa no se importa).',
    );
    expect(
      resumenVistaPrevia({ filasLeidas: 12, nuevas: 8, existentes: 2, repetidas: 0, filasConProblemas: 2 }),
    ).toBe(
      'Se leyeron 12 filas: 8 semanas nuevas, 2 ya cargadas en la aplicación, 0 repetidas dentro del Excel y 2 filas con problemas (esas no se importan).',
    );
  });

  it('el botón de importar también concuerda', () => {
    expect(textoBotonImportar({ nuevas: 1, reemplazar: 1, sumar: 0, omitir: 1 })).toBe(
      'Importar (1 nueva, 1 a reemplazar, 0 a sumar, 1 omitida)',
    );
    expect(textoBotonImportar({ nuevas: 5, reemplazar: 0, sumar: 2, omitir: 3 })).toBe(
      'Importar (5 nuevas, 0 a reemplazar, 2 a sumar, 3 omitidas)',
    );
  });
});
