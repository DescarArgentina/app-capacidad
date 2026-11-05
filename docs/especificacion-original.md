# MÓDULO DE COTIZACIONES / PROYECTOS POTENCIALES
### Especificación funcional — versión corregida y validada

---

## 0. Principio rector — leer antes de programar

Este documento describe **conceptos y reglas de negocio**, no una implementación técnica específica. La forma exacta de programarlo (estructura de código, nombres de archivos, tecnología) queda a criterio de quien lo construya, **siempre que el comportamiento resultante cumpla exactamente lo que se describe acá**.

**Regla obligatoria:** si en algún punto de este documento no queda especificado con exactitud qué debe hacer el sistema ante un caso concreto, **no se debe asumir ni decidir por cuenta propia**. Hay que preguntar antes de programar esa parte. Ningún vacío de especificación debe resolverse "a criterio propio" — se pregunta primero.

---

## 1. Qué es una cotización

Una cotización representa un proyecto potencial que todavía no fue confirmado, y que podría ingresar a la empresa. Debe cargarse con información equivalente a un proyecto real:

- nombre;
- cliente;
- área;
- subárea (opcional);
- fecha estimada de inicio;
- fecha límite / fecha estimada de entrega (opcional);
- horas estimadas;
- recursos potenciales (opcional — puede no tener ninguno cargado);
- asignaciones de esos recursos potenciales, con porcentaje de dedicación;
- prioridad;
- probabilidad de ingreso (opcional);
- observaciones;
- estado de la cotización.

---

## 2. Objetivo del módulo

La pregunta principal que debe poder responder este módulo:

> "Si este proyecto ingresara, ¿cómo afectaría nuestra capacidad?"

Y además:

> "¿Tenemos capacidad para realizarlo?"
> "¿Qué recursos quedarían sobrecargados?"
> "¿Cuándo podríamos terminarlo?"
> "¿Podemos cumplir la fecha solicitada por el cliente?"
> "¿Cuántas horas adicionales de capacidad necesitaríamos?"
> "¿Retrasaría algún proyecto que ya tenemos comprometido con otro cliente?"

---

## 3. Separación entre el modelo original y las cotizaciones

- El **modelo original** es el conjunto de **Proyectos confirmados + sus Asignaciones confirmadas de colaboradores**. Es la única fuente de verdad de la planificación real de la empresa.
- Las cotizaciones **jamás** deben escribir, modificar ni alterar de ninguna forma los datos del modelo original (proyectos confirmados, asignaciones confirmadas, ni ningún cálculo de capacidad ya derivado de ellos). Solo lo leen para usarlo como base de cálculo.
- Debe existir una **pestaña separada, "Cotizaciones"**, donde se calcule y se muestre cómo quedaría la planificación si la o las cotizaciones seleccionadas se incorporaran, considerando al mismo tiempo los proyectos y asignaciones reales ya existentes.
  - **Nota de terminología:** no usar en ningún lugar de la interfaz ni del código las palabras "simular" / "simulación". Usar en su lugar expresiones como: "proyección con cotización incorporada", "vista con cotización incorporada", "impacto de incorporar la cotización", "escenario con cotización".
- Este cálculo es siempre de solo lectura sobre el modelo original: lo usa como insumo, nunca lo modifica.
- El modelo original solo puede modificarse mediante la acción explícita de **conversión** descrita en la sección 13. Nunca automáticamente y nunca desde ningún otro lugar de la pestaña de Cotizaciones.

---

## 4. Motor único de cálculo (arquitectura obligatoria)

- Debe existir **un único componente de cálculo** (entendido como una sola pieza de lógica, sin duplicar código en ningún lado) responsable de:
  - calcular la capacidad disponible por colaborador y por período;
  - distribuir horas entre proyectos (asignaciones directas + reparto de pool, ver sección 8);
  - determinar la fecha estimada de finalización de cada proyecto;
  - detectar sobreasignación.
- Este componente único debe poder invocarse de dos formas, **sin cambiar su lógica interna**:
  - **Modo "real":** usando únicamente proyectos confirmados + asignaciones confirmadas.
  - **Modo "con cotización":** usando proyectos confirmados + asignaciones confirmadas + la(s) cotización(es) seleccionada(s) (con o sin recursos potenciales definidos).
- **Prueba de consistencia obligatoria:** si al modo "con cotización" no se le agrega ninguna cotización, su resultado debe ser matemáticamente idéntico, número por número, al del modo "real". Si no lo es, hay un error de implementación que debe corregirse antes de continuar.
- **Prohibido** escribir una segunda función o algoritmo separado "para cotizaciones". Si conviene organizar el código en capas (por ejemplo: una capa que arma la lista de proyectos/asignaciones a considerar, y otra capa de cálculo puro que los procesa), está permitido — siempre que la capa de cálculo sea una sola, y reciba como parámetro si debe incluir o no las cotizaciones, en lugar de tener dos implementaciones distintas del cálculo en sí.
- Recomendación de diseño: escribir el motor como una función pura y determinística (mismos datos de entrada → siempre mismo resultado), sin dependencias ocultas de estado global, para que sea fácil de testear automáticamente con el criterio del punto anterior.

---

## 5. Estructura de datos: jerarquía y campos

- **Área y Subárea deben ser campos separados y estructurados** (columnas distintas), no texto combinado tipo "Área - Subárea". Subárea es opcional: un colaborador o un proyecto puede tener Área sin Subárea.
- **Jerarquía de agregación de capacidad:** Colaborador → Subárea (si existe) → Área → Empresa.
  - La capacidad agregada en cualquier nivel de esta jerarquía se calcula **siempre sumando horas**, nunca promediando ni sumando porcentajes de colaboradores.
- **Entidad de Asignación** (colaborador ↔ proyecto): debe tener vigencia temporal (fecha desde, fecha hasta) y una dedicación relativa (ver sección 6). No debe ser una tabla plana fija `proyecto_id / colaborador_id / porcentaje`, porque eso impediría representar cambios de dedicación a lo largo del tiempo.
- Debe ser posible tener varias asignaciones del mismo colaborador al mismo proyecto en distintos períodos, sin perder trazabilidad ni duplicar personas o proyectos.
- Debe ser completamente válido que un colaborador participe simultáneamente en varios proyectos; el sistema debe calcular automáticamente su carga total por período (ver sección 6).

---

## 6. Dedicación: por porcentaje o por horas — siempre relativa a la capacidad real

- Una asignación debe poder cargarse de dos formas, a elección del usuario, sin que esto cambie el resultado del cálculo:
  - **Por porcentaje de dedicación** (peso relativo — ver más abajo), o
  - **Por horas asignadas directamente** (ej.: "Juan → Proyecto A → 80 h" en el período).
- El sistema debe poder **convertir entre ambas formas usando siempre la capacidad efectiva/disponible real del colaborador en ese período específico** (después de licencias, ausencias, feriados, eficiencia y factor estacional — ver sección 9). No se debe asumir una equivalencia fija tipo "50% = 80 h" válida para cualquier semana: esa equivalencia depende de cuánta capacidad tuvo esa persona esa semana puntual.
- El "porcentaje de dedicación" **no representa un banco fijo de 100% del tiempo de la persona del que se va descontando**. Es un **peso relativo**: cuando una persona tiene varias asignaciones activas y superpuestas en un mismo período (ya sea que se hayan cargado en % o en horas — internamente ambas se resuelven de la misma forma), sus horas disponibles de ese período se reparten entre esas asignaciones **en proporción a sus pesos relativos**.
  - Ejemplo: Juan con Proyecto A peso 70 y Proyecto B peso 70 en el mismo período → esto **no** significa que está al 140% de su propia capacidad. Significa que del total de horas disponibles de Juan en ese período, el 50% (70/140) se destina a A y el 50% (70/140) a B.
  - Ejemplo de conversión: si un colaborador tiene 40 h disponibles en la semana 1 y 30 h en la semana 2 (por vacaciones), una asignación del 50% significa 20 h en la semana 1 y 15 h en la semana 2 — no un número fijo de horas.

---

## 7. Sobreasignación: dos comportamientos distintos según el contexto

### 7.1 En asignaciones CONFIRMADAS (proyectos reales)

- La sobreasignación de un colaborador **no está permitida bajo ninguna circunstancia**.
- Al intentar guardar una asignación confirmada (nueva o editada) que haría que la carga total del colaborador supere el 100% de su capacidad disponible en algún período de su vigencia, el sistema debe **rechazar el guardado**.
- El mensaje de error debe informar claramente: cuánta capacidad libre real le queda al colaborador en ese período, y por cuánto se excede el pedido.
- El usuario debe ajustar el porcentaje y/o las fechas antes de poder guardar. No existe una forma de forzar el guardado desde esta pantalla ni una excepción a esta regla.

### 7.2 En COTIZACIONES (recursos potenciales, vista con cotización incorporada)

- Acá el comportamiento es intencionalmente distinto, porque el objetivo del módulo es justamente detectar riesgos **antes** de comprometerse.
- Si al incorporar una cotización con recursos potenciales definidos, un colaborador quedaría por encima del 100% de su capacidad disponible (considerando sus asignaciones reales + lo que le pediría la cotización), el sistema **debe permitir mostrarlo igualmente**, sin rechazar ni recortar el número.
- Debe mostrarse una **alerta visual clara** de sobreasignación: colaborador, período, y porcentaje de exceso (ej.: "Juan quedaría al 120% — excede en 20 puntos").
- Esta información es la que el usuario necesita ver para decidir si acepta la cotización, reasigna recursos, o la rechaza. **No se debe ocultar ni corregir automáticamente en esta vista.**

---

## 8. Prioridad de asignaciones sobre el pool general

- Cuando un proyecto (real o cotización) tiene colaboradores con asignación directa (nombre + porcentaje/fechas), esas horas **siempre tienen prioridad**: se reservan primero, antes de calcular cualquier reparto general.
- El resto de la capacidad de la **Subárea** (si el proyecto pertenece a una) o del **Área** (si no tiene Subárea definida) que no fue reservada por asignaciones directas, se reparte entre los proyectos de esa Subárea/Área que **no** tengan colaboradores asignados directamente, en proporción a su prioridad (campo de peso/prioridad del proyecto).
- Si un proyecto sin asignación directa cubre sus horas totales antes de agotar la capacidad disponible de un período, el sobrante debe **redistribuirse automáticamente** entre los demás proyectos sin asignación directa que sigan activos en esa misma Subárea/Área durante ese mismo período.
- Este mecanismo de reparto y redistribución vive dentro del motor único de cálculo (sección 4) y debe aplicarse igual en modo "real" y en modo "con cotización".

### 8.1 Un proyecto puede tener varios colaboradores asignados — esto NO es sobreasignación

- Un mismo proyecto puede tener múltiples colaboradores asignados simultáneamente, cada uno con su propio porcentaje de dedicación a ese proyecto. Es normal y válido que, sumando los porcentajes de distintas personas en un mismo proyecto, el total supere el 100% (ej.: Juan 70% + Pedro 70% = 140% combinado entre los dos, dedicado al mismo proyecto). Esto **no** debe rechazarse ni generar ninguna alerta — es simplemente el proyecto usando más de un recurso.
- La regla de sobreasignación (sección 7) se evalúa **siempre por persona**, nunca por proyecto: lo que importa es si la suma de los compromisos de ESA persona en TODOS sus proyectos (no la suma de distintas personas en un mismo proyecto) supera el 100% de su propia capacidad disponible.

---

## 9. Factor estacional — calculado por el sistema, no cargado a mano

- El factor estacional **no es un dato que el usuario carga manualmente**. Debe ser calculado automáticamente por el sistema, a partir del historial real de:
  - licencias solicitadas;
  - ausencias registradas;
  - feriados / excepciones aplicadas;

  comparando, para cada Área o Subárea y cada período (por ejemplo, trimestre), las horas efectivamente disponibles/trabajadas contra las horas base teóricas (sin descuentos) de ese mismo período en el pasado.
- Este factor se usa para **proyectar** la capacidad de períodos futuros que todavía no tienen historial propio: cuanta más historia real haya acumulada para esa Área/Subárea, más peso debe tener el patrón histórico calculado, y menos peso un valor neutro por defecto (100%) para períodos sin historia todavía.
- Los períodos ya transcurridos deben calcularse **siempre** con sus datos reales tal cual fueron cargados (licencias, ausencias, feriados de ese período puntual) — no con el factor estacional proyectado.
- El sistema debe permitir consultar, para cada Área/Subárea y período, qué factor estacional calculó y con cuánta base histórica lo calculó, para poder auditar el número y no solo confiar en él a ciegas.

---

## 10. Precisión de fechas

- Los cálculos de inicio y fin de un proyecto o cotización deben considerar el **día exacto** de la semana en que comienzan o terminan (no redondear siempre a un día fijo de esa semana).
  - Ejemplo: un proyecto que arranca un miércoles tiene menos días hábiles disponibles esa primera semana que uno que arranca un lunes, y el cálculo de fecha de fin debe reflejar esa diferencia.
- Lo mismo aplica a la fecha límite/deadline: si el deadline cae un martes, solo debe contar como "cubierto a tiempo" lo que se logra completar hasta ese martes, no lo que se logra completar hasta el final de esa semana completa.
- La "fecha estimada de finalización" que se muestra al usuario debe ser una **fecha exacta (día)**, calculada de forma proporcional según cuánto del último tramo necesario efectivamente se ocupa — no solo "la semana tal".

---

## 11. Impacto de una cotización sobre las fechas de otros proyectos reales

**Esta funcionalidad es parte del MVP, no queda para una fase futura.**

- Cuando una cotización compite por la misma capacidad de pool (Subárea/Área) que proyectos reales sin asignación directa, la vista "con cotización incorporada" (sección 4) debe mostrar, para cada proyecto real afectado:
  - su fecha estimada de finalización **sin** la cotización (la que ya calcula el modo real);
  - su fecha estimada de finalización **con** la cotización incorporada (recalculada por el mismo motor, usando la misma lógica de prioridad y redistribución de la sección 8).
- Esto permite ver, antes de aceptar una cotización, si retrasaría algún proyecto ya comprometido con un cliente, y en cuánto.
- Este cálculo se hace y se muestra únicamente en la pestaña de Cotizaciones; nunca debe escribir ni modificar el dato real de fecha estimada de finalización de los proyectos confirmados fuera de esa pestaña.

---

## 12. Impacto por colaborador — exacto, no promediado

- Debe calcularse el impacto individual **real** de cada colaborador potencialmente afectado por una cotización — no un promedio de área.
- Para cada colaborador con asignación real y/o potencial (en la cotización), mostrar:
  - su ocupación actual (real) en %, calculada a partir de sus asignaciones reales activas en el período;
  - su ocupación proyectada si se incorpora la cotización, en %;
  - si con la cotización incorporada quedaría sobreasignado (según la regla de la sección 7.2).
- Este cálculo debe ser exacto por persona nombrada, calculado a partir de sus asignaciones reales concretas — no una aproximación dividiendo horas libres del área entre la cantidad de colaboradores del área.

---

## 13. Conversión de cotización a proyecto

- El modelo original (Proyectos confirmados + Asignaciones confirmadas) solo puede modificarse a través de una **acción explícita de conversión**, iniciada por el usuario. Nunca automáticamente.
- Al convertir una cotización en proyecto confirmado:
  - se debe crear el proyecto confirmado y sus asignaciones confirmadas correspondientes, **copiando exactamente** los datos ya cargados en la cotización (nombre, cliente, área, subárea, fechas, horas, recursos potenciales → pasan a ser asignaciones reales, prioridad, observaciones);
  - la cotización original debe **conservarse** con su historial (no se borra), y su estado debe cambiar a "Convertida en proyecto";
  - el usuario **no** debe tener que volver a tipear ni volver a cargar manualmente ningún dato que ya existía en la cotización.
- Antes de confirmar la conversión: si alguna de las asignaciones potenciales de la cotización generaría una sobreasignación real (según la regla de la sección 7.1) al pasar a ser asignación confirmada, el sistema debe **rechazar la conversión completa** y señalar exactamente qué asignación(es) hay que corregir primero. No se debe crear una asignación real inconsistente.

---

## 14. Selección interactiva de cotizaciones

- Debe existir, en la propia pestaña de Cotizaciones, una lista donde el usuario pueda tildar una o varias cotizaciones (checkboxes o equivalente) para incluirlas en el cálculo de la vista "con cotización incorporada".
- Al cambiar la selección, todo el cálculo (capacidad, ocupación, fechas, déficit, sobreasignaciones, impacto por colaborador, impacto en otros proyectos) debe recalcularse automáticamente usando el motor único (sección 4), sin necesidad de editar código ni archivos de datos por fuera de la propia aplicación.

---

## 15. Estados y probabilidad de la cotización

- Estados mínimos, y configurables (debe poder ampliarse la lista sin tocar código): Borrador, En análisis, Cotizada, Probable, Aprobada, Rechazada, Convertida en proyecto, Cancelada.
- Debe permitirse cargar una **probabilidad de ingreso** (%) por cotización, pero **no** debe usarse automáticamente para reducir ni ponderar las horas en ningún cálculo de capacidad estándar.
  - Si se quiere usar la probabilidad para algo, debe ser en una vista separada, claramente etiquetada como **"horas esperadas ponderadas"**, distinta y visualmente diferenciada de las **"horas potenciales"** (que son las horas reales de la cotización, sin ponderar).

---

## 16. Dashboard de Cotizaciones

Debe existir una pestaña específica "Cotizaciones" que muestre, como mínimo:

- cantidad de cotizaciones cargadas y su estado;
- horas potenciales totales de las cotizaciones seleccionadas;
- capacidad disponible (real, sin cotización) vs. capacidad con cotizaciones seleccionadas incorporadas;
- déficit potencial que generaría incorporar las cotizaciones seleccionadas;
- cotizaciones con riesgo (déficit de capacidad, o que no cumplirían la fecha solicitada);
- impacto por Área/Subárea (sección 8 aplicada a nivel agregado);
- impacto por colaborador (sección 12);
- fecha estimada de finalización de cada cotización seleccionada;
- si se cumpliría o no la fecha solicitada por el cliente para cada una;
- impacto en las fechas de otros proyectos reales (sección 11).

Debe existir siempre una vista comparativa clara: **capacidad actual** vs. **capacidad con cotizaciones seleccionadas**.

---

## 17. Cotizaciones sin recursos definidos

Debe ser posible cargar una cotización sin conocer todavía qué colaboradores participarán (solo Área/Subárea, horas, fechas, prioridad). El sistema debe poder analizar igualmente, usando el pool general de esa Área/Subárea:

- capacidad disponible del área/subárea;
- posibilidad de absorber esas horas;
- fecha probable de finalización;
- impacto sobre otros proyectos reales que comparten ese mismo pool (sección 11).

Posteriormente, el usuario podrá agregar recursos potenciales definidos y comparar cómo cambia el resultado (sección 12).

---

## 18. Alternativas de asignación (fuera del MVP, pero la arquitectura debe permitirlo)

Debe ser posible, a futuro, cargar distintas combinaciones de recursos potenciales para una misma cotización y comparar entre ellas: fecha estimada de finalización, ocupación, sobreasignación, déficit, cumplimiento de fecha límite. No es necesario implementar un optimizador automático en el MVP, pero el motor único (sección 4) y el modelo de datos (sección 5) no deben impedir agregar esto después.

---

## 19. Principio general de transparencia

La aplicación debe poder representar una situación imperfecta. No hay que asumir que toda planificación cargada es factible. Puede existir sobreasignación (en cotizaciones, sección 7.2), déficit, proyectos imposibles de cumplir en la fecha pedida, recursos sin capacidad, cotizaciones que no pueden absorberse. La función del sistema es **hacer visible el problema y cuantificarlo**, nunca ocultarlo ni corregirlo automáticamente para que desaparezca de la vista — excepto en el único caso explícitamente definido en la sección 7.1 (asignaciones confirmadas, donde directamente no se permite guardar el dato inconsistente).

---

## 20. Visualizaciones y tablero (alcance general de la aplicación, no solo Cotizaciones)

Aunque el resto de este documento se centra en el módulo de Cotizaciones, la aplicación completa debe incluir un tablero de capacidad equivalente en información al que ya existe hoy en Power BI, con las siguientes vistas mínimas (mismo tipo de información y filtros, no la misma implementación visual):

**Regla general — marcador de semana actual:** todo gráfico o vista que tenga un eje de tiempo (semanas, meses, línea de tiempo de proyectos) debe marcar visualmente de forma clara dónde está parada la semana en curso (ej. una línea vertical, un marcador de color distintivo, o equivalente), para poder distinguir de un vistazo el pasado/presente del futuro proyectado. Esto aplica a las vistas 20.1, 20.3 y 20.4 en particular.

### 20.1 Resumen de capacidad semanal
- Gráfico principal: horas ocupadas vs. horas disponibles, por semana, en un rango de tiempo navegable.
- Debe incluir una línea de referencia de "punto de equilibrio" (umbral mínimo de horas ocupadas para no operar a pérdida) y el marcador de semana actual (ver regla general arriba).
- Filtros: Área/Subárea, período (trimestre/año fiscal), estado del proyecto (en curso, terminado, etc.), proyecto (selección múltiple).
- Tarjetas (KPIs): horas por vender para llenar la capacidad, horas ocupadas, horas disponibles, capacidad total — recalculadas según los filtros activos.

### 20.2 Detalle de horas por proyecto
- Tabla con, por proyecto: área/subárea, horas ocupadas, semanas de atraso (si las hay), fecha límite, fecha estimada de fin, si cumple la fecha límite (indicador visual), horas extra necesarias para cumplir, estado del proyecto.
- Tabla o panel del factor estacional calculado (sección 9), por área/subárea y período, mostrando también la base histórica usada — visible para poder auditarlo.
- Filtros equivalentes a 20.1, más filtro por proyecto individual.

### 20.3 Impacto de cotizaciones (semanal)
- Misma estructura que 20.1, incluyendo el marcador de semana actual, mostrando además, diferenciado visualmente: horas ocupadas reales, horas solo de cotización, horas libres considerando la cotización.
- Tarjetas: capacidad total, horas extra necesarias para cubrir la cotización, horas disponibles con cotización, horas ocupadas con cotización.
- Tabla de detalle por cotización seleccionada: horas totales, fecha de inicio, fecha límite, si cumple la fecha límite, horas faltantes para cumplir, fecha estimada de fin.

### 20.4 Detalle por colaborador
- Vista tipo línea de tiempo (Gantt) por colaborador: proyectos asignados y su rango de fechas, coloreados según el estado del proyecto (en curso, en curso - atrasado, en curso - en plazo, terminado), con el marcador de semana/fecha actual (ver regla general arriba) para distinguir de un vistazo qué parte de cada barra ya pasó y qué parte es planificación futura.
- Filtros: Área/Subárea, colaborador (selección múltiple).
- Debe integrar el impacto por colaborador de la sección 12 cuando hay una cotización seleccionada (mostrar la ocupación proyectada junto a la real).

### 20.5 Resumen trimestral
- Gráfico de horas ocupadas vs. libres por trimestre/período fiscal.
- Tarjeta de factor estacional del trimestre actual y de horas disponibles totales del período.
- Filtros por año fiscal y período.

Todas las vistas deben recalcularse en tiempo real al cambiar cualquier filtro, usando siempre el motor único de cálculo (sección 4). Ningún gráfico debe recalcular por su cuenta con una lógica propia.

---

## 21. Panel de carga y edición de datos

Este panel es el **mecanismo principal y cotidiano** de carga y edición de datos de toda la aplicación — reemplaza por completo el uso diario del Excel. Todo alta, edición o baja de información (colaboradores, ausencias, feriados, proyectos, asignaciones, cotizaciones) debe poder hacerse desde acá, sin necesidad de tocar ningún archivo externo. La importación desde Excel (sección 22) es un mecanismo complementario y eventual, no un reemplazo de este panel.

Debe cubrir como mínimo estas entidades:

- **Colaboradores**: alta, edición y baja lógica (nunca borrado físico — igual que hoy: se completa la fecha de baja en vez de eliminar el registro). Listado filtrable por Área/Subárea y por estado (activo/inactivo).
- **Ausencias**: alta rápida de una ausencia por colaborador y semana (vacaciones, enfermedad, estudio, horas extra, otros). Debe poder cargarse sin salir de la vista del colaborador, y también en lote/grilla para registrar a varias personas afectadas por un mismo evento (ej. un feriado o corte de semana puntual de un grupo).
- **Excepciones semanales / feriados**: alta de un feriado que aplica a todos los colaboradores activos.
- **Proyectos (reales)**: alta, edición, cierre (marcar fecha de fin real).
- **Asignaciones de proyecto**: alta/edición de asignaciones colaborador↔proyecto, permitiendo cargar la dedicación en % o en horas (sección 6, a elección del usuario), con validación en tiempo real de la regla de sobreasignación (sección 7.1) antes de permitir guardar.
- **Cotizaciones** y sus asignaciones potenciales: alta/edición, incluyendo el cambio de estado (sección 15).
- **Parámetros generales** del modelo (ej. eficiencia base, punto de equilibrio, horizonte de semanas).

### Requisitos de usabilidad y prevención de errores (obligatorios)

- Todo campo que deba coincidir con un dato ya existente (Nombre_Persona, Área, Subárea, Nombre_Proyecto) debe cargarse mediante un **desplegable con las opciones existentes**, nunca como texto libre — para eliminar el error típico de "el nombre no coincide exactamente" que hoy ocurre al tipear en el Excel.
- Los campos de fecha deben usar un selector de fecha (calendario), no texto libre.
- Debe validarse en el momento de guardar (no recién al recalcular el modelo):
  - que Fecha_Desde no sea posterior a Fecha_Hasta;
  - que las horas u horas totales no sean negativas, ni cero cuando el campo es obligatorio;
  - que no se asigne un colaborador a un proyecto en un rango de fechas donde el colaborador ya tiene fecha de baja cargada;
  - que el Área/Subárea de un proyecto o cotización exista en el maestro correspondiente (o se ofrezca crearla de forma explícita, nunca crearla "silenciosamente" por un error de tipeo);
  - la regla de sobreasignación de la sección 7 (7.1 bloqueando si es asignación real, 7.2 solo alertando si es de cotización).
- Los listados (colaboradores, proyectos, asignaciones, ausencias) deben ser filtrables y ordenables por las columnas relevantes (Área, Subárea, estado, fecha), y deben permitir búsqueda por texto.
- Cualquier acción destructiva (baja de colaborador, eliminación de un registro) debe pedir confirmación explícita antes de aplicarse.

---

## 22. Importación de datos desde Excel (mecanismo secundario y eventual)

Este mecanismo **no reemplaza al panel de carga (sección 21)**, que es el camino principal para el uso diario. La importación desde Excel sirve para dos casos puntuales:

1. **Carga inicial**: traer de una sola vez, la primera vez que se usa la aplicación, toda la información que hoy vive en el archivo Excel `Disponibilidad_Descarr.xlsx`, sin tener que re-tipear nada a mano.
2. **Carga eventual posterior**: si en algún momento se acumularon datos sueltos en una planilla (por ejemplo, alguien completó un Excel de ausencias de un evento puntual) y se quieren sumar a la aplicación de una sola vez, en lugar de cargarlos uno por uno desde el panel.

No es un flujo que deba usarse todas las semanas — para la carga cotidiana está la sección 21.

- Debe existir una función de **importación por archivo Excel**, que lea las siguientes hojas con esta estructura de columnas (deben mapearse tal cual, respetando nombres y tipos de dato):

| Hoja origen | Campos |
|---|---|
| Colaboradores | Nombre_Persona (texto), Area (texto), Horas_Por_Semana (número), Fecha_Alta (fecha), Fecha_Baja (fecha, opcional) |
| Ausencias | Fecha (fecha), Nombre_Persona (texto), Horas_Vacaciones, Horas_Enfermedad, Horas_Estudio, Horas_Otros (números — la cantidad de columnas de tipo de ausencia puede variar), Horas_Extra_Semana (número) |
| Excepciones_Semanales | Fecha (fecha), Motivo (texto), Horas_A_Descontar (número) |
| Proyectos | Nombre_Proyecto (texto), Area (texto), Horas_Totales (número), Fecha_Inicio (fecha), Fecha_Deadline (fecha, opcional), Fecha_Fin_Real (fecha, opcional), Peso_Prioridad (número, opcional) |
| Proyectos_Cotizacion | Nombre_Proyecto (texto), Area (texto), Horas_Totales (número), Fecha_Inicio (fecha), Fecha_Deadline (fecha, opcional), Peso_Prioridad (número, opcional) |
| Asignaciones_Proyecto | Nombre_Persona (texto), Nombre_Proyecto (texto), Fecha_Desde (fecha), Fecha_Hasta (fecha, opcional), Peso_Dedicacion (número, opcional) |
| Parametros | parametro (texto — clave técnica), valor (número), descripcion (texto) |

- **Nota sobre Área/Subárea:** en el Excel actual el campo `Area` a veces combina área y subárea en un mismo texto (ej. "Simulacion - Procesos"). El importador debe ofrecer, durante la importación, separar automáticamente ese texto en Área/Subárea cuando detecte el patrón "Texto - Texto", pero **debe mostrarle al usuario el resultado de esa separación antes de confirmar la importación**, para que pueda corregirlo si el criterio automático se equivocó en algún caso. No debe aplicarse en silencio.
- El importador debe validar los datos antes de guardarlos definitivamente, mostrando un resumen de: cuántas filas se van a crear por hoja, y una lista de filas con problemas (nombres que no coinciden entre hojas, áreas inexistentes, fechas inválidas, horas negativas) para que el usuario las corrija antes de confirmar.
- La importación debe poder usarse tanto para la **carga inicial** (primera vez que se usa la aplicación) como para importaciones posteriores si el usuario todavía tiene datos sueltos en Excel que quiere sumar: en ese caso, debe identificar registros ya existentes por su clave natural (Nombre_Persona; Nombre_Proyecto; combinación Nombre_Persona + Nombre_Proyecto + Fecha_Desde, etc.) y preguntar si se deben **actualizar** los existentes o **omitirlos** — nunca duplicarlos silenciosamente.

---

## 23. Preparación para autenticación y base de datos (fuera del MVP, pero la arquitectura debe permitirlo)

- La aplicación debe guardar sus datos en una capa de persistencia (base de datos) diseñada desde el inicio para que, más adelante, se pueda:
  - conectar un sistema de autenticación/login de usuarios (múltiples usuarios, cada uno con sus credenciales), sin tener que rediseñar el modelo de datos;
  - registrar qué usuario hizo qué cambio y cuándo (trazabilidad básica de auditoría: quién cargó o modificó cada colaborador, ausencia, proyecto, asignación o cotización).
- No es necesario implementar el login ni el sistema de usuarios múltiples en esta primera versión, pero el modelo de datos y la capa de persistencia no deben asumir "un solo usuario sin identificar" de una forma que haga imposible agregar esto después sin reescribir todo.
- Si hay dudas sobre qué motor de base de datos, proveedor de autenticación, o nivel de permisos usar: no decidir por cuenta propia, preguntar antes de elegir la tecnología específica.

---

## 24. Antes de programar — checklist obligatorio para quien implemente

1. Si un campo, comportamiento o caso límite no está descripto en este documento con el detalle suficiente para programarlo sin ambigüedad, **preguntar antes de decidir por cuenta propia**.
2. No introducir la palabra "simular"/"simulación" en interfaz, nombres de tablas, variables o mensajes al usuario (sección 3).
3. Antes de dar por terminado el motor único (sección 4), verificar explícitamente que "modo con cotización sin cotizaciones seleccionadas" da el mismo resultado que "modo real", y dejar esa verificación como prueba automatizada si es posible.
4. Confirmar con el usuario cualquier decisión de UI/UX que no esté explícitamente descripta acá (por ejemplo: estilo visual exacto de un gráfico o de la alerta de sobreasignación) antes de darla por definitiva — el contenido y los filtros de cada vista (sección 20) sí son obligatorios, la estética no está definida acá.
5. Todos los gráficos y tablas de la sección 20 deben leer sus datos exclusivamente del motor único (sección 4); ninguna vista puede tener su propio cálculo paralelo de capacidad, ocupación o fechas.
6. El panel de carga (sección 21) y el importador de Excel (sección 22) deben aplicar las mismas validaciones y las mismas reglas de sobreasignación (sección 7) que el resto del sistema — no debe ser posible cargar, ni desde el panel ni desde la importación, un dato que el motor único rechazaría si se ingresara a mano en otra pantalla.
7. Antes de decidir la tecnología de base de datos o de autenticación (sección 23), o cualquier detalle no cubierto en este documento, preguntar al usuario en vez de elegir por defecto.
