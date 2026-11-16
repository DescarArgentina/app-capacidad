/**
 * Columnas mostrar/ocultar de Detalle por proyecto: qué se puede ocultar, cómo se
 * recuerda y qué pasa con datos guardados rotos.
 */

import { describe, expect, it } from 'vitest';

import {
  alternarColumna,
  cantidadVisibles,
  COLUMNA_OBLIGATORIA,
  COLUMNAS_DETALLE,
  guardarColumnasOcultas,
  leerColumnasOcultas,
  normalizarColumnasOcultas,
  type Almacen,
  type ClaveColumna,
} from './columnasDetalle';

function almacenEnMemoria(inicial?: string): Almacen & { valor: string | null } {
  const a = {
    valor: inicial ?? null,
    getItem: () => a.valor,
    setItem: (_c: string, v: string) => {
      a.valor = v;
    },
  };
  return a;
}

describe('columnas de Detalle por proyecto', () => {
  it('son 17, sin claves repetidas, y la obligatoria existe', () => {
    const claves = COLUMNAS_DETALLE.map((c) => c.clave);
    expect(claves.length).toBe(17);
    expect(new Set(claves).size).toBe(17);
    expect(claves).toContain(COLUMNA_OBLIGATORIA);
  });

  it('ocultar y volver a mostrar una columna', () => {
    const una = alternarColumna(new Set(), 'cliente');
    expect([...una]).toEqual(['cliente']);
    expect(cantidadVisibles(una)).toBe(16);
    expect(alternarColumna(una, 'cliente').size).toBe(0);
  });

  it('"Proyecto" no se puede ocultar', () => {
    expect(alternarColumna(new Set(), COLUMNA_OBLIGATORIA).size).toBe(0);
  });

  it('se pueden ocultar todas menos la obligatoria: queda una visible', () => {
    let ocultas = new Set<ClaveColumna>();
    for (const c of COLUMNAS_DETALLE) ocultas = alternarColumna(ocultas, c.clave);
    expect(cantidadVisibles(ocultas)).toBe(1);
    expect(ocultas.has(COLUMNA_OBLIGATORIA)).toBe(false);
  });

  it('no modifica el conjunto que recibe', () => {
    const original = new Set<ClaveColumna>(['cliente']);
    alternarColumna(original, 'area');
    expect([...original]).toEqual(['cliente']);
  });

  it('lo guardado se normaliza: claves desconocidas, repetidas, tipos raros y la obligatoria se descartan', () => {
    const r = normalizarColumnasOcultas(['cliente', 'cliente', 'inventada', 7, null, COLUMNA_OBLIGATORIA, 'area']);
    expect([...r].sort()).toEqual(['area', 'cliente']);
    for (const raro of [null, undefined, 'cliente', 5, {}, true]) {
      expect(normalizarColumnasOcultas(raro).size).toBe(0);
    }
  });

  it('se guarda y se lee lo mismo', () => {
    const almacen = almacenEnMemoria();
    guardarColumnasOcultas(new Set<ClaveColumna>(['cliente', 'eficiencia']), almacen);
    expect([...leerColumnasOcultas(almacen)].sort()).toEqual(['cliente', 'eficiencia']);
  });

  it('sin nada guardado, JSON roto o sin almacenamiento: se ve todo y no rompe', () => {
    expect(leerColumnasOcultas(almacenEnMemoria()).size).toBe(0);
    expect(leerColumnasOcultas(almacenEnMemoria('{no es json')).size).toBe(0);
    expect(leerColumnasOcultas(almacenEnMemoria('{"a":1}')).size).toBe(0);
    expect(leerColumnasOcultas(null).size).toBe(0);
    expect(() => guardarColumnasOcultas(new Set(['cliente']), null)).not.toThrow();
    const quePeta: Almacen = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('cuota');
      },
    };
    expect(leerColumnasOcultas(quePeta).size).toBe(0);
    expect(() => guardarColumnasOcultas(new Set(['cliente']), quePeta)).not.toThrow();
  });

  it('un dato guardado que oculta "Proyecto" no lo oculta al leerlo', () => {
    const almacen = almacenEnMemoria(JSON.stringify([COLUMNA_OBLIGATORIA, 'cliente']));
    expect([...leerColumnasOcultas(almacen)]).toEqual(['cliente']);
  });
});
