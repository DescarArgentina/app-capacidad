import { describe, expect, it } from 'vitest';

import {
  validarAsignacion,
  validarContraFechaDeBaja,
  validarHorasPositivas,
  validarRangoDeFechas,
  validarSobreasignacion,
  type AsignacionPropuesta,
} from './reglas';
import {
  PARAMETROS_INICIALES,
  type Asignacion,
  type Colaborador,
  type Cotizacion,
  type DatosModelo,
  type Proyecto,
} from './tipos';

const W1 = '2026-01-05';
const HOY = W1;

function colaborador(over: Partial<Colaborador> = {}): Colaborador {
  return {
    id: 'juan',
    nombre: 'Juan',
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
    ...over,
  };
}

function proyecto(id: string, over: Partial<Proyecto> = {}): Proyecto {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasPresupuestadas: 450,
    fechaInicio: W1,
    fechaDeadline: '2026-03-31',
    fechaFinReal: null,
    pesoPrioridad: null,
    porcentajeAvance: null,
    horasConsumidas: null,
    porcentajeFacturacion: null,
    facturacionModificadoEn: null,
    pausas: [],
    ...over,
  };
}

function cotizacion(id: string): Cotizacion {
  return {
    id,
    nombre: id,
    numeroPresupuesto: null,
    cliente: null,
    area: 'Simulacion',
    subarea: 'Procesos',
    horasTotales: 450,
    fechaInicio: W1,
    fechaDeadline: '2026-03-31',
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    proyectoConvertidoId: null,
  };
}

function asignacion(id: string, proyectoId: string, peso: number | null, over: Partial<Asignacion> = {}): Asignacion {
  return {
    id,
    colaboradorId: 'juan',
    proyectoId,
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: '2026-03-31',
    modo: 'porcentaje',
    pesoDedicacion: peso,
    horasAsignadas: null,
    ...over,
  };
}

function datos(over: Partial<DatosModelo> = {}): DatosModelo {
  return {
    colaboradores: [colaborador()],
    ausencias: [],
    excepciones: [],
    proyectos: [proyecto('p1'), proyecto('p2')],
    asignaciones: [],
    cotizaciones: [cotizacion('c1')],
    asignacionesCotizacion: [],
    parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 1 },
    ...over,
  };
}

function propuesta(over: Partial<AsignacionPropuesta> = {}): AsignacionPropuesta {
  return {
    colaboradorId: 'juan',
    proyectoId: 'p2',
    cotizacionId: null,
    fechaDesde: W1,
    fechaHasta: '2026-03-31',
    modo: 'porcentaje',
    pesoDedicacion: 0.5,
    horasAsignadas: null,
    ...over,
  };
}

// ===========================================================================
// Validaciones de campo (seccion 21)
// ===========================================================================

describe('validaciones de campo al guardar (seccion 21)', () => {
  it('rechaza que la fecha desde sea posterior a la fecha hasta', () => {
    expect(validarRangoDeFechas('2026-03-31', '2026-01-05')).toHaveLength(1);
    expect(validarRangoDeFechas('2026-01-05', '2026-03-31')).toEqual([]);
    expect(validarRangoDeFechas('2026-01-05', '2026-01-05')).toEqual([]);
    expect(validarRangoDeFechas('2026-01-05', null)).toEqual([]);
  });

  it('rechaza fechas mal formadas', () => {
    expect(validarRangoDeFechas('05/01/2026', null)[0]).toMatch(/no es una fecha válida/);
  });

  it('rechaza horas negativas, y el cero solo cuando el campo es obligatorio', () => {
    expect(validarHorasPositivas(-1, 'Horas', false)[0]).toMatch(/no puede ser negativo/);
    expect(validarHorasPositivas(0, 'Horas', true)[0]).toMatch(/no puede ser cero/);
    expect(validarHorasPositivas(0, 'Horas', false)).toEqual([]);
    expect(validarHorasPositivas(null, 'Horas', true)[0]).toMatch(/obligatorio/);
    expect(validarHorasPositivas(null, 'Horas', false)).toEqual([]);
    expect(validarHorasPositivas(45, 'Horas', true)).toEqual([]);
  });

  it('rechaza asignar a alguien despues de su fecha de baja', () => {
    const conBaja = colaborador({ fechaBaja: '2026-02-28' });
    expect(validarContraFechaDeBaja(conBaja, '2026-03-15')[0]).toMatch(/fecha de baja/);
    expect(validarContraFechaDeBaja(conBaja, '2026-01-05')).toEqual([]);
    expect(validarContraFechaDeBaja(colaborador(), '2030-01-01')).toEqual([]);
  });
});

// ===========================================================================
// Regla del 100 % (secciones 7.1 y 7.2, criterio de D18)
// ===========================================================================

describe('sobreasignacion: cuando existe y cuando no (D18)', () => {
  it('no hay violacion si la suma de pesos explicitos llega justo a 1,00', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.5)] });
    expect(validarSobreasignacion(d, propuesta({ pesoDedicacion: 0.5 }), HOY)).toEqual([]);
  });

  it('hay violacion cuando la suma de pesos explicitos pasa de 1,00', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.7)] });
    const violaciones = validarSobreasignacion(d, propuesta({ pesoDedicacion: 0.7 }), HOY);

    expect(violaciones.length).toBeGreaterThan(0);
    const primera = violaciones[0]!;
    expect(primera.porcentajeTotal).toBeCloseTo(140, 6);
    expect(primera.excesoPuntos).toBeCloseTo(40, 6);
    expect(primera.capacidadHoras).toBeCloseTo(45, 6);
    // Le quedaban 30 % de 45 h = 13,5 h libres, y el pedido se excede en 18 h.
    expect(primera.horasLibres).toBeCloseTo(13.5, 6);
    expect(primera.horasDeExceso).toBeCloseTo(18, 6);
    expect(primera.detalle).toHaveLength(2);
  });

  it('las asignaciones SIN peso no generan sobreasignacion: se llevan el remanente', () => {
    const d = datos({
      asignaciones: [asignacion('a1', 'p1', null), asignacion('a3', 'p1', null)],
    });
    expect(validarSobreasignacion(d, propuesta({ pesoDedicacion: null }), HOY)).toEqual([]);
  });

  it('una asignacion sin peso no bloquea a una con peso', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', null)] });
    expect(validarSobreasignacion(d, propuesta({ pesoDedicacion: 1 }), HOY)).toEqual([]);
  });

  it('al editar, no se cuenta la propia asignacion dos veces', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.9)] });
    // Editar a1 subiendola a 1,0 es valido: no compite consigo misma.
    const sinDuplicar = validarSobreasignacion(
      d,
      propuesta({ id: 'a1', proyectoId: 'p1', pesoDedicacion: 1 }),
      HOY,
    );
    expect(sinDuplicar).toEqual([]);
    // La misma propuesta como asignacion NUEVA si choca con a1.
    expect(validarSobreasignacion(d, propuesta({ pesoDedicacion: 1 }), HOY).length).toBeGreaterThan(0);
  });

  it('detecta la sobreasignacion aunque el deadline del proyecto ya haya pasado (bug real encontrado en pruebas)', () => {
    // Si la fecha limite del proyecto de la asignacion NUEVA ya quedo en el pasado
    // respecto de su fecha desde, la ventana de revision no debe colapsar a vacia:
    // la semana de fechaDesde tiene que seguir revisandose (D9 / seccion 7.1).
    const d = datos({
      proyectos: [
        // Una asignacion abierta dura hasta el fin estimado de su proyecto (N-1): p1 tiene que seguir en marcha en junio.
        proyecto('p1', { horasPresupuestadas: 5000 }),
        proyecto('p2', { fechaDeadline: '2020-01-01' }), // deadline muy en el pasado
      ],
      asignaciones: [asignacion('a1', 'p1', 0.7, { fechaHasta: null })],
    });
    const violaciones = validarSobreasignacion(
      d,
      propuesta({
        proyectoId: 'p2',
        pesoDedicacion: 0.7,
        fechaDesde: '2026-06-01',
        fechaHasta: null,
      }),
      HOY,
    );
    expect(violaciones.length).toBeGreaterThan(0);
    expect(violaciones[0]!.semana).toBe('2026-06-01');
    expect(violaciones[0]!.porcentajeTotal).toBeCloseTo(140, 6);
  });

  it('solo choca en las semanas que se superponen', () => {
    const d = datos({
      asignaciones: [asignacion('a1', 'p1', 0.8, { fechaDesde: W1, fechaHasta: '2026-01-16' })],
    });
    const sinSuperponer = validarSobreasignacion(
      d,
      propuesta({ pesoDedicacion: 0.8, fechaDesde: '2026-01-19', fechaHasta: '2026-02-27' }),
      HOY,
    );
    expect(sinSuperponer).toEqual([]);

    const superpuesta = validarSobreasignacion(
      d,
      propuesta({ pesoDedicacion: 0.8, fechaDesde: '2026-01-12', fechaHasta: '2026-02-27' }),
      HOY,
    );
    expect(superpuesta.length).toBeGreaterThan(0);
    expect(superpuesta.every((v) => v.semana <= '2026-01-16')).toBe(true);
  });

  it('las asignaciones de cotizacion no bloquean a las reales (seccion 7.2)', () => {
    const d = datos({
      asignacionesCotizacion: [
        {
          id: 'ac1', colaboradorId: 'juan', proyectoId: null, cotizacionId: 'c1',
          fechaDesde: W1, fechaHasta: '2026-03-31', modo: 'porcentaje',
          pesoDedicacion: 0.9, horasAsignadas: null,
        },
      ],
    });
    expect(validarSobreasignacion(d, propuesta({ pesoDedicacion: 0.9 }), HOY)).toEqual([]);
  });

  it('convierte horas a porcentaje con la capacidad real del periodo (seccion 6)', () => {
    // Una sola semana con 45 h de capacidad: 36 h equivalen al 80 %.
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.5)] });
    const enHoras = propuesta({
      modo: 'horas',
      pesoDedicacion: null,
      horasAsignadas: 36,
      fechaDesde: W1,
      fechaHasta: '2026-01-09',
    });
    const violaciones = validarSobreasignacion(d, enHoras, HOY);
    expect(violaciones.length).toBeGreaterThan(0);
    expect(violaciones[0]!.porcentajeTotal).toBeCloseTo(130, 6); // 50 % + 80 %
  });

  it('tiene en cuenta las ausencias: la misma dedicacion pesa distinto', () => {
    const conVacaciones = datos({
      asignaciones: [asignacion('a1', 'p1', 0.5)],
      ausencias: [{ colaboradorId: 'juan', semana: W1, horasPorTipo: { vacaciones: 22.5 }, horasExtra: 0 }],
    });
    const violaciones = validarSobreasignacion(
      conVacaciones,
      propuesta({ pesoDedicacion: 0.7 }),
      HOY,
    );
    const deLaSemana = violaciones.find((v) => v.semana === W1)!;
    // Media semana de vacaciones: la capacidad de esa semana es 22,5 h, no 45 h.
    expect(deLaSemana.capacidadHoras).toBeCloseTo(22.5, 6);
    expect(deLaSemana.porcentajeTotal).toBeCloseTo(120, 6);
  });

  it('ignora semanas donde la persona no esta vigente', () => {
    const d = datos({
      colaboradores: [colaborador({ fechaAlta: '2026-02-02' })],
      asignaciones: [asignacion('a1', 'p1', 0.8)],
    });
    const violaciones = validarSobreasignacion(d, propuesta({ pesoDedicacion: 0.8 }), HOY);
    expect(violaciones.every((v) => v.semana >= '2026-02-02')).toBe(true);
  });
});

// ===========================================================================
// Validacion completa: bloquea en real, avisa en cotizacion
// ===========================================================================

describe('validarAsignacion: bloquear vs. avisar', () => {
  it('BLOQUEA el guardado de una asignacion confirmada sobreasignada (seccion 7.1)', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.7)] });
    const r = validarAsignacion(d, propuesta({ pesoDedicacion: 0.7 }), HOY);

    expect(r.valido).toBe(false);
    expect(r.errores).toHaveLength(1);
    // El mensaje tiene que decir la capacidad libre y por cuanto se excede (seccion 7.1).
    expect(r.errores[0]).toMatch(/140 %/);
    expect(r.errores[0]).toMatch(/excede en 40 puntos/);
    expect(r.errores[0]).toMatch(/Capacidad libre real/);
    expect(r.errores[0]).toMatch(/13\.5 h/);
  });

  it('RECHAZA guardar una asignacion de cotizacion sobreasignada, igual que en un proyecto (decision del usuario, 2026-11-05; antes solo avisaba, seccion 7.2)', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.7)] });
    const r = validarAsignacion(
      d,
      propuesta({ proyectoId: null, cotizacionId: 'c1', pesoDedicacion: 0.7 }),
      HOY,
    );

    expect(r.valido).toBe(false);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toMatch(/140 %/);
    expect(r.violaciones.length).toBeGreaterThan(0);
  });

  it('acepta una asignacion valida sin avisos', () => {
    const d = datos({ asignaciones: [asignacion('a1', 'p1', 0.3)] });
    const r = validarAsignacion(d, propuesta({ pesoDedicacion: 0.5 }), HOY);
    expect(r).toEqual({ valido: true, errores: [], avisos: [], violaciones: [] });
  });

  it('rechaza la escala equivocada: 50 se carga como 0,5', () => {
    const r = validarAsignacion(datos(), propuesta({ pesoDedicacion: 50 }), HOY);
    expect(r.valido).toBe(false);
    expect(r.errores[0]).toMatch(/escala 0 a 1/);
  });

  it('rechaza que cuelgue de un proyecto y una cotizacion a la vez', () => {
    const r = validarAsignacion(datos(), propuesta({ proyectoId: 'p1', cotizacionId: 'c1' }), HOY);
    expect(r.valido).toBe(false);
    expect(r.errores.some((e) => /proyecto o de una cotización/.test(e))).toBe(true);
  });

  it('rechaza que no cuelgue de nada', () => {
    const r = validarAsignacion(datos(), propuesta({ proyectoId: null, cotizacionId: null }), HOY);
    expect(r.valido).toBe(false);
  });

  it('rechaza referencias inexistentes', () => {
    const r = validarAsignacion(datos(), propuesta({ proyectoId: 'fantasma' }), HOY);
    expect(r.valido).toBe(false);
    expect(r.errores.some((e) => /proyecto indicado no existe/.test(e))).toBe(true);
  });

  it('rechaza horas sin cargar cuando el modo es por horas', () => {
    const r = validarAsignacion(
      datos(),
      propuesta({ modo: 'horas', pesoDedicacion: null, horasAsignadas: null }),
      HOY,
    );
    expect(r.valido).toBe(false);
    expect(r.errores.some((e) => /Horas asignadas es obligatorio/.test(e))).toBe(true);
  });

  it('no acepta porcentaje y horas al mismo tiempo', () => {
    const r = validarAsignacion(
      datos(),
      propuesta({ modo: 'horas', pesoDedicacion: 0.5, horasAsignadas: 40 }),
      HOY,
    );
    expect(r.valido).toBe(false);
    expect(r.errores.some((e) => /no se carga porcentaje/.test(e))).toBe(true);
  });

  it('junta todos los errores de campo antes de mirar la sobreasignacion', () => {
    const r = validarAsignacion(
      datos(),
      propuesta({ fechaDesde: '2026-03-31', fechaHasta: '2026-01-05', pesoDedicacion: 5 }),
      HOY,
    );
    expect(r.valido).toBe(false);
    expect(r.errores.length).toBeGreaterThanOrEqual(2);
    expect(r.violaciones).toEqual([]);
  });
});
