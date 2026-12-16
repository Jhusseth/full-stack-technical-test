# ADR-003 — CloudFront + S3 privado y EC2 t3.micro con ECS en modo `host` + Caddy

- Estado: aceptado
- Fecha: 2026-12-15

## Contexto

Hay que publicar una SPA y una API NestJS en AWS con HTTPS para el visitante y el menor costo
posible. El backend necesita una IP elástica estable para que CloudFront la use como origen.

## Decisión

- **Frontend:** bucket S3 privado (cifrado, versionado, bloqueo público) accedido solo por
  CloudFront mediante Origin Access Control (OAC). `index.html` sin caché; assets hasheados
  `immutable`. Errores 403/404 devuelven `/index.html` con 200 para el enrutado de la SPA.
- **API:** instancia EC2 `t3.micro` (modo estándar, sin créditos ilimitados) con IP elástica,
  ASG `min=1 max=1`. En el host corren Caddy (systemd) y el agente de ECS.
- **Contenedor:** NestJS escucha en `localhost:3000` con `networkMode: host`. Así el puerto 3000
  no se expone en el Security Group ni necesita ALB/NLB para recibir la EIP.
- **Caddy** vive en el host porque con `awsvpc` cada tarea tendría su propio ENI y la EIP no
  llegaría a la tarea.
- **Migraciones:** tarea ECS puntual con `prisma migrate deploy` antes de actualizar el servicio;
  `DATABASE_URL` nunca sale de Parameter Store ni pasa por GitHub.
- **Imagen:** `node:24-alpine` multietapa, usuario no root, filesystem de solo lectura salvo `/tmp`.

## Consecuencias

- Un solo punto de cómputo (aceptable para la prueba).
- Si la instancia se reemplaza, el user-data re-asocia la EIP y el DNS no cambia.
- Escalar horizontalmente exigiría ALB/NLB o `awsvpc` + target group.
