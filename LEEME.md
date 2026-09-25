# Capacidad y Cotizaciones — DESCAR

Aplicación de planificación de capacidad y análisis de proyectos potenciales.
Reemplaza el uso diario del Excel `Disponibilidad_Descarr.xlsx`.

Las reglas de negocio están en `Prompt_Modulo_Cotizaciones_v2.md`.
Todo lo que ese documento dejaba sin definir está acordado y anotado en
[DECISIONES.md](DECISIONES.md). **Nada se decidió por cuenta propia.**

---

## Cómo probarlo hoy

Doble clic en cualquiera de estos archivos, que están en esta misma carpeta
(`C:\_dev\capacidad`):

| Archivo | Qué hace |
|---|---|
| **0-Abrir aplicacion.bat** | Levanta la aplicación y abre el navegador en la pantalla de capacidad semanal. **No cierres la ventana negra** mientras la uses: ahí corre el programa. Para cerrar todo, cerrá esa ventana. |
| **1-Ver informe.bat** | Calcula todo y muestra los números: capacidad semanal, fecha estimada de fin de cada proyecto, quién no llega a su fecha límite, sobreasignaciones, factor estacional e impacto de las cotizaciones. |
| **2-Verificar datos contra Excel.bat** | Compara campo por campo la base contra el Excel y avisa si hay alguna diferencia. Solo lee: no modifica nada. |
| **3-Reimportar Excel.bat** | Vuelve a leer el Excel y reemplaza los datos. Primero muestra qué va a hacer y pregunta antes de escribir. |
| **4-Correr pruebas.bat** | Corre las 151 pruebas automatizadas del motor, incluida la de consistencia obligatoria (sección 24.3). |
| **5-Ver historial de versiones.bat** | Muestra cada versión del programa, con fecha y qué cambió. Solo lee: no modifica nada. |
| **6-Volver a una version anterior.bat** | Vuelve el código a una versión anterior si algo salió mal. La versión actual queda respaldada, nunca se pierde. No toca la base de datos. |

La ventana queda abierta al terminar, así podés leer el resultado.

### Si preferís la consola

Abrí una consola en esta carpeta y usá:

```
npm run informe        # informe de capacidad
npm run verificar      # comparar base contra Excel
npm run importar       # analizar el Excel (no escribe)
npm run importar -- --confirmar
npm test               # pruebas automatizadas
```

El informe es largo. Para guardarlo en un archivo:

```
npm run informe > informe.txt
```

---

## Qué está construido y qué falta

**Listo y probado:**

- Motor único de cálculo (secciones 4 a 12): capacidad efectiva por persona y semana,
  reparto de horas con prioridad de asignaciones directas, pool por subárea/área con
  redistribución del sobrante, fechas de fin exactas al día, detección de
  sobreasignación, factor estacional calculado y auditable.
- Importador del Excel con validación previa y separación Área/Subárea confirmada
  antes de aplicarse (sección 22).
- Base de datos SQLite con auditoría y usuarios previstos desde el diseño (sección 23).
- 151 pruebas automatizadas, incluida la prueba de consistencia de la sección 24.3.
- **Navegación:** cuatro pestañas (Tablero · Cotizaciones · Colaboradores · Datos), con
  selector de vista dentro del Tablero.
- **Vista 20.1 — Resumen de capacidad semanal:** gráfico de horas ocupadas vs.
  disponibles por semana en tres formas a elección (barras apiladas, barras agrupadas o
  líneas), línea de **objetivo de horas ocupadas** (tipeable directamente en horas por
  semana, se prorratea al filtrar un Área/Subárea), marcador de la semana en curso,
  filtros por Área/Subárea/estado/proyecto y período, las cuatro tarjetas de KPI y la
  tabla de detalle semanal.
- **Reglas de validación al guardar** (secciones 7.1, 7.2 y 21), compartidas por el
  panel de carga y el importador, con la regla de sobreasignación que bloquea en
  asignaciones reales y solo avisa en cotizaciones.
- **Panel de datos — Colaboradores:** alta, edición y baja lógica, con desplegables de
  Área y Subárea, creación explícita de áreas, listado filtrable y ordenable, y
  confirmación antes de dar de baja.

**Falta:**

- Resto del panel de datos (sección 21): ausencias, feriados, proyectos, asignaciones,
  cotizaciones y parámetros.
- Resto del tablero (sección 20): detalle de horas por proyecto (20.2), impacto de
  cotizaciones (20.3), Gantt por colaborador (20.4), resumen trimestral (20.5).
- Pestaña de Cotizaciones con selección interactiva (secciones 14 a 17).
- Conversión de cotización a proyecto (sección 13).

---

## Configuración

`config.json` guarda la ruta del Excel de origen, para no tipearla en cada comando:

```json
{
  "excelOrigen": "E:\\Proyectos\\...\\Disponibilidad_Descarr.xlsx"
}
```

Si movés el Excel, cambiá esa ruta.

Los parámetros del modelo (eficiencia, objetivo de horas, horizonte) salen de la
hoja `Parametros` del Excel y se guardan en la base. El objetivo también se puede
editar directamente desde el Tablero.

---

## Versionado

Cada cambio en el código queda guardado como una **versión**, con la anterior siempre
recuperable — usá **5-Ver historial de versiones.bat** para verlas y
**6-Volver a una version anterior.bat** si algo sale mal. El versionado es solo del
código: la base de datos (`datos/capacidad.db`) no se toca al cambiar de versión y no
se versiona con el código — para respaldarla, copiá esa carpeta aparte.

Los detalles de cómo funciona están en la sección D27 de [DECISIONES.md](DECISIONES.md).

---

## Dónde está cada cosa

```
datos/capacidad.db          la base de datos (copiala para respaldarla)
config.json                 ruta del Excel de origen
DECISIONES.md               todas las decisiones acordadas, con su motivo
src/motor/                  motor unico de calculo (secciones 4 a 12)
  calendario.ts             semanas, dias habiles, prorrateo, fechas exactas
  capacidad.ts              capacidad efectiva por persona y semana
  estacional.ts             factor estacional (seccion 9)
  escenario.ts              arma la lista de proyectos y cotizaciones a considerar
  motor.ts                  el calculo: reparto, pool, fechas, sobreasignacion
src/importador/             lectura y validacion del Excel (seccion 22)
src/servidor/               base de datos, lectura del modelo, informe
No vigente/                 material de referencia y herramientas ya usadas, no
                             hace falta para que la app funcione (ver mas abajo)
```

### La carpeta "No vigente"

Guarda cosas que ya cumplieron su función pero no son necesarias para que la
aplicación funcione: no hace falta copiarla si trasladás la app a otra
computadora o a un servidor.

```
No vigente/scripts/                          herramientas de diagnostico del Excel,
                                              usadas durante la construccion de la app
No vigente/Archivos power bi para validacion/  Excel, .pbix y codigo DAX/M del
                                                reporte original, usados solo para
                                                validar la app contra el reporte
                                                anterior
```

## Requisitos

Node.js (instalado en `C:\Program Files\nodejs`) y Git (instalado en
`C:\Program Files\Git`, necesario solo para los accesos 5 y 6 de versionado). Los
accesos directos `.bat` los agregan al PATH solos, así que no hay que configurar nada.
