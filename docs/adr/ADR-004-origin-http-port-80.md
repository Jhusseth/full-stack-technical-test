# ADR-004 — Origen CloudFront → HTTP puerto 80 con verificación de origen en dos capas

- Estado: aceptado (sustituye el origen HTTPS:443 con ACME del spec v3.1)
- Fecha: 2026-12-15
- Decisión del propietario: usar el puerto 80 del backend como origen de CloudFront.

## Contexto

El spec original usaba `origin.tudominio.com` con Caddy y un certificado Let's Encrypt en el 443.
CloudFront no valida certificados para IPs, así que ese esquema obliga a tener un dominio propio,
DNS y emisión/renovación ACME. El propietario decidió apuntar CloudFront al **puerto 80** de la IP
elástica, aceptando que el tramo CloudFront → EC2 no viaja cifrado.

## Decisión

- Comportamiento `/api/*` de CloudFront: `origin_protocol_policy = "http-only"`, `http_port = 80`,
  `https_port = 443` (no usado), hacia la **IP elástica** (o el DNS público de la instancia).
- El visitante sigue usando **HTTPS** (`viewer_protocol_policy = "redirect-to-https"`, TLS 1.2+).
- Caddy en el host escucha **solo en el puerto 80** y hace `reverse_proxy` a `127.0.0.1:3000`.
  No obtiene certificados ni redirige a HTTPS (la redirección la hace CloudFront).
- **Mitigaciones obligatorias** para compensar el transporte sin TLS en el origen:
  1. **Security Group**: puerto 80 únicamente desde el prefijo administrado
     `com.amazonaws.global.cloudfront.origin-facing`. La IP elástica no responde a nadie más.
  2. **`X-Origin-Verify`**: CloudFront inyecta un header personalizado con el valor de
     `/checkout/prod/origin-secret` (SecureString, 32+ bytes aleatorios). Caddy lo valida antes
     de hacer proxy (responde 403 si falta o no coincide) y el guard de NestJS lo vuelve a
     validar con comparación en tiempo constante (`crypto.timingSafeEqual`).
  3. **Superficie mínima**: solo se publican las rutas `/api/v1/*`; `/metrics` solo responde en
     loopback; `/docs` está desactivado en producción salvo bandera explícita.
  4. **Cabeceras de seguridad** en CloudFront (response headers policy) y Helmet para toda
     respuesta de la API.
  5. Acceso administrativo solo por **SSM Session Manager**; puerto 22 cerrado.

## Riesgo residual

Quien tenga permisos de lectura sobre la distribución de CloudFront puede ver el valor de
`X-Origin-Verify` y, con acceso de red al rango de CloudFront, intentar suplantarlo. Se acepta
para la prueba: los permisos de CloudFront quedan restringidos al rol de despliegue y el secreto
se rota cambiando el parámetro y redesplegando la distribución.

## Consecuencias

- Ya no se necesita dominio propio ni ACME; desaparece el pendiente #1 del spec.
- El tráfico CloudFront → EC2 viaja en HTTP dentro del backbone de AWS; no se transportan PAN,
  CVC ni tokens de tarjeta más allá del token de un solo uso de la pasarela.
- Volver a TLS en el origen solo requiere cambiar `origin_protocol_policy`, el puerto y Caddy.
