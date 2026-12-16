# ADR-002 — Un solo entorno `prod`, sin ALB, WAF, Secrets Manager ni NAT

- Estado: aceptado
- Fecha: 2026-12-15

## Contexto

El objetivo es permanecer operativo al menos dos semanas en AWS con el menor costo posible,
usando el sandbox de la pasarela (sin dinero real) y un único entorno.

## Decisión

| Pieza | Decisión | Alternativa descartada | Motivo |
|-------|----------|------------------------|--------|
| Entornos | Solo `prod` | `dev` + `staging` + `prod` | Duplicaría EIP, instancia, volumen y distribución |
| Balanceo | CloudFront → EIP | ALB | ALB cuesta ~$10–11 en dos semanas y no aporta nada que CloudFront y Caddy no den |
| Firewall de borde | SG + `X-Origin-Verify` + throttler | AWS WAF | WAF cuesta ~$5/mes más reglas; se mitiga con controles de aplicación |
| Secretos | SSM Parameter Store `SecureString` (nivel estándar) | Secrets Manager | Parameter Store estándar es gratuito y cifra con KMS (`alias/aws/ssm`) |
| Red | Subred pública + EIP | NAT Gateway | NAT cuesta ~$15 en dos semanas |
| Base de datos | Prisma Postgres (plan gratuito, TLS) | RDS | RDS tiene costo fijo mensual |
| Dominio | `*.cloudfront.net` | Dominio propio + ACM | Evita pagar certificado y DNS |
| Origen | `http-only:80` (ver ADR-004) | HTTPS con dominio propio | Sin dominio no hay certificado válido para el origen |

## Consecuencias

- Costo estimado de dos semanas: **$5–9** (ver README).
- Al finalizar hay que ejecutar `terraform destroy` y liberar la EIP.
- Si el tráfico crece o se requiere cumplimiento, se añaden WAF y ALB sin cambiar el código.
