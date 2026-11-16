# Análisis de Capacidad — DESCAR

Aplicación web de planificación de capacidad: cuántas horas tiene cada colaborador y área, cuándo termina cada
proyecto, quién está sobreasignado y cómo afectaría la capacidad un proyecto potencial (cotización).
Reemplaza al reporte de Power BI y al Excel `Disponibilidad_Descarr.xlsx`, que fue solo la carga inicial: hoy los datos
se cargan y se editan desde la propia aplicación.

Las reglas de negocio están en `docs/especificacion-original.md`. Todo lo que ese documento dejaba sin definir está
acordado y anotado en [DECISIONES.md](DECISIONES.md). **Nada se decide por cuenta propia: se consulta antes.**
Para retomar el trabajo en una conversación nueva, el archivo de traspaso es
[CONTEXTO-COMPLETO.md](CONTEXTO-COMPLETO.md) (reglas de trabajo, mapa del código, fórmulas, validaciones, pendientes).

---

## Cómo usarla

Doble clic en **0-Abrir aplicacion.bat** (está en esta misma carpeta): levanta la aplicación y abre el navegador.
**No cierres la ventana negra mientras la uses**: ahí corre el programa. Para cerrar todo, cerrá esa ventana.
La dirección es `http://localhost:5173` y, por ahora, solo se entra desde la computadora donde corre.

La primera vez pide elegir o crear un usuario (sin contraseña): sirve solo para dejar registrado quién hizo cada cambio
en **Auditoría**. La tecla **F2** abre la guía de uso dentro de la aplicación (`public/instructivo.html`).

| Archivo | Qué hace |
|---|---|
| **0-Abrir aplicacion.bat** | Levanta la aplicación y abre el navegador. |
| **1-Ver informe.bat** | Calcula todo y muestra los números por consola (control interno). |
| **2-Verificar datos contra Excel.bat** | Compara la base contra el Excel original. Hoy no hay Excel: no tiene qué comparar. |
| **3-Reimportar Excel.bat** | Vuelve a leer el Excel original. Hoy no hay Excel: no se usa. |
| **4-Correr pruebas.bat** | Corre las pruebas automatizadas (más de mil quinientas). |
| **5-Ver historial de versiones.bat** | Muestra cada versión del programa. Solo lee. |
| **6-Volver a una version anterior.bat** | Vuelve el código a una versión anterior; la actual queda respaldada. No toca la base. |

### Si preferís la consola

```
npm run dev            # levanta servidor (3001) y pantalla (5173)
npm test               # pruebas automatizadas
npm run typecheck      # revisión de tipos
npm run build          # compila para producción
npm run informe        # informe de control por consola
```

---

## Qué tiene

- **Tablero:** resumen semanal (horas ocupadas vs. disponibles, objetivo, KPI), detalle por proyecto, resumen trimestral
  (fiscal) y Gantt por colaborador, con filtros por área, subárea, estado y período.
- **Cotizaciones:** proyectos potenciales con personas asignadas, impacto sobre la capacidad real y conversión a proyecto.
  Una cotización nunca modifica el modelo real.
- **Colaboradores y Datos:** altas, ediciones y bajas lógicas de colaboradores, áreas, clientes, proyectos (con pausas y
  cierre), asignaciones, ausencias y horas extra (con importación desde Excel), feriados y parámetros.
- **Reglas al guardar:** una asignación que deja a alguien por encima del 100 % de su capacidad semanal no se guarda, tanto
  en proyectos como en cotizaciones; fechas imposibles, bajas, topes y rangos de parámetros también se validan.
- **Auditoría:** quién cambió qué y cuándo, incluidos los borrados.
- **Informe:** semanal automático (lunes 8:30) y a pedido, en PDF y Excel, con los cambios respecto de la semana anterior.

---

## Configuración

`config.json`:

```json
{
  "excelOrigen": "ruta del Excel original (ya no existe)",
  "carpetaInformes": "carpeta donde se guarda el informe semanal"
}
```

Variables de entorno opcionales: `PUERTO` (API, 3001 por omisión), `CAPACIDAD_SIN_PROGRAMADOR=1` (desactiva el informe
automático) y `CAPACIDAD_CARPETA_INFORMES` (reemplaza a `carpetaInformes`).

---

## Respaldo y versionado

- **Base de datos:** `datos/capacidad.db`. Para respaldarla, copiá esa carpeta aparte (no se versiona con el código).
  Antes de cambios grandes se dejan copias en `datos/_respaldos/`.
- **Código:** cada cambio queda guardado como una versión ("Version N: descripción") con Git; la anterior siempre es
  recuperable con **5** y **6**. Los detalles están en la sección D27 de [DECISIONES.md](DECISIONES.md).

---

## Dónde está cada cosa

```
datos/capacidad.db          la base de datos (copiala para respaldarla)
config.json                 carpeta de informes (y ruta del Excel original)
DECISIONES.md               todas las decisiones acordadas, con su motivo
CONTEXTO-COMPLETO.md        traspaso para retomar el trabajo en una conversación nueva
public/instructivo.html     guía de uso dentro de la aplicación (F2)
docs/                       especificación original y plan de pruebas
src/motor/                  motor único de cálculo y capa de vistas (lo único que leen las pantallas)
src/servidor/               API, base de datos, validaciones, informe e importación de ausencias
src/importador/             importador del Excel original
src/web/                    pantallas
```

## Requisitos

Node.js (instalado en `C:\Program Files\nodejs`) y Git (en `C:\Program Files\Git`, necesario solo para los accesos 5 y 6).
Los accesos `.bat` los agregan al PATH solos, así que no hay que configurar nada.
