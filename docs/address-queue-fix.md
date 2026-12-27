# Direcciones pendientes antes del cierre

Preparado en local; requiere aprobación explícita para publicarlo. No requiere otro SQL. No se recuperaron ni modificaron pedidos archivados.

## Evidencia de producción consultada el 10/12/2026

En el cierre de las 19:34 de Montevideo había 19 pedidos de reparto; 15 tenían ubicación y tarifa y los pedidos 2, 62, 63 y 72 no. Los registros de importación de 62, 63 y 72 no tenían location_attempted_at: no hay un intento registrado, por lo que no corresponde afirmar que falló una escritura. Las consultas actuales de esas tres direcciones devolvieron un punto preciso con cobertura y tarifa. No existen trazas históricas suficientes para atribuir cada demora a una excepción concreta.

El importador anterior atendía como máximo tres direcciones al final de una consulta que compartía sus 50 segundos con la lectura completa de PC1 y las importaciones. La recepción siguiente esperaba otros 15 segundos. Un cierre podía archivar pedidos todavía no atendidos por esa cola. El catch de búsquedas no dejaba evidencia del fallo.

El pedido 2 contiene 21 de Septiembre 3015 y el proveedor devuelve 21 de Setiembre 3015. El cotejo rechazaba la variante de escritura pese a coincidir la puerta. El apartamento no era el problema. Una consulta real con el alias corregido devuelve un punto preciso con tarifa; esa consulta no guardó datos.

## Cambio

La recepción de Delysoft termina después de importar. /api/delysoft/locations procesa por separado lotes de tres con su propio presupuesto de tiempo, sin volver a leer PC1 ni importar pedidos. El cliente inicia otro lote en un segundo mientras queden direcciones habilitadas para intentar. Las que no se resuelven o fallan esperan dos minutos antes de un nuevo intento, dando prioridad a las todavía no consultadas. Un fallo de un pedido no impide avanzar con los demás.

El personal ve los números pendientes y los fallos de consulta. Antes de cerrar se avisa cuántos pedidos quedarán archivados sin ubicación o tarifa, conservando la opción explícita de cerrar de todos modos.

Se usan los RPC existentes de marcado de intentos y guardado con comprobación de dirección y estado. Una escritura rechazada por cambio, cierre o asignación no se cuenta como éxito. Se registran fallos por etapa y resúmenes por lote sin direcciones, datos de clientes ni tokens. Los logs de Vercel conservan su retención limitada: esto no es un historial permanente de cada búsqueda.

La equivalencia Septiembre/Setiembre se aplica únicamente al nombre completo de la calle 21 de Setiembre, sin alterar la puerta, BIS o el apartamento del pedido. El guardado sigue exigiendo punto preciso, cobertura y tarifa válidos.

La cola funciona con la app del personal abierta y visible. Al volver a la app o al recuperar conexión continúa. No es un proceso independiente del navegador. El cierre confirmado sigue archivando los pedidos; la corrección no revierte cierres ni promete que una dirección inexistente se resuelva automáticamente.
