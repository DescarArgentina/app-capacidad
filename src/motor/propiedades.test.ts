/**
 * PRUEBAS DE PROPIEDADES del motor de calculo y de las vistas (QA independiente).
 *
 * En vez de calcular a mano un caso puntual, se generan al azar (fast-check) escenarios
 * validos -colaboradores con distintas horas por semana, altas y bajas, ausencias, feriados,
 * proyectos con una o varias areas, pausas, fin real, avance cargado, asignaciones en % / horas /
 * exclusivas con y sin parte del proyecto, cotizaciones con y sin recursos- y se comprueban
 * invariantes que tienen que cumplirse SIEMPRE (conservacion de horas, capacidad, coherencia
 * entre vistas, pureza, fechas, topes, tiempo liberado...).
 *
 * Reproduccion: cada propiedad usa una semilla fija (`SEMILLA`) para que la suite sea estable.
 * Para explorar mas: `PROP_RUNS=2000 PROP_SEED=123 npx vitest run src/motor/propiedades.test.ts`.
 *
 * Convencion del proyecto: `it.fails(...)` marca un HALLAZGO documentado (el sistema hoy hace algo
 * distinto del requisito). Queda en verde mientras el defecto exista; al corregirlo pasa a rojo y
 * hay que cambiarlo por `it(...)`. No se toco codigo de produccion.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  diasHabilesDeSemanaEn,
  diferenciaEnDias,
  esDiaHabil,
  lunesDe,
  sumarDias,
  trimestreDe,
} from './calendario';
import { armarEscenario } from './escenario';
import {
  calcular,
  calcularConCotizaciones,
  calcularModoReal,
  partesDeClavePool,
  repartirPorDia,
  repartirPorPrioridad,
  type ResultadoMotor,
} from './motor';
import { validarAsignacion, type AsignacionPropuesta } from './reglas';
import type {
  Asignacion,
  Ausencia,
  Colaborador,
  Cotizacion,
  DatosModelo,
  ExcepcionSemanal,
  Pausa,
  Proyecto,
  TramoArea,
  TramoCotizacion,
} from './tipos';
import { PARAMETROS_INICIALES } from './tipos';
import {
  detalleProyectos,
  estadoDeItem,
  FILTRO_GANTT_VACIO,
  FILTRO_VACIO,
  filasGantt,
  claveSubarea,
  resumenSemanal,
  resumenTrimestral,
  type EstadoItemVista,
  type FiltroVista,
} from './vistas';

// ===========================================================================
// INVARIANTES (bloque autocontenido: se reutiliza tal cual sobre los datos reales)
// ===========================================================================
// <<INVARIANTES
const TOL = 1e-6;
const cerca = (a: number, b: number, tol = TOL): boolean =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const sumaDe = (xs: Iterable<number>): number => {
  let t = 0;
  for (const x of xs) t += x;
  return t;
};

/** (g) Nada negativo, NaN ni Infinity en ningun campo numerico. */
function recorridoNumerico(valor: unknown, ruta: string, salida: string[]): void {
  if (salida.length > 20) return;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) salida.push(`${ruta} = ${valor}`);
    else if (valor < -1e-9) salida.push(`${ruta} negativo: ${valor}`);
  } else if (Array.isArray(valor)) {
    valor.forEach((v, i) => recorridoNumerico(v, `${ruta}[${i}]`, salida));
  } else if (valor !== null && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) recorridoNumerico(v, `${ruta}.${k}`, salida);
  }
}

export function invNumerico(r: ResultadoMotor): string[] {
  const v: string[] = [];
  recorridoNumerico(r, 'r', v);
  return v;
}

/** (a) Conservacion de horas: por item, por semana y entre items, personas y agregado. */
export function invConservacion(r: ResultadoMotor): string[] {
  const v: string[] = [];
  const itemsPorId = new Map(r.items.map((i) => [i.id, i]));
  const directasPorItemSemana = new Map<string, number>();
  for (const c of r.colaboradores) {
    for (const s of c.porSemana) {
      for (const [id, h] of Object.entries(s.horasPorItem)) {
        if (!itemsPorId.has(id)) v.push(`${c.id} aporta a un item inexistente (${id})`);
        const k = `${id}|${s.semana}`;
        directasPorItemSemana.set(k, (directasPorItemSemana.get(k) ?? 0) + h);
      }
    }
  }
  const semanasRegistradas = new Set<string>();
  for (const it of r.items) {
    let acum = 0;
    let previoAcum = 0;
    for (const s of it.porSemana) {
      semanasRegistradas.add(`${it.id}|${s.semana}`);
      acum += s.horasTotales;
      if (!cerca(s.horasDirectas + s.horasPool, s.horasTotales)) {
        v.push(`${it.id} ${s.semana}: directas ${s.horasDirectas} + pool ${s.horasPool} != total ${s.horasTotales}`);
      }
      if (!cerca(sumaDe(Object.values(s.horasPoolPorOrigen)), s.horasPool)) {
        v.push(`${it.id} ${s.semana}: el origen del pool no suma lo del pool`);
      }
      if (!cerca(s.horasAcumuladas, acum)) v.push(`${it.id} ${s.semana}: acumuladas ${s.horasAcumuladas} != suma ${acum}`);
      if (s.horasAcumuladas < previoAcum - 1e-9) v.push(`${it.id} ${s.semana}: las acumuladas bajan`);
      previoAcum = s.horasAcumuladas;
      const dir = directasPorItemSemana.get(`${it.id}|${s.semana}`) ?? 0;
      if (!cerca(dir, s.horasDirectas)) {
        v.push(`${it.id} ${s.semana}: las personas suman ${dir} h directas pero el item registra ${s.horasDirectas}`);
      }
    }
    if (!cerca(acum, it.horasAsignadas)) v.push(`${it.id}: suma semanal ${acum} != horasAsignadas ${it.horasAsignadas}`);
    if (it.horasAsignadas > it.horasTotales * (1 + TOL) + TOL) {
      v.push(`${it.id}: reparte ${it.horasAsignadas} h, mas que sus ${it.horasTotales} h totales`);
    }
    if (!cerca(it.horasSinCubrir, Math.max(0, it.horasTotales - it.horasAsignadas))) {
      v.push(`${it.id}: horasSinCubrir ${it.horasSinCubrir} != totales - asignadas`);
    }
  }
  for (const [k, h] of directasPorItemSemana) {
    if (h > TOL && !semanasRegistradas.has(k)) v.push(`${k}: hay ${h} h directas en una semana sin registro del item`);
  }
  const totalItems = sumaDe(r.items.map((i) => i.horasAsignadas));
  const totalAgregado = sumaDe(r.agregadoPorSemana.map((a) => a.horasOcupadas));
  if (!cerca(totalItems, totalAgregado)) v.push(`items suman ${totalItems} h y el agregado semanal ${totalAgregado} h`);
  return v;
}

/** (b) Capacidad por persona y semana, con la formula de D7 recalculada de forma independiente. */
export function invCapacidad(datos: DatosModelo, r: ResultadoMotor): string[] {
  const v: string[] = [];
  const porColab = new Map(r.colaboradores.map((c) => [c.id, c]));
  const ausenciasDe = (id: string, semana: string): Ausencia[] =>
    datos.ausencias.filter((a) => a.colaboradorId === id && lunesDe(a.semana) === semana);
  for (const c of datos.colaboradores) {
    const res = porColab.get(c.id);
    if (res === undefined) {
      v.push(`${c.id} no figura en el resultado`);
      continue;
    }
    for (const s of res.porSemana) {
      const cap = s.capacidad;
      const dias = diasHabilesDeSemanaEn(s.semana, { desde: c.fechaAlta, hasta: c.fechaBaja }).length;
      const base = (c.horasPorSemana * dias) / 5;
      const ausList = ausenciasDe(c.id, s.semana);
      const aus = sumaDe(ausList.flatMap((a) => Object.values(a.horasPorTipo)));
      const extra = sumaDe(ausList.map((a) => a.horasExtra));
      const fer =
        sumaDe(datos.excepciones.filter((e) => lunesDe(e.semana) === s.semana).map((e) => e.horasADescontar)) *
        (c.horasPorSemana / datos.parametros.jornadaEstandarSemanal) *
        (dias / 5);
      const netas = Math.max(0, base - aus - fer + extra);
      const esperadaAplicado = diferenciaEnDias(r.semanaActual, s.semana) > 0 && ausList.length === 0;
      if (cap.factorEstacionalAplicado !== esperadaAplicado) {
        v.push(`${c.id} ${s.semana}: factorEstacionalAplicado=${cap.factorEstacionalAplicado}, esperado ${esperadaAplicado}`);
      }
      const esperada = netas * datos.parametros.eficienciaBase * (cap.factorEstacionalAplicado ? cap.factorEstacional : 1);
      if (!cerca(cap.horasEfectivas, esperada)) {
        v.push(`${c.id} ${s.semana}: capacidad ${cap.horasEfectivas} != formula D7 ${esperada}`);
      }
      if (cap.horasEfectivas < -1e-9) v.push(`${c.id} ${s.semana}: capacidad negativa`);
      if (cap.diasActivos.length !== dias) v.push(`${c.id} ${s.semana}: dias activos ${cap.diasActivos.length} != ${dias}`);

      const directas = sumaDe(Object.values(s.horasPorItem));
      if (directas > cap.horasEfectivas * (1 + TOL) + TOL) {
        v.push(`${c.id} ${s.semana}: entrega ${directas} h con una capacidad de ${cap.horasEfectivas} h`);
      }
      if (!cerca(directas, s.horasEnAsignaciones)) v.push(`${c.id} ${s.semana}: horasEnAsignaciones no coincide con el detalle por item`);
      if (cap.diasActivos.length > 0) {
        const total = s.horasEnAsignaciones + s.horasAlPool + s.horasNoConsumidas;
        if (!cerca(total, cap.horasEfectivas)) {
          v.push(`${c.id} ${s.semana}: asignaciones+pool+no consumidas = ${total} != capacidad ${cap.horasEfectivas}`);
        }
      } else if (s.horasEnAsignaciones > TOL || s.horasAlPool > TOL) {
        v.push(`${c.id} ${s.semana}: sin dias activos pero reparte horas`);
      }
      if (s.ocupacion < -1e-9 || s.ocupacion > 1 + TOL) v.push(`${c.id} ${s.semana}: ocupacion ${s.ocupacion} fuera de 0..1`);
      if (s.sobreasignado !== s.demanda > 1 + 1e-6) v.push(`${c.id} ${s.semana}: sobreasignado inconsistente con la demanda ${s.demanda}`);
      if (s.sobreasignado ? !cerca(s.excesoPuntos, (s.demanda - 1) * 100) : s.excesoPuntos !== 0) {
        v.push(`${c.id} ${s.semana}: excesoPuntos inconsistente`);
      }
    }
  }
  const semanasConAlerta = r.colaboradores.reduce((t, c) => t + c.porSemana.filter((s) => s.sobreasignado).length, 0);
  if (semanasConAlerta !== r.alertasSobreasignacion.length) {
    v.push(`alertas ${r.alertasSobreasignacion.length} != semanas sobreasignadas ${semanasConAlerta}`);
  }
  return v;
}

/** (c) Agregado semanal: libres = max(0, capacidad - ocupadas), ocupadas = proyectos + cotizaciones. */
export function invAgregado(r: ResultadoMotor): string[] {
  const v: string[] = [];
  if (r.agregadoPorSemana.length !== r.semanas.length) v.push('el agregado no tiene una fila por semana');
  r.semanas.forEach((semana, i) => {
    if (i > 0 && diferenciaEnDias(r.semanas[i - 1]!, semana) !== 7) v.push(`${semana}: no es la semana siguiente`);
    if (lunesDe(semana) !== semana) v.push(`${semana}: no es lunes`);
  });
  for (const a of r.agregadoPorSemana) {
    const cap = sumaDe(r.colaboradores.map((c) => c.porSemana.find((s) => s.semana === a.semana)?.capacidad.horasEfectivas ?? 0));
    const proy = sumaDe(
      r.items.filter((i) => i.tipo === 'proyecto').map((i) => i.porSemana.find((s) => s.semana === a.semana)?.horasTotales ?? 0),
    );
    const cot = sumaDe(
      r.items.filter((i) => i.tipo === 'cotizacion').map((i) => i.porSemana.find((s) => s.semana === a.semana)?.horasTotales ?? 0),
    );
    if (!cerca(a.capacidadTotal, cap)) v.push(`${a.semana}: capacidadTotal ${a.capacidadTotal} != suma de personas ${cap}`);
    if (!cerca(a.horasProyectos, proy)) v.push(`${a.semana}: horasProyectos ${a.horasProyectos} != ${proy}`);
    if (!cerca(a.horasCotizaciones, cot)) v.push(`${a.semana}: horasCotizaciones ${a.horasCotizaciones} != ${cot}`);
    if (!cerca(a.horasOcupadas, a.horasProyectos + a.horasCotizaciones)) v.push(`${a.semana}: ocupadas != proyectos + cotizaciones`);
    if (!cerca(a.horasLibres, Math.max(0, a.capacidadTotal - a.horasOcupadas))) v.push(`${a.semana}: libres != max(0, capacidad - ocupadas)`);
    if (a.horasOcupadas > a.capacidadTotal * (1 + TOL) + TOL) v.push(`${a.semana}: ocupadas ${a.horasOcupadas} > capacidad ${a.capacidadTotal}`);
    if (a.esFutura !== diferenciaEnDias(r.semanaActual, a.semana) > 0) v.push(`${a.semana}: esFutura inconsistente`);
  }
  return v;
}

/** (h) Fechas de fin, cumplimiento del deadline y horas faltantes. */
export function invFechas(r: ResultadoMotor): string[] {
  const v: string[] = [];
  for (const it of r.items) {
    const fin = it.fechaFinEstimada;
    if (fin !== null) {
      if (diferenciaEnDias(it.fechaInicio, fin) < 0) v.push(`${it.id}: fin estimado ${fin} anterior al inicio ${it.fechaInicio}`);
      if (!esDiaHabil(fin)) v.push(`${it.id}: fin estimado ${fin} no es dia habil`);
      if (it.fechaFinReal !== null && diferenciaEnDias(fin, it.fechaFinReal) < 0) {
        v.push(`${it.id}: fin estimado ${fin} posterior al fin real ${it.fechaFinReal}`);
      }
      if (!cerca(it.horasAsignadas, it.horasTotales)) v.push(`${it.id}: tiene fin estimado pero repartio ${it.horasAsignadas} de ${it.horasTotales} h`);
      if (!it.porSemana.some((s) => s.semana === lunesDe(fin))) v.push(`${it.id}: el fin ${fin} cae en una semana sin registro del item`);
    } else if (it.horasSinCubrir <= 1e-10) {
      v.push(`${it.id}: cubrio todas sus horas pero no tiene fecha de fin estimada`);
    }
    if (it.fechaDeadline === null) {
      if (it.cumpleDeadline !== null || it.semanasAtraso !== null) v.push(`${it.id}: sin deadline pero con cumple/atraso`);
      if (it.horasFaltantesParaDeadline !== 0) v.push(`${it.id}: sin deadline pero con horas faltantes`);
    } else {
      if (it.horasFaltantesParaDeadline < -1e-9 || it.horasFaltantesParaDeadline > it.horasTotales * (1 + TOL) + TOL) {
        v.push(`${it.id}: horasFaltantesParaDeadline ${it.horasFaltantesParaDeadline} fuera de 0..${it.horasTotales}`);
      }
      if (it.fechaFinReal !== null) {
        const dias = diferenciaEnDias(it.fechaDeadline, it.fechaFinReal);
        if (it.cumpleDeadline !== dias <= 0) v.push(`${it.id}: cumple inconsistente con el fin real`);
        if (it.semanasAtraso !== (dias <= 0 ? 0 : Math.ceil(dias / 7))) v.push(`${it.id}: semanas de atraso inconsistentes con el fin real`);
        if (it.horasFaltantesParaDeadline !== 0) v.push(`${it.id}: cerrado pero con horas faltantes`);
      } else if (fin === null) {
        if (it.cumpleDeadline !== false) v.push(`${it.id}: no llega y cumple=${it.cumpleDeadline}`);
        if (it.semanasAtraso !== null) v.push(`${it.id}: no llega y tiene semanas de atraso`);
      } else {
        const dias = diferenciaEnDias(it.fechaDeadline, fin);
        if (it.cumpleDeadline !== dias <= 0) v.push(`${it.id}: cumple=${it.cumpleDeadline} pero fin ${fin} vs limite ${it.fechaDeadline}`);
        if (it.semanasAtraso !== (dias <= 0 ? 0 : Math.ceil(dias / 7))) v.push(`${it.id}: semanas de atraso inconsistentes`);
      }
      // Si cumple, no puede faltar nada; si no cumple y todavia no termino, tiene que faltar algo.
      if (it.fechaFinReal === null && it.cumpleDeadline === true && it.horasFaltantesParaDeadline > 1e-6) {
        v.push(`${it.id}: cumple el limite pero le faltan ${it.horasFaltantesParaDeadline} h`);
      }
    }
  }
  return v;
}

/** H-FALTANTES (corregido): si NO cumple el limite y todavia no termino, tiene que faltarle algo. */
export function invFaltantesCoherentes(r: ResultadoMotor): string[] {
  const v: string[] = [];
  for (const it of r.items) {
    if (it.fechaDeadline !== null && it.fechaFinReal === null && it.cumpleDeadline === false && it.horasFaltantesParaDeadline <= 1e-9) {
      v.push(`${it.id}: NO cumple el limite ${it.fechaDeadline} (fin ${it.fechaFinEstimada}) pero horasFaltantesParaDeadline = 0`);
    }
  }
  return v;
}

/** (j) Tiempo liberado + (pool): un item terminado no recibe nada despues, y su pool sale solo de su area/subarea. */
export function invLiberadoYPool(r: ResultadoMotor): string[] {
  const v: string[] = [];
  for (const it of r.items) {
    const ultimaSemanaConHoras = [...it.porSemana].reverse().find((s) => s.horasTotales > 1e-9)?.semana ?? null;
    const completo = it.horasSinCubrir <= 1e-9;
    if (completo && it.fechaFinEstimada !== null && ultimaSemanaConHoras !== null) {
      if (ultimaSemanaConHoras !== lunesDe(it.fechaFinEstimada)) {
        v.push(`${it.id}: ultima semana con horas ${ultimaSemanaConHoras} != semana del fin ${it.fechaFinEstimada}`);
      }
    }
    const semanaTope = it.fechaFinReal !== null ? lunesDe(it.fechaFinReal) : it.fechaFinEstimada !== null ? lunesDe(it.fechaFinEstimada) : null;
    if (semanaTope !== null) {
      for (const s of it.porSemana) {
        if (diferenciaEnDias(semanaTope, s.semana) > 0 && s.horasTotales > 1e-9) {
          v.push(`${it.id}: recibe ${s.horasTotales} h en ${s.semana}, despues de terminar (${semanaTope})`);
        }
      }
      for (const c of r.colaboradores) {
        for (const s of c.porSemana) {
          if (diferenciaEnDias(semanaTope, s.semana) > 0 && (s.horasPorItem[it.id] ?? 0) > 1e-9) {
            v.push(`${c.id} sigue aportando ${s.horasPorItem[it.id]} h a ${it.id} en ${s.semana}, despues de terminar (${semanaTope})`);
          }
        }
      }
    }
    for (const s of it.porSemana) {
      for (const [clave, h] of Object.entries(s.horasPoolPorOrigen)) {
        if (h <= 1e-9) continue;
        const o = partesDeClavePool(clave);
        if (o.area !== it.area || (it.subarea !== null && o.subarea !== it.subarea)) {
          v.push(`${it.id} (${it.area}/${it.subarea}) recibe pool de ${clave}`);
        }
      }
    }
  }
  return v;
}

/** (k) Proyectos con varias areas: suma de items, fin del ultimo y cumplimiento de todos. */
export function invMultiarea(r: ResultadoMotor): string[] {
  const v: string[] = [];
  const grupos = new Map<string, ResultadoMotor['items']>();
  for (const it of r.items) grupos.set(it.proyectoId, [...(grupos.get(it.proyectoId) ?? []), it]);
  const filas = new Map(detalleProyectos(r, FILTRO_VACIO).map((f) => [f.id, f]));
  for (const [id, grupo] of grupos) {
    const fila = filas.get(id);
    if (fila === undefined) {
      v.push(`${id}: no figura en el detalle por proyecto`);
      continue;
    }
    const suma = sumaDe(grupo.map((i) => i.horasTotales));
    if (!cerca(fila.horasTotales, suma)) v.push(`${id}: fila ${fila.horasTotales} h != suma de items ${suma}`);
    if (!cerca(fila.horasAsignadas, sumaDe(grupo.map((i) => i.horasAsignadas)))) v.push(`${id}: horasAsignadas de la fila != suma de items`);
    if (!cerca(fila.horasSinCubrir, sumaDe(grupo.map((i) => i.horasSinCubrir)))) v.push(`${id}: horasSinCubrir de la fila != suma de items`);
    if (grupo.length >= 2) {
      for (const i of grupo) {
        if (!cerca(i.horasTotalesProyecto, suma)) v.push(`${i.id}: horasTotalesProyecto ${i.horasTotalesProyecto} != suma de areas ${suma}`);
      }
      const hayNulo = grupo.some((i) => i.fechaFinEstimada === null);
      const ultimo = grupo.reduce<string | null>(
        (m, i) => (i.fechaFinEstimada !== null && (m === null || i.fechaFinEstimada > m) ? i.fechaFinEstimada : m),
        null,
      );
      const esperado = hayNulo ? null : ultimo;
      if (fila.fechaFinEstimada !== esperado) v.push(`${id}: fin del proyecto ${fila.fechaFinEstimada} != fin del ultimo area ${esperado}`);
      if (fila.fechaDeadline !== null && fila.fechaFinReal === null) {
        const todasCumplen = grupo.every((i) => i.cumpleDeadline === true);
        if (fila.cumpleDeadline !== todasCumplen) v.push(`${id}: cumple=${fila.cumpleDeadline} pero las areas cumplen=${todasCumplen}`);
      }
      if (!fila.esMultiarea || fila.cantidadAreas !== grupo.length) v.push(`${id}: marcado de varias areas incorrecto`);
    }
  }
  return v;
}

/** (i) Tope por persona: lo aportado directamente por una asignacion con tope nunca lo supera. */
export function invTopes(datos: DatosModelo, r: ResultadoMotor, incluidas: readonly string[]): string[] {
  const v: string[] = [];
  const esc = armarEscenario(datos, incluidas);
  const itemsPorId = new Map(esc.items.map((i) => [i.id, i]));
  const porPar = new Map<string, Asignacion[]>();
  for (const a of esc.asignaciones) {
    const k = `${a.colaboradorId}|${a.proyectoId ?? a.cotizacionId}`;
    porPar.set(k, [...(porPar.get(k) ?? []), a]);
  }
  for (const [k, lista] of porPar) {
    if (lista.length !== 1) continue; // con varias asignaciones al mismo item no se puede separar lo que aporto cada una
    const a = lista[0]!;
    const itemId = (a.proyectoId ?? a.cotizacionId)!;
    const item = itemsPorId.get(itemId);
    if (item === undefined) continue;
    const tope = a.topeHorasProyecto ?? (a.topePorcentajeProyecto != null ? a.topePorcentajeProyecto * item.horasTotalesProyecto : null);
    if (tope === null) continue;
    const c = r.colaboradores.find((x) => x.id === a.colaboradorId);
    const aportado = sumaDe((c?.porSemana ?? []).map((s) => s.horasPorItem[itemId] ?? 0));
    if (aportado > tope * (1 + TOL) + TOL) v.push(`${k}: aporto ${aportado} h con un tope de ${tope} h`);
  }
  return v;
}

function sumarPorFiltro(r: ResultadoMotor, filtros: FiltroVista[], campo: 'capacidadTotal' | 'horasProyectos' | 'horasCotizaciones' | 'horasOcupadas' | 'horasLibres' | 'objetivoHoras', objetivo: number): number[] {
  const acum = new Array<number>(r.semanas.length).fill(0);
  for (const f of filtros) {
    resumenSemanal(r, f, objetivo).semanas.forEach((s, i) => {
      acum[i] = (acum[i] ?? 0) + s[campo];
    });
  }
  return acum;
}

/** (d) + coherencia entre vistas: semanal, trimestral, detalle, Gantt. Ninguna calcula por su cuenta. */
export function invVistas(datos: DatosModelo, r: ResultadoMotor, objetivoOcupacion: number): string[] {
  const v: string[] = [];
  const total = resumenSemanal(r, FILTRO_VACIO, objetivoOcupacion);
  const objetivoSemana = objetivoOcupacion;
  const objetivoTrimestre = objetivoOcupacion;

  // La vista semanal sin filtro es exactamente el agregado del motor.
  total.semanas.forEach((s, i) => {
    const a = r.agregadoPorSemana[i]!;
    if (s.semana !== a.semana) v.push(`vista semanal desalineada en ${s.semana}`);
    for (const campo of ['capacidadTotal', 'horasProyectos', 'horasCotizaciones', 'horasOcupadas', 'horasLibres'] as const) {
      if (!cerca(s[campo], a[campo])) v.push(`${s.semana}: vista ${campo} ${s[campo]} != motor ${a[campo]}`);
    }
    // D55: el objetivo es el porcentaje por la capacidad BASE (horas de las personas, sin descuentos) de toda la empresa.
    const baseTotal = sumaDe(r.colaboradores.map((c) => c.porSemana.find((x) => x.semana === s.semana)?.capacidad.horasBase ?? 0));
    if (!cerca(s.objetivoHoras, objetivoOcupacion * baseTotal)) v.push(`${s.semana}: objetivo sin filtro ${s.objetivoHoras} != ${objetivoOcupacion} x ${baseTotal}`);
  });

  // (d) La suma de las areas (una por una) reconstruye el total.
  const areas = [...new Set(r.colaboradores.map((c) => c.area))];
  const porArea = areas.map((area) => ({ ...FILTRO_VACIO, areas: [area] }));
  const subareas = [...new Set(r.colaboradores.map((c) => claveSubarea(c.area, c.subarea)))];
  const porSubarea = subareas.map((k) => ({ ...FILTRO_VACIO, subareas: [k] }));
  const estados: EstadoItemVista[] = ['en curso', 'pausado', 'terminado', 'cotizacion'];
  const proyectosIds = [...new Set(r.items.map((i) => i.proyectoId))];
  const comparar = (nombre: string, filtros: FiltroVista[], campos: Array<'capacidadTotal' | 'horasProyectos' | 'horasCotizaciones' | 'horasOcupadas' | 'horasLibres' | 'objetivoHoras'>, esperadoCapacidad = true): void => {
    for (const campo of campos) {
      if (campo === 'capacidadTotal' && !esperadoCapacidad) continue;
      const suma = sumarPorFiltro(r, filtros, campo, objetivoSemana);
      total.semanas.forEach((s, i) => {
        if (!cerca(suma[i]!, s[campo])) v.push(`${s.semana}: suma por ${nombre} de ${campo} = ${suma[i]} != total ${s[campo]}`);
      });
    }
  };
  comparar('area', porArea, ['capacidadTotal', 'horasProyectos', 'horasCotizaciones', 'horasOcupadas', 'horasLibres', 'objetivoHoras']);
  comparar('subarea', porSubarea, ['capacidadTotal', 'horasProyectos', 'horasCotizaciones', 'horasOcupadas', 'horasLibres', 'objetivoHoras']);
  // Por estado y por proyecto se reparten solo las horas ocupadas (la capacidad no se recorta).
  comparar('estado', estados.map((e) => ({ ...FILTRO_VACIO, estados: [e] })), ['horasProyectos', 'horasCotizaciones', 'horasOcupadas']);
  comparar('proyecto', proyectosIds.map((id) => ({ ...FILTRO_VACIO, itemIds: [id] })), ['horasProyectos', 'horasCotizaciones', 'horasOcupadas']);

  // Libres por area: ninguna area ocupa mas de lo que tiene.
  for (const f of porArea) {
    for (const s of resumenSemanal(r, f, objetivoSemana).semanas) {
      if (s.horasOcupadas > s.capacidadTotal * (1 + TOL) + TOL) v.push(`${s.semana} ${f.areas[0]}: ocupadas ${s.horasOcupadas} > capacidad ${s.capacidadTotal}`);
    }
  }

  // Kpis = suma de las semanas.
  const k = total.kpis;
  if (!cerca(k.capacidadTotal, sumaDe(total.semanas.map((s) => s.capacidadTotal)))) v.push('kpi capacidadTotal != suma semanal');
  if (!cerca(k.horasOcupadas, sumaDe(total.semanas.map((s) => s.horasOcupadas)))) v.push('kpi horasOcupadas != suma semanal');
  if (!cerca(k.horasPorVender, Math.max(0, k.capacidadTotal - k.horasOcupadas))) v.push('kpi horasPorVender != max(0, capacidad - ocupadas)');

  // Trimestral = suma de las semanas de cada trimestre fiscal, sin filtro y por area.
  for (const f of [FILTRO_VACIO, ...porArea]) {
    const sem = resumenSemanal(r, f, objetivoSemana).semanas;
    const tri = resumenTrimestral(r, f, objetivoTrimestre).trimestres;
    const porT = new Map<string, { cap: number; oc: number; n: number }>();
    for (const s of sem) {
      const t = trimestreDe(s.semana).clave;
      const a = porT.get(t) ?? { cap: 0, oc: 0, n: 0 };
      a.cap += s.capacidadTotal;
      a.oc += s.horasOcupadas;
      a.n += 1;
      porT.set(t, a);
    }
    if (tri.length !== porT.size) v.push(`trimestral: ${tri.length} trimestres vs ${porT.size} en el semanal`);
    for (const t of tri) {
      const a = porT.get(t.clave);
      if (a === undefined) {
        v.push(`trimestral: ${t.clave} sin semanas`);
        continue;
      }
      if (!cerca(t.capacidadTotal, a.cap) || !cerca(t.horasOcupadas, a.oc) || t.semanas !== a.n) {
        v.push(`trimestral ${t.clave} (${f.areas[0] ?? 'todo'}): capacidad/ocupadas/semanas no coinciden con el semanal`);
      }
      if (!cerca(t.horasLibres, Math.max(0, t.capacidadTotal - t.horasOcupadas))) v.push(`trimestral ${t.clave}: libres incorrectas`);
    }
  }
  // Y la suma de las areas del trimestral reconstruye el total del trimestral.
  const triTotal = resumenTrimestral(r, FILTRO_VACIO, objetivoTrimestre).trimestres;
  const triAreas = porArea.map((f) => resumenTrimestral(r, f, objetivoTrimestre).trimestres);
  for (const t of triTotal) {
    const cap = sumaDe(triAreas.map((x) => x.find((y) => y.clave === t.clave)?.capacidadTotal ?? 0));
    const oc = sumaDe(triAreas.map((x) => x.find((y) => y.clave === t.clave)?.horasOcupadas ?? 0));
    const ob = sumaDe(triAreas.map((x) => x.find((y) => y.clave === t.clave)?.objetivoHoras ?? 0));
    if (!cerca(cap, t.capacidadTotal) || !cerca(oc, t.horasOcupadas)) v.push(`trimestral ${t.clave}: la suma de las areas no reconstruye el total`);
    // El objetivo se calcula sobre la capacidad base: la de las areas suma la de toda la empresa.
    if (!cerca(ob, t.objetivoHoras)) v.push(`trimestral ${t.clave}: los objetivos por area suman ${ob} != ${t.objetivoHoras}`);
  }

  // Detalle por proyecto: las horas repartidas coinciden con lo que muestran las semanas.
  const detalle = detalleProyectos(r, FILTRO_VACIO);
  const totalDetalle = sumaDe(detalle.map((f) => f.horasAsignadas));
  if (!cerca(totalDetalle, sumaDe(total.semanas.map((s) => s.horasOcupadas)))) {
    v.push(`detalle suma ${totalDetalle} h asignadas y el semanal ${sumaDe(total.semanas.map((s) => s.horasOcupadas))} h ocupadas`);
  }
  for (const f of detalle) {
    const items = r.items.filter((i) => i.proyectoId === f.id);
    if (items.length === 0) v.push(`detalle: ${f.id} sin items`);
    if (f.estado !== estadoDeItem(items[0]!)) v.push(`detalle: estado de ${f.id} inconsistente`);
  }
  if (detalle.length !== new Set(r.items.map((i) => i.proyectoId)).size) v.push('detalle: una fila por proyecto');

  // Gantt: una barra por asignacion confirmada, bien formada y con el estado del item.
  const filas = filasGantt(datos, r, FILTRO_GANTT_VACIO);
  // Una asignacion que termina antes de que arranque su proyecto nunca aporta horas y no se dibuja (H-GANTT).
  const dibujables = datos.asignaciones.filter((a) => {
    const inicio = datos.proyectos.find((p) => p.id === a.proyectoId)?.fechaInicio ?? null;
    return !(inicio !== null && a.fechaHasta !== null && a.fechaHasta < inicio);
  });
  if (filas.length !== dibujables.length) v.push(`gantt: ${filas.length} barras para ${dibujables.length} asignaciones confirmadas dibujables`);
  for (const f of filas) {
    if (!esFechaIso(f.fechaInicio) || !esFechaIso(f.fechaFin)) v.push(`gantt: fecha invalida en ${f.itemId}`);
  }
  return v;
}

function esFechaIso(f: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(f);
}

/** Todo junto, para usar sobre un resultado cualquiera. */
export function verificarTodo(
  datos: DatosModelo,
  r: ResultadoMotor,
  incluidas: readonly string[],
  objetivoOcupacion = 0.8,
): Record<string, string[]> {
  return {
    numerico: invNumerico(r),
    conservacion: invConservacion(r),
    capacidad: invCapacidad(datos, r),
    agregado: invAgregado(r),
    fechas: invFechas(r),
    faltantes: invFaltantesCoherentes(r),
    liberadoYPool: invLiberadoYPool(r),
    multiarea: invMultiarea(r),
    topes: invTopes(datos, r, incluidas),
    vistas: invVistas(datos, r, objetivoOcupacion),
  };
}
// INVARIANTES>>

// ===========================================================================
// Generacion de escenarios al azar (validos)
// ===========================================================================

const W0 = '2026-01-05'; // lunes
const dia = (n: number): string => sumarDias(W0, n);

const AREAS = [
  { area: 'Simulacion', subareas: ['Procesos', 'Analisis'] },
  { area: 'Diseño', subareas: [] as string[] },
  { area: 'Gestion', subareas: ['G1'] },
];

function areaSub(area: number, sub: number): { area: string; subarea: string | null } {
  const a = AREAS[area % AREAS.length]!;
  return { area: a.area, subarea: sub < 0 || a.subareas.length === 0 ? null : a.subareas[sub % a.subareas.length]! };
}

interface EspecAreaSub {
  area: number;
  sub: number;
}
interface EspecColab extends EspecAreaSub {
  horas: number;
  alta: number;
  baja: number | null;
}
interface EspecAusencia {
  c: number;
  sem: number;
  vac: number;
  extra: number;
}
interface EspecFeriado {
  sem: number;
  dia: number;
  horas: number;
}
interface EspecPausa {
  gap: number;
  dur: number | null;
}
interface EspecTramo extends EspecAreaSub {
  peso: number;
}
type EspecDedic = { tipo: 'excl' } | { tipo: 'pct'; v: number } | { tipo: 'horas'; v: number };
type EspecTope = null | { tipo: 'pct'; v: number } | { tipo: 'horas'; v: number };
interface EspecAsig {
  c: number;
  p: number;
  desde: number;
  hasta: number | null;
  dedic: EspecDedic;
  tope: EspecTope;
}
interface EspecProyecto extends EspecAreaSub {
  horas: number;
  ini: number;
  dl: number | null;
  fin: number | null;
  peso: number | null;
  avance: { pct: number; cons: number } | null;
  pausas: EspecPausa[];
  multi: EspecTramo[] | null;
}
interface EspecCotizacion extends EspecAreaSub {
  horas: number;
  ini: number;
  dl: number | null;
  peso: number | null;
  multi: EspecTramo[] | null;
  convertida: boolean;
  asigs: EspecAsig[];
}
interface EspecEscenario {
  colabs: EspecColab[];
  ausencias: EspecAusencia[];
  feriados: EspecFeriado[];
  proyectos: EspecProyecto[];
  asigs: EspecAsig[];
  cotizaciones: EspecCotizacion[];
  seleccion: number;
  eficiencia: number;
  hoy: number;
  horizonte: number;
  permutacion: number;
}

const arbAreaSub = { area: fc.nat({ max: 2 }), sub: fc.integer({ min: -1, max: 1 }) };
const arbColab: fc.Arbitrary<EspecColab> = fc.record({
  ...arbAreaSub,
  horas: fc.constantFrom(20, 30, 37.5, 40, 45),
  alta: fc.integer({ min: -70, max: 21 }),
  baja: fc.option(fc.integer({ min: 0, max: 140 }), { nil: null, freq: 4 }),
});
const arbAusencia: fc.Arbitrary<EspecAusencia> = fc.record({
  c: fc.nat({ max: 50 }),
  sem: fc.integer({ min: -6, max: 14 }),
  vac: fc.constantFrom(0, 4, 8, 9, 18, 27, 40),
  extra: fc.constantFrom(0, 0, 4, 8),
});
const arbFeriado: fc.Arbitrary<EspecFeriado> = fc.record({
  sem: fc.integer({ min: -6, max: 14 }),
  dia: fc.integer({ min: 0, max: 4 }),
  horas: fc.constantFrom(9, 18),
});
const arbPausa: fc.Arbitrary<EspecPausa> = fc.record({
  gap: fc.integer({ min: 1, max: 30 }),
  dur: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null, freq: 3 }),
});
const arbTramo: fc.Arbitrary<EspecTramo> = fc.record({ ...arbAreaSub, peso: fc.integer({ min: 1, max: 5 }) });
const arbDedic: fc.Arbitrary<EspecDedic> = fc.oneof(
  fc.constant<EspecDedic>({ tipo: 'excl' }),
  fc.record({ tipo: fc.constant('pct' as const), v: fc.constantFrom(10, 25, 33, 50, 70, 100) }),
  fc.record({ tipo: fc.constant('horas' as const), v: fc.constantFrom(8, 16, 40, 100) }),
);
const arbTope: fc.Arbitrary<EspecTope> = fc.oneof(
  { arbitrary: fc.constant<EspecTope>(null), weight: 4 },
  { arbitrary: fc.record({ tipo: fc.constant('pct' as const), v: fc.constantFrom(10, 25, 50, 100) }), weight: 1 },
  { arbitrary: fc.record({ tipo: fc.constant('horas' as const), v: fc.constantFrom(8, 20, 60, 150) }), weight: 1 },
);
const arbAsig: fc.Arbitrary<EspecAsig> = fc.record({
  c: fc.nat({ max: 50 }),
  p: fc.nat({ max: 50 }),
  desde: fc.integer({ min: -20, max: 40 }),
  hasta: fc.option(fc.integer({ min: 0, max: 120 }), { nil: null, freq: 2 }),
  dedic: arbDedic,
  tope: arbTope,
});
const arbProyecto: fc.Arbitrary<EspecProyecto> = fc.record({
  ...arbAreaSub,
  horas: fc.integer({ min: 10, max: 300 }),
  ini: fc.integer({ min: -35, max: 42 }),
  dl: fc.option(fc.oneof(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 10, max: 90 })), { nil: null, freq: 2 }),
  fin: fc.option(fc.integer({ min: 0, max: 90 }), { nil: null, freq: 4 }),
  peso: fc.option(fc.constantFrom(0, 1, 2, 3, 4), { nil: null, freq: 2 }),
  avance: fc.option(fc.record({ pct: fc.integer({ min: 1, max: 100 }), cons: fc.integer({ min: 1, max: 300 }) }), { nil: null, freq: 3 }),
  pausas: fc.array(arbPausa, { maxLength: 2 }),
  multi: fc.option(fc.array(arbTramo, { minLength: 2, maxLength: 3 }), { nil: null, freq: 3 }),
});
const arbCotizacion: fc.Arbitrary<EspecCotizacion> = fc.record({
  ...arbAreaSub,
  horas: fc.integer({ min: 10, max: 300 }),
  ini: fc.integer({ min: -14, max: 42 }),
  dl: fc.option(fc.oneof(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 10, max: 90 })), { nil: null, freq: 2 }),
  peso: fc.option(fc.constantFrom(0, 1, 2, 3, 4), { nil: null, freq: 2 }),
  multi: fc.option(fc.array(arbTramo, { minLength: 2, maxLength: 3 }), { nil: null, freq: 4 }),
  convertida: fc.boolean(),
  asigs: fc.array(arbAsig, { maxLength: 3 }),
});
const arbEscenario: fc.Arbitrary<EspecEscenario> = fc.record({
  colabs: fc.array(arbColab, { minLength: 1, maxLength: 6 }),
  ausencias: fc.array(arbAusencia, { maxLength: 6 }),
  feriados: fc.array(arbFeriado, { maxLength: 3 }),
  proyectos: fc.array(arbProyecto, { minLength: 1, maxLength: 6 }),
  asigs: fc.array(arbAsig, { maxLength: 8 }),
  cotizaciones: fc.array(arbCotizacion, { maxLength: 3 }),
  seleccion: fc.nat({ max: 7 }),
  eficiencia: fc.constantFrom(1, 0.8, 0.9, 0.75),
  hoy: fc.integer({ min: -20, max: 40 }),
  horizonte: fc.integer({ min: 4, max: 14 }),
  permutacion: fc.integer({ min: 1, max: 1_000_000 }),
});

interface Construido {
  datos: DatosModelo;
  incluidas: string[];
  hoy: string;
  opc: { hoy: string; horizonteSemanas: number };
}

/** Parte `horas` entre las areas con los pesos dados (cada una al menos 1 h), o `null` si no se puede. */
function partirHoras(horas: number, tramos: EspecTramo[]): Array<EspecTramo & { horas: number }> | null {
  const vistos = new Set<string>();
  const unicos = tramos.filter((t) => {
    const a = areaSub(t.area, t.sub);
    const k = `${a.area}|${a.subarea}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  if (unicos.length < 2) return null;
  const totalPeso = unicos.reduce((s, t) => s + t.peso, 0);
  const partes = unicos.map((t) => ({ ...t, horas: Math.max(1, Math.floor((horas * t.peso) / totalPeso)) }));
  const sinUltima = partes.slice(0, -1).reduce((s, t) => s + t.horas, 0);
  const ultima = horas - sinUltima;
  if (ultima < 1) return null;
  partes[partes.length - 1]!.horas = ultima;
  return partes;
}

function permutar<T>(xs: readonly T[], semilla: number): T[] {
  let s = semilla >>> 0;
  const azar = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copia = [...xs];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [copia[i], copia[j]] = [copia[j]!, copia[i]!];
  }
  return copia;
}

interface OpcionesConstruccion {
  /** Descarta las asignaciones que `validarAsignacion` rechazaria (escenario "cargado desde el panel"). */
  validar?: boolean;
  /** Permite ausencias en semanas en las que la persona no esta vigente (alta/baja). */
  ausenciasFueraDeVigencia?: boolean;
}

function construir(spec: EspecEscenario, opciones: OpcionesConstruccion = {}): Construido {
  const colaboradores: Colaborador[] = spec.colabs.map((c, i) => ({
    id: `c${i}`,
    nombre: `Persona ${i}`,
    ...areaSub(c.area, c.sub),
    horasPorSemana: c.horas,
    fechaAlta: dia(c.alta),
    fechaBaja: c.baja === null ? null : dia(c.alta + 7 + c.baja),
  }));
  const colab = (i: number): Colaborador => colaboradores[i % colaboradores.length]!;

  const ausencias: Ausencia[] = [];
  const vistas = new Set<string>();
  for (const a of spec.ausencias) {
    const c = colab(a.c);
    const semana = dia(a.sem * 7);
    const k = `${c.id}|${semana}`;
    if (vistas.has(k) || (a.vac <= 0 && a.extra <= 0)) continue;
    if (opciones.ausenciasFueraDeVigencia !== true) {
      if (diasHabilesDeSemanaEn(semana, { desde: c.fechaAlta, hasta: c.fechaBaja }).length === 0) continue;
    }
    vistas.add(k);
    ausencias.push({ colaboradorId: c.id, semana, horasPorTipo: a.vac > 0 ? { vacaciones: a.vac } : {}, horasExtra: a.extra });
  }

  const excepciones: ExcepcionSemanal[] = spec.feriados.map((f) => ({
    semana: dia(f.sem * 7 + f.dia),
    motivo: 'Feriado',
    horasADescontar: f.horas,
  }));

  const proyectos: Proyecto[] = spec.proyectos.map((p, i) => {
    const inicio = dia(p.ini);
    const tramosEsp = p.multi === null ? null : partirHoras(p.horas, p.multi);
    const tramos: TramoArea[] | undefined =
      tramosEsp === null
        ? undefined
        : tramosEsp.map((t, j) => ({
            id: `t${j}`,
            ...areaSub(t.area, t.sub),
            horasPresupuestadas: t.horas,
            porcentajeAvance: j === 0 && p.avance !== null ? p.avance.pct : null,
            horasConsumidas: j === 0 && p.avance !== null ? p.avance.cons : null,
          }));
    const principal = tramos !== undefined ? { area: tramos[0]!.area, subarea: tramos[0]!.subarea } : areaSub(p.area, p.sub);
    const cerrado = p.fin !== null;
    // Pausas encadenadas, sin superponerse; la ultima puede quedar abierta (solo si el proyecto no cerro).
    const pausas: Pausa[] = [];
    if (!cerrado) {
      let cursor = inicio;
      for (const [j, e] of p.pausas.entries()) {
        const desde = sumarDias(cursor, e.gap);
        if (e.dur === null) {
          pausas.push({ id: `pa${i}_${j}`, desde, hasta: null });
          break;
        }
        const hasta = sumarDias(desde, e.dur);
        pausas.push({ id: `pa${i}_${j}`, desde, hasta });
        cursor = sumarDias(hasta, 1);
      }
    }
    const pausaAbierta = pausas.some((x) => x.hasta === null);
    return {
      id: `p${i}`,
      nombre: `Proyecto ${i}`,
      numeroPresupuesto: null,
      cliente: null,
      ...principal,
      horasPresupuestadas: p.horas,
      fechaInicio: inicio,
      fechaDeadline: p.dl === null || pausaAbierta ? null : sumarDias(inicio, p.dl),
      fechaFinReal: p.fin === null ? null : sumarDias(inicio, p.fin),
      pesoPrioridad: p.peso,
      porcentajeAvance: tramos === undefined && p.avance !== null ? p.avance.pct : null,
      horasConsumidas: tramos === undefined && p.avance !== null ? p.avance.cons : null,
      porcentajeFacturacion: null,
      facturacionModificadoEn: null,
      pausas,
      ...(tramos !== undefined ? { tramos } : {}),
    };
  });

  const cotizaciones: Cotizacion[] = spec.cotizaciones.map((c, i) => {
    const tramosEsp = c.multi === null ? null : partirHoras(c.horas, c.multi);
    const tramos: TramoCotizacion[] | undefined =
      tramosEsp === null ? undefined : tramosEsp.map((t, j) => ({ id: `t${j}`, ...areaSub(t.area, t.sub), horasTotales: t.horas }));
    const principal = tramos !== undefined ? { area: tramos[0]!.area, subarea: tramos[0]!.subarea } : areaSub(c.area, c.sub);
    const inicio = dia(c.ini);
    return {
      id: `k${i}`,
      nombre: `Cotizacion ${i}`,
      numeroPresupuesto: null,
      cliente: null,
      ...principal,
      horasTotales: c.horas,
      fechaInicio: inicio,
      fechaDeadline: c.dl === null ? null : sumarDias(inicio, c.dl),
      pesoPrioridad: c.peso,
      estado: c.convertida ? 'Proyecto en curso' : 'Activo',
      observaciones: null,
      idHubspot: null,
      fechaCotizada: null,
      proyectoConvertidoId: c.convertida ? 'p0' : null,
      ...(tramos !== undefined ? { tramos } : {}),
    };
  });

  const parametros = { ...PARAMETROS_INICIALES, eficienciaBase: spec.eficiencia };
  const hoy = dia(spec.hoy);
  let datos: DatosModelo = {
    colaboradores,
    ausencias,
    excepciones,
    proyectos,
    asignaciones: [],
    cotizaciones,
    asignacionesCotizacion: [],
    parametros,
  };

  const construirAsignacion = (e: EspecAsig, i: number, destino: { proyecto?: Proyecto; cotizacion?: Cotizacion }): Asignacion => {
    const c = colab(e.c);
    let desde = dia(e.desde);
    let hasta = e.hasta === null ? null : sumarDias(desde, e.hasta);
    if (c.fechaBaja !== null) {
      // Regla de la seccion 21: con baja cargada la asignacion termina ese dia o antes.
      if (hasta === null || hasta > c.fechaBaja) hasta = c.fechaBaja;
      if (desde > hasta) desde = hasta;
    }
    const tramos = destino.proyecto?.tramos ?? destino.cotizacion?.tramos;
    let representada: { area: string; subarea: string | null } | null = null;
    if (tramos !== undefined && tramos.length >= 2 && !tramos.some((t) => t.area === c.area)) {
      representada = { area: tramos[0]!.area, subarea: tramos[0]!.subarea };
    }
    let dedic = e.dedic;
    if (opciones.validar === true && dedic.tipo === 'horas') {
      // Una carga en horas se convierte a % con la capacidad del rango: con "hasta" abierto (o mas alla del horizonte que
      // calcula el motor) el panel y el motor miden rangos distintos (pregunta abierta 16.2): se la deja como exclusiva.
      const finHorizonte = sumarDias(lunesDe(hoy), spec.horizonte * 7 + 6);
      // Tambien el panel mide la capacidad desde la fecha desde aunque el proyecto arranque despues, o con pausas / cierre (H-HORAS-VENTANA).
      const inicioDestino = destino.proyecto?.fechaInicio ?? destino.cotizacion?.fechaInicio ?? desde;
      const ventanaLimpia = destino.proyecto === undefined || (destino.proyecto.fechaFinReal === null && destino.proyecto.pausas.length === 0);
      if (hasta === null || hasta > finHorizonte || desde < inicioDestino || !ventanaLimpia) dedic = { tipo: 'excl' };
    }
    return {
      id: `a${destino.proyecto !== undefined ? 'p' : 'k'}${i}`,
      colaboradorId: c.id,
      proyectoId: destino.proyecto?.id ?? null,
      cotizacionId: destino.cotizacion?.id ?? null,
      fechaDesde: desde,
      fechaHasta: hasta,
      modo: dedic.tipo === 'horas' ? 'horas' : 'porcentaje',
      pesoDedicacion: dedic.tipo === 'pct' ? dedic.v / 100 : null,
      horasAsignadas: dedic.tipo === 'horas' ? dedic.v : null,
      porcentajeSobre: 'persona',
      topePorcentajeProyecto: e.tope?.tipo === 'pct' ? e.tope.v / 100 : null,
      topeHorasProyecto: e.tope?.tipo === 'horas' ? e.tope.v : null,
      areaRepresentada: representada?.area ?? null,
      subareaRepresentada: representada?.subarea ?? null,
    };
  };

  const aceptar = (a: Asignacion): boolean => {
    if (opciones.validar !== true) return true;
    const propuesta: AsignacionPropuesta = {
      colaboradorId: a.colaboradorId,
      proyectoId: a.proyectoId,
      cotizacionId: a.cotizacionId,
      fechaDesde: a.fechaDesde,
      fechaHasta: a.fechaHasta,
      modo: a.modo,
      pesoDedicacion: a.pesoDedicacion,
      horasAsignadas: a.horasAsignadas,
      porcentajeSobre: a.porcentajeSobre,
      topePorcentajeProyecto: a.topePorcentajeProyecto,
      topeHorasProyecto: a.topeHorasProyecto,
      areaRepresentada: a.areaRepresentada,
      subareaRepresentada: a.subareaRepresentada,
    };
    return validarAsignacion(datos, propuesta, hoy).valido;
  };

  const asignaciones: Asignacion[] = [];
  spec.asigs.forEach((e, i) => {
    const p = proyectos[e.p % proyectos.length]!;
    const a = construirAsignacion(e, i, { proyecto: p });
    if (!aceptar(a)) return;
    asignaciones.push(a);
    datos = { ...datos, asignaciones: [...asignaciones] };
  });
  const asignacionesCotizacion: Asignacion[] = [];
  spec.cotizaciones.forEach((c, ci) => {
    c.asigs.forEach((e, j) => {
      const a = construirAsignacion(e, ci * 10 + j, { cotizacion: cotizaciones[ci]! });
      if (!aceptar(a)) return;
      asignacionesCotizacion.push(a);
      datos = { ...datos, asignacionesCotizacion: [...asignacionesCotizacion] };
    });
  });

  const incluidas = cotizaciones.filter((_, i) => (spec.seleccion & (1 << i)) !== 0).map((c) => c.id);
  return { datos, incluidas, hoy, opc: { hoy, horizonteSemanas: spec.horizonte } };
}

// ===========================================================================
// Ejecucion de propiedades
// ===========================================================================

const TIEMPO_MAXIMO = 900_000;
const SEMILLA = Number(process.env['PROP_SEED'] ?? 20261105);
const CORRIDAS = Number(process.env['PROP_RUNS'] ?? 60);
const ajustes = <T extends unknown[] = [EspecEscenario]>(corridas = CORRIDAS): fc.Parameters<T> => ({
  numRuns: corridas,
  seed: SEMILLA,
});

function exigirVacio(nombre: string, violaciones: string[]): void {
  if (violaciones.length > 0) {
    throw new Error(`${nombre}: ${violaciones.length} violaciones\n  ${violaciones.slice(0, 8).join('\n  ')}`);
  }
}

function propiedad(
  titulo: string,
  verificar: (c: Construido, spec: EspecEscenario) => void,
  opciones: OpcionesConstruccion = {},
  corridas = CORRIDAS,
): void {
  it(titulo, () => {
    fc.assert(
      fc.property(arbEscenario, (spec) => {
        verificar(construir(spec, opciones), spec);
      }),
      ajustes(corridas),
    );
  }, TIEMPO_MAXIMO);
}

const resolver = (c: Construido): ResultadoMotor => calcularConCotizaciones(c.datos, c.incluidas, c.opc);

describe('Cobertura del generador (que las propiedades no sean vacias)', () => {
  it('los escenarios al azar ejercitan sobreasignacion, topes, varias areas, pausas, cierres, pool, cotizaciones y deadlines', () => {
    const muestra = fc.sample(arbEscenario, { numRuns: 300, seed: SEMILLA });
    const cuenta: Record<string, number> = {};
    const sumar = (k: string, cond: boolean): void => {
      cuenta[k] = (cuenta[k] ?? 0) + (cond ? 1 : 0);
    };
    for (const spec of muestra) {
      for (const validar of [false, true]) {
        if (validar && muestra.indexOf(spec) >= 80) continue;
        const c = construir(spec, { validar });
        const r = resolver(c);
        const k = validar ? 'validado: ' : '';
        sumar(`${k}con asignaciones confirmadas`, c.datos.asignaciones.length > 0);
        sumar(`${k}con asignaciones a cotizaciones incluidas`, c.incluidas.some((id) => c.datos.asignacionesCotizacion.some((a) => a.cotizacionId === id)));
        sumar(`${k}con sobreasignacion`, r.alertasSobreasignacion.length > 0);
        sumar(`${k}con proyecto de varias areas`, c.datos.proyectos.some((p) => (p.tramos?.length ?? 0) >= 2));
        sumar(`${k}con cotizacion de varias areas incluida`, c.datos.cotizaciones.some((q) => (q.tramos?.length ?? 0) >= 2 && c.incluidas.includes(q.id)));
        sumar(`${k}con pausa abierta`, c.datos.proyectos.some((p) => p.pausas.some((x) => x.hasta === null)));
        sumar(`${k}con pausa cerrada`, c.datos.proyectos.some((p) => p.pausas.some((x) => x.hasta !== null)));
        sumar(`${k}con proyecto cerrado`, c.datos.proyectos.some((p) => p.fechaFinReal !== null));
        sumar(`${k}con proyecto que termino con horas sin ejecutar`, r.items.some((i) => i.fechaFinReal !== null && i.horasSinCubrir > 1e-9));
        sumar(`${k}con avance cargado`, c.datos.proyectos.some((p) => p.porcentajeAvance !== null || (p.tramos ?? []).some((t) => t.porcentajeAvance !== null)));
        sumar(`${k}con item solo pool`, r.items.some((i) => i.soloPool));
        sumar(`${k}con item con directas y fin estimado`, r.items.some((i) => !i.soloPool && i.fechaFinEstimada !== null));
        sumar(`${k}con item que cumple el limite`, r.items.some((i) => i.cumpleDeadline === true));
        sumar(`${k}con item que NO cumple el limite`, r.items.some((i) => i.cumpleDeadline === false));
        sumar(`${k}con tope en alguna asignacion`, [...c.datos.asignaciones, ...c.datos.asignacionesCotizacion].some((a) => (a.topeHorasProyecto ?? a.topePorcentajeProyecto ?? null) !== null));
        sumar(`${k}con asignacion en horas`, c.datos.asignaciones.some((a) => a.modo === 'horas'));
        sumar(`${k}con horas liberadas por un item que termino a mitad de semana`, r.colaboradores.some((q) => q.porSemana.some((s) => s.horasNoConsumidas > 1e-6)));
        sumar(`${k}con persona con baja`, c.datos.colaboradores.some((q) => q.fechaBaja !== null));
        sumar(`${k}con item sin cubrir en el horizonte`, r.items.some((i) => i.horasSinCubrir > 1e-9 && i.fechaFinReal === null));
        sumar(`${k}con cotizacion incluida`, r.cotizacionesIncluidas.length > 0);
      }
    }
    if (process.env['PROP_VERBOSO'] !== undefined) {
      console.log('[cobertura del generador, de 300 escenarios]\n' + Object.entries(cuenta).map(([k, n]) => `  ${k}: ${n}`).join('\n'));
    }
    for (const [k, n] of Object.entries(cuenta)) {
      // En el modo validado las cargas en horas casi nunca pasan los filtros (H-HORAS-VENTANA / 16.2) y la sobreasignacion es rara: no se exige.
      if (k.startsWith('validado: con sobreasignacion') || k.startsWith('validado: con item que cumple') || k.startsWith('validado: con asignacion en horas')) continue;
      expect(n, k).toBeGreaterThan(0);
    }
  }, TIEMPO_MAXIMO);
});

describe('Propiedades del motor sobre escenarios al azar', () => {
  propiedad('(a) conservacion de horas: por item, por semana, por persona y contra el agregado', (c) => {
    exigirVacio('conservacion', invConservacion(resolver(c)));
  });

  propiedad('(b) capacidad: la formula D7 y nadie entrega mas de su capacidad efectiva en una semana', (c) => {
    exigirVacio('capacidad', invCapacidad(c.datos, resolver(c)));
  });

  propiedad('(c) agregado semanal: libres = max(0, capacidad - ocupadas) y ocupadas = proyectos + cotizaciones', (c) => {
    exigirVacio('agregado', invAgregado(resolver(c)));
  });

  propiedad('(d) las areas y subareas (filtrando una por una) reconstruyen el total; semanal, trimestral, detalle y Gantt coinciden', (c) => {
    exigirVacio('vistas', invVistas(c.datos, resolver(c), 0.8));
  });

  propiedad('(g) ningun campo numerico del resultado es negativo, NaN ni Infinity', (c) => {
    exigirVacio('numerico', invNumerico(resolver(c)));
  });

  propiedad('(i) tope por persona: lo aportado por una asignacion con tope nunca lo supera', (c) => {
    exigirVacio('topes', invTopes(c.datos, resolver(c), c.incluidas));
  });

  propiedad('(j) tiempo liberado: un item terminado no recibe ni aporta horas despues, y su pool sale solo de su area/subarea', (c) => {
    exigirVacio('liberado', invLiberadoYPool(resolver(c)));
  });

  propiedad('(k) varias areas: horas del proyecto = suma de sus items y termina cuando termina el ultimo', (c) => {
    exigirVacio('multiarea', invMultiarea(resolver(c)));
  });

  propiedad('todo junto sobre escenarios cargados solo con asignaciones que el panel aceptaria (validarAsignacion)', (c) => {
    const r = resolver(c);
    const todo = verificarTodo(c.datos, r, c.incluidas);
    const malas = Object.entries(todo).flatMap(([k, v]) => v.map((m) => `[${k}] ${m}`));
    exigirVacio('todo', malas);
    // Lo que el panel acepta no puede dejar a nadie sobreasignado SOLO con proyectos reales
    // (validarAsignacion y el motor tienen que coincidir; cotizacion contra cotizacion si puede pasar, ver preguntas).
    const soloReales = r.alertasSobreasignacion.filter((a) => a.items.every((i) => i.tipo === 'proyecto'));
    exigirVacio('el panel acepto una carga que el motor marca como sobreasignada', soloReales.map((a) => `${a.nombre} ${a.semana}: ${a.porcentaje.toFixed(1)} %`));
  }, { validar: true }, 30);

  it('(e) modo "con cotizacion" sin cotizaciones == modo real, numero por numero (aunque haya cotizaciones cargadas, convertidas o ids inexistentes)', () => {
    fc.assert(
      fc.property(arbEscenario, (spec) => {
        const c = construir(spec);
        const real = calcularModoReal(c.datos, c.opc);
        expect(calcularConCotizaciones(c.datos, [], c.opc)).toEqual(real);
        expect(calcularConCotizaciones(c.datos, ['no-existe'], c.opc)).toEqual(real);
        const convertidas = c.datos.cotizaciones.filter((k) => k.proyectoConvertidoId !== null).map((k) => k.id);
        expect(calcularConCotizaciones(c.datos, convertidas, c.opc)).toEqual(real);
        // Sin ninguna cotizacion en los datos tambien da lo mismo en los proyectos reales.
        const sinCot = { ...c.datos, cotizaciones: [], asignacionesCotizacion: [] };
        expect(calcularModoReal(sinCot, c.opc)).toEqual(real);
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);

  it('(f) pureza: mismo input -> mismo output y el input no se muta', () => {
    fc.assert(
      fc.property(arbEscenario, (spec) => {
        const c = construir(spec);
        const antes = structuredClone(c.datos);
        const primero = resolver(c);
        expect(c.datos).toEqual(antes);
        const segundo = resolver(c);
        expect(segundo).toEqual(primero);
        // Un clon profundo del input da el mismo resultado.
        expect(calcularConCotizaciones(structuredClone(c.datos), [...c.incluidas], { ...c.opc })).toEqual(primero);
        // Con el input congelado el motor no puede escribir en el.
        const congelado = congelar(structuredClone(c.datos));
        expect(calcularConCotizaciones(congelado, c.incluidas, c.opc)).toEqual(primero);
        // La escena y las vistas tampoco mutan el resultado del motor.
        const copiaR = structuredClone(primero);
        verificarTodo(c.datos, primero, c.incluidas);
        expect(primero).toEqual(copiaR);
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);

  it('el orden en que se cargan colaboradores, proyectos y asignaciones no cambia el resultado', () => {
    fc.assert(
      fc.property(arbEscenario, (spec) => {
        const c = construir(spec);
        const semilla = spec.permutacion;
        const barajado: DatosModelo = {
          ...c.datos,
          colaboradores: permutar(c.datos.colaboradores, semilla),
          proyectos: permutar(c.datos.proyectos, semilla + 1),
          asignaciones: permutar(c.datos.asignaciones, semilla + 2),
          cotizaciones: permutar(c.datos.cotizaciones, semilla + 3),
          asignacionesCotizacion: permutar(c.datos.asignacionesCotizacion, semilla + 4),
          ausencias: permutar(c.datos.ausencias, semilla + 5),
        };
        const a = resolver(c);
        const b = calcularConCotizaciones(barajado, c.incluidas, c.opc);
        const porId = <T extends { id: string }>(xs: readonly T[]): Map<string, T> => new Map(xs.map((x) => [x.id, x]));
        const itemsB = porId(b.items);
        for (const it of a.items) {
          const o = itemsB.get(it.id)!;
          // Las horas tienen que coincidir. La fecha puede correrse UN dia por el borde de punto flotante (H-REDONDEO-ORDEN, mas abajo).
          const dif = it.fechaFinEstimada === null || o.fechaFinEstimada === null ? (it.fechaFinEstimada === o.fechaFinEstimada ? 0 : 99) : Math.abs(diferenciaEnDias(it.fechaFinEstimada, o.fechaFinEstimada));
          if (!cerca(it.horasAsignadas, o.horasAsignadas, 1e-6) || dif > 1) {
            throw new Error(`item ${it.id}: ${it.horasAsignadas} h / ${it.fechaFinEstimada} vs ${o.horasAsignadas} h / ${o.fechaFinEstimada} al cambiar el orden`);
          }
        }
        a.agregadoPorSemana.forEach((s, i) => {
          if (!cerca(s.horasOcupadas, b.agregadoPorSemana[i]!.horasOcupadas, 1e-6)) throw new Error(`semana ${s.semana}: ocupadas distintas al cambiar el orden`);
        });
        expect(b.alertasSobreasignacion.length).toBe(a.alertasSobreasignacion.length);
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);

  it('(l) una cotizacion sin recursos solo afecta a lo que comparte pool o personas con su area: lo demas no cambia exactamente', () => {
    fc.assert(
      fc.property(arbEscenario, fc.record({ ...arbAreaSub, horas: fc.integer({ min: 10, max: 400 }), ini: fc.integer({ min: -14, max: 30 }), peso: fc.constantFrom(1, 2, 4) }), (spec, extra) => {
        const c = construir(spec);
        const a = areaSub(extra.area, extra.sub);
        const nueva: Cotizacion = {
          id: 'k-extra',
          nombre: 'Extra',
          numeroPresupuesto: null,
          cliente: null,
          ...a,
          horasTotales: extra.horas,
          fechaInicio: dia(extra.ini),
          fechaDeadline: null,
          pesoPrioridad: extra.peso,
          estado: 'Activo',
          observaciones: null,
          idHubspot: null,
          fechaCotizada: null,
          proyectoConvertidoId: null,
        };
        const conExtra = { ...c.datos, cotizaciones: [...c.datos.cotizaciones, nueva] };
        const antes = calcularConCotizaciones(c.datos, c.incluidas, c.opc);
        const despues = calcularConCotizaciones(conExtra, [...c.incluidas, 'k-extra'], c.opc);
        const afectables = itemsAfectablesPorUnaCotizacionSinRecursos(c.datos, c.incluidas, a.area);
        const itemsDespues = new Map(despues.items.map((i) => [i.id, i]));
        for (const it of antes.items) {
          const o = itemsDespues.get(it.id)!;
          if (!afectables.has(it.id)) {
            // Sin pool ni personas en comun con el area de la cotizacion: identico, semana por semana.
            if (!cerca(it.horasAsignadas, o.horasAsignadas, 1e-9) || it.fechaFinEstimada !== o.fechaFinEstimada) {
              throw new Error(`${it.id} (${it.area}) no comparte nada con ${a.area} y cambio: ${it.horasAsignadas} -> ${o.horasAsignadas}`);
            }
            it.porSemana.forEach((sem, i) => {
              if (!cerca(sem.horasTotales, o.porSemana[i]!.horasTotales, 1e-9)) throw new Error(`${it.id} ${sem.semana}: ${sem.horasTotales} -> ${o.porSemana[i]!.horasTotales}`);
            });
            continue;
          }
          // Lo que si comparte puede cambiar en cualquier sentido: ver el contraejemplo de mas abajo (regla D18). Solo en un mundo SIN
          // asignaciones directas competir es siempre monotono (propiedad siguiente).
        }
        // La capacidad nunca cambia por incorporar una cotizacion.
        const capacidadDespues = new Map(despues.agregadoPorSemana.map((x) => [x.semana, x.capacidadTotal]));
        for (const sem of antes.agregadoPorSemana) {
          if (!cerca(sem.capacidadTotal, capacidadDespues.get(sem.semana) ?? Number.NaN, 1e-12)) throw new Error('la capacidad cambio al incorporar una cotizacion');
        }
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);
});

/**
 * Items que una cotizacion SIN recursos del area `areaCotizacion` puede llegar a afectar: los que compiten por el pool de esa
 * area (items de la misma area) y, por transitividad, los que comparten una PERSONA (asignacion directa) con alguno de ellos
 * o con el pool de su area. Todo lo que queda fuera de esa componente conexa no puede cambiar. No alcanza con "las otras areas
 * no cambian": una persona asignada a items de dos areas transmite el efecto (ver el contraejemplo mas abajo).
 */
function itemsAfectablesPorUnaCotizacionSinRecursos(datos: DatosModelo, incluidas: readonly string[], areaCotizacion: string): Set<string> {
  const esc = armarEscenario(datos, incluidas);
  const padre = new Map<string, string>();
  const raiz = (x: string): string => {
    if (!padre.has(x)) padre.set(x, x);
    let r = x;
    while (padre.get(r) !== r) r = padre.get(r)!;
    padre.set(x, r);
    return r;
  };
  const unir = (x: string, y: string): void => {
    padre.set(raiz(x), raiz(y));
  };
  const personas = new Map(datos.colaboradores.map((p) => [p.id, p]));
  for (const it of esc.items) unir(`item:${it.id}`, `area:${it.area}`);
  for (const asig of esc.asignaciones) {
    const itemId = asig.proyectoId ?? asig.cotizacionId;
    const p = personas.get(asig.colaboradorId);
    if (itemId === null || p === undefined) continue;
    unir(`item:${itemId}`, `persona:${p.id}`);
    unir(`persona:${p.id}`, `area:${p.area}`); // su tiempo liberado vuelve al pool de SU area
  }
  const objetivo = raiz(`area:${areaCotizacion}`);
  return new Set(esc.items.filter((it) => raiz(`item:${it.id}`) === objetivo).map((it) => it.id));
}

describe('(l) en un mundo sin asignaciones directas competir por el pool es monotono', () => {
  it('una cotizacion sin recursos nunca le suma horas acumuladas a un proyecto del pool (solo se las quita o las deja igual)', () => {
    const sinAsignaciones = (spec: EspecEscenario): EspecEscenario => ({
      ...spec,
      asigs: [],
      cotizaciones: spec.cotizaciones.map((k) => ({ ...k, asigs: [] })),
    });
    fc.assert(
      fc.property(arbEscenario.map(sinAsignaciones), fc.record({ ...arbAreaSub, horas: fc.integer({ min: 10, max: 400 }), ini: fc.integer({ min: -14, max: 30 }), peso: fc.constantFrom(1, 2, 4) }), (spec, extra) => {
        const c = construir(spec);
        const a = areaSub(extra.area, extra.sub);
        const nueva: Cotizacion = {
          id: 'k-extra',
          nombre: 'Extra',
          numeroPresupuesto: null,
          cliente: null,
          ...a,
          horasTotales: extra.horas,
          fechaInicio: dia(extra.ini),
          fechaDeadline: null,
          pesoPrioridad: extra.peso,
          estado: 'Activo',
          observaciones: null,
          idHubspot: null,
          fechaCotizada: null,
          proyectoConvertidoId: null,
        };
        const antes = calcularConCotizaciones(c.datos, c.incluidas, c.opc);
        const despues = calcularConCotizaciones({ ...c.datos, cotizaciones: [...c.datos.cotizaciones, nueva] }, [...c.incluidas, 'k-extra'], c.opc);
        const itemsDespues = new Map(despues.items.map((i) => [i.id, i]));
        for (const it of antes.items) {
          const o = itemsDespues.get(it.id)!;
          it.porSemana.forEach((sem, i) => {
            if (o.porSemana[i]!.horasAcumuladas > sem.horasAcumuladas + 1e-6) {
              throw new Error(`${it.id} ${sem.semana}: con la cotizacion lleva ${o.porSemana[i]!.horasAcumuladas} h acumuladas y sin ella ${sem.horasAcumuladas}`);
            }
          });
        }
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);
});

describe('(l) forma correcta de afirmar "agregar una cotizacion no baja las horas de los proyectos reales"', () => {
  it('con recursos: una cotizacion que le pide horas a quien ya esta en un proyecto real le QUITA horas a ese proyecto (compiten por la misma persona)', () => {
    const base = mundoH({
      proyectos: [unProyecto('P', { horasPresupuestadas: 1000 })],
      asignaciones: [unaAsignacion('a1', 'P')],
      cotizaciones: [
        {
          id: 'K',
          nombre: 'K',
          numeroPresupuesto: null,
          cliente: null,
          area: 'Simulacion',
          subarea: 'Procesos',
          horasTotales: 500,
          fechaInicio: '2026-01-05',
          fechaDeadline: null,
          pesoPrioridad: null,
          estado: 'Activo',
          observaciones: null,
          idHubspot: null,
          fechaCotizada: null,
          proyectoConvertidoId: null,
        },
      ],
      asignacionesCotizacion: [
        { id: 'ak', colaboradorId: 'c1', proyectoId: null, cotizacionId: 'K', fechaDesde: '2026-01-05', fechaHasta: null, modo: 'porcentaje', pesoDedicacion: null, horasAsignadas: null },
      ],
    });
    const sin = calcularConCotizaciones(base, [], OPC_H).items.find((i) => i.id === 'P')!;
    const con = calcularConCotizaciones(base, ['K'], OPC_H).items.find((i) => i.id === 'P')!;
    expect(sin.porSemana[0]!.horasTotales).toBeCloseTo(45, 6); // dedicacion exclusiva: toda la persona
    expect(con.porSemana[0]!.horasTotales).toBeCloseTo(22.5, 6); // exclusiva en dos destinos: mitad y mitad (D18)
  });

  it('sin recursos: la cotizacion de Diseño tambien puede afectar a un proyecto de Simulacion si una persona de Diseño esta asignada a ambos', () => {
    // Ana (Diseño) esta asignada en forma exclusiva a S (Simulacion) desde la semana 1 y a D (Diseño) desde la semana 2. Beto (Diseño, sin
    // asignaciones) alimenta el pool de Diseño. En la semana 1 D se cubre con el pool; una cotizacion de Diseño sin recursos le quita
    // parte de ese pool, D llega a la semana 2 todavia con horas pendientes y su asignacion con Ana (activa) le saca la mitad de Ana a S.
    const ana: Colaborador = { id: 'ana', nombre: 'Ana', area: 'Diseño', subarea: null, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null };
    const beto: Colaborador = { id: 'beto', nombre: 'Beto', area: 'Diseño', subarea: null, horasPorSemana: 45, fechaAlta: '2025-01-06', fechaBaja: null };
    const datosBase = mundoH({
      colaboradores: [ana, beto],
      proyectos: [
        unProyecto('S', { area: 'Simulacion', subarea: null, horasPresupuestadas: 400 }),
        unProyecto('D', { area: 'Diseño', subarea: null, horasPresupuestadas: 30 }),
      ],
      asignaciones: [
        unaAsignacion('aS', 'S', { colaboradorId: 'ana' }),
        unaAsignacion('aD', 'D', { colaboradorId: 'ana', fechaDesde: '2026-01-12' }),
      ],
      cotizaciones: [
        {
          id: 'K',
          nombre: 'K',
          numeroPresupuesto: null,
          cliente: null,
          area: 'Diseño',
          subarea: null,
          horasTotales: 300,
          fechaInicio: '2026-01-05',
          fechaDeadline: null,
          pesoPrioridad: null,
          estado: 'Activo',
          observaciones: null,
          idHubspot: null,
          fechaCotizada: null,
          proyectoConvertidoId: null,
        },
      ],
    });
    const semana2 = (r: ResultadoMotor): number => r.items.find((i) => i.id === 'S')!.porSemana[1]!.horasTotales;
    const sin = calcularConCotizaciones(datosBase, [], OPC_H);
    const con = calcularConCotizaciones(datosBase, ['K'], OPC_H);
    expect(semana2(sin)).toBeCloseTo(45, 6); // D ya termino en la semana 1: Ana es toda de S
    expect(semana2(con)).toBeLessThan(45 - 1); // con la cotizacion D sigue activo y comparte a Ana con S
    // ... y la formulacion correcta lo cubre: S pertenece a la componente de "Diseño" por la persona en comun.
    expect(itemsAfectablesPorUnaCotizacionSinRecursos(datosBase, [], 'Diseño').has('S')).toBe(true);
  });

  it('el contraejemplo que antes ADELANTABA a un item (pool excluido por semana completa) con el pool por dia (D64) ya no lo adelanta ni lo atrasa', () => {
    // Contraejemplo encontrado por fast-check (reducido): c0 (Gestion, 20 h) tiene una asignacion del 10 % a p0, otra del 40 % a p1 y otra en horas a k0.
    // Sin la cotizacion extra, cuando p1 termina la regla D18 sube a p0 al 100 % de c0 y a k0 (que quedo con 1 h pendiente al vencer su
    // asignacion) no le llega pool hasta que p0 termina. Con una cotizacion extra de Gestion que atrasa a p1, p0 queda en 10 % y c0 libera tiempo:
    // k0 termina antes. Es una consecuencia de D18, no un defecto: lo que importa es que "competir" no siempre quita horas.
    const spec = {"colabs":[{"area":2,"sub":0,"horas":20,"alta":0,"baja":null},{"area":0,"sub":0,"horas":20,"alta":0,"baja":0}],"ausencias":[],"feriados":[],"proyectos":[{"area":0,"sub":0,"horas":10,"ini":0,"dl":null,"fin":null,"peso":null,"avance":{"pct":1,"cons":1},"pausas":[],"multi":null},{"area":0,"sub":0,"horas":10,"ini":0,"dl":null,"fin":null,"peso":null,"avance":{"pct":3,"cons":3},"pausas":[],"multi":[{"area":2,"sub":0,"peso":1},{"area":0,"sub":0,"peso":1},{"area":0,"sub":0,"peso":1}]}],"asigs":[{"c":0,"p":0,"desde":0,"hasta":null,"dedic":{"tipo":"pct","v":10},"tope":null},{"c":0,"p":21,"desde":19,"hasta":null,"dedic":{"tipo":"pct","v":40},"tope":null}],"cotizaciones":[{"area":0,"sub":0,"horas":12,"ini":0,"dl":null,"peso":null,"multi":[{"area":2,"sub":0,"peso":3},{"area":0,"sub":0,"peso":1}],"convertida":false,"asigs":[{"c":0,"p":0,"desde":0,"hasta":63,"dedic":{"tipo":"horas","v":8},"tope":null}]}],"seleccion":7,"eficiencia":1,"hoy":7,"horizonte":14,"permutacion":1} as EspecEscenario;
    const c = construir(spec);
    const a = areaSub(2, 0);
    const extra: Cotizacion = { id: 'k-extra', nombre: 'Extra', numeroPresupuesto: null, cliente: null, ...a, horasTotales: 10, fechaInicio: dia(0), fechaDeadline: null, pesoPrioridad: 1, estado: 'Activo', observaciones: null, idHubspot: null, fechaCotizada: null, proyectoConvertidoId: null };
    const sin = calcularConCotizaciones(c.datos, c.incluidas, c.opc).items.find((i) => i.id === 'k0#t0')!;
    const con = calcularConCotizaciones({ ...c.datos, cotizaciones: [...c.datos.cotizaciones, extra] }, [...c.incluidas, 'k-extra'], c.opc).items.find((i) => i.id === 'k0#t0')!;
    expect(con.fechaFinEstimada).not.toBeNull();
    // Antes (pool excluido la semana entera cuando habia asignacion directa) la cotizacion extra lo adelantaba; con el pool por dia (D64)
    // k0#t0 recibe el pool los dias en que su asignacion ya no lo atiende, con o sin la cotizacion, y no cambia.
    expect(con.fechaFinEstimada).toBe(sin.fechaFinEstimada);
  });
});

/** Congela recursivamente: si el motor intentara escribir en los datos de entrada, explota. */
function congelar<T>(x: T): T {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as object)) congelar(v);
  }
  return x;
}

// ===========================================================================
// (m) Rendimiento
// ===========================================================================

function mulberry(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Escenario grande y determinista: 60 personas, 80 proyectos, 300 asignaciones, 50 semanas. */
function escenarioGrande(): { datos: DatosModelo; opc: { hoy: string; horizonteSemanas: number } } {
  const azar = mulberry(7);
  const entero = (a: number, b: number): number => a + Math.floor(azar() * (b - a + 1));
  const colaboradores: Colaborador[] = Array.from({ length: 60 }, (_, i) => ({
    id: `c${i}`,
    nombre: `Persona ${i}`,
    ...areaSub(entero(0, 2), entero(-1, 1)),
    horasPorSemana: [30, 40, 45][entero(0, 2)]!,
    fechaAlta: dia(-entero(30, 400)),
    fechaBaja: azar() < 0.1 ? dia(entero(60, 300)) : null,
  }));
  const proyectos: Proyecto[] = Array.from({ length: 80 }, (_, i) => {
    const inicio = dia(entero(-120, 120));
    const multi = azar() < 0.2;
    const horas = entero(40, 500);
    const tramos: TramoArea[] | undefined = multi
      ? [
          { id: 't0', ...areaSub(0, 0), horasPresupuestadas: Math.floor(horas / 2), porcentajeAvance: null, horasConsumidas: null },
          { id: 't1', ...areaSub(1, -1), horasPresupuestadas: horas - Math.floor(horas / 2), porcentajeAvance: null, horasConsumidas: null },
        ]
      : undefined;
    return {
      id: `p${i}`,
      nombre: `Proyecto ${i}`,
      numeroPresupuesto: null,
      cliente: null,
      ...(tramos !== undefined ? { area: tramos[0]!.area, subarea: tramos[0]!.subarea } : areaSub(entero(0, 2), entero(-1, 1))),
      horasPresupuestadas: horas,
      fechaInicio: inicio,
      fechaDeadline: azar() < 0.6 ? sumarDias(inicio, entero(30, 200)) : null,
      fechaFinReal: azar() < 0.2 ? sumarDias(inicio, entero(10, 150)) : null,
      pesoPrioridad: azar() < 0.5 ? entero(1, 5) : null,
      porcentajeAvance: azar() < 0.3 ? entero(10, 100) : null,
      horasConsumidas: null,
      porcentajeFacturacion: null,
      facturacionModificadoEn: null,
      pausas: azar() < 0.1 ? [{ id: `pa${i}`, desde: sumarDias(inicio, 20), hasta: sumarDias(inicio, 35) }] : [],
      ...(tramos !== undefined ? { tramos } : {}),
    };
  });
  for (const p of proyectos) if (p.porcentajeAvance !== null) (p as { horasConsumidas: number | null }).horasConsumidas = entero(5, 300);
  const asignaciones: Asignacion[] = Array.from({ length: 300 }, (_, i) => {
    const c = colaboradores[entero(0, colaboradores.length - 1)]!;
    const p = proyectos[entero(0, proyectos.length - 1)]!;
    const desde = sumarDias(p.fechaInicio, entero(0, 20));
    const modo = azar();
    return {
      id: `a${i}`,
      colaboradorId: c.id,
      proyectoId: p.id,
      cotizacionId: null,
      fechaDesde: desde,
      fechaHasta: azar() < 0.5 ? sumarDias(desde, entero(10, 120)) : null,
      modo: modo < 0.2 ? 'horas' : 'porcentaje',
      pesoDedicacion: modo < 0.2 ? null : modo < 0.6 ? [0.1, 0.25, 0.5][entero(0, 2)]! : null,
      horasAsignadas: modo < 0.2 ? entero(10, 100) : null,
      porcentajeSobre: 'persona',
      topePorcentajeProyecto: azar() < 0.15 ? 0.5 : null,
      topeHorasProyecto: null,
      areaRepresentada: p.tramos !== undefined && !p.tramos.some((t) => t.area === c.area) ? p.tramos[0]!.area : null,
      subareaRepresentada: null,
    };
  });
  const ausencias: Ausencia[] = [];
  for (let i = 0; i < 250; i++) {
    const c = colaboradores[entero(0, colaboradores.length - 1)]!;
    const semana = dia(entero(-40, 40) * 7);
    if (!ausencias.some((a) => a.colaboradorId === c.id && a.semana === semana)) {
      ausencias.push({ colaboradorId: c.id, semana, horasPorTipo: { vacaciones: entero(4, 40) }, horasExtra: 0 });
    }
  }
  const cotizaciones: Cotizacion[] = Array.from({ length: 5 }, (_, i) => ({
    id: `k${i}`,
    nombre: `Cotizacion ${i}`,
    numeroPresupuesto: null,
    cliente: null,
    ...areaSub(entero(0, 2), entero(-1, 1)),
    horasTotales: entero(50, 400),
    fechaInicio: dia(entero(0, 60)),
    fechaDeadline: null,
    pesoPrioridad: null,
    estado: 'Activo',
    observaciones: null,
    idHubspot: null,
    fechaCotizada: null,
    proyectoConvertidoId: null,
  }));
  return {
    datos: {
      colaboradores,
      ausencias,
      excepciones: [{ semana: dia(70), motivo: 'Feriado', horasADescontar: 9 }],
      proyectos,
      asignaciones,
      cotizaciones,
      asignacionesCotizacion: [],
      parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 0.8 },
    },
    opc: { hoy: dia(35), horizonteSemanas: 50 },
  };
}

describe('(m) rendimiento con un escenario grande', () => {
  it('60 personas, 80 proyectos, 300 asignaciones y 50 semanas calculan en un tiempo razonable y cumplen los invariantes', () => {
    const { datos, opc } = escenarioGrande();
    expect(datos.colaboradores).toHaveLength(60);
    expect(datos.proyectos).toHaveLength(80);
    expect(datos.asignaciones).toHaveLength(300);

    const t0 = performance.now();
    const real = calcularModoReal(datos, opc);
    const t1 = performance.now();
    const conTodas = calcularConCotizaciones(datos, datos.cotizaciones.map((k) => k.id), opc);
    const t2 = performance.now();
    const msReal = t1 - t0;
    const msCon = t2 - t1;
    console.log(
      `[rendimiento] modo real: ${msReal.toFixed(0)} ms; con 5 cotizaciones: ${msCon.toFixed(0)} ms ` +
        `(${real.semanas.length} semanas, ${real.items.length} items)`,
    );
    expect(real.semanas.length).toBeGreaterThanOrEqual(50);
    expect(msReal).toBeLessThan(20_000);
    expect(msCon).toBeLessThan(20_000);

    const todo = verificarTodo(datos, real, []);
    for (const [k, v] of Object.entries(todo)) {
      // Estos datos son aleatorios y no pasan por el panel: no hace falta que cumplan los topes de carga, solo los invariantes del motor.
      if (v.length > 0) throw new Error(`${k}: ${v.slice(0, 5).join(' | ')}`);
    }
    // calcular() y calcularModoReal() son la misma cuenta
    const directo = calcular(datos, armarEscenario(datos, []), opc);
    expect(directo.agregadoPorSemana).toEqual(real.agregadoPorSemana);
  }, 120_000);
});

// ===========================================================================
// Causalidad: el pasado no depende del "hoy" elegido
// ===========================================================================

describe('causalidad', () => {
  it('las semanas ya transcurridas dan lo mismo sin importar el "hoy" (con dedicacion en % o exclusiva)', () => {
    fc.assert(
      fc.property(arbEscenario, fc.integer({ min: 1, max: 12 }), (spec, semanasMas) => {
        const sinHoras: EspecEscenario = {
          ...spec,
          asigs: spec.asigs.map((a) => (a.dedic.tipo === 'horas' ? { ...a, dedic: { tipo: 'excl' as const } } : a)),
          cotizaciones: spec.cotizaciones.map((k) => ({
            ...k,
            asigs: k.asigs.map((a) => (a.dedic.tipo === 'horas' ? { ...a, dedic: { tipo: 'excl' as const } } : a)),
          })),
        };
        const c = construir(sinHoras);
        const antes = calcularConCotizaciones(c.datos, c.incluidas, c.opc);
        const hoyB = sumarDias(c.hoy, semanasMas * 7);
        const despues = calcularConCotizaciones(c.datos, c.incluidas, { ...c.opc, hoy: hoyB });
        const tope = antes.semanaActual; // hasta aca (inclusive) las dos corridas usan datos reales
        const itemsB = new Map(despues.items.map((i) => [i.id, i]));
        for (const it of antes.items) {
          for (const s of it.porSemana) {
            if (diferenciaEnDias(tope, s.semana) > 0) continue;
            const o = itemsB.get(it.id)!.porSemana.find((x) => x.semana === s.semana);
            if (o === undefined || !cerca(o.horasTotales, s.horasTotales, 1e-9)) {
              throw new Error(`${it.id} ${s.semana}: ${s.horasTotales} h con hoy=${c.hoy} y ${o?.horasTotales} h con hoy=${hoyB}`);
            }
          }
        }
        const colabsB = new Map(despues.colaboradores.map((x) => [x.id, x]));
        for (const col of antes.colaboradores) {
          for (const s of col.porSemana) {
            if (diferenciaEnDias(tope, s.semana) > 0) continue;
            const o = colabsB.get(col.id)!.porSemana.find((x) => x.semana === s.semana)!;
            if (!cerca(o.capacidad.horasEfectivas, s.capacidad.horasEfectivas, 1e-9) || !cerca(o.demanda, s.demanda, 1e-9)) {
              throw new Error(`${col.id} ${s.semana}: capacidad/demanda cambian con el hoy`);
            }
          }
        }
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);
});

// ===========================================================================
// Oraculo independiente: dia por dia, una persona por proyecto (sin compartir ni pool)
// ===========================================================================

interface EspecSimple {
  colabs: EspecColab[];
  items: Array<{
    ini: number;
    fin: number | null;
    horas: number;
    pausas: EspecPausa[];
    desde: number;
    hasta: number | null;
    peso: number | null;
  }>;
  ausencias: EspecAusencia[];
  feriados: EspecFeriado[];
  eficiencia: number;
}

const arbSimple: fc.Arbitrary<EspecSimple> = fc.record({
  colabs: fc.array(arbColab, { minLength: 1, maxLength: 4 }),
  items: fc.array(
    fc.record({
      ini: fc.integer({ min: -10, max: 20 }),
      fin: fc.option(fc.integer({ min: 0, max: 40 }), { nil: null, freq: 3 }),
      horas: fc.integer({ min: 5, max: 200 }),
      pausas: fc.array(arbPausa, { maxLength: 2 }),
      desde: fc.integer({ min: -10, max: 25 }),
      hasta: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null, freq: 2 }),
      peso: fc.constantFrom(null, 0.25, 0.5, 1),
    }),
    { minLength: 1, maxLength: 4 },
  ),
  ausencias: fc.array(arbAusencia, { maxLength: 4 }),
  feriados: fc.array(arbFeriado, { maxLength: 2 }),
  eficiencia: fc.constantFrom(1, 0.8, 0.9),
});

function construirSimple(spec: EspecSimple): { datos: DatosModelo; opc: { hoy: string; horizonteSemanas: number } } {
  const n = Math.min(spec.colabs.length, spec.items.length);
  const colaboradores: Colaborador[] = spec.colabs.slice(0, n).map((c, i) => ({
    id: `c${i}`,
    nombre: `Persona ${i}`,
    ...areaSub(c.area, c.sub),
    horasPorSemana: c.horas,
    fechaAlta: dia(c.alta),
    fechaBaja: c.baja === null ? null : dia(c.alta + 7 + c.baja),
  }));
  const proyectos: Proyecto[] = [];
  const asignaciones: Asignacion[] = [];
  spec.items.slice(0, n).forEach((e, i) => {
    const inicio = dia(e.ini);
    const pausas: Pausa[] = [];
    if (e.fin === null) {
      let cursor = inicio;
      for (const [j, p] of e.pausas.entries()) {
        const desde = sumarDias(cursor, p.gap);
        if (p.dur === null) {
          pausas.push({ id: `pa${i}_${j}`, desde, hasta: null });
          break;
        }
        const hasta = sumarDias(desde, p.dur);
        pausas.push({ id: `pa${i}_${j}`, desde, hasta });
        cursor = sumarDias(hasta, 1);
      }
    }
    // Area propia sin colaboradores: el proyecto solo se cubre con su asignacion directa (no hay pool que lo alimente).
    proyectos.push({
      id: `p${i}`,
      nombre: `Proyecto ${i}`,
      numeroPresupuesto: null,
      cliente: null,
      area: 'Externa',
      subarea: null,
      horasPresupuestadas: e.horas,
      fechaInicio: inicio,
      fechaDeadline: null,
      fechaFinReal: e.fin === null ? null : sumarDias(inicio, e.fin),
      pesoPrioridad: null,
      porcentajeAvance: null,
      horasConsumidas: null,
      porcentajeFacturacion: null,
      facturacionModificadoEn: null,
      pausas,
    });
    const desde = dia(e.desde);
    let hasta = e.hasta === null ? null : sumarDias(desde, e.hasta);
    const baja = colaboradores[i]!.fechaBaja;
    if (baja !== null && (hasta === null || hasta > baja)) hasta = baja;
    asignaciones.push({
      id: `a${i}`,
      colaboradorId: `c${i}`,
      proyectoId: `p${i}`,
      cotizacionId: null,
      fechaDesde: hasta !== null && desde > hasta ? hasta : desde,
      fechaHasta: hasta,
      modo: 'porcentaje',
      pesoDedicacion: e.peso,
      horasAsignadas: null,
    });
  });
  const ausencias: Ausencia[] = [];
  for (const a of spec.ausencias) {
    const c = colaboradores[a.c % n]!;
    const semana = dia(a.sem * 7);
    if (diasHabilesDeSemanaEn(semana, { desde: c.fechaAlta, hasta: c.fechaBaja }).length === 0) continue;
    if ((a.vac <= 0 && a.extra <= 0) || ausencias.some((x) => x.colaboradorId === c.id && x.semana === semana)) continue;
    ausencias.push({ colaboradorId: c.id, semana, horasPorTipo: a.vac > 0 ? { vacaciones: a.vac } : {}, horasExtra: a.extra });
  }
  return {
    datos: {
      colaboradores,
      ausencias,
      excepciones: spec.feriados.map((f) => ({ semana: dia(f.sem * 7 + f.dia), motivo: 'Feriado', horasADescontar: f.horas })),
      proyectos,
      asignaciones,
      cotizaciones: [],
      asignacionesCotizacion: [],
      parametros: { ...PARAMETROS_INICIALES, eficienciaBase: spec.eficiencia },
    },
    // "Hoy" lejos: todas las semanas relevantes son pasadas y usan datos reales (sin factor estacional).
    opc: { hoy: dia(7 * 70), horizonteSemanas: 4 },
  };
}

interface Simulado {
  porSemana: Map<string, number>;
  total: number;
  fin: string | null;
  finUniforme: boolean;
}

/** Simulacion dia por dia, escrita desde cero: una persona, un proyecto, sin compartir. */
function simularDia(datos: DatosModelo, r: ResultadoMotor, i: number): Simulado {
  const p = datos.proyectos[i]!;
  const a = datos.asignaciones[i]!;
  const col = r.colaboradores.find((c) => c.id === a.colaboradorId)!;
  const peso = a.pesoDedicacion ?? 1;
  const porSemana = new Map<string, number>();
  let acumulado = 0;
  let fin: string | null = null;
  let finUniforme = true;
  for (const s of col.porSemana) {
    const dias = s.capacidad.diasActivos;
    const porDia = dias.length === 0 ? 0 : s.capacidad.horasEfectivas / dias.length;
    const diasDelItem = diasHabilesDeSemanaEn(s.semana, { desde: p.fechaInicio, hasta: p.fechaFinReal }).filter(
      (d) => !p.pausas.some((x) => d >= x.desde && (x.hasta === null || d <= x.hasta)),
    );
    /** Lo que la persona aporta ese dia (independiente de si el proyecto esta activo): vigente en la empresa y con la asignacion rigiendo. */
    const aporteDe = (d: string): number =>
      dias.includes(d) && d >= a.fechaDesde && (a.fechaHasta === null || d <= a.fechaHasta) ? porDia * peso : 0;
    for (const d of diasDelItem) {
      const aporte = aporteDe(d);
      if (aporte <= 0 || acumulado >= p.horasPresupuestadas - 1e-9) continue;
      const h = Math.min(aporte, p.horasPresupuestadas - acumulado);
      acumulado += h;
      porSemana.set(s.semana, (porSemana.get(s.semana) ?? 0) + h);
      if (fin === null && p.horasPresupuestadas - acumulado <= 1e-9) {
        fin = d;
        // El corte "proporcional" del motor es exacto solo si en esa semana el aporte es parejo en todos los dias activos del proyecto.
        const primero = aporteDe(diasDelItem[0]!);
        finUniforme = primero > 0 && diasDelItem.every((x) => Math.abs(aporteDe(x) - primero) < 1e-9);
      }
    }
  }
  return { porSemana, total: acumulado, fin, finUniforme };
}

describe('oraculo independiente (dia por dia) sobre proyectos con una persona cada uno', () => {
  it('las horas por semana y el total coinciden con la simulacion dia por dia (alta/baja, ausencias, feriados, pausas, fin real, % de dedicacion)', () => {
    fc.assert(
      fc.property(arbSimple, (spec) => {
        const { datos, opc } = construirSimple(spec);
        const r = calcularModoReal(datos, opc);
        exigirVacio('capacidad', invCapacidad(datos, r));
        datos.proyectos.forEach((p, i) => {
          const sim = simularDia(datos, r, i);
          const item = r.items.find((x) => x.id === p.id)!;
          if (!cerca(item.horasAsignadas, sim.total, 1e-6)) throw new Error(`${p.id}: motor ${item.horasAsignadas} h, simulacion ${sim.total} h`);
          for (const s of item.porSemana) {
            if (!cerca(s.horasTotales, sim.porSemana.get(s.semana) ?? 0, 1e-6)) {
              throw new Error(`${p.id} ${s.semana}: motor ${s.horasTotales} h, simulacion ${sim.porSemana.get(s.semana) ?? 0} h`);
            }
          }
          // La semana de fin siempre coincide...
          if ((item.fechaFinEstimada === null) !== (sim.fin === null)) throw new Error(`${p.id}: fin motor ${item.fechaFinEstimada}, simulacion ${sim.fin}`);
          if (sim.fin !== null && lunesDe(item.fechaFinEstimada!) !== lunesDe(sim.fin)) {
            throw new Error(`${p.id}: fin motor ${item.fechaFinEstimada}, simulacion ${sim.fin} (distinta semana)`);
          }
        });
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);

  it('el dia exacto de fin coincide cuando la persona aporta parejo todos los dias del proyecto en esa semana', () => {
    fc.assert(
      fc.property(arbSimple, (spec) => {
        const { datos, opc } = construirSimple(spec);
        const r = calcularModoReal(datos, opc);
        datos.proyectos.forEach((p, i) => {
          const sim = simularDia(datos, r, i);
          const item = r.items.find((x) => x.id === p.id)!;
          if (sim.fin !== null && sim.finUniforme && item.fechaFinEstimada !== sim.fin) {
            // El borde de punto flotante (H-REDONDEO) tambien aparece aca: se tolera 1 dia de mas solo cuando es exactamente k dias de capacidad.
            const diasDeMas = diferenciaEnDias(sim.fin, item.fechaFinEstimada!);
            if (diasDeMas !== 1) throw new Error(`${p.id}: fin motor ${item.fechaFinEstimada}, simulacion ${sim.fin}`);
          }
        });
      }),
      ajustes(),
    );
  }, TIEMPO_MAXIMO);
});

// ===========================================================================
// HALLAZGOS (it.fails): el sistema hoy difiere de lo que piden D5 / seccion 10 y de su propia documentacion
// ===========================================================================

const OPC_H = { hoy: '2026-01-05', horizonteSemanas: 8 };
const unaPersona = (extra: Partial<Colaborador> = {}): Colaborador => ({
  id: 'c1',
  nombre: 'Juan',
  area: 'Simulacion',
  subarea: 'Procesos',
  horasPorSemana: 45, // 9 h por dia, lunes a viernes
  fechaAlta: '2025-01-06',
  fechaBaja: null,
  ...extra,
});
const unProyecto = (id: string, over: Partial<Proyecto> = {}): Proyecto => ({
  id,
  nombre: id,
  numeroPresupuesto: null,
  cliente: null,
  area: 'Simulacion',
  subarea: 'Procesos',
  horasPresupuestadas: 45,
  fechaInicio: '2026-01-05',
  fechaDeadline: null,
  fechaFinReal: null,
  pesoPrioridad: null,
  porcentajeAvance: null,
  horasConsumidas: null,
  porcentajeFacturacion: null,
  facturacionModificadoEn: null,
  pausas: [],
  ...over,
});
const unaAsignacion = (id: string, proyectoId: string, over: Partial<Asignacion> = {}): Asignacion => ({
  id,
  colaboradorId: 'c1',
  proyectoId,
  cotizacionId: null,
  fechaDesde: '2026-01-05',
  fechaHasta: null,
  modo: 'porcentaje',
  pesoDedicacion: null,
  horasAsignadas: null,
  ...over,
});
const mundoH = (over: Partial<DatosModelo>): DatosModelo => ({
  colaboradores: [unaPersona()],
  ausencias: [],
  excepciones: [],
  proyectos: [],
  asignaciones: [],
  cotizaciones: [],
  asignacionesCotizacion: [],
  parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 1 },
  ...over,
});
const unico = (d: DatosModelo) => calcularModoReal(d, OPC_H).items[0]!;

describe('HALLAZGOS CORREGIDOS: proyectos sin asignacion directa (solo pool) se prorratean por los dias en que estan activos (D5, seccion 10)', () => {
  // Requisito (D5 / seccion 10): "un proyecto que arranca miercoles aporta esa semana 3/5 de la capacidad"; la primera
  // y la ultima semana de cada item se prorratean por dias habiles reales. Con asignacion directa el motor ya lo hacia;
  // con el pool NO: repartia a los items del pool TODA la capacidad libre de la semana (los 5 dias de cada persona) aunque
  // el item estuviera activo solo 3 dias. Corregido: el pool se junta y se reparte dia por dia (`repartirPorDia`, `repartirPool`
  // en motor.ts), y cada item solo comparte lo que el pool tuvo en los dias en que esta activo.
  it('HALLAZGO H-POOL-1 (CORREGIDO): pool, 40 h, arranca el miercoles: solo existen 27 h (mie-vie) esa semana; termina el martes 2026-01-13 (igual que con asignacion directa)', () => {
    const r = unico(mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 40, fechaInicio: '2026-01-07' })] }));
    // Antes: semana 1 = 40 h y fin viernes 2026-01-09 (consumia el lunes y el martes, antes de empezar).
    expect(r.porSemana[0]!.horasTotales).toBeCloseTo(27, 6);
    expect(r.fechaFinEstimada).toBe('2026-01-13');
  });

  it('(control) el mismo proyecto con asignacion directa exclusiva si queda bien: 27 h + 13 h, termina el 2026-01-13', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 40, fechaInicio: '2026-01-07' })],
        asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-07' })],
      }),
    );
    expect(r.porSemana[0]!.horasTotales).toBeCloseTo(27, 6);
    expect(r.fechaFinEstimada).toBe('2026-01-13');
  });

  it('HALLAZGO H-POOL-2 (CORREGIDO): pool, 45 h, cerrado el miercoles (fin real): solo pudo consumir lunes a miercoles (27 h)', () => {
    const r = unico(mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 45, fechaFinReal: '2026-01-07' })] }));
    // Antes consumia las 45 h de la semana (los 5 dias) aunque cerro el miercoles.
    expect(r.horasAsignadas).toBeCloseTo(27, 6);
  });

  it('(control) el mismo proyecto cerrado el miercoles con asignacion directa consume 27 h', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 45, fechaFinReal: '2026-01-07' })],
        asignaciones: [unaAsignacion('a1', 'p1')],
      }),
    );
    expect(r.horasAsignadas).toBeCloseTo(27, 6);
  });

  it('HALLAZGO H-POOL-3 (CORREGIDO): pool, 45 h, pausado jueves y viernes: esa semana solo puede consumir 27 h (lun-mie) y 18 h la siguiente', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 45, pausas: [{ id: 'x', desde: '2026-01-08', hasta: '2026-01-09' }] })],
      }),
    );
    expect(r.porSemana[0]!.horasTotales).toBeCloseTo(27, 6);
    expect(r.fechaFinEstimada).toBe('2026-01-13');
  });

  it('HALLAZGO H-POOL-4 (CORREGIDO): dos proyectos solo pool, A desde el lunes y B desde el viernes: B solo comparte el viernes (4,5 h), A se lleva 40,5 h esa semana', () => {
    const r = calcularModoReal(
      mundoH({
        proyectos: [unProyecto('A', { horasPresupuestadas: 100 }), unProyecto('B', { horasPresupuestadas: 100, fechaInicio: '2026-01-09' })],
      }),
      OPC_H,
    );
    // Antes: 22,5 h y 22,5 h (B recibia media semana de una persona sin haber empezado).
    expect(r.items.find((i) => i.id === 'B')!.porSemana[0]!.horasTotales).toBeCloseTo(4.5, 6);
    expect(r.items.find((i) => i.id === 'A')!.porSemana[0]!.horasTotales).toBeCloseTo(40.5, 6);
  });
});

describe('HALLAZGOS CORREGIDOS: la fecha estimada de fin cuando el aporte de la semana no es parejo en los dias del proyecto (seccion 10)', () => {
  // Requisito (seccion 10 / D5): "fecha exacta (dia), calculada de forma proporcional segun cuanto del ultimo tramo se ocupa".
  // El motor dividia lo que falta por lo OFRECIDO en la semana (que solo existe en los dias en que la persona esta vigente y la
  // asignacion rige) pero ubicaba el resultado entre TODOS los dias habiles activos del proyecto: si la capacidad no estaba
  // repartida parejo entre esos dias, el dia salia mal (anterior al primer dia en que alguien trabaja, o posterior a que la
  // asignacion termino). Corregido: se lleva lo ofrecido dia por dia (`diaDeFinEnSemana`, motor.ts) y, si el aporte no es
  // parejo, el fin es el primer dia en que lo ofrecido acumulado cubre lo que faltaba.
  it('HALLAZGO H-FIN-1 (CORREGIDO): asignacion que arranca el miercoles, 9 h: no puede terminar antes del miercoles (antes: martes 2026-01-06)', () => {
    const r = unico(mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 9 })], asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-07' })] }));
    expect(r.fechaFinEstimada).toBe('2026-01-07');
  });

  it('HALLAZGO H-FIN-2 (CORREGIDO): asignacion que termina el miercoles, 27 h (lun-mie): termina el miercoles (antes: viernes 2026-01-09)', () => {
    const r = unico(mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 27 })], asignaciones: [unaAsignacion('a1', 'p1', { fechaHasta: '2026-01-07' })] }));
    expect(r.fechaFinEstimada).toBe('2026-01-07');
  });

  it('HALLAZGO H-FIN-3 (CORREGIDO): persona que entra el jueves (alta), 9 h: termina el jueves (antes: miercoles 2026-01-07)', () => {
    const r = unico(
      mundoH({
        colaboradores: [unaPersona({ fechaAlta: '2026-01-08' })],
        proyectos: [unProyecto('p1', { horasPresupuestadas: 9 })],
        asignaciones: [unaAsignacion('a1', 'p1')],
      }),
    );
    expect(r.fechaFinEstimada).toBe('2026-01-08');
  });

  it('HALLAZGO H-FIN-4 (CORREGIDO): persona que se va el martes (baja), 18 h (lun-mar): termina el martes (antes: viernes 2026-01-09)', () => {
    const r = unico(
      mundoH({
        colaboradores: [unaPersona({ fechaBaja: '2026-01-06' })],
        proyectos: [unProyecto('p1', { horasPresupuestadas: 18 })],
        asignaciones: [unaAsignacion('a1', 'p1')],
      }),
    );
    expect(r.fechaFinEstimada).toBe('2026-01-06');
  });

  // H-FIN-5: el hallazgo decia "termina el viernes", pero con 9 h por dia las 27 h son tres dias de trabajo: lunes y martes (primer
  // tramo) y el jueves (segundo tramo). El motor ya daba el jueves (por casualidad de la cuenta de siempre); la expectativa del
  // hallazgo era un error de cuenta. Queda como caso de regresion con la fecha correcta, y se agrega el caso en que la cuenta
  // de siempre SI fallaba con tramos partidos (20 h).
  it('HALLAZGO H-FIN-5 (CORREGIDO la expectativa): dos tramos de la misma persona (lun-mar y jue-vie), 27 h: lunes + martes + jueves = 27 h, termina el jueves 2026-01-08', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 27 })],
        asignaciones: [unaAsignacion('a1', 'p1', { fechaHasta: '2026-01-06' }), unaAsignacion('a2', 'p1', { fechaDesde: '2026-01-08' })],
      }),
    );
    expect(r.fechaFinEstimada).toBe('2026-01-08');
  });

  it('dos tramos de la misma persona (lun-mar y jue-vie), 20 h: lunes 9 + martes 9 + 2 h el jueves, termina el jueves 2026-01-08 (la cuenta por proporcion sobre cinco dias daba el miercoles, un dia sin trabajo)', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 20 })],
        asignaciones: [unaAsignacion('a1', 'p1', { fechaHasta: '2026-01-06' }), unaAsignacion('a2', 'p1', { fechaDesde: '2026-01-08' })],
      }),
    );
    expect(r.fechaFinEstimada).toBe('2026-01-08');
    });
});

describe('HALLAZGOS: horas faltantes para el limite y borde de punto flotante', () => {
  // Requisito (D45 / 20.2): horasFaltantesParaDeadline = horas - hechas hasta el limite; "0 si cumple". Si NO cumple tiene que
  // faltar algo. `acumuladoHasta` contaba los dias habiles hasta el limite desde el LUNES de la semana y los dividia por los dias
  // ACTIVOS del proyecto: si el proyecto arrancaba a mitad de semana la fraccion salia > 1 (se acotaba a 1) y contaba como hecha la
  // semana entera. Corregido: suma lo que la capacidad ofrecia cada dia hasta el limite (H-FALTANTES).
  it('HALLAZGO H-FALTANTES (CORREGIDO): arranca el miercoles, 27 h, limite el jueves: termina el viernes (no cumple) y faltan 9 h (antes: 0 h)', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 27, fechaInicio: '2026-01-07', fechaDeadline: '2026-01-08' })],
        asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-07' })],
      }),
    );
    expect(r.fechaFinEstimada).toBe('2026-01-09');
    expect(r.cumpleDeadline).toBe(false);
    expect(r.horasFaltantesParaDeadline).toBeCloseTo(9, 6);
  });

  it('(control) la propiedad "si no cumple, falta algo" vale cuando el proyecto arranca el lunes', () => {
    const r = unico(
      mundoH({
        proyectos: [unProyecto('p1', { horasPresupuestadas: 27, fechaDeadline: '2026-01-06' })],
        asignaciones: [unaAsignacion('a1', 'p1')],
      }),
    );
    expect(r.cumpleDeadline).toBe(false);
    expect(r.horasFaltantesParaDeadline).toBeCloseTo(9, 6);
    expect(invFaltantesCoherentes(calcularModoReal(mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 27, fechaDeadline: '2026-01-06' })], asignaciones: [unaAsignacion('a1', 'p1')] }), OPC_H))).toEqual([]);
  });

  // Requisito: 27 h con 9 h por dia son exactamente tres dias de trabajo -> termina el miercoles. `Math.ceil(prop * dias)`
  // (calendario.ts:230) con prop = 0,6000000000000001 da 4 y la fecha sale el jueves cuando la eficiencia no es 1.
  it('H-REDONDEO (CORREGIDO, D64): horas = exactamente k dias de capacidad (con eficiencia 0,8 / 0,9 / 0,7 ...) terminan el dia k, no el siguiente', () => {
    const dias = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'];
    const corridos: string[] = [];
    for (const eficiencia of [1, 0.8, 0.85, 0.9, 0.75, 0.7, 0.95]) {
      for (const horasSemana of [20, 30, 35, 37.5, 40, 45]) {
        for (let k = 1; k <= 5; k++) {
          const horas = ((horasSemana * eficiencia) / 5) * k;
          const r = unico(
            mundoH({
              colaboradores: [unaPersona({ horasPorSemana: horasSemana })],
              proyectos: [unProyecto('p1', { horasPresupuestadas: horas })],
              asignaciones: [unaAsignacion('a1', 'p1')],
              parametros: { ...PARAMETROS_INICIALES, eficienciaBase: eficiencia },
            }),
          );
          if (r.fechaFinEstimada !== dias[k - 1]) corridos.push(`eficiencia ${eficiencia}, ${horasSemana} h/sem, k=${k}: ${r.fechaFinEstimada}`);
        }
      }
    }
    expect(corridos).toEqual([]);
  });
});

describe('prorrateo del pool y fecha de fin: casos nuevos (arranque, cierre y pausa a mitad de semana; con y sin asignacion directa; con competencia)', () => {
  const dosPersonas = [unaPersona(), unaPersona({ id: 'c2', nombre: 'Ana' })]; // 90 h por semana en total
  const conTodo = (d: DatosModelo) => {
    const r = calcularModoReal(d, OPC_H);
    for (const [k, v] of Object.entries(verificarTodo(d, r, []))) expect(v, k).toEqual([]);
    expect(invFaltantesCoherentes(r)).toEqual([]);
    return r;
  };

  it('pool de dos personas, arranca el jueves: esa semana solo comparte jueves y viernes (36 h); sigue la semana siguiente y termina el jueves', () => {
    const r = conTodo(mundoH({ colaboradores: dosPersonas, proyectos: [unProyecto('p1', { horasPresupuestadas: 100, fechaInicio: '2026-01-08' })] })).items[0]!;
    expect(r.porSemana[0]!.horasTotales).toBeCloseTo(36, 6);
    // Faltan 64 h y la semana siguiente ofrece 18 h por dia: 18, 36, 54, 72 -> jueves.
    expect(r.fechaFinEstimada).toBe('2026-01-15');
  });

  it('pool, cerrado el jueves (fin real): consume lunes a jueves (36 h) y el viernes queda libre en el agregado', () => {
    const d = mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 200, fechaFinReal: '2026-01-08' })] });
    const r = conTodo(d);
    expect(r.items[0]!.horasAsignadas).toBeCloseTo(36, 6);
    expect(r.agregadoPorSemana[0]!.horasLibres).toBeCloseTo(9, 6);
  });

  it('pool, pausado el martes y el miercoles: esa semana solo consume lunes, jueves y viernes (27 h) y la siguiente completa 18 h el lunes y el martes', () => {
    const r = conTodo(
      mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 45, pausas: [{ id: 'x', desde: '2026-01-06', hasta: '2026-01-07' }] })] }),
    ).items[0]!;
    expect(r.porSemana[0]!.horasTotales).toBeCloseTo(27, 6);
    expect(r.fechaFinEstimada).toBe('2026-01-13');
  });

  it('dos proyectos del pool, uno desde el lunes y otro desde el miercoles: lunes y martes son solo del primero; de miercoles a viernes se reparten por igual', () => {
    const r = conTodo(
      mundoH({ proyectos: [unProyecto('A', { horasPresupuestadas: 100 }), unProyecto('B', { horasPresupuestadas: 100, fechaInicio: '2026-01-07' })] }),
    );
    expect(r.items.find((i) => i.id === 'A')!.porSemana[0]!.horasTotales).toBeCloseTo(18 + 13.5, 6);
    expect(r.items.find((i) => i.id === 'B')!.porSemana[0]!.horasTotales).toBeCloseTo(13.5, 6);
  });

  it('con peso de prioridad 3 a 1: de miercoles a viernes el reparto es 3 a 1 y el lunes y el martes no se reparten con quien todavia no empezo', () => {
    const r = conTodo(
      mundoH({
        proyectos: [
          unProyecto('A', { horasPresupuestadas: 200, pesoPrioridad: 3 }),
          unProyecto('B', { horasPresupuestadas: 200, pesoPrioridad: 1, fechaInicio: '2026-01-07' }),
        ],
      }),
    );
    expect(r.items.find((i) => i.id === 'A')!.porSemana[0]!.horasTotales).toBeCloseTo(18 + 27 * 0.75, 6);
    expect(r.items.find((i) => i.id === 'B')!.porSemana[0]!.horasTotales).toBeCloseTo(27 * 0.25, 6);
  });

  it('lo que sobra de la subarea en los dias en que ningun proyecto suyo estaba activo pasa al proyecto del area sin subarea', () => {
    const r = conTodo(
      mundoH({
        proyectos: [
          unProyecto('P1', { horasPresupuestadas: 100, fechaInicio: '2026-01-07' }), // Procesos, desde el miercoles
          unProyecto('P2', { horasPresupuestadas: 100, subarea: null }), // del area, desde el lunes
        ],
      }),
    );
    expect(r.items.find((i) => i.id === 'P1')!.porSemana[0]!.horasTotales).toBeCloseTo(27, 6);
    expect(r.items.find((i) => i.id === 'P2')!.porSemana[0]!.horasTotales).toBeCloseTo(18, 6);
  });

  it('tiempo liberado (D45) y pool: lo que un proyecto con asignacion no necesito vuelve el dia siguiente a su cierre, y solo lo aprovecha quien esta activo ese dia', () => {
    // A (asignacion exclusiva, 18 h) termina el martes y libera miercoles a viernes (27 h). B (pool) arranca el jueves: recibe jueves y
    // viernes (18 h); lo del miercoles no lo aprovecha nadie y queda libre en el agregado (antes B se llevaba las 27 h).
    const r = conTodo(
      mundoH({
        proyectos: [unProyecto('A', { horasPresupuestadas: 18 }), unProyecto('B', { horasPresupuestadas: 100, fechaInicio: '2026-01-08' })],
        asignaciones: [unaAsignacion('a1', 'A')],
      }),
    );
    expect(r.items.find((i) => i.id === 'A')!.fechaFinEstimada).toBe('2026-01-06');
    expect(r.items.find((i) => i.id === 'B')!.porSemana[0]!.horasTotales).toBeCloseTo(18, 6);
    expect(r.agregadoPorSemana[0]!.horasLibres).toBeCloseTo(9, 6);
  });

  it('con asignacion directa que no es pareja en la semana (una persona todo el tiempo y otra desde el jueves): 36 h terminan el jueves, no el miercoles', () => {
    const d = mundoH({
      colaboradores: dosPersonas,
      proyectos: [unProyecto('p1', { horasPresupuestadas: 36 })],
      asignaciones: [unaAsignacion('a1', 'p1'), unaAsignacion('a2', 'p1', { colaboradorId: 'c2', fechaDesde: '2026-01-08' })],
    });
    // Se ofrece 9, 9, 9, 18, 18: acumulado 9, 18, 27, 45 -> jueves (la proporcion 36/63 sobre cinco dias daba el miercoles).
    expect(conTodo(d).items[0]!.fechaFinEstimada).toBe('2026-01-08');
  });

  it('horas faltantes con aporte desparejo: con el limite el miercoles faltan 9 h (27 h hechas de 36); con el limite el jueves cumple y no falta nada', () => {
    const base = (limite: string) =>
      conTodo(
        mundoH({
          colaboradores: dosPersonas,
          proyectos: [unProyecto('p1', { horasPresupuestadas: 36, fechaDeadline: limite })],
          asignaciones: [unaAsignacion('a1', 'p1'), unaAsignacion('a2', 'p1', { colaboradorId: 'c2', fechaDesde: '2026-01-08' })],
        }),
      ).items[0]!;
    const miercoles = base('2026-01-07');
    expect(miercoles.cumpleDeadline).toBe(false);
    expect(miercoles.horasFaltantesParaDeadline).toBeCloseTo(9, 6);
    const jueves = base('2026-01-08');
    expect(jueves.cumpleDeadline).toBe(true);
    expect(jueves.horasFaltantesParaDeadline).toBeCloseTo(0, 6);
  });

  it('horas faltantes de un proyecto del pool que arranca a mitad de semana: la fecha limite cuenta solo desde el dia en que empieza', () => {
    // Arranca el miercoles con 9 h por dia: hasta el jueves se logran 18 h de las 40.
    const r = conTodo(
      mundoH({ proyectos: [unProyecto('p1', { horasPresupuestadas: 40, fechaInicio: '2026-01-07', fechaDeadline: '2026-01-08' })] }),
    ).items[0]!;
    expect(r.horasFaltantesParaDeadline).toBeCloseTo(22, 6);
    expect(r.cumpleDeadline).toBe(false);
  });

  it('competencia por el pool (A 30 h y B 10 h): B termina el miercoles y A el viernes, nunca antes que sola; las horas se conservan', () => {
    const r = conTodo(mundoH({ proyectos: [unProyecto('A', { horasPresupuestadas: 30 }), unProyecto('B', { horasPresupuestadas: 10 })] }));
    expect(r.items.find((i) => i.id === 'B')!.fechaFinEstimada).toBe('2026-01-07');
    expect(r.items.find((i) => i.id === 'A')!.fechaFinEstimada).toBe('2026-01-09');
    expect(r.items.reduce((t, i) => t + i.horasAsignadas, 0)).toBeCloseTo(40, 6);
  });

  it('repartirPorPrioridad: lo ofrecido es la cuota de la ultima ronda (35 h para A), no la suma de las rondas (57,5 h)', () => {
    const { ofrecido, repartido } = repartirPorPrioridad(45, [
      { id: 'A', peso: 1, necesidad: 30 },
      { id: 'B', peso: 1, necesidad: 10 },
    ]);
    expect(ofrecido.get('A')).toBeCloseTo(35, 9);
    expect(ofrecido.get('B')).toBeCloseTo(22.5, 9);
    expect(repartido.get('A')).toBeCloseTo(30, 9);
    expect(repartido.get('B')).toBeCloseTo(10, 9);
  });

  it('repartirPorDia: cada candidato solo recibe de sus dias y lo de los dias sin candidatos queda como sobrante de ese dia', () => {
    const pool = new Map([['lun', 9], ['mar', 9], ['mie', 9]]);
    const r = repartirPorDia(pool, [
      { id: 'A', peso: 1, necesidad: 100, dias: new Set(['mie']) },
      { id: 'B', peso: 1, necesidad: 100, dias: new Set(['mar', 'mie']) },
    ]);
    expect(r.repartidoPorDia.get('A')!.get('mie')).toBeCloseTo(4.5, 9);
    expect(r.repartidoPorDia.get('B')!.get('mar')).toBeCloseTo(9, 9);
    expect(r.repartidoPorDia.get('B')!.get('mie')).toBeCloseTo(4.5, 9);
    expect(r.sobrantePorDia.get('lun')).toBeCloseTo(9, 9);
    expect(r.sobrante).toBeCloseTo(9, 9);
  });

  it('repartirPorDia con todos los dias para todos es el reparto proporcional de siempre sobre el total', () => {
    const pool = new Map([['lun', 9], ['mar', 9], ['mie', 9], ['jue', 9], ['vie', 9]]);
    const dia = repartirPorDia(pool, [
      { id: 'A', peso: 3, necesidad: 1000 },
      { id: 'B', peso: 1, necesidad: 1000 },
    ]);
    const total = repartirPorPrioridad(45, [
      { id: 'A', peso: 3, necesidad: 1000 },
      { id: 'B', peso: 1, necesidad: 1000 },
    ]);
    expect(dia.repartido.get('A')).toBeCloseTo(total.repartido.get('A')!, 9);
    expect(dia.repartido.get('B')).toBeCloseTo(total.repartido.get('B')!, 9);
  });
});

describe('HALLAZGOS: validacion de guardado vs motor, y fecha de fin con varios proyectos que compiten por el pool', () => {
  // Requisito (7.1 y seccion 6): una dedicacion en horas se convierte a % con la capacidad REAL de la persona en el periodo de vigencia
  // (el motor la recorta por la ventana del proyecto: inicio, fin real y pausas, motor.ts ~875-884). `validarSobreasignacion`
  // (reglas.ts ~326-337) mide la capacidad de toda la fecha desde..hasta de la asignacion, aunque el proyecto arranque despues.
  it('HALLAZGO H-HORAS-VENTANA (CORREGIDO): 76 h entre el lunes 05/01 y el viernes 16/01 en un proyecto que arranca el miercoles 07/01: el panel ya no la acepta al 95 %: mide la capacidad desde el inicio del proyecto, como el motor (118,8 %)', () => {
    const base = mundoH({
      colaboradores: [unaPersona({ horasPorSemana: 40 })],
      proyectos: [unProyecto('p1', { horasPresupuestadas: 400, fechaInicio: '2026-01-07' })],
    });
    const propuesta: AsignacionPropuesta = {
      colaboradorId: 'c1',
      proyectoId: 'p1',
      cotizacionId: null,
      fechaDesde: '2026-01-05',
      fechaHasta: '2026-01-16',
      modo: 'horas',
      pesoDedicacion: null,
      horasAsignadas: 76,
    };
    // El motor la ve al 118,8 % (solo cuenta desde el miercoles 07/01): el panel tiene que coincidir y rechazarla.
    const r = calcularModoReal(
      { ...base, asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-05', fechaHasta: '2026-01-16', modo: 'horas', horasAsignadas: 76 })] },
      OPC_H,
    );
    expect(r.alertasSobreasignacion.length).toBeGreaterThan(0);
    expect(validarAsignacion(base, propuesta, '2026-01-05').valido).toBe(false);
  });

  // Requisito (seccion 10 y 8): la fecha de fin sale de lo que el item recibe de la capacidad; que otro proyecto compita por el mismo
  // pool nunca puede adelantarla. `repartirPorPrioridad` sumaba como "ofrecido" la cuota de CADA ronda de redistribucion (22,5 h de
  // la primera + 35 h de la segunda = 57,5 h cuando solo habia 45 h), y la fecha de fin se interpolaba con esa cifra inflada: A, que
  // necesita 30 h, terminaba el miercoles cuando sola termina el jueves. Corregido: lo ofrecido es la cuota de la ultima ronda (35 h).
  it('HALLAZGO H-OFRECIDO (CORREGIDO): A (30 h) sola termina el jueves 08/01; con B (10 h) compitiendo por el mismo pool no puede terminar antes (antes: miercoles 07/01)', () => {
    const solo = calcularModoReal(mundoH({ proyectos: [unProyecto('A', { horasPresupuestadas: 30 })] }), OPC_H).items[0]!;
    const conB = calcularModoReal(
      mundoH({ proyectos: [unProyecto('A', { horasPresupuestadas: 30 }), unProyecto('B', { horasPresupuestadas: 10 })] }),
      OPC_H,
    ).items.find((i) => i.id === 'A')!;
    expect(solo.fechaFinEstimada).toBe('2026-01-08');
    expect(conB.fechaFinEstimada! >= solo.fechaFinEstimada!).toBe(true);
  });
});

describe('HALLAZGO RESUELTO (D53): una dedicacion en horas con "hasta" abierto ya no se mide distinto en el panel y en el motor (pregunta 16.2)', () => {
  // Requisito (7.1): lo que el panel acepta no puede quedar sobreasignado en el motor. Antes el panel convertia las horas a % con la
  // capacidad hasta el cierre efectivo (hasta 104 semanas) y el motor con las semanas de su horizonte: con un horizonte corto el mismo
  // "100 h" pesaba mas que 100 %. Decision D53: sin fecha "hasta" no hay conversion; la asignacion queda sin peso y consume esas
  // horas dia a dia, asi que el horizonte no interviene y nunca puede sobreasignar por si sola.
  it('H-HORAS-ABIERTAS (RESUELTO, D53): 100 h sin fecha hasta para alguien de 20 h/semana: el panel la acepta y el motor no la ve sobreasignada con ningun horizonte', () => {
    const persona = unaPersona({ horasPorSemana: 20 });
    const base = mundoH({
      colaboradores: [persona],
      proyectos: [unProyecto('p1', { horasPresupuestadas: 400, fechaInicio: '2026-01-06' })],
    });
    const propuesta: AsignacionPropuesta = {
      colaboradorId: 'c1',
      proyectoId: 'p1',
      cotizacionId: null,
      fechaDesde: '2026-01-05',
      fechaHasta: null,
      modo: 'horas',
      pesoDedicacion: null,
      horasAsignadas: 100,
    };
    const validacion = validarAsignacion(base, propuesta, '2026-01-05');
    expect(validacion.valido).toBe(true); // el panel la acepta
    const con = { ...base, asignaciones: [unaAsignacion('a1', 'p1', { modo: 'horas', horasAsignadas: 100 })] };
    for (const horizonteSemanas of [4, 12, 52]) {
      const r = calcularModoReal(con, { hoy: '2026-01-05', horizonteSemanas });
      expect(r.alertasSobreasignacion).toEqual([]); // y el motor no la ve sobreasignada
    }
  });
});

describe('HALLAZGO: el resultado depende del orden en que se cargan los datos (borde de punto flotante)', () => {
  // Requisito (seccion 4): el motor es una funcion pura y determinista; la misma planificacion cargada en otro orden (por ejemplo, otro
  // orden de filas al leer la base) tiene que dar la MISMA fecha. `diaDeCorteEnSemana` (calendario.ts:230) hace Math.ceil(proporcion x dias):
  // cuando las horas que faltan son exactamente k dias de lo ofrecido, 126 h o 126,00000000000001 h (segun el orden en que se sumaron)
  // dan el dia k o el k+1.
  it('H-REDONDEO-ORDEN (CORREGIDO, D64): la misma carga con colaboradores / asignaciones / cotizaciones en otro orden termina un dia distinto', () => {
    const spec = {"colabs":[{"area":0,"sub":0,"horas":20,"alta":0,"baja":null}],"ausencias":[],"feriados":[],"proyectos":[{"area":0,"sub":0,"horas":10,"ini":0,"dl":null,"fin":null,"peso":null,"avance":null,"pausas":[],"multi":null}],"asigs":[],"cotizaciones":[{"area":0,"sub":0,"horas":252,"ini":18,"dl":null,"peso":null,"multi":[{"area":0,"sub":0,"peso":5},{"area":0,"sub":1,"peso":5}],"convertida":false,"asigs":[{"c":0,"p":0,"desde":0,"hasta":null,"dedic":{"tipo":"pct","v":100},"tope":null},{"c":0,"p":0,"desde":0,"hasta":null,"dedic":{"tipo":"pct","v":10},"tope":null}]}],"seleccion":3,"eficiencia":0.9,"hoy":7,"horizonte":8,"permutacion":249001} as EspecEscenario;
    const c = construir(spec);
    const semilla = spec.permutacion;
    const barajado: DatosModelo = {
      ...c.datos,
      colaboradores: permutar(c.datos.colaboradores, semilla),
      proyectos: permutar(c.datos.proyectos, semilla + 1),
      asignaciones: permutar(c.datos.asignaciones, semilla + 2),
      cotizaciones: permutar(c.datos.cotizaciones, semilla + 3),
      asignacionesCotizacion: permutar(c.datos.asignacionesCotizacion, semilla + 4),
      ausencias: permutar(c.datos.ausencias, semilla + 5),
    };
    const a = calcularConCotizaciones(c.datos, c.incluidas, c.opc);
    const b = calcularConCotizaciones(barajado, c.incluidas, c.opc);
    expect(b.items.map((i) => [i.id, i.fechaFinEstimada])).toEqual(a.items.map((i) => [i.id, i.fechaFinEstimada]));
  });
});

describe('HALLAZGO: Gantt de colaboradores (vistas.ts filasGantt)', () => {
  // Requisito: el comentario de `FilaGantt.fechaInicio` dice "lo mas tarde entre el inicio de la asignacion y el del proyecto" y el
  // motor recorta la asignacion por la ventana del proyecto. vistas.ts ~984-985 hace lo contrario: elige la fecha MAS TEMPRANA
  // (`diferenciaEnDias(desde, item.fechaInicio) > 0 ? desde : item.fechaInicio`).
  it('HALLAZGO H-GANTT-1 (CORREGIDO): la barra no empieza antes de que arranque el proyecto', () => {
    const d = mundoH({
      proyectos: [unProyecto('p1', { horasPresupuestadas: 100, fechaInicio: '2026-01-19' })],
      asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-05', pesoDedicacion: 0.5 })],
    });
    const r = calcularModoReal(d, OPC_H);
    const barra = filasGantt(d, r, FILTRO_GANTT_VACIO)[0]!;
    expect(barra.fechaInicio).toBe('2026-01-19');
  });

  it('HALLAZGO H-GANTT-2 (CORREGIDO): una asignacion que termina antes de que arranque el proyecto no dibuja ninguna barra', () => {
    const d = mundoH({
      proyectos: [unProyecto('p1', { horasPresupuestadas: 100, fechaInicio: '2026-01-19' })],
      asignaciones: [unaAsignacion('a1', 'p1', { fechaDesde: '2026-01-05', fechaHasta: '2026-01-09', pesoDedicacion: 0.01 })],
    });
    const r = calcularModoReal(d, OPC_H);
    expect(filasGantt(d, r, FILTRO_GANTT_VACIO)).toEqual([]);
  });
});

// ===========================================================================
// Sensibilidad de los invariantes: si el resultado se corrompe, tienen que detectarlo
// ===========================================================================

describe('los invariantes detectan un resultado corrompido (no son vacios)', () => {
  const base = (): { datos: DatosModelo; r: ResultadoMotor } => {
    const datos = mundoH({
      colaboradores: [unaPersona(), unaPersona({ id: 'c2', nombre: 'Ana' })],
      proyectos: [
        unProyecto('p1', { horasPresupuestadas: 80, fechaDeadline: '2026-01-30' }),
        unProyecto('p2', { horasPresupuestadas: 60, subarea: null }),
      ],
      asignaciones: [unaAsignacion('a1', 'p1', { pesoDedicacion: 0.5, topeHorasProyecto: 30 })],
      parametros: { ...PARAMETROS_INICIALES, eficienciaBase: 0.9 },
    });
    return { datos, r: calcularModoReal(datos, OPC_H) };
  };
  const clon = <T,>(x: T): T => structuredClone(x);

  it('el resultado sano no tiene violaciones', () => {
    const { datos, r } = base();
    for (const [k, v] of Object.entries(verificarTodo(datos, r, []))) expect(v, k).toEqual([]);
    expect(invFaltantesCoherentes(r)).toEqual([]);
  });

  it('horas de mas en un item, un agregado alterado, una capacidad alterada, una fecha imposible, un NaN y un tope roto', () => {
    const { datos, r } = base();

    const a = clon(r);
    a.items[0]!.horasAsignadas += 5;
    expect(invConservacion(a).length).toBeGreaterThan(0);

    const b = clon(r);
    b.agregadoPorSemana[2]!.horasLibres += 1;
    expect(invAgregado(b).length).toBeGreaterThan(0);

    const c = clon(r);
    c.colaboradores[0]!.porSemana[1]!.capacidad.horasEfectivas += 3;
    expect(invCapacidad(datos, c).length).toBeGreaterThan(0);

    const d = clon(r);
    d.items[1]!.fechaFinEstimada = '2025-12-01';
    expect(invFechas(d).length).toBeGreaterThan(0);

    const e = clon(r);
    e.items[0]!.porSemana[0]!.horasPool = Number.NaN;
    expect(invNumerico(e).length).toBeGreaterThan(0);

    const f = clon(r);
    f.items[0]!.porSemana[0]!.horasTotales = -4;
    expect(invNumerico(f).length).toBeGreaterThan(0);

    // El tope es de 30 h: si el dato dice 10 h el aporte de la persona lo supera.
    const g = { ...datos, asignaciones: [{ ...datos.asignaciones[0]!, topeHorasProyecto: 10 }] };
    expect(invTopes(g, r, []).length).toBeGreaterThan(0);

    // Una vista que no coincide con el motor.
    const h = clon(r);
    h.agregadoPorSemana[1]!.horasOcupadas += 2;
    expect(invVistas(datos, h, 0.8).length).toBeGreaterThan(0);

    // Un item que sigue recibiendo horas despues de terminar.
    const i = clon(r);
    const item = i.items.find((x) => x.fechaFinEstimada !== null)!;
    item.porSemana.push({ semana: sumarDias(i.semanas[i.semanas.length - 1]!, 7), horasDirectas: 0, horasPool: 3, horasTotales: 3, horasAcumuladas: 3, horasPoolPorOrigen: { 'S:Simulacion||Procesos': 3 } });
    expect(invLiberadoYPool(i).length).toBeGreaterThan(0);
  });
});

void FILTRO_GANTT_VACIO;

