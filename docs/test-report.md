# Reporte final de QA — Motor de cálculo de capacidad

Cierre del encargo descrito en la conversación: validar y verificar el motor de
predicción de fecha de fin de proyectos/cotizaciones de "Análisis de Capacidad",
siguiendo las 5 reglas de trabajo acordadas (no tocar producción sin aprobación, no
ajustar tests para tapar bugs reales, oráculos independientes, no inventar reglas
ambiguas, trabajar por fases). Ver [test-plan.md](test-plan.md) para el detalle de
cada caso planeado.

## 1. Resumen

- **334 tests**, **100% pasando** (`npm test`), 0 tests rotos, 0 tests ajustados para
  ocultar un resultado incorrecto.
- Los 3 bugs de la sección 2 **ya fueron corregidos** (aprobados por el usuario) y sus
  tests, que originalmente estaban en rojo intencional (`it.fails`), ahora pasan en
  verde como cualquier otro — confirmando el fix, no ocultando nada.
- **92 tests nuevos** agregados en esta Fase 3, sobre una base de 242 tests
  preexistentes (`calendario`, `capacidad`, `estacional`, `motor`, `reglas`,
  `vistas.test.ts`, todos en `src/motor`).
- **Cobertura de código** (`npm run test:coverage`, V8):

  | Área | % líneas | Nota |
  |---|---|---|
  | `src/motor` (el motor de cálculo en sí) | **97.4%** | Prácticamente exhaustivo — es el corazón del sistema y el foco de este encargo. |
  | `src/servidor` | 29.7% | Ver detalle abajo — cobertura pareja donde se enfocó el trabajo (validaciones), floja en el resto. |
  | `src/importador`, `src/web`, `index.ts`, `informe.ts`, `config.ts` | 0% | Fuera del alcance de este encargo (ver sección 4). |
  | **Total del repo** | 21.7% | Bajo porque promedia con la UI y el importador, sin tests propios. |

  El número que importa para este encargo es el de `src/motor`: 97.4% de líneas,
  90.5% de ramas. Las líneas sin cubrir son en su mayoría *branches* defensivos
  (`jornadaEstandar <= 0`, `n === 0` en acumuladores) ya ejercitados indirectamente por
  otros tests, no lógica de negocio sin probar.

## 2. Bugs encontrados, por severidad

Los 3 fueron aprobados y **ya están corregidos** en el código. Se deja la descripción
completa (repro, causa, fix aplicado) como referencia y para el historial.

### BUG-003 — Severidad ALTA: no hay ningún aviso cuando ausencia + feriado superan las horas base de la semana — ✅ CORREGIDO

- **Regla de negocio** (confirmada por vos): *"no debería poder restarse más de 45 hs
  que son las normales... debería avisar que estás restando en esa semana más hs de
  las que podés"*.
- **Repro**: colaborador de 45 h/semana con 40 h de ausencia + 9 h de feriado la misma
  semana (49 h > 45 h base). Test: [categoriaA.test.ts:296](../src/motor/categoriaA.test.ts#L296) (`A-22b`).
- **Esperado**: el motor debería agregar un aviso a `ResultadoMotor.avisos` señalando
  el sobre-descuento de esa semana para ese colaborador.
- **Actual**: `horasNetasSemana` (`src/motor/capacidad.ts:143-154`) hace
  `Math.max(0, netas)` en silencio. No existe ningún mecanismo de aviso para este
  caso en todo `motor.ts` (se revisaron los 4 `avisos.push(...)` existentes: son por
  proyecto sin cubrir sus horas o por asignación sin capacidad disponible — ninguno
  cubre el sobre-descuento semanal).
- **Fix aplicado** (`src/motor/motor.ts`, dentro de `calcular()`, al construir el mapa
  `capacidad`): cuando `detalle.horasAusencia + detalle.horasFeriado > detalle.horasBase`
  para un colaborador en una semana, se agrega un aviso a `ResultadoMotor.avisos`:
  `"<nombre> tiene <ausencia+feriado> h de ausencia/feriado cargadas en la semana del
  <semana>, mas de las <base> h que tiene esa semana."`. No se tocó la fórmula de D7
  en sí (`horasNetasSemana` sigue clampeando a 0 igual que antes): el aviso es
  puramente informativo, no cambia ningún número del cálculo.
- **Test que lo confirma**: [categoriaA.test.ts:296](../src/motor/categoriaA.test.ts#L296) (`A-22b`), ahora en verde.

### BUG-001 — Severidad MEDIA: `pesoPrioridad` negativo se rechaza en Proyecto pero no en Cotización — ✅ CORREGIDO

- **Regla de negocio** (confirmada por vos): *"no se puede poner peso prioridad
  negativo"*.
- **Repro**: crear una cotización con `pesoPrioridad: -10`. Test:
  [categoriaE.test.ts:149](../src/servidor/categoriaE.test.ts#L149) (`E-07b`).
- **Esperado**: error de validación, igual que al crear un proyecto con el mismo dato.
- **Actual**: `validarProyecto` (`src/servidor/crud.ts:1330-1331`) sí llama a
  `validarHorasPositivas(entrada.pesoPrioridad, 'Peso de prioridad', false)`, que
  rechaza negativos. `validarCotizacion` (`src/servidor/crud.ts:2084-2107`) no llama a
  ningún validador para ese campo: es una asimetría entre las dos entidades, no una
  ausencia total de la regla (esto corrige lo que se había documentado en la Fase 1).
- **Fix aplicado**: se agregó en `validarCotizacion` (`src/servidor/crud.ts`) la misma
  validación que ya existía en `validarProyecto`:
  ```ts
  if (entrada.pesoPrioridad !== null) {
    errores.push(...validarHorasPositivas(entrada.pesoPrioridad, 'Peso de prioridad', false));
  }
  ```
- **Test que lo confirma**: [categoriaE.test.ts:149](../src/servidor/categoriaE.test.ts#L149) (`E-07b`), ahora en verde.

### BUG-002 — Severidad BAJA: un feriado cargado en sábado o domingo se acepta sin aviso — ✅ CORREGIDO

- **Regla de negocio** (confirmada por vos): *"si un feriado cae sábado o domingo,
  debería avisarte que cae en esos días y no ser válido"*.
- **Repro**: `crearExcepcion({ fecha: '2026-01-10' (sábado), ... })`. Test:
  [categoriaE.test.ts:193](../src/servidor/categoriaE.test.ts#L193).
- **Esperado**: error de validación indicando que la fecha cae en fin de semana.
- **Actual**: `crearExcepcion` y `actualizarExcepcion` (`src/servidor/crud.ts:1106` y
  `:1131`) colapsan la fecha con `lunesDe(entrada.fecha)` antes de guardar, sin
  verificar antes si el día de la semana original era sábado o domingo. El día
  original no se persiste en ningún lado, así que hoy es imposible saber después si
  el feriado se cargó "bien" o "mal".
- **Fix aplicado**: se agregó una función `validarNoFinDeSemana` en `crud.ts`, usada
  en `crearExcepcion` y `actualizarExcepcion` antes de `exigir(errores)`:
  ```ts
  function validarNoFinDeSemana(fecha: ISODate): string[] {
    try {
      const dia = diaDeSemanaISO(fecha); // 1 = lunes ... 7 = domingo
      if (dia === 6 || dia === 7) {
        return ['La fecha cae sabado o domingo: un feriado tiene que caer en un dia habil.'];
      }
    } catch {
      // fecha invalida: ya la reporta validarRangoDeFechas
    }
    return [];
  }
  ```
- **Test que lo confirma**: [categoriaE.test.ts](../src/servidor/categoriaE.test.ts) (describe `A-25 (BUG-002, corregido)`), ahora en verde.
- **Severidad baja** porque el impacto era solo cosmético/de exactitud del reporte de
  feriados (el feriado igual se aplicaba esa semana), no afectaba el cálculo de
  capacidad en sí.

## 3. Reglas de negocio: estado final

Las 7 preguntas de la Fase 1 quedaron todas respondidas (ver hilo de la conversación).
Quedan dos puntos menores:

1. **Rango válido de `eficienciaBase`**: hoy el motor acepta cualquier número, incluso
   negativo (ver `categoriaA.test.ts`, tests A-07/A-08) o mayor a 1, y el resultado se
   propaga sin clamp (`horasEfectivas` puede terminar siendo negativa). **Decisión del
   usuario: se deja así, sin agregar validación de rango.** No es un bug, es un
   comportamiento aceptado a propósito.
2. **F-07** (¿el validador de guardado y la alerta del motor pueden mostrar mensajes
   contradictorios?): al analizarlo con cuidado, una asignación "exclusiva" (peso
   `null`) siempre consume exactamente el remanente hasta completar 1,0 de demanda
   cuando conviven con al menos una explícita, así que no se encontró un escenario
   real donde ambos chequeos diverjan. Se recomienda una revisión manual puntual si en
   el futuro aparece un caso de sobreasignación que la UI no explique bien, pero no se
   encontró evidencia de un bug concreto.

## 4. Áreas sin cobertura y riesgos restantes

| Área | Cobertura | Riesgo |
|---|---|---|
| `src/importador` (Excel → base) | 0% | Alto volumen de lógica de mapeo/normalización sin ningún test. Cualquier cambio en el formato del Excel de origen es puro riesgo hoy. |
| `src/web` (React, toda la UI) | 0% | Filtros, formularios y validaciones del lado del cliente sin cobertura. El riesgo está parcialmente mitigado porque las validaciones "que importan" (`reglas.ts`) se comparten con el servidor. |
| `src/servidor/index.ts` (capa HTTP) | 0% | Ver limitación de H-01 (sección 5). El *contenido* de cada endpoint (las funciones de `crud.ts` que invoca) sí está probado; lo que no se probó es el enrutamiento HTTP, el parseo de body/query, ni los códigos de estado. |
| `src/servidor/crud.ts` | 32.6% | Se cubrieron a fondo las validaciones (Categoría E). No se cubrieron: ABM de `area`/`subarea`/`cliente`, listados (`listarProyectos`, `listarAsignaciones`, etc.), `crearAusenciasEnLote`, ni las ramas de auditoría/formateo de cambios. Riesgo medio: son en su mayoría CRUD directo sobre SQLite, de menor complejidad que las validaciones ya probadas. |
| `src/servidor/informe.ts`, `config.ts` | 0% | Scripts auxiliares, fuera del alcance de "predicción de fecha de fin". |

## 5. Cómo correr la suite

```bash
npm test              # toda la suite, una sola vez
npm run test:watch    # modo watch, para desarrollo
npm run test:coverage # con reporte de cobertura (V8), agregado en esta fase
```

Un solo comando (`npm test`) corre los 334 tests en ~2-8 segundos (el grueso del
tiempo lo consumen los 7 tests de Categoría F, que corren fast-check con ~40
iteraciones cada uno, y el benchmark de Categoría H).

### Integración con CI

No existía ninguna carpeta `.github/workflows` en el repositorio. Sugerencia mínima
(no aplicada, a la espera de que decidas si querés que la agregue):

```yaml
# .github/workflows/tests.yml
name: Tests
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - run: npm test
      - run: npm run typecheck
```

`npm run test:coverage` se puede agregar como un paso aparte si en algún momento
quieren trackear el número de cobertura a lo largo del tiempo (por ejemplo, subiendo
el reporte a Codecov), pero no es necesario para el gate básico de "no rompas nada".

## 6. Qué NO se hizo (y por qué)

- **Los 3 bugs se corrigieron recién con tu aprobación explícita**, nunca antes
  (Regla 1). Los únicos archivos de producción modificados en todo el encargo son:
  `package.json` (3 devDependencies + 1 script), `src/servidor/crud.ts` (BUG-001 y
  BUG-002) y `src/motor/motor.ts` (BUG-003) — los tres cambios descritos en la sección 2.
- **No se escribieron tests de `src/importador` ni `src/web`**: estaban fuera del
  foco explícito del encargo ("valida y verifica... el motor que predice la fecha de
  finalización"), y sumarlos hubiera sido un esfuerzo comparable al de todo lo hecho
  hasta acá. Quedan como el hueco de cobertura más grande si se quiere continuar.
- **No se implementó H-01 tal como estaba planteado** (HTTP real): requiere un cambio
  mínimo en `src/servidor/index.ts` (exportar `app`, mover `app.listen()` detrás de un
  guard) que no se aplicó sin tu aprobación explícita.
