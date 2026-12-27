# Tiempo Listo → asignado en Supervisión

Preparado localmente. No ejecutar en la base compartida ni publicar sin autorización de Georgi.

## Activación

1. Ejecutar el contenido completo de `supabase/order_ready_assignment_times.sql` en Supabase SQL Editor. Debe devolver `medir_listo_hasta_asignacion: true`.
2. Publicar la versión de la app con aprobación expresa de Georgi. No publicar antes del SQL: la consulta de Supervisión requiere las nuevas columnas.
3. Los siguientes cambios de estado quedan registrados en la base, aunque Supervisión esté cerrada. No requiere que la cuenta personal escriba ni inicia procesos operativos desde casa.

## Qué mide

`ready_at`: hora del servidor al pasar un pedido a Listo. `dispatch_assigned_at`: hora del servidor al asignarlo al cadete. La diferencia excluye el tiempo anterior en cocina. Asignado no equivale a salido del local; este dato no mide viaje ni entrega.

Se muestra por pedido en Supervisión, junto a las horas de Listo y asignación. Un pedido listo sin asignar muestra la espera al momento de la última lectura. Si no se recibe otra actualización, se conserva ese valor con su hora de observación: no se inventa un estado posterior. El promedio incluye solo repartos con las dos horas válidas. Los retiros y los pedidos sin registro quedan fuera del cálculo.

Volver a cocina borra el registro del ciclo actual. Marcarlo nuevamente Listo empieza otro ciclo. Cancelar una vuelta y devolver pedidos a Listo también comienza una nueva espera. Cambiar una tarifa, añadir otro pedido a una vuelta, pasar a En reparto o marcar Entregado no reinicia el tiempo de los pedidos que ya estaban asignados.

No se reconstruyen horas de los pedidos anteriores a la activación. Pueden aparecer como Sin registro hasta atravesar nuevas transiciones. Las horas las pone el trigger del servidor; los clientes no pueden sustituirlas por valores enviados desde el navegador. No cambia permisos, políticas RLS, pedidos, métodos de pago ni acumulados existentes.

## Pruebas

Migración idempotente, pedidos anteriores sin fechas falsas, transiciones reales y repetidas, correcciones de estado, cancelación, entrega, rollback y permisos de actualización por columna. Cálculo de duraciones, promedio, horas inválidas/futuras y exclusión de retiros. Supervisión mantiene su endpoint GET y sus restricciones de acceso.
