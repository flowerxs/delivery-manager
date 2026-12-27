# Verificación de direcciones en Modo servicio

Las tarjetas muestran número y cliente, el botón Verificar dirección y luego el texto de la dirección. El botón es independiente de Listo y del arrastre. La búsqueda abre un diálogo nativo dentro del contenedor de pantalla completa, sin salir de Modo servicio ni quedar recortada por la tarjeta.

La resolución automática y la verificación usan el mismo catálogo y cotización precisa. Las referencias entre calles y esquina participan en una consulta contextual y, si el proveedor no la entiende, se prueba calle y puerta sin cambiar el número. Los municipios explícitos A, B, C, CH, D, E, F y G se conservan como contexto de búsqueda y se rechazan contradicciones explícitas en los resultados. Esto no equivale a disponer de polígonos municipales ni a verificar una esquina geométricamente.

Una etiqueta de comercio seguida por una calle y puerta inequívocas puede limpiarse cuando el resto de los campos es ubicación reconocida de Montevideo. No se descarta otra puerta ni otra dirección del resultado. Una calle ambigua requiere un portal único confirmado por IDE y concordancia de ubicación con la cotización de Misushi. No se inventa la tarifa ni se elimina BIS.

Prueba de lectura del 14/12/2026: los cinco casos revisados (#47, #91, #102, #104 y #130) obtuvieron ubicación y cotización con el código local, sin modificar pedidos reales. Es una muestra comprobada, no una garantía para todas las direcciones o disponibilidad del proveedor.
