import { describe, expect, it } from 'vitest';

import {
  aISO,
  diaDeCorteEnSemana,
  diaDeSemanaISO,
  diasHabilesDeSemanaEn,
  diferenciaEnDias,
  domingoDe,
  esDiaHabil,
  fraccionHabilDeSemana,
  lunesDe,
  numeroTrimestreDe,
  rangoTocaSemana,
  restarIntervalos,
  semanasDesde,
  semanasEnTrimestre,
  semanasEntre,
  sumarDias,
  trimestreDe,
  viernesDe,
} from './calendario';

describe('aritmetica de fechas', () => {
  it('rechaza formatos y fechas inexistentes', () => {
    expect(() => lunesDe('10/09/2026')).toThrow(/formato YYYY-MM-DD/);
    expect(() => lunesDe('2026-02-30')).toThrow(/inexistente/);
  });

  it('no se corre por zona horaria al ida y vuelta', () => {
    for (const iso of ['2026-01-01', '2026-03-29', '2026-10-25', '2026-12-31']) {
      expect(aISO(new Date(`${iso}T00:00:00Z`))).toBe(iso);
    }
  });

  it('suma dias cruzando meses y anios', () => {
    expect(sumarDias('2026-01-31', 1)).toBe('2026-02-01');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2024-02-28', 1)).toBe('2024-02-29'); // anio bisiesto
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('calcula diferencias en dias con signo', () => {
    expect(diferenciaEnDias('2026-09-07', '2026-09-10')).toBe(3);
    expect(diferenciaEnDias('2026-09-10', '2026-09-07')).toBe(-3);
    expect(diferenciaEnDias('2026-09-10', '2026-09-10')).toBe(0);
  });
});

describe('semanas y dias habiles (D6)', () => {
  it('numera los dias segun ISO: lunes = 1, domingo = 7', () => {
    expect(diaDeSemanaISO('2026-09-07')).toBe(1); // lunes
    expect(diaDeSemanaISO('2026-09-10')).toBe(4); // jueves
    expect(diaDeSemanaISO('2026-09-12')).toBe(6); // sabado
    expect(diaDeSemanaISO('2026-09-13')).toBe(7); // domingo
  });

  it('ancla cualquier fecha al lunes de su semana', () => {
    // 2026-09-07 es lunes; toda la semana cae en ese lunes, incluido el domingo.
    for (const dia of [
      '2026-09-07',
      '2026-09-10',
      '2026-09-11',
      '2026-09-12',
      '2026-09-13',
    ]) {
      expect(lunesDe(dia)).toBe('2026-09-07');
    }
    expect(lunesDe('2026-09-14')).toBe('2026-09-14');
  });

  it('ubica el viernes y el domingo de la semana', () => {
    expect(viernesDe('2026-09-10')).toBe('2026-09-11');
    expect(domingoDe('2026-09-10')).toBe('2026-09-13');
  });

  it('trata sabado y domingo como no habiles: el sabado trabajado va como hora extra', () => {
    expect(esDiaHabil('2026-09-11')).toBe(true); // viernes
    expect(esDiaHabil('2026-09-12')).toBe(false); // sabado
    expect(esDiaHabil('2026-09-13')).toBe(false); // domingo
  });

  it('enumera semanas de punta a punta, inclusive', () => {
    expect(semanasEntre('2026-09-10', '2026-09-28')).toEqual([
      '2026-09-07',
      '2026-09-14',
      '2026-09-21',
      '2026-09-28',
    ]);
    expect(semanasEntre('2026-09-10', '2026-09-10')).toEqual(['2026-09-07']);
    expect(semanasEntre('2026-09-28', '2026-09-10')).toEqual([]);
  });

  it('genera un horizonte de N semanas', () => {
    expect(semanasDesde('2026-09-10', 3)).toEqual(['2026-09-07', '2026-09-14', '2026-09-21']);
    expect(semanasDesde('2026-09-10', 0)).toEqual([]);
  });
});

describe('prorrateo de semanas parciales (D5, seccion 10)', () => {
  it('un proyecto que arranca miercoles cubre 3 de los 5 dias habiles de esa semana', () => {
    const semana = '2026-09-07'; // lunes
    const arrancaMiercoles = fraccionHabilDeSemana(semana, { desde: '2026-09-09', hasta: null });
    expect(arrancaMiercoles).toBeCloseTo(0.6, 10);

    const arrancaLunes = fraccionHabilDeSemana(semana, { desde: '2026-09-07', hasta: null });
    expect(arrancaLunes).toBe(1);
  });

  it('un deadline que cae martes solo cubre hasta ese martes, no la semana entera', () => {
    const semana = '2026-09-07';
    expect(fraccionHabilDeSemana(semana, { desde: null, hasta: '2026-09-08' })).toBeCloseTo(0.4, 10);
  });

  it('ignora los dias no habiles al prorratear', () => {
    const semana = '2026-09-07';
    // Rango que arranca el sabado: no toca ningun dia habil de esa semana.
    expect(fraccionHabilDeSemana(semana, { desde: '2026-09-12', hasta: '2026-09-13' })).toBe(0);
    // Un rango que termina el domingo cubre la semana habil completa.
    expect(fraccionHabilDeSemana(semana, { desde: null, hasta: '2026-09-13' })).toBe(1);
  });

  it('devuelve los dias habiles concretos del tramo', () => {
    expect(diasHabilesDeSemanaEn('2026-09-07', { desde: '2026-09-09', hasta: '2026-09-10' })).toEqual([
      '2026-09-09',
      '2026-09-10',
    ]);
  });

  it('detecta si un rango toca la semana', () => {
    expect(rangoTocaSemana('2026-09-07', { desde: '2026-09-11', hasta: null })).toBe(true);
    expect(rangoTocaSemana('2026-09-07', { desde: '2026-09-14', hasta: null })).toBe(false);
    expect(rangoTocaSemana('2026-09-07', { desde: null, hasta: '2026-09-04' })).toBe(false);
  });
});

describe('fecha exacta de finalizacion dentro de la semana (seccion 10)', () => {
  const semanaCompleta = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11'];

  it('devuelve un dia exacto, no "la semana tal"', () => {
    expect(diaDeCorteEnSemana(semanaCompleta, 0.2)).toBe('2026-09-07'); // 1 de 5 dias
    expect(diaDeCorteEnSemana(semanaCompleta, 0.4)).toBe('2026-09-08'); // 2 de 5
    expect(diaDeCorteEnSemana(semanaCompleta, 1)).toBe('2026-09-11'); // toda la semana
  });

  it('una fraccion de dia termina dentro de ese dia, no al cierre del anterior', () => {
    expect(diaDeCorteEnSemana(semanaCompleta, 0.25)).toBe('2026-09-08'); // 1,25 dias
    expect(diaDeCorteEnSemana(semanaCompleta, 0.01)).toBe('2026-09-07');
  });

  it('respeta los dias realmente disponibles, no siempre los cinco', () => {
    const desdeMiercoles = ['2026-09-09', '2026-09-10', '2026-09-11'];
    expect(diaDeCorteEnSemana(desdeMiercoles, 1 / 3)).toBe('2026-09-09');
    expect(diaDeCorteEnSemana(desdeMiercoles, 1)).toBe('2026-09-11');
  });

  it('se planta en los bordes en lugar de devolver una fecha invalida', () => {
    expect(diaDeCorteEnSemana([], 0.5)).toBeNull();
    expect(diaDeCorteEnSemana(semanaCompleta, 0)).toBe('2026-09-07');
    expect(diaDeCorteEnSemana(semanaCompleta, 5)).toBe('2026-09-11');
    expect(diaDeCorteEnSemana(semanaCompleta, -1)).toBe('2026-09-07');
  });
});

describe('trimestres fiscales, arrancan en septiembre (base del factor estacional, D8)', () => {
  it('Q1 = set-oct-nov, Q2 = dic-ene-feb, Q3 = mar-abr-may, Q4 = jun-jul-ago', () => {
    expect(trimestreDe('2025-09-01')).toEqual({ anio: 2026, numero: 1, clave: '2026-Q1' });
    expect(trimestreDe('2025-11-30')).toEqual({ anio: 2026, numero: 1, clave: '2026-Q1' });
    expect(trimestreDe('2025-12-01')).toEqual({ anio: 2026, numero: 2, clave: '2026-Q2' });
    expect(trimestreDe('2026-01-01')).toEqual({ anio: 2026, numero: 2, clave: '2026-Q2' });
    expect(trimestreDe('2026-02-28')).toEqual({ anio: 2026, numero: 2, clave: '2026-Q2' });
    expect(trimestreDe('2026-03-01')).toEqual({ anio: 2026, numero: 3, clave: '2026-Q3' });
    expect(trimestreDe('2026-05-31')).toEqual({ anio: 2026, numero: 3, clave: '2026-Q3' });
    expect(trimestreDe('2026-06-01')).toEqual({ anio: 2026, numero: 4, clave: '2026-Q4' });
    expect(trimestreDe('2026-08-31')).toEqual({ anio: 2026, numero: 4, clave: '2026-Q4' });
  });

  it('el año fiscal se nombra por el año en que termina (agosto), no en el que arranca', () => {
    // Septiembre a diciembre de 2025 ya pertenecen al año fiscal 2026.
    expect(trimestreDe('2025-09-01').anio).toBe(2026);
    expect(trimestreDe('2025-12-31').anio).toBe(2026);
    expect(trimestreDe('2026-08-31').anio).toBe(2026);
  });

  it('expone el numero de trimestre sin el anio, para proyectar de un anio fiscal a otro', () => {
    expect(numeroTrimestreDe('2024-08-15')).toBe(4); // agosto: Q4 fiscal (jun-jul-ago)
    expect(numeroTrimestreDe('2026-08-15')).toBe(4);
    expect(numeroTrimestreDe('2026-09-15')).toBe(1); // septiembre: arranca el Q1 fiscal
  });

  it('semanasEnTrimestre coincide con contar a mano, agrupando por trimestre, un rango largo de semanas', () => {
    const semanas = semanasEntre('2024-01-01', '2028-12-31');
    const conteo = new Map<string, number>();
    for (const s of semanas) {
      const t = trimestreDe(s);
      conteo.set(t.clave, (conteo.get(t.clave) ?? 0) + 1);
    }
    const claves = [...conteo.keys()].sort();
    // Se descarta el primer y el ultimo trimestre del rango de prueba: seguro estan
    // recortados por los bordes de ese rango, no son un caso valido para comparar.
    for (const clave of claves.slice(1, -1)) {
      const [anioTexto, numeroTexto] = clave.split('-Q');
      expect(semanasEnTrimestre(Number(anioTexto), Number(numeroTexto))).toBe(conteo.get(clave));
    }
  });

  it('semanasEnTrimestre da 13 o 14 semanas segun como caigan los lunes ese anio', () => {
    for (let numero = 1; numero <= 4; numero++) {
      expect(semanasEnTrimestre(2026, numero)).toBeGreaterThanOrEqual(13);
      expect(semanasEnTrimestre(2026, numero)).toBeLessThanOrEqual(14);
    }
  });
});

describe('restarIntervalos: tramos activos de un rango con exclusiones (pausas, D32)', () => {
  const BASE_ABIERTO = { desde: '2026-01-01', hasta: null };
  const BASE_CERRADO = { desde: '2026-01-01', hasta: '2026-01-31' };

  it('sin exclusiones, devuelve el rango base sin tocar', () => {
    expect(restarIntervalos(BASE_ABIERTO, [])).toEqual([BASE_ABIERTO]);
    expect(restarIntervalos(BASE_CERRADO, [])).toEqual([BASE_CERRADO]);
  });

  it('una pausa cerrada en el medio parte el rango en dos tramos activos', () => {
    const r = restarIntervalos(BASE_CERRADO, [{ desde: '2026-01-10', hasta: '2026-01-15' }]);
    expect(r).toEqual([
      { desde: '2026-01-01', hasta: '2026-01-09' },
      { desde: '2026-01-16', hasta: '2026-01-31' },
    ]);
  });

  it('una pausa todavia activa (hasta null) corta el rango ahi: no hay tramo despues', () => {
    const r = restarIntervalos(BASE_ABIERTO, [{ desde: '2026-01-10', hasta: null }]);
    expect(r).toEqual([{ desde: '2026-01-01', hasta: '2026-01-09' }]);
  });

  it('una pausa que arranca el mismo dia que el rango no deja tramo antes', () => {
    const r = restarIntervalos(BASE_CERRADO, [{ desde: '2026-01-01', hasta: '2026-01-05' }]);
    expect(r).toEqual([{ desde: '2026-01-06', hasta: '2026-01-31' }]);
  });

  it('una pausa que termina el mismo dia que el rango no deja tramo despues', () => {
    const r = restarIntervalos(BASE_CERRADO, [{ desde: '2026-01-25', hasta: '2026-01-31' }]);
    expect(r).toEqual([{ desde: '2026-01-01', hasta: '2026-01-24' }]);
  });

  it('una pausa que cubre todo el rango lo deja vacio', () => {
    const r = restarIntervalos(BASE_CERRADO, [{ desde: '2025-12-01', hasta: '2026-02-28' }]);
    expect(r).toEqual([]);
  });

  it('una pausa totalmente fuera del rango (antes o despues) no le hace nada', () => {
    expect(restarIntervalos(BASE_CERRADO, [{ desde: '2025-01-01', hasta: '2025-06-01' }])).toEqual([
      BASE_CERRADO,
    ]);
    expect(restarIntervalos(BASE_CERRADO, [{ desde: '2026-06-01', hasta: '2026-12-31' }])).toEqual([
      BASE_CERRADO,
    ]);
  });

  it('varias pausas separadas dejan varios tramos activos, en orden', () => {
    const r = restarIntervalos(BASE_CERRADO, [
      { desde: '2026-01-20', hasta: '2026-01-22' },
      { desde: '2026-01-10', hasta: '2026-01-12' },
    ]);
    expect(r).toEqual([
      { desde: '2026-01-01', hasta: '2026-01-09' },
      { desde: '2026-01-13', hasta: '2026-01-19' },
      { desde: '2026-01-23', hasta: '2026-01-31' },
    ]);
  });

  it('pausas superpuestas o adyacentes se combinan sin dejar huecos ni tramos vacios', () => {
    const r = restarIntervalos(BASE_CERRADO, [
      { desde: '2026-01-10', hasta: '2026-01-15' },
      { desde: '2026-01-13', hasta: '2026-01-20' }, // se superpone con la anterior
    ]);
    expect(r).toEqual([
      { desde: '2026-01-01', hasta: '2026-01-09' },
      { desde: '2026-01-21', hasta: '2026-01-31' },
    ]);
  });

  it('una pausa abierta seguida de otra exclusion (caso imposible en la practica) no revive el rango', () => {
    const r = restarIntervalos(BASE_ABIERTO, [
      { desde: '2026-01-10', hasta: null },
      { desde: '2026-02-01', hasta: '2026-02-10' },
    ]);
    expect(r).toEqual([{ desde: '2026-01-01', hasta: '2026-01-09' }]);
  });
});
