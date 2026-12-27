# Direcciones: variantes verificadas y causas pendientes

Preparado localmente; publicación sujeta a la aprobación expresa de Georgi. No requiere SQL ni modifica pedidos al instalarse.

El 14 de diciembre se reprodujo el rechazo de `Carlos Maggiolo 605`: Misushi devolvió un único resultado preciso, cotizable y dentro de cobertura, pero nuestra comparación rechazaba el nombre oficial con el segundo nombre abreviado. Se verificaron también dos variantes detectadas entre los pedidos archivados sin ubicación.

Equivalencias completas agregadas:

- Carlos Maggiolo / Ing. Carlos Maggiolo / Ingeniero Carlos Maggiolo → Ingeniero Carlos Ma. Maggiolo.
- Francisco Vidal / Calle Francisco Vidal → Francisco A. Vidal.
- Montecaseros / Calle Montecaseros → Monte Caseros.

Se aplican al buscar, comparar las sugerencias, comprobar la cotización y normalizar la memoria, usando el mismo analizador. Se conserva el texto original del pedido. Siguen siendo obligatorios el número exacto, la distinción de BIS, el punto preciso y la cobertura con tarifa actual. No se omiten segundos nombres de cualquier calle de manera general.

Las tres variantes se resolvieron con consultas reales de búsqueda/cotización, sin guardar ni modificar pedidos. Las pruebas cubren apartamentos, nombres oficiales completos/abreviados, puertas distintas, BIS, otras calles, puntos aproximados y falta de cobertura.

Otros problemas observados requieren tratamientos diferentes:

- Dos entradas BIS fueron devueltas por el proveedor solo con la puerta base; requieren verificar la puerta o conseguir un punto oficial que preserve el BIS. No se convierten automáticamente al número base.
- Una búsqueda respondió que Google/Zonas no estaba disponible. La cola existente reintenta las consultas fallidas y conserva los pedidos; una caída externa no demuestra que la dirección sea incorrecta.
- La memoria tenía cuatro correcciones guardadas y ninguna marcada en conflicto al revisar. Guarda calle/puerta verificadas y vuelve a cotizar cada uso; no conserva precios antiguos como tarifa vigente.

Un pedido archivado sin punto no demuestra por sí solo un error del proveedor: puede no haber completado el procesamiento o requerir información adicional. No restaurar ni cambiar pedidos históricos para probar estas reglas.
