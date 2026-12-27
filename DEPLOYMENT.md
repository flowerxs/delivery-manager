# Publicaciones y aprobación

## Regla obligatoria

No enviar ningún cambio a producción sin la aprobación explícita de la usuaria para esa publicación concreta.

Esta aprobación debe darse después de informar qué versión se va a publicar. No se debe inferir de una solicitud para preparar o probar la app, de una autorización para crear una vista previa, ni de aprobaciones anteriores. Si no hay aprobación explícita, detenerse antes de publicar y mantener el trabajo en vista previa.

La regla también aplica a promover una vista previa, cambiar el alias o dominio de producción, o realizar cualquier otra acción que haga que una versión nueva quede disponible como la versión pública de producción.

## Flujo de trabajo

1. Preparar y verificar los cambios en una vista previa.
2. Compartir con la usuaria qué versión se publicaría y dónde.
3. Esperar su aprobación explícita para esa publicación.
4. Solo después de recibirla, publicar en producción.

La aprobación de una publicación no autoriza otras publicaciones futuras.

## Destino y comprobación de la entrega

- Proyecto de Vercel: `delivery-manager`, equipo `georgina-projects1`.
- URL de producción: https://delivery-manager-lake.vercel.app.
- Publicar el commit exacto revisado, con las cuatro variables indicadas en el README configuradas para producción. Mantener las claves de Misushi y OpenRouteService como secretos.
- Esperar el estado `READY`, comprobar que el dominio de producción corresponde al commit publicado y que `/login` responde. Verificar también que una solicitud sin sesión no acceda a los servicios protegidos.
- Los despliegues de Netlify son independientes. Publicar en Vercel no actualiza una URL de Netlify.
- Registrar el commit y el resultado de la publicación en el informe de entrega. Si solo se verificó compilación y acceso, no afirmar que se completó una entrega física o una auditoría de seguridad.
