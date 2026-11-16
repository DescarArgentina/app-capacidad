import { describe, expect, it } from 'vitest';

import { esUuid, referenciaLegible } from './auditoria';

const ETIQUETAS = { objetivo_horas_semana: 'Objetivo de horas ocupadas (h/semana)' };

describe('esUuid', () => {
  it('reconoce los códigos internos', () => {
    expect(esUuid('aa9bb8ed-0528-4908-b23a-2314b762c19f')).toBe(true);
    expect(esUuid('AA9BB8ED-0528-4908-B23A-2314B762C19F')).toBe(true);
  });

  it('no confunde una clave legible con un código', () => {
    expect(esUuid('objetivo_horas_semana')).toBe(false);
    expect(esUuid('aa9bb8ed')).toBe(false);
  });
});

describe('referenciaLegible: la Auditoría solo muestra lo que se puede leer', () => {
  it('un parámetro se muestra por su nombre', () => {
    expect(referenciaLegible('parametro', 'objetivo_horas_semana', ETIQUETAS)).toBe(
      'Objetivo de horas ocupadas (h/semana)',
    );
  });

  it('un código interno no se muestra', () => {
    expect(referenciaLegible('proyecto', 'aa9bb8ed-0528-4908-b23a-2314b762c19f', ETIQUETAS)).toBeNull();
    expect(referenciaLegible('asignacion', '95bf3ee6-58fc-4fb7-bcee-465a06389656', ETIQUETAS)).toBeNull();
  });

  it('un id que no es un código sí se muestra, también el de un parámetro sin nombre conocido', () => {
    expect(referenciaLegible('parametro', 'otro_parametro', ETIQUETAS)).toBe('otro_parametro');
    expect(referenciaLegible('area', 'Simulacion', ETIQUETAS)).toBe('Simulacion');
  });
});
