# Plan de pruebas — Motor de cálculo de capacidad (Análisis de Capacidad)

Basado en el descubrimiento de la Fase 1 y en las decisiones de negocio confirmadas el
2026-09-23 (ver "Reglas confirmadas" abajo). No se implementa nada todavía — este es el
plan a aprobar antes de la Fase 3.

## Convenciones

- **IDs**: `<Categoría>-<número>`, p. ej. `A-07`, `F-03`.
- **"Cálculo esperado"**: siempre a mano o con un oráculo simple escrito en el propio
  test (nunca copiando lo que devuelve `calcular()`). Se documenta la cuenta completa.
- **Semana de referencia**: `W1 = 2026-01-05` (lunes), salvo que el caso necesite otra
  fecha para probar trimestre fiscal / año bisiesto / etc. `hoy = W1` por defecto, así
  la semana en curso usa datos reales (sin factor estacional) y las siguientes son
  "futuras".
- **Jornada de referencia**: colaborador de jornada completa = 45 h/semana (9 h × 5 días
  hábiles, D6), salvo que el caso pruebe part-time explícitamente.
- **Eficiencia de referencia**: `eficienciaBase = 1` en los casos que no prueban
  eficiencia, para que los números den redondos.
- ⚠️ **NUEVA-REGLA / BUG-XXX**: casos que prueban una regla de negocio que el código
  **todavía no implementa** (confirmada recién por el usuario). El test se escribe
  igual, pero se espera que **falle** contra el código actual — se marca
  `it.fails(...)` (o `.skip` + comentario) con el id de bug correspondiente, nunca se
  ajusta el test para que pase. Lista de bugs pendientes de aprobación de fix:
  - **BUG-001**: `pesoPrioridad` negativo se rechaza al guardar un **Proyecto**
    (`validarProyecto`, `crud.ts:1330-1331`, vía `validarHorasPositivas`), pero **no**
    al guardar una **Cotización** (`validarCotizacion`, `crud.ts:2084-2107`, no llama a
    ningún validador para ese campo). Es una asimetría entre las dos entidades, no una
    ausencia total de la regla — corrección sobre lo documentado en la Fase 1.
  - **BUG-002**: una excepción/feriado cargado en sábado o domingo se acepta sin
    aviso (debería rechazarse, indicando que cae en fin de semana).
  - **BUG-003**: no hay aviso cuando la suma de ausencia + feriado de una semana
    supera las horas base de esa semana para ese colaborador (hoy solo se limita a 0
    en silencio, `Math.max(0, netas)`).

## Reglas confirmadas por el usuario (2026-09-23)

| # | Regla | Estado en el código |
|---|---|---|
| 1 | Sin historial de Área (ni de Subárea), el factor estacional es **1.00 neutro** — no hay fallback a "Total empresa". | ✅ Ya implementado. Se testea igual (categoría A) para dejarlo en regresión. |
| 2 | `pesoPrioridad` **negativo** debe rechazarse al guardar. | ⚠️ BUG-001: implementado en Proyecto, falta en Cotización. |
| 3 | Una excepción/feriado que cae **sábado o domingo** no es válida; debe avisar. | ⚠️ BUG-002, no implementado. |
| 4 | `horizonteSemanas` es un límite técnico heredado del reporte Power BI viejo, **no** una regla de negocio crítica. Se prueba que no rompe nada (categoría D), sin exhaustividad de casos borde. | Confirmado, ajusta alcance de la categoría D. |
| 5 | Ausencia + feriado de una semana no debería poder superar las horas base de esa semana (sí puede llegar a exactamente 0); debe **avisar** si se intenta. | ⚠️ BUG-003, no implementado (hoy solo hace `Math.max(0, ...)` sin avisar). |
| 6 | La redistribución D18 (peso liberado por una asignación que concluye) debe funcionar para **todos** los casos posibles (2, 3, N asignaciones concurrentes, distintas combinaciones de cuáles concluyen). | A confirmar exhaustivamente en categorías C y F — no hay bug conocido, pero tampoco cobertura exhaustiva todavía. |
| 7 | Una cotización puede tener prioridad mayor a un proyecto confirmado y ganarle el pool: es intencional, simula "como si ya fuera un proyecto confirmado". | ✅ Ya implementado (sin trato especial). Se testea para dejarlo en regresión. |

## Fixtures compartidas (a extraer en Fase 3)

Hoy `motor.test.ts`, `vistas.test.ts` y `reglas.test.ts` duplican builders muy
similares (`colaborador()`, `proyecto()`, `asignacion()`, `datos()`). Propongo
extraerlos a `src/motor/testUtils.ts` (nuevo archivo, sin lógica de producción) antes
de escribir los tests nuevos, para no triplicar el mantenimiento. Incluye también
builders nuevos que hoy no existen: `cotizacion()`, `ausencia()`, `excepcion()`,
`pausa()`, y un `avanzarDias()`/`semana(n)` para generar fechas relativas a `W1` sin
tipear ISO a mano.

---

## Categoría A — Factores individuales (resto neutro)

| ID | Descripción | Entrada clave | Cálculo esperado | Tipo |
|---|---|---|---|---|
| A-01 | Jornada completa, sin ausencias/feriados/eficiencia/estacionalidad | `horasPorSemana=45` | `horasEfectivas = 45×1×1×1 = 45` | unit |
| A-02 | Jornada parcial (part-time) | `horasPorSemana=20` | `horasEfectivas = 20` | unit |
| A-03 | Colaborador con `horasPorSemana=0` alimentado directo al motor (bypass de validación de alta) | `horasPorSemana=0` | `horasEfectivas = 0`; el proyecto que depende solo de él nunca cubre horas, `horasSinCubrir = horasTotales` | unit (robustez del motor, no de la validación) |
| A-04 | Eficiencia 100% | `eficienciaBase=1` | igual a A-01 | unit |
| A-05 | Eficiencia 50% | `eficienciaBase=0.5` | `horasEfectivas = 45×0.5 = 22.5` | unit |
| A-06 | Eficiencia 0% | `eficienciaBase=0` | `horasEfectivas = 0` | unit |
| A-07 | Eficiencia > 100% (1.5) | `eficienciaBase=1.5` | `horasEfectivas = 45×1.5 = 67.5` — el motor no la limita a 1. **Pregunta abierta** (ver lista al final): ¿debería la validación de Parámetros rechazar `eficienciaBase > 1`? | unit + anotar pregunta |
| A-08 | Eficiencia negativa | `eficienciaBase=-0.5` | Hoy sin validación de rango en `actualizarParametro` (a confirmar leyendo `crud.ts`). Si no se rechaza, `horasEfectivas` da negativa — ver si el motor la clampea o no. | unit + investigar en Fase 3 antes de fijar el resultado esperado |
| A-09..A-12 | Factor estacional aplicado en cada uno de los 4 trimestres fiscales por separado (Q1=set-oct-nov .. Q4=jun-jul-ago), con 1 semana de historia real mostrando 80% de disponibilidad en ESE trimestre del año anterior, proyectando sobre una semana futura del mismo número de trimestre | `factorHistorico = horasNetas/horasBase` de la semana histórica | Semana futura: `horasEfectivas = horasNetas_futura × eficiencia × 0.80` | unit |
| A-13 | Factor estacional sin ningún historial | sin ausencias/excepciones previas | `factor = 1.00` (regla confirmada #1) | unit — regresión de regla confirmada |
| A-14 | Factor estacional < 1 | histórico con ausencias parciales | factor = cociente exacto (p. ej. 36/45 = 0.80) | unit |
| A-15 | Factor estacional > 1 (la semana histórica tuvo horas extra, `horasNetas > horasBase`) | histórico con `horasExtra` cargada | factor = cociente > 1 (p. ej. 50/45 ≈ 1.111) — caso no intuitivo, documentado en Fase 1 | unit |
| A-16 | Factor estacional = 0 (ausencia total en toda la historia del trimestre) | histórico 100% ausente | `factor = 0` → semanas futuras de ese trimestre con `horasEfectivas = 0` | unit |
| A-17 | Ausencia de una semana completa (un "tipo", ausencia = jornada completa) | `horasPorTipo={vacaciones: 45}` | `horasNetas = max(0, 45-45-0+0) = 0` | unit |
| A-18 | Ausencia parcial (medio día) | `horasPorTipo={enfermedad: 9}` en semana de 45h | `horasNetas = 36` | unit |
| A-19 | Ausencia que cubre exactamente todas las semanas del proyecto | ausencia en cada semana del rango del proyecto | el proyecto nunca avanza mientras dependa solo de esa persona; `horasSinCubrir` no baja | unit/integración corta |
| A-20 | Dos filas de ausencia para el mismo colaborador y semana (simula carga duplicada) | dos `Ausencia` con `horasPorTipo` distintos, misma semana | `indexarAusencias` **suma** ambas (confirmado en código: "se acumulan, no se pisan") | unit — pin del comportamiento actual |
| A-21 | Ausencia + feriado en la misma semana, dentro de lo posible (no supera la base) | ausencia 18h + feriado escalado 9h, base 45h | `horasNetas = 45-18-9 = 18` | unit |
| A-22 | ⚠️ BUG-003: ausencia + feriado que **superan** la base de la semana | ausencia 40h + feriado 9h, base 45h (suman 49h) | Hoy: `horasNetas = max(0, 45-40-9) = 0`, sin aviso. **Esperado tras el fix**: debe devolver un aviso indicando que se intentó descontar más de lo disponible esa semana, además de clampear a 0. | unit, `it.fails` hasta aprobar BUG-003 |
| A-23 | Feriado que escala hacia abajo por jornada part-time (D14) | colaborador 20h/semana, jornada estándar 45h, feriado `horasADescontar=9` | `horas_feriado = 9 × (20/45) = 4.0` | unit |
| A-24 | Feriado con `jornadaEstandarSemanal = 0` (división por cero evitada) | parámetro global en 0 | código usa `escala = jornadaEstandar > 0 ? ... : 1` → `horas_feriado = horasExcepcion × 1 × fracción` | unit — caso defensivo ya cubierto en el código, confirmar con test |
| A-25 | ⚠️ BUG-002: feriado cargado en sábado o domingo | `fecha = 2026-01-10` (sábado) | Hoy: se acepta, se normaliza a `lunesDe()` sin aviso. **Esperado tras el fix**: `crearExcepcion`/`actualizarExcepcion` rechazan con error explícito. | unit de `crud.ts` (no del motor), `it.fails` hasta aprobar BUG-002 |
| A-26 | Horas extra: no pasan por eficiencia ni estacionalidad de forma aislada — se sumsan a netas ANTES de multiplicar una sola vez | `horasExtra=9`, `eficienciaBase=0.5`, semana futura sin historia (factor=1) | `horasNetas = 45+9 = 54`; `horasEfectivas = 54×0.5 = 27` (no `45×0.5+9=31.5`) | unit — clave para no asumir mal el orden |
| A-27 | Horas extra cargadas para una semana FUTURA desactivan el factor estacional de ESA semana (D15: "sin datos cargados"), aunque haya factor histórico | semana futura con horasExtra=9 cargada (aunque sea la única fila) y factor histórico 0.8 disponible | `tieneDatosCargados=true` porque existe fila de ausencia/extra para esa semana → `factorEstacionalAplicado=false` → `horasEfectivas=(45+9)×1×1=54`, NO `×0.8`. Hallazgo no trivial de D15, no un bug: cargar horas extra a futuro se trata como dato real, no proyectado. | unit |
| A-28 | Horas extra sin tope | `horasExtra=100` en semana de 45h base | el motor no limita horas extra a ningún máximo; `horasNetas = 145` | unit — confirmar que no hay clamp superior |

## Categoría B — Combinación de factores

| ID | Descripción | Cálculo esperado | Tipo |
|---|---|---|---|
| B-01 | ⚠️ Hallazgo (no bug): el factor estacional y (ausencia/feriado) de una MISMA semana son **mutuamente excluyentes** por diseño (D15/A-27 — cargar cualquier ausencia o feriado en una semana marca `tieneDatosCargados=true`, lo que desactiva el factor futuro de esa semana). B-01 se divide en dos combos reales: **(a)** base+ausencia+feriado+extra+eficiencia (semana en curso, factor neutro); **(b)** base+eficiencia+extra+estacional (semana futura sin ausencia/feriado esa semana) | (a) `netas=45-9-9+5=32`; `efectivas=32×0.8=25.6`. (b) `netas=45+5=50`; `efectivas=50×0.8×0.9=36` | unit |
| B-02 | Orden de aplicación: verificar que NO es `(base×eficiencia) - ausencia`, sino `(base-ausencia-feriado+extra)×eficiencia×estacional` | comparar contra el cálculo incorrecto para confirmar que difieren | unit (test de regresión de orden) |
| B-03 | Eficiencia × horas extra interactuando: extra grande con eficiencia baja | `netas=54`, `eficiencia=0.2` → `efectivas=10.8` | unit |
| B-04 | Ausencia × estacionalidad: ausencia parcial en semana futura con factor <1 | `netas=36`, `factor=0.7` → `efectivas=25.2` | unit |
| B-05 | Redondeo: verificar que el `ResultadoMotor` interno NUNCA redondea (comparar con `toBeCloseTo` a más de 6 decimales), solo los textos de aviso usan `toFixed` | fracciones no enteras (ej. eficiencia 0.83) | valores con decimales largos preservados en `item.horasAsignadas` | unit |

## Categoría C — Modos de asignación

| ID | Descripción | Cálculo esperado | Tipo |
|---|---|---|---|
| C-01 | 1 persona → 1 proyecto, dedicación exclusiva | persona cubre 100% de su capacidad al proyecto | unit |
| C-02 | N personas → 1 proyecto, igual prioridad (todas exclusivas) | horas del proyecto = suma de `horasPorDia` de cada una | unit |
| C-03 | N personas → 1 proyecto, pesos explícitos distintos que suman 100% | cada una aporta exactamente su peso × capacidad | unit |
| C-04 | Asignación con `fechaHasta` anterior al fin del proyecto | la persona deja de aportar después de esa fecha; el proyecto sigue con quien quede o con el pool | unit |
| C-05 | Asignación que empieza después del inicio del proyecto | antes de esa fecha el proyecto se cubre con pool (si hay) o no avanza | unit |
| C-06 | Asignación de un solo día hábil (`fechaDesde == fechaHasta`, un lunes) | solo ese día aporta horas; el resto de la semana esa persona no está en el proyecto | unit |
| C-07 | Asignación con rango totalmente fuera del horizonte de cálculo | no aporta ninguna hora dentro de las semanas calculadas | unit |
| C-08 | 1 persona → N proyectos, exclusiva en ambos, sin superposición de fechas | cada proyecto recibe el 100% de la persona en su propio rango, sin conflicto | unit |
| C-09 | 1 persona → N proyectos, exclusiva en ambos, **con superposición de fechas** (D18, caso base 2 asignaciones) | remanente se reparte 50/50 entre ambas mientras se superponen | unit |
| C-10 | 1 persona → 3 proyectos exclusivos, todos superpuestos | remanente se reparte 33.3% cada uno (D18 generalizado a N=3, regla confirmada #6) | unit |
| C-11 | 1 persona → 2 proyectos con pesos explícitos que suman >100% (sobreasignación) | el guardado se **bloquea** si el destino es proyecto confirmado (sección 7.1); el motor, si se le da igual el dato a la fuerza, marca `sobreasignado=true` en `SemanaDeColaborador` | unit (validación) + unit (motor) |
| C-12 | Igual que C-11 pero el destino es una **cotización** | el guardado solo **avisa**, no bloquea (sección 7.2) | unit (validación) |
| C-13 | D18 con **concluye una de las explícitas a mitad de semana** (una agota horas o cierra) y quedan 2 activas | el peso liberado se redistribuye entre las 2 que quedan, proporcional a sus propios pesos — nunca cae al pool mientras quede alguna compañera | unit — caso central de la regla confirmada #6 |
| C-14 | D18: la asignación que concluye era la ÚNICA de esa persona en ese momento | su remanente sí cae al pool del área/subárea (diseño original preservado) | unit |
| C-15 | D18 combinado con "exclusiva": persona con 1 explícita (40%) + 2 exclusivas superpuestas | exclusivas se reparten el 60% restante, 30% cada una | unit |
| C-16 | Prioridad distinta en el pool: 2 proyectos sin asignación directa compitiendo por el mismo pool, pesos 60/40, pool insuficiente para ambos | reparto proporcional water-filling (`repartirPorPrioridad`): se satura primero el que necesita menos si su cuota proporcional ya lo cubre, y el sobrante va íntegro al otro — **no** es un simple 60/40 fijo si uno se satura antes | unit — casos con y sin saturación temprana |
| C-17 | Cambiar la prioridad de un proyecto y ver el efecto en la fecha de OTRO proyecto que comparte pool | el otro proyecto puede atrasarse (si pierde pool) o no verse afectado (si ya estaba saturado) | unit, 2 sub-casos |
| C-18 | Persona que se suma a mitad de un proyecto (asignación con `fechaDesde` posterior al inicio) | antes de esa fecha el proyecto avanza solo con pool/otras personas; después, con todos | unit — combinación de C-05 |
| C-19 | Persona que se quita a mitad de proyecto (`fechaHasta` con edición posterior) | after `fechaHasta`, sus horas vuelven a esa persona (pool) y el proyecto recalcula su ritmo | unit |
| C-20 | Proyecto sin nadie asignado y sin nadie en su pool (área/subárea sin gente) | `horasAsignadas=0` para siempre, aviso "no llega a cubrir sus horas", `fechaFinEstimada=null` — no hay excepción ni crash | unit |
| C-21 | Proyecto sin asignación directa, cubierto enteramente por pool | `soloPool=true`, aparece la barra del Gantt vacía (ya validado esta sesión), pero el cálculo de fecha es igual de válido | unit |
| C-22 | Asignación en modo "horas" en vez de "porcentaje" | horas fijas por semana, convertidas a fracción usando la capacidad real de ESE período (no la nominal) | unit — clave: la conversión usa el rango completo de la asignación, no una sola semana |
| C-23 | Modo "horas" mezclado con modo "porcentaje" para dos personas del mismo proyecto | ambas se sumsan correctamente vía `equivalentePorcentaje` (cliente) / el motor las trata igual en horas absolutas | unit |

## Categoría D — Fechas y calendario

| ID | Descripción | Cálculo esperado | Tipo |
|---|---|---|---|
| D-01 | Proyecto que cruza cambio de trimestre fiscal (ej. termina en agosto, sigue en septiembre) | el factor estacional cambia de Q4 a Q1 exactamente en el corte de semana correspondiente | unit |
| D-02 | Proyecto que cruza cambio de **año fiscal** (agosto→septiembre, año fiscal +1) | `trimestreDe` etiqueta correctamente el año fiscal de cada lado del corte | unit |
| D-03 | Proyecto con `fechaInicio` en fin de semana | se normaliza a la semana (lunes) que lo contiene; el primer día hábil real es el lunes siguiente si cae domingo, o esa misma semana si cae sábado (a confirmar el comportamiento exacto de `diasHabilesDeSemanaEn`) | unit |
| D-04 | `fechaDeadline` en feriado | no afecta el cálculo de fechas de fin (el deadline es solo referencia de cumplimiento), pero si ese feriado está cargado como excepción sí resta capacidad esa semana | unit |
| D-05 | Año bisiesto: proyecto/asignación con rango que incluye 29 de febrero | `diferenciaEnDias`/`semanasEntre` no rompen ni desfasan una semana | unit |
| D-06 | Zona horaria: todas las fechas se manejan como `Date` en UTC puro (`aFecha`, sufijo horario fijo) — no debería haber corrimiento de día por huso horario del entorno de ejecución | unit — correr explícitamente con `TZ` distinto en el runner si es posible |
| D-07 | Proyecto muy largo (3 años, ej. 4000 horas con 1 persona part-time) | termina fuera del horizonte por defecto; con `horizonteSemanas` ampliado, `fechaFinEstimada` se calcula igual con el mismo algoritmo de interpolación | unit |
| D-08 | Proyecto muy corto (menos de 1 día, ej. 2 horas con una persona de jornada completa) | termina el mismo día que empieza (interpolación con `Math.ceil`, ver `calendario.ts`) | unit |
| D-09 | Fecha de inicio en el pasado, con historial real de ausencias ya cargado | esas semanas usan datos reales (no factor estacional), aunque sean "antiguas" | unit |
| D-10 | `horizonteSemanas` agotado sin cubrir el proyecto (test básico, sin exhaustividad — regla confirmada #4) | aviso de texto "no llega a cubrir... dentro del horizonte calculado", `fechaFinEstimada=null`, sin crash | unit único, no batería de casos borde |
| D-11 | Pausa de un proyecto que cruza cambio de trimestre | el tramo pausado no consume capacidad ni pasa por el cálculo de factor estacional de esas semanas (no aplica, ya que no hay consumo) | unit |

## Categoría E — Validación de entradas y errores

| ID | Descripción | Resultado esperado | Tipo |
|---|---|---|---|
| E-01 | `horasPresupuestadas` nula/negativa/cero al crear proyecto | error de validación claro, sin crash | unit (`crud.ts`) |
| E-02 | `fechaHasta` anterior a `fechaDesde` en una asignación | error de validación (`validarRangoDeFechas`) | unit |
| E-03 | `colaboradorId` inexistente | error "El colaborador indicado no existe." | unit |
| E-04 | Asignación a un colaborador **dado de baja**, con fecha posterior a su baja | error (`validarContraFechaDeBaja`) | unit |
| E-05 | `pesoDedicacion` fuera de [0,1] en modo porcentaje | error "La dedicacion se carga en escala 0 a 1" | unit |
| E-06 | `pesoDedicacion = 0` explícito | Ver DECISIONES.md D-actual: hoy se pide confirmar el borrado en vez de guardar en 0 (feature ya implementada esta sesión) — test de regresión, no bug nuevo | unit |
| E-07a | `pesoPrioridad` negativo en **proyecto** | Ya se rechaza (`validarHorasPositivas`) — test de regresión, no bug | unit |
| E-07b | ⚠️ BUG-001: `pesoPrioridad` negativo en **cotización** | Hoy: se acepta sin error. **Esperado tras el fix**: error de validación, igual que en proyecto. | unit, `it.fails` hasta aprobar BUG-001 |
| E-08 | Tipos incorrectos (string donde se espera number, etc.) llegando a la capa HTTP | el endpoint responde 400 con detalle de Zod, no 500 | integración liviana sobre `index.ts` |
| E-09 | Asignación que no cuelga ni de proyecto ni de cotización (ambos null) o de los dos a la vez | error "tiene que colgar de un proyecto o de una cotizacion, no de ambos" | unit |
| E-10 | Borrar un proyecto con asignaciones cargadas | error, no se borra | unit |
| E-11 | Concurrencia optimista: dos ediciones con el mismo `modificadoEn` esperado desactualizado | la segunda falla con error de conflicto, no pisa en silencio | unit (`crud.ts`) |

## Categoría F — Invariantes (property-based, `fast-check`)

*(requiere agregar `fast-check` como devDependency — pendiente de tu aprobación,
ver Fase 1)*

| ID | Invariante | Generador | Tipo |
|---|---|---|---|
| F-01 | Más capacidad (↑personas, ↑horasPorSemana, ↑eficiencia, ↑horas extra) nunca atrasa la fecha de fin de un proyecto | escenarios aleatorios con 1-5 personas, 1 proyecto, variando cada dimensión | property |
| F-02 | Agregar una ausencia, o bajar el factor estacional (vía historial peor), nunca **adelanta** la fecha de fin | idem, en sentido contrario | property |
| F-03 | Las horas asignadas a una persona, sumadas entre todos sus proyectos/pool, nunca superan su `horasEfectivas` de esa semana (salvo que el aviso de sobreasignación esté presente, en cuyo caso se documenta el exceso, nunca se oculta) | escenarios con N personas × M proyectos aleatorios | property |
| F-04 | Conservación de horas: horas repartidas a un item en todo el horizonte ≤ `horasTotales`, y si se cubre completo, la suma da exactamente `horasTotales` (dentro de tolerancia de punto flotante) | escenarios variados | property |
| F-05 | Determinismo: mismas entradas (mismo `DatosModelo`, mismo `Escenario`, mismas `OpcionesMotor`) → mismo `ResultadoMotor`, siempre (dos corridas consecutivas) | cualquier escenario | property |
| F-06 | Subir `pesoPrioridad` de un proyecto nunca atrasa **ese mismo** proyecto (aunque pueda atrasar a otros que compiten por el mismo pool) | escenarios con 2+ proyectos compitiendo | property |
| F-07 | El validador de sobreasignación de guardado (`reglas.ts`) y la alerta del motor (`AlertaSobreasignacion`) nunca deberían mostrar mensajes contradictorios para el mismo escenario (hallazgo de Fase 1, punto 6.1) | escenarios con mezcla de pesos explícitos y exclusivos | property — puede revelar una divergencia real, en cuyo caso se documenta como bug, no se ajusta el test |
| F-08 | La suma de dedicaciones D18 (dos o más "exclusiva" superpuestas) siempre reparte el 100% del remanente entre las activas, nunca deja horas "perdidas" ni las duplica | escenarios con 2 a 6 asignaciones exclusivas superpuestas en distintos patrones de fechas | property |

## Categoría G — Casos "golden" (regresión, calculados a mano día por día)

Mínimo 5, hasta 10. Propuestos (a completar con la tabla día-por-día en el propio test,
no aquí, para no duplicar el cálculo):

1. **G-01**: 1 persona, 1 proyecto, sin ausencias, jornada completa — caso trivial de referencia.
2. **G-02**: 2 personas, 1 proyecto, prioridad implícita igual, ambas exclusivas, sin superposición de otros proyectos.
3. **G-03**: 1 persona en 2 proyectos simultáneos con pesos explícitos 70/30 durante 3 semanas, luego uno de los dos proyectos cierra (`fechaFinReal`) y el remanente pasa al otro.
4. **G-04**: Proyecto cubierto solo por pool (sin asignación directa), compitiendo con otro proyecto de mayor prioridad por la misma subárea, con ausencias reales en 2 de las semanas.
5. **G-05**: Cotización con prioridad alta incorporada al escenario, compitiendo y ganándole pool a un proyecto confirmado de prioridad baja (regla confirmada #7).
6. **G-06**: Proyecto que cruza trimestre fiscal, con factor estacional distinto de 1 en cada lado del corte, y una pausa de 2 semanas en el medio.
7. **G-07**: 3 personas, todas con `pesoDedicacion=null` (exclusiva), 2 proyectos que se superponen parcialmente en el tiempo — combina D18 con reparto de pool.

## Categoría H — Integración y extremo a extremo

| ID | Descripción | Tipo |
|---|---|---|
| H-01 | Flujo HTTP completo: `POST /api/datos/proyectos` → `POST /api/datos/asignaciones` → `POST /api/vista/proyectos` → la fecha estimada coincide con el cálculo directo del motor sobre los mismos datos | integración (supertest o `fetch` contra el server levantado en el test) |
| H-02 | Editar una asignación y volver a pedir la vista: el resultado cambia acorde, sin necesidad de reiniciar el proceso (cache por `(hoy, cotizacionesIncluidas)` invalidada correctamente) | integración |
| H-03 | Persistencia: cerrar y reabrir la conexión a la base (simulando reinicio del server) da el mismo resultado para los mismos datos | integración |
| H-04 | Rendimiento: 50 colaboradores × 100 proyectos × horizonte de 52 semanas — medir tiempo de `calcular()` y dejar un umbral de regresión (a definir un número concreto de referencia en la primera corrida) | benchmark, no bloqueante para CI todavía |

---

## Preguntas abiertas que quedan para vos (además de las ya respondidas)

- **A-07/A-08**: ¿la eficiencia debería tener un rango válido (ej. 0 a 1, o 0 a 2), o
  cualquier número es válido a propósito?
- **F-07**: si la property test revela una divergencia real entre el validador de
  guardado y la alerta del motor, ¿querés que la trate como bug de severidad alta
  directamente, o preferís revisar el caso concreto antes de clasificarla?

## Antes de arrancar la Fase 3 necesito tu ok para

1. Agregar `fast-check` como devDependency (categoría F).
2. Agregar `@vitest/coverage-v8` como devDependency (para el reporte de Fase 4).
3. Crear `src/motor/testUtils.ts` con los builders compartidos (refactor de tests
   existentes, no toca código de producción).

⏸ Quedo esperando tu aprobación del plan (y de estos 3 puntos) antes de empezar a
escribir tests.
