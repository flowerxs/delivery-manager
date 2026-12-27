# Sincronización de la app con la caja de Delysoft

## Qué conecta

Se consume el objeto caja de pedidos_delysoft_en_directo para MISUSHI_MVD. Solo admite abierta/mediodia, abierta/nocturna, cerrada/null y sin_datos/null. No deduce cierres por falta de pedidos, por la hora ni por la antigüedad de capturado_en: ese campo corresponde a pedidos, no a caja.

La primera lectura válida solo establece una referencia. No archiva ni limpia pedidos existentes. Las siguientes transiciones observadas funcionan así:

- Mediodía a cerrada, o mediodía a nocturna: cierre intermedio. Archiva la operación, deja a los cadetes no disponibles y conserva sus turnos y acumulados.
- Nocturna a cerrada, o nocturna a mediodía: cierre de jornada. Archiva la operación y finaliza los turnos de cadetes; el historial se conserva y sus siguientes ingresos crean turnos nuevos.
- Cerrada a abierta: reanuda la recepción, sin repetir el archivo anterior.
- Sin datos, respuesta inválida o error de red: no produce un cierre.

Si hay pedidos sin entregar o vueltas activas, queda un cierre pendiente de confirmación. El aviso aparece también dentro de Modo servicio. No se vacía la app hasta que el personal revise el resumen y marque la confirmación. Si los datos cambian después de revisarlos, el servidor rechaza la confirmación y pide revisar otra vez. Resolver los pedidos mientras se espera no elimina esa confirmación pendiente.

La recepción nueva queda pausada mientras la caja está cerrada o existe ese aviso pendiente. Delysoft conserva los pedidos; al resolver el cierre y abrir caja se solicita una lectura completa. Los cierres manuales existentes siguen disponibles y se reconocen para no archivar dos veces.

## Instalación y aprobación

Aplicar supabase/delysoft_cashbox_sync.sql después de las migraciones actuales de importación, historial, retiros y cierre. El archivo instala RLS, permite lectura al personal y a la cuenta personal de supervisión, y reserva las funciones mutantes al personal autorizado. Encapsula el importador instalado para conservar sus correcciones anteriores y añade un bloqueo compartido contra importaciones durante un cierre. La instalación falla y revierte si no reconoce la función de importación; no la reemplaza por una versión vieja.

La instalación por sí sola no establece una referencia ni realiza cierres. La nueva app establece la primera referencia al recibir datos válidos. No aplicar a la base compartida ni publicar sin la aprobación explícita correspondiente. Si se reinstala en el futuro una migración que reemplaza import_delysoft_orders, revisar y reaplicar este bloqueo.

## Datos que el MCP todavía no entrega

El objeto caja no contiene identificador de caja, día de trabajo, secuencia de eventos ni hora exacta del cierre. Esta integración sigue cambios observados mientras la app consulta; no puede reconstruir un ciclo completo de cierre y reapertura si todas las pantallas estuvieron cerradas y después aparece el mismo estado. En ese caso se conserva el cierre manual como respaldo. Para una reconstrucción completa se necesita un identificador y fecha de cada evento de caja desde el origen.

Para no perder pedidos nuevos durante una confirmación demorada, el archivo conserva el momento de la última observación previa como límite inferior de importación. La hora de confirmación no se interpreta como hora del cierre de Delysoft. Los IDs ya archivados no se vuelven a importar. Sin una fecha exacta del origen, pedidos nunca recibidos dentro del intervalo entre observaciones pueden necesitar revisión; no se promete una separación contable retrospectiva exacta.

La app debe permanecer abierta con una cuenta del personal para consultar los cambios. Supervisión y las sesiones de cadete no ejecutan cierres. El modo de datos locales no puede confirmar una caja real.

## Verificación

Pruebas aisladas de PostgreSQL comprueban primera lectura sin limpieza, confirmación obligatoria, token de actividad, turnos superpuestos, historial, permisos, RLS, archivo único, reanudación y límites de importación. Las pruebas HTTP comprueban autenticación, roles, estado leído del servidor, datos faltantes y aislamiento de localhost. No se ejecutan cierres ni cambios de turno reales durante estas pruebas.
