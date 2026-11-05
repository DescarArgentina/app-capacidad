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
  usando la capacidad efectiva real de esa persona en esa semana puntual (D7) antes de evaluar.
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

## D22 — Objetivo de horas ocupadas: valor tipeable en horas, no porcentaje (sección 20.1)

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
  horizonte entero mayor que 0. Fuera de rango se rechaza al guardar.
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
- **Parámetros en una base nueva:** `eficiencia_base` (1) y `horizonte_semanas` (52) figuran en la tabla (el motor ya
  usaba esos valores) para poder verlos y editarlos desde el panel.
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
