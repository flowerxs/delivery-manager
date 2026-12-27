# Direcciones: catálogo e IDE

No publicar sin aprobación explícita para esa versión. No aplicar migraciones en la base compartida como parte de este ensayo.

Publicación autorizada por la usuaria el 14/12/2026. El resolvedor extendido se selecciona en la API de direcciones y en la cola en todos los entornos. El transporte local de datos mantiene NEXT_PUBLIC_LOCAL_SANDBOX=1; la identidad se comprueba con Supabase, y los cambios de prueba se guardan en .codex/local-sandbox.json.

Se combinan la memoria confirmada, el catálogo oficial, Misushi e IDE. Se conserva la puerta, su BIS y el texto original del ticket. Las respuestas con calles ambiguas, otras puertas, coordenadas incompatibles o precio desconocido no se guardan como ubicaciones confirmadas. Una coincidencia del catálogo no demuestra por sí sola un punto físico.

IDE solo aporta geografía. Sus portales aproximados se rechazan y sus IDs no se confunden con los del catálogo de la Intendencia. Los candidatos tentativos requieren un portal exacto y acuerdo con el punto cotizado por Misushi dentro de 80 metros; ese umbral es un control de discrepancias, no una garantía de precisión física. Misushi suministra la zona y tarifa vigentes. Cada uso obtiene una cotización nueva.

La lectura Delysoft reconoce latitud, longitud y origen_coordenadas del contrato PC1 1.3.3. Los pares válidos quedan como sourcePoint con procedencia delysoft_web. Estos datos no se confunden con una ubicación verificada ni con una tarifa. El SQL instalado todavía no persiste su procedencia y el mapa no los incorpora automáticamente desde esos campos. Ese paso necesita un diseño de persistencia/cotización separado antes de habilitarlo en producción.

Las novedades de caja y asignaciones POS contenidas en el documento de soporte no autorizan cierres, reasignaciones o cambios de acumulados. La primera lectura debe ser una referencia inicial, sin reproducir operaciones históricas.

Pruebas reproducibles:

```powershell
node --test tests/*.test.mjs
npx tsc --noEmit
npm run build
```

Informe privado con los 15 casos y las comprobaciones de solo lectura: .codex/catalog-local-fixes-report.md. No subir .codex ni sus muestras, direcciones o credenciales a Git.
