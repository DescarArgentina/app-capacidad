import { describe, expect, it } from 'vitest';

import { mismoRango, rangoFechasPorOmision } from './rangoFechas';

describe('rangoFechasPorOmision: el rango único al que vuelve "Restablecer filtros"', () => {
  it('va 26 semanas hacia atrás y 52 hacia adelante de la semana actual', () => {
    // 2026-11-09 es lunes: 26 semanas antes es el 2026-05-11 y 52 después el 2027-11-08.
    expect(rangoFechasPorOmision('2026-11-09')).toEqual({ desde: '2026-05-11', hasta: '2027-11-08' });
  });

  it('cae siempre en lunes si la semana actual es un lunes (no se corre por el cambio de horario)', () => {
    for (const semana of ['2026-01-05', '2026-03-30', '2026-10-26', '2027-02-01']) {
      const { desde, hasta } = rangoFechasPorOmision(semana);
      expect(new Date(`${desde}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(new Date(`${hasta}T00:00:00Z`).getUTCDay()).toBe(1);
    }
  });

  it('es el mismo para cualquier pantalla: dos llamadas con la misma semana dan el mismo rango', () => {
    expect(mismoRango(rangoFechasPorOmision('2026-11-09'), rangoFechasPorOmision('2026-11-09'))).toBe(true);
  });
});
