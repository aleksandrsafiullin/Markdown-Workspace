# Seguridad y recuperación de datos

Markdown Workspace da prioridad a la protección de tus archivos.

## Principios

1. **Los archivos del disco son la referencia.** La aplicación trabaja directamente con ellos sin recurrir a una base de datos propia.
2. **Guardado atómico.** Para evitar que una escritura incompleta dañe el archivo, primero se escribe un archivo temporal y después se le asigna el nombre de destino.
3. **Protección ante conflictos.** Si otro programa modifica un archivo abierto, tú decides qué cambios conservar.
4. **Recuperación tras cierres inesperados.** La aplicación crea copias periódicas de los cambios sin guardar y te ofrece recuperarlas al volver a iniciarse.

## Editores externos

Puedes usar Markdown Workspace junto con Cursor, Git y otras herramientas. La aplicación supervisa los archivos de las rutas autorizadas para detectar cambios externos.

| Estado del documento | Comportamiento |
|---|---|
| Sin cambios pendientes | Si el archivo cambia en el disco, se puede volver a cargar automáticamente. |
| Con cambios sin guardar | Se conservan tus cambios. Puedes comparar las versiones, conservar la local, aceptar la del disco o combinar ambas. Cuando es posible, la combinación también tiene en cuenta la versión base. |

## Ubicación de los datos de recuperación

Las copias de recuperación se guardan en la carpeta de datos de la aplicación, con esta estructura.

```text
{app_data_dir}/recovery/
  manifest.json
  blobs/{snapshotId}.json
```

Estas copias **nunca** se escriben en `settings.json`, `session.json`, `workspace.json` ni en tus archivos Markdown originales.

| Ajuste | Valor predeterminado |
|---|---|
| Tiempo de inactividad antes de crear una copia | **2 segundos** (`recoveryIdleMs`) |
| Plazo de conservación | **14 días** (`recoveryRetentionDays`) |
| Espacio máximo para todas las copias | **128 MiB** (límite fijo) |
| Versiones por documento | Hasta **2**, la actual (`current`) y la anterior (`previous`) |

Cada copia se identifica con un UUID que oculta el nombre del documento. La aplicación comprueba su integridad con SHA-256 y la guarda mediante una escritura atómica (fsync → rename). Si falla el almacenamiento de recuperación, aparece un aviso permanente que indica que tus cambios han quedado sin protección. Puedes seguir usando **Guardar**.

## Al reiniciar

Si quedan copias de una sesión anterior, por ejemplo tras un cierre inesperado, Markdown Workspace muestra la pantalla de recuperación **antes** de restaurar tus pestañas habituales. Puedes restaurar cada copia en una pestaña, guardarla en otra ubicación o descartarla definitivamente. Cuando hayas revisado todas las copias, pulsa **Continuar** para reunir las pestañas recuperadas con las de la última sesión sin perder el trabajo recuperado.

## Archivos eliminados o movidos

Si otro programa elimina o mueve un archivo abierto y la aplicación pierde acceso a él, te avisará de que ya no lo encuentra. Puedes usar **Guardar como** o restaurar una copia de recuperación, si la hay. Tus cambios pendientes se conservan.

## Lo que la aplicación nunca hace

- Sobrescribir tus cambios sin avisar si el archivo ha cambiado en el disco.
- Descartar los cambios pendientes sin pedir confirmación.
- Bloquear archivos o impedir que otros programas los editen.
- Indicar que tus cambios están protegidos si el almacenamiento de recuperación no está disponible o la función está desactivada.
- Mezclar las copias de recuperación con los ajustes o con las carpetas de tus documentos.

Estas reglas se aplican a los archivos abiertos, los cambios externos y la recuperación al iniciar la aplicación.
