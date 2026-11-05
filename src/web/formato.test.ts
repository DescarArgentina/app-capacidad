import { describe, expect, it } from 'vitest';

import {
  colaboradorVigente,
  etiquetaArea,
  formatearFecha,
  formatearHoras,
  formatearMensaje,
  formatearNumero,
  formatearPorcentaje,
  quitarReferenciasInternas,
} from './formato';

describe('números y porcentajes es-AR: siempre coma decimal', () => {
  it('usa coma decimal y punto de miles, sin decimales sobrantes', () => {
    expect(formatearNumero(8.5)).toBe('8,5');
    expect(formatearNumero(8)).toBe('8');
    expect(formatearNumero(12345.6)).toBe('12.345,6');
    expect(formatearNumero(98.8049, 2)).toBe('98,8');
  });

  it('el porcentaje lleva espacio antes del signo y un decimal como máximo', () => {
    expect(formatearPorcentaje(98.8)).toBe('98,8 %');
    expect(formatearPorcentaje(98.8049)).toBe('98,8 %');
    expect(formatearPorcentaje(8.6)).toBe('8,6 %');
    expect(formatearPorcentaje(100)).toBe('100 %');
    expect(formatearPorcentaje(null)).toBe('—');
    expect(formatearPorcentaje(undefined)).toBe('—');
  });

  it('las horas se pueden pedir con o sin unidad', () => {
    expect(formatearHoras(12345.4)).toBe('12.345');
    expect(formatearHoras(12345.5, 1, true)).toBe('12.345,5 h');
    expect(formatearHoras(null)).toBe('—');
  });
});

describe('formatearMensaje: pasa a formato de pantalla lo que arma el servidor', () => {
  it('convierte las fechas ISO a dd/mm/aaaa', () => {
    expect(formatearMensaje('Juan tiene 50 h en la semana del 2026-01-05.')).toBe(
      'Juan tiene 50 h en la semana del 05/01/2026.',
    );
    expect(formatearMensaje('Desde 2026-02-02 hasta 2026-03-31')).toBe('Desde 02/02/2026 hasta 31/03/2026');
    expect(formatearMensaje('(2026-12-31)')).toBe('(31/12/2026)');
  });

  it('no toca lo que no es una fecha completa y válida', () => {
    expect(formatearMensaje('Id 2026-99-99')).toBe('Id 2026-99-99');
    expect(formatearMensaje('Lote 12026-01-05')).toBe('Lote 12026-01-05');
    expect(formatearMensaje('2026-01-05T10:00:00Z')).toBe('2026-01-05T10:00:00Z');
    expect(formatearMensaje('Sin fechas ni números.')).toBe('Sin fechas ni números.');
  });

  it('pasa a coma los decimales pegados a % o a h, y solo esos', () => {
    expect(formatearMensaje('queda al 98.80 % de su capacidad')).toBe('queda al 98,80 % de su capacidad');
    expect(formatearMensaje('faltan 12.5 h y 8.6 %')).toBe('faltan 12,5 h y 8,6 %');
    expect(formatearMensaje('Proyecto v1.2 listo')).toBe('Proyecto v1.2 listo');
    expect(formatearMensaje('hay 3 horas')).toBe('hay 3 horas');
  });
});

describe('quitarReferenciasInternas: las notas "(D6, D14)" no son para quien usa la pantalla', () => {
  it('saca una o varias referencias entre paréntesis y deja el texto prolijo', () => {
    expect(
      quitarReferenciasInternas('Jornada semanal estandar (lunes a viernes). Escala las horas de feriado (D6, D14).'),
    ).toBe('Jornada semanal estandar (lunes a viernes). Escala las horas de feriado.');
    expect(quitarReferenciasInternas('Objetivo de horas ocupadas por semana (D22). Valor absoluto en horas.')).toBe(
      'Objetivo de horas ocupadas por semana. Valor absoluto en horas.',
    );
    expect(quitarReferenciasInternas('Escala (D6 y D14)')).toBe('Escala');
  });

  it('no toca paréntesis normales ni textos sin referencias', () => {
    expect(quitarReferenciasInternas('Eficiencia (0 a 1)')).toBe('Eficiencia (0 a 1)');
    expect(quitarReferenciasInternas('Sin referencias')).toBe('Sin referencias');
  });
});

describe('colaboradorVigente: con baja futura todavía trabaja', () => {
  const hoy = '2026-11-05';
  it('sin baja o con baja futura sigue vigente', () => {
    expect(colaboradorVigente({ fechaBaja: null }, hoy)).toBe(true);
    expect(colaboradorVigente({ fechaBaja: '2026-12-31' }, hoy)).toBe(true);
    expect(colaboradorVigente({ fechaBaja: '2026-11-06' }, hoy)).toBe(true);
  });

  it('con baja hoy o antes ya no', () => {
    expect(colaboradorVigente({ fechaBaja: '2026-11-05' }, hoy)).toBe(false);
    expect(colaboradorVigente({ fechaBaja: '2026-01-01' }, hoy)).toBe(false);
  });
});

describe('etiquetas y fechas', () => {
  it('un único separador entre área y subárea', () => {
    expect(etiquetaArea('Simulacion', 'Procesos')).toBe('Simulacion / Procesos');
    expect(etiquetaArea('Diseño', null)).toBe('Diseño');
  });

  it('las fechas van dd/mm/aaaa', () => {
    expect(formatearFecha('2026-11-05')).toBe('05/11/2026');
    expect(formatearFecha(null)).toBe('');
  });
});
