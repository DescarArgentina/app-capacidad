# Análisis de Capacidad (DESCAR) — Contexto completo para retomar el trabajo

> **Qué es este archivo.** Es el traspaso completo del proyecto: reglas de trabajo con el usuario, cómo está
> armada la app, todos los requisitos, todos los cálculos, todas las validaciones, el registro de decisiones
> y de cambios, el procedimiento de pruebas y lo pendiente. Un asistente nuevo que lo lea entero tiene que poder
> continuar sin preguntar lo que ya está resuelto y sin omitir ninguna verificación.
>
> **Regla de mantenimiento (pedida por el usuario):** este archivo se actualiza en CADA cambio, decisión, hallazgo o
> pendiente nuevo (sección 16, "Registro de actualizaciones", al final). Si cambiás algo y no lo anotás acá, el
> trabajo no está terminado. Complementa, no reemplaza, a `DECISIONES.md` (registro cronológico de decisiones
> D1–D45, con el motivo de cada una) y a `docs/especificacion-original.md` (la especificación original).
>
> Última actualización: **2026-12-22** (ver sección 16).

---

## 0. Índice

1. Reglas de trabajo con el usuario (OBLIGATORIAS)
2. Qué es la app y cómo se ejecuta
3. Mapa del código
4. Modelo de datos
5. Especificación original: requisitos y estado de cumplimiento
6. Cálculos del motor (fórmulas exactas)
7. Reglas de validación (todas)
8. Pantallas y funciones
9. Informe (semanal automático y a pedido)
10. Importador de Excel
11. Registro de decisiones D1–D45 (índice)
12. Historial de cambios
13. Verificaciones obligatorias antes de dar algo por terminado
14. Trampas conocidas del entorno
15. Estado actual (datos, pruebas, servidores, respaldos)
16. Pendientes, preguntas abiertas y registro de actualizaciones

---

## 1. Reglas de trabajo con el usuario (OBLIGATORIAS)

1. **No decidir nada por cuenta propia.** Si algo no está pedido explícitamente, preguntar antes. Si algo es ambiguo o se
   está interpretando distinto de lo que el usuario dijo, consultar antes de hacerlo (regla de la especificación, sección 0 y
   24.1, y pedido textual del usuario el 2026-11-03). Ante un pedido grande: listar las dudas puntuales con un ejemplo
   numérico y esperar la respuesta. Cuando se implementa algo, dejar anotado en `DECISIONES.md` qué fue pedido por el
   usuario y qué fue supuesto del asistente ("supuesto mío, a confirmar").
2. **No modificar la base de cálculo ni la lógica del motor** salvo pedido explícito. Los cambios de cálculo hechos hasta hoy
   fueron todos pedidos y confirmados punto por punto (varias áreas, % del proyecto, tope por persona, tiempo liberado al
   día siguiente).
3. **Probar todo de punta a punta antes de dar algo por terminado**, incluidas las funciones que ya existían (no solo lo nuevo),
   y comparar contra el comportamiento anterior sobre los datos reales. El usuario ya detectó una vez un bug de filtros
   que una validación "exhaustiva" no vio: no declarar "validado" sin evidencia (ver sección 13).
4. **Idioma:** todo en español (interfaz, mensajes, documentación, respuestas). Sin la palabra "simular"/"simulación"
   (secciones 3 y 24.2 de la especificación): se dice "escenario con cotización", "vista con cotización incorporada",
   "impacto de incorporar la cotización". Excepción inevitable: el **área** se llama "Simulacion".
5. **Carpeta canónica (única donde se trabaja):**
   `E:\Proyectos\DESCAR Argentina\Gestión de la calidad\App\capacidad\capacidad` (unidad de red `\\nasdescar\E`, lenta). **Nunca**
   trabajar en `C:\_dev\capacidad` (copia vieja; el usuario pidió dejar de usarla). **No mover la app a la PC del usuario**
   (dijo: "dejalo en el server"). No duplicar la carpeta del proyecto (CLAUDE.md, regla 1).
6. **Los datos son reales y los usa un equipo.** `datos\capacidad.db` es la base de producción. Jamás probar sobre ella ni
   dejar datos de prueba. Para pruebas: bases en memoria (tests), copias descartables o una copia aislada de la app (sección 13.4).
   Antes de tocar la estructura de la base, hacer un respaldo en `datos\_respaldos\`.
7. **Git (CLAUDE.md):** trabajar en esta carpeta, ramas para cambios grandes, commits "Version N: descripción", tag
   `listo-para-deploy-AAAA-MM-DD` solo cuando quien despliega confirme. **`CLAUDE.md` manda siempre** sobre cualquier otra cosa de este archivo: si algo no coincide, se avisa y se corrige acá, nunca al revés. Commits con "Version N: descripción" seguidos, sin dejar cambios sueltos. Último commit al 2026-12-22: ver `git log`.
8. **Memoria del asistente** (`C:\Users\PC-22\.claude\projects\C---dev\memory\`): `project_carpeta_canonica_capacidad.md`,
   `feedback_preguntar_antes_de_decidir.md`, y la nota de mantenimiento de este archivo.
9. **Estilo de código:** escribir código que se lea como el que lo rodea (mismo nivel de comentarios, nombres en español).
10. **`CLAUDE.md` no se modifica ni se vuelve a versionar** (pedido del usuario, 2026-12-22). Su contenido es obligatorio y prevalece sobre este archivo. Ya está en el repositorio (commit 6d3c372); no se le hacen cambios.

---

## 2. Qué es la app y cómo se ejecuta

**Análisis de Capacidad (DESCAR Argentina):** planificación de capacidad por colaborador/área, fechas estimadas de fin de
proyectos, sobreasignación, y módulo de Cotizaciones (proyectos potenciales) para responder "si este proyecto ingresara,
¿cómo afectaría nuestra capacidad?". Reemplaza al Power BI y al Excel `Disponibilidad_Descarr.xlsx` (que **ya no existe**:
fue solo la carga inicial; el usuario confirmó que no hay ningún Excel).

- **Stack:** Node.js (v24), TypeScript, Express 5 + better-sqlite3 (backend, puerto **3001**), React 19 + Vite 7 (frontend,
  puerto **5173**, proxy `/api` → 3001), Vitest 3 (+ fast-check), zod 4, exceljs, pdfkit, @resvg/resvg-js (gráficos del informe).
- **Arranque:** `npm run dev` (concurrently: `tsx watch src/servidor/index.ts` + `vite`). El usuario usa `0-Abrir aplicacion.bat`.
  URL: http://localhost:5173. **Hoy solo se entra desde la PC donde corre** (no está expuesta a la red; el usuario planea
  dejarla en una PC y entrar desde otras de la red: pendiente, ver sección 16).
- **Variables de entorno:** `PUERTO` (API, por omisión 3001), `CAPACIDAD_SIN_PROGRAMADOR=1` (desactiva el informe automático),
  `CAPACIDAD_CARPETA_INFORMES` (carpeta de informes; si no, `carpetaInformes` de `config.json`).
- **`config.json`:** `excelOrigen` (apunta a un Excel inexistente; el importador avisa amablemente) y `carpetaInformes`
  (`E:\Proyectos\DESCAR Argentina\Gestión de la calidad\7-Planificacion de Proyectos\Capacidad\Analisis Capacidad Semanal`;
  para uso en red conviene la ruta UNC `\\nasdescar\E\...`).
- **Otros comandos:** `npm test` (= `vitest run`), `npm run typecheck`, `npm run informe` (informe de control por consola),
  `npm run verificar`, `npm run importar` (ver sección 10), `npm run build`.
- **Accesos directos (`.bat` en la raíz):** 0 abrir app, 1 ver informe, 2 verificar contra Excel, 3 reimportar Excel, 4 correr
  pruebas, 5 ver historial de versiones, 6 volver a una versión anterior; `_entorno.bat` es de uso interno.
- **Otros documentos:** `LEEME.md` (guía para el usuario; algunos números están viejos), `public/instructivo.html` (guía de uso
  dentro de la app, F2 abre su sección; hay que actualizarla con cada cambio visible), `docs/test-plan.md` y `docs/test-report.md`
  (plan de pruebas del motor, categorías A–H), `docs/especificacion-original.md` (especificación recuperada del primer mensaje).
- **Reiniciar servidores:** si la sesión se reinicia, los servidores del usuario (3001/5173) pueden quedar apagados: levantarlos
  con `npm run dev` en la carpeta canónica y verificar `http://localhost:3001/api/salud` y `http://localhost:5173`.

---

## 3. Mapa del código

```
src/motor/      Motor único de cálculo (puro, sin base de datos) y capa de vistas
  tipos.ts          Tipos del modelo (Proyecto, Cotizacion, Asignacion, Colaborador, TramoArea, …) y parámetros iniciales
  calendario.ts     Fechas ISO, semanas (lunes), días hábiles, trimestre fiscal, restarIntervalos (pausas)
  capacidad.ts      Capacidad efectiva por persona y semana (ausencias, feriados, eficiencia, factor)
  estacional.ts     Factor estacional por área/subárea y número de trimestre fiscal
  escenario.ts      Arma los ítems y asignaciones a calcular (modo real / con cotizaciones); áreas múltiples
  motor.ts          calcular(), calcularModoReal(), calcularConCotizaciones(): reparto semanal, pool, fechas, alertas
  reglas.ts         Validaciones de guardado de asignaciones (7.1 / 7.2, topes, baja, área representada)
  vistas.ts         Capa de agregación que leen TODAS las pantallas (semanal, trimestral, detalle, Gantt, cotizaciones)
src/servidor/   API Express + persistencia
  index.ts          Endpoints (/api/vista/*, /api/datos/*, /api/informe/exportar, /api/auditoria, /api/usuarios, /api/salud)
  crud.ts           Todas las altas/ediciones/bajas con validación y auditoría
  db.ts             Conexión SQLite, migraciones idempotentes, siembra de parámetros, registrarAuditoria
  esquema.sql       Esquema de la base (solo corre en bases nuevas; las existentes migran por db.ts)
  repositorio.ts    Lee la base y arma DatosModelo para el motor
  areasMultiples.ts Proyectos/cotizaciones con varias áreas (tablas proyecto_area / cotizacion_area)
  informeSemanal.ts Arma el informe (secciones, gráficos, foto y comparación); informeFormatos.ts (PDF/Excel);
  informeGraficos.ts (SVG→PNG); programadorInforme.ts (lunes 8:30); informe.ts (CLI de control)
  importarAusencias.ts  Importación de ausencias y horas extra desde un Excel (plantilla, vista previa y confirmación; ver 10.1). En la web: `datos/ImportadorAusencias.tsx`
src/importador/ Importador del Excel (planilla.ts, importador.ts, aplicar.ts, verificar.ts, cli.ts)
src/web/        Interfaz React (App.tsx, Vista*.tsx, datos/Panel*.tsx, api.ts, formato.ts, estilos.css)
datos/          Base real (capacidad.db) y respaldos (_respaldos/). NO se versiona en git.
docs/ public/ DECISIONES.md LEEME.md CLAUDE.md CONTEXTO-COMPLETO.md
```

**Tests** (`src/**/*.test.ts`, Vitest; suite completa ≈ 750+ pruebas, ~45 s, en verde al cierre de la última corrida):
motor (`calendario`, `capacidad`, `estacional`, `motor`, `reglas`, `vistas`, `vistasCotizaciones`, `categoriaA…G` = plan de
pruebas A–H, `variasAreas`, `variasAreasVistas`, `topeProyecto`, `validacionRequisitos`), servidor (`cotizaciones`,
`variasAreas`, `topeProyecto`, `correcciones`, `informe`, `validacionRequisitos`, `validacionDatos`, `categoriaE/H`), importador
(`validacionRequisitos`), web (`formato`). Convención: `it.fails(...)` marca un HALLAZGO documentado (el sistema hoy hace algo
distinto del requisito); al corregirlo se pasa a `it(...)` con "(CORREGIDO)" en el nombre. Las pruebas de `informe.test.ts` generan
PDFs reales y son lentas: su `describe` tiene `timeout: 60_000`.

---

## 4. Modelo de datos (SQLite)

Tablas (ver `esquema.sql` y `db.ts`; todas las entidades llevan `creado_por/creado_en/modificado_por/modificado_en`):

| Tabla | Contenido y notas |
|---|---|
| `usuario` | Selector de usuario sin contraseña (header `x-usuario-id`); sin usuario válido se atribuye a "sistema" |
| `auditoria` | `entidad, entidad_id, accion (alta/edicion/baja/importacion/conversion), usuario_id, fecha, detalle`. Una edición sin cambios reales no se registra |
| `area`, `subarea` | Maestros (nombre único). Área y subárea son columnas separadas (sección 5) |
| `colaborador` | nombre único (sin distinguir mayúsculas/tildes), `area_id`, `subarea_id?`, `horas_por_semana`, `fecha_alta`, `fecha_baja?` (baja lógica, nunca se borra) |
| `cliente` | ABM propio (migró desde texto libre); alta/baja; nombre único |
| `ausencia` + `ausencia_detalle` + `tipo_ausencia` | Una ausencia por persona y semana (lunes) con horas por tipo y `horas_extra` |
| `excepcion_semanal` | Feriados/excepciones: fecha (lunes a viernes), horas a descontar (>0), motivo; aplican a todos los activos |
| `proyecto` | `nombre` único, `numero_presupuesto?`, `cliente_id?`, `area_id`, `subarea_id?`, `horas_totales` (= **horas presupuestadas**, fijas), `fecha_inicio`, `fecha_deadline?`, `fecha_fin_real?`, `peso_prioridad?`, `porcentaje_avance?` (0–100), `horas_consumidas?`, `porcentaje_facturacion?`, observaciones |
| `proyecto_pausa` | Historial de pausas (`fecha_desde`, `fecha_hasta` NULL = activa) |
| `proyecto_area` / `cotizacion_area` | Solo existen filas cuando el proyecto/cotización tiene ≥ 2 áreas (horas por área; el proyecto guarda también avance/consumidas por área). `ON DELETE CASCADE` |
| `estado_cotizacion`, `cotizacion` | Estados: `Activo`, `Inactivo`, `Proyecto en curso`. `id_hubspot` (solo dígitos, **único** parcial), `fecha_cotizada` (solo registro), `proyecto_convertido_id?`, horas totales, fechas, prioridad |
| `asignacion` | Una sola tabla para confirmadas (`proyecto_id`) y potenciales (`cotizacion_id`): `fecha_desde`, `fecha_hasta?`, `modo` ('porcentaje'/'horas'), `peso_dedicacion` (0–1, NULL = exclusiva), `horas_asignadas`, `fecha_derivada`, `porcentaje_sobre` ('persona'/'proyecto', legado D41), `tope_porcentaje_proyecto` (0–1), `tope_horas_proyecto`, `formato_nuevo` (0 = pendiente de actualizar), `area_representada_id?`, `subarea_representada_id?` |
| `parametro` | `eficiencia_base`, `jornada_estandar_semanal`, `objetivo_ocupacion` (fracción 0 a 1; reemplaza a los dos objetivos en horas, D55; el `horizonte_semanas` se quitó en D54) |
| `informe_semanal` | `lunes`, `generado_en`, `archivos`, `foto` (JSON para comparar la semana siguiente) |

**Migraciones:** aditivas e idempotentes en `db.ts` (`migrarColumnasNuevas`, `migrarEstadosDeCotizacion`, `migrarClientesDeTextoLibre`); se
ejecutan al abrir la base (también al reiniciar el servidor). `agregarColumnaSiFalta` permite CHECK. Columnas huérfanas que se dejaron a
propósito: `proyecto.cliente`, `cotizacion.cliente`, `cotizacion.probabilidad_ingreso` (D33), `proyecto.horas_presupuestadas`
(NULL). Sin `PRAGMA user_version` (las migraciones se detectan por columnas). Probado: abrir dos veces una copia de cada respaldo
no pierde ni cambia filas de negocio; los estados viejos de cotización se mapean (Borrador/En análisis/Cotizada/Probable/Aprobada → Activo;
Rechazada/Cancelada → Inactivo [supuesto a confirmar]; convertida → Proyecto en curso).

---

## 5. Especificación original: requisitos y estado de cumplimiento

Fuente: `docs/especificacion-original.md` (24 secciones). Las decisiones posteriores (D1–D45) **prevalecen** sobre ella cuando difieren.
Estado según la validación completa del 2026-11-05 (tres revisiones independientes + pruebas automáticas).

| Sec. | Requisito (resumen) | Estado |
|---|---|---|
| 0, 24.1, 24.7 | No decidir por cuenta propia; registrar decisiones | Cumplido (DECISIONES.md); reglas implementadas sin documentar se agregaron en D45 |
| 1 | Cotización con campos de proyecto, recursos opcionales, prioridad, observaciones, estado | Cumplido (probabilidad de ingreso retirada por pedido, D33) |
| 2 | El módulo responde capacidad/recursos sobrecargados/fecha/impacto | Cumplido (motor y pestaña Cotizaciones) |
| 3 | Cotizaciones nunca escriben en el modelo real; pestaña separada; sin "simular" | Cumplido (prueba de congelamiento de base y guardia de terminología) |
| 4, 24.3 | Motor único; modo real == modo con cotización sin cotizaciones, número por número | Cumplido (`motor.test.ts`, también con varias áreas, topes y horas) |
| 5 | Área/subárea separadas; asignación con vigencia; varias asignaciones al mismo proyecto; capacidad por suma de horas | Cumplido |
| 6 | Dedicación en % u horas, siempre contra capacidad real de cada semana; peso relativo | Cumplido (Juan 70+70 → 50/50; 50 % de 40 h y 30 h = 20 h y 15 h) |
| 7.1 | Sobreasignación confirmada: rechazar con mensaje (capacidad libre y exceso) | Cumplido (se mide **por semana**, decisión del usuario) |
| 7.2 | En cotizaciones se muestra, sin recortar, con alerta visual | **Cambiado por el usuario (2026-11-05): una asignación a una cotización que sobreasigne a alguien también se RECHAZA al guardar** (antes solo avisaba), y el motor ya no oculta una sobreasignación al redistribuir (D18). La alerta en pantalla de la pestaña Cotizaciones se retiró (ver 8) |
| 8, 8.1 | Directas primero; pool por prioridad; redistribución del sobrante; varias personas en un proyecto no es sobreasignación | Cumplido |
| 9 | Factor estacional calculado, auditable | Cumplido (tabla con n, horas base y netas, primera/última semana, por subárea; en Resumen trimestral y en Detalle por proyecto) |
| 10 | Fechas al día exacto (inicio, fin, deadline) | Cumplido; horas faltantes al deadline corregidas (D45) |
| 11 | Impacto de una cotización en fechas de proyectos reales | Cumplido |
| 12 | Impacto por colaborador real vs proyectada (exacto) | Cálculo disponible (`impactoPorColaborador` en `vistas.ts`, con tests) pero **retirado de pantalla por pedido del usuario (2026-11-05)** |
| 13 | Conversión: copia exacta, conserva cotización, rechaza todo si hay sobreasignación | Cumplido (la validación se agregó el 2026-11-05) |
| 14 | Selección interactiva de cotizaciones | Cumplido (solo las Activas) |
| 15 | Estados configurables y probabilidad | **Superado por D33/D37** (3 estados fijos; sin probabilidad) |
| 16, 20.3 | Dashboard de cotizaciones completo | Pestaña como siempre (pedido del usuario 2026-11-05): lista con casillas, 3 tarjetas, gráfico de capacidad real vs. con cotizaciones, impacto en proyectos reales; más ID HubSpot y Fecha cotizada. Alertas, impacto por colaborador/área, tarjetas extra y horas faltantes se retiraron de pantalla (siguen calculables) |
| 17 | Cotización sin recursos analizada con el pool | Cumplido |
| 18 | Alternativas de asignación (arquitectura lo permite) | Cumplido (probado comparando 3 combinaciones) |
| 19 | Transparencia: nada se oculta ni corrige | Cumplido en motor |
| 20.1–20.5 | Tablero (semanal, detalle, cotizaciones, Gantt por colaborador, trimestral), marcador de semana actual | Cumplido; el Gantt no integra la cotización (D29, a confirmar si se quiere) |
| 21 | Panel de carga y edición de todas las entidades con validación al guardar | Cumplido (ver sección 7) |
| 22 | Importación Excel con vista previa de Área/Subárea, resumen y problemas, actualizar/omitir | Cumplido; las fallas encontradas se corrigieron el 2026-11-05 (sección 10) |
| 23 | Persistencia lista para login y auditoría | Cumplido (auditoría completa; el rastro faltante de borrados en cascada, reversión de conversión, pausas y altas de ausencia se corrigió el 2026-11-05) |
| 24 | Checklist | 24.2 y 24.3 OK; 24.5: ninguna vista calcula por su cuenta (salvo estimaciones orientativas en pantalla, ver 16); 24.6: panel e importador con mismas reglas (corregido el 2026-11-05) |

---

## 6. Cálculos del motor (fórmulas exactas)

El motor es una función pura (`calcular(datos, escenario, {hoy, horizonteSemanas?})` (sin `horizonteSemanas` el horizonte es automático, D54)); trabaja en **semanas (lunes)** y la primera y
última semana de cada ítem/asignación se **prorratean por días hábiles reales** (lunes a viernes, 9 h/día = 45 h/semana nominal, D5/D6).

### 6.1 Capacidad efectiva (D7, D14, D15, D17)
```
capacidad(persona, semana) = ( horas_base − ausencias(vac+enf+est+otros) − feriado_escalado + horas_extra ) × eficiencia_base × factor_estacional*
horas_base            = horas_por_semana × (días hábiles activos de la semana / 5)      (altas/bajas parciales)
feriado_escalado      = horas_a_descontar × (horas_por_semana / 45) × fracción_vigente   (D14)
eficiencia_base       = parámetro global (0,8 en la base real; D17): se aplica a TODAS las semanas, pasadas y futuras
factor_estacional*    = solo semanas FUTURAS que todavía no tienen ausencias/excepciones cargadas para esa persona (D15)
```
Semanas pasadas: siempre datos reales, sin factor. Los descuentos se aplican sobre horas, nunca sobre porcentajes.

### 6.2 Factor estacional (D8)
Por **área/subárea y número de trimestre fiscal** (todos los T1 juntos, etc.): `factor = horas efectivamente disponibles (netas de licencias,
ausencias, feriados y horas extra) / horas base teóricas` de las semanas ya transcurridas de ese trimestre. **Sin ponderar por historia**
(revisión 1); con 0 semanas de historia vale 1,00. **Trimestre fiscal** (revisión 2): T1 = set-oct-nov, T2 = dic-ene-feb, T3 = mar-abr-may,
T4 = jun-jul-ago; el año fiscal se nombra por el año en que termina (agosto). Es auditable: por área/subárea y trimestre se ve factor,
`n` y horas históricas.

### 6.3 Ítems del motor
- **Ítem** = proyecto o cotización; un proyecto/cotización con **varias áreas** es un ítem por **área (o subárea)**, id `${proyectoId}#${tramoId}`,
  cada uno con su pool, y todos comparten fechas/prioridad/pausas. Un proyecto de una sola área no cambia (comparado: 35 bloques idénticos sobre datos reales).
- **Horas del ítem (`horasTotales` del motor)** = `horasFinalesEstimadas ?? horasPresupuestadas`, con
  `horasFinalesEstimadas = horasConsumidas × 100 / %avance` (si faltan datos o %avance ≤ 0, no hay estimación) — D31. En multiárea, **por área**; las del proyecto
  son la suma. `horasTotalesProyecto` = suma de áreas (se usa para las partes del proyecto).
- **Ventana activa:** `[fecha_inicio, fecha_fin_real]` menos las pausas (D20, D32). Pausado = como cerrado sin perder las horas pendientes; pausar borra la fecha límite.
  Proyecto terminado: consume solo dentro de la ventana, hasta sus horas; las no usadas no se consumen.
- **Cotizaciones** entran al escenario solo si están tildadas, compiten por el pool con su peso de prioridad igual que un proyecto (D29).

### 6.4 Reparto semanal (orden exacto en `motor.ts`)
1. **Paso 1 – asignaciones directas, día por día.** Para cada persona y día activo, las asignaciones vigentes (con el ítem aún con horas pendientes **y**
   la persona sin haber llegado a su tope) se reparten así (D18):
   - Con peso explícito reservan esa fracción; las **sin peso** (exclusivas) se reparten en partes iguales `(1 − Σ pesos explícitos)`; si `Σ > 1` el reparto es proporcional
     `horas_i = horas_día × peso_i / max(1, Σ)` (solo posible en cotizaciones; el exceso se informa como alerta, nunca se recorta en silencio).
   - **D65 (2026-12-23) reemplaza el reescalado de D18:** cuando una asignación con peso concluye (agotó horas, cerró o llegó a su tope), las demás con peso **conservan su porcentaje**
     (ya no se reparte su parte entre ellas). Lo liberado lo usan las **sin peso**, en partes iguales; si no hay ninguna, va al pool del área. (Lo que dicen más abajo las notas
     de D18 / sección 19 sobre el factor de redistribución quedó sin efecto.)
   - Lo no reservado alimenta el **pool del área/subárea de la persona** (D12: una asignación a otro área descuenta del pool del área de la persona).
2. **Paso 2 – consumo** de las horas directas acotadas a lo que falta del ítem; se anota lo **ofrecido** (para la fecha de fin).
3. **Paso 2b – cierre por persona:** lo que el ítem no necesitó (`horasNoConsumidas`, porque terminó a mitad de semana) **vuelve al pool del área de la persona desde el día siguiente, en la
   misma semana** (D45, decisión del usuario). Se actualiza lo aportado por cada asignación con tope.
4. **Paso 3 – pool en dos etapas (sección 8), DÍA POR DÍA (corregido el 2026-11-11, H-POOL):** cada persona deja sus horas libres día a día y un ítem solo comparte las de los días en que está **activo** (arranca, cierra o se pausa a mitad de semana: no consume días en que no estaba activo); los días en que ningún ítem de la subárea puede recibir pasan al pool del área; con todos los ítems activos los 5 días el resultado es el de siempre. Cada **subárea** reparte su capacidad libre entre los ítems de esa subárea **sin asignación directa activa** esa semana,
   proporcional al **peso de prioridad** (vacío o 0 = 1, D11; 0 explícito avisa); si un ítem cubre sus horas antes, el sobrante se **redistribuye** entre los demás. Lo que sobra de las subáreas
   más la capacidad de personas sin subárea se reparte igual entre los ítems del **área** sin subárea.
5. **Paso 4 – registro semanal y fecha exacta de fin:** `fin = día de corte` por **proporción** `faltaban_al_empezar / ofrecido` de la última semana (se divide por lo ofrecido, no lo consumido;
   `ceil(proporción × días activos)`). **Si el aporte de esa semana NO es parejo en los días del ítem** (asignación o baja a mitad de semana), el fin es el **primer día en que lo ofrecido acumulado cubre lo que faltaba** (`diaDeFinEnSemana`, corregido el 2026-11-11, H-FIN). "Ofrecido" es la cuota de la **última** ronda de redistribución, no la suma de todas (H-OFRECIDO). `horasFaltantesParaDeadline` suma lo que la capacidad ofrecía cada día hasta el límite (H-FALTANTES). Deadline medido **al día**.
6. **Paso 5 – agregado semanal** (capacidad total, horas de proyectos, de cotizaciones, ocupadas, libres = max(0, capacidad − ocupadas)).

### 6.5 Conversión de la dedicación (sección 6, D18, D41–D44)
- **% de la persona:** el peso (0–1) es sobre SU capacidad y es relativo cuando hay varias asignaciones.
- **Horas:** `peso = horas / capacidad efectiva real de la persona en el rango de vigencia` (suma día hábil por día hábil, con ausencias de cada semana). Si no hay capacidad: aviso y peso 0.
- **% del proyecto (legado D41, sin dedicación):** horas = `% × horasTotalesProyecto` y de ahí como horas.
- **Parte del proyecto (tope, D43/D44):** `topeHoras = horas fijas ?? % × horasTotalesProyecto`. La persona aporta a su ritmo (su dedicación o exclusiva) hasta acumular `topeHoras`
  (cuenta lo realmente aportado, corregido por el prorrateo del ítem); al llegar deja de aportar, se corta **día por día** (puede cerrarse a mitad de semana), el exceso va al pool y su peso se
  redistribuye como en 6.4.1. Ejemplo del usuario: 8 h/día, 50 % (4 h/día), proyecto de 800 h con parte del 50 % (400 h) → 100 días y el fin sale de ese ritmo.
- **Área que representa:** en un proyecto con varias áreas la asignación aporta al área elegida (por omisión la de la persona; si no es de ninguna, es obligatoria elegir).
  `resolutorDeItemId`: área representada exacta, luego solo área, luego el primer tramo.

### 6.6 Sobreasignación
- **La redistribución D18 no oculta una sobreasignación (corregido el 2026-11-05):** cuando una asignación con peso explícito concluye, su parte se reparte entre las que siguen activas **solo hacia arriba** (`factor = 1 / Σ` únicamente si `Σ < 1`); si las que quedan ya suman 1 o más, no se achican: la sobreasignación sigue visible (ej.: vieja 0,1 agotada + real 0,8 + cotización 0,4 → 130 % mientras la vieja está activa y 120 % después, ya no 100 %). Sobre los datos reales no movió nada.
- **Motor (`demanda` de la semana):** `Σ pesos explícitos + remanente a sin-peso`, promediada sobre los días activos; `> 1` genera `alertasSobreasignacion` (persona, semana, %, exceso, ítems que compiten).
- **Validación al guardar (`reglas.ts`, DECISIÓN DEL USUARIO: período = SEMANA):** para cada semana de la vigencia, suma de pesos de la persona en sus otras asignaciones (recortadas por la fecha de fin real
  del proyecto) + la propuesta; horas se convierten con la capacidad del rango completo; `> 100 %` → en proyecto **rechaza** (con mensaje: % total, exceso en puntos y horas, capacidad libre real, semanas afectadas);
  en cotización **también rechaza** (decisión del usuario, 2026-11-05; antes solo avisaba por 7.2). Se evalúa siempre por persona, nunca por proyecto (8.1).

### 6.7 Vistas y KPIs (`vistas.ts`, lo único que leen las pantallas)
- `horasLibres = max(0, capacidad − ocupadas)`; `horasPorVender = max(0, capacidadTotal − ocupadas)`; `% ocupación = ocupadas / capacidad × 100`.
- **Objetivo de ocupación (D55, reemplaza a D22):** un porcentaje (80 % de entrada) de la capacidad **base** (`horasBase`, sin descuentos) de las personas que pasan el filtro de Área/Subárea, por semana y por trimestre (mismo porcentaje); la suma de las áreas da el total; filtros por
  estado/proyecto no recortan personas y no lo cambian. Antes eran 680 h/semana y 11.500 h/trimestre fijos; hoy 80 % ≈ 1.300 h/semana en la base real.
- **Atribución al filtrar por área (D23):** las horas ocupadas se cuentan según **quién las aportó** (no el área del proyecto): `libres = capacidad − ocupadas` cierra exacto y la suma de áreas reconstruye el total.
- **Detalle por proyecto (20.2):** horas, fechas, `fechaFinEstimada`, `cumpleDeadline`, `semanasAtraso = ceil(días de atraso / 7)`, `horasFaltantesParaDeadline = horas − hechas hasta el deadline`
  (hechas = lo que la capacidad ofrecía por día hasta esa fecha, tope lo asignado; 0 si cumple), estado (en curso / terminado / cotización) + indicador de pausa.
  **Eficiencia = horas presupuestadas / horas finales estimadas × 100.** Multiárea: sin filtro una fila con áreas sumadas (presupuestadas, consumidas, estimadas = suma de las de cada área; % avance = promedio
  ponderado por presupuesto de cada área, un área sin avance cuenta 0 %; cumple si cumplen todas; fin = la última); con un área filtrada, solo su parte. Fila Total con "(N proyectos)" o "(N de T proyectos)".
- **Resumen trimestral (20.5):** agrupa por trimestre fiscal; **semanas** del trimestre que entraron (para no confundir un trimestre recortado con una caída real).
- **Gantt (20.4):** barras por asignación coloreadas por estado (en curso / atrasado / en plazo / terminado), marcador de hoy, tramo pausado rayado (D34), "Cubiertos por el pool" (D36). Scroll centrado en la semana actual (D28).
- **Impacto de cotizaciones (11):** `impactoEnProyectosReales` compara la fecha de fin real-vs-con cotización por proyecto.

---

## 7. Reglas de validación (todas)

Se aplican en el servidor (`crud.ts`/`reglas.ts`, rechazo con `ErrorDeValidacion`, HTTP **422** con el mensaje en `error`; petición mal formada (JSON roto, fecha inválida en un filtro) **400**; cuerpo de más de 5 MB **413**; conflicto de versión **409**) y, cuando corresponde, también en pantalla. Panel e importador deben aplicar las mismas (24.6).

**Generales:** fechas con selector de calendario; `Fecha desde ≤ Fecha hasta`; horas no negativas ni cero cuando son obligatorias; desplegables (no texto libre) para persona, área, subárea, proyecto, cliente;
acciones destructivas piden confirmación; listados filtrables/ordenables/con búsqueda; control de versión optimista (`modificadoEn`) en colaboradores, clientes, ausencias, excepciones, proyectos, asignaciones, cotizaciones y parámetros.

| Entidad | Reglas |
|---|---|
| Colaborador | nombre obligatorio y único (sin distinguir mayúsculas/tildes/espacios); área existente; subárea de esa área; horas/semana > 0; baja ≥ alta; baja lógica con confirmación, reactivable; nunca se borra |
| Área / subárea | nombre único; no se borra si está en uso |
| Cliente | nombre obligatorio y único (igual criterio); baja lógica |
| Ausencia | una por persona y semana; horas por tipo ≥ 0; **debe tener al menos una hora (de algún tipo o extra)**; alta en lote para varias personas (omite con motivo a las que no se puedan) |
| Feriado/excepción | fecha lunes–viernes (no sábado/domingo), horas a descontar > 0; aplica a todos los activos |
| Proyecto | nombre obligatorio y único; área/subárea existentes; horas > 0; límite ≥ inicio; fin real ≥ inicio; con varias áreas las horas suman exactamente el total (en horas o %) y no se puede sacar un área que alguna asignación representa; pausar/reanudar/cerrar con reglas D32 (no se pausa cerrado, no se cierra pausado, no se reanuda antes de la pausa); no se borra con asignaciones |
| Cotización | como proyecto; estado: Activo/Inactivo (Proyecto en curso lo pone solo la conversión); **ID HubSpot** solo dígitos, único (aviso en vivo); fecha cotizada solo registro; una convertida no se edita ni se borra; no se convierte si ya hay un proyecto con ese nombre |
| Asignación | colaborador/destino existentes (uno solo: proyecto o cotización); % 0–100 (0 en una existente = confirmar borrado); horas > 0; **parte del proyecto**: % (>0 y ≤ 100) **o** horas (>0), no las dos; la suma de partes (en % o horas) de todas las personas **≤ 100 % de las horas del proyecto, y bloquea también en cotizaciones** (decisión del usuario); con dedicación en horas más parte en horas cuenta la menor; **sobreasignación 7.1** (por semana; **también bloquea en cotizaciones**); **baja del colaborador**: no puede empezar después de la baja ni terminar después (si tiene baja cargada la Fecha hasta es obligatoria); área representada válida; fecha desde vacía = inicio del destino y queda "derivada"; confirmación si la cobertura de la dedicación del destino queda < 100 % (el resto lo cubre el pool) y bloqueo si pasa del 100 % (en pantalla); **aviso (no bloquea, "Guardar igual") si las fechas no corresponden con las del proyecto**: desde o hasta anteriores al inicio, o pasada la fecha límite (D58, solo proyectos) |
| Parámetros | `eficiencia_base` > 0 y ≤ 100 % (se tipea como 80 o 80 %; el sistema la guarda como fracción 0,8 y la API sigue siendo fracción, 0 < valor ≤ 1; la conversión es solo de pantalla); `jornada_estandar_semanal` > 0; `objetivo_ocupacion` de 0 a 100 % (fracción 0 a 1) |
| Conversión | cada asignación copiada se valida como si se cargara a mano sobre el proyecto; si alguna falla se rechaza TODO sin crear nada y el mensaje dice a quién y por qué; reversión bloqueada si el proyecto se movió (cerrado, con seguimiento, con pausa o asignaciones distintas) |
| Colaborador asignado | los de baja futura siguen disponibles para asignar hasta esa fecha |

**Asignaciones "pendientes de actualizar":** `formato_nuevo = 0` (todas las anteriores y las importadas). Se muestran con "⚠ Actualizar" (junto al colaborador, en la dedicación, y en las listas relacionadas) y con el filtro
"Solo pendientes de actualizar". Se apagan al guardar desde el formulario principal (Editar); la edición en línea y el "deshacer" conservan el estado. Las creadas con el atajo "Colaboradores" del alta de proyecto nacen actualizadas.

---

## 8. Pantallas y funciones

- **Ingreso:** selector de usuario ("Agregar nuevo usuario"), sin contraseña. Deshacer (Ctrl+Z) de ediciones; F2 abre la guía en su sección; botón de ayuda.
- **Tablero:** Resumen semanal (gráfico de barras apiladas o líneas, línea de objetivo, marcador de semana actual, KPIs que se recalculan con los filtros Área/Subárea/período/estado/N° presupuesto/proyecto/cliente), Detalle por proyecto
  (edición con doble click de % avance y horas consumidas; sin filtro de área edita el proyecto entero con aviso), Resumen trimestral (objetivo editable con doble click) y tabla del factor estacional.
- **Cotizaciones:** lista las Activas con casillas; recalcula todo con el motor al tildar; impacto en fechas de proyectos reales; cumple/no cumple fecha; selección local (no afecta otras pestañas, D29); conversión a proyecto / reversión.
  **Aspecto (pedido del usuario, 2026-11-05):** como siempre — Filtros (Área, Subárea, Período desde/hasta), lista de cotizaciones (columnas: casilla, Cotización con el cliente debajo, **ID HubSpot**, Área, Horas potenciales, **Fecha cotizada** [solo registro],
  Inicio estimado, Fecha límite, Fecha estimada de fin, Cumple, y los botones Editar / Convertir a proyecto / Borrar; **sin columna Estado**), 3 tarjetas (Cotizaciones incorporadas, Horas potenciales incorporadas, Cotizaciones incorporadas en riesgo), gráfico "Capacidad real vs. con las cotizaciones incorporadas"
  (barras apiladas: Proyectos reales / Cotizaciones incorporadas / Libres, con fechas dd/mm/aaaa) e "Impacto en proyectos reales". **No se muestran** las alertas de sobreasignación por persona, el impacto por colaborador ni por área, las tarjetas extra de 20.3 ni la columna de horas faltantes (se implementaron el 2026-11-05 y el usuario pidió sacarlas).
  `VistaCotizaciones.tsx` conserva el recorte; las funciones puras de `vistas.ts` (`alertasPorColaborador`, `impactoPorColaborador`, `impactoPorArea`, `deficitDeCotizaciones`, `avisosNuevos`) y sus tests siguen, y el endpoint `/api/vista/cotizaciones` todavía las devuelve.
- **Colaboradores:** Gantt por persona (D28, D34, D36).
- **Datos** (orden de subpestañas: Proyectos [por omisión], Asignaciones, Cotizaciones, Clientes, Ajustes de horas, Feriados, Colaboradores, Parametros): alta/edición/baja de cada entidad. **Ajustes de horas** (ausencias y horas extra) tiene además el panel **"Importar ausencias y horas extra desde Excel"** (ver 10.1). **Parámetros:** la eficiencia base se escribe y se ve como **porcentaje** ("80", "80%" o "80 %"; se guarda como 0,8).
  Asignaciones: modos **Persona → Proyecto** (dedicación en % u horas, vacía = exclusiva) y **Proyecto → Persona** (parte del proyecto en % u horas), ambos a la vez; texto en vivo "Le tocan X h de las Y h…"; "Área que representa" (solo con varias áreas);
  cartel "Asignación cargada: X → Y" que se borra a los 5 s; "Guardado: …" en la edición en línea; listas relacionadas editables; grupos "Otras personas en este proyecto" y "Otros proyectos de esta persona".
  Proyectos: varias áreas (editor de áreas), seguimiento, pausas, cierre, atajo para asignar varios colaboradores a la vez (dedicación vacía). Cotizaciones: historial completo con filtro por estado y buscador.
- **Auditoría:** lista de cambios con filtros y el panel **Exportar informe** (PDF o Excel).

---

## 9. Informe (semanal automático y a pedido)

- **Formatos:** PDF y Excel (el Word se quitó por pedido; se eliminó la dependencia `docx`). Desde D62 ambos usan las plantillas de DESCAR (`src/servidor/plantillas/`): Excel sobre la plantilla real, PDF A4 vertical imitando la de Word. Dependencias: `pdfkit`, `exceljs`, `@resvg/resvg-js`.
- **Automático:** lunes 8:30, PDF + Excel en `carpetaInformes` (`Analisis Capacidad Semanal_AAAA-MM-DD`, fecha de generación); si el servidor estaba apagado, al arrancar genera el de la semana debida sin avisar; si no puede escribir, no registra la semana y reintenta a los 10 min; sin carpeta configurada no hace nada. A pedido (botón en Auditoría) compara contra el último informe guardado **sin guardar**.
- **Contenido:** cambios significativos; Tablero (resumen semanal, detalle por proyecto, resumen trimestral, **ocupación por área y mes**); Datos (proyectos, asignaciones —con parte del proyecto—, cotizaciones, colaboradores); hoja/sección de gráficos.
- **Cambios significativos** (umbrales en `informeSemanal.ts`; el cambio de horas ±50 h se **desestimó** el 2026-11-05): eficiencia ±10 puntos; fecha estimada de fin ±14 días (o pasar a/desde "no llega"); ocupación de un área ±10 puntos; proyectos nuevos, pausados o terminados.
- **Gráficos** (SVG→PNG): horas ocupadas y libres por semana de toda la empresa **y uno por cada área**; por trimestre; **ocupación por área del trimestre fiscal en curso, por mes y total** (la semana cuenta en el mes de su lunes); eficiencia por proyecto en **barras verticales** (los 15 más bajos, con línea de 100 %).
- Excel recorta los nombres de hoja a 31 caracteres (la hoja se llama "Tablero - Ocupacion area y mes").

---

## 10. Importador de Excel

Mecanismo secundario (sección 22): carga inicial desde `Disponibilidad_Descarr.xlsx` (hojas Colaboradores, Ausencias, Excepciones_Semanales, Proyectos, Proyectos_Cotizacion, Asignaciones_Proyecto, Parametros;
encabezados en la fila 4, Parametros en la 3). **No hay ningún Excel hoy** y el usuario no lo necesita a diario: no es parte del uso normal. Comandos: `npm run importar` (analiza, no escribe), `-- --confirmar`, `-- --modo omitir|actualizar|reemplazar`, `-- --base <ruta>`.
Comportamientos: separación Área/Subárea propuesta y mostrada antes de confirmar; resumen por hoja y lista de problemas; claves naturales; asignaciones importadas quedan pendientes de actualizar.
**Corregido el 2026-11-05** (hallazgos de la validación; pruebas en `src/importador/validacionRequisitos.test.ts`, 69 pruebas):
- Fechas imposibles (`99/99/2026`, `31/02/2026`, `29/02/2027`) son un problema de la fila (hoja, fila, campo) y no entran; ya no abortan el análisis. Una fila vacía en medio de una hoja no hace perder filas (`rowCount`; también columnas vacías).
- **`actualizar`** actualiza de verdad asignaciones y cotizaciones por clave natural y el resumen informa creadas/actualizadas/omitidas con exactitud; deja auditoría (`accion: 'importacion'`) de proyectos, excepciones, parámetros, asignaciones, cotizaciones y de áreas/subáreas creadas.
  Una asignación actualizada queda en modo porcentaje con topes en NULL, `porcentaje_sobre='persona'` y `formato_nuevo=0` (pendiente). Una cotización actualizada no cambia de estado (el Excel no lo trae).
- **`reemplazar`** hace antes un **respaldo** (`VACUUM INTO` en `datos_respaldoscapacidad_antes-de-reemplazar_AAAAMMDD_HHMMSS.db`; si falla no borra nada; con base en memoria no hay respaldo), **conserva** auditoría y clientes y los parámetros editados por usuarios (borra y recarga solo los de fábrica/importación) y ya no falla con proyectos pausados (`vaciarDatosImportables` en `aplicar.ts`).
  Los proyectos reimportados quedan sin cliente (el Excel no lo trae): el vínculo proyecto-cliente se pierde (pregunta abierta, ver 16.2).
- **Paridad con el panel (24.6):** feriados con 0 horas o en sábado/domingo se rechazan; una asignación de alguien con baja debe terminar ese día o antes; las reglas de asignación (sobreasignación 7.1 incluso con deadline anterior al `Fecha_Desde`, topes, baja) se validan llamando a `validarAsignacion` de `reglas.ts` (`validarAsignaciones.ts`),
  en el análisis sobre una base en memoria y al aplicar dentro de la transacción contra todo lo existente (si algo falla se deshace todo); rangos de parámetros con `validarRangoDeParametro` (ahora en `reglas.ts`).
- Sin Excel configurado o inexistente, `npm run importar`/`verificar` y los `.bat` muestran un mensaje amable y salen con código 1 sin stack trace (`rutaDelExcel.ts`).

---

### 10.1 Importador de ausencias y horas extra desde la pantalla (agregado el 2026-11-05, a pedido del usuario)

**Dónde:** Datos → Ajustes de horas → panel "Importar ausencias y horas extra desde Excel" (botones **Descargar plantilla de Excel** e **Importar desde Excel**). Endpoints: `GET /api/datos/ausencias/plantilla`, `POST /api/datos/ausencias/importar/analizar` (cuerpo = el .xlsx, `application/octet-stream`, no escribe), `POST /api/datos/ausencias/importar/confirmar` (JSON con las decisiones). Código: `src/servidor/importarAusencias.ts` (+ `importarAusencias.test.ts`, 21 pruebas) y `src/web/datos/ImportadorAusencias.tsx`.

**Formato exacto del Excel** (una hoja llamada "Ausencias", o la primera hoja del archivo; encabezados en la **fila 1**, datos desde la fila 2; la plantilla descargable lo trae armado y una hoja "Instrucciones"):

| Fecha | Nombre_Persona | Horas_Vacaciones | Horas_Enfermedad | Horas_Estudio | Horas_Otros | Horas_Extra_Semana |
|---|---|---|---|---|---|---|
| 03/03/2026 | Juan Pérez | 16 | | | | 4 |

- **Fecha:** cualquier día de la semana (dd/mm/aaaa, aaaa-mm-dd o fecha de Excel); se ancla al lunes de esa semana.
- **Nombre_Persona:** el nombre del colaborador como figura en la aplicación (no distingue mayúsculas, tildes ni espacios de más; si no existe, la fila se marca con error).
- **Horas_<Tipo>:** una columna por tipo de ausencia existente (las columnas de la plantilla salen de `tipo_ausencia`; hoy Vacaciones, Enfermedad, Estudio, Otros). Una columna `Horas_` de un tipo desconocido es un problema del archivo. Vacía = 0.
- **Horas_Extra_Semana:** horas extra de esa semana. Vacía = 0.
- Una fila = una persona en una semana; al menos una hora (de algún tipo o extra); horas numéricas y no negativas; el orden de las columnas no importa; columnas ajenas se ignoran.

**Cómo evita duplicar (decisiones del usuario, 2026-11-05):**
1. **El Excel repite persona y semana** (por ejemplo dos fechas de la misma semana): se marca como **error** en la vista previa y hay que elegir, para cada caso, **sumar las filas** (una sola ausencia con la suma por tipo y de horas extra) u **omitirlas** (la carga a mano). No se puede importar mientras haya repetidas sin elegir.
2. **La semana ya está cargada en la aplicación:** la vista previa muestra lo que trae el Excel y lo que ya hay; para cada una (o todas a la vez) se elige **Omitir** (por omisión, no se toca), **Reemplazar** (pisa las horas de esa semana, no las suma) o **Sumar** (se agregan por tipo a lo que ya hay). Si los dos casos coinciden, primero se juntan las filas del Excel y después se aplica lo elegido para la semana.
3. Una persona y semana nunca queda con dos filas (la base lo impide: `UNIQUE (colaborador_id, semana)`); importar dos veces el mismo Excel no duplica nada (la segunda vez todo figura "ya cargada").
- **Seguridad:** la confirmación vuelve a leer la base al guardar (si alguien cargó esa semana mientras tanto, se trata como ya cargada), vuelve a validar cada ausencia con las mismas reglas del panel (horas negativas o vacías no se guardan y no frenan al resto), todo en una transacción, y deja auditoría: una fila por ausencia (alta/edición) y una de resumen (`accion: 'importacion'`).
- Las filas con problemas (persona inexistente, fecha inválida, horas negativas o no numéricas, fila sin horas) **no se importan** y se listan con su número de fila.

## 11. Registro de decisiones D1–D49 (índice; el detalle y los motivos están en `DECISIONES.md`)

D1 tecnología (app web local, Node+React) · D2 SQLite con columnas de auditoría desde el día uno · D3 Excel de origen · D4 orden de construcción · D5 motor en semanas con prorrateo por días hábiles · D6 calendario lun–vie 9 h, sábado = hora extra ·
D7 fórmula de capacidad efectiva · D8 factor estacional (sin ponderar por historia; trimestre fiscal) · D9 regla del 100 % (7.1 bloquea, 7.2 muestra) · D10 avance reconstruido desde la fecha de inicio · D11 prioridad vacía/0 = 1 · D12 asignaciones entre áreas descuentan del pool del área de la persona ·
D14 feriados escalados por jornada · D15 el factor solo en semanas futuras sin datos cargados · D17 eficiencia base global 0,8 · D18 dedicación 0–1, vacío = exclusiva, reparto y redistribución · D19 asignaciones sin fecha desde usan la del proyecto (marcadas) · D20 proyectos terminados solo consumen dentro de su ventana ·
D22 objetivo en horas tipeable, prorrateo por horas base (reemplazada por D55: porcentaje de la capacidad base) · D23 atribución por quién aportó · D25 navegación (4 pestañas; el gráfico semanal tiene 2 tipos —barras apiladas y líneas—: las "agrupadas" que preveía D25 se quitaron a pedido del usuario) · D26 terminología sin "simular" · D27 versionado con Git · D28 Gantt con todo el historial, centrado en hoy · D29 módulo de cotizaciones aislado ·
D30 número de presupuesto separado del nombre · D31 seguimiento de avance, horas estimadas y eficiencia · D32 pausar/reanudar proyectos · D33 se retira la probabilidad de ingreso · D34 tramo pausado en el Gantt · D35 asignar personas a cotizaciones · D36 quién aporta al pool, en el Gantt ·
D37 estados Activo/Inactivo/Proyecto en curso, ID HubSpot, fecha cotizada · D38 varios colaboradores a la vez con dedicación vacía · D39 informe semanal y a pedido · D40 varias áreas por proyecto/cotización · D41 % de la persona o del proyecto y topes · D42 informe con gráficos ·
D43 dedicación de la persona y parte del proyecto a la vez (tope por persona) · D44 parte del proyecto en horas; ajustes del informe · D45 correcciones de la validación completa (2026-11-05) · D46 importador de ausencias, eficiencia en %, Cotizaciones como siempre · D47 sobreasignación visible (error también en cotizaciones), se desestima ±50 h del informe · **D48 segunda validación completa (2026-11-06): fechas imposibles, API, usuarios, borrados y asignaciones a cotizaciones cerradas, pantallas y guía** · **D49 se quita la tabla de base histórica del factor estacional; Detalle por proyecto con columnas a elección (2026-11-11)**. (No existen D13, D16, D21 ni D24.)

Decisiones recientes del usuario que conviene tener a mano (D45 a D47): tiempo liberado vuelve **el día siguiente**; sobreasignación por **semana**; partes del proyecto >100 % **bloquean también en cotizaciones**; parámetros con rangos; celular no importa; no hay Excel.

---

## 12. Historial de cambios

**Sesiones previas (2026-09-10 → 2026-11-03):** motor único + prueba de consistencia; importador y verificación contra Excel; tablero (20.1, 20.2, 20.5); Gantt; módulo de cotizaciones; panel de datos completo; auditoría y usuarios; versionado Git; objetivo tipeable; trimestre fiscal;
caso Shapecorp/PRODISMO (redistribución general); número de presupuesto; seguimiento/eficiencia; pausas; retiro de probabilidad; asignaciones a cotizaciones; "cubiertos por el pool".

**2026-11-03/04 (esta conversación, parte 1):** estados de cotización, ID HubSpot, fecha cotizada; varios colaboradores con dedicación vacía; informe (botón + automático lunes 8:30); varias áreas por proyecto/cotización (motor, base, pantallas, tests); asignaciones Persona→Proyecto / Proyecto→Persona, topes, "Área que representa";
total de proyectos en Detalle; orden de subpestañas de Datos (Proyectos por defecto); gráficos en el informe; limpieza de datos de prueba y servidor levantado. Hallazgos de QA corregidos: quitar un área representada, colapsar a una sola área perdía avance, auditoría "(vacio)", la pestaña Cotizaciones pedía datos sin parar (bug previo).

**2026-11-04 (parte 2):** parte del proyecto a la vez con la dedicación (tope por persona, columna `tope_porcentaje_proyecto`); parte en horas (`tope_horas_proyecto`); informe: solo PDF/Excel, umbral de ocupación 10 puntos, gráfico semanal por área, ocupación por área del trimestre con meses, eficiencia en barras verticales;
aviso "⚠ Actualizar" en asignaciones viejas (`formato_nuevo`) con filtro; se recuperó la especificación original a `docs/especificacion-original.md`; validación completa con tres revisiones independientes (motor/cotizaciones, pantallas, importación/auditoría/datos).

**2026-11-05:** correcciones de la validación (detalle en D45): conversión de cotización valida; tiempo liberado al día siguiente (cambio de cálculo; adelanta 3–9 días el fin de 4 proyectos reales y cambia horas de 1); horas faltantes al deadline; rangos de parámetros; ausencias sin horas; nombres repetidos sin distinguir mayúsculas;
baja del colaborador; proyectos cerrados no cuentan para sobreasignación nueva; atajo de colaboradores no pendiente; auditoría de borrados y pausas; "hoy" en hora local; parámetros sembrados; tope de partes bloquea en cotizaciones; se agregó este archivo.
**Segunda parte del 2026-11-05:** importador de ausencias y horas extra desde Excel con plantilla, vista previa y decisiones para no duplicar (10.1); eficiencia base tipeable como porcentaje; la pestaña Cotizaciones vuelve a su aspecto de siempre (se retiró lo agregado, queda ID HubSpot y Fecha cotizada).
**Cerrado el 2026-11-05 (tres líneas de trabajo en paralelo):** pestaña Cotizaciones completa, factor estacional con base histórica y pulido de textos (decimales es-AR, fechas dd/mm/aaaa, errores dentro de los modales, etc.); correcciones del importador; correcciones del servidor y del motor. Suite al cierre: 28 archivos, 775 pruebas en verde, tsc limpio.

---

## 13. Verificaciones obligatorias antes de dar algo por terminado

### 13.1 Automáticas (siempre)
1. `npx tsc --noEmit` → 0 errores.
2. `npx vitest run` → todo en verde (incluida la prueba de consistencia de 24.3 en `motor.test.ts`). Si una prueba de `informe.test.ts` da timeout bajo carga, volver a correr sola.
3. Si se toca el motor o las vistas: **comparación contra el comportamiento anterior sobre los datos reales** (copia de la base, nunca la real): correr las vistas (semanal, trimestral, detalle con filtros, Gantt, cotizaciones, impacto) antes y después y comparar bloque por bloque; los cambios tienen que estar explicados por la decisión que se implementa (ej. el cambio de "tiempo liberado" movió 4 fechas de fin).
4. Si se toca la base: migración sobre copias de los respaldos (incluido el más viejo), abrir dos veces (idempotencia), `PRAGMA integrity_check` y `foreign_key_check`, comparar filas de negocio antes/después.

### 13.2 Funcionales (mapa de qué probar según la sección de la especificación)
Motor/cotizaciones (1–19): consistencia modo real vs. con cotización; conversión % ↔ horas por semana con capacidad real; peso relativo (70+70); 7.1 bloquea / 7.2 solo alerta / 8.1 no es sobreasignación; directas antes que pool, reparto por prioridad, redistribución; fechas exactas (arranque miércoles, deadline martes); impacto en fechas reales; cotización sin recursos; alternativas de asignación; que las cotizaciones jamás escriban en el modelo real; probabilidad no pondera.
Datos/validaciones (21): cada regla de la sección 7 con caso válido e inválido; confirmaciones; filtros/orden/búsqueda; baja lógica; deshacer.
Auditoría (23): cada alta/edición/baja deja rastro legible (incluidos borrados en cascada y pausas); versión optimista (409).
Informe: PDF y Excel válidos, hojas, gráficos presentes, comparación semanal, lunes debido, no pisa la base de comparación al exportar a pedido.
Terminología: ninguna aparición de "simular/simulación" en código, interfaz, esquema o mensajes.

### 13.3 En pantalla (navegador)
Probar lo nuevo **y lo que ya existía**, con datos que fuercen los errores (sobreasignación, sumas mal, fechas cruzadas). Revisar consola (sin errores) y red (todo 200). Verificar que los números de pantalla coinciden con la API (`/api/vista/*`) y entre vistas. Ancho de ventana: el celular (375 px) no importa; tablet y desktop sí.

### 13.4 Entorno aislado para pruebas con guardado real (procedimiento exacto)
1. Crear dentro de la carpeta del proyecto (necesario para que resuelva `node_modules`; **no** funciona en otra unidad) `_e2e_*`: copiar con robocopy `src`, `public`, y `index.html package.json tsconfig.json vite.config.ts config.json`, más `datos\capacidad.db` (copia, nunca la original; usar la API de backup de better-sqlite3 si el archivo está en uso).
2. En la copia: `vite.config.ts` con otro puerto (p. ej. 5180) y proxy a otro puerto de API (p. ej. 3002). Levantar con cwd = la copia: `PUERTO=3002 CAPACIDAD_SIN_PROGRAMADOR=1 CAPACIDAD_CARPETA_INFORMES=<carpeta temporal> npx tsx src/servidor/index.ts` y `npx vite --port 5180 --strictPort`.
3. En la pantalla de ingreso crear un usuario de prueba. Crear datos de prueba (por API o pantalla) y recorrer los flujos.
4. **Al terminar:** detener SOLO los procesos propios (puertos de la copia; no los 3001/5173 del usuario), borrar la carpeta `_e2e_*` y cualquier log suelto, y confirmar que `datos\capacidad.db` real no cambió (tamaño y fecha de modificación; los `-wal/-shm` los mueve el servidor real).

### 13.5 Registro
Cada cambio: actualizar `DECISIONES.md` (decisión nueva con "pedido por el usuario" / "supuesto mío"), `public/instructivo.html` si cambia algo visible, **y este archivo**.

---

## 14. Trampas conocidas del entorno

- **La unidad E: es un NAS lento**: `tsc`/`vitest` tardan; a veces dan `ETIMEDOUT`; reintentar. `vitest` con carga puede pasar de 5 s en las pruebas del informe.
- **Windows:** PowerShell 5.1 → `Set-Content` agrega BOM y las comillas/acentos en heredocs de Git Bash fallan: para parches de varias líneas escribir un script `.mjs` con la herramienta Write y correrlo con `node`, reemplazando texto exacto; si algún archivo recibe BOM, quitarlo. No usar `$f:` dentro de cadenas de PowerShell (usar `${f}`).
- **Nunca matar todos los procesos node:** hay servidores del usuario; cerrar solo los de los puertos propios.
- **Navegador integrado:** las capturas pueden ir un paso atrasadas (esperar ~1 s antes de capturar); los desplegables personalizados a veces ignoran el primer clic (usar `find` + clic por referencia o `.click()` por JavaScript); para campos numéricos de React usar `form_input` o escribir con el teclado tras hacer clic y comprobar el valor; para leer estado preferir `get_page_text`/`javascript_tool` con `fetch('/api/datos/todo', {headers:{'x-usuario-id': …}})`.
- **Cambiar el esquema:** `CREATE TABLE IF NOT EXISTS` no agrega columnas: toda columna nueva va también en `agregarColumnaSiFalta` (db.ts) y en `esquema.sql`.
- **Cuando una sesión se reinicia** se apagan los servidores y se pierden tareas en segundo plano: relevantar y verificar `api/salud`.
- **Agentes en paralelo:** asignar archivos disjuntos; cada uno debe leer este archivo y `DECISIONES.md`; nunca dejarlos tocar `datos\` real; pedir siempre limpieza de su entorno.
- **Límite de uso del asistente:** si un agente se corta por límite, retomarlo con `SendMessage` (conserva su contexto) en vez de lanzar otro.

---

## 15. Estado actual (2026-11-11)

- **Datos reales:** 41 colaboradores, 32 proyectos, 29 asignaciones (todas "pendientes de actualizar"), 623 ausencias, 2 cotizaciones, 14 clientes, 13 feriados, 11 usuarios; existe un área **`ZZZ_VALIDACION`** (dato de prueba del usuario; **decisión: se deja**, sale como un gráfico más en el informe).
  Parámetros: eficiencia 0,8; jornada 45; objetivo de ocupación 80 % (antes 680 h/semana y 11.500 h/trimestre, D55; el horizonte ya no es parámetro, D54).
- **Respaldos** (`datos\_respaldos\`): `capacidad_20260915_110046.db`, `capacidad_20260915_111706.db` (los más viejos), `capacidad_antes-de-cambios_20261103_165131.db` (original antes de todas las migraciones de la conversación), `capacidad_antes-de-pruebas-de-pantalla_20261104_105756.db`.
- **Pruebas:** 41 archivos, 1.597 pruebas en verde, `tsc` limpio (2026-11-16, después de D56). Hay pruebas de propiedades del motor (`propiedades.test.ts`, con el invariante nuevo `invFaltantesCoherentes`), auditor de coherencia de la base (`coherenciaDatos.test.ts`) y 568 casos de límites (`limites.test.ts`). Quedan `it.fails` documentando únicamente lo que sigue sin corregirse (H-REDONDEO, F-04…F-06, F-09, F-13, F-14 de `limites.test.ts` y los de `validacion*.test.ts`).
- **Servidores:** `npm run dev` levantado en la carpeta canónica (3001/5173) — verificar si hubo reinicio de sesión.
- **Git:** rama `master`, carpeta canónica, siguiendo `CLAUDE.md`. Últimas versiones: "Version 6" (D55/D56), `CLAUDE.md`, favicon; los cambios posteriores (D57, D58) se commitean como "Version 7". No se versiona `datos/`. Tags de despliegue: `listo-para-deploy-2026-09-25`, `-09-29`, `-11-17`, `-11-17b` (renombrados en D59 desde `lista-…`, sobre los mismos commits, para coincidir con `CLAUDE.md`).
- **Informes generados automáticamente:** el 2026-11-04 se generó el del lunes 02/11 en la carpeta real (porque el servidor estaba apagado ese lunes).

---

## 16. Pendientes, preguntas abiertas y registro de actualizaciones

### 16.1 Implementado el 2026-11-05 (aprobado por el usuario; queda para verificar en uso real)
1. ~~HECHO y luego RETIRADO de pantalla por pedido del usuario~~ **Pestaña Cotizaciones** (sec. 7.2, 12, 16, 20.3): alertas de sobreasignación (agrupadas por persona), **impacto por colaborador** (real vs. proyectada, promedio y pico, semanas sobreasignadas; con datos del motor), **impacto por área/subárea**, tarjetas de 20.3, columna **Horas faltantes para cumplir**, columna **Fecha cotizada** (solo registro),
   marcador de semana actual y línea de objetivo en el gráfico. Definiciones que tome el desarrollo van a figurar como "supuesto, a confirmar" en `DECISIONES.md`. El Gantt (20.4) no se integra (D29) salvo que el usuario lo pida.
2. ~~HECHO~~ **Factor estacional auditable:** mostrar base histórica (n, horas) y apertura por subárea en la tabla. **QUITADO el 2026-11-11 por pedido del usuario** ("no te pedí que la agregues"): se sacó la tabla "Factor estacional: base histórica por área / subárea y trimestre" de Detalle por proyecto y de Resumen trimestral, el campo `factoresEstacionales` de `/api/vista/proyectos` y `/api/vista/trimestral` y el componente `TablaFactorEstacional.tsx`. Quedan (sin uso en pantalla) la función `auditoriaFactorEstacional` de `vistas.ts` y sus pruebas; el pivot "Factor estacional por Área" (Q1–Q4) del Resumen trimestral **se mantiene** (es otra tabla).
3. ~~HECHO~~ **Pulido de textos y formatos:** decimales con coma (es-AR), un solo separador área/subárea, fechas dd/mm/aaaa en mensajes, mensajes viejos que se limpian, rótulos del formulario de cotización, "Asignar a" que recuerda cotización, cartel "Asignación cargada" también con avisos, descripción de parámetros sin referencias internas, Auditoría ("Cliente", nombre legible de parámetros), tilde en "Asignación", colaboradores con baja futura siguen disponibles.
4. ~~Importador~~ **HECHO el 2026-11-05** (ver sección 10).
5. ~~HECHO~~ La prueba H-06 pasó a normal (usa `impactoPorColaborador`).
6. ~~HECHO~~ **Importador de ausencias y horas extra desde Excel** (sección 10.1) y **eficiencia base en porcentaje** (se tipea como 80 u 80 %).
7. ~~HECHO~~ **Pestaña Cotizaciones como siempre** (pedido del usuario, 2026-11-05: "agregaste muchos datos que no eran necesarios"): se sacó todo lo agregado salvo ID HubSpot y Fecha cotizada. Ver sección 8.

### 16.2 Preguntas abiertas / decisiones pendientes del usuario
- ~~Hallazgo del motor (D18)~~ **RESUELTO el 2026-11-05:** el motor ya no oculta la sobreasignación al redistribuir y una asignación a una cotización que sobreasigne **se rechaza al guardar** (decisión del usuario: "que dé error para que el usuario lo corrija"). Ver 6.6 y D47.
- **Cotizaciones retirado de pantalla:** la especificación (7.2, 12, 16, 20.3) pedía alerta de sobreasignación, impacto por colaborador/área y tarjetas extra; el usuario prefirió la pestaña como estaba. Si alguna vuelve, está calculada en `vistas.ts` (ver sección 8) y falta solo dibujarla. Mientras tanto la sobreasignación de una cotización **bloquea el guardado** de la asignación (decisión del usuario, D47).
- **Auditoría y eficiencia:** el detalle de auditoría de un cambio de eficiencia base muestra la fracción (0,8 → 0,75) aunque en el panel se tipee como %.
- **Commit:** ¿se commitea todo con el formato "Version N: …"? (nunca respondió).
- **Estados de cotización:** ¿Rechazada/Cancelada → Inactivo es correcto? (supuesto de D37). La sección 15 pedía estados ampliables sin tocar código; hoy son 3 fijos (D37) y la migración borra los demás en cada apertura.
- **Cotizaciones inactivas:** ¿se puede convertir una Inactiva?
- ~~**Asignación en horas sin fecha hasta:** se convertía a % con la capacidad de todo el horizonte~~ **Resuelto en D53 (2026-11-16):** sin fecha hasta consume las primeras horas disponibles de la persona, sin depender del horizonte.
- **"Ocupación real %" de la sección 12:** ¿es la demanda (incluye el remanente de una dedicación exclusiva) o solo los % explícitos? (la implementación en curso usa la demanda del motor; confirmar).
- **Gantt:** ¿debe integrar el impacto por colaborador de la cotización (20.4)? Hoy se mantiene aislado (D29).
- ~~**Gráfico semanal:** D25 previó tres formas~~ **Aclarado:** hoy hay dos (barras apiladas y líneas); las agrupadas se quitaron a pedido del usuario. Si quiere volver a tener una tercera forma, hay que pedirlo.
- **"Área que representa":** una persona de la misma área con otra subárea ¿cuenta como "es de una de las áreas del proyecto"?
- **Estimaciones en pantalla:** el texto "las cubre en unas N semanas" de Asignaciones usa horas nominales (no el motor): ¿se acepta como orientativo o debe salir del motor? (24.5)
- **"Cumple fecha límite" con filtro de área:** depende del filtro (la parte de un área puede cumplir y el proyecto entero no): ¿es lo buscado?
- **Tope por destino:** convierte horas con la jornada base (no con la capacidad efectiva de la persona): 8 h en una persona de 20 h/semana cuentan 40 %, no 50 %. ¿Es lo esperado?
- **Límites máximos:** ¿hay tope para un feriado (se aceptó 90 h) o una ausencia semanal (100 h en una semana de 45 h)?
- **Columnas huérfanas y versionado de esquema** (`user_version`): ¿se eliminan/agregan?
- **Importador / clientes:** al `reemplazar`, los proyectos reimportados quedan sin cliente (el Excel no lo trae): ¿se conserva el vínculo por nombre de proyecto? (el usuario no usa el importador; baja prioridad).
- **Red:** ¿se expone la app a la red de la oficina (hoy solo localhost)? Si sí: cambiar `carpetaInformes` a la ruta UNC y definir en qué PC corre.
- **Asignaciones viejas:** el modo "% del proyecto sin dedicación" (legado D41) se sigue calculando como antes; al editarlo pasa a "dedicación vacía + parte del proyecto" (supuesto D43, a confirmar).

**Hallazgos de la segunda validación completa (2026-11-06) que NO se corrigieron porque tocan cálculo o reglas de negocio (preguntar antes):**
- **Cálculo (motor): CORREGIDOS el 2026-11-11, con aprobación del usuario ("Corregir y comparar"): H-POOL, H-FIN, H-OFRECIDO y H-FALTANTES (ver 6.4 y D48).** Corregido en D64: (H-REDONDEO) con horas exactas de k días el `Math.ceil` corría el fin un día. Sin decidir y sin tocar: (H-HORAS-VENTANA, **corregido en D59**: el panel ahora mide la capacidad desde el inicio del proyecto, sin pausas, como el motor); (H-HORAS-ABIERTAS: **resuelto en D53**); (H-GANTT, **corregido en D59**: la barra empieza lo más tarde entre la asignación y el proyecto; una asignación que termina antes del proyecto no se dibuja). Observación sin tocar: un ítem con asignación directa que rige solo algunos días de la semana no recibe pool los demás días, aunque esté activo (no es parte de H-POOL).
- **Reglas:** ~~dar de baja o editar la baja de un colaborador no revisa sus asignaciones (H-BAJA)~~ **corregido el 2026-11-11 (el usuario eligió rechazar la baja)**; editar un proyecto pausado permite cargar fin real (H-PAUSADO-CERRADO); pausas superpuestas (H-PAUSAS-SOLAPADAS; hay 2 en los datos reales); dos cotizaciones al 70 % para la misma persona se aceptan porque el guardado solo compara contra proyectos reales; ausencia/horas extra en una semana en que la persona todavía no está vigente suma capacidad; asignación que termina antes de que empiece el proyecto (hay 1 en los datos reales); al cerrar un proyecto sus asignaciones abiertas siguen abiertas.
- **Servidor/base:** `journal_mode = WAL` con la base en un NAS (`db.ts`): sospechoso de los "disk I/O error" (500) vistos en las pruebas de pantalla. **El usuario decidió dejar WAL (2026-11-11)**; si vuelven los errores, reconsiderar DELETE.
- **Datos reales (el usuario decidió el 2026-11-11 no tocarlos):** clientes "Rigo" y "RIGO" duplicados; proyectos de prueba "prueba pausa" (500 h) y "aaprueba" (100 h) con 5 asignaciones (6,4 % de las horas ocupadas); 12 de 16 proyectos en curso con fin estimado en el pasado (D10 reconstruye desde el inicio); 29 asignaciones pendientes de actualizar; 8 con fecha derivada.
- **Valores máximos sin definir:** horas de proyecto, ausencia semanal (hoy se acepta 100 h en una semana de 45 h), feriado (90 h), horas por semana de un colaborador, largo de nombres, rango de `hoy`. (El horizonte ya no es parámetro: F-10 desaparece, D54.)
- **Menores:** nombres de área/subárea sin distinguir mayúsculas/tildes; nombre de cotización único; ID HubSpot "555" vs "0555"; convertir una cotización Inactiva; editar una cotización convertida; cerrar un proyecto ya cerrado; la lista "Cubiertos por el pool" del Gantt incluye proyectos terminados (5 de 8 en los datos reales; `proyectosSoloPool` no mira `fechaFinReal`); tildes en etiquetas de la interfaz ("Area", "Subarea", "Cotizacion").

**Revisión independiente del motor (2026-11-12), hallazgos nuevos (**N-1 a N-5 resueltos el 2026-11-16, ver D52**; el texto original sigue abajo):** **N-1** la validación 7.1 de sobreasignación depende del orden de carga (una asignación abierta se valida hasta la fecha límite pero el motor la aplica hasta el fin estimado; 1,4 % de los escenarios con fecha límite). **N-2** la conversión de horas a % cuenta días en que la persona todavía no está vigente (semana de alta o de baja; hoy no afecta la base real). **N-3** una cotización que concluye puede adelantar proyectos reales (D18 reescala la asignación real; hoy no hay asignaciones a cotizaciones). **N-4** con varios ítems compitiendo por el pool la fecha de fin da saltos de 1 a 2 días (H-OFRECIDO). **N-5** Desde/Hasta con fechas que no son lunes: **resuelto en D52: todas las vistas por fecha exacta** (el criterio de semana completa de D50 se retiró). Preguntas del agente sin responder: horas liberadas el día en que termina un ítem (D45), tope por persona y pool, horas extra y factor estacional, "Libres" con filtro de proyecto (D23), ítem de 0 h efectivas.
**Resuelto (D50, 2026-11-12):** el Resumen semanal sigue filtrando Área/Subárea por la persona (los proyectos pueden tener varias áreas), y el tope de 100 % de dedicación lo controla solo la pantalla, no el servidor.

### 16.3 Mejoras anotadas (sin pedido todavía)
Quitar en origen las referencias internas "(D6, D14)", "(D22)" de las descripciones de parámetros en `db.ts`/`importador.ts` y las notas "(D19)" en `aplicar.ts` (la pantalla ya las oculta); `/api/contexto` filtra `fechaBaja === null`, por eso el desplegable de colaboradores del **Gantt** no muestra a quienes tienen baja futura (no se tocó); la tabla del factor estacional está en dos pantallas (Resumen trimestral y Detalle por proyecto): si el usuario quiere una sola, se saca una línea.
Estimaciones en pantalla vía motor (24.5); `PRAGMA user_version`; limpiar `verificar` para que no escriba; invalidar la caché del servidor cuando el CLI de importación escribe; documentar D13/D16/D21/D24 inexistentes.

### 16.4 Registro de actualizaciones de este archivo
| Fecha | Cambio |
|---|---|
| 2026-12-22 | **Revisión de documentación (pedido del usuario):** se corrigieron la fecha de actualización, el estado de Git y la regla 10 (`CLAUDE.md` manda, no se modifica ni se versiona de nuevo); se dejó constancia de que `RESUMEN-DE-LA-APP.md` no existe y de que los tags `lista-para-deploy-*` no coincidían con `CLAUDE.md`. |
| 2026-12-23 | **D65 (pedido del usuario):** seis correcciones: la validación 7.1 solo cuenta proyectos en curso esa semana; al terminar una asignación con % las demás conservan el suyo (lo liberado va a las sin porcentaje o al pool; reemplaza el reescalado de D18); horas a % sobre toda la ventana (sin depender del horizonte); el cierre no toca las asignaciones en horas (queda la foto); avance con consumidas en cero toma las presupuestadas; al cambiar las horas del proyecto lo cargado en horas pasa a % del proyecto y se avisa. |
| 2026-12-23 | **D64 (pedido del usuario):** PDF con portada sin paréntesis, fecha de exportación, sin revisión, índice con vínculos y gráficos más nítidos; pausas sin superponer (varias en períodos distintos); H-REDONDEO corregido; pool día por día; cierre desde Detalle igual que desde Datos. |
| 2026-12-23 | **D63 (pedido del usuario):** dos porcentajes de asignación: la dedicación de la persona (tope 100 % por persona) no se suma entre personas de un mismo proyecto; la parte del proyecto (tope 100 % entre todas). La pantalla ya no bloquea ni confirma por la suma de dedicaciones. Auditoría completa: sin fin real si está pausado, lote sin repetidos. |
| 2026-12-22 | **D62 (pedido del usuario):** el informe de Auditoría (y el semanal automático) sale con las plantillas de DESCAR: Excel sobre la plantilla (encabezado en cada hoja; se pierde el degradé superpuesto al banner), PDF vertical con portada, índice y banner imitando la de Word. Sin Word. Campos fijos de la app; Responsable = quien exporta; Revisión = número de informe. |
| 2026-12-22 | **D61 (pedido del usuario):** al cerrar un proyecto (botón o fecha de fin real en el formulario) sus asignaciones abiertas o posteriores al cierre pasan a terminar ese día; auditoría por asignación, cartel de confirmación y Ctrl+Z que las restaura. No cambia ningún cálculo. Las que empiezan después del cierre no se tocan, se avisan como no contempladas y no se pueden cargar nuevas; al reabrir a mano se pregunta si se reabren también. Lista del cartel según la fecha elegida. |
| 2026-12-22 | **D60 (pedido del usuario):** aviso (no bloquea) al asignar a un proyecto cuyo fin estimado ya venció; D52 se mantiene. Causa: los 20 proyectos abiertos tienen fin estimado vencido (sin avance ni horas consumidas) y la validación 7.1 no ve las asignaciones nuevas. `/api/datos/todo` suma `fechaFinEstimada` por proyecto (del motor, solo lectura). Pendientes: cierre automático de asignaciones al cerrar el proyecto y suma por destino de la pantalla (esperan respuesta). |
| 2026-12-22 | **D59 (pedido del usuario):** corregidos H-HORAS-VENTANA (la validación 7.1 mide la capacidad como el motor: desde el inicio del proyecto, sin pausas) y H-GANTT (barra desde lo más tarde entre asignación y proyecto; no se dibuja una asignación que termina antes del proyecto); tags renombrados a `listo-para-deploy-*` sobre los mismos commits. Base real: resultados del motor y validación de las 31 asignaciones idénticos; cambian 5 barras del Gantt. |
| 2026-11-19 | **D58 — aviso de fechas que no corresponden con el proyecto (pedido del usuario):** al cargar una asignación a un proyecto, un cartel (con "Guardar igual" o "Cancelar", no bloquea) avisa si la fecha desde o la hasta son anteriores al inicio del proyecto o si se pasa de la fecha límite. `src/web/datos/avisosDeFechas.ts` + `avisosDeFechas.test.ts` (7 pruebas), cableado en `guardar` de `PanelAsignaciones.tsx`; se junta con el cartel de "Dedicación menor al 100 %" si ambos aplican. Solo proyectos (supuesto, a confirmar si también cotizaciones). No toca motor, servidor ni datos. Probado en pantalla sobre copia aislada (borrada). Guía de uso actualizada (sección de Asignaciones). H-GANTT (barra dibujada desde la fecha cargada) sigue abierto. |
| 2026-11-18 | **Resumen general (pedido del usuario):** se mencionó un `RESUMEN-DE-LA-APP.md` (**el archivo no existe en la carpeta**; de qué trata la app, funciones, cálculo, tecnología, números del proyecto, línea de tiempo, estimación de horas de trabajo y pendientes). Es solo documentación; no toca código ni cálculo. Horas estimadas a partir de las marcas de hora de las conversaciones: ≈ 55 h activas (rango 45–70 h), 25 días con actividad entre el 10/09 y el 18/11/2026. |
| 2026-11-17 | **Favicon (pedido del usuario):** la pestaña usa `public/favicon.png` (64×64, transparente, cuadrado) en `index.html` y en `public/instructivo.html` (`<link rel="icon" href="/favicon.png">`). Se generó a partir de `public/logo descar cortado.png` (74×52, con fondo blanco opaco y márgenes): se quitó el blanco, se recortó al borde del logo y se centró en un lienzo cuadrado sin deformarlo. El original queda sin tocar. Solo cambia el ícono de la pestaña; no toca cálculo. |
| 2026-11-17 | **D57 — arranque más rápido sin cambiar resultados (pedido del usuario):** la demora venía de leer las librerías desde el NAS (`exceljs` 8–28 s, `pdfkit`, `express`, `zod`). `exceljs`/`pdfkit` se cargan ahora al usarlos (import dinámico; el primer informe o importación de ausencias de cada ejecución tarda ~10 s más) y `0-Abrir aplicacion.bat` espera a que el servidor y la pantalla respondan antes de abrir el navegador. 1.597 pruebas en verde, informes y ausencias verificados en el servidor real. Pendiente de decidir: `node_modules` en disco local / servidor empaquetado. |
| 2026-11-16 | **D56 — validación completa con ejemplos a mano (pedido del usuario):** 28 ejemplos permanentes en `ejemplosVerificados.test.ts` (capacidad, fechas de fin, reparto, horas sin hasta, pool, horizonte, vistas); sobre la base real, 0 problemas en los invariantes, capacidad de 3.772 semanas-persona idéntica a un recálculo con SQL, fechas de fin simples idénticas, huella idéntica; interfaz (tarjetas, trimestral, 28 filas del detalle, cotizaciones) idéntica a la API. Sin errores de cálculo. Datos reales dudosos para revisar: asignación de Alejandro Carreras que termina antes del proyecto, pausas superpuestas de "prueba pausa", cliente Rigo/RIGO repetido. |
| 2026-11-16 | **D55 — objetivo de ocupación en porcentaje (decisión del usuario):** un solo parámetro `objetivo_ocupacion` (80 % de entrada, editable en Parámetros o con doble clic en el Resumen trimestral) reemplaza a `objetivo_horas_semana` y `objetivo_horas_trimestre`; se calcula sobre la capacidad **base** de lo filtrado, sin prorrateo (la suma de las áreas es el total). Se borran los dos parámetros viejos al abrir la base (quedan en Auditoría y respaldos); el Excel viejo ignora `punto_de_equilibrio_horas` con aviso. Efecto: el objetivo de la base real pasa de 680 a ~1.300 h/semana. Reemplaza a D22. |
| 2026-11-16 | **Inicio del histórico (decisión del usuario, opción 1):** sin cambios; sigue siendo el lunes del inicio más antiguo cargado (hoy 01/09/2025), no una constante. Un proyecto de agosto 2025 es válido y adelanta el inicio (ver nota al final de D54 en `DECISIONES.md`). |
| 2026-11-16 | **D54 — horizonte automático (decisión del usuario):** el horizonte ya no es un parámetro (se quitó de tipos, pantalla Parámetros, base —la fila se borra al abrir—, importador —ignora la fila del Excel con aviso—, verificación e informe). El motor proyecta hasta que no queda trabajo y completa hasta el fin del trimestre siguiente al último dato (`finDelTrimestreSiguiente` en `calendario.ts`), con tope de 260 semanas (`TOPE_HORIZONTE_SEMANAS` en `motor.ts`); fijar `horizonteSemanas` en las opciones sigue valiendo (pruebas). No cambia ninguna fecha ni hora (base real idéntica con 52, 260 y automático). Efectos visibles: menos semanas/trimestres hacia adelante, cifras "sobre todo el horizonte" más cortas, textos "no llega en el horizonte" → "no tiene capacidad suficiente". 3 pasadas del motor en el peor caso, compensadas acelerando el motor ~5x (memoria de fechas en `calendario.ts`, resultados idénticos por huella sobre la base real). +11 pruebas (`horizonteAutomatico.test.ts`). |
| 2026-11-16 | **D53 — dedicación en horas sin fecha "hasta" (decisión del usuario):** ya no se convierte a porcentaje (dependía del horizonte); queda sin peso con tope de esas horas: respeta los % explícitos de la persona, reparte en partes iguales lo que queda, usa el 100 % si está sola, consume día a día y termina sola sin reescalar a las demás. Con "hasta" no cambia. La validación 7.1 no la cuenta como % (nunca sobreasigna sola) y no corre el motor para ella. Resuelve H-HORAS-ABIERTAS y P-4. `esAbiertaEnHoras` / `horasDeCarga` en `motor.ts`; texto y sumas de `PanelAsignaciones.tsx`; guía secciones 5 y 13. +9 pruebas (`decisionesN.test.ts`), 3 pruebas viejas reescritas. Base real sin asignaciones en horas: nada se movió. |
| 2026-11-16 | **D52 — hallazgos N-1 a N-5 del motor resueltos (decisión del usuario):** N-1 una asignación abierta dura hasta el fin real o estimado de su proyecto (no la fecha límite; `crearBuscadorDeFin` corre el motor dentro de `validarSobreasignacion`, ≈0,7 s por validación con la base real) y cada asignación se cierra con lo suyo (la validación ya no depende del orden de carga); la conversión de horas a % usa la ventana del motor (hasta el fin del horizonte), no el fin estimado (circular). N-2 en la conversión de horas a % no cuentan los días fuera de la vigencia de la persona (alta/baja), en el motor y en la validación. N-3 cuando concluye una asignación de cotización no se reescala (D18) a las asignaciones de proyectos reales: la cotización nunca adelanta un proyecto. N-4 se acepta. N-5 Desde/Hasta por fecha exacta (lunes de la semana) en todas las vistas; `pasaSemanaCompleta` eliminado. 11 pruebas nuevas (`decisionesN.test.ts`), 5 fixtures viejos con más horas, 4 pruebas de fechas reescritas. Base real: 31/31 asignaciones válidas, 0 alertas. |
| 2026-11-12 | **D51 — vínculo cotización ↔ proyecto y avance ponderado verificado (a pedido del usuario):** Datos → Proyectos muestra "ID HubSpot" y "Cotización de origen" (leídos de la cotización vinculada, sin columnas nuevas; `ProyectoListado.cotizacionOrigen`), el buscador los encuentra; al revertir una conversión el N° de presupuesto del proyecto vuelve a la cotización (si el proyecto no tiene, la cotización conserva el suyo) y la auditoría lo anota. Avance ponderado con varias áreas verificado con el caso 100 h al 50/50 → 5 % (3 pruebas nuevas de punta a punta en `variasAreas.test.ts`, 5 en `cotizaciones.test.ts`); el cálculo no se tocó. |
| 2026-11-12 | **D50 — correcciones de pantallas y filtros (a pedido del usuario):** Gantt limpia Subárea/Colaborador al cambiar el Área y ofrece a quien tiene baja pero barras; "(sin subárea)" también por proyectos; Cotizaciones conserva y marca la tildada fuera del filtro, acota Subárea por Área y restablece al mismo rango que el Tablero (`rangoFechasPorOmision`); Hs Extra con 2 decimales y sin color sin fecha límite; Fecha Estimada Fin / Estado / Área ordenan por lo que se ve; Desde/Hasta cuentan la semana completa en Semanal, Trimestral y gráfico de Cotizaciones (`pasaSemanaCompleta`); Datos → Proyectos con filtro "Pausado"; **325 textos de la interfaz con tilde** (herramienta propia que solo toca textos visibles; no toca datos, identificadores, importador ni informe); guía renombrada "Guía de uso". Probado de punta a punta en una copia aislada (puertos propios, borrada después). Suite: 38 archivos, 1.534 pruebas. Revisión independiente del motor (agente): 22,6 millones de comparaciones contra un calculador propio y 0 diferencias en la base real; 5 hallazgos nuevos N-1…N-5 en 16.2. |
| 2026-11-11 | **Deshacer el borrado de un proyecto de conversión re-vincula la cotización** (`volverAVincularProyecto` en `crud.ts`, endpoint `volver-a-vincular`). Probado de punta a punta en una copia aislada de la base (puertos propios, borrada después): borrar → cotización Inactiva, sin proyecto, con ID HubSpot/fecha cotizada/N° intactos y 2 filas en Auditoría; Ctrl+Z → proyecto con id nuevo y N° P-9001, cotización "Proyecto en curso" vinculada. 3 pruebas nuevas en `correcciones.test.ts`. Suite: 1.524. |
| 2026-11-11 | **Revertido a pedido del usuario:** borrar un proyecto que nació de una conversión ya no se rechaza; se borra como cualquier otro, la cotización queda Inactiva y sin proyecto, y queda registro en Auditoría (baja del proyecto + edición de la cotización). Persistencia de columnas de Detalle por proyecto re-verificada con clics reales y recarga. Pruebas del servidor: 856 (2 nuevas en `correcciones.test.ts`, caso de `limites.test.ts` pasa a "acepta"). |
| 2026-11-11 | **Motor corregido (D48):** H-POOL (pool día por día), H-FIN (fin por acumulado diario si el aporte no es parejo), H-OFRECIDO (cuota de la última ronda) y H-FALTANTES. Comparado antes/después sobre una copia de los datos reales (16 escenarios, 496 bloques de vista): con los 4 arreglos apagados el resultado es idéntico al anterior; ningún "cumple fecha límite" cambió; 8 de 32 ítems cambian de fecha (la mayoría 1–2 días; Implementación+Capacitación 06/01→26/01/2027 y GARAGE DOOR 08/03→16/03/2027 por cascada de la persona con asignación directa); el total de horas ocupadas baja 14,5 h (9.324,4→9.309,9) porque "Horas entrenamiento" ya no consume pool antes de empezar. Suite: 37 archivos, 1.521 pruebas. Base real sin cambios. |
| 2026-11-11 | **D49:** a pedido del usuario se quitó la tabla "Factor estacional: base histórica por área / subárea y trimestre" de todas las vistas (y su campo en la API) y se agregó en Detalle por proyecto el botón **Columnas** (mostrar/ocultar columnas; "Proyecto" siempre visible; se recuerda en el navegador; pruebas en `columnasDetalle.test.ts`). Probado en pantalla contra el servidor de desarrollo (ocultar, recargar, "Mostrar todas", dato guardado roto, filtro sin resultados, totales iguales). |
| 2026-11-06/11 | **Segunda validación completa (D48)**, a pedido del usuario ("todas las validaciones y verificaciones posibles"). Tres revisiones independientes + pruebas de propiedades, auditor de coherencia y 568 casos de límites. **Corregido:** fechas imposibles (`esFechaReal`), errores de petición (400/413), usuarios sin distinguir mayúsculas, borrar proyecto de conversión, asignar a cotización inactiva/convertida, y en pantallas: anchos a 1280 px, mensajes que no se limpiaban, formatos `55,4 %` y fecha de Auditoría, columna Referencia, contraste y nombres accesibles, Gantt (nombres, tooltip), baja futura en Colaboradores, Borrar en cotización convertida, doble guardado del objetivo trimestral y deshacer en cadena, guía de uso (secciones 7, 12, 13, 15, 16, 17, 19) y `LEEME.md` reescrito. **Sin corregir (preguntar):** los defectos de cálculo y reglas de 16.2. Suite: 36 archivos, 1.497 pruebas en verde. Datos reales sin cambios (606.208 bytes, 04/11 12:27). |
| 2026-11-05 | **Commit "Version 4"** de todo lo hecho hasta acá (el usuario confirmó el formato "Version N: descripción"). `CLAUDE.md` no se incluyó. |
| 2026-11-05 | Respuestas del usuario: (1) commit con el formato "Version N: …"; (2) la sobreasignación que podía quedar oculta por D18 pasa a ser error: el motor no la oculta y una asignación a cotización que sobreasigne se rechaza al guardar (cambia 7.2); (3) se desestima el cambio de horas ±50 h del informe (código, pruebas y guía); (4) el área `ZZZ_VALIDACION` se deja. Sin diferencias sobre los datos reales por el cambio del motor. |
| 2026-11-05 | Pedidos del usuario: (1) importador de ausencias y horas extra desde Excel (10.1; formato exacto, plantilla, vista previa, reemplazar/sumar/omitir y repetidas en el Excel con elección sumar/omitir); (2) eficiencia base tipeable como % ("80" u "80 %"); (3) pestaña Cotizaciones como siempre, sin los datos agregados (sección 8 y 16.2). Pruebas: 802 en verde. Probado de punta a punta en una copia aislada (importación con filas nuevas, ya cargada, repetida y con errores; porcentaje con 150, 75% y 80). |
| 2026-11-05 | Pantallas cerradas: pestaña Cotizaciones completa (alertas, impacto por colaborador y por área, tarjetas, columnas Fecha cotizada y Horas faltantes, gráfico con semana actual y objetivo), factor estacional auditable, pulido de textos/formatos, guía de uso. Hallazgo del motor sobre D18 anotado en 16.2. Servidor web (5173) reiniciado. |
| 2026-11-05 | Se agregó y luego se revirtió una regla en `CLAUDE.md` por pedido del usuario: `CLAUDE.md` queda como estaba originalmente (no se toca). |
| 2026-11-05 | Importador corregido (sección 10): fechas imposibles, filas vacías, `actualizar` real, `reemplazar` con respaldo y sin destruir auditoría/clientes, paridad de validaciones, rangos de parámetros (`validarRangoDeParametro` movida a `reglas.ts`), mensaje si no hay Excel. Suite: 775 pruebas en verde al cierre de esa corrida. |
| 2026-11-05 | Creación del archivo con el contexto completo (reglas de trabajo, mapa, datos, cálculos, validaciones, decisiones D1–D45, QA, trampas, estado, pendientes). |
