/**
 * Herramienta de apoyo: muestra a cuanto equivale el punto de equilibrio actual de
 * 680 h/semana expresado como porcentaje, segun sobre que base se calcule.
 * Sirve para elegir con numeros concretos, no a ojo.
 */

import { estaActivoEnSemana, horasBaseSemana } from '../src/motor/capacidad';
import { calcularModoReal } from '../src/motor/motor';
import { abrirBase, rutaBasePorOmision } from '../src/servidor/db';
import { cargarDatosModelo } from '../src/servidor/repositorio';

const db = abrirBase({ ruta: rutaBasePorOmision() });
try {
  const datos = cargarDatosModelo(db);
  const r = calcularModoReal(datos, { hoy: '2026-09-10' });

  const futuras = r.agregadoPorSemana.filter((a) => a.esFutura).slice(0, 50);
  const efectiva = futuras.reduce((s, a) => s + a.capacidadTotal, 0) / futuras.length;

  let base = 0;
  for (const a of futuras) {
    for (const c of datos.colaboradores) {
      if (estaActivoEnSemana(c, a.semana)) base += horasBaseSemana(c, a.semana);
    }
  }
  base /= futuras.length;
  const conEficiencia = base * datos.parametros.eficienciaBase;
  const actual = datos.parametros.puntoEquilibrioHoras;

  console.log(`Promedio sobre las proximas ${futuras.length} semanas:`);
  console.log(`  A) horas base teoricas (45 h x personas activas):      ${base.toFixed(0)} h`);
  console.log(`  B) base x eficiencia ${datos.parametros.eficienciaBase}, sin descontar ausencias:  ${conEficiencia.toFixed(0)} h`);
  console.log(`  C) capacidad efectiva real (con ausencias y feriados):  ${efectiva.toFixed(0)} h`);

  console.log(`\nLas ${actual} h actuales equivalen a:`);
  console.log(`  ${((actual / base) * 100).toFixed(0)} % de A`);
  console.log(`  ${((actual / conEficiencia) * 100).toFixed(0)} % de B`);
  console.log(`  ${((actual / efectiva) * 100).toFixed(0)} % de C`);

  console.log('\nUn 80 % equivaldria a:');
  console.log(`  ${(base * 0.8).toFixed(0)} h/semana sobre A`);
  console.log(`  ${(conEficiencia * 0.8).toFixed(0)} h/semana sobre B`);
  console.log(`  ${(efectiva * 0.8).toFixed(0)} h/semana sobre C`);

  const min = Math.min(...futuras.map((a) => a.capacidadTotal));
  const max = Math.max(...futuras.map((a) => a.capacidadTotal));
  console.log(
    `\nVariacion semanal de la capacidad efectiva: entre ${min.toFixed(0)} h y ${max.toFixed(0)} h ` +
      `(por eso, sobre C, la linea del punto de equilibrio se mueve semana a semana).`,
  );
} finally {
  db.close();
}
