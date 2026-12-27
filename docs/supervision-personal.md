# Supervisión personal

Preparación local; requiere aprobación explícita antes de publicar o aplicar cambios en la base compartida.

## Activación privada

1. En Supabase, Authentication → Users → Add user → Create new user.
2. Email: `georgi@delivery-manager.invalid`.
3. Contraseña: `DM-georgi-TUPIN!`, reemplazando `TUPIN` por cuatro números elegidos en privado. No compartir el PIN por chat ni guardarlo en archivos del proyecto.
4. Confirmar individualmente esta cuenta (Auto Confirm User, si aparece). No cambiar la confirmación global del proyecto.
5. Ejecutar el contenido completo de `supabase/supervision_owner.sql` en SQL Editor. Debe devolver `cuenta_personal_vinculada: true` y `supervision_habilitada: true`.
6. Publicar la versión preparada solo después de la aprobación de Georgi.
7. Ingresar a la app con usuario `georgi` y el PIN elegido: abre `/supervision` automáticamente.

No ingresar con la cuenta nueva antes de completar SQL y publicación. La cuenta compartida `local` no da acceso a esta vista. El SQL no crea ni cambia contraseñas. Si falta la cuenta, se detiene sin habilitar el acceso; en instalaciones con rol enum puede quedar agregado únicamente el nombre del nuevo rol.

## Alcance

Mapa de pedidos y ubicaciones recientes compartidas por los cadetes, pedidos por estado, turnos abiertos, acumulados y estado de lectura de Delysoft. Los datos se consultan al abrir, al recibir eventos y al actualizar manualmente. Una falla conserva la última lectura y muestra un aviso; no representa una garantía de conexión continua.

Esta vista no inicia recepción/importación, geocodificación, cotización, optimización, asignación, disponibilidad, cierres ni GPS propio. El local debe mantener su app operativa abierta para los procesos que ya dependen de ella. Cerrar la sesión personal no revoca las sesiones del local.

## Protección y mantenimiento

Acceso vinculado a un único ID de Authentication en una tabla privada y al rol `supervisor`; no depende solo del nombre o de ocultar botones. Lecturas protegidas con RLS y endpoint GET sin caché. Escrituras denegadas con políticas restrictivas y triggers, incluso al usar funciones SECURITY DEFINER sobre las tablas protegidas. La cuenta no tiene acceso de escritura ni de truncado.

Al agregar tablas operativas o nuevas funciones externas, revisar también las protecciones y eventos de supervisión. Las ubicaciones solo se muestran en vueltas en reparto y con una antigüedad máxima de dos minutos. No se muestran teléfonos de clientes.

Pruebas: migración idempotente con roles texto y enum, restricción a titular, rechazo de escrituras directas y funciones privilegiadas, operación habitual del personal, API de lectura y filtrado del mapa. La revisión visual en navegador requiere autorización previa.
