# Privacidad

Markdown Workspace **trabaja en tu dispositivo y protege tu privacidad de forma predeterminada**.

## Recopilación de datos

- No necesitas una cuenta.
- La versión de disponibilidad general no incluye sincronización en la nube.
- Las versiones distribuidas no incluyen telemetría ni herramientas de análisis de uso.
- Durante la edición normal, el contenido de tus documentos permanece en tu dispositivo.

## Uso de la red

Las funciones que usan la red son opcionales.

| Actividad | Cuándo se conecta | Destinos |
|---|---|---|
| **Búsqueda de actualizaciones** | Al elegir Acerca de → Buscar actualizaciones o al activar las comprobaciones automáticas, desactivadas de forma predeterminada | `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` (manifiesto y archivos de actualización firmados) |
| **Imágenes remotas** | Solo cuando lo permite el ajuste de la vista previa (Bloquear, Preguntar o Permitir) | Las direcciones que hayas elegido cargar |

Al elegir **Avisos de terceros** en «Acerca de», es posible que se abra la página de avisos de GitHub en tu navegador.

## Datos locales

La aplicación solo guarda estos datos en tu dispositivo.

- Ajustes y preferencias.
- Estado de la sesión, como las pestañas abiertas y la posición de la ventana.
- Copias de recuperación de los cambios sin guardar, almacenadas por separado de los ajustes.
- Lista de archivos recientes, que solo contiene las rutas.
- Registros de diagnóstico en la carpeta de datos de la aplicación (`logs/app.jsonl` con rotación de archivos).

## Registros y diagnóstico

Los registros de diagnóstico se guardan **solo en tu dispositivo**. De forma predeterminada, recogen los resultados de operaciones como abrir, guardar y buscar, así como los errores con sus identificadores de correlación. Se excluyen el texto de los documentos, el contenido del portapapeles, las consultas de búsqueda y el texto de las coincidencias o fragmentos encontrados. Para identificar cada ruta se guarda el nombre del archivo junto con un hash corto. La ruta completa se mantiene privada.

En **Ajustes → Privacidad** tienes tres opciones.

- **Abrir carpeta de registros** muestra la carpeta local `logs/` en el gestor de archivos.
- **Borrar registros** elimina solo los archivos de registro autorizados. Conserva los datos de recuperación, los ajustes y los documentos.
- **Exportar diagnóstico…** permite revisar y guardar un ZIP con información de la compilación y de la plataforma, un resumen de los ajustes sin datos sensibles y, si lo deseas, los registros autorizados. Del CSS personalizado solo se incluyen la longitud y el hash.

El paquete de diagnóstico se guarda en la ubicación que elijas. Nunca se sube automáticamente. Quedan excluidas las copias de recuperación, los datos de edición de la sesión y el contenido de los documentos.

## Tus documentos

Tus archivos Markdown siguen siendo tuyos. Se guardan como texto sin formato en tu sistema de archivos y puedes abrirlos con cualquier editor.

Consulta también [Actualizaciones](../updates.md) y [Seguridad y recuperación de datos](data-safety-and-recovery.md).
