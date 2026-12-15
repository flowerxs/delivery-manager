# Edición de pedidos y comprobantes Delysoft

Regla del local confirmada por Georgi el 14/12/2026: al editar una factura o pedido, Delysoft genera una nota de crédito y vuelve a facturar conservando el número de comanda y la dirección. Una edición contable no prueba un cambio de domicilio, una cancelación del reparto ni un pedido nuevo.

## Comportamiento requerido

- Separar la identidad del pedido operativo de la de sus comprobantes fiscales.
- Vincular original, nota de crédito y factura vigente mediante relaciones explícitas de origen o movimientos. El número de comanda y la dirección iguales no bastan por sí solos: el número puede repetirse.
- Una nota de crédito histórica no cancela la factura vigente ni el pedido operativo.
- Conservar ubicación verificada, estado, cadete, vuelta y tiempos si solo cambió el comprobante. No volver a geocodificar una dirección que permanece igual.
- Aplicar al mismo pedido los importes vigentes; ajustar el acumulado del cadete por la diferencia de envío, incluso si ya estaba asignado. No sumar otro envío ni duplicar el pedido.
- Resolver la asignación contra el comprobante vigente. No reutilizar una solicitud ya enviada cambiándole el contenido ni reenviar al comprobante anulado.
- Si el vínculo entre comprobantes es ambiguo, conservar el pedido operativo y avisar; no inventar una relación por número o dirección.

## Estado de implementación

La lectura ya conserva los movimientos y reconoce predecesores explícitos. La cola puede confirmar un sucesor que ya tiene el destino esperado, pero deja en revisión un sucesor con otro destino. Esto NO implementa todavía la reconciliación completa de la identidad operativa, importes y asignación al nuevo comprobante. Requiere pruebas de integración y, si corresponde, cambios SQL antes de publicarse. No considerar el #90 reparado por haber documentado esta regla.

## Correcciones manuales del servicio

Un resultado explícito cambio_en_pos se conserva en la cola como registro terminal, separado en los contadores de fallos técnicos. No se vuelve a enviar la asignación anterior. El mensaje muestra el destino actual observado en Delysoft; la elección original de pago en la app permanece como historial, no se modifica el cadete ni su acumulado por inferir un pago desde un POS. Los cambios posteriores de solicitudes ya confirmadas tampoco generan reenvíos automáticos.
