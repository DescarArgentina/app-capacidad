/**
 * Conversion de cotizacion -> proyecto y su reversion (seccion 13, a pedido del
 * usuario). Sin tests previos para estas dos funciones: se agregan aca.
 */

import { describe, expect, it } from 'vitest';

import {
  actualizarCotizacion,
  actualizarProyecto,
  actualizarSeguimientoProyecto,
  cerrarProyecto,
  convertirCotizacion,
  crearAsignacionesEnLote,
  crearCotizacion,
  crearColaborador,
  crearProyecto,
  ErrorDeValidacion,
  guardarAsignacion,
  listarAsignaciones,
  listarCotizaciones,
  listarEstadosCotizacion,
  listarProyectos,
  pausarProyecto,
  revertirConversion,
  type EntradaCotizacion,
} from './crud';
import { migrarEstadosDeCotizacion } from './db';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador } from './testUtils';

const HOY = '2026-01-05';

function entradaCotizacion(over: Partial<EntradaCotizacion> = {}, areaId = ''): EntradaCotizacion {
  return {
    nombre: 'Cotizacion de prueba',
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId: null,
    horasTotales: 45,
    fechaInicio: HOY,
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    ...over,
  };
}

describe('convertirCotizacion / revertirConversion', () => {
  it('revertir una conversion sin cambios posteriores borra el proyecto y vuelve la cotizacion a Activo', () => {
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    const datos = cargarDatosModelo(ctx.db);
    guardarAsignacion(
      ctx,
      datos,
      {
        colaboradorId,
        proyectoId: null,
        cotizacionId,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: null,
        horasAsignadas: null,
      },
      HOY,
    );

    const { proyectoId } = convertirCotizacion(ctx, cotizacionId);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM proyecto').get()).toEqual({ n: 1 });

    revertirConversion(ctx, cotizacionId);

    const cotizacion = ctx.db
      .prepare('SELECT estado, proyecto_convertido_id FROM cotizacion WHERE id = ?')
      .get(cotizacionId) as { estado: string; proyecto_convertido_id: string | null };
    expect(cotizacion.estado).toBe('Activo');
    expect(cotizacion.proyecto_convertido_id).toBeNull();
    expect(ctx.db.prepare('SELECT id FROM proyecto WHERE id = ?').get(proyectoId)).toBeUndefined();
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE proyecto_id = ?').get(proyectoId)).toEqual({
      n: 0,
    });
    // La asignacion potencial de la cotizacion original sigue intacta.
    expect(
      ctx.db.prepare('SELECT COUNT(*) AS n FROM asignacion WHERE cotizacion_id = ?').get(cotizacionId),
    ).toEqual({ n: 1 });
  });

  it('rechaza revertir si el proyecto ya tiene mas asignaciones que las copiadas al convertir', () => {
    const ctx = baseDePrueba();
    const { areaId, subareaId } = sembrarColaborador(ctx);
    const { id: colaborador2 } = crearColaborador(ctx, {
      nombre: 'Colaborador 2',
      areaId,
      subareaId,
      horasPorSemana: 45,
      fechaAlta: '2025-01-06',
      fechaBaja: null,
    });
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    const { proyectoId } = convertirCotizacion(ctx, cotizacionId);

    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      {
        colaboradorId: colaborador2,
        proyectoId,
        cotizacionId: null,
        fechaDesde: HOY,
        fechaHasta: null,
        modo: 'porcentaje',
        pesoDedicacion: null,
        horasAsignadas: null,
      },
      HOY,
    );

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(ErrorDeValidacion);
  });

  it('rechaza revertir si el proyecto ya esta cerrado', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    cerrarProyecto(ctx, proyectoId, HOY);

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/cerrado/);
  });

  it('rechaza revertir si el proyecto ya tiene seguimiento de avance cargado', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    actualizarSeguimientoProyecto(ctx, proyectoId, { porcentajeAvance: 10 });

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/seguimiento de avance/);
  });

  it('rechaza revertir si el proyecto ya tuvo una pausa', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, cotizacionId);
    const proyectoId = (
      ctx.db.prepare('SELECT proyecto_convertido_id AS id FROM cotizacion WHERE id = ?').get(cotizacionId) as {
        id: string;
      }
    ).id;

    pausarProyecto(ctx, proyectoId, HOY);

    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/pausa/);
  });

  it('rechaza revertir una cotizacion que nunca fue convertida', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: cotizacionId } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    expect(() => revertirConversion(ctx, cotizacionId)).toThrow(/no fue convertida/);
  });
});

describe('vínculo cotización ↔ proyecto: N° de presupuesto e ID HubSpot', () => {
  function mundo() {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    return { ctx, areaId };
  }
  const cotizacionDe = (ctx: ReturnType<typeof baseDePrueba>, id: string) =>
    listarCotizaciones(ctx.db).find((c) => c.id === id)!;

  it('al convertir, el proyecto lleva el N° de presupuesto y dice de qué cotización (y de qué ID HubSpot) nació', () => {
    const { ctx, areaId } = mundo();
    const { id } = crearCotizacion(ctx, entradaCotizacion({ numeroPresupuesto: 'P-2026-017', idHubspot: '987654' }, areaId));
    const { proyectoId } = convertirCotizacion(ctx, id);

    const p = listarProyectos(ctx.db).find((x) => x.id === proyectoId)!;
    expect(p.numeroPresupuesto).toBe('P-2026-017');
    expect(p.cotizacionOrigen).toEqual({
      id,
      nombre: 'Cotizacion de prueba',
      numeroPresupuesto: 'P-2026-017',
      idHubspot: '987654',
    });
  });

  it('un proyecto que no nació de una cotización no tiene origen', () => {
    const { ctx, areaId } = mundo();
    const { id } = crearProyecto(ctx, {
      nombre: 'Directo', numeroPresupuesto: null, clienteId: null, areaId, subareaId: null, horasPresupuestadas: 10,
      fechaInicio: HOY, fechaDeadline: null, fechaFinReal: null, pesoPrioridad: null, observaciones: null,
    });
    expect(listarProyectos(ctx.db).find((x) => x.id === id)!.cotizacionOrigen).toBeNull();
  });

  it('al revertir, la cotización recupera el N° de presupuesto que el proyecto tenga (aunque se haya cargado después)', () => {
    const { ctx, areaId } = mundo();
    const { id } = crearCotizacion(ctx, entradaCotizacion({ numeroPresupuesto: null, idHubspot: '555' }, areaId));
    const { proyectoId } = convertirCotizacion(ctx, id);
    const p = listarProyectos(ctx.db).find((x) => x.id === proyectoId)!;
    actualizarProyecto(ctx, proyectoId, {
      nombre: p.nombre, numeroPresupuesto: 'P-2026-018', clienteId: p.clienteId, areaId: p.areaId,
      subareaId: p.subareaId, horasPresupuestadas: p.horasPresupuestadas, fechaInicio: p.fechaInicio,
      fechaDeadline: p.fechaDeadline, fechaFinReal: p.fechaFinReal, pesoPrioridad: p.pesoPrioridad,
      observaciones: p.observaciones,
    });

    revertirConversion(ctx, id);

    const c = cotizacionDe(ctx, id);
    expect(c.numeroPresupuesto).toBe('P-2026-018');
    expect(c.idHubspot).toBe('555'); // el ID HubSpot nunca se pierde: vive en la cotización
    expect(c.estado).toBe('Activo');
    const auditoria = ctx.db
      .prepare("SELECT detalle FROM auditoria WHERE entidad = 'cotizacion' AND entidad_id = ? ORDER BY rowid DESC LIMIT 1")
      .get(id) as { detalle: string };
    expect(auditoria.detalle).toContain('N° de presupuesto: (vacío) → P-2026-018');
  });

  it('al revertir, si el proyecto no tiene N° de presupuesto la cotización conserva el suyo', () => {
    const { ctx, areaId } = mundo();
    const { id } = crearCotizacion(ctx, entradaCotizacion({ numeroPresupuesto: 'P-9' }, areaId));
    const { proyectoId } = convertirCotizacion(ctx, id);
    ctx.db.prepare('UPDATE proyecto SET numero_presupuesto = NULL WHERE id = ?').run(proyectoId);

    revertirConversion(ctx, id);

    expect(cotizacionDe(ctx, id).numeroPresupuesto).toBe('P-9');
  });

  it('al revertir sin cambios el N° de presupuesto queda igual y la auditoría no inventa un cambio', () => {
    const { ctx, areaId } = mundo();
    const { id } = crearCotizacion(ctx, entradaCotizacion({ numeroPresupuesto: 'P-1' }, areaId));
    convertirCotizacion(ctx, id);
    revertirConversion(ctx, id);
    expect(cotizacionDe(ctx, id).numeroPresupuesto).toBe('P-1');
    const auditoria = ctx.db
      .prepare("SELECT detalle FROM auditoria WHERE entidad = 'cotizacion' AND entidad_id = ? ORDER BY rowid DESC LIMIT 1")
      .get(id) as { detalle: string };
    expect(auditoria.detalle).not.toContain('N° de presupuesto');
  });
});

describe('ID HubSpot y fecha cotizada', () => {
  it('guarda el ID y la fecha cotizada y los devuelve al listar', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    crearCotizacion(ctx, entradaCotizacion({ idHubspot: '123456', fechaCotizada: '2025-12-20' }, areaId));
    const [c] = listarCotizaciones(ctx.db);
    expect(c?.idHubspot).toBe('123456');
    expect(c?.fechaCotizada).toBe('2025-12-20');
  });

  it('rechaza cargar dos cotizaciones con el mismo ID', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    crearCotizacion(ctx, entradaCotizacion({ nombre: 'Una', idHubspot: '777' }, areaId));
    expect(() => crearCotizacion(ctx, entradaCotizacion({ nombre: 'Otra', idHubspot: '777' }, areaId))).toThrow(
      /ya está cargado en la cotización "Una"/,
    );
  });

  it('rechaza editar una cotizacion para repetir el ID de otra, pero deja guardar la misma con su propio ID', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id: a } = crearCotizacion(ctx, entradaCotizacion({ nombre: 'A', idHubspot: '1' }, areaId));
    const { id: b } = crearCotizacion(ctx, entradaCotizacion({ nombre: 'B', idHubspot: '2' }, areaId));
    expect(() => actualizarCotizacion(ctx, b, entradaCotizacion({ nombre: 'B', idHubspot: '1' }, areaId))).toThrow(
      ErrorDeValidacion,
    );
    expect(() =>
      actualizarCotizacion(ctx, a, entradaCotizacion({ nombre: 'A editada', idHubspot: '1' }, areaId)),
    ).not.toThrow();
  });

  it('solo acepta digitos', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    for (const malo of ['12a', '1 2', 'abc', '-5', '1.5']) {
      expect(() => crearCotizacion(ctx, entradaCotizacion({ idHubspot: malo }, areaId))).toThrow(/solo dígitos/);
    }
  });

  it('es opcional: varias cotizaciones sin ID conviven', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    crearCotizacion(ctx, entradaCotizacion({ nombre: 'Sin 1' }, areaId));
    crearCotizacion(ctx, entradaCotizacion({ nombre: 'Sin 2', idHubspot: null }, areaId));
    expect(listarCotizaciones(ctx.db)).toHaveLength(2);
  });

  it('la base misma rechaza un ID repetido (indice unico), aunque se salte la validacion', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    crearCotizacion(ctx, entradaCotizacion({ nombre: 'A', idHubspot: '5' }, areaId));
    const { id: otra } = crearCotizacion(ctx, entradaCotizacion({ nombre: 'B', idHubspot: '6' }, areaId));
    expect(() => ctx.db.prepare('UPDATE cotizacion SET id_hubspot = ? WHERE id = ?').run('5', otra)).toThrow();
  });
});

describe('estados de cotizacion: Activo / Inactivo / Proyecto en curso', () => {
  it('la lista de estados tiene solo esos tres, y solo Activo no es terminal', () => {
    const ctx = baseDePrueba();
    expect(listarEstadosCotizacion(ctx.db)).toEqual([
      { nombre: 'Activo', esTerminal: false },
      { nombre: 'Inactivo', esTerminal: true },
      { nombre: 'Proyecto en curso', esTerminal: true },
    ]);
  });

  it('al convertir en proyecto pasa sola a Proyecto en curso', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, id);
    expect(listarCotizaciones(ctx.db)[0]?.estado).toBe('Proyecto en curso');
  });

  it('una cotizacion convertida no se puede editar como cotizacion', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    convertirCotizacion(ctx, id);
    expect(() => actualizarCotizacion(ctx, id, entradaCotizacion({ nombre: 'Cambiada' }, areaId))).toThrow(
      /convertida en proyecto/,
    );
    expect(listarCotizaciones(ctx.db)[0]?.nombre).toBe('Cotizacion de prueba');
  });

  it('Proyecto en curso no se puede poner a mano, ni al crear ni al editar', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    expect(() => crearCotizacion(ctx, entradaCotizacion({ estado: 'Proyecto en curso' }, areaId))).toThrow(
      /solo al convertir/,
    );
    const { id } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    expect(() => actualizarCotizacion(ctx, id, entradaCotizacion({ estado: 'Proyecto en curso' }, areaId))).toThrow(
      /solo al convertir/,
    );
  });

  it('se puede pasar de Activo a Inactivo y volver', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const { id } = crearCotizacion(ctx, entradaCotizacion({}, areaId));
    actualizarCotizacion(ctx, id, entradaCotizacion({ estado: 'Inactivo' }, areaId));
    expect(listarCotizaciones(ctx.db)[0]?.estado).toBe('Inactivo');
    actualizarCotizacion(ctx, id, entradaCotizacion({ estado: 'Activo' }, areaId));
    expect(listarCotizaciones(ctx.db)[0]?.estado).toBe('Activo');
  });

  it('rechaza un estado que no existe (por ejemplo uno de los viejos)', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    expect(() => crearCotizacion(ctx, entradaCotizacion({ estado: 'Borrador' }, areaId))).toThrow(/no existe/);
  });
});

describe('migracion de los estados viejos', () => {
  const VIEJOS = ['Borrador', 'En analisis', 'Cotizada', 'Probable', 'Aprobada', 'Rechazada', 'Cancelada'];

  it('pasa cada estado viejo al nuevo que corresponde, retira los viejos y es idempotente', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx);
    const insertarEstado = ctx.db.prepare(
      'INSERT INTO estado_cotizacion (nombre, orden, es_terminal) VALUES (?, 99, 0)',
    );
    for (const v of [...VIEJOS, 'Convertida en proyecto']) insertarEstado.run(v);

    const ids = new Map<string, string>();
    for (const [i, viejo] of VIEJOS.entries()) {
      const { id } = crearCotizacion(
        ctx,
        entradaCotizacion({ nombre: `C ${viejo}`, idHubspot: String(100 + i) }, areaId),
      );
      ctx.db.prepare('UPDATE cotizacion SET estado = ? WHERE id = ?').run(viejo, id);
      ids.set(viejo, id);
    }
    const { id: convertida } = crearCotizacion(ctx, entradaCotizacion({ nombre: 'Convertida' }, areaId));
    convertirCotizacion(ctx, convertida);
    ctx.db.prepare('UPDATE cotizacion SET estado = ? WHERE id = ?').run('Convertida en proyecto', convertida);

    migrarEstadosDeCotizacion(ctx.db);
    migrarEstadosDeCotizacion(ctx.db);

    const estadoDe = (id: string): string =>
      (ctx.db.prepare('SELECT estado FROM cotizacion WHERE id = ?').get(id) as { estado: string }).estado;
    for (const viejo of ['Borrador', 'En analisis', 'Cotizada', 'Probable', 'Aprobada']) {
      expect(estadoDe(ids.get(viejo)!)).toBe('Activo');
    }
    expect(estadoDe(ids.get('Rechazada')!)).toBe('Inactivo');
    expect(estadoDe(ids.get('Cancelada')!)).toBe('Inactivo');
    expect(estadoDe(convertida)).toBe('Proyecto en curso');
    expect(listarEstadosCotizacion(ctx.db).map((e) => e.nombre)).toEqual(['Activo', 'Inactivo', 'Proyecto en curso']);
  });
});

describe('asignar varios colaboradores a la vez a un proyecto', () => {
  it('crea una asignacion por persona con dedicacion vacia (exclusiva), no repartida', () => {
    const ctx = baseDePrueba();
    const { areaId, subareaId, colaboradorId } = sembrarColaborador(ctx);
    const extra = ['Colab 2', 'Colab 3', 'Colab 4'].map(
      (nombre) =>
        crearColaborador(ctx, {
          nombre,
          areaId,
          subareaId,
          horasPorSemana: 45,
          fechaAlta: '2025-01-06',
          fechaBaja: null,
        }).id,
    );
    const { id: proyectoId } = crearProyecto(ctx, {
      nombre: 'Proyecto en equipo',
      numeroPresupuesto: null,
      clienteId: null,
      areaId,
      subareaId,
      horasPresupuestadas: 400,
      fechaInicio: HOY,
      fechaDeadline: null,
      fechaFinReal: null,
      pesoPrioridad: null,
      observaciones: null,
    });

    const r = crearAsignacionesEnLote(
      ctx,
      { proyectoId, colaboradorIds: [colaboradorId, ...extra], fechaDesde: HOY },
      HOY,
    );

    expect(r.creadas).toBe(4);
    const asignaciones = listarAsignaciones(ctx.db).filter((a) => a.destinoId === proyectoId);
    expect(asignaciones).toHaveLength(4);
    for (const a of asignaciones) {
      expect(a.modo).toBe('porcentaje');
      expect(a.pesoDedicacion).toBeNull();
    }
  });
});
