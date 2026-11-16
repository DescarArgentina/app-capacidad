/**
 * La eficiencia base se escribe como porcentaje ("80", "80 %") y se guarda como fraccion (0,8);
 * el resto de los parametros no cambia.
 */

import { describe, expect, it } from 'vitest';

import { textoDeValor, valorDeTexto } from './PanelParametros';

describe('eficiencia base como porcentaje', () => {
  it('se muestra como porcentaje', () => {
    expect(textoDeValor('eficiencia_base', 0.8)).toBe('80 %');
    expect(textoDeValor('eficiencia_base', 1)).toBe('100 %');
    expect(textoDeValor('eficiencia_base', 0.855)).toBe('85,5 %');
    expect(textoDeValor('eficiencia_base', 0.07)).toBe('7 %');
  });

  it('acepta "80", "80%", "80 %" y "80,5" y lo guarda como fraccion', () => {
    for (const t of ['80', '80%', '80 %', ' 80 % ']) expect(valorDeTexto('eficiencia_base', t)).toBeCloseTo(0.8, 9);
    expect(valorDeTexto('eficiencia_base', '80,5%')).toBeCloseTo(0.805, 9);
    expect(valorDeTexto('eficiencia_base', '100')).toBe(1);
  });

  it('lo que no es un numero no se entiende', () => {
    expect(Number.isNaN(valorDeTexto('eficiencia_base', ''))).toBe(true);
    expect(Number.isNaN(valorDeTexto('eficiencia_base', 'abc'))).toBe(true);
  });

  it('un valor fuera de 0 a 100 % queda fuera del rango que acepta el sistema', () => {
    expect(valorDeTexto('eficiencia_base', '150')).toBeGreaterThan(1); // la pantalla lo rechaza antes de guardar
    expect(valorDeTexto('eficiencia_base', '0')).toBe(0);
  });

  it('ida y vuelta: lo que se muestra se vuelve a entender igual', () => {
    for (const v of [0.8, 0.5, 0.855, 1, 0.01]) {
      expect(valorDeTexto('eficiencia_base', textoDeValor('eficiencia_base', v))).toBeCloseTo(v, 9);
    }
  });

  it('los demas parametros siguen igual (sin porcentaje)', () => {
    expect(textoDeValor('jornada_estandar_semanal', 45)).toBe('45');
    expect(valorDeTexto('jornada_estandar_semanal', '45,5')).toBe(45.5);
  });

  it('el objetivo de ocupacion tambien se escribe y se ve como porcentaje (D55)', () => {
    expect(textoDeValor('objetivo_ocupacion', 0.8)).toBe('80 %');
    expect(valorDeTexto('objetivo_ocupacion', '80')).toBeCloseTo(0.8, 9);
    expect(valorDeTexto('objetivo_ocupacion', '85,5 %')).toBeCloseTo(0.855, 9);
    expect(valorDeTexto('objetivo_ocupacion', textoDeValor('objetivo_ocupacion', 0.65))).toBeCloseTo(0.65, 9);
  });
});
