This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Publicaciones

**No publicar en producción sin la aprobación explícita de la usuaria para esa publicación concreta.** Preparar o probar una vista previa no autoriza a promoverla a producción. Antes de publicar, indicar qué versión se va a hacer pública y esperar la aprobación. Consultá [DEPLOYMENT.md](DEPLOYMENT.md) para el procedimiento completo.

## Estado del proyecto — 2 de diciembre de 2026

La aplicación de producción está en [delivery-manager-lake.vercel.app](https://delivery-manager-lake.vercel.app). El acceso es con usuario y PIN de la aplicación. Vercel es el destino de producción utilizado para esta entrega; las vistas previas anteriores de Netlify son versiones independientes.

Funciones implementadas:

- Pedidos compartidos en Supabase, enviados a cocina al registrarlos; el personal los marca como listos.
- Búsqueda y cotización de direcciones con Misushi. Apartamento opcional guardado como complemento de la dirección y visible para el cadete.
- Propuestas de vueltas desde y hasta Misushi MVD, calculadas a pedido del personal, con recomendaciones de pedidos de cocina y pedidos en espera. La interfaz actual calcula con tres cadetes disponibles.
- Asignación de vueltas, elección de turno y acumulación de tarifas de envío por cadete al asignar pedidos.
- Vista del cadete con próxima parada, mapa, navegación externa, llamada al cliente, confirmación de entrega y regreso al local.
- Marcadores con el número de pedido visible; los pedidos entregados salen del mapa de la vuelta y permanecen en el registro de entregas.
- Tema claro y oscuro, navegación móvil y botones grandes en la vista de entrega.
- Seguimiento GPS mientras la página está visible, recuperación ante errores temporales y hora del último envío confirmado. El local consulta las posiciones cada cinco segundos; el envío depende de nuevas lecturas válidas del GPS y de la conexión.
- Recuperación de sesión desde otra pestaña conservando el formulario abierto. Los permisos se siguen validando en Supabase.

Pendientes y límites conocidos:

- La web no garantiza ubicación con pantalla bloqueada ni al abrir otra aplicación. El seguimiento continuo en segundo plano requiere una implementación móvil específica.
- La importación automática por código de barras de Delysoft/Surbit requiere una integración autorizada y acceso a los datos del pedido. No está implementada.
- La revisión de políticas RLS y funciones SQL debe contrastarse con la base activa. Los scripts del repositorio no prueban por sí solos que las políticas estén aplicadas; no se afirma una auditoría de seguridad completa.
- La prueba física de una entrega completa, GPS y recuperación de conexión debe realizarse con el teléfono de la empresa. Una compilación correcta no sustituye esa prueba.

Las claves privadas se configuran como secretos en la plataforma de despliegue y nunca se guardan en Git. Variables requeridas: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `MISUSHI_DATA_TOKEN` y `OPENROUTESERVICE_API_KEY`. Las dos primeras son configuración pública del navegador; las dos últimas se usan en el servidor.

## Optimización de vueltas

La sección Rutas actualiza automáticamente la lista de pedidos listos. Las propuestas de recorridos no se recalculan solas: el personal elige cuándo pulsar “Calcular propuestas” o “Recalcular propuestas”. Cada propuesta distribuye los pedidos listos entre cadetes disponibles, calcula el recorrido desde y hasta MISUSHI_MVD y recomienda pedidos de cocina que podrían sumarse. Los pedidos que no entran quedan en espera hasta el siguiente cálculo. La propuesta no se asigna hasta que operaciones confirma el cadete. La búsqueda y selección de direcciones usa Misushi y guarda sus coordenadas; OpenRouteService recibe esas coordenadas para calcular el recorrido.

Antes de usarlo:

1. Ejecutá `supabase/orders_delivery_coordinates.sql` en el SQL Editor de Supabase. Los pedidos nuevos guardan las coordenadas del resultado elegido en Misushi; los pedidos existentes necesitan volver a seleccionar su dirección.
2. Creá una clave Standard gratuita de OpenRouteService en [account.heigit.org](https://account.heigit.org/) y agregala a `.env.local` como `OPENROUTESERVICE_API_KEY=...`.
3. Ejecutá (o volvé a ejecutar) `supabase/courier_shifts.sql` en el SQL Editor de Supabase para guardar la tarifa de cada envío, los acumulados por turno y la función que asigna las vueltas. Al asignar desde **Rutas**, operaciones elige el turno si todavía no está abierto; la tarifa se suma al asignar el pedido. Los pedidos sin tarifa también se pueden asignar, pero quedan señalados en **Cadetes** y no suman al total hasta que se cotice su envío.

La planificación usa los servicios de optimización y direcciones de `api.heigit.org`. El plan Standard tiene límites diarios y por minuto; cada propuesta puede usar hasta seis solicitudes de optimización al evaluar los pedidos recomendados. Los mapas de la app muestran cartografía de OpenStreetMap, con su atribución visible. No hace falta configurar una clave de Google Maps.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
