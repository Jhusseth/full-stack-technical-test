# ADR-005 — Controles de seguridad alineados a OWASP Top 10 2025

- Estado: aceptado
- Fecha: 2026-12-15

## Contexto

La prueba otorga bonus por OWASP, HTTPS y cabeceras. El propietario pidió aplicar explícitamente
OWASP Top 10 **2025** con todas las medidas de seguridad y cabeceras razonables para el alcance.

## Decisión — mapa de controles

| Categoría OWASP Top 10 2025 | Controles implementados |
|-----------------------------|-------------------------|
| A01 Broken Access Control | Sin endpoints de administración ni de creación de productos; `/metrics` solo loopback; `/docs` tras bandera; guard de origen `X-Origin-Verify` en dos capas; SG restringido al prefijo de CloudFront; IDOR mitigado (UUID v4 no enumerables, sin datos de otros clientes en respuestas); métodos HTTP permitidos por comportamiento; CORS innecesario porque SPA y API comparten origen |
| A02 Security Misconfiguration | Configuración validada con zod al arrancar (el proceso no inicia si falta algo); Helmet; Swagger off en prod; errores 500 genéricos (sin stack); contenedor non-root, read-only rootfs, `no-new-privileges`; sin puerto 22; buckets S3 públicos bloqueados; HSTS; cabeceras de seguridad vía CloudFront + Helmet |
| A03 Software Supply Chain Failures | Lockfiles pnpm con `--frozen-lockfile`; scripts de instalación bloqueados por defecto (`allowBuilds`); `pnpm audit --audit-level=high` en CI; Dependabot (pnpm, Actions, Docker, Terraform); Actions fijadas por SHA; CodeQL (SARIF como artefacto); Trivy sobre la imagen; imagen base `node:24-alpine` sin npm/npx/corepack en runtime; ECR inmutable con escaneo al subir |
| A04 Cryptographic Failures | TLS 1.2+ en CloudFront (viewer) y en PostgreSQL (`sslmode=require`); secretos en SSM SecureString cifrados con KMS; nunca se almacena PAN/CVC; firma de integridad SHA-256; webhooks verificados con HMAC-SHA256 y `timingSafeEqual`; contraseñas/llaves fuera del repo; `X-Origin-Verify` aleatorio de 32 bytes |
| A05 Injection | Prisma con consultas parametrizadas (sin SQL crudo con entrada de usuario); `ValidationPipe` global con `whitelist`, `forbidNonWhitelisted`, `transform`; `class-validator` en DTOs y reglas en dominio; CSP restrictiva sin `unsafe-eval`; sin `dangerouslySetInnerHTML`; Zod en frontend; límite de tamaño de body JSON |
| A06 Insecure Design | ROP con errores tipados; importes recalculados siempre en servidor; idempotencia con `requestHash`; máquina de estados de transacción; descuento de stock condicional atómico + compensación `VOIDED`; límites de cantidad y longitudes; throttling por IP real (`trust proxy`); flujo de pago de 5 pasos con recuperación segura |
| A07 Authentication Failures | No hay cuentas de usuario en el alcance (fuera de alcance del enunciado); el panel admin no existe; acceso a infraestructura por OIDC de GitHub (sin llaves de larga duración) y SSM Session Manager; throttling estricto en pago y creación de transacciones |
| A08 Software & Data Integrity Failures | Webhooks firmados; verificación de firma de integridad antes de aceptar pagos; imágenes ECR inmutables; despliegues solo desde `master` con CI en verde y revisión; `pnpm-lock.yaml`; `packageManager` fijado y verificado por corepack; sin `dangerouslySetInnerHTML`; CSP con `object-src 'none'` |
| A09 Logging & Alerting Failures | pino JSON con `X-Request-Id`, enmascarado de PII/tokens/secretos; Caddy access log JSON a CloudWatch; retención 30 días; métricas Prometheus; alarmas 5xx, p95 de pagos, ratio de errores, salud de instancia y CPU; CloudTrail (cuenta) |
| A10 Mishandling of Exceptional Conditions | `GlobalExceptionFilter` responde 500 genérico y registra el detalle internamente; ROP corta la cadena en el primer error; timeouts y reintentos acotados (3, backoff exponencial) en la pasarela; validación de `Idempotency-Key`; fallos de compensación dejan `VOIDED` y alertan; sin `eval`, sin `any` inseguro en fronteras |

## Cabeceras de seguridad

**CloudFront (response headers policy `security-headers`)** — aplica a SPA y API:

- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`
- `X-XSS-Protection: 0` (cabecera obsoleta desactivada explícitamente)
- Se elimina `Server` / `X-Powered-By`.

**Helmet (NestJS)** repite el conjunto en las respuestas de la API para defensa en profundidad
(incluido cuando se accede en local).

## Consecuencias

- La CSP obliga a compilar todos los estilos con Tailwind (sin CDNs ni scripts inline).
- `style-src 'unsafe-inline'` es necesario por los atributos `style` de React/Tailwind;
  no permite ejecución de scripts.
- Los controles de infraestructura (WAF, GuardDuty, CloudTrail organizacional) quedan como
  trabajo futuro documentado por costo.
