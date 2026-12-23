# Informe de cálculo y validación con datos reales

Fecha: 23/12/2026 · Código: commit `1b63d7e` (Version 16, D65) · Datos: copia de solo lectura de `datos/capacidad.db`
(41 colaboradores, 623 ausencias, 13 semanas con feriados, 36 proyectos —20 abiertos y 16 cerrados—, 31 asignaciones, 3 cotizaciones).
La base real no se tocó.

---

## 1. Resultado de la validación

Se recalculó **todo** con una implementación independiente (escrita aparte, desde las reglas y no copiando el código del motor)
y se comparó celda por celda con lo que da el motor. Se hizo con dos fechas de "hoy" (23/12/2026 y 14/09/2026, cuando los
proyectos estaban en curso).

| Qué se comparó | Celdas | Diferencia máxima | Resultado |
|---|---|---|---|
| Capacidad efectiva de cada persona por semana (feriados, ausencias, horas extra, vigencia, eficiencia, factor estacional) | 3.772 | 0 h | Igual |
| Horas de cada proyecto por semana (directas + pool) | 1.179 | 0,00000000000006 h | Igual |
| Horas de cada persona por semana (en asignaciones / liberadas al pool) | 3.772 | 0,00000000000003 h | Igual |
| Horas acumuladas por ítem y semana en que termina cada uno | 40 ítems | — | Las 40 coinciden |
| Agregado semanal (capacidad total, horas ocupadas, horas libres) | 92 semanas | 0,0000000000002 h | Igual |
| Horizonte: horas por semana con horizonte de 20 semanas vs. 120 | todas | 0 | No depende del horizonte |
| Cotizaciones activas: ¿algún proyecto real termina antes por una cotización? | 40 ítems | — | Ninguno (la cotización solo atrasa, nunca adelanta) |
| Las 31 asignaciones reales, revalidadas con la regla del 100 % por persona (7.1) | 31 | — | Las 31 pasan |
| Invariantes: nadie ocupa más de su capacidad, ningún proyecto recibe más horas que las suyas, ocupadas ≤ capacidad | todos | — | Ningún incumplimiento |
| Alertas de sobreasignación del motor | — | — | 0 |

**Conclusión:** con tus datos reales el motor calcula bien. No encontré errores de cálculo.

Qué **no** se validó con datos reales (porque tu base no tiene ese caso): asignaciones cargadas en horas, partes del proyecto
(topes), asignaciones a cotizaciones y personas pasadas del 100 %. Esos casos sí están cubiertos por las 1.645 pruebas automáticas,
pero no por datos reales. Además, la **fecha exacta (día)** de fin dentro de la semana final solo se comprobó a nivel de semana
(que caiga en la semana donde se completan las horas); el día se calcula con la fórmula de la sección 3.9.

---

## 2. Cómo se calcula, de punta a punta

Orden en que trabaja el motor (un único motor para todas las pantallas):

1. Arma la lista de **semanas** (lunes a viernes), desde el inicio del proyecto más antiguo hasta el horizonte.
2. Calcula la **capacidad efectiva** de cada persona en cada semana.
3. Calcula las **horas totales** de cada proyecto (o de cada área si tiene varias).
4. Calcula **qué días está activo** cada proyecto (inicio, fin real, pausas).
5. Por cada semana y cada persona, día por día: reparte su tiempo entre sus **asignaciones directas**; lo que no reserva
   va al **pool** de su área o subárea.
6. Reparte el **pool** entre los proyectos sin asignación directa ese día.
7. Registra las horas de la semana y, cuando un proyecto agota sus horas, calcula la **fecha exacta de fin**.
8. Con eso arma las vistas (tablero, detalle por proyecto, trimestral, Gantt) y las alertas.

### 2.1 Qué dato se usa para qué

| Dato (dónde se carga) | Para qué lo usa el motor |
|---|---|
| **Parámetros › Eficiencia base** (hoy 100 %) | Multiplica las horas netas de todos. |
| **Parámetros › Jornada estándar semanal** (45 h) | Escala los feriados de cada persona (ver 3.1). |
| **Parámetros › Objetivo de ocupación** (hoy 100 %) | Solo en las vistas: horas objetivo = objetivo × capacidad. No cambia el reparto. |
| **Colaborador › horas por semana** | Base de su capacidad (45 h = 9 h por día). |
| **Colaborador › fecha de alta / baja** | Solo cuentan los días hábiles entre ambas; la semana de ingreso o egreso se prorratea. |
| **Colaborador › área y subárea** | Decide a qué pool aporta lo que le sobra y qué factor estacional se le aplica. |
| **Ajustes de horas › ausencias** (por tipo) | Se descuentan de la semana. |
| **Ajustes de horas › horas extra** | Se suman a la semana. |
| **Feriados** (horas a descontar por semana) | Se descuentan, escaladas por la jornada de cada persona. |
| **Proyecto › horas presupuestadas** | Horas totales del proyecto, mientras no haya avance y consumidas válidos. |
| **Proyecto › % de avance y horas consumidas** | Si **las dos son distintas de cero**, las horas totales pasan a ser `consumidas × 100 / avance`. Si alguna es cero o falta, vale el presupuesto (D65). |
| **Proyecto › fecha de inicio** | Desde ese día consume capacidad. |
| **Proyecto › fecha de fin real** | Desde el día siguiente deja de consumir; las horas no ejecutadas se descartan. |
| **Proyecto › pausas** | En los días pausados no consume ni recibe pool. |
| **Proyecto › fecha límite** | No cambia el reparto: se usa para decir si cumple, cuántas semanas se atrasa y cuántas horas faltarían. |
| **Proyecto › peso de prioridad** | Solo pesa en el reparto del pool (vacío o 0 = 1). |
| **Proyecto › áreas (tramos)** | Cada área es un ítem aparte, con sus horas, y cada persona aporta al área que representa. |
| **Asignación › colaborador, destino, desde, hasta** | Qué persona atiende qué proyecto y entre qué días. |
| **Asignación › dedicación en %** | Fracción fija de la persona. |
| **Asignación › sin porcentaje** | La persona usa el tiempo que le sobra (ver 3.5). |
| **Asignación › horas / % del proyecto** | Con fecha "hasta": se convierte a % de la persona. Sin fecha "hasta": consume esas horas día a día. |
| **Asignación › parte del proyecto** (en % u horas) | Tope de horas que esa persona puede aportar a ese proyecto. |

---

## 3. Cada cálculo, con sus fórmulas

### 3.1 Capacidad efectiva de una persona en una semana

```
días activos     = días hábiles (lun a vie) entre su alta y su baja
horas base       = horas por semana × (días activos / 5)
horas feriado    = horas del feriado × (horas por semana / jornada estándar) × (días activos / 5)
horas netas      = máx(0 ; base − ausencias − feriado + horas extra)
capacidad        = horas netas × eficiencia base × factor estacional (solo si corresponde)
```

- Nunca da negativo: si ausencias + feriado superan la base, la capacidad es 0 (el motor lo avisa; hoy hay 8 semanas así
  en tus datos, ver sección 5).
- Cada día activo de la semana aporta `capacidad / días activos`.

**Ejemplos reales:**

| Persona y semana | Cuenta | Capacidad |
|---|---|---|
| Bautista Signorile, 21/12/2026 | 45 − 9 (feriado) = 36 × 100 % | **36 h** |
| Francisco Viti, 17/08/2026 (su baja es el 19/08) | 3 de 5 días activos → base 27 h; feriado 9 × 1 × 0,6 = 5,4 → 21,6 | **21,6 h** |
| Estefano Gonzalez, 16/02/2026 | 45 − 45 (ausencia) − 18 (feriado) < 0 | **0 h** |
| Bautista Signorile, 04/01/2027 (futura, sin ausencias cargadas) | 45 × factor 0,9264 | **41,69 h** |

### 3.2 Factor estacional

- Solo se aplica a semanas **futuras** que **no** tienen una ausencia cargada (la semana actual y las pasadas usan datos reales).
  Un feriado cargado no lo anula.
- Se calcula con el historial: en las semanas pasadas, `horas netas / horas base` por área y subárea y por **trimestre fiscal**
  (septiembre–noviembre = Q1, diciembre–febrero = Q2, marzo–mayo = Q3, junio–agosto = Q4). Sin ponderar. Los feriados no entran
  al historial (ya se descuentan exactos en su semana).
- Si una subárea no tiene historia propia, usa el factor de su área; si tampoco, 1,00.

Factores de hoy (tabla completa en Auditoría / Colaboradores):

| Área / subárea | Q1 | Q2 | Q3 | Q4 |
|---|---|---|---|---|
| Deplm | 0,9895 | 0,9264 | 0,9621 | 0,9074 |
| Diseño | 0,9800 | 0,9093 | 0,8851 | 0,9431 |
| Gestión | 0,9996 | 0,8667 | 1,0102 | 1,0449 |
| Simulación / Análisis Estructural | 1,0000 | 0,8919 | 0,9820 | 0,9869 |
| Simulación / Procesos | 0,9861 | 0,9745 | 0,9363 | 0,9693 |
| Simulación / DEMOS | 1,0000 | 1,0000 | 1,0000 | 0,8500 |

### 3.3 Horas totales de un proyecto

```
si horas consumidas > 0 y % de avance > 0:   horas totales = consumidas × 100 / avance
si no:                                         horas totales = horas presupuestadas
```

Con varias áreas, cada área hace la misma cuenta por su cuenta y el total del proyecto es la suma.

**Ejemplos reales:** Planta de pocillos: 116 × 100 / 45 = **257,78 h** (el presupuesto era 230). MB VAN: 75 × 100 / 23 = 326,09 h.
Fiat KP1: 1.229 h con avance 100 %.

### 3.4 Cuándo consume capacidad un proyecto

Solo los días hábiles entre su **inicio** y su **fin real** (inclusive), menos sus **pausas** (inclusive). Una pausa sin fecha de
reanudación corta todo lo que sigue. Un proyecto cerrado deja de consumir desde el día siguiente y lo que no ejecutó se descarta.

### 3.5 Asignaciones directas (se resuelven día por día, por persona)

Para cada persona y cada día activo se toman sus asignaciones **vigentes ese día** (dentro de sus fechas, con el proyecto activo
y con horas pendientes). Con eso:

```
E          = suma de los porcentajes fijos de esas asignaciones
remanente  = máx(0 ; 1 − E)
divisor    = máx(1 ; E)

asignación con % :      horas del día = horas por día × % / divisor
asignación sin % :      horas del día = horas por día × (remanente / cantidad de sin %) / divisor
si no hay ninguna sin %: horas por día × remanente / divisor  →  al pool
si no hay ninguna asignación activa:  todo el día → al pool
```

Reglas (D65, 23/12/2026):

- **Una asignación con % conserva siempre su %.** Cuando otra termina, no se le reparte lo liberado.
- Lo liberado lo usan las asignaciones **sin %**, en partes iguales. Si no hay ninguna, va al **pool**.
- Si E supera 1 (solo posible en cotizaciones), el reparto es proporcional y se informa la alerta; nunca se recorta en silencio.
- Una asignación **en horas con fecha "hasta"** se convierte a % de la persona: `horas / capacidad de la persona en TODA la ventana`
  de la asignación (sin depender del horizonte calculado y sin recortarla por el fin real del proyecto).
- Una asignación **en horas sin fecha "hasta"** (o % del proyecto) no tiene % fijo: se comporta como "sin %" y termina sola al
  consumir esas horas.
- Una **parte del proyecto** pone un tope de horas a esa persona en ese proyecto: al llegar, esa asignación deja de aportar y su
  tiempo vuelve al pool.
- Un proyecto con asignación directa un día **no recibe pool ese día**; los demás días de la semana sí (día por día, D64).

Después de repartir, las horas pedidas a un proyecto se acotan a lo que le falta. Si sobraron (porque terminó a mitad de semana),
lo que sobró de los **últimos** días vuelve al pool desde ese día (el motor lo muestra como "horas no consumidas").

**Ejemplo real (Marcos De la vega, semana del 17/08/2026):** capacidad 36,75 h. Tenía 2 asignaciones sin % activas (Shape 172nd
terminó el 11/08): cada una usa el 50 % → 18,375 h por proyecto, 36,75 h en total. Es lo que muestra la pantalla.

### 3.6 El pool

Lo que no queda reservado por asignaciones directas va al pool de la **subárea** de la persona; si no tiene subárea, al de su
**área**. Se reparte en dos etapas, día por día:

1. Cada subárea reparte entre los proyectos de **esa** subárea que ese día no tienen asignación directa.
2. Lo que sobró de las subáreas, más lo de las personas sin subárea, se reparte entre los proyectos del área **sin subárea**.

El reparto es proporcional al **peso de prioridad** (vacío = 1), sin darle a nadie más de lo que necesita; lo que sobra se
redistribuye entre los que todavía necesitan horas. Un proyecto solo recibe de los días en que está activo.

**Ejemplo real (AGGILITY, 195 h, solo pool):** semana del 27/07: 61,89 h; 03/08: 42,54 h; 10/08: 46,72 h; 17/08: 43,85 h → completa
las 195 h y termina el **21/08/2026**. Todo vino de Simulación / Procesos.

### 3.7 Fecha estimada de fin

El proyecto termina la semana en que su acumulado llega a sus horas totales. El día exacto sale de lo que su capacidad **ofrecía**
cada día (no de lo consumido): si el aporte es parejo, es `faltaban / ofrecido` ubicado entre los días con aporte; si no, se
suman los días hasta cubrir lo que faltaba. Un proyecto **cerrado** que no agotó sus horas no tiene fecha estimada (vale la real).

### 3.8 Fecha límite

- Proyecto abierto: cumple si la fecha estimada es igual o anterior a la fecha límite; atraso = días / 7 redondeado hacia arriba;
  "horas faltantes para la fecha límite" = horas totales − lo que se logra hasta esa fecha.
- Si no tiene fecha estimada dentro del horizonte, **no cumple** (no se disimula).
- Proyecto cerrado: se compara la fecha real de cierre con la fecha límite.

### 3.9 Agregados y vistas

- **Capacidad total** de la semana = suma de la capacidad de todos. **Ocupadas** = horas de proyectos + cotizaciones.
  **Libres** = capacidad − ocupadas (nunca negativo).
- **Eficiencia** de un proyecto = horas presupuestadas / horas finales estimadas × 100.
- Horizonte automático: se proyecta hasta que todos terminan y, de ahí, hasta el fin del trimestre fiscal siguiente (tope 260
  semanas). El horizonte no cambia ninguna fecha, solo cuánto se calcula.

### 3.10 Validaciones al guardar

- **Regla del 100 % por persona (7.1):** se suman los % fijos de la persona en cada semana, contando solo los proyectos o
  cotizaciones que están **en curso esa semana**. Si pasa del 100 %, no se guarda y dice a cuánto llegaría.
- **Parte del proyecto:** entre todas las personas, las horas fijas no pueden pasar de las horas del proyecto.
- **Dos personas al 70 % en el mismo proyecto es válido:** el % de la persona no se suma entre personas (D63).
- **Pausas:** no pueden superponerse; puede haber varias en períodos distintos.
- **Cambiar las horas del proyecto:** lo cargado en horas fijas pasa a % del proyecto con el total anterior y se avisa antes de
  guardar (D65).

---

## 4. Ejemplo completo con datos reales: Planta de pocillos

Presupuesto 230 h, avance 45 %, consumidas 116 h → **257,78 h**. Inicio 22/07/2026. Asignado: Marcos De la vega, sin %, desde el
22/07/2026, sin fecha "hasta".

| Semana | Horas al proyecto | Acumulado | Por qué |
|---|---|---|---|
| 20/07 | 9,00 | 9,00 | Arranca el miércoles 22: 3 días (27 h) repartidos entre sus 3 asignaciones sin % |
| 27/07 | 14,44 | 23,44 | Marcos reparte su capacidad (43,33 h) en 3 partes iguales |
| 03/08 | 15,14 | 38,58 | 45,42 h ÷ 3 |
| 10/08 | 19,57 | 58,15 | Una de sus asignaciones termina el 11/08: pasa a ser 2 partes |
| 17/08 | 18,38 | 76,52 | 36,75 h ÷ 2 |
| 24/08 | 22,57 | 99,09 | 45,14 h ÷ 2 |
| 31/08 | 22,50 | 121,59 | Magna termina el miércoles 02/09: 3 días a la mitad y 2 días completos |
| 07/09 al 21/09 | 45,00 por semana | 256,59 | Es su único proyecto: usa toda su capacidad |
| 28/09 | 1,18 | **257,78** | Se agotan las horas: fin estimado **28/09/2026** |

El motor y el cálculo independiente dieron exactamente los mismos números.

---

## 5. Lo que aparece en tus datos reales (no son errores del cálculo)

1. **8 semanas con ausencias + feriados mayores que las horas de la persona** (por ejemplo Estefano Gonzalez, 16/02/2026:
   63 h cargadas contra 45 h). La capacidad queda en 0; revisar la carga de esas ausencias.
2. **GARAGE DOOR:** presupuesto 100 h, pero 444 h consumidas con 50 % de avance → el motor lo proyecta en **888 h**. Es lo que dicen
   los datos cargados; si el avance es incorrecto, el resultado también.
3. **El fin estimado de un proyecto abierto se calcula desde su inicio, con la capacidad asignada, sin mirar cuánto se avanzó de
   verdad.** Por eso "Horas de ingeniería 5ta etapa" (abierto, 47 % de avance, 376,6 h) figura con fin estimado 28/10/2025, una fecha
   ya pasada, aunque sigue abierto. Es el diseño actual (las horas finales estimadas reemplazan al presupuesto, decisión de seguimiento de avance), no
   una falla, pero conviene saberlo al leer las fechas de proyectos con avance bajo.
4. **Proyecto de prueba "proy" (área Diseño / subárea Aratom, 300 h):** el motor avisa que no cubre sus horas. Un proyecto con
   subárea solo recibe pool de **esa** subárea y no hay ninguna persona en "Diseño / Aratom". Regla vigente del pool (sección 8 de
   la especificación); en un proyecto real habría que asignar a alguien o dejar la subárea vacía.
5. **"prueba pausa"** tiene dos pausas idénticas el 24/09/2026 y una superpuesta; se cargaron antes de la regla nueva de pausas. El
   motor las maneja bien (las superposiciones no se cuentan dos veces).
6. **Proyectos cerrados con horas sin ejecutar** (6 casos, por ejemplo Shape 172nd: 301 h de 459 h): es lo esperado, las horas no
   ejecutadas se descartan al cerrar.
7. **Datos de prueba que siguen en la base:** "prueba pausa", "aaprueba", los proyectos "aratom", "kmo", "mnjk" y "proy", y el área
   ZZZ_VALIDACION. No distorsionan a los proyectos reales (no comparten personas) pero aparecen en las vistas generales.

---

## 6. Cómo se hizo la validación (para repetirla)

1. Copia de solo lectura de la base (`.backup`) fuera de la base real.
2. Implementación independiente en dos partes: (a) capacidad por persona y semana, con su propio factor estacional;
   (b) reparto completo día por día (asignaciones directas, pool de subárea y área, redistribución del sobrante, topes de
   proyecto por ventana).
3. Comparación celda por celda con el motor (`calcularModoReal`), con dos fechas de "hoy".
4. Pruebas de propiedades sobre el resultado: conservación de horas, capacidad, independencia del horizonte, cotizaciones que no
   adelantan proyectos reales, y revalidación de todas las asignaciones con la regla 7.1.
5. Los scripts de validación eran temporales y se borraron junto con la copia de la base.
