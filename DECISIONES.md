# Decisiones acordadas con el usuario

> Registro obligatorio por la sección 0 y el punto 1 del checklist de la sección 24 del documento
> `Prompt_Modulo_Cotizaciones_v2.md`: nada de lo que estaba sin especificar fue decidido por cuenta propia.
> Cada línea de acá fue preguntada y respondida explícitamente. Si algo cambia, se corrige acá primero
> y después en el código.

Fecha de inicio: 2026-09-10

---

## D1 — Tecnología y ejecución
Aplicación web que corre en la PC del usuario. Node.js LTS (instalado v24.19.0, npm 11.17.0).
Frontend React + TypeScript; backend Node + TypeScript. Se abre en el navegador vía `localhost`.

## D2 — Persistencia (sección 23)
SQLite en un único archivo local dentro de la carpeta del proyecto (fácil de copiar y respaldar).
El modelo de datos incluye **desde el día uno** columnas de usuario y auditoría
(`creado_por`, `creado_en`, `modificado_por`, `modificado_en`) en todas las entidades, para que
agregar login multiusuario y trazabilidad más adelante no requiera rediseñar nada.
No se implementa login en esta versión.

## D3 — Excel de origen (sección 22)
El archivo `Disponibilidad_Descarr.xlsx` que menciona el documento no existe en esta PC.
El usuario va a pasar el archivo real por el chat. **El importador no se escribe hasta ver el
archivo real**: primero se inspecciona, se muestran hojas y columnas encontradas, y se confirma
el mapeo contra la tabla de la sección 22.

## D4 — Orden de construcción
1. Motor único de cálculo (secciones 4 a 10) + su prueba de consistencia automatizada (sección 24.3).
2. Importador de Excel (sección 22) + panel de carga y edición (sección 21).
3. Tablero de capacidad real (secciones 20.1, 20.2, 20.5).
4. Módulo de Cotizaciones completo (secciones 1 a 19, más vistas 20.3 y 20.4).

Motivo: poder verificar contra el Power BI actual que los números **reales** dan bien antes de
apoyar cotizaciones encima de ellos.

## D5 — Unidad de tiempo interna del motor (secciones 6, 9, 10)
El motor trabaja en **semanas** (así vienen los datos de origen: horas por semana, ausencias por
semana, excepciones semanales), pero la **primera y la última semana de cada proyecto/cotización y
de cada asignación se prorratean por días hábiles reales**.

- Ejemplo: un proyecto que arranca miércoles aporta esa semana 3/5 de la capacidad.
- La fecha estimada de finalización se devuelve como **día exacto**, interpolando dentro de la
  última semana según qué proporción de ella se necesita ocupar (cumple sección 10).
- El deadline se evalúa al **día exacto**, no al final de la semana en que cae (sección 10).

## D6 — Calendario laboral (sección 10)
Jornada habitual: **lunes a viernes, 9 h por día** (45 h/semana nominal).
Los días hábiles de la semana son lunes a viernes; el prorrateo de semanas parciales usa
`días hábiles del tramo / 5`, aplicado sobre las horas semanales de cada colaborador
(quien tenga otra carga semanal se prorratea igual, sobre su propio valor).

**Sábados:** no forman parte del calendario base. Cuando se trabaja un sábado, esas horas se
cargan como **horas extra de la semana** (`Horas_Extra_Semana`), que suman capacidad a esa semana
puntual. No se modela como un sexto día hábil.

## D7 — Fórmula de capacidad efectiva por colaborador y semana (secciones 6, 9)
En este orden exacto:

```
capacidad_efectiva(colaborador, semana) =
    ( horas_base_semana
      − horas_ausencia_de_esa_persona_esa_semana   (vacaciones + enfermedad + estudio + otros)
      − horas_de_excepción_semanal / feriado
      + horas_extra_semana )
    × eficiencia_base
    × factor_estacional          ← solo en semanas futuras (ver D8)
```

- Los descuentos se aplican **sobre horas**, nunca sobre porcentajes.
- Semanas parciales: `horas_base_semana` se prorratea antes según D5/D6.
- Las semanas ya transcurridas se calculan **siempre** con sus datos reales (ausencias, feriados y
  horas extra efectivamente cargados de esa semana) y **sin** factor estacional (sección 9).

## D8 — Factor estacional (sección 9) — **revisado dos veces, ver ambas revisiones abajo**
Calculado por el sistema, nunca cargado a mano. Agregación por **Área/Subárea y número de
trimestre** (sin importar el año: junta todos los "T1" entre sí, todos los "T2" entre sí, etc.,
para poder proyectar "los T3 suelen tener más licencias" sobre un T3 futuro).

- Se compara, en los mismos trimestres ya transcurridos, las horas efectivamente disponibles
  (netas de licencias, ausencias, feriados y horas extra) contra las horas base teóricas de ese
  Área/Subárea.
- Se aplica **solo a semanas futuras**. Los períodos ya transcurridos usan sus datos reales (D7).
- Auditable: el sistema muestra, por Área/Subárea y trimestre, el factor, el `n` (semanas de
  historia usadas) y esas semanas exactas (sección 9, último punto).

**Versión original (reemplazada):** el resultado se mezclaba con el neutro 100 % según cuánta
historia hubiera (`factor = (n × factor_histórico + k × 1.00) / (n + k)`, con `k` configurable,
valor inicial 8 semanas) y el trimestre era **calendario** (T1 = ene-mar, etc.).

**Revisión 1 — sin ponderación por historia** (a pedido del usuario, 2026-09-14): el factor
aplicable es directamente el cociente histórico crudo, **sin importar cuántas semanas de historia
lo respalden**. Con cero semanas de historia, el factor es el neutro 100 % (no hay dato con qué
calcular otra cosa); con una sola semana o con cien, el factor es el mismo cociente medido, sin
acercarse al neutro por tener poca historia. Se eliminó el parámetro `k` de todos lados (código,
parámetros del sistema y base de datos).

**Revisión 2 — trimestre fiscal, no calendario** (a pedido del usuario, 2026-09-15): comparando
la app contra el reporte de Power BI de origen, el trimestre usado ahí arranca en **septiembre**,
no en enero — **T1 = set-oct-nov, T2 = dic-ene-feb, T3 = mar-abr-may, T4 = jun-jul-ago**. El año
fiscal se nombra por el año en que termina (agosto): septiembre a diciembre de un año ya
pertenecen al año fiscal siguiente. Afecta tanto al Factor Estacional (sección 9) como al Resumen
Trimestral (sección 20.5): ambos agrupan semanas por este mismo trimestre fiscal.

## D9 — Regla del 100 % y la tensión entre secciones 6 y 7.1
Aclaración explícita del usuario sobre la contradicción aparente del documento:

- **Asignaciones confirmadas (sección 7.1):** el guardado se **rechaza** cuando la suma de los
  porcentajes de dedicación de esa persona en todos sus proyectos activos **supera 100 en alguna
  semana** del rango de vigencia. Si la asignación se cargó en horas, se convierte a porcentaje
  usando la capacidad efectiva real de esa persona en esa semana puntual (D7) antes de evaluar
  (solo si tiene fecha "hasta": sin ella la asignación queda sin peso, ver D53).
- **Cotizaciones (sección 7.2):** no hay tope. El ejemplo "Juan 70 % + 70 %" del documento es
  válido únicamente acá: se muestra el 140 % como alerta de sobreasignación, sin recortar ni
  ocultar el número.
- El reparto proporcional por peso relativo de la sección 6 sigue siendo el mecanismo con el que el
  motor **distribuye** las horas cuando hay superposición; la regla de arriba es una **validación de
  guardado** que se aplica antes, y solo a las asignaciones confirmadas.
- La regla se evalúa **siempre por persona**, nunca por proyecto (sección 8.1): varios
  colaboradores en un mismo proyecto sumando más de 100 % combinado es válido y no genera alerta.

## D10 — Avance de proyectos en curso y semanas de atraso (sección 20.2)
El motor **reconstruye el consumo desde la `Fecha_Inicio`** del proyecto, semana por semana,
incluyendo semanas ya transcurridas (con los datos reales de esas semanas, según D7), hasta agotar
las `Horas_Totales`. De ahí sale la fecha estimada de fin; las semanas de atraso son la diferencia
contra la `Fecha_Deadline`.

No se agrega un campo de "horas ya consumidas". Supuesto asumido y aceptado: el plan se cumplió tal
cual en el pasado.

## D11 — Peso de prioridad ausente (sección 8)
`Peso_Prioridad` vacío se trata como **1** (peso neutro). Si todos los proyectos de un pool están
vacíos, la capacidad se reparte en partes iguales. Un **0 explícito** también se trata como 1,
mostrando un aviso en pantalla, para que ningún proyecto quede sin recibir horas por un dato faltante.

## D12 — Colaboradores asignados a proyectos de otra área (secciones 5, 8)
Está permitido. La asignación directa cruzada tiene prioridad, como cualquier asignación directa
(sección 8), y sus horas se descuentan del **pool del área a la que pertenece la persona**, no del
área del proyecto.

Consecuencia visible y aceptada: un proyecto de otra área puede reducir la capacidad disponible del
pool de tu área, y el tablero lo muestra así.

## D14 — Horas de feriado y jornadas distintas (secciones 21, 22)
Las horas de una excepción semanal / feriado están expresadas en la **jornada estándar**
(45 h/semana, D6) y se **escalan proporcionalmente** a la jornada de cada persona:

```
horas_feriado(persona) = horas_a_descontar × (horas_por_semana / 45) × fracción_vigente
```

Ejemplo: un feriado de 9 h le descuenta 9 h a quien trabaja 45 h/semana, y 4 h a un part-time
de 20 h/semana. Evita que un feriado le borre casi media semana de capacidad a una jornada reducida.

## D15 — Cuándo se aplica el factor estacional (sección 9)
El factor estacional se aplica **solo** a semanas futuras que **todavía no tienen ausencias ni
excepciones cargadas** para esa persona. Si la semana futura ya tiene datos concretos, se usan
esos datos y no se aplica el factor: el dato cargado le gana a la estimación.

Motivo: si se aplicara el factor encima de unas vacaciones ya cargadas, se descontaría dos veces
lo mismo.

## D17 — Eficiencia base: es global, a nivel empresa
El parámetro `eficiencia_inicial = 0,8` del Excel es una **eficiencia global tipeada a nivel
empresa**, no el neutro del factor estacional. Se aplica a **todas** las semanas, pasadas y futuras,
tal como estaba definido en D7. El neutro del factor estacional sigue siendo **1,00** (D8).

Efecto concreto: un colaborador de 45 h/semana sin ninguna ausencia aporta 36 h efectivas.

## D18 — Dedicación de una asignación: escala y significado del vacío
Escala de `Peso_Dedicacion`: **0 a 1** (0,99 = 99 %, 0,01 = 1 %). Las dos filas cargadas del Excel
son Alejandro Carreras repartido entre dos proyectos: 0,01 + 0,99 = 1,00.

Un peso **vacío** significa **dedicación exclusiva** al proyecto. Regla precisa que se desprende de
esto, y que resuelve la tensión entre las secciones 6 y 8 (el pendiente P3):

1. Las asignaciones con peso explícito reservan exactamente esa fracción de la capacidad de la
   persona en la semana.
2. Las asignaciones con peso **vacío** se reparten **en partes iguales** todo lo que quedó sin
   reservar, o sea `(1 − Σ pesos explícitos)`. Una sola asignación vacía = exclusiva = 100 %.
3. Si `Σ pesos explícitos > 1`, no queda nada para las vacías y el reparto entre las explícitas se
   hace proporcional a sus pesos: `horas_i = capacidad × peso_i / max(1, Σ pesos)`. Esto solo puede
   pasar en cotizaciones (7.2), donde se muestra el exceso como alerta.
4. Lo que la persona no reservó por asignación directa alimenta el **pool** de su área (D12).

**Corrección de datos aplicada (2026-09-15):** el caso real de Alejandro Carreras (0,01 en
Shapecorp + 0,99 en PRODISMO) quedaba con Shapecorp permanentemente hambreado, porque PRODISMO
reservaba el 99 % de forma abierta (sin `fecha_hasta`) aunque sus 34 h ya estaban agotadas (fecha
estimada de fin: 2026-08-25). Intención confirmada por el usuario: *"mientras comparta con otro
proyecto sea de prioridad muy baja, pero después cuando deja de compartir puede consumir las horas
normalmente"*. Se aplicó cortando ambas asignaciones el 2026-08-25 y creando una asignación nueva de
Shapecorp desde el 2026-08-26 sin peso (dedicación exclusiva). Verificado en vivo: Shapecorp pasó de
17 h ocupadas / "no llega en el horizonte" a 50 h ocupadas / fin estimado 16/09/2026, coincidiendo
exacto con la captura de Power BI de referencia del usuario.

**Confirmado por el usuario:**

- Sin peso significa 1 (dedicación exclusiva). Si esa persona está asignada a más de un proyecto sin
  peso, se distribuye **en partes iguales** entre esos proyectos.
- Una asignación única con peso 0,5 reserva la mitad y **el resto va al pool del área**.
- El peso es siempre **por persona sobre su propia capacidad**, nunca por proyecto: si hay 3 personas
  en el mismo proyecto, cada una con 0,33, el proyecto recibe el 33 % de la capacidad de **cada una**
  de las tres, y a cada una le quedan 0,67 para el pool. Esto no es sobreasignación (sección 8.1).

**Regla del motor agregada (2026-09-15), para que el caso Shapecorp/PRODISMO se resuelva solo en
cualquier caso similar futuro, sin editar datos a mano, y para **N** asignaciones (no solo 2):** si
entre las asignaciones con peso explícito de una persona que compartían una fecha, alguna ya concluyó
(agotó sus horas o cerró), su parte liberada ese día se reparte entre las que siguen activas,
**proporcional al peso propio de cada una** — nunca al pool mientras siga habiendo alguna activa con
la que compartía. Ejemplo con 3: pesos 0,5 / 0,3 / 0,2; si la de 0,5 concluye, las de 0,3 y 0,2 quedan
en 0,6 y 0,4 (conservan la proporción 3:2 entre ellas, sumando 1 en vez de 0,5). Si una asignación
**siempre fue la única** de la persona (nunca compartió con otra), se preserva el diseño original: su
remanente sigue yendo al pool de su área. Implementado en `prepararAsignaciones`/el bucle semanal de
`motor.ts` vía `rangoDeclarado` (la vigencia de la asignación sin recortar por el fin del item) y el
`factorRedistribucion` (`1 / sumaExplicitaOriginal` de las que siguen activas, cuando hay alguna
concluida). Cubierto por tests en `motor.test.ts` (describe "la sobreviviente de un peso compartido se
lleva todo cuando la otra concluye", casos de 2 y de 3 asignaciones). Decidido explícitamente por el
usuario: no hace falta un aviso adicional, alcanza con que el número salga bien solo.

## D19 — Asignaciones sin `Fecha_Desde` en el Excel
Las 8 filas de `Asignaciones_Proyecto` sin `Fecha_Desde` (filas 6, 7, 11, 13, 20, 21, 23 y 27) se
importan usando la **`Fecha_Inicio` del proyecto** como fecha de inicio de la asignación, con
`Fecha_Hasta` abierta (vale mientras el proyecto siga activo).

Quedan **marcadas** como fecha derivada en el informe de importación y en el panel de carga, para
poder revisarlas y corregirlas.

## D20 — Proyectos terminados (`Fecha_Fin_Real` cargada)
Un proyecto terminado está activo únicamente dentro de la ventana
`[Fecha_Inicio, Fecha_Fin_Real]`: consume capacidad semana a semana dentro de esa ventana, hasta un
máximo de sus `Horas_Totales`, y **no consume nada después** de la fecha de fin real. Si al llegar a
la fecha de fin real no había agotado sus horas, las horas no usadas simplemente no se consumen.

Motivo: así las semanas pasadas del tablero muestran ocupación real y el factor estacional se
calcula sobre una historia coherente.

## D22 — Objetivo de horas ocupadas: valor tipeable en horas, no porcentaje (sección 20.1) [REEMPLAZADA por D55: ahora es un porcentaje de la capacidad base]

**Revisión del 2026-09-11**, a pedido explícito del usuario: el punto de equilibrio deja de ser
un porcentaje y pasa a ser un **valor "objetivo" tipeable directamente en horas por semana**.

- **Escala:** horas por semana, no porcentaje. Arranca en **680 h/semana**, tomado tal cual de
  `punto_de_equilibrio_horas` en la hoja `Parametros` del Excel. Clave interna:
  `objetivo_horas_semana` (reemplaza a `punto_equilibrio_porcentaje` y a
  `punto_equilibrio_horas_referencia` de la versión anterior, ambas eliminadas de la base).
- **Es un objetivo global de toda la empresa**, no repartido por Área — así lo confirmó el
  usuario al elegir explícitamente esta opción sobre la de cargar un objetivo por Área/Subárea.
- **Sin filtro de personas activo:** el objetivo es el valor tipeado tal cual, igual en todas las
  semanas del período. A diferencia del porcentaje de D22 original, **ya no seguía la capacidad
  de la semana**: 680 h/semana es 680 h/semana la haya o no ausencias esa semana.
- **Con un filtro de Área/Subárea activo, se prorratea** (opción elegida explícitamente por el
  usuario, ni el valor íntegro ni un valor cargado a mano por área):
  `objetivo_area = objetivo_global × (capacidad_BASE_area_semana / capacidad_BASE_total_semana)`.
  El prorrateo se recalcula semana a semana porque la capacidad base de cada área varía (altas,
  bajas). Un filtro por **estado** o por **proyecto** no prorratea: no recorta personas, solo qué
  horas ocupadas se cuentan.
- **Corrección del 2026-09-16, para alinear con Power BI:** el prorrateo usa **horas base**
  (`horasPorSemana` de cada colaborador activo esa semana, sin descontar ausencias, feriados,
  eficiencia ni factor estacional) — **no** horas efectivas como en la versión original de esta
  decisión. Encontrado comparando la medida DAX `Punto de Equilibrio Semanal Area` (usa
  `Horas_Base_Area_Semana`, confirmado también en el código M: no hay otro lugar donde se
  recalcule) contra nuestra implementación, que hasta entonces prorrateaba por horas efectivas.
  Confirmado explícitamente por el usuario: prefiere igualar a Power BI antes que prorratear por
  capacidad efectiva. Efecto práctico: si un área tiene mucho más ausentismo que el resto de la
  empresa una semana dada, su objetivo prorrateado ya no se achica por eso — se reparte según
  headcount teórico, no según quién está efectivamente disponible. Test de regresión en
  `vistas.test.ts` ("el prorrateo usa horas BASE (sin descontar ausencias), igual que Power BI").
- La pantalla muestra explícitamente cuándo el objetivo está prorrateado y a qué porcentaje de la
  empresa equivale, para que no se lea como si fuera un objetivo cargado para esa área.
- La pantalla **nunca** calcula el objetivo por su cuenta: manda el valor al servidor y el cálculo
  lo hace la misma capa de vistas que usa todo lo demás (sección 24.5).
- Verificado con pruebas automatizadas: la suma de los objetivos prorrateados de todas las áreas
  reconstruye exactamente el objetivo global (esto sigue valiendo con horas base).

## D23 — Atribución de horas al filtrar por Área / Subárea (sección 20.1)
Al filtrar, las horas ocupadas se cuentan según **quién las aportó**, no según a qué área
pertenece el proyecto que las recibió. Es lo coherente con D12 (el pool sale del área de la
persona) y con que la capacidad se mida por persona: así `horas libres = capacidad − ocupadas`
cierra exacto para cualquier recorte, y la suma de todas las áreas por separado reconstruye el
total (verificado con pruebas automatizadas).

El filtro por **proyecto** actúa solo sobre las horas ocupadas, no sobre la capacidad: reduce lo
que se cuenta como ocupado dejando la capacidad intacta.

## D25 — Navegación de la aplicación (sección 20)
**Cuatro pestañas** de primer nivel, y dentro de la primera un selector de vista:

| Pestaña | Contiene | Secciones |
|---|---|---|
| **Tablero** | Selector de vista: Resumen semanal · Detalle por proyecto · Resumen trimestral | 20.1, 20.2, 20.5 |
| **Cotizaciones** | Dashboard de cotizaciones, selección interactiva, impacto semanal, impacto por colaborador, impacto en fechas reales, conversión a proyecto | 11 a 17, 20.3 |
| **Colaboradores** | Línea de tiempo (Gantt) por persona | 20.4 |
| **Datos** | Panel de carga y edición de todas las entidades | 21 |

**Selector de tipo de gráfico** en el resumen semanal, con tres formas: barras apiladas (la barra
completa es la capacidad), barras agrupadas (ocupadas y disponibles una al lado de la otra) y
líneas (tendencia en rangos largos). Las tres conservan la línea del punto de equilibrio y el
marcador de la semana en curso, que son obligatorios por la sección 20.

Las vistas todavía no construidas muestran explícitamente qué van a contener y de qué sección
salen, en lugar de una pantalla vacía.

## D26 — Terminología (secciones 3 y 24.2)
Prohibidas las palabras "simular" / "simulación" en interfaz, mensajes, nombres de tablas,
variables, funciones y archivos. Se usa: "proyección con cotización incorporada", "vista con
cotización incorporada", "impacto de incorporar la cotización", "escenario con cotización".

## D27 — Versionado del programa con Git (a pedido del usuario, 2026-09-11)

De ahora en adelante, cada cambio en el código se confirma como una **versión** en un repositorio
Git dentro de la carpeta del proyecto, con la versión anterior siempre recuperable.

- **Qué se versiona:** el código del programa (todo lo que está bajo control de versiones salvo
  lo listado en `.gitignore`). **No** se versiona la base de datos (`datos/`): es información del
  negocio, no programa, y cambia con cada uso normal de la aplicación. Para respaldar los datos,
  copiar la carpeta `datos/` aparte.
- **Mecanismo:** un commit de Git por cada cambio, con un mensaje que dice qué cambió y por qué.
  Nada se sobrescribe: `git log` muestra el historial completo y cualquier versión anterior se
  puede recuperar sin perder las posteriores.
- **Versión 1** (2026-09-11): estado del programa antes de este cambio — motor de cálculo,
  importación del Excel, resumen semanal con el punto de equilibrio como porcentaje, panel de
  datos con la entidad Colaboradores.
- **Versión 2** (2026-09-11): este cambio — objetivo de horas tipeable (D22 revisado) y limpieza
  de los parámetros obsoletos que había dejado el diseño anterior.
- Accesos directos para el usuario, sin necesidad de saber Git: `5-Ver historial de versiones.bat`
  y `6-Volver a una version anterior.bat` (ver sección siguiente).

## D28 — Alcance temporal del Gantt de Colaboradores (sección 20.4)

El Gantt muestra **todo** el historial de asignaciones a proyectos reales, sin recortar por
antigüedad: un proyecto cerrado hace mucho tiempo puede seguir estirando la escala horizontal
hacia atrás. Para que eso no oculte lo vigente, el scroll horizontal **arranca centrado en la
semana actual** (no en el proyecto más viejo) cada vez que se carga o refiltra la vista; el
usuario puede scrollear hacia atrás para ver el historial completo si lo necesita.

## D29 — Módulo de Cotizaciones (secciones 11, 12, 13, 14, 16 y 20.3)

- **Pestaña separada, aislada del cálculo real:** tildar/destildar cotizaciones en esta pestaña
  nunca afecta el Tablero ni Colaboradores — esas vistas siempre piden el escenario con
  `cotizacionesIncluidas: []`. La selección de cotizaciones vive solo en el estado local de esta
  pantalla, nunca se comparte con el resto de la app.
- **Base de capacidad:** cada cotización tildada se incorpora al mismo cálculo que usan los
  proyectos reales (D9: compite por el pool proporcionalmente a su peso de prioridad, igual que
  un proyecto nuevo). Así se ve, aproximadamente, cuándo terminaría si ingresara, usando la
  capacidad real disponible como base.
- **Sin probabilidad de ingreso ponderando nada** (revierte la sección 15 original, a pedido del
  usuario): todas las cotizaciones cuentan por igual. El campo "Probabilidad de ingreso" se retiró
  por completo del modelo (D33): ya no arma ningún KPI de "horas esperadas" ponderado por él,
  porque no existe más.
- **Conversión a proyecto (sección 13):** crea un proyecto confirmado con los mismos datos y copia
  tal cual las asignaciones potenciales de colaboradores que ya tenía cargadas la cotización, como
  asignaciones confirmadas sobre el proyecto nuevo — el equipo sigue trabajando sin recargar nada a
  mano. La cotización original no se borra: queda de historial, marcada como convertida.

## D30 — Número de presupuesto, separado del nombre (sección 21)

El usuario encontró que el campo "Nombre" de Proyectos/Cotizaciones traía todo tipeado junto
("1595- Modificacion Taros II - Aumento velocidad PC4 RIGO" = número de presupuesto + nombre +
cliente), heredado del Excel de origen (una sola columna `Nombre_Proyecto`). El campo "Cliente" ya
existía en el modelo pero nunca se completaba por el mismo motivo.

- Se agregó **Número de presupuesto** como campo propio, opcional, en Proyectos y Cotizaciones (la
  cotización lo pasa a su proyecto si se convierte — sección 13). Puede quedar vacío al cargar y
  completarse más adelante sin que eso cree un proyecto nuevo ni cambie su identidad.
- **Alcance, a pedido explícito del usuario:** el campo separado aplica *de ahora en adelante*,
  para lo que se carga desde el panel. Los ~27 proyectos ya importados **no se migran
  automáticamente** — el usuario los va a separar a mano cuando corresponda, porque el formato del
  Excel no es 100 % consistente (algunos nombres tienen más de un guion) y separarlos en automático
  arriesgaba partir mal el nombre real.
- El importador de Excel (`Nombre_Proyecto`) no cambia: sigue trayendo todo en un solo campo
  `Nombre`, porque el Excel de origen no tiene una columna separada para esto todavía.

---

## D31 — Seguimiento de avance por proyecto y Eficiencia (sección 20.2, a pedido explícito del usuario, 2026-09-16)

El usuario pidió, en la tabla Detalle por proyecto, poder cargar el avance real de cada proyecto y
que el sistema calcule solo, en vez de tipear a mano, tanto las horas que ese avance proyecta como
la eficiencia del proyecto. Como el pedido tocaba un campo que usa todo el motor (D12, D18, D20), se
avanzó consultando al usuario en cada punto ambiguo en vez de asumir.

- **`Proyecto.horasTotales` se renombra a `horasPresupuestadas`.** Es un cambio solo de nombre en el
  código: la columna física de la base sigue siendo `horas_totales`, sin migración de datos, para no
  arriesgar los ~27 proyectos reales ya cargados. El usuario aclaró explícitamente que este valor
  **es fijo** — no cambia según avance ni horas consumidas — porque es el numerador estable de
  Eficiencia. El importador de Excel no se tocó: sigue escribiendo `horas_totales` sin pasar por el
  tipo `Proyecto` del motor (usa sus propios tipos y SQL posicional).
- **Dos campos nuevos, en paralelo:** `porcentajeAvance` (0 a 100, no 0 a 1) y `horasConsumidas`,
  ambos opcionales (`null` mientras no se cargue nada). El usuario los definió así explícitamente
  ante la pregunta de si debían ser un dato nuevo en paralelo o reemplazar algo existente.
- **Fórmulas** (`src/motor/vistas.ts`):
  - `Horas finales estimadas = Horas consumidas × 100 / % de avance` (`null` si falta cualquiera de
    los dos datos, o si `% de avance` es `<= 0`, para no dividir por cero).
  - `Eficiencia = Horas presupuestadas / Horas finales estimadas × 100` (`null` si falta el
    presupuesto o si las horas finales estimadas todavía no se pueden calcular).
- **Decisión central, confirmada con el usuario:** el pedido original era que "hs ocupadas deje de
  ser tipeable, que se calcule" — pero horas ocupadas (`horasAsignadas`) es un resultado del motor
  (suma de asignaciones), no algo tipeable, así que no aplicaba. Tras una aclaración del usuario, lo
  que en realidad debía dejar de ser un valor fijo tipeado era `Horas Totales` (ahora
  `Horas Presupuestadas`), el dato que el motor usa para repartir el pool de horas del área/subárea,
  proyectar fechas de fin y decidir el cierre D20. La solución, confirmada con el usuario
  (pregunta: "¿qué pasa mientras un proyecto nuevo no tiene avance cargado todavía?"): el motor usa
  **`Horas finales estimadas ?? Horas presupuestadas`** como su `horasTotales` interno
  (`itemDeProyecto()` en `escenario.ts`) — es decir, apenas un proyecto tiene `% de avance` y
  `horas consumidas` cargados, todo el motor (D12/D18/D20) pasa a usar esa proyección en vivo en vez
  del presupuesto fijo; hasta entonces, sigue usando el presupuesto fijo como siempre. Esto preserva
  el comportamiento actual de los 27 proyectos existentes (sin avance cargado) sin cambios.
- **Edición:** `% de avance` y `horas consumidas` se editan con doble click desde la tabla Detalle
  por proyecto (pensado para conectarse más adelante a un sistema de logueo interno, según el
  usuario). **Horas presupuestadas NO se edita ahí** — el usuario, consultado explícitamente, prefirió
  dejarlo solo en el formulario completo de Datos › Proyectos, porque es el presupuesto fijo del
  proyecto y cambia con mucha menor frecuencia que el avance.
- **Eficiencia también se muestra**: en la fila de Detalle por proyecto, y como KPI aparte en Resumen
  Semanal (`kpis.eficienciaProyecto`) — pero *solo* cuando el filtro de Proyecto deja exactamente un
  proyecto seleccionado (`null` sin filtro o con más de uno, a pedido del usuario: "que aparezca el
  valor cuando filtre un proyecto").
- Cotizaciones quedan fuera de este cambio: no tienen seguimiento de avance ni Eficiencia, y
  conservan el nombre `horasTotales` sin cambios.

---

## D32 — Pausar y reanudar un proyecto (a pedido explícito del usuario, 2026-09-17)

El usuario preguntó si un proyecto se puede pausar y, al reanudarlo, seguir con las horas que le
quedaban pendientes en vez de perderlas o reiniciar de cero. Se avanzó consultando los dos puntos
ambiguos antes de tocar el motor, dado lo delicado del cambio (toca el núcleo del reparto de
capacidad, D12).

- **Modelo mental, tal como lo definió el usuario:** "desde que pongo el proyecto en pausa, es como
  si estuviera terminado — no cuenta asignaciones ni más horas ni nada —, pero cuando lo reanudo
  vuelve a iniciar desde el punto donde estaba, con las horas pendientes". Es decir: durante la
  pausa el proyecto se comporta exactamente como un proyecto cerrado (D20) para efectos de consumo
  de capacidad, pero sin perder el presupuesto restante — al reanudarse, sigue exactamente donde
  había quedado.
- **Fecha límite durante la pausa, confirmado con el usuario:** deja de tener sentido calcular
  contra ella, porque no se sabe cuándo se va a reanudar. La solución adoptada — y confirmada
  implícitamente por la razón que dio el usuario ("no se puede seguir calculando") — es que
  **pausar un proyecto borra su `fecha_deadline`** (queda `NULL`), en vez de solo "ignorarla
  mientras dure la pausa". Si hace falta una fecha límite nueva al reanudar, se carga a mano desde
  el formulario del proyecto — no se restaura sola.
- **Pausas múltiples, confirmado con el usuario:** un proyecto se puede pausar y reanudar varias
  veces a lo largo de su vida (no una única vez). Se guarda como historial en una tabla aparte
  (`proyecto_pausa`: `fecha_desde`/`fecha_hasta`, con `fecha_hasta NULL` mientras la pausa sigue
  activa), no como dos columnas sueltas en `proyecto`.
- **Motor (`src/motor/calendario.ts`, `motor.ts`, `escenario.ts`):** la ventana en la que un item
  consume capacidad (antes un único rango `[fechaInicio, fechaFinReal]`, D20) pasa a ser una lista
  de **tramos activos**, calculada restando las pausas de esa ventana (`restarIntervalos`, nueva
  función pura y exhaustivamente testeada en `calendario.test.ts`). Sin pausas, el resultado es
  exactamente el rango de siempre — cero cambio de comportamiento para los proyectos existentes.
  Con una pausa activa (`hasta: null`), el tramo activo termina ahí mismo, igual que un cierre
  temporal; los días de esa semana ya no aparecen ni en el reparto de pool, ni en las asignaciones
  directas (que quedan libres para otros proyectos, tal como pidió el usuario), ni en el cálculo de
  atraso. Al reanudarse, el tramo siguiente arranca solo, sin ningún ajuste manual de horas: como
  el presupuesto (`horasTotales` efectivo) nunca se tocó, la cuenta de "cuánto falta" sigue exacta.
- **Alcance deliberado, para no ampliar más el cambio de lo pedido:** solo proyectos se pueden
  pausar (cotizaciones quedan afuera, `pausas: []` siempre). No se agregó un cuarto estado
  "Pausado" a los filtros de Área/Estado del proyecto (`EstadoItemVista` sigue siendo
  en curso/terminado/cotización): en cambio, se agregó un indicador visual aparte
  (`pausaActiva`) en Detalle por proyecto y en Datos › Proyectos, con botones "Pausar"/"Reanudar"
  (mismo patrón de fecha editable que "Dar de baja"/"Cerrar proyecto", sección 23).
- **Borrado de un proyecto pausado:** el historial de pausas no tiene sentido propio sin el
  proyecto, así que se borra junto con él (a diferencia de las asignaciones, que sí exigen manejo
  explícito antes de borrar un proyecto) — bug real encontrado y corregido durante las pruebas: el
  borrado fallaba con un error de foreign key si el proyecto tenía pausas. Ambos borrados (pausas y
  proyecto) van en una transacción para no dejar historial huérfano si algo falla a mitad de camino.
- **Combinación con cierre (D20), decisión propia — avisar si no es lo esperado:** no se puede
  pausar un proyecto ya cerrado, ni cerrar uno que está pausado (hay que reanudarlo primero). Sin
  esta regla, un proyecto podía quedar en un estado contradictorio (cerrado y pausado a la vez, con
  el badge de "Pausado" pegado para siempre). Validado en ambos sentidos contra el servidor real.

## D33 — Retiro de "Probabilidad de ingreso" (a pedido explícito del usuario, 2026-09-22)

El usuario preguntó para qué servía el campo y, al confirmar que era puramente informativo (nunca
ponderaba el cálculo, D29), pidió sacarlo por completo tanto de la app como del instructivo.

- **Alcance: se retiró del modelo entero**, no solo de la pantalla — `esquema.sql` (columna
  `probabilidad_ingreso` de `cotizacion`), `Cotizacion` (tipos), repositorio, `crud.ts`
  (validación, alta, edición, listado), endpoints (`/api/contexto`, esquema zod), cliente
  (`PanelCotizaciones.tsx`, `api.ts`), importador (`aplicar.ts`, `verificar.ts`) y fixtures de
  tests.
- **La base de datos existente no se migra:** en vez de un `ALTER TABLE ... DROP COLUMN` (que en
  SQLite exige recrear la tabla para también soltar el `CHECK`), se dejó la columna física
  `probabilidad_ingreso` como huérfana e inofensiva en `datos/capacidad.db` — ninguna consulta usa
  `SELECT *`, así que una columna no referenciada no rompe nada. `esquema.sql` (que solo corre en
  instalaciones nuevas, `CREATE TABLE IF NOT EXISTS`) ya no la crea.

## D34 — Tramo pausado visible en el Gantt de colaboradores (a pedido explícito del usuario, 2026-09-22)

El usuario preguntó cómo se veía, en el Gantt por colaborador (sección 20.4), un proyecto que se
pausó y después se reanudó — la barra no mostraba ningún corte. Elegido entre dos alternativas
consultadas: un hueco real (que fragmenta la barra) o un tramo con textura distinta sobre la misma
barra continua; el usuario eligió la segunda, más simple de leer.

- **`filasGantt` (sección `src/motor/vistas.ts`) expone `pausas`:** cada `FilaGantt` ahora incluye
  las pausas del proyecto (D32) recortadas a la ventana `[fechaInicio, fechaFin]` de esa barra
  (`pausasEnRango`). Una pausa todavía activa (sin reanudar) se recorta hasta el fin de la barra.
  No es un cálculo nuevo: solo recorta datos que el motor ya calculaba.
- **`VistaGantt.tsx` dibuja un overlay rayado** (`gantt-barra-pausa`, patrón diagonal gris/blanco)
  encima del tramo pausado, dentro de la misma barra — no corta el layout ni cambia el ancho total.
  Se agregó "Pausado" a la leyenda.

## D35 — Asignar colaboradores directamente a una cotización (a pedido explícito del usuario, 2026-09-22)

Al revisar el instructivo, el usuario preguntó por qué existía el aviso de sobreasignación "solo
avisa, no bloquea" para cotizaciones (sección 7.2) si no encontraba dónde asignar una persona a
una. Investigación confirmó que la regla estaba bien implementada en `reglas.ts`
(`validarAsignacion`: bloquea si `proyectoId` no es nulo, solo avisa si es `cotizacionId`), pero
era **inalcanzable**: ni el formulario de Datos › Asignaciones ni el importador de Excel
generaban nunca una fila con `cotizacion_id` cargado (confirmado: 0 filas en la base real). El
usuario, dada la opción de corregir el instructivo o construir la funcionalidad, eligió construirla.

- **`PanelAsignaciones.tsx` (Datos › Asignaciones):** se agregó un selector "Asignar a"
  (Proyecto / Cotización) al formulario de alta/edición, análogo al de "Como cargar la
  dedicación". Según la opción elegida, el desplegable siguiente lista proyectos activos o
  cotizaciones en estado no terminal (`esTerminal`, D-tabla `estado_cotizacion`) — mismo criterio
  que ya existía para ocultar proyectos cerrados. El backend (`crud.ts`, `reglas.ts`) no cambió:
  ya aceptaba `cotizacionId` desde que existe el modelo de cotizaciones (D29).
- **Tope del 100 % por destino (D-sección 8.1), generalizado:** la regla del lado del cliente que
  evita que la suma de dedicaciones directas de un mismo proyecto supere el 100 % ahora aplica
  igual a una cotización — mismo razonamiento (varias personas en un mismo destino no compiten
  entre sí, pero entre todas no tiene sentido pedir más horas de las que el destino necesita).
- **La tabla de Asignaciones ahora lista ambos tipos** (antes solo mostraba las de proyecto,
  aunque el modelo ya soportaba las de cotización): columna "Destino" con una etiqueta
  "cotizacion" cuando corresponde, para distinguirlas de un vistazo.

## D36 — Quién aporta al pool que cubre un proyecto, en el Gantt (a pedido explícito del usuario, 2026-09-22)

El usuario preguntó si los proyectos que se cubren con el pool (sin nadie asignado a mano) podían
mostrar en el Gantt a las personas que efectivamente les aportan horas. Investigación: el motor ya
trackea `horasPoolPorOrigen` por item y semana, pero solo a nivel de **clave de pool** (área o
subárea), no por persona individual — no hay un cálculo previo que se pueda reusar tal cual.

- **Se descartó una barra por persona:** el reparto del pool se recalcula semana a semana según
  quién tiene capacidad libre y cuántos proyectos compiten por prioridad — una persona puede
  aportarle a un proyecto una semana y a otro la siguiente. Una barra continua de "fecha desde a
  fecha hasta" (como las de asignación directa) sería engañosa, no un dato real.
- **Alternativa acordada con el usuario: un tooltip de la semana actual**, no una barra. Nueva
  función `proyectosSoloPool` (`src/motor/vistas.ts`): para cada item `soloPool` (sección D-motor,
  nunca tuvo asignación directa en el horizonte), cruza `horasPoolPorOrigen` del item con
  `horasAlPool` de cada colaborador cuya área/subárea coincide con esa clave, y lista además qué
  otros proyectos comparten la misma clave de pool esa semana. No es una aproximación: es la
  atribución exacta que el motor ya calculó, solo desagregada un nivel más (de "pool del área X"
  a "estas personas, dentro del pool del área X").
- **`VistaGantt.tsx`:** nueva sección debajo de la línea de tiempo, "Cubiertos por el pool, sin
  asignación directa", con un chip por proyecto/cotización y el detalle en el `title` nativo
  (mismo patrón liviano que ya usan las barras del Gantt, sin agregar un componente de tooltip
  nuevo). `/api/vista/gantt` devuelve este listado junto a `filas`, ya filtrado por Área/Subárea
  igual que el resto de la vista.

## D37 — Estados de cotización, ID HubSpot y fecha cotizada (a pedido explícito del usuario, 2026-11-03)

Ningún cambio toca el motor ni el cálculo: el estado, el ID y la fecha son datos de registro.

- **Estados:** pasan de 8 a 3 — `Activo`, `Inactivo` y `Proyecto en curso`. `Proyecto en curso` lo
  pone solo la conversión a proyecto (no se elige a mano, ni al crear ni al editar) y la reversión
  de la conversión devuelve la cotización a `Activo`. Una cotización convertida queda como historial
  y no se puede editar como cotización (el servidor lo rechaza; la pantalla la muestra en solo
  lectura, con el botón de revertir).
- **Pestaña Cotizaciones (Tablero):** lista solo las `Activo` y ya no muestra la columna Estado. Una
  cotización `Inactivo` o `Proyecto en curso` queda fuera de la lista y por lo tanto no puede tildarse
  ni entra en el escenario con cotización (el servidor además descarta cualquier id tildado que ya no esté Activo).
- **Datos → Cotizaciones:** es el historial completo, con filtro por estado y buscador por cualquier
  atributo (nombre, cliente, área, subárea, ID HubSpot, N° de presupuesto, estado, observaciones).
- **Migración de lo existente** (idempotente, al abrir la base): convertida → `Proyecto en curso`;
  `Rechazada` y `Cancelada` → `Inactivo`; cualquier otro estado viejo (Borrador, En análisis,
  Cotizada, Probable, Aprobada) → `Activo`. Los 8 estados viejos se retiran de la lista. **Supuesto
  mío, a confirmar:** que `Rechazada`/`Cancelada` deben pasar a `Inactivo` (el usuario no lo definió
  explícitamente).
- **ID HubSpot:** solo dígitos, opcional y **único** entre cotizaciones (índice único en la base más
  validación en el servidor). El formulario avisa en vivo si el número ya existe y a qué cotización
  pertenece, y no deja guardar el repetido.
- **Fecha cotizada:** campo de solo registro, editable desde Datos → Cotizaciones. No participa de
  ningún cálculo.
- Una asignación a una cotización `Inactivo` ya no se puede cargar (los estados terminales no se
  ofrecen en el formulario de asignaciones, igual que antes con Rechazada/Cancelada).

## D38 — Varios colaboradores a la vez en un proyecto nuevo: dedicación vacía (a pedido explícito del usuario, 2026-11-03)

Antes, al elegir varios colaboradores en el alta de un proyecto, cada uno recibía `1/N` de
dedicación. Como el peso es **por persona sobre su propia capacidad** (D18), eso hacía que cada
persona aportara solo `1/N` de su tiempo. Ahora cada asignación se crea con **dedicación vacía**
(exclusiva, D18): sin porcentaje, y el motor reparte entre sus proyectos como siempre.

## D39 — Informe de toda la app, semanal automático y a pedido (a pedido explícito del usuario, 2026-11-03)

- **Botón en Auditoría:** exporta el informe en PDF, Word o Excel a elección (`/api/informe/exportar`).
- **Automático:** todos los lunes a las 8:30 el servidor guarda un PDF y un Excel en la carpeta
  `carpetaInformes` de `config.json` (nombre: `Analisis Capacidad Semanal_AAAA-MM-DD`, con la fecha en
  que se generó). Si el servidor estaba apagado a esa hora, lo genera apenas arranca y sin avisar,
  con la fecha del día en que se generó. Si no se puede escribir en la carpeta, no registra la semana
  y reintenta a los 10 minutos. Sin `carpetaInformes` configurada no hace nada.
- **Contenido:** cambios significativos, los tres resúmenes del Tablero (semanal, por proyecto,
  trimestral) y las tablas de Datos (proyectos, asignaciones, cotizaciones, colaboradores). Solo lee:
  no recalcula nada, usa las mismas capas de vistas que las pantallas (sección 24.5).
- **Cambios significativos** (contra el último informe semanal guardado; una exportación a pedido
  compara pero no guarda): eficiencia de un proyecto ±10 puntos; horas presupuestadas o estimadas
  ±50 h; fecha estimada de fin ±14 días (o pasar a/desde "no llega"); ocupación de un área ±5 puntos;
  y proyectos nuevos, pausados o cerrados. El primer informe no tiene con qué comparar y lo avisa.
- **Supuesto mío, a confirmar:** "ocupación de un área" se mide sobre todo el horizonte calculado
  (capacidad y horas ocupadas de las personas de esa área), la misma cifra que da el filtro de Área
  del resumen semanal.

## D40 — Proyectos y cotizaciones con varias áreas (a pedido explícito del usuario, 2026-11-04)

El motor sigue siendo uno solo y el algoritmo no cambió: cada **área (o subárea) de un proyecto con
varias áreas es un item propio del motor**, con sus horas y su pool (D12), como si fuera un proyecto
chico; todas comparten fechas, prioridad y pausas. Un proyecto de una sola área (todos los de antes)
no tiene ninguna fila nueva y da **exactamente** el mismo resultado: se comparó el programa anterior
contra el nuevo sobre los datos reales (items, colaboradores, resúmenes semanal y trimestral,
detalle con 7 filtros distintos, Gantt, cotizaciones e impacto): 35 bloques idénticos.

- **Reglas confirmadas por el usuario:** las horas de las áreas suman siempre las horas del proyecto
  (se pueden cargar como horas o como % del total); cada área reparte lo que tiene libre su propia área;
  el proyecto termina cuando termina su última área; los proyectos existentes siguen con su área y se
  les puede agregar otras editándolos.
- **Horas del motor por área:** las estimadas de esa área (consumidas × 100 / avance) si tiene ambos
  datos cargados, o su presupuesto si no. **El proyecto suma las de cada área** (ejemplo del usuario:
  Diseño 600 h al 10 % con 100 h consumidas = 1.000 h; Simulación 400 h al 100 % = 400 h; total 1.400 h;
  eficiencia = 1.000 / 1.400 = 71,4 %). El **% de avance** del proyecto es el promedio ponderado por el
  presupuesto de cada área (en el ejemplo: 46 %). Un área sin avance cargado cuenta como 0 % en ese
  promedio (**supuesto mío**).
- **Detalle por proyecto:** sin filtro de Área, una fila con las áreas sumadas; con un Área filtrada, solo
  su parte (presupuestadas, consumidas, avance, eficiencia). La columna Área lista todas y el texto se
  ajusta. Doble click: con un área filtrada se edita solo esa; sin filtro se edita el proyecto entero y
  se avisa antes de guardar (el avance se aplica igual a todas las áreas, las consumidas se reparten según
  el presupuesto de cada una, las presupuestadas se escalan en proporción — **definición mía** de qué
  significa editar "el proyecto entero"; esa edición no tiene "deshacer").
- **Una persona representa un área:** en un proyecto con varias áreas, cada asignación aporta al área que
  "representa" (la persona suma su capacidad a esa área y se descuenta de la de su propia área). Si la
  persona es de una de las áreas del proyecto, por omisión representa la suya; si no es de ninguna, tiene
  que elegir. No se puede sacar un área si hay asignaciones que la representan.
- **Datos:** tablas `proyecto_area` y `cotizacion_area` (solo existen filas con 2 o más áreas) y columnas
  nuevas en `asignacion`; migración aditiva e idempotente (verificada sobre una copia de la base original).
  Al convertir una cotización, sus áreas y la forma de cargar cada asignación pasan al proyecto.

> **Nota (D63):** la segunda viñeta de D35 ("tope del 100 % por destino" sobre la suma de dedicaciones) quedó **revertida** por D63; subsiste el tope de la suma de las partes del proyecto.

## D41 — Asignaciones: porcentaje de la persona o del proyecto, y topes (a pedido explícito del usuario, 2026-11-04)

Dos formas de cargar que no se mezclan: **Persona → Proyecto** (porcentaje de su tiempo, o horas — lo de
siempre) y **Proyecto → Persona** (porcentaje de las **horas totales del proyecto**, solo en %). El motor
pasa el % del proyecto a horas (porcentaje × horas del proyecto entero, estimadas si hay seguimiento) y
de ahí lo trata igual que una asignación en horas: no cambia el algoritmo. La fecha estimada de fin
resulta de cuándo hay disponibilidad para hacer esas horas.

- **Topes que bloquean al guardar en un proyecto** (en una cotización solo avisan, como el tope por persona
  de la sección 7): una persona no puede pasar el 100 % de su tiempo en el plazo asignado (ya existía);
  los % del proyecto sumados a las horas cargadas a las personas no pueden pasar de las horas del proyecto.
  El % de la persona en % (sin horas fijas) no cuenta para el tope del proyecto (depende del tiempo).
  Por debajo del 100 % se pide confirmar, como siempre.
- En la pantalla, las sumas se hacen por clase: % de la persona con % de la persona, % del proyecto con
  % del proyecto. La edición en línea de las listas relacionadas conserva todos los campos y avisa
  "Guardado: persona → proyecto"; al cargar una asignación nueva el formulario se vacía y el cartel
  "Asignación cargada: Juan Pérez → MACA" se borra solo a los 5 segundos.

## D42 — Informe con gráficos, y guía de uso actualizada (a pedido explícito del usuario, 2026-11-04)

El informe (D39) suma cuatro gráficos dibujados como SVG y pasados a imagen al armar cada formato (PDF, Word
y Excel): horas ocupadas/libres por semana (con el objetivo), por trimestre, ocupación por área y eficiencia
por proyecto (los 15 más bajos). Dependencias nuevas: `pdfkit` y `docx` (los formatos PDF y Word) y
`@resvg/resvg-js` (pasar los gráficos a imagen). La guía de uso (`public/instructivo.html`) se actualizó con
estados de cotización, ID HubSpot, varias áreas, las dos formas de cargar asignaciones, topes, el Total del
Detalle por proyecto y el informe.

## D43 — Asignaciones: dedicación de la persona y parte del proyecto, a la vez (a pedido explícito del usuario, 2026-11-04)

Reemplaza la elección "una u otra" de D41. El formulario ya no tiene selector "Cargar desde": se muestran siempre los dos
campos, **Persona → Proyecto** (dedicación en % u horas, o vacía = exclusiva) y **Proyecto → Persona** (parte del
proyecto en %, opcional), y se pueden cargar los dos en la misma asignación. Ejemplo del usuario: 8 h por día, 50 %
(4 h por día) en un proyecto de 800 h donde le toca el 50 % (400 h) → 100 días, y la fecha de fin sale de ese ritmo.

- **Motor** (cambio de cálculo pedido y confirmado): la persona aporta cada día su dedicación, pero solo hasta cubrir
  `parte × horas totales del proyecto` (estimadas si hay seguimiento; las del proyecto entero aunque tenga varias
  áreas). Al llegar al tope deja de aportar: se trata igual que cuando concluye otra asignación (su peso se reparte
  entre las que siguen activas, y si no hay otra, su tiempo va al pool de su área). Se corta día por día, así que el tope
  puede cerrarse a mitad de semana. Sin parte del proyecto, nada cambia (verificado: 35/35 bloques idénticos sobre
  los datos reales). Dato nuevo: `asignacion.tope_porcentaje_proyecto` (0 a 1, nulo = sin tope), migración aditiva.
- **Respuestas del usuario:** al llegar al tope la persona deja de aportar y se libera su tiempo; la parte del proyecto
  se combina con dedicación en % **o en horas**; la dedicación puede ir vacía (exclusiva con tope).
- **Topes:** las partes de todas las personas de un proyecto no pueden pasar del 100 % (en una cotización solo avisa);
  con la dedicación en horas más la parte, cuenta lo menor de las dos para esa suma.
- **Supuesto mío (para confirmar):** una asignación vieja cargada solo como "% del proyecto" (D41, sin dedicación) se
  sigue calculando como antes; al editarla, ese valor pasa al campo de la parte del proyecto y la dedicación queda
  vacía (exclusiva con tope), que es lo que el usuario pidió para el caso de dedicación vacía. En los datos reales no
  hay ninguna cargada de esa forma.

## D44 — Parte del proyecto en horas, y ajustes del informe (a pedido explícito del usuario, 2026-11-04)

- **Asignaciones:** la parte del proyecto (Proyecto → Persona) se puede cargar en **% o en horas** fijas (columna
  `tope_horas_proyecto`; una u otra, no las dos). Las horas no cambian si cambian las horas del proyecto; el %
  sí se recalcula. Entre todas las personas de un proyecto, la suma (en % y en horas, convertidas a horas) no puede
  pasar de las horas totales del proyecto (en una cotización solo avisa). Con la dedicación de la persona en horas
  más la parte en horas, para esa suma cuenta la menor de las dos.
- **Tiempo liberado al terminar el proyecto** (consulta del usuario): ya era así y se dejó cubierto con tests: desde la
  fecha estimada de fin, o desde el día siguiente a la fecha de fin real, la asignación deja de consumir capacidad y
  ese tiempo vuelve al pool de su área. No hubo que cambiar el cálculo.
- **Informe:** solo PDF y Excel (se quitó Word y la dependencia `docx`). Cambios significativos: eficiencia ±10 puntos,
  fecha estimada de fin ±14 días, ocupación de un área ±10 puntos (antes 5), y proyectos nuevos, pausados o
  terminados; se mantiene también el cambio de horas ±50 h pedido antes (el usuario no lo nombró en la última lista:
  **pendiente confirmar si se quita**). Gráficos: horas ocupadas y libres por semana de toda la empresa y uno por
  cada área; ocupación por área del **trimestre fiscal en curso**, con cada mes (la semana cuenta en el mes de su
  lunes, igual que el resumen trimestral) y el total del trimestre; eficiencia por proyecto en barras verticales.
  Se agregó la tabla "Tablero - Ocupacion area y mes" (el nombre es corto por el límite de 31 caracteres de las hojas
  de Excel).

## D45 — Correcciones de la validación completa contra la especificación (a pedido explícito del usuario, 2026-11-05)

Se validó toda la app contra `docs/especificacion-original.md` (recuperada del primer mensaje del proyecto) y las
decisiones D1–D44. Quedaron las siguientes reglas, todas confirmadas por el usuario salvo donde se indica.

**Decididas por el usuario en esta vuelta**
- **Tiempo liberado:** cuando un proyecto termina (fecha estimada de fin, o fecha de fin real), la capacidad de cada
  persona que quedaba asignada vuelve al pool de su área **desde el día siguiente**, incluso en la misma semana en
  que termina (antes recién volvía la semana siguiente). Cambio de cálculo en `motor.ts` (Paso 2b: las horas
  "no consumidas" se suman al pool de la persona antes del Paso 3). Sobre los datos reales adelanta la fecha de fin de
  4 proyectos sin asignación directa (entre 3 y 9 días) y cambia las horas de uno más. Con la fecha de fin real ya liberaba día por día.
- **Período de la sobreasignación (7.1):** se mide **por semana**, aunque el motor reparta por día.
- **Parte del proyecto > 100 %:** bloquea también en cotizaciones (reemplaza lo de D41/D44, "en una cotización solo
  avisa"): la suma de partes del proyecto (en % o en horas) de todas las personas no puede pasar de las horas del proyecto.
- **Parámetros** (rangos): eficiencia base mayor que 0 y hasta 1 (el campo se carga como fracción, 0,8 = 80 %; el usuario
  pidió "entre 0 y 100", se interpretó como 0 a 100 %); jornada semanal mayor que 0; objetivos de horas 0 o más;
  (el horizonte entero mayor que 0 se quitó en D54: ya no es un parámetro). Fuera de rango se rechaza al guardar.
- **Celular (375 px):** no se mejora (el usuario dijo que no importa).
- No hay ningún Excel: el importador queda como herramienta de carga inicial que no se usa a diario.

**Correcciones de la sección 13 y de validaciones (la especificación ya lo pedía)**
- **Convertir cotización → proyecto:** cada asignación copiada se valida como si se cargara a mano sobre el proyecto
  (sobreasignación semanal 7.1, tope de horas, baja del colaborador, área representada). Si alguna falla, se rechaza la
  conversión completa, no se crea nada y el mensaje dice a quién y por qué. También se rechaza si ya existe un proyecto
  con ese nombre (mensaje legible en vez de un error de base de datos).
- **Baja de un colaborador (sección 21):** una asignación no puede pasar de su fecha de baja: tiene que terminar ese día
  o antes (si tiene baja cargada, la Fecha hasta es obligatoria). Quien tiene una baja futura sigue disponible para asignar.
- **Proyectos cerrados:** sus asignaciones dejan de contar, desde la fecha de fin real, para la sobreasignación de las
  asignaciones nuevas de la misma persona (antes la dejaban al 20 % hasta editar a mano la vieja).
- **Ausencias:** no se guarda una ausencia sin horas (ni con horas negativas); el alta queda auditada con la persona,
  la semana y las horas.
- **Nombres repetidos:** clientes, colaboradores y proyectos no pueden repetirse aunque cambien mayúsculas, tildes o
  espacios ("akron" = "AKRON").
- **Atajo de colaboradores al armar un proyecto:** las asignaciones creadas no quedan "⚠ Actualizar".
- **Horas faltantes para el deadline (20.2):** se miden con lo que la capacidad ofrecía por día, no repartiendo parejo lo
  consumido en la semana (un proyecto de 19 h con límite el martes falta 1 h, no 11,4 h; si cumple, 0).
- **Auditoría:** borrar una cotización con asignaciones y revertir una conversión dejan una baja por cada asignación;
  pausar un proyecto guarda la fecha límite que se quita.
- **Fecha de "hoy" del servidor:** hora local, no UTC (de noche en Argentina UTC ya es el día siguiente).
- **Parámetros en una base nueva:** `eficiencia_base` (1) figura en la tabla (el motor ya usaba ese valor) para poder
  verlo y editarlo desde el panel. (`horizonte_semanas` figuraba también y se quitó en D54.)
- **Asignaciones viejas ("⚠ Actualizar"):** una asignación que nunca se guardó con el formulario de las dos formas de
  carga muestra un triángulo amarillo (junto al colaborador y en la dedicación, filtro "Solo pendientes de actualizar")
  hasta que se la abre con Editar y se guarda; la edición en línea de las listas no la actualiza. Lo importado desde Excel
  y lo anterior a esta versión queda pendiente. (Columna `asignacion.formato_nuevo`.)

**Pestaña Cotizaciones, factor estacional y pulido (hecho; supuestos del asistente, a confirmar)**
- *Ocupación* = `demanda` del motor (fracción de la capacidad de la semana que piden las asignaciones directas), en %; promedio = media simple semanal, pico = máximo; "semanas sobreasignadas" = las que el motor marca.
- *Impacto por colaborador:* solo personas con horas en las cotizaciones tildadas; las semanas son las de cada persona en que una cotización que la involucra está activa (desde su inicio hasta su fin estimado, o el fin del horizonte) y su demanda difiere de la real.
- *Horas extra necesarias para cubrir la cotización* = suma de `horasSinCubrir` del motor; la nota suma aparte las horas para llegar a las fechas límite. *Horas faltantes para cumplir* (tabla) = `horasFaltantesParaDeadline`, solo con fecha límite y cotización tildada.
- *Impacto por área:* período desde el inicio de la primera cotización hasta el fin estimado de la última; filas = áreas de cada parte de la cotización más las de quienes aportan por asignación directa o por pool (D12).
- Alertas, impactos y déficit no se recortan por los filtros de Área/Subárea/período de la pestaña. Los avisos mostrados son solo los que aparecen o cambian al incorporar las cotizaciones.
- La tabla del factor estacional (n, horas base y netas, primera/última semana, por subárea) está en Resumen trimestral y en Detalle por proyecto.
- Colaborador "vigente" para los desplegables de Asignaciones, Proyectos y Ausencias: sin baja o con baja posterior a hoy.
- **Hallazgo del motor, SIN corregir (decisión del usuario pendiente):** la redistribución de D18 puede ocultar una sobreasignación de cotización cuando una asignación vieja con peso explícito ya concluyó (ver CONTEXTO-COMPLETO.md, 16.2).

**Importador de Excel (corregido; el usuario no lo usa a diario ni tiene Excel hoy)**
- Fechas imposibles son un problema de la fila; una fila vacía no hace perder las siguientes; `actualizar` actualiza de verdad asignaciones y cotizaciones (una asignación actualizada vuelve a "pendiente"; una cotización conserva su estado) y deja auditoría;
  `reemplazar` hace un respaldo automático antes, conserva auditoría, clientes y parámetros editados por usuarios, y no falla con proyectos pausados; las asignaciones importadas se validan con las mismas reglas que el panel (7.1, topes, baja) y los parámetros con los mismos rangos.
- Con el Excel inexistente los comandos y los `.bat` avisan sin error técnico. Pregunta abierta: al reemplazar se pierde el vínculo proyecto-cliente de los proyectos reimportados.

**Reglas que estaban implementadas pero no escritas acá (se documentan ahora)**
- Un feriado no puede caer sábado o domingo ni descontar 0 horas.
- Control de versión optimista: si otra persona modificó el registro, el guardado responde 409 y pide recargar.
  El usuario se elige sin contraseña; sin usuario válido la acción se atribuye a "sistema".
- La auditoría no registra ediciones sin cambios reales.
- Clientes: alta/edición/baja lógica, con migración desde el texto libre anterior; % de facturación con marca de
  "modificado esta semana".
- Bloqueos de borrado: proyecto con asignaciones, área o subárea en uso, cotización convertida. Revertir una conversión se
  bloquea si el proyecto ya se movió (cerrado, con seguimiento, con pausa o con asignaciones distintas).
- Una ausencia por persona y semana (la semana se edita en vez de duplicarla).
- El objetivo trimestral vale 11.500 h en la base real (el valor por omisión del código es 8.840).
- Cuando sobra capacidad de las subáreas y el área tiene proyectos sin subárea, el sobrante se reparte entre esos
  proyectos (regla de reparto en dos etapas de la sección 8).
- Importador: el modo por omisión es `reemplazar`; duplicados idénticos de ausencias se tratan como aviso.

## D46 — Importar ausencias y horas extra desde Excel, eficiencia en % y pestaña Cotizaciones como siempre (a pedido explícito del usuario, 2026-11-05)

- **Importador de ausencias y horas extra** (Datos → Ajustes de horas, botones "Descargar plantilla de Excel" e "Importar desde Excel").
  Formato: hoja "Ausencias" con encabezados en la fila 1 — `Fecha`, `Nombre_Persona`, una columna `Horas_<Tipo>` por tipo de ausencia (Vacaciones, Enfermedad, Estudio, Otros) y `Horas_Extra_Semana` — y una fila por persona y semana (la fecha puede
  ser cualquier día de la semana; se ancla al lunes). Es el mismo formato de la hoja `Ausencias` del Excel original (sección 22), con nombre de persona sin distinguir mayúsculas ni tildes. Hay vista previa antes de guardar.
  Decisiones del usuario para no duplicar: (1) semana ya cargada en la aplicación → elegir **omitir** (por omisión), **reemplazar** (pisa las horas de esa semana) o **sumar** (se agrega a lo que hay), para todas a la vez o una por una; (2) el Excel repite persona y semana →
  se marca como **error** y hay que elegir **sumar las filas** u **omitirlas** (se cargan a mano); no se importa mientras haya repetidas sin elegir. **Supuestos del asistente (a confirmar):** las columnas `Horas_` solo pueden ser de tipos de ausencia que ya existen (una desconocida
  frena el archivo, para no crear tipos por un error de tipeo); las filas con problemas (persona inexistente, fecha inválida, horas negativas o no numéricas, fila sin horas) no se importan y se listan con su número de fila; una fila sin horas es un error.
  La confirmación vuelve a leer la base y a validar con las reglas del panel, va en una transacción y deja auditoría (una fila por ausencia y un resumen `importacion`).
- **Eficiencia base como porcentaje:** se tipea "80" u "80 %" y se ve "80 %"; internamente sigue siendo la fracción 0,8 (la API y el cálculo no cambian). Rango: mayor que 0 y hasta 100 %. El detalle de la auditoría sigue mostrando la fracción.
- **Pestaña Cotizaciones:** el usuario dijo que se habían agregado "muchos datos que no eran necesarios" y pidió dejarla como se veía antes. Quedó: filtros, lista con casillas (con ID HubSpot y Fecha cotizada, sin columna Estado), 3 tarjetas, gráfico de capacidad real vs. con
  cotizaciones e impacto en proyectos reales. Se retiraron de pantalla las alertas de sobreasignación por persona, el impacto por colaborador y por área, las tarjetas extra de 20.3, la columna de horas faltantes, los avisos y el marcador/objetivo del gráfico. Las funciones de
  `vistas.ts` siguen disponibles. **Esto reemplaza los supuestos de pantalla de D45 sobre esas secciones.**

## D47 — Sobreasignación visible, informe sin cambio de horas y cierre de pendientes (a pedido explícito del usuario, 2026-11-05)

- **Sobreasignación que podía quedar oculta (D18 + sección 19):** el usuario pidió "que dé error para que el usuario lo corrija" y eligió **bloquear al guardar en cotizaciones**. Dos cambios: (1) en `motor.ts` la redistribución del peso de una asignación concluida solo
  sube las que siguen activas hasta 1, nunca las achica (antes, con un exceso real, las normalizaba a 100 % y la alerta desaparecía); (2) en `reglas.ts` una asignación a una **cotización** que deje a alguien por encima del 100 % de su capacidad semanal se **rechaza** igual que en un
  proyecto (mensaje con el % total, el exceso, la capacidad libre real y las semanas afectadas). **Esto cambia la regla 7.2 de la especificación original** (en cotizaciones solo avisaba). Consecuencias: las pruebas que fijaban "en cotización solo avisa" pasaron a fijar el rechazo;
  una conversión que deje a alguien sobreasignado se detecta cuando entre la carga de la cotización y la conversión alguien tomó otras horas reales (la validación de la conversión sigue rechazando todo). Sobre los datos reales el cambio de motor no movió ningún resultado (35 bloques idénticos).
- **Informe:** se **desestima** el cambio significativo de horas presupuestadas/estimadas ±50 h (código, umbral, nota del informe, pruebas y guía). Quedan: eficiencia ±10 puntos, fecha estimada de fin ±14 días, ocupación de un área ±10 puntos y proyectos nuevos, pausados o terminados.
- **Área `ZZZ_VALIDACION`:** se deja como está (dato de prueba del usuario).
- **Versionado:** el usuario confirmó hacer el commit con el formato de siempre ("Version N: descripción").

## D48 — Segunda validación completa: correcciones de defectos claros (a pedido explícito del usuario, 2026-11-06)

El usuario pidió "todas las validaciones y verificaciones posibles" (motor, funcionamiento general, visuales, coherencia de datos, limitaciones). Se hicieron tres revisiones independientes (motor y datos; pantallas; límites, API, informe, importadores y documentos) con ~1.470 pruebas nuevas y recorridos en pantalla. Se corrigió **solo lo que era un defecto sin discusión**; las reglas de negocio dudosas quedaron como preguntas (sección 16.2 del archivo de contexto).

- **Fechas que no existen (F-01/F-02/F-03):** `2026-02-31` pasaba el control de formato y rompía después con error interno (500) o se guardaba. Ahora `esFechaReal` (calendario.ts) la rechaza con "no es una fecha valida" en proyectos, cotizaciones, colaboradores, clientes, ausencias, feriados, asignaciones, pausas, cierres, bajas y **fecha cotizada**; también en los filtros y el parámetro `hoy` de la API (respuesta 400/422, nunca 500).
- **API:** un cuerpo con JSON roto responde 400 y uno de más de 5 MB 413, ambos con mensaje en español (antes salía el texto técnico del analizador); el límite del cuerpo pasó de 100 KB a 5 MB porque la confirmación del importador de ausencias puede traer cientos de grupos.
- **Usuarios (ingreso):** "qa ui3" y "QA UI3" (o con espacios de más, o con tildes distintas) son el mismo usuario (mismo criterio que los nombres de colaboradores, clientes y proyectos).
- **Borrar un proyecto que nació de una conversión (F-07):** daba error interno por la clave foránea. Primero se había puesto un rechazo con mensaje; **el usuario lo revirtió el 2026-11-11** (ver D49): ahora se puede borrar como cualquier otro.
- **Asignar a una cotización Inactiva o ya convertida (F-08):** antes el servidor lo aceptaba (solo la pantalla lo evitaba); ahora una asignación **nueva** a esas cotizaciones se rechaza con un mensaje que dice qué hacer. Editar las existentes no cambia.
- **Baja de un colaborador con asignaciones que siguen (H-BAJA/F-05), respuesta del usuario 2026-11-11:** se **rechaza la baja** (dar de baja o editar la fecha de baja) si la persona tiene asignaciones abiertas o que terminan después de esa fecha; el mensaje dice cuáles son (hasta 3 nombres). Una asignación de un proyecto ya cerrado cuenta hasta su fecha de fin real. Editar otros datos de alguien ya dado de baja no se bloquea.
- **Otras respuestas del usuario (2026-11-11):** se **deja el modo WAL** de SQLite (no se cambia a DELETE) y **no se tocan los datos de prueba de la base real** (clientes Rigo/RIGO, proyectos "prueba pausa" y "aaprueba"). Se aprobó **corregir el prorrateo del pool y la fecha de fin** del motor cuando el ítem está activo solo parte de la semana, comparando antes y después sobre los datos reales (ver el apartado "Cálculo del motor" de esta decisión).
- **Pantallas y guía:** ver el detalle en el archivo de contexto (secciones 8 y 16.4): anchos y columnas visibles a 1280 px, mensajes que no se limpiaban, formatos de porcentaje y fecha, contraste y nombres accesibles, baja futura en Colaboradores, cotización convertida sin "Borrar", doble guardado del objetivo trimestral y deshacer en cadena, textos de la guía de uso.
- **Cálculo del motor (aprobado por el usuario el 2026-11-11, "Corregir y comparar"):** (1) **H-POOL:** el pool se reparte **día por día**; un ítem que arranca, cierra o se pausa a mitad de semana solo comparte las horas de los días en que está activo (antes recibía todo el pool de la semana). D5 y la sección 10 ya pedían prorratear. (2) **H-FIN:** si el aporte de la semana no es parejo en los días del ítem, la fecha de fin es el primer día en que lo ofrecido acumulado cubre lo que faltaba; con aporte parejo sigue la proporción de siempre (el `Math.ceil` de H-REDONDEO no se tocó). (3) **H-OFRECIDO:** "ofrecido" es la cuota de la última ronda de redistribución, no la suma de todas. (4) **H-FALTANTES:** las horas faltantes para la fecha límite suman lo que la capacidad ofrecía cada día hasta el límite. **Comparación sobre datos reales** (copia, 16 escenarios): ningún "cumple fecha límite" cambió; 8 de 32 ítems cambian de fecha o de horas, casi todos en 1–2 días; los mayores saltos son Implementación+Capacitación (06/01→26/01/2027) y GARAGE DOOR (08/03→16/03/2027), por cascada de la persona con asignación directa a ambos; "Horas entrenamiento" pasa de 46,2 a 31,7 h consumidas (consumía antes de empezar). **Quedan sin decidir y sin tocar:** H-REDONDEO, H-HORAS-VENTANA, H-HORAS-ABIERTAS, H-GANTT.

## D49 — Se quita la tabla de base histórica del factor estacional; Detalle por proyecto con columnas a elección (a pedido explícito del usuario, 2026-11-11)

- **Se quitó** la tabla "Factor estacional: base histórica por área / subárea y trimestre" de **todas** las vistas (estaba en Detalle por proyecto y en Resumen trimestral): el usuario dijo que no la había pedido. Se sacaron también el componente `TablaFactorEstacional.tsx`, su estilo y el campo `factoresEstacionales` de las respuestas de `/api/vista/proyectos` y `/api/vista/trimestral`. **Se mantiene** el pivot "Factor estacional por Área" (Q1–Q4) del Resumen trimestral, que es otra tabla. La función `auditoriaFactorEstacional` de `vistas.ts` y sus pruebas siguen en el código sin usarse en pantalla (el motor no cambió); si se quiere, se borran.
- **Borrar un proyecto que nació de una conversión (el usuario revirtió el rechazo de D48):** se borra **igual que el resto** (sigue exigiendo que no tenga asignaciones cargadas), y la cotización de origen —que apunta al proyecto— queda **Inactiva y sin proyecto** (respuesta del usuario, 2026-11-11), sin volver a sumar en ningún cálculo. **Queda registro en Auditoría:** una baja de proyecto ("<nombre> (eliminado; nacio de la cotizacion \"<nombre>\")") y una edición de la cotización ("Se elimino el proyecto ... que habia nacido de esta cotizacion: quedo Inactiva y sin proyecto"), con usuario y fecha. Si se usa "Deshacer" (Ctrl+Z) del borrado, el proyecto vuelve con un id nuevo (y su N° de presupuesto) y **se vuelve a vincular con su cotización como estaba** (estado "Proyecto en curso" + vínculo; pedido del usuario, 2026-11-11): `POST /api/datos/proyectos/:id/volver-a-vincular`, que solo lo hace si la cotización sigue tal como quedó al borrar (Inactiva y sin proyecto); si alguien la tocó mientras tanto, el proyecto igual vuelve y la pantalla avisa que no se pudo vincular. También queda auditado. **ID HubSpot, fecha cotizada y N° de presupuesto viven en la cotización y no se tocan** ni al borrar ni al deshacer.
- **Detalle por proyecto — mostrar/ocultar columnas:** botón "Columnas (N de 17)" arriba a la derecha de la tabla, con una casilla por columna y "Mostrar todas". Validaciones: (1) **"Proyecto" no se puede ocultar** (identifica la fila; así la tabla nunca queda vacía); (2) se guardan en el navegador las columnas **ocultas**, no las visibles, para que una columna nueva aparezca sola; (3) lo guardado se revisa al leerlo: claves desconocidas, tipos raros o JSON roto se ignoran y se ve todo, y "Proyecto" nunca queda oculta aunque el dato guardado lo diga; (4) sin almacenamiento del navegador (modo privado) funciona igual, sin recordar; (5) la fila Total se arma solo con las columnas visibles (la leyenda "Total (N proyectos)" va en la primera visible) y suma lo mismo que antes; (6) el mensaje de "sin proyectos" ocupa el ancho de las columnas visibles. Persistencia verificada el 2026-11-11 con clics reales y recarga de la página: la configuración vuelve igual (se guarda por navegador y por dirección: abrir la app desde otra dirección o navegador empieza con todas visibles). Hoy solo se recuerda entre visitas el rango de fechas de los filtros; las demás selecciones de filtro se reinician al recargar. Es solo presentación: no cambia cálculos ni lo que se guarda al editar.

> **Nota (D63):** donde esta decisión dice que el tope del 100 % de dedicación "lo controla solo la pantalla", hoy el servidor controla el 100 % por persona (7.1) y las partes del proyecto; la suma de dedicaciones entre personas de un mismo destino ya no se topa.

## D50 — Correcciones de pantallas y filtros tras la revisión (a pedido explícito del usuario, 2026-11-12)

Salen de la revisión de pantallas y filtros; cada punto lo eligió el usuario. Ninguno cambia el cálculo del motor.

- **Gantt (Colaboradores):** al cambiar Área o Subárea se descartan las subáreas y los colaboradores elegidos que ya no corresponden (antes quedaba "Sin resultados" y el botón mostraba textos internos). En el filtro Colaborador aparece también quien tiene fecha de baja **si todavía tiene barras** (asignaciones a proyectos), con la leyenda "— baja dd/mm/aaaa" (`/api/contexto` ahora manda `fechaBaja`).
- **"Sin subárea" en todas las áreas:** `opcionesDeFiltro` agrega la opción `<Área> (sin subárea)` también cuando es un **proyecto** el que no tiene subárea (antes solo existía si una persona del área no tenía; en Simulacion faltaba y 3 proyectos no se podían encontrar).
- **Cotizaciones:** (1) una cotización tildada **se queda en el listado** aunque el filtro de Área, Subárea o período la dejaría afuera, y se marca "Tildada, fuera del filtro actual" (`filasCotizaciones` agrega `fueraDelFiltro`); la selección ya no se pierde al filtrar. (2) El desplegable Subárea se acota por el Área elegida y descarta lo que deja de corresponder (igual que en el Tablero). (3) "Restablecer filtros" usa `rangoFechasPorOmision` (−26 / +52 semanas), **uno solo** para Tablero, Detalle y Cotizaciones: el rango es compartido y antes Cotizaciones restablecía a −8.
- **Detalle por proyecto:** Hs Extra con **2 decimales** (0,23 ya no se ve "0") y **sin color** cuando el proyecto no tiene fecha límite (antes "0" en verde). Las columnas **Fecha Estimada Fin** (la real si ya cerró; "—" si está pausado), **Estado Proyecto** (por el nombre que se ve) y **Área** (todas las áreas con su subárea) ordenan por lo que muestran (`useOrden` acepta valores de orden por columna). Lo mismo para la columna Área de Cotizaciones.
- **[Reemplazado por D52 el 2026-11-16: ahora todo por fecha exacta]** **Desde / Hasta del Resumen semanal, Resumen trimestral y gráfico de Cotizaciones:** cuenta la **semana completa en los dos extremos** (`pasaSemanaCompleta`): una fecha a mitad de semana incluye esa semana tanto en Desde como en Hasta (antes el Desde la descartaba y el Hasta la incluía). Detalle por proyecto y la lista de Cotizaciones siguen recortando por la fecha de inicio exacta (decisión del usuario: el criterio de Detalle no se toca).
- **Datos → Proyectos:** el filtro Estado tiene **Pausado**, y **En curso excluye** los pausados (mismos tres estados que usa el resto de la app).
- **Tildes en la interfaz:** se corrigieron los textos visibles (etiquetas, botones, mensajes de error y de auditoría): "Área", "Subárea", "Parámetros", "Líneas", "Revertir conversión", "Fecha Límite", "Facturación", etc. **No se tocaron** los datos (nombres como "Simulacion"), los identificadores, las claves internas ni el importador de Excel / ausencias (sus encabezados se comparan con el Excel); tampoco el informe semanal ni el nombre de sus archivos (el programador revisa por nombre si ya se generó). La guía copia ahora las etiquetas con tilde.
- **Nombre del documento de ayuda: "Guía de uso"** (antes aparecía también "Manual de Capacidad").

**Respuestas del usuario que NO cambian nada:** el ejemplo de la pausa del 7 al 14 de febrero es solo un ejemplo; la tabla "Factor estacional por Área" no necesita filtrar por Área; el año del trimestre fiscal no se aclara en pantalla; la guía sigue documentando que la app se usa desde otras PCs (el usuario dijo que "se usa en otro lado").

**Resuelto después, sin cambios (2026-11-12):** (1) Área y Subárea del Resumen semanal **siguen filtrando por la persona**, no por el proyecto: los proyectos ahora pueden abarcar más de un área y filtrar la capacidad por proyecto rompería el cálculo (decisión del usuario). (2) El tope de 100 % de dedicación **lo controla solo la pantalla**, no el servidor: así un valor así nunca llega al servidor, y para corregir datos anteriores alcanza con la advertencia de que hay que modificarlos (decisión del usuario).

## D51 — Vínculo cotización ↔ proyecto y verificación del avance ponderado (a pedido explícito del usuario, 2026-11-12)

El usuario pidió chequear dos cosas y editarlas si no estaban hechas.

1. **N° de presupuesto e ID HubSpot al convertir y al revertir.** Ya estaba hecho que el proyecto nuevo **lleve el N° de presupuesto** de la cotización. Faltaba poder **identificar desde el proyecto de qué cotización nació** (el ID HubSpot no existe en el proyecto). Decisiones del usuario: (a) **mostrar el origen, sin columnas nuevas**: `listarProyectos` agrega `cotizacionOrigen` (id, nombre, N° de presupuesto, ID HubSpot) leído de la cotización cuyo `proyecto_convertido_id` apunta al proyecto, y Datos → Proyectos muestra las columnas **ID HubSpot** y **Cotización de origen** (ordenables) y el buscador las encuentra; (b) **al revertir la conversión**, si el proyecto tiene N° de presupuesto (por ejemplo se cargó en el proyecto después de convertir) **pasa a la cotización**; si el proyecto no tiene, la cotización conserva el suyo; la auditoría de la cotización anota el cambio. El ID HubSpot no se copia ni se pierde: vive siempre en la cotización (sigue siendo único entre cotizaciones). No se agregaron tablas ni columnas.
2. **% de avance y horas consumidas con varias áreas.** Ya estaba implementado y se verificó de punta a punta (servidor → motor → vista) con el caso del usuario: proyecto de 100 h al 50 % / 50 %, un área avanza 10 % → el proyecto muestra **5 %**; el área sin avance cargado cuenta 0 %; las horas consumidas suman; con 30 / 70 el área chica terminada vale 30 %; **filtrando por un área** se ven su % de avance, sus horas consumidas y sus horas presupuestadas. El avance del proyecto es el promedio de las áreas ponderado por sus horas presupuestadas. No se cambió el cálculo; solo se agregaron las pruebas.

## D52 — Hallazgos N-1 a N-5 de la revisión independiente del motor, resueltos por decisión del usuario (2026-11-16)

La revisión independiente del motor (22,6 millones de comparaciones contra un calculador propio, 0 diferencias en la base real) dejó cinco hallazgos que tocaban reglas. El usuario decidió cada uno:

- **N-1 — una asignación abierta dura hasta el fin real o el fin estimado de su proyecto (nunca hasta la fecha límite).** `validarSobreasignacion` (7.1) cierra cada asignación sin fecha "hasta" con el fin real del proyecto si cerró y, si no, con el **fin estimado que calcula el motor** con lo ya cargado más la asignación que se está guardando (`crearBuscadorDeFin` en `reglas.ts`; para una cotización, el fin de su propio escenario). Cada asignación, la nueva y las existentes, se cierra **con lo suyo**: así el resultado ya no depende de cuál se cargó antes (antes una asignación en horas ya cargada tomaba como cierre el de la asignación que se estaba guardando). La asignación que se guarda nunca queda con ventana vacía: se revisa al menos su primer día. **[Para las horas sin fecha "hasta" esto cambió en D53: ya no se convierten a porcentaje.] La conversión de horas (o % del proyecto) a porcentaje NO usa el fin estimado** (sería circular: el fin depende del porcentaje): usa la misma ventana que el motor, hasta el cierre real de la asignación o, si sigue abierta, hasta el final del horizonte que calcula el motor. **Costo:** cada validación corre el motor (≈0,7 s con la base real; 31 validaciones tardaron 21 s), así que guardar una asignación o convertir una cotización con varias asignaciones tarda bastante más que antes. La corrida es perezosa (solo cuando alguna asignación está abierta o en horas).
- **N-2 — días en que la persona no está, fuera de la cuenta.** Al convertir horas a porcentaje, el motor (`capacidadEnRango`) y la validación solo cuentan los días hábiles del rango en que la persona está vigente (entre su alta y su baja); antes contaban todos los días del rango en la semana de ingreso o de egreso. Las ausencias y feriados no cambian (siguen restando horas, no días).
- **N-3 — la cotización es un modelo paralelo y nunca adelanta a un proyecto real.** En el reparto de la dedicación (D18), cuando una asignación concluye su parte liberada se reparte entre las que siguen activas **solo si la que concluyó es de un proyecto**: que termine una cotización ya no reescala hacia arriba las asignaciones reales (antes, con la cotización concluida, el 50 % real de la persona pasaba a llevarse toda su capacidad y el proyecto terminaba antes que sin cotización). La cotización sigue compitiendo por las horas mientras está activa (atrasa, nunca adelanta). Cuando se convierte en proyecto pasa a ser parte de los reales. Con la lista de cotizaciones vacía el resultado es idéntico al modo real. Efecto: en Cotizaciones, "Impacto en proyectos reales" ya no incluye ese adelanto.
- **N-4 — se acepta tal cual:** con varios ítems compitiendo por el mismo pool, la fecha de fin puede dar saltos de 1 a 2 días (H-OFRECIDO). Sin cambios.
- **N-5 — Desde / Hasta por fecha exacta en todas las vistas.** Resumen semanal, Resumen trimestral, gráfico de Cotizaciones, Detalle por proyecto y lista de Cotizaciones comparan Desde y Hasta contra el **lunes (inicio) de cada semana**, tal cual (`pasaSemana`). Se retira el criterio de "semana completa en los dos extremos" que se había hecho en D50 (`pasaSemanaCompleta` ya no existe). Consecuencia que se aceptó: con Desde a mitad de semana, esa semana no entra; con Hasta a mitad de semana, esa semana sí entra.

Pruebas: `src/motor/decisionesN.test.ts` (11 pruebas) y las de `vistas.test.ts` actualizadas a fecha exacta. Se ajustaron 5 pruebas viejas que suponían que una asignación abierta dura hasta la fecha límite (los proyectos de sus fixtures tenían pocas horas y terminaban antes del choque que querían probar): se les subieron las horas para que el proyecto siga en marcha. Con la base real: las 31 asignaciones cargadas siguen siendo válidas y el motor real no marca sobreasignaciones.

**H-REDONDEO se corrigió en D64.** (H-HORAS-VENTANA y H-GANTT se corrigieron en D59.)

## D53 — Dedicación en horas sin fecha "hasta": consume las primeras horas disponibles de la persona (2026-11-16)

Decisión del usuario, a raíz de la consulta sobre el horizonte automático: "sin fecha hasta, 100 h deberían consumir las primeras 100 h disponibles de la persona, no cambiaría según el horizonte". Reglas confirmadas:

- Una asignación cargada en horas (o como % del proyecto, que son horas) **sin fecha "hasta"** ya **no se convierte a porcentaje**. Queda **sin peso** (igual que una dedicación vacía, D18) y con un **tope de esas horas** (`esAbiertaEnHoras` en `motor.ts`: peso `null` + `topeHoras` = horas; si además tiene un tope de horas del proyecto, vale el menor).
- **Reparto:** respeta los porcentajes explícitos que la persona tiene en otras asignaciones; lo que queda lo reparte en partes iguales con las otras asignaciones sin porcentaje; si no tiene otras, usa el 100 % de sus horas disponibles. Consume día a día y **termina sola** al completar las horas; su tiempo liberado vuelve al pool y **no reescala hacia arriba** los porcentajes que otras asignaciones tenían definidos (se respeta lo definido).
- **Con fecha "hasta" no cambia nada:** se convierte a porcentaje con la capacidad de la persona en ese período.
- **Validación de guardado (7.1):** una asignación en horas sin "hasta" no suma como porcentaje y nunca sobreasigna por sí sola (como una dedicación vacía), y ya no corre el motor para ella. Se quitó `finDelHorizonte` de `crearBuscadorDeFin` (`reglas.ts`). Efecto lateral: las 31 validaciones de la base real bajaron de 21 s a 8 s.
- **Resuelve** H-HORAS-ABIERTAS y la pregunta P-4. El horizonte ya no interviene en ninguna conversión de horas a porcentaje.
- **Pantalla Asignaciones:** el texto de ayuda de "horas asignadas" explica las dos situaciones (con y sin "hasta"); una fila en horas sin "hasta" no cuenta como porcentaje fijo en las sumas del grupo y cuenta como "sin porcentaje" para la etiqueta "dividido en partes iguales".
- **Pruebas:** `decisionesN.test.ts` (+9, bloque D53). H-HORAS-ABIERTAS y P-4 pasan de `it.fails` / "comportamiento actual" a pruebas normales. El contraejemplo de fast-check de `propiedades.test.ts` ("incluso puede ADELANTAR a un item") se reescribió con un 40 % explícito en lugar de las 100 h abiertas: con la regla nueva ese ejemplo ya no producía el adelanto, y con el 40 % sí (13/04 sin la cotización extra contra 16/03 con ella).
- **Base real:** no tiene asignaciones en horas (las 31 son en %), así que ningún resultado actual se movió.
- **Supuesto aplicado sin consultar (revertible):** el "% del proyecto" de la carga vieja, sin "hasta", se trata igual que las horas (el motor ya lo trataba como horas). No hay datos reales con esa carga.
- **Horizonte automático:** resuelto en D54.

## D54 — Horizonte de proyección automático; se quita el parámetro (2026-11-16)

Decisión del usuario ("sí, y sacá el campo donde se decide el valor de horizonte en semanas"), después de D53. Qué se hizo:

- **El horizonte ya no es un parámetro.** Se quitó `horizonteSemanas` de `Parametros` (`tipos.ts`), de la pantalla Parámetros, de los valores por omisión de la base, de la validación de rangos, del importador de Excel, de la verificación contra Excel y del informe por consola. Al abrir una base que todavía lo trae, `sembrarCatalogos` (`db.ts`) borra la fila `horizonte_semanas` (idempotente). Un Excel viejo que traiga `horizonte_semanas` se importa igual: la fila se ignora con un aviso. La etiqueta del parámetro se conserva en `ETIQUETAS_PARAMETRO` solo para que Auditoría siga mostrando bien los cambios viejos.
- **Cómo se calcula ahora** (`calcular` en `motor.ts`, cuando `opciones.horizonteSemanas` no viene): se prueba un primer horizonte según las fechas cargadas (inicios, fechas límite y fechas de las asignaciones, más 8 semanas, entre 12 y 52); si queda algún item sin fin, se duplica hasta que no queda ninguno o hasta el **tope de 260 semanas (5 años)**. Si al ampliar ningún pendiente terminó ni recibió una sola hora más (sin personas, sin capacidad, pausados), se corta ahí en vez de seguir hasta el tope. Para terminar, el resultado se recorta al **fin del trimestre fiscal siguiente al de la última semana en que algún item recibe horas** (decisión del usuario: "que se acorten hasta el trimestre siguiente a cuando tenemos dato"; así el Resumen trimestral siempre muestra un trimestre completo después del último dato). `finDelTrimestreSiguiente` en `calendario.ts`. El horizonte es siempre función de los datos: mismos datos, mismo resultado.
- **No cambia ninguna fecha ni ninguna hora:** el cálculo avanza hacia adelante, así que las semanas de antes no dependen de las de después. Comprobado sobre la base real (copia en solo lectura): fecha de fin y horas de los 40 items idénticas con el horizonte automático, con 52 semanas y con 260 semanas.
- **Lo que sí cambia, y se ve:**
  - Se calculan menos semanas hacia adelante: con la base real, 105 en lugar de 116 (hasta el 30/08/2027: lo último termina el 16/03/2027, en Q3, y se completa Q4). Un proyecto que tarda más de 52 semanas ahora muestra su fin (antes figuraba "no llega").
  - El **Resumen trimestral** muestra hasta el trimestre siguiente al último dato (el que queda a medias en el borde se sigue descartando, pero el horizonte ahora termina justo al cierre de un trimestre).
  - Las cifras que se miden "sobre todo el horizonte calculado" (ocupación de cada área del informe semanal, filtro de Área del resumen semanal) ahora promedian sobre un período más corto: suben un poco, y varían cuando se carga o termina un proyecto largo.
  - Los textos "no llega en el horizonte" pasaron a **"no tiene capacidad suficiente"** (primero se probó "no llega a terminar") (pantallas, informes y avisos; el aviso del motor dice "en el plazo calculado"). Un item sin fin quiere decir que no termina en 5 años al ritmo actual, o que no tiene a nadie ni capacidad para trabajarlo.
- **Las pruebas** que necesitan un horizonte fijo lo siguen pasando como opción del motor (`horizonteSemanas`); las de rangos del parámetro se reemplazaron por: "ya no existe", "una base vieja lo pierde al abrirse" y "el Excel viejo lo ignora con aviso". Pruebas nuevas en `horizonteAutomatico.test.ts` (11): hasta el fin + margen, mismas fechas y horas que con el tope, más de 52 semanas, sin nadie que lo trabaje, avanza pero no termina, deja de recibir horas a mitad de camino, sin proyectos, arranque lejano, con cotizaciones, determinismo. El hallazgo F-10 (horizonte sin tope superior) desaparece junto con el parámetro.
- **Velocidad (decisión del usuario: "que recupere velocidad siempre que no modifique los resultados"):** el horizonte automático hace 2 o 3 pasadas del motor, así que se aceleró el motor por dentro. El perfil mostró que más de la mitad del tiempo se iba en validar y reconstruir las mismas fechas una y otra vez (`aFecha`, `aISO`, `sumarDias` en `calendario.ts`); ahora las fechas ya validadas se recuerdan (memoria acotada a 100.000 entradas). Solo es velocidad: la huella (hash) de los resultados del motor sobre la base real, con 20, 52, 130 y 260 semanas, real y con todas las cotizaciones, es idéntica antes y después. Medido sobre la base real: una corrida de 52 semanas fijas pasó de ~370 ms a ~78 ms; la automática de ~1.200 ms a ~250 ms (antes de D54 una corrida tardaba ~320 ms); las 31 validaciones de la base real de 8 s (13 s con el horizonte automático) a 2,3 s.

- **Inicio del histórico (decisión del usuario, 2026-11-16, opción 1):** la primera semana que calcula el motor sigue siendo el lunes de la fecha de inicio más antigua entre los proyectos y cotizaciones cargados (sin cambios desde la Version 4). Con los datos actuales es el 01/09/2025. **No se fija como constante**: cargar un proyecto anterior (por ejemplo en agosto de 2025) es válido y extiende el histórico hacia atrás (probado en memoria sobre la base real: la primera semana pasa al 04/08/2025, sin alertas; un proyecto existente se mueve solo porque comparte capacidad con el nuevo). La contrapartida, aceptada: si se borra o se cambia la fecha del proyecto más antiguo, el inicio se corre. Alternativa descartada: fijar el 01/09/2025 como mínimo (dejaría fuera lo anterior y obligaría a definir qué hacer con un proyecto que empieza antes).

## D55 — Objetivo de ocupación en porcentaje de la capacidad base (2026-11-16)

Pedido del usuario: "Objetivo de horas ocupadas (h/semana) y por trimestre, ¿podría dejarse en porcentaje? Sería el 80 % pero que se pueda modificar como ahora". **Reemplaza a D22** (que lo definía como un valor absoluto en horas). Respuestas del usuario a las tres consultas: base **"capacidad base"**, **"un solo porcentaje"**, valores viejos **"empezar en 80 %"**.

- **Un solo parámetro:** `objetivo_ocupacion` (se guarda como fracción, 0,8 = 80 %; se escribe y se ve como porcentaje, igual que la eficiencia base). Reemplaza a `objetivo_horas_semana` y `objetivo_horas_trimestre`. Rango: 0 a 100 % (0 lo desactiva). `Parametros.objetivoOcupacion` en `tipos.ts`.
- **Cómo se calcula:** el objetivo de cada semana es **el porcentaje por la capacidad BASE** de las personas que pasan el filtro (sus horas, sin descontar ausencias, feriados, eficiencia ni factor estacional: `horasBase`); el del trimestre es el mismo porcentaje por la capacidad base de todas sus semanas. Como la base es aditiva, **la suma de los objetivos de las áreas es exactamente el del total**, y ya no hay prorrateo (se eliminaron `proporcionFiltrada` y `objetivoProrrateado`). Los filtros de estado, proyecto y cotización no recortan personas, así que no lo cambian. La línea del objetivo ya no es plana: sube y baja con la cantidad de personas vigentes.
- **Valores viejos:** al abrir una base, `sembrarCatalogos` crea `objetivo_ocupacion` en 80 % y **borra** `objetivo_horas_semana` y `objetivo_horas_trimestre` (idempotente). Los valores anteriores (680 h/semana y 11.500 h/trimestre en la base real) quedan solo en Auditoría y en los respaldos de `datos\\_respaldos`. La etiqueta de los parámetros viejos se conserva en `ETIQUETAS_PARAMETRO` para que Auditoría siga mostrándolos bien.
- **Excel de origen:** la fila `punto_de_equilibrio_horas` ya no se importa (aviso "D55"); la importación agrega `objetivo_ocupacion` en 80 % si falta y nunca pisa un valor editado.
- **Pantallas:** Parámetros muestra "Objetivo de ocupación (%)"; el Resumen trimestral conserva el campo con **doble clic** (ahora "Objetivo de ocupación", porcentaje de 0 a 100); las leyendas dicen "Objetivo (80 % de la capacidad base)"; las tarjetas y los informes (PDF, Excel, consola) hablan en porcentaje, y las columnas de horas "Objetivo (h)" siguen igual, ya calculadas. La API acepta `objetivoOcupacion` (0 a 1) como vista previa sin guardar en las dos vistas.
- **Efecto a tener en cuenta:** con 80 % de la capacidad base, el objetivo de la base real pasa de **680 h/semana a unas 1.300 h/semana** (hoy hay ~35 personas de 45 h: 80 % de 1.620 h base). Los 680 h equivalían a ~42 % de la base. Se edita desde Parámetros o desde el Resumen trimestral.
- **Pruebas:** bloques de objetivo de `vistas.test.ts` reescritos (semanal y trimestral: porcentaje, base sin descuentos, suma de áreas = total, 0 y negativos); la invariante de vistas de `propiedades.test.ts` usa el porcentaje y verifica la suma de áreas y subáreas contra el total sin excepciones; rangos, migración de base vieja, importación del Excel viejo y edición como porcentaje en `correcciones`, `limites`, `validacionDatos`, `coherenciaDatos`, importador y `parametros.test.ts`. 1.569 pruebas en verde.

## D56 — Validación completa de valores y cálculos, con ejemplos hechos a mano (2026-11-16)

Pedido del usuario: "validá y verificá todos los valores y cálculos posibles, tanto de interfaz como de motor, con ejemplos". Resultado: **no apareció ningún error de cálculo**. Qué se verificó:

- **Ejemplos a mano (28, permanentes) en `ejemplosVerificados.test.ts`:** cada uno trae la cuenta en el comentario. Capacidad (45 h x 0,8 con feriado, vacaciones y horas extra = 36 / 28,8 / 32,4 h; feriado escalado por jornada; alta y baja a mitad de semana; capacidad nunca negativa), fecha de fin (90 h = 16/01; 100 h = martes 20/01; al 50 % = 30/01; con eficiencia 80 %; con feriado = 19/01; inicio futuro), reparto (60 %+40 % = 27 h y 18 h y D18 reescala a 45 h; partes iguales; pesos 3 y 1 = 67,5 h y 22,5 h; sobreasignación 140 %), horas sin "hasta" (45+45+10 h con cualquier horizonte; con otro proyecto al 50 % = 22,5 h/semana), pool (90 h en la semana 0), horizonte automático (fin 16/01 -> último lunes 25/05/2026, Q2 y Q3 completos), vistas (capacidad 135 h, ocupadas 45 h, objetivo 0,8 x 135 = 108 h, faltan 63 h, áreas 36 h + 72 h = 108 h, objetivo trimestral, detalle por proyecto) y cotización que no mueve proyectos reales. Todos coinciden con el motor (la única diferencia inicial fue un error de lectura mío: las horas "directas" no incluyen las del pool).
- **Base real, en solo lectura:** (a) los invariantes del motor (conservación de horas, capacidad, fechas, topes, tiempo liberado y pool, varias áreas, coherencia entre vistas) dan **0 problemas** con horizonte automático, con 52 semanas y con 260, con y sin las cotizaciones activas; (b) la **capacidad de 3.772 semanas-persona recalculada aparte con SQL** (base por alta/baja, feriados escalados, ausencias, horas extra, eficiencia, factor estacional en semanas futuras) coincide con el motor sin ninguna diferencia; (c) la fecha de fin de los proyectos simples (una sola persona y una sola asignación abierta, sin pausas) recalculada día a día coincide con el motor; (d) la huella (hash) de los resultados con 20, 52, 130 y 260 semanas es idéntica antes y después de la aceleración (D54).
- **Interfaz, contra la API, en una copia aislada de la base real:** las 4 tarjetas del Resumen semanal (horas por vender, ocupadas y % de ocupación, capacidad total y semanas, horas para llegar al objetivo y semanas bajo el objetivo); las 7 filas del Resumen trimestral (capacidad, ocupadas, libres y % de ocupación) y el objetivo de cada trimestre igual a la suma de sus semanas; las **28 filas del Detalle por proyecto** (fecha estimada o real de fin, fecha límite, semanas de atraso, cumple, horas extra); y la pestaña Cotizaciones (fechas de inicio y fin, horas potenciales 240 h, impacto +7, +12 y +5 días en proyectos reales). Todo coincide.
- **Datos reales que el auditor de coherencia marca (no se tocaron, son datos del usuario):** (1) una asignación de Alejandro Carreras en "Shapecorp Endeavor Roll Forms" termina el 25/08/2026, antes de que el proyecto empiece (07/09/2026), así que nunca aporta horas; (2) el proyecto de prueba "prueba pausa" tiene pausas superpuestas el mismo día (24/09/2026); (3) el cliente "Rigo" está dado de alta dos veces (Rigo, de baja, y RIGO, vigente). Además hay avisos esperables (26 asignaciones en el formato anterior, 5 con fecha derivada, 6 proyectos sin asignaciones que cubre el pool, 2 con horas finales estimadas muy por encima del presupuesto, personas con baja cargada).
- **Dato para tener en cuenta:** el proyecto "proy" (300 h, área sin personas) no tiene capacidad: figura "no tiene capacidad suficiente" en las pantallas; es un proyecto de prueba de la base real.

## D57 — Arranque más rápido, sin cambiar ningún resultado (2026-11-17)

Pedido del usuario: "¿por qué demora en abrirse? optimizalo sin modificar los resultados". **Causa medida:** `node_modules` está en el disco de red (NAS) y leer las librerías al arrancar tarda mucho: `exceljs` 8–28 s, `pdfkit` 3–4 s, `express` 4–7 s, `zod` 1–11 s (según el estado del caché del NAS). El cálculo en sí no es el problema (datos 0,35 s, primer cálculo 1,6 s) y la pantalla carga en menos de 1 s con Vite en caliente. Además, el lanzador abría el navegador a los 8 s fijos, antes de que la aplicación estuviera lista.

- **`exceljs` y `pdfkit` se cargan recién al usarlos** (import dinámico en `informeFormatos.ts`, `importarAusencias.ts` y `importador/planilla.ts`; en el resto quedan solo como tipos). El servidor ya no las lee al arrancar: la carga de módulos bajó de ~17 s a ~6 s con el NAS en caliente (en frío la diferencia es mayor). El **primer** informe o importación de ausencias de cada ejecución tarda unos 10 s más porque ahí se cargan (la segunda vez, 2,7 s el Excel y 3,4 s el PDF).
- **`0-Abrir aplicacion.bat` espera a que respondan** el servidor (3001) y la pantalla (5173) antes de abrir el navegador, en vez de 8 s fijos (si en 5 minutos no responden, lo abre igual).
- **Verificado:** 41 archivos, 1.597 pruebas en verde, `tsc` limpio; en el servidor real, informe Excel y PDF (firmas válidas), plantilla de ausencias y su análisis (plantilla vacía y archivo inválido) responden bien. Ningún resultado de cálculo cambia: solo cambia cuándo se leen las librerías.
- **No se hizo (decisión del usuario, cambian cómo se instala/lanza):** pasar `node_modules` al disco local de cada PC y empaquetar el servidor en un solo archivo. Son las dos mejoras que más quedan por ganar.

---

## D58 — Aviso al cargar una asignación con fechas que no corresponden con el proyecto (pedido del usuario, 2026-11-19)

**Pedido:** "que cuando vaya a cargar una asignación con fecha que no corresponda con el proyecto, me avise". Surgió de que el Gantt mostraba 3 barras que empezaban antes del proyecto (hallazgo H-GANTT): las fechas de esas asignaciones estaban mal cargadas.

**Decidido por el usuario (consultado):** se avisa cuando (1) la fecha **desde** es anterior al inicio del proyecto, (2) la fecha **hasta** es anterior al inicio del proyecto y (3) la asignación se pasa de la **fecha límite** del proyecto. El aviso **deja continuar** ("Guardar igual" o "Cancelar"), no bloquea. No eligió avisar por el fin real del proyecto (cerrado).

**Implementación:** `avisosDeFechasDeAsignacion` (`src/web/datos/avisosDeFechas.ts`, función pura) llamada desde `guardar` en `PanelAsignaciones.tsx`. Solo vale para asignaciones a **proyectos** (no a cotizaciones: supuesto mío, a confirmar, porque el pedido hablaba de proyectos). Con la fecha desde vacía no avisa (vale el inicio del proyecto). Una asignación abierta (sin hasta) no avisa por la fecha límite. Si además corresponde el cartel de "Dedicación menor al 100 %", ambos van juntos en un solo cartel (un cartel no puede abrir otro al confirmarse). Solo cambia la pantalla de carga: **no toca el motor, el servidor ni los datos**; el motor ya recortaba lo que cae fuera de la ventana del proyecto (comprobado sobre la base real: 0 horas antes del inicio en los 40 proyectos y cotizaciones).

**Verificado:** 7 pruebas nuevas (`avisosDeFechas.test.ts`), `tsc` limpio, y en pantalla sobre una copia aislada de la base (borrada después): fecha desde 10/08 con inicio 26/08 muestra el cartel combinado con la dedicación; Cancelar no guarda (31 asignaciones); Guardar igual guarda (32); sin fechas fuera de rango sale solo el cartel de dedicación de siempre. Datos reales intactos (31 asignaciones, sin usuario de prueba).

**No se hizo:** el Gantt seguía dibujando la barra desde la fecha cargada (corregido después, D59) y los datos dudosos de la base real no se corrigieron (son de quien carga).

---

## D59 — H-HORAS-VENTANA y H-GANTT corregidos; tags de despliegue renombrados (pedido del usuario, 2026-12-22)

**Pedido del usuario:** "corregí horas ventana y h gantt" y "editá los nombres de los tags sin perder la trazabilidad".

- **H-HORAS-VENTANA (validación 7.1, `reglas.ts`):** la conversión de una carga en horas (o % del proyecto) con fecha "hasta" a porcentaje ahora cuenta la capacidad **solo en los días en que el destino está activo**, igual que el motor: desde el inicio del proyecto (o de la cotización), hasta su fin real y sin las pausas (`ventanasDelDestino`, mismo cálculo que `ventanasActivas` de `motor.ts`). Antes contaba desde la fecha desde de la asignación aunque el proyecto arrancara después y el panel aceptaba lo que el motor veía sobreasignado (ejemplo: 76 h entre el lunes 05/01 y el viernes 16/01 en un proyecto que arranca el miércoles 07/01: el panel decía 95 % y el motor 118,8 %; ahora el panel la rechaza). Es más estricto: una carga en horas que antes pasaba puede rechazarse. Sobre la base real: las 31 asignaciones dan el mismo resultado que antes.
- **H-GANTT (`filasGantt`, `vistas.ts`):** la barra empieza **lo más tarde** entre el inicio de la asignación y el del proyecto (el código elegía la más temprana, al revés de lo que dice el comentario de `FilaGantt`). **Supuesto mío, a confirmar:** una asignación que termina **antes** de que arranque su proyecto nunca aporta horas y **ya no se dibuja** (antes dibujaba una barra anterior al proyecto). Solo cambia el dibujo del Gantt: el motor no se tocó.
- **Comparación antes/después sobre una copia de la base real:** fechas de fin y horas de los ítems, alertas de sobreasignación y validación de las 31 asignaciones, idénticas. Solo cambian 5 barras del Gantt: la de Shapecorp (Alejandro Carreras, 22/06–25/08, anterior al proyecto) desaparece y la otra pasa a empezar el 07/09; Fabricio Arenas (GARAGE DOOR e Implementación+Capacitación) y Tiziana Zezular (Facilidades Celda KP1) empiezan ahora cuando arranca su proyecto.
- **Pruebas:** H-HORAS-VENTANA y H-GANTT-1/2 pasan de `it.fails` a pruebas normales; se actualizó la prueba de `vistas.test.ts` que fijaba la regla de "la más temprana" y la invariante del Gantt de `propiedades.test.ts` (cuenta las barras dibujables).
- **Tags de despliegue:** renombrados de `lista-para-deploy-*` a `listo-para-deploy-*` (lo que pide `CLAUDE.md`), **cada uno sobre el mismo commit**: `-2026-09-25` → 9296733, `-2026-09-29` → b3b035c, `-2026-11-17` → 6a58f3d (Version 6), `-2026-11-17b` → 5e76a1d (favicon). No se tocó ningún commit. No hay repositorio remoto, así que no hay nada más que actualizar.

---

## D60 — Aviso al asignar a un proyecto cuyo fin estimado ya venció (pedido del usuario, 2026-12-22)

**Origen:** el usuario pudo cargar 60 % y 90 % para la misma persona sin ningún aviso. Causa (medida sobre una copia de la base real): una asignación sin fecha "hasta" dura hasta el fin estimado de su proyecto (D52/N-1, **se mantiene**), y los 20 proyectos abiertos tienen un fin estimado vencido (el más tardío, el 21/12/2026) porque no tienen avance ni horas consumidas cargados (D10 supone el plan cumplido). Una asignación que empieza hoy cae después de todos esos fines y la validación 7.1 la da por terminada. Con las ventanas estimadas superpuestas, la validación sí rechaza: 95 de 95 pares probados al 60 % + 90 %.

**Decidido por el usuario:** la fecha de una asignación sin fechas debe seguir **dinámica y vinculada a la fecha estimada de fin del proyecto** (sin cambiar D52), y para el caso del fin vencido **solo avisar**, no bloquear.

- **Aviso:** al cargar una asignación a un **proyecto**, si su fin estimado es anterior al comienzo de la asignación (el mayor entre la fecha desde y hoy), sale el cartel de siempre ("Guardar igual" / "Cancelar", junto con los de D58): *según el cálculo el proyecto termina (o terminó) el dd/mm, antes de que esta asignación empiece; no le aportaría horas y no se controla su sobreasignación; cargá el avance y las horas consumidas*. No avisa si el proyecto está pausado ni si no tiene fin estimado ("no tiene capacidad suficiente"). **Cotizaciones (el usuario pidió incluirlas, 2026-12-22):** también avisan, con la fecha de fin estimada que calcula el motor con todas las cotizaciones Activas incorporadas (supuesto mío: como las cotizaciones compiten entre sí por capacidad, el fin depende de cuáles se incorporen; se usa el conjunto completo); el texto cambia a "la cotización termina…" y no repite los avisos de fechas de proyecto de D58, que siguen solo para proyectos.
- **Dato:** `/api/datos/todo` agrega a cada proyecto y cotización `fechaFinEstimada` (la última de sus áreas), leída del mismo resultado en memoria del motor que usan las demás vistas (24.5); no se calcula en pantalla ni se guarda en la base.
- **No cambia ningún cálculo, validación de guardado ni dato.** Solo pantalla y un campo nuevo en la lectura.
- **Probado** sobre una copia aislada de la base real (borrada después): GARAGE DOOR (fin 21/12) con una persona al 60 % muestra el aviso, Cancelar no guarda (siguen 31 asignaciones). 4 pruebas nuevas en `avisosDeFechas.test.ts`.
- **Sin resolver, esperan respuesta del usuario:** cerrar automáticamente las asignaciones al cerrar un proyecto (con confirmación) y la suma por destino de la pantalla, que cuenta asignaciones viejas.

---

## D61 — Al cerrar un proyecto, sus asignaciones terminan ese día (pedido del usuario, 2026-12-22)

**Pedido:** "cuando el proyecto se cierra, se deberían cerrar las asignaciones automáticamente (con una confirmación)".

- **Regla:** al completar la fecha de fin real (botón *Cerrar proyecto* o formulario de edición, cuando la fecha cambia), toda asignación del proyecto con `fecha_desde <= fin real` y `fecha_hasta` vacía o posterior pasa a tener `fecha_hasta = fin real`. Las que terminan antes no se tocan. **Asignaciones que empiezan después del cierre (decidido por el usuario):** no se tocan, pero (a) el cartel de cierre y el aviso posterior dicen que *no están siendo contempladas*, (b) **no se puede cargar** una asignación nueva (ni guardar una existente) a un proyecto cerrado con fecha desde posterior a su fin real (el servidor la rechaza: "no sería contemplada"), y (c) el cierre **sí se permite**. Cambia el comportamiento anterior documentado como pregunta abierta en `limites.test.ts`.
- **Cálculo:** no cambia ninguno. El motor, la validación 7.1 y el Gantt ya cortaban la vigencia en el fin real (D52); la prueba compara el resultado del motor con y sin la fecha escrita.
- **Todo en una transacción**, con una fila de Auditoría por asignación y la cantidad anotada en la fila del cierre.
- **Fecha elegida (decidido por el usuario):** el cartel de *Cerrar proyecto* recalcula la lista de personas afectadas con la fecha que se elige en el selector (no con la de hoy); el servidor corta en esa fecha. La **pausa** ya respetaba la fecha elegida (el motor excluye la ventana pausada desde esa fecha) y no cierra asignaciones.
- **Pantalla:** el cartel de *Cerrar proyecto* lo avisa y lista las personas afectadas. Desde el formulario no hay cartel previo, solo un aviso al guardar (**decisión mía por tamaño del cambio; a confirmar si querés cartel también ahí**). Ctrl+Z devuelve el proyecto y las asignaciones.
- **Reabrir a mano (decidido por el usuario):** al guardar el formulario con la fecha de fin real vaciada, si hay asignaciones que terminaron ese día se pregunta (casilla marcada por defecto) si se reabren también. Si sí, cada asignación recupera la fecha *hasta* que tenía antes del cierre, leída de su última fila de Auditoría "terminó al cerrarse el proyecto"; las que no se cerraron por el cierre no se tocan. Si no, quedan como están. Ctrl+Z de la reapertura vuelve a cerrarlas.
- **No cubierto:** la reimportación desde Excel (24.6) no cierra asignaciones porque el Excel no trae asignaciones; reabrir un proyecto a mano no reabre sus asignaciones.
- **Datos reales:** se revisó (solo lectura) la base real: sus 11 asignaciones en proyectos cerrados ya terminan antes o el día del cierre; ninguna queda abierta ni posterior, así que no hubo nada que cerrar. La suma por destino de la pantalla (que cuenta asignaciones viejas) **no se tocó**: se ve si el problema persiste.
- **Probado:** 12 pruebas en `cierreDeAsignaciones.test.ts` y en pantalla sobre una copia aislada (borrada): lista del cartel según la fecha elegida, cierre con fecha distinta de hoy, Ctrl+Z, pregunta y reapertura a mano, rechazo de una asignación posterior al cierre.

---

## D62 — Informes con las plantillas de DESCAR (pedido del usuario, 2026-12-22)

**Pedido:** que los informes descargables de la pestaña Auditoría usen la plantilla de Word y la de Excel que pasó el usuario. **Decidido por el usuario:** solo Excel y PDF (el Word **no** vuelve, D44 se mantiene); el Excel usa la plantilla de Excel y el PDF **imita el diseño de la plantilla de Word**; el informe automático de los lunes usa el mismo formato; los campos son fijos de la app.

- **Excel:** parte de la plantilla real (`src/servidor/plantillas/informe.xlsx`, con su banner). **Cada hoja** repite el encabezado de la plantilla: *Proyecto* = título del informe, *Cliente* = DESCAR Argentina, *Fecha de actualización* = fecha del informe, *Revisión* = número de informe, y en el recuadro de abajo el nombre de la sección y el responsable. Las tablas arrancan en la fila 14, desde la columna C (la B de la plantilla es muy angosta; C, D y E son las anchas, para el texto). **Se pierde un detalle:** el rectángulo de degradé que la plantilla superpone a la derecha del banner (la librería de Excel no conserva las formas dibujadas); el banner en sí se ve completo. **No pude abrir el Excel generado en Excel real**: se comprobó releyéndolo con la misma librería.
- **PDF:** hoja A4 vertical como la plantilla de Word, con sus imágenes (`portada.jpg`, `fondo.png`): **portada** como la del Word (título en negrita con línea debajo, subtítulos en cursiva 4F81BD, fecha, responsable y revisión abajo; Helvetica porque Aptos no se puede incluir), **índice** con puntos guía y la página de cada sección, y **páginas de contenido sobre el mismo fondo del Word** (arte arriba a la izquierda y logo, sitio y sellos abajo) con el número de página abajo a la derecha. Medidas tomadas del PDF de la plantilla que pasó el usuario. Antes era horizontal; las tablas anchas se aprietan más (hasta 15 columnas) y los títulos de columnas angostas pueden partirse.
- **Campos (decisión del usuario: fijos de la app):** Responsable = quien exporta; "Automático" en el de los lunes. **Revisión** (supuesto mío): cantidad de informes semanales guardados, contando el que se genera; una exportación a pedido lleva el número del próximo informe semanal, sin guardar nada.
- **No cambia ningún dato ni cálculo:** el informe es el mismo (D39), solo cambia cómo se dibuja.
- Las plantillas originales quedaron en `src/servidor/plantillas/` (imágenes y Excel). Para actualizarlas, reemplazar esos archivos.

---

## Pendientes de definir (NO decidir por cuenta propia)

- ~~**P1** — Estructura real del Excel de origen.~~ **RESUELTO.** Archivo recibido y analizado:
  `E:\Proyectos\DESCAR Argentina\Gestión de la calidad\7-Planificacion de Proyectos\Capacidad\Disponibilidad_Descarr.xlsx`
  Ver la sección "Estructura real del Excel de origen" más abajo.
- **P2** — Estética de las vistas de la sección 20 (colores, estilo exacto de gráficos y de la
  alerta de sobreasignación). El **contenido y los filtros** de cada vista sí son obligatorios y
  están definidos en el documento; la estética se confirma antes de darla por definitiva
  (sección 24.4).
- ~~**P3** — Qué reserva exactamente una asignación directa.~~ **RESUELTO por D18.**

---

## Estructura real del Excel de origen (resuelve P1)

Archivo: `Disponibilidad_Descarr.xlsx` (71 KB). **8 hojas.** Particularidad importante: los
encabezados **no** están en la fila 1. Cada hoja tiene fila 1 = título combinado, filas 2–3 = textos
de ayuda, **fila 4 = encabezados reales**, y los datos arrancan en la fila 5. La hoja `Parametros`
tiene los encabezados en la fila 3. El importador detecta la fila de encabezados, no la asume.

| Hoja | Filas de datos | Columnas encontradas |
|---|---|---|
| Colaboradores | 37 | Nombre_Persona, Area, Horas_Por_Semana, Fecha_Alta, Fecha_Baja |
| Ausencias | 602 | Fecha, Nombre_Persona, Horas_Vacaciones, Horas_Enfermedad, Horas_Estudio, Horas_Otros, Horas_Extra_Semana |
| Excepciones_Semanales | 13 | Fecha, Motivo, Horas_A_Descontar |
| Proyectos | 27 | Nombre_Proyecto, Area, Horas_Totales, Fecha_Inicio, Fecha_Deadline, Fecha_Fin_Real, Peso_Prioridad, **+ `Aclaracion hs` (col. 9, no está en la sección 22)** |
| Proyectos_Cotizacion | 2 | Nombre_Proyecto, Area, Horas_Totales, Fecha_Inicio, Fecha_Deadline, Peso_Prioridad |
| Asignaciones_Proyecto | 23 | Nombre_Persona, Nombre_Proyecto, Fecha_Desde, Fecha_Hasta, Peso_Dedicacion |
| Parametros | 3 | parametro, valor, descripcion |
| INSTRUCTIVO | — | documentación; **no se importa** |

**Parámetros reales del modelo:**

| Clave | Valor | Descripción en el Excel |
|---|---|---|
| `punto_de_equilibrio_horas` | 680 | Horas mínimas semanales ocupadas para no operar a pérdida |
| `eficiencia_inicial` | 0,8 | Eficiencia global a nivel empresa (ver D17) |
| `horizonte_semanas` | 50 | Semanas futuras que proyecta el modelo |

**Áreas encontradas y separación Área / Subárea (sección 22):**

| Texto en el Excel | Área | Subárea | Colaboradores |
|---|---|---|---|
| `Diseño` | Diseño | — | 18 |
| `Deplm` | Deplm | — | 10 |
| `Gestión` | Gestión | — | 1 |
| `Simulacion - Análisis Estructural` | Simulacion | Análisis Estructural | 3 |
| `Simulacion - Procesos` | Simulacion | Procesos | 4 |
| `Simulacion - DEMOS` | Simulacion | DEMOS | 1 |

**Estado de integridad del archivo (verificado):** ningún nombre de persona, proyecto ni área queda
sin correspondencia entre hojas; ningún duplicado por clave natural; ninguna hora negativa; ninguna
fecha inválida. El único hueco es el de las 8 asignaciones sin `Fecha_Desde` (D19).

**Observación de datos, no es un error:** los 27 proyectos y las 2 cotizaciones pertenecen
**todos** a `Simulacion - Procesos` o `Simulacion - Análisis Estructural`. Los 29 colaboradores de
Diseño, Deplm y Gestión no tienen ningún proyecto cargado, así que el modelo los va a mostrar con
capacidad íntegramente libre. Es lo que dicen los datos.

---

## Supuestos menores tomados al programar (avisados, se corrigen si no coinciden)

Ninguno de estos cambia una regla de negocio del documento, pero se dejan asentados para que el
usuario los confirme o los corrija:

- **S1** — La **semana en curso** se trata como transcurrida: usa sus datos reales y **no** recibe
  factor estacional. Solo las semanas estrictamente posteriores se consideran futuras
  (sección 9: "los períodos ya transcurridos se calculan siempre con sus datos reales").
- **S2** — El campo `Fecha` de las hojas `Ausencias` y `Excepciones_Semanales` se interpreta como
  identificador de la **semana** (se ancla al lunes de esa semana), consistente con que todo el
  Excel de origen es semanal. A confirmar al inspeccionar el archivo real (P1).
- **S3** — Si un colaborador entra o sale a mitad de semana, tanto sus horas base como las horas de
  feriado se prorratean por sus días hábiles vigentes en esa semana.
- **S4** — La capacidad efectiva nunca es negativa: si los descuentos superan la base, queda en 0.
- **S5** — Varias filas de ausencia para la misma persona y semana se **acumulan**, no se pisan.
- **S6** — Un proyecto con `Fecha_Fin_Real` cargada está cerrado y no consume capacidad después de
  esa fecha.

## D63 — Dos porcentajes de asignación: la dedicación de la persona no se suma entre personas (a pedido explícito del usuario, 2026-12-23)

El usuario aclaró que hay **dos porcentajes distintos**, cada uno con su tope de 100 %:
- **Persona → Proyecto (dedicación):** parte del *tiempo de la persona*. Una persona no puede pasar del 100 % entre todos sus proyectos (7.1, ya lo aplicaba el servidor). Dos personas sí pueden tener 70 % cada una en el mismo proyecto: **no se suman** (sección 8.1) ni significan "140 % del proyecto".
- **Proyecto → Persona (parte del proyecto):** parte de las *horas del proyecto*. Entre todas las personas no puede pasar del 100 % (ya lo aplicaban servidor y pantalla; D43/D44).

**Cambio:** la pantalla de Asignaciones dejó de bloquear la suma de dedicaciones entre personas de un destino (revierte la segunda viñeta de D35), de pedir confirmación cuando esa suma quedaba por debajo del 100 % ("queda cubierto X %, el resto lo cubre el pool") y de mostrar "Suma de dedicaciones". El servidor no cambió. Instructivo actualizado.

**Arreglos chicos de la auditoría completa del mismo día:** (1) no se puede guardar con fecha de fin real un proyecto pausado (D32, como ya hacía "cerrar"); (2) en la carga en lote una persona repetida se carga una sola vez.

**Los seis pendientes de esta auditoría se resolvieron en D65** (más abajo). Quedan fuera: el pool por día, H-REDONDEO, las pausas y el cierre desde Detalle, que se resolvieron en D64.

## D64 — Informe PDF, pausas sin superponer, H-REDONDEO, pool por día y cierre desde Detalle (a pedido explícito del usuario, 2026-12-23)

- **PDF del informe:** la portada ya no lleva paréntesis en los subtítulos; la **fecha es la del momento en que se exporta** (no la de la semana del informe) y el responsable, quien exporta; se **quitó la Revisión de la portada** (el Excel conserva el número de revisión en su encabezado: el usuario habló de la carátula). El **índice tiene vínculos**: cada línea lleva al título de su sección (destinos con nombre de PDF). Los gráficos se dibujan al doble de resolución (4× el ancho en vez de 2×); los fondos de la plantilla (1241×1755 px) ya son los originales del Word, no hay una versión mejor.
- **Pausas (cambia F-11):** puede haber más de una pausa en un proyecto, pero en períodos distintos: una pausa nueva no puede empezar antes de la fecha en que terminó la anterior.
- **H-REDONDEO (motor):** cuando las horas son exactamente k días de capacidad, la fecha de fin ya no se corre un día por el error de punto flotante (`diaDeCorteEnSemana` tolera 1e-9). Corrige también H-REDONDEO-ORDEN. Sobre una copia de los datos reales el resultado del motor es idéntico (40 ítems).
- **Pool día por día (motor):** un ítem con asignación directa solo queda afuera del pool los días en que esa asignación lo atiende; si termina o llega a su tope a mitad de semana, el resto de la semana ya recibe pool (D5, D48). Sobre los datos reales no cambia ningún resultado. Cambia dos pruebas: en el ejemplo de horas sin "hasta" la semana 4 trae 10 h directas + 9 h de pool (antes 10), y un contraejemplo de propiedades que "adelantaba" un ítem al agregar una cotización ya no lo adelanta.
- **Cierre desde Detalle por proyecto:** funciona igual que desde Datos (D61): lista las asignaciones que terminan según la fecha elegida, avisa las posteriores al cierre, informa el resultado y se puede deshacer con Ctrl+Z (código compartido en `cierreDeProyecto.ts`).

## D65 — Seis correcciones del motor y de las validaciones (a pedido explícito del usuario, 2026-12-23)

Resuelve los seis pendientes de D63. Cada punto sigue lo que dijo el usuario; lo que se interpretó está marcado.

1. **Validación 7.1 con proyectos en curso en los mismos días.** Al guardar una asignación, solo compiten las del mismo colaborador cuyo proyecto o cotización está **en curso** en esa semana dentro de su vigencia: un proyecto que todavía no empezó, o que está pausado toda la semana, no pide nada. Sigue midiéndose **por semana** (la decisión "lun-mie 80 % + jue-vie 80 % se rechaza" no cambia). Cambió el test N-1 (la propuesta ahora cae en un proyecto ya iniciado).
2. **Sin redistribuir entre asignaciones con %.** Cuando termina una asignación con porcentaje (agotó sus horas o cerró), las demás **conservan su porcentaje**; ya no se reescalan hacia arriba (**reemplaza la regla de D18** y la excepción de D18 + sección 19 / N-3, que dejan de tener efecto). Lo liberado lo usan las asignaciones **sin porcentaje**, en partes iguales (nunca quedan en 0 h); si no hay ninguna, va al **pool del área**. Efecto a tener presente: una asignación chica (p. ej. el 1 % de Shapecorp del caso PRODISMO) ya no pasa a llevarse todo cuando la grande termina; su tiempo libre va al pool. Cambia los ejemplos que mostraban el reescalado (Ejemplo 3 de `ejemplosVerificados`: B queda en 18 h, no 45 h; C-13, G-03, N-3, Shapecorp/PRODISMO, `topeProyecto` y P-6, que queda corregido: 36 h a P2 y 9 h al pool).
3. **Horas a % sobre toda la ventana.** El porcentaje al que se convierten las horas de una asignación con fecha "hasta" se calcula con la capacidad de **toda su ventana**, no solo de las semanas dentro del horizonte calculado (las semanas de afuera se calculan al pedirlas). El resultado ya no depende del horizonte (corrige la contradicción con D53/D54).
4. **El cierre deja la "foto".** Al cerrar un proyecto, las asignaciones cargadas **en horas** (o como % del proyecto) **no se tocan**: conservan su fecha "hasta" (o su ausencia), y el porcentaje al que se convierten se mide sobre su ventana declarada, **sin recortarla por el fin real**; el motor las corta igual en el fin real. Así el cierre no cambia nada hacia atrás ni genera alertas nuevas en los otros proyectos en curso. Las asignaciones con porcentaje sí siguen terminando el día del cierre (D61), porque su porcentaje no depende de la ventana. Las que no tienen porcentaje siguen usando lo que le sobra a la persona (interpretación: "capacidad de sobra del área" = el tiempo libre de la persona, como hasta ahora; lo que nadie usa va al pool del área). La copia de los datos reales no tiene asignaciones en horas, así que no hizo falta ninguna migración.
5. **Avance y horas consumidas.** El dato de "Hs Finales Estimadas" solo vale si **las dos cifras son distintas de cero**; si alguna es cero se toman las **horas presupuestadas** como valor oficial (antes, consumidas = 0 con avance > 0 dejaba el proyecto en 0 h). Aplica en el motor, en las vistas (eficiencia) y en el panel de asignaciones.
6. **Cambio de las horas del proyecto.** Al guardar un proyecto con otro total de horas, lo que estaba en **horas fijas** (horas de la persona o su parte del proyecto en horas) pasa a **porcentaje del proyecto calculado con el total anterior**: el reparto no se mueve en ese momento y de ahí en adelante se adapta solo al total nuevo (módulo `motor/cambioDeHoras.ts`). Antes de guardar, la pantalla **avisa** qué asignaciones cambian de horas ("Guardar igual" o cancelar), y cada asignación tocada deja su rastro en Auditoría. Si una asignación tiene horas de la persona **y** una parte del proyecto, las horas de la persona no se pasan a % (no pueden convivir con una parte) y se avisa. Las cotizaciones no se incluyeron (el pedido habló de proyectos). Deshacer (Ctrl+Z) vuelve las horas del proyecto; lo convertido queda en porcentaje, que vuelve a dar las mismas horas.

Comparación del motor antes/después sobre una copia de los datos reales: **idéntico en los 40 ítems** (no hay asignaciones con % que terminen mientras otra sigue, ni asignaciones en horas). Pruebas: 1645 pasan (`decisionesD65.test.ts`, `horasYCierreD65.test.ts` nuevos).
