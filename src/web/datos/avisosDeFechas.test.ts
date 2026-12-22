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
});
