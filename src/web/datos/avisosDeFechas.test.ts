import { describe, expect, it } from 'vitest';

import { avisosDeFechasDeAsignacion } from './avisosDeFechas';

const proyecto = { inicioProyecto: '2026-09-07', limiteProyecto: '2026-09-21' };

describe('aviso de fechas de una asignación que no corresponden con el proyecto', () => {
  it('sin fechas o dentro del proyecto no avisa', () => {
    expect(avisosDeFechasDeAsignacion({ desde: null, hasta: null, ...proyecto })).toEqual([]);
    expect(avisosDeFechasDeAsignacion({ desde: '2026-09-07', hasta: '2026-09-21', ...proyecto })).toEqual([]);
    expect(avisosDeFechasDeAsignacion({ desde: '2026-09-10', hasta: '2026-09-15', ...proyecto })).toEqual([]);
  });

  it('desde anterior al inicio del proyecto avisa (caso de Tiziana: 06/07 con inicio 20/07)', () => {
    const a = avisosDeFechasDeAsignacion({ desde: '2026-07-06', hasta: '2026-07-27', inicioProyecto: '2026-07-20', limiteProyecto: null });
    expect(a).toHaveLength(1);
    expect(a[0]).toContain('06/07/2026');
    expect(a[0]).toContain('anterior al inicio del proyecto (20/07/2026)');
  });

  it('hasta anterior al inicio avisa que termina antes de que arranque (caso de Alejandro: 22/06 al 25/08, inicio 07/09)', () => {
    const a = avisosDeFechasDeAsignacion({ desde: '2026-06-22', hasta: '2026-08-25', ...proyecto });
    expect(a).toHaveLength(2);
    expect(a[0]).toContain('La fecha desde');
    expect(a[1]).toContain('termina antes de que el proyecto arranque');
  });

  it('pasarse de la fecha límite avisa, por el hasta o por el desde', () => {
    const porHasta = avisosDeFechasDeAsignacion({ desde: '2026-09-10', hasta: '2026-10-05', ...proyecto });
    expect(porHasta).toHaveLength(1);
    expect(porHasta[0]).toContain('posterior a la fecha límite del proyecto (21/09/2026)');
    const porDesde = avisosDeFechasDeAsignacion({ desde: '2026-09-25', hasta: '2026-10-05', ...proyecto });
    expect(porDesde).toHaveLength(1);
    expect(porDesde[0]).toContain('La fecha desde');
  });

  it('una asignación abierta (sin hasta) no avisa por la fecha límite', () => {
    expect(avisosDeFechasDeAsignacion({ desde: '2026-09-10', hasta: null, ...proyecto })).toEqual([]);
  });

  it('sin fecha límite o sin inicio no se compara contra lo que falta', () => {
    expect(avisosDeFechasDeAsignacion({ desde: '2027-01-01', hasta: '2027-12-31', inicioProyecto: '2026-09-07', limiteProyecto: null })).toEqual([]);
    expect(avisosDeFechasDeAsignacion({ desde: '2020-01-01', hasta: '2020-02-01', inicioProyecto: null, limiteProyecto: null })).toEqual([]);
  });

  it('los límites exactos (mismo día) no avisan', () => {
    expect(avisosDeFechasDeAsignacion({ desde: '2026-09-07', hasta: '2026-09-07', ...proyecto })).toEqual([]);
    expect(avisosDeFechasDeAsignacion({ desde: '2026-09-21', hasta: '2026-09-21', ...proyecto })).toEqual([]);
  });

  describe('fin estimado vencido (2026-12-22)', () => {
    const f = { desde: null, hasta: null, inicioProyecto: '2026-04-24', limiteProyecto: null, hoy: '2026-12-22' };

    it('avisa si el fin estimado ya pasó', () => {
      const a = avisosDeFechasDeAsignacion({ ...f, finEstimado: '2026-12-21' });
      expect(a).toHaveLength(1);
      expect(a[0]).toContain('21/12/2026');
      expect(a[0]).toContain('avance y las horas consumidas');
    });

    it('avisa si el fin estimado es futuro pero la asignación empieza después', () => {
      expect(avisosDeFechasDeAsignacion({ ...f, desde: '2027-02-01', finEstimado: '2027-01-15' })).toHaveLength(1);
    });

    it('no avisa si el fin estimado es hoy o posterior, o si no se conoce', () => {
      expect(avisosDeFechasDeAsignacion({ ...f, finEstimado: '2026-12-22' })).toEqual([]);
      expect(avisosDeFechasDeAsignacion({ ...f, finEstimado: '2027-03-01' })).toEqual([]);
      expect(avisosDeFechasDeAsignacion({ ...f, finEstimado: null })).toEqual([]);
      expect(avisosDeFechasDeAsignacion({ ...f })).toEqual([]);
    });

    it('una asignación que empieza antes de hoy se mide contra hoy', () => {
      expect(avisosDeFechasDeAsignacion({ ...f, desde: '2026-12-01', finEstimado: '2026-12-10' })).toHaveLength(1);
    });
  });
});

describe('fin estimado vencido en cotizaciones (D60)', () => {
  const base = { desde: null, hasta: null, inicioProyecto: null, limiteProyecto: null, hoy: '2026-12-22', destino: 'cotización' as const };
  it('avisa con el texto de cotización y no con los de fechas del proyecto', () => {
    const r = avisosDeFechasDeAsignacion({ ...base, finEstimado: '2026-12-01' });
    expect(r).toHaveLength(1);
    expect(r[0]).toContain('la cotización termina');
    expect(r[0]).not.toContain('Tablero');
  });
  it('no avisa si el fin estimado es futuro o desconocido', () => {
    expect(avisosDeFechasDeAsignacion({ ...base, finEstimado: '2027-01-10' })).toEqual([]);
    expect(avisosDeFechasDeAsignacion({ ...base, finEstimado: null })).toEqual([]);
  });
});
