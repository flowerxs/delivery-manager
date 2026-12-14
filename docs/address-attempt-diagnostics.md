# Diagnóstico de direcciones y reserva compartida

Preparado localmente. Requiere aplicar `supabase/address_attempt_diagnostics.sql` y aprobación expresa de publicación. No se ejecutó SQL en la base compartida durante la preparación.

## Hallazgos comprobados

La app recibe un objeto de Delysoft, pero extrae `direccion_entrega` como texto y procesa observaciones por separado. La búsqueda automática llama a `delysoftAddressParts` y envía una consulta de calle/puerta con contexto Montevideo, conservando apartamentos e indicaciones en el pedido. Si hay memoria confirmada, puede consultar primero el nombre canónico guardado. No envía el objeto completo del pedido a Google.

La pantalla revisa la cola cada 15 segundos; eso no equivale a consultar Google cada 15 segundos para cada pedido. Solo se seleccionan repartos pendientes de ubicación/tarifa, en cocina o listos, de a tres por lote y con dos minutos desde el intento anterior. En una misma pantalla se comparte una petición en curso. Sin embargo, la selección y el marcado anteriores eran dos operaciones separadas: dos pantallas podían seleccionar el mismo pedido antes de registrar el intento. El código demuestra esa ventana; no demuestra cuántas duplicaciones históricas ocurrieron ni que hayan causado una caída del proveedor.

## Corrección preparada

El servidor llama a `claim_delysoft_location_attempts` antes de buscar. La función vuelve a comprobar la elegibilidad y toma filas con `FOR UPDATE SKIP LOCKED`, actualizando el intento y creando un identificador de diagnóstico en la misma transacción. Solo las filas devueltas se procesan. Se usa la dirección actual devuelta por la reserva, no el texto de una selección anterior. Pantallas distintas comparten el mismo enfriamiento de dos minutos. Cambios de estado o dirección posteriores siguen protegidos por la función de guardado existente.

Un intento registra:

- Campo de dirección guardado al reservar el trabajo. Es la copia procesada por la importación, no una captura literal del paquete HTTP ni el JSON completo con contactos.
- Calle/puerta interpretadas y las consultas realmente enviadas al buscador, incluida la consulta de memoria o de esquina cuando corresponda.
- Hasta cinco sugerencias por consulta, coincidencia de calle/puerta y las respuestas de ubicación/cobertura/tarifa.
- Inicio, final, fase y resultado: ubicado, sin coincidencia, fallo de proveedor, rechazo al guardar o intento interrumpido.

Las llamadas fallidas también se cuentan. No se registran tokens de sesión/búsqueda, place IDs, cuerpos completos del proveedor, nombres de clientes ni teléfonos como campos del diagnóstico. Cada petición conserva su respuesta/error original. Un fallo al guardar el diagnóstico no convierte un guardado de ubicación correcto en un fallo ni dispara otra búsqueda inmediata. Intentos sin final se marcan interrumpidos al reservar un reintento después del enfriamiento.

## Vista y permisos

Un panel plegable dentro de `/supervision` muestra los últimos 30 intentos automáticos. Se consulta al abrirlo, por cambios del registro o actualización manual. GET `/api/supervision/addresses` exige la cuenta personal habilitada; no importa, busca, cotiza ni escribe. La cuenta compartida no puede usar ese endpoint. Las tablas permiten lectura al personal y al titular de Supervisión; no conceden escritura directa a authenticated. Las funciones de reserva/registro exigen rol admin/operations. Los cadetes y anon no pueden leer el registro ni reservar trabajo. El registro conserva el pedido/identificador y el texto aunque el cierre quite los pedidos de la pantalla operativa.

## Activación

1. Aplicar el SQL completo. Debe devolver `bloqueo_entre_pantallas: true` y `diagnostico_direcciones: true`.
2. Con la aprobación de Georgi, publicar la versión preparada. Publicar antes del SQL bloquearía el procesamiento automático de direcciones hasta instalar las funciones nuevas; no existe una alternativa silenciosa que vuelva al marcado inseguro.
3. Los siguientes intentos generarán registros. No se inventan consultas de servicios anteriores. Esta instrumentación cubre el proceso automático; las búsquedas manuales existentes mantienen su lógica y no se presentan como intentos automáticos.

Pruebas de dos pantallas compitiendo, una sola búsqueda/cotización, enfriamiento, cambios del texto entre selección y reserva, permisos, permanencia al cerrar pedidos, no almacenamiento de sesiones/contactos y distinción de fallos por etapa. No se modificaron pedidos reales para probarlo.
