/**
 * Importación de ausencias y horas extra desde un Excel, desde el panel de Datos (Ajustes de horas).
 *
 * Formato (una hoja, encabezados en la fila 1; la plantilla descargable lo trae armado):
 *
 *   Fecha | Nombre_Persona | Horas_<Tipo> (una columna por tipo de ausencia) | Horas_Extra_Semana
 *
 * Una fila es la ausencia de UNA persona en UNA semana (la fecha puede ser cualquier dia de esa semana:
 * se ancla al lunes). Nunca se duplica ni se pisa nada en silencio:
 *  - si el Excel repite persona y semana, se marca y el usuario elige sumar las filas u omitirlas;
 *  - si la semana ya esta cargada en la aplicacion, el usuario elige reemplazar, sumar u omitir (por omision, omitir).
 *
 * El analisis NO escribe nada; la confirmacion vuelve a validar todo del lado del servidor.
 */

// ExcelJS se carga recien al usarlo (import dinamico en cada funcion): leerlo del disco de red al arrancar tardaba mucho.
import { celdaVacia, fechaDeCelda, leerHoja, numeroDeCelda, textoDeCelda } from '../importador/planilla';
import { lunesDe } from '../motor/calendario';
import type { ISODate } from '../motor/tipos';
import { actualizarAusencia, crearAusencia, ErrorDeValidacion } from './crud';
import { registrarAuditoria, type BaseDatos } from './db';

export interface ContextoImportacion {
  db: BaseDatos;
  usuarioId: string;
}

export interface FilaAusenciaExcel {
  /** Numero de fila en el Excel, para poder señalar dónde está cada cosa. */
  fila: number;
  fecha: ISODate;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
}

export interface AusenciaExistente {
  id: string;
  horasPorTipo: Record<string, number>;
  horasExtra: number;
}

/** Todas las filas del Excel de una misma persona y semana. */
export interface GrupoAusencia {
  colaboradorId: string;
  colaborador: string;
  /** Lunes de la semana. */
  semana: ISODate;
  filas: FilaAusenciaExcel[];
  /** `true` si el Excel trae más de una fila para esta persona y semana. */
  repetida: boolean;
  /** Lo que ya hay cargado en la aplicación para esa persona y semana, si hay algo. */
  existente: AusenciaExistente | null;
}

export interface ProblemaDeImportacion {
  /** `null` = problema del archivo entero (encabezados, hoja vacía...). */
  fila: number | null;
  mensaje: string;
}

export interface AnalisisAusencias {
  hoja: string;
  /** Tipos de ausencia que reconoce la aplicación (claves). */
  tipos: string[];
  grupos: GrupoAusencia[];
  /** Filas que no se pueden importar (y por qué) y problemas del archivo. No entran al plan. */
  problemas: ProblemaDeImportacion[];
  filasLeidas: number;
}

const clave = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------------------
// Plantilla descargable
// ---------------------------------------------------------------------------

function tiposDeAusencia(db: BaseDatos): Array<{ clave: string; etiqueta: string }> {
  return db
    .prepare<[], { clave: string; etiqueta: string }>('SELECT clave, etiqueta FROM tipo_ausencia ORDER BY orden, etiqueta')
    .all();
}

/** El Excel vacío, con los encabezados exactos y una hoja de instrucciones. */
export async function generarPlantillaAusencias(db: BaseDatos): Promise<Buffer> {
  const tipos = tiposDeAusencia(db);
  const encabezados = [
    'Fecha',
    'Nombre_Persona',
    ...tipos.map((t) => `Horas_${t.etiqueta.replace(/[^A-Za-z0-9]/g, '')}`),
    'Horas_Extra_Semana',
  ];

  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Analisis de Capacidad';
  const hoja = libro.addWorksheet('Ausencias');
  const fila = hoja.addRow(encabezados);
  fila.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  fila.eachCell((celda) => {
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F6F9F' } };
  });
  hoja.getColumn(1).numFmt = 'dd/mm/yyyy';
  hoja.getColumn(1).width = 14;
  hoja.getColumn(2).width = 30;
  for (let c = 3; c <= encabezados.length; c += 1) hoja.getColumn(c).width = 18;
  hoja.views = [{ state: 'frozen', ySplit: 1 }];

  const ayuda = libro.addWorksheet('Instrucciones');
  const lineas: string[] = [
    'FORMATO DEL EXCEL DE AUSENCIAS Y HORAS EXTRA',
    '',
    'Usá la hoja "Ausencias": los encabezados van en la fila 1, exactamente como están, y los datos desde la fila 2.',
    'No cambies los nombres de las columnas. Se pueden dejar vacías las columnas de horas que no corresponden.',
    '',
    'COLUMNAS',
    'Fecha: cualquier día de la semana a la que corresponde la ausencia (dd/mm/aaaa, aaaa-mm-dd o una fecha de Excel). Se asigna a la semana de ese día (lunes a viernes).',
    'Nombre_Persona: el nombre del colaborador EXACTAMENTE como figura en la aplicación (no distingue mayúsculas ni tildes).',
    ...tipos.map((t) => `Horas_${t.etiqueta.replace(/[^A-Za-z0-9]/g, '')}: horas de ${t.etiqueta.toLowerCase()} de esa semana (número, con coma o punto).`),
    'Horas_Extra_Semana: horas extra trabajadas esa semana (por ejemplo un sábado). Suman capacidad a la semana.',
    '',
    'REGLAS',
    'Una fila = una persona en una semana. No cargues dos filas de la misma persona y la misma semana: si lo hacés, la aplicación te lo marca y te pregunta si las suma o las omite.',
    'Cada fila tiene que traer al menos una hora (de algún tipo o extra). Las horas no pueden ser negativas.',
    'Si la persona ya tiene cargada esa semana en la aplicación, antes de importar elegís qué hacer: omitir (no se toca), reemplazar (pisa las horas de esa semana) o sumar (se agregan a lo que ya hay). Nunca se duplica.',
    'Antes de guardar se muestra una vista previa con todo lo que se va a hacer; recién ahí se confirma.',
    '',
    'EJEMPLO (no lo copies en la hoja Ausencias si no lo querés importar)',
    `Fecha: 03/03/2026 | Nombre_Persona: Juan Pérez | ${tipos[0] ? `Horas_${tipos[0].etiqueta.replace(/[^A-Za-z0-9]/g, '')}: 16` : ''} | Horas_Extra_Semana: 4`,
  ];
  lineas.forEach((t, i) => {
    const celda = ayuda.getCell(i + 1, 1);
    celda.value = t;
    if (t === t.toUpperCase() && t !== '') celda.font = { bold: true };
  });
  ayuda.getColumn(1).width = 150;

  return Buffer.from(await libro.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// Analisis (no escribe)
// ---------------------------------------------------------------------------

function ausenciaExistente(db: BaseDatos, colaboradorId: string, semana: ISODate): AusenciaExistente | null {
  const fila = db
    .prepare<[string, string], { id: string; horas_extra: number }>(
      'SELECT id, horas_extra FROM ausencia WHERE colaborador_id = ? AND semana = ?',
    )
    .get(colaboradorId, semana);
  if (fila === undefined) return null;
  const detalle = db
    .prepare<[string], { tipo: string; horas: number }>('SELECT tipo, horas FROM ausencia_detalle WHERE ausencia_id = ?')
    .all(fila.id);
  return {
    id: fila.id,
    horasPorTipo: Object.fromEntries(detalle.filter((d) => d.horas > 0).map((d) => [d.tipo, d.horas])),
    horasExtra: fila.horas_extra,
  };
}

export async function analizarAusencias(db: BaseDatos, archivo: Buffer): Promise<AnalisisAusencias> {
  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(archivo as unknown as ArrayBuffer);
  } catch {
    throw new ErrorDeValidacion(['No se pudo leer el archivo: tiene que ser un Excel (.xlsx).']);
  }
  const hojaExcel = libro.worksheets.find((h) => clave(h.name) === 'ausencias') ?? libro.worksheets[0];
  if (hojaExcel === undefined) throw new ErrorDeValidacion(['El Excel no tiene ninguna hoja.']);

  const tipos = tiposDeAusencia(db);
  const tipoPorClave = new Map<string, string>();
  for (const t of tipos) {
    tipoPorClave.set(clave(t.clave), t.clave);
    tipoPorClave.set(clave(t.etiqueta), t.clave);
  }

  const hoja = leerHoja(hojaExcel);
  const problemas: ProblemaDeImportacion[] = [];
  const archivoProblema = (mensaje: string): void => {
    problemas.push({ fila: null, mensaje });
  };

  // ---- encabezados
  let colFecha: string | null = null;
  let colNombre: string | null = null;
  let colExtra: string | null = null;
  const columnasTipo: Array<{ encabezado: string; tipo: string }> = [];
  for (const encabezado of hoja.encabezados) {
    const k = clave(encabezado);
    if (k === 'fecha') colFecha = encabezado;
    else if (k === 'nombrepersona') colNombre = encabezado;
    else if (k === 'horasextrasemana' || k === 'horasextra') colExtra = encabezado;
    else if (k.startsWith('horas')) {
      const tipo = tipoPorClave.get(k.slice(5));
      if (tipo === undefined) {
        archivoProblema(
          `La columna "${encabezado}" no corresponde a ningún tipo de ausencia conocido (${tipos.map((t) => t.etiqueta).join(', ')}). ` +
            'Revisá el nombre o descargá la plantilla.',
        );
      } else if (!columnasTipo.some((c) => c.tipo === tipo)) {
        columnasTipo.push({ encabezado, tipo });
      }
    }
  }
  if (colFecha === null) archivoProblema('Falta la columna "Fecha" en la fila de encabezados.');
  if (colNombre === null) archivoProblema('Falta la columna "Nombre_Persona" en la fila de encabezados.');
  if (columnasTipo.length === 0 && colExtra === null) {
    archivoProblema('Falta al menos una columna de horas (por ejemplo "Horas_Vacaciones" o "Horas_Extra_Semana").');
  }
  if (problemas.length > 0 && (colFecha === null || colNombre === null || (columnasTipo.length === 0 && colExtra === null))) {
    return { hoja: hoja.nombre, tipos: tipos.map((t) => t.clave), grupos: [], problemas, filasLeidas: hoja.filas.length };
  }

  // ---- personas por nombre (sin distinguir mayusculas ni tildes)
  const personas = new Map<string, { id: string; nombre: string }>();
  for (const c of db.prepare<[], { id: string; nombre: string }>('SELECT id, nombre FROM colaborador').all()) {
    personas.set(clave(c.nombre), c);
  }

  // ---- filas
  const grupos = new Map<string, GrupoAusencia>();
  for (const fila of hoja.filas) {
    const problemaDeFila = (mensaje: string): void => {
      problemas.push({ fila: fila.fila, mensaje });
    };
    const textoNombre = textoDeCelda(fila.valores[colNombre!] ?? null).trim();
    if (textoNombre === '') {
      problemaDeFila('Falta el nombre de la persona.');
      continue;
    }
    const persona = personas.get(clave(textoNombre));
    if (persona === undefined) {
      problemaDeFila(`No existe un colaborador llamado "${textoNombre}" (el nombre tiene que coincidir con el de la aplicación).`);
      continue;
    }
    const valorFecha = fila.valores[colFecha!] ?? null;
    if (celdaVacia(valorFecha)) {
      problemaDeFila('Falta la fecha.');
      continue;
    }
    const fecha = fechaDeCelda(valorFecha);
    if (fecha === undefined || fecha === null) {
      problemaDeFila(`La fecha "${textoDeCelda(valorFecha)}" no es válida (usá dd/mm/aaaa, aaaa-mm-dd o una fecha de Excel).`);
      continue;
    }

    const horasPorTipo: Record<string, number> = {};
    let horasExtra = 0;
    let valida = true;
    const leerHoras = (encabezado: string): number => {
      const v = numeroDeCelda(fila.valores[encabezado] ?? null);
      if (v === undefined) {
        problemaDeFila(`"${encabezado}": "${textoDeCelda(fila.valores[encabezado] ?? null)}" no es un número.`);
        valida = false;
        return 0;
      }
      if (v === null) return 0;
      if (v < 0) {
        problemaDeFila(`"${encabezado}": las horas no pueden ser negativas (${v}).`);
        valida = false;
        return 0;
      }
      return v;
    };
    for (const { encabezado, tipo } of columnasTipo) {
      const h = leerHoras(encabezado);
      if (h > 0) horasPorTipo[tipo] = h;
    }
    if (colExtra !== null) horasExtra = leerHoras(colExtra);
    if (!valida) continue;
    const total = Object.values(horasPorTipo).reduce((t, h) => t + h, 0) + horasExtra;
    if (total <= 0) {
      problemaDeFila('La fila no tiene horas (de ningún tipo ni extra).');
      continue;
    }

    const semana = lunesDe(fecha);
    const claveGrupo = `${persona.id}|${semana}`;
    let grupo = grupos.get(claveGrupo);
    if (grupo === undefined) {
      grupo = {
        colaboradorId: persona.id,
        colaborador: persona.nombre,
        semana,
        filas: [],
        repetida: false,
        existente: ausenciaExistente(db, persona.id, semana),
      };
      grupos.set(claveGrupo, grupo);
    }
    grupo.filas.push({ fila: fila.fila, fecha, horasPorTipo, horasExtra });
    grupo.repetida = grupo.filas.length > 1;
  }

  if (hoja.filas.length === 0) archivoProblema('La hoja no tiene filas de datos.');
  return {
    hoja: hoja.nombre,
    tipos: tipos.map((t) => t.clave),
    grupos: [...grupos.values()],
    problemas,
    filasLeidas: hoja.filas.length,
  };
}

// ---------------------------------------------------------------------------
// Confirmacion (escribe)
// ---------------------------------------------------------------------------

export type DecisionRepetida = 'sumar' | 'omitir';
export type DecisionExistente = 'reemplazar' | 'sumar' | 'omitir';

export interface DecisionGrupo {
  colaboradorId: string;
  semana: ISODate;
  filas: Array<{ horasPorTipo: Record<string, number>; horasExtra: number }>;
  /** Obligatoria si hay más de una fila. */
  repetida?: DecisionRepetida;
  /** Si la semana ya está cargada. Sin decisión = omitir. */
  existente?: DecisionExistente;
}

export interface ResultadoImportacionAusencias {
  nuevas: number;
  reemplazadas: number;
  sumadas: number;
  omitidas: number;
  /** Personas y semanas que no se cargaron por un error al guardar, con el motivo. */
  errores: string[];
}

function sumarHoras(
  a: { horasPorTipo: Record<string, number>; horasExtra: number },
  b: { horasPorTipo: Record<string, number>; horasExtra: number },
): { horasPorTipo: Record<string, number>; horasExtra: number } {
  const horasPorTipo: Record<string, number> = { ...a.horasPorTipo };
  for (const [tipo, horas] of Object.entries(b.horasPorTipo)) horasPorTipo[tipo] = (horasPorTipo[tipo] ?? 0) + horas;
  return { horasPorTipo, horasExtra: a.horasExtra + b.horasExtra };
}

/**
 * Aplica lo decidido en la vista previa. Mira la base AL MOMENTO de guardar (no confia en lo que vio el cliente):
 * si mientras tanto alguien cargó esa semana, se trata como existente. Todo en una transaccion: lo que
 * no se puede guardar queda en `errores` y no frena al resto.
 */
export function importarAusencias(ctx: ContextoImportacion, decisiones: readonly DecisionGrupo[]): ResultadoImportacionAusencias {
  const resultado: ResultadoImportacionAusencias = { nuevas: 0, reemplazadas: 0, sumadas: 0, omitidas: 0, errores: [] };
  const nombreDe = ctx.db.prepare<[string], { nombre: string }>('SELECT nombre FROM colaborador WHERE id = ?');

  ctx.db.transaction(() => {
    for (const d of decisiones) {
      const nombre = nombreDe.get(d.colaboradorId)?.nombre ?? d.colaboradorId;
      const etiqueta = `${nombre} (semana del ${d.semana})`;
      try {
        if (d.filas.length === 0) continue;
        let entrante = d.filas[0]!;
        if (d.filas.length > 1) {
          if (d.repetida === undefined) {
            resultado.errores.push(`${etiqueta}: el Excel la repite y no se eligió si sumar u omitir: no se cargó.`);
            continue;
          }
          if (d.repetida === 'omitir') {
            resultado.omitidas += 1;
            continue;
          }
          entrante = d.filas.slice(1).reduce((acc, f) => sumarHoras(acc, f), d.filas[0]!);
        }

        const existente = ausenciaExistente(ctx.db, d.colaboradorId, d.semana);
        if (existente === null) {
          crearAusencia(ctx, { colaboradorId: d.colaboradorId, fecha: d.semana, ...entrante });
          resultado.nuevas += 1;
          continue;
        }
        const accion = d.existente ?? 'omitir';
        if (accion === 'omitir') {
          resultado.omitidas += 1;
        } else if (accion === 'reemplazar') {
          actualizarAusencia(ctx, existente.id, { colaboradorId: d.colaboradorId, fecha: d.semana, ...entrante });
          resultado.reemplazadas += 1;
        } else {
          const total = sumarHoras(existente, entrante);
          actualizarAusencia(ctx, existente.id, { colaboradorId: d.colaboradorId, fecha: d.semana, ...total });
          resultado.sumadas += 1;
        }
      } catch (error) {
        if (!(error instanceof ErrorDeValidacion)) throw error;
        resultado.errores.push(`${etiqueta}: ${error.errores.join(' ')}`);
      }
    }

    registrarAuditoria(ctx.db, {
      entidad: 'ausencia',
      entidadId: 'importacion-excel',
      accion: 'importacion',
      usuarioId: ctx.usuarioId,
      detalle:
        `Importadas desde Excel: ${resultado.nuevas} nuevas, ${resultado.reemplazadas} reemplazadas, ` +
        `${resultado.sumadas} sumadas, ${resultado.omitidas} omitidas` +
        (resultado.errores.length > 0 ? `, ${resultado.errores.length} con error.` : '.'),
    });
  })();

  return resultado;
}
