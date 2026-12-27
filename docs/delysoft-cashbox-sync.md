# Sincronización de la caja de Delysoft

Delivery Manager consulta en vivo la caja y los pedidos de MISUSHI_MVD. Al cambiar de caja marca pendiente una lectura completa. Mantiene el despacho anterior hasta recibir todas las páginas de una misma versión, con una captura reciente y posterior a la referencia del cambio. Un error o una captura atrasada mantiene los pedidos guardados.

Cuando PC1 informa la caja de cada pedido, la app carga los vigentes y retira del despacho los pedidos anteriores que quedaron fuera de la nueva lectura. Si faltan esos datos, conserva los pedidos cuya situación no puede determinar. Los pedidos en espera se apartan del despacho y no pueden incorporarse a una vuelta. Cuando el cajero los reingresa en Delysoft, vuelven con el mismo ID de origen y el número que les asignó la caja. Las vueltas activas conservan sus pedidos.

El cierre manual conserva los pedidos de Delysoft pendientes, en preparación o listos que no tienen una vuelta. Los pedidos locales y el historial siguen el proceso de cierre manual. La próxima lectura de la caja determina qué pedidos de Delysoft quedan vigentes.

El objeto general caja informa el turno y el estado. La caja de cada pedido se recibe en caja_pedido y los cambios de espera o reingreso en estado_caja_pedido. capturado_en corresponde a la captura de pedidos. Un cambio de caja no acredita por sí solo que PC1 haya actualizado los pedidos.

Aplicar supabase/delysoft_cashbox_reconciliation.sql después de las migraciones de importación y coordenadas de Delysoft. La migración marca pendiente una lectura completa de la caja actual.
