/**
 * Plan de pruebas (docs/test-plan.md) - Categoria H: integracion / E2E.
 *
 * H-01 tal como esta planteado (HTTP real contra el server de Express) NO se pudo
 * implementar sin tocar codigo de produccion: `src/servidor/index.ts` abre la base de
 * datos real y llama `app.listen(...)` en el nivel superior del modulo, sin exportar
 * `app` ni guardar el listen detras de un chequeo de "modulo principal" - importarlo
 * desde un test levantaria un servidor real contra el archivo de base de datos real.
 * Agregar eso (exportar `app`, mover el `listen` detras de un guard, e instalar
 * `supertest`) es un cambio de codigo de produccion, minimo pero real, que requiere tu
 * aprobacion (Regla 1) antes de aplicarse.
 *
 * Mientras tanto, esta categoria cubre el flujo de integracion real que S se puede
 * probar sin tocar produccion: crud.ts -> repositorio.ts -> motor.ts, que es
 * exactamente la misma cadena que index.ts ejecuta por debajo de cada endpoint.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { sumarDias, viernesDe } from '../motor/calendario';
import { calcularModoReal } from '../motor/motor';
import { abrirBase, type BaseDatos } from './db';
import { crearColaborador, crearProyecto, guardarAsignacion, type EntradaProyecto } from './crud';
import { cargarDatosModelo } from './repositorio';
import { baseDePrueba, sembrarColaborador, type Contexto } from './testUtils';

const HOY = '2026-01-05';

function entradaProyecto(over: Partial<EntradaProyecto> = {}, areaId = ''): EntradaProyecto {
  return {
    nombre: 'Proyecto de integracion',
    numeroPresupuesto: null,
    clienteId: null,
    areaId,
    subareaId: null,
    horasPresupuestadas: 90,
    fechaInicio: HOY,
    fechaDeadline: null,
    fechaFinReal: null,
    pesoPrioridad: null,
    observaciones: null,
    ...over,
  };
}

describe('H - integracion (crud -> repositorio -> motor, sin capa HTTP)', () => {
  it('H-01/H-02: crear proyecto, asignar, editar la asignacion y recalcular da la fecha esperada en cada paso', () => {
    // Se agrega un segundo proyecto "sumidero" (p2, con muchisimas horas) en la misma
    // area: sin el, el colaborador es el UNICO alimentador de p1 y cualquier hora que
    // "libere" de una asignacion directa termina volviendo a p1 igual por el pool
    // (D12) - lo que haria invisible el efecto de editar la asignacion (ver hallazgo
    // de la Categoria C, casos C-04/C-05). Con p2 compitiendo por ese mismo pool, el
    // efecto de cada edicion sobre la fecha de p1 se vuelve observable y calculable.
    const ctx = baseDePrueba();
    const { areaId, colaboradorId } = sembrarColaborador(ctx); // 45 h/semana
    const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
    crearProyecto(ctx, entradaProyecto({ nombre: 'Sumidero', horasPresupuestadas: 90000 }, areaId));
    const horizonte = { hoy: HOY, horizonteSemanas: 6 };

    // Paso 1: sin asignacion directa, el pool (45 h/semana) se reparte 50/50 entre p1 y
    // el sumidero (ambos con prioridad neutra 1): p1 recibe 22.5 h/semana -> 90/22.5=4 semanas.
    const antes = calcularModoReal(cargarDatosModelo(ctx.db), horizonte);
    const itemAntes = antes.items.find((i) => i.id === proyectoId)!;
    expect(itemAntes.soloPool).toBe(true);
    expect(itemAntes.fechaFinEstimada).toBe(viernesDe(sumarDias(HOY, 3 * 7))); // viernes de la 4ta semana

    // Paso 2: asignar al colaborador EXCLUSIVO a p1: ahora se lleva el 100% (45 h/semana,
    // nada le queda al pool) -> 90/45 = 2 semanas exactas, mas rapido que el paso 1.
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      { colaboradorId, proyectoId, cotizacionId: null, fechaDesde: HOY, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: null, horasAsignadas: null },
      HOY,
    );
    const despuesDeAsignar = calcularModoReal(cargarDatosModelo(ctx.db), horizonte);
    const itemAsignado = despuesDeAsignar.items.find((i) => i.id === proyectoId)!;
    expect(itemAsignado.horasAsignadas).toBe(90);
    expect(itemAsignado.fechaFinEstimada).toBe(viernesDe(sumarDias(HOY, 7))); // viernes de la 2da semana

    // Paso 3 (H-02): editar la MISMA asignacion a un peso explicito de 0.8. Hallazgo no
    // trivial confirmado leyendo `repartirPool`: un item que tiene CUALQUIER asignacion
    // directa esa semana queda excluido del pool esa semana (`itemsConDirecta`), sin
    // importar que esa asignacion cubra solo una fraccion de su capacidad. Por eso p1
    // NO recibe nada de pool aca: se queda solo con 0.8x45=36 h/semana directas ->
    // 90/36 = 2.5 semanas, un resultado intermedio y distinto a los dos anteriores.
    // (Con 0.5 en lugar de 0.8 el resultado da IGUAL que el paso 1 sin asignar a
    // nadie -22.5 h/semana en ambos casos-, por la misma razon: la mitad no usada no
    // vuelve al pool porque el item ya "tiene directa". Vale la pena que el usuario lo
    // sepa: asignar a alguien con menos del 100% puede rendir IGUAL o PEOR que no
    // asignarlo, si compite con otro item de prioridad pareja.)
    const asignaciones = ctx.db.prepare('SELECT id FROM asignacion WHERE proyecto_id = ?').all(proyectoId) as Array<{
      id: string;
    }>;
    guardarAsignacion(
      ctx,
      cargarDatosModelo(ctx.db),
      { colaboradorId, proyectoId, cotizacionId: null, fechaDesde: HOY, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: 0.8, horasAsignadas: null },
      HOY,
      asignaciones[0]!.id,
    );
    const despuesDeEditar = calcularModoReal(cargarDatosModelo(ctx.db), horizonte);
    const itemEditado = despuesDeEditar.items.find((i) => i.id === proyectoId)!;
    expect(itemEditado.fechaFinEstimada).not.toBeNull();
    expect(itemEditado.fechaFinEstimada).not.toBe(itemAsignado.fechaFinEstimada);
    expect(itemEditado.fechaFinEstimada).not.toBe(itemAntes.fechaFinEstimada);
    expect(itemEditado.fechaFinEstimada).toBe(sumarDias(sumarDias(HOY, 14), 2)); // miercoles de la 3ra semana
    expect(itemEditado.horasAsignadas).toBeCloseTo(90, 6); // sigue cubriendose del todo
  });

  it('H-03: los datos persisten identicos tras cerrar y reabrir el archivo de base de datos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'capacidad-test-'));
    const ruta = join(dir, 'capacidad.db');
    try {
      let db: BaseDatos = abrirBase({ ruta });
      let ctx: Contexto = { db, usuarioId: 'sistema' };
      const { areaId, colaboradorId } = sembrarColaborador(ctx);
      const { id: proyectoId } = crearProyecto(ctx, entradaProyecto({}, areaId));
      guardarAsignacion(
        ctx,
        cargarDatosModelo(ctx.db),
        { colaboradorId, proyectoId, cotizacionId: null, fechaDesde: HOY, fechaHasta: null, modo: 'porcentaje', pesoDedicacion: null, horasAsignadas: null },
        HOY,
      );
      const resultadoAntes = calcularModoReal(cargarDatosModelo(ctx.db), { hoy: HOY, horizonteSemanas: 4 });
      db.close();

      // Reabrir el MISMO archivo en una conexion nueva, simulando un reinicio del server.
      db = abrirBase({ ruta });
      ctx = { db, usuarioId: 'sistema' };
      const resultadoDespues = calcularModoReal(cargarDatosModelo(ctx.db), { hoy: HOY, horizonteSemanas: 4 });

      expect(resultadoDespues).toEqual(resultadoAntes);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('H-04 (benchmark no bloqueante): 30 colaboradores x 60 proyectos calcula en un tiempo razonable', () => {
    const ctx = baseDePrueba();
    const { areaId } = sembrarColaborador(ctx); // crea 1 colaborador de sobra, se ignora
    const colaboradorIds: string[] = [];
    for (let i = 0; i < 30; i++) {
      const { id } = sembrarColaboradorExtra(ctx, areaId, `Colaborador ${i}`);
      colaboradorIds.push(id);
    }
    const proyectoIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      const { id } = crearProyecto(ctx, entradaProyecto({ nombre: `Proyecto ${i}`, horasPresupuestadas: 900 }, areaId));
      proyectoIds.push(id);
    }
    // Se recarga `datos` una sola vez antes del lote (no en cada iteracion): todas las
    // asignaciones son exclusivas (sin peso), asi que `validarSobreasignacion` nunca
    // necesita ver las asignaciones recien creadas de OTRO proyecto para decidir esta.
    const datosBase = cargarDatosModelo(ctx.db);
    for (let i = 0; i < proyectoIds.length; i++) {
      guardarAsignacion(
        ctx,
        datosBase,
        {
          colaboradorId: colaboradorIds[i % colaboradorIds.length]!,
          proyectoId: proyectoIds[i]!,
          cotizacionId: null,
          fechaDesde: HOY,
          fechaHasta: null,
          modo: 'porcentaje',
          pesoDedicacion: null,
          horasAsignadas: null,
        },
        HOY,
      );
    }
    const datos = cargarDatosModelo(ctx.db);

    const inicio = performance.now();
    const r = calcularModoReal(datos, { hoy: HOY, horizonteSemanas: 52 });
    const duracionMs = performance.now() - inicio;

    expect(r.items.length).toBe(proyectoIds.length);
    // Umbral de referencia generoso (no es un test de performance estricto, sección H
    // del plan lo marca como no bloqueante para CI): si esto empieza a fallar hay que
    // investigar una regresion real de performance, no ajustar el numero sin mirar.
    expect(duracionMs).toBeLessThan(5000);
  }, 20000); // el armado de datos (crud + validaciones) es mas lento que el calculo en si
});

function sembrarColaboradorExtra(ctx: Contexto, areaId: string, nombre: string) {
  return crearColaborador(ctx, {
    nombre,
    areaId,
    subareaId: null,
    horasPorSemana: 45,
    fechaAlta: '2025-01-06',
    fechaBaja: null,
  });
}
