import { describe, expect, it } from 'vitest';

import { RegistroDeIdsRecreados } from './idsRecreados';

describe('RegistroDeIdsRecreados: deshacer en cadena tras "borrar + deshacer"', () => {
  it('un id sin reemplazo queda como estaba', () => {
    expect(new RegistroDeIdsRecreados().actual('a')).toBe('a');
  });

  it('el registro recreado se busca con su id nuevo', () => {
    const ids = new RegistroDeIdsRecreados();
    ids.reemplazar('viejo', 'nuevo');
    expect(ids.actual('viejo')).toBe('nuevo');
    expect(ids.actual('nuevo')).toBe('nuevo');
  });

  it('si se borró y recreó más de una vez, sigue la cadena hasta el último id', () => {
    const ids = new RegistroDeIdsRecreados();
    ids.reemplazar('a', 'b');
    ids.reemplazar('b', 'c');
    expect(ids.actual('a')).toBe('c');
  });

  it('un reemplazo por el mismo id o un ciclo no deja el programa colgado', () => {
    const ids = new RegistroDeIdsRecreados();
    ids.reemplazar('a', 'a');
    expect(ids.actual('a')).toBe('a');
    ids.reemplazar('x', 'y');
    ids.reemplazar('y', 'x');
    expect(['x', 'y']).toContain(ids.actual('x'));
  });
});
