# Retiros y asignaciones a Delysoft según el pago

Preparado localmente. Requiere aplicar supabase/service_pickup_pos_setup.sql y aprobar la publicación de esta versión. No se aplicó SQL a la base compartida ni se hicieron asignaciones de prueba en Delysoft.

## Retiros

El importador usa modalidad_entrega y las indicaciones del ticket: take away, MYS, para llevar, llevar como indicación independiente, retira/retiro. No usa teléfono o nombre para inferir reparto. Llevar POS y retirar el POS conservan el reparto. Calle Retiro no se confunde con un retiro.

El filtro se repite en SQL. Un pedido todavía sin asignar que se reclasifique como retiro sale del tablero incluso si Misushi no cambió su revisión. Si ya tiene una vuelta, queda para revisión; no se borran cobros ni entregas silenciosamente. El cambio no recupera exclusiones antiguas como el incidente #111.

## POS

En Cadetes se elige Sin POS o POS1–POS7 al iniciar o retomar el turno. El turno 15–23 conserva su historial y el POS al retomar. Cada pedido POS guarda una copia del número; no cambia cuando el cadete use otro terminal en un turno posterior. No se permite compartir terminal entre cadetes disponibles ni cambiarlo durante una vuelta. En la versión nueva, si falta POS, la asignación con ese pago se revierte entera, sin pedidos ni cobros parciales.

## Todos los métodos de pago

La vinculación de cada cuenta se configura una sola vez en Cadetes → Vincular con Delysoft, eligiendo a la persona en la lista del sistema. No se comparan nombres parecidos ni se asigna al primer cadete disponible. Un ID Delysoft no puede vincularse a dos cuentas distintas. Solo el personal puede guardar o modificar la vinculación; el SQL detecta cambios concurrentes.

| Método | Destino en Delysoft |
| --- | --- |
| EFECTIVO | La persona vinculada al cadete asignado, para que caja identifique a quién cobrar |
| PAGO | La persona vinculada al cadete asignado, por indicación explícita de Georgi; no PLOCAL |
| POS | POS1–POS7, según el terminal elegido en el turno |
| QR | QR |
| TRANSFERENCIA | TRANSFERENCIA |

Si faltan el POS o la vinculación personal exigida para un pedido importado, la nueva app detiene la asignación antes de cambiar pedidos o cobros. La cola guarda el método y el ID personal por pedido; cambiar un perfil después no reescribe asignaciones existentes.

Para todos los pedidos importados de Delysoft, una cola guarda el ID estable de origen, revisión y UUID. El servidor resuelve los destinos mediante listar_cadetes_delysoft, guarda el payload antes de enviarlo, consulta resultado_asignacion_delysoft y reutiliza exactamente la misma solicitud al reintentar. La tabla y endpoint internos conservan el nombre histórico de POS por compatibilidad, pero procesan los cinco métodos. Los pedidos manuales sin ID de origen quedan solo en nuestra app: la API de asignación no crea pedidos nuevos en Delysoft.

El envío ocurre con una sesión del personal y la app visible. Se procesa una cola rotativa cada 20 segundos y después de una asignación. No es un worker independiente: con todas las pantallas cerradas el envío espera. PC1 debe ofrecer una captura reciente. Una solicitud encolada no es éxito: solo se confirma cuando una captura posterior de PC1 muestra el destino correcto. El estado pendiente o error se avisa en la app. Un cambio de revisión o un destino inexistente requiere revisar la asignación; no se fuerza la escritura.

La prueba local está bloqueada tanto en el navegador como en el endpoint para que los pedidos ficticios no escriban en Delysoft. Las pruebas automatizadas usan PGlite y un MCP simulado. Falta una prueba controlada de ida y vuelta con un pedido de prueba del local, tras aplicar SQL y publicar con aprobación. No se enviaron pedidos reales durante el desarrollo.

El SQL conserva la función anterior de asignación para instalar la base antes de publicar sin bloquear el cliente vigente. La nueva interfaz usa assign_delivery_route_with_delysoft. Exige el terminal para POS y la vinculación personal para EFECTIVO/PAGO importados, y delega la asignación en la función transaccional existente. assign_delivery_route_with_pos es un alias de compatibilidad de la misma implementación.
