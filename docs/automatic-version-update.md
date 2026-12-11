# Actualización automática de versión

Preparada para el personal del local (roles admin y operations). No se monta en Supervisión, en login ni en cuentas de cadete, para no activar procesos operativos desde casa ni interrumpir el GPS en reparto.

La versión pública se identifica al compilar con el identificador del despliegue, su hostname o el commit de Vercel. `/api/app-version` expone únicamente ese identificador, sin caché y sin datos operativos. La pantalla consulta cada 30 segundos mientras está visible y tiene conexión. Esto detecta publicaciones de código; no cambia la lógica de actualización de pedidos.

Una versión diferente requiere dos lecturas consistentes y recientes. Antes de recargar se espera al menos 15 segundos desde la última interacción y 2 segundos desde la finalización de las solicitudes de escritura. También deben terminar los arrastres, las peticiones operativas y cualquier estado aria-busy. Se posterga si hay diálogos abiertos, campos enfocados, formularios modificados o una selección pendiente en despacho. No hay un temporizador que fuerce la recarga descartando trabajo.

Las escrituras se observan sin leer cuerpos, credenciales ni respuestas; se conserva la respuesta o el error original. Los datos confirmados se mantienen en Supabase. El modo servicio se reabre en la misma pestaña después de la actualización. El modo de pantalla completa del navegador requiere un nuevo gesto del usuario; una PWA instalada mantiene su presentación habitual.

Si falla la consulta de versión, se conserva la pantalla actual. Un marcador por pestaña impide repetir la recarga para la misma versión ante una respuesta desactualizada. Sin almacenamiento de sesión disponible, la recarga automática se omite. No se aplica en desarrollo local.

## Activación

Requiere aprobación expresa para publicar. Una pestaña que todavía ejecuta una versión anterior sin este mecanismo necesita una primera recarga o reapertura: no se puede instalar el detector retroactivamente desde el servidor. Después detectará las siguientes publicaciones sola, siempre que pueda encontrar una pausa segura. No hace falta SQL.

## Verificación

Pruebas de versiones alternantes, fallos de red, lecturas antiguas, interacción y borradores, peticiones en curso, conservación de respuestas y errores, una única recarga y recuperación del modo servicio. La prueba de navegador requiere autorización previa de Georgi.
