# Memoria de correcciones verificadas

Preparada en local después de publicar la cola independiente de direcciones (commit d0661b3). No se aplicó esta migración a la base compartida ni se publicó esta segunda función. Requiere supabase/verified_delivery_addresses.sql y aprobación de publicación.

La memoria recuerda una consulta canónica confirmada al seleccionar una sugerencia precisa y cubierta en la verificación de un pedido Delysoft. No aprende al abrir el modal, ni del texto del cliente, ni de una propuesta sin cotización. La API vuelve a consultar Misushi para comprobar la sugerencia y guarda la ubicación y la equivalencia en una única transacción. No informa éxito si el pedido cambió o ya fue asignado.

La clave pertenece únicamente a Misushi Montevideo y a la calle y puerta normalizadas de ese ticket. Ignora apartamentos e indicaciones; conserva diferencias de puerta, BIS y prefijos de calle no incluidos en equivalencias explícitas conocidas. Nunca guarda nombres, teléfonos o apartamentos en la memoria. El ticket conserva su texto original.

Se consulta la memoria al procesar direcciones pendientes y al abrir la verificación de un pedido. Solo se reutiliza para la misma puerta, haciendo otra búsqueda y cotización en Misushi: no se guardan coordenadas ni tarifas históricas para reusarlas. Se siguen exigiendo punto preciso, cobertura y tarifa válida. Una dirección sin puerta o una corrección manual que cambia la puerta no genera una equivalencia para futuros pedidos.

Si dos confirmaciones distintas proponen calles diferentes para la misma entrada, la memoria se marca en conflicto y deja de usarse automáticamente. La verificación manual sigue disponible. La memoria no adivina cuál de las dos correcciones es la correcta.

La tabla permite lectura únicamente al personal. Los cadetes y usuarios sin sesión no pueden leerla ni escribirla; los cambios se realizan mediante el RPC de confirmación que conserva los controles originales de asignación y estado. Las pruebas usan PGlite y proveedores simulados, incluyendo tarifas modificadas y reversión del guardado ante fallos.
