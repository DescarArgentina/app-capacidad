# Convenciones de este proyecto

Este proyecto usa git (aunque todavía no tiene repositorio remoto en GitHub).
Las siguientes reglas son obligatorias para cualquier sesión de Claude Code que
trabaje acá, sin excepción:

## 1. Nunca dupliques la carpeta del proyecto

Nada de crear "capacidad_v2", "capacidad_v3", "capacidad - copia", ni ninguna
variante de eso, para trabajar en una versión nueva o en un cambio grande.
Este proyecto ya tiene control de versiones — no hace falta, y genera
confusión real (carpetas con historiales de git que no se conocen entre sí).

Trabajá siempre en esta misma carpeta, la que ya tiene el `.git` de este
proyecto.

## 2. Para cambios grandes o experimentales, usá una rama

En vez de copiar la carpeta, creá una rama nueva:

```
git checkout -b nombre-descriptivo-del-cambio
```

Trabajá ahí tranquilo. Cuando quien está a cargo del despliegue confirme que
el cambio está probado y listo, fusioná a `master`:

```
git checkout master
git merge nombre-descriptivo-del-cambio
```

Para cambios chicos (arreglos de bugs puntuales, ajustes menores) no hace
falta rama — se puede comitear directo en `master`.

## 3. Comiteá seguido, con mensajes descriptivos

Seguí el estilo que ya se viene usando: "Version N: descripción breve de qué
cambió y por qué". Esto ya funciona bien, no hay que cambiarlo. Comiteá cada
avance real, no dejes cambios sueltos sin comitear por mucho tiempo.

## 4. Cuando algo esté listo para desplegarse en el servidor, marcalo con un tag

Cuando quien está a cargo del despliegue confirme que un conjunto de cambios
está terminado y quiere que se despliegue en el servidor de la organización,
generá un tag sobre ese commit puntual:

```
git tag listo-para-deploy-AAAA-MM-DD
```

Esto le permite a quien haga el despliegue identificar sin ambigüedad cuál es
exactamente el commit que hay que llevar a producción, sin tener que adivinar
en qué carpeta o rama está el código correcto.

## 5. Si en algún momento aparece más de una copia de este proyecto

Si por error volvés a encontrar una carpeta duplicada (por ejemplo, una vieja
"capacidad_v2" o "capacidad_v3" que haya quedado de antes de que existiera
este archivo), avisá antes de seguir trabajando ahí — hay que rescatar
cualquier cambio útil que tenga y fusionarlo a esta carpeta antes de poder
borrarla con tranquilidad.
