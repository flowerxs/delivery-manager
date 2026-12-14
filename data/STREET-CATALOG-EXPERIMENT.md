# Experimento de normalización de calles

Este documento conserva la evaluación offline inicial. La integración posterior del catálogo con Misushi e IDE está documentada en LOCAL-ADDRESS-SUPPORT.md. La publicación de esa integración fue autorizada el 14/12/2026. No necesita migración SQL.

## Catálogo

`data/montevideo-streets.json` contiene 5.618 nombres y códigos del departamento de Montevideo, extraídos del nomenclátor de la Intendencia el 14/12/2026. El archivo registra fuente, fecha y SHA-256. Solo conserva los cuatro campos documentados: código, nombre, departamento y localidad; no incluye datos internos adicionales del TXT.

Fuente y formato: https://catalogodatos.gub.uy/dataset/intendencia-montevideo-nomenclator-de-calles-de-montevideo-y-area-metropolitana

El catálogo no verifica puertas, BIS, coordenadas ni tarifas. Sus nombres también pueden diferir de los que usa Google.

## Criterios

Se normalizan tildes, mayúsculas, espacios, títulos e iniciales. Los errores pequeños requieren una coincidencia de apoyo. Los apellidos ambiguos y las calles numéricas que puedan confundirse con la puerta quedan pendientes. No se cambia el número de puerta ni BIS. El texto original se conserva.

El resultado `matched` identifica un candidato por nombre, no una dirección entregable. Siempre devuelve `doorVerified:false` y `coverageVerified:false`. Las consultas propuestas son texto; el experimento nunca las envía.

## Reproducir sin producción

Desde la raíz del repositorio:

```powershell
node --test tests/street-catalog-experiment.test.mjs tests/delysoft-address*.test.mjs
node scripts/check-street-catalog.mjs
node scripts/evaluate-street-catalog.mjs .codex/catalog-history-private.json
```

La muestra histórica privada ya preparada tiene 406 pedidos archivados de 17 cierres y 376 direcciones distintas. Solo contiene identificadores, fechas, direcciones y estado previo de ubicación; no nombres ni teléfonos. No se distribuye con el código. El evaluador no usa credenciales ni consulta Supabase o el proveedor de mapas; bloquea `fetch`.

Los informes quedan en `.codex/catalog-normalization-report.{md,json}`. Contienen direcciones y deben permanecer locales, fuera de Git. El control sintético completo queda en `.codex/catalog-self-check.json`.

Para regenerar el catálogo desde una copia oficial local, sin descargar nada:

```powershell
node scripts/prepare-street-catalog.mjs .codex/official-streets.txt
```

## Resultado histórico del 14/12/2026

| Clasificación | Pedidos |
|---|---:|
| Candidato de calle identificado | 368 |
| Nombre ambiguo | 28 |
| Requiere comprobación | 5 |
| Sin coincidencia | 1 |
| Sin calle/puerta interpretable | 4 |

De 36 pedidos archivados sin coordenadas, 32 tienen un candidato de nombre. **No significa que se hayan recuperado sus ubicaciones.** Las coordenadas históricas tampoco se consideran prueba de que una calle era correcta.

Solo hay cuatro referencias confirmadas disponibles: tres coinciden y una queda pendiente. Esto no permite estimar la precisión general. El control de los 5.618 nombres oficiales con puerta sintética no aceptó otro código de calle; se usa como control de consistencia, no como medición independiente de precisión.

Antes de integrar: comprobar candidatos con puertas reales y cobertura, conservar la memoria verificada, limitar y agrupar consultas repetidas y comparar el flujo actual contra el nuevo con casos confirmados. La alternativa del catálogo debe ayudar al buscador, sin sustituir la validación de ubicación y tarifa ni forzar apellidos ambiguos.

## Contraste de solo lectura con Misushi e IDE

La evaluación externa del 14/12/2026 quedó en `.codex/catalog-live-report.md` y `.json`. Completó 517 consultas distintas para la muestra histórica: 353 de los 368 pedidos con nombre candidato obtuvieron identidad de calle/puerta coincidente, punto preciso declarado y tarifa. Se mantienen separados los casos ambiguos, las aproximaciones y los errores de servicio. Los informes adicionales y consultas de prueba IDE también son privados. No se conectó el prototipo al runtime ni se ejecutó una migración.
