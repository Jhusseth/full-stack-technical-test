# ADR-008 — Idempotencia del pago y consistencia de stock

- Estado: aceptado
- Fecha: 2026-12-15
- Nota: el flujo de pago se actualizó en [ADR-007](ADR-007-direct-card-api.md) (tokenización en
  el navegador + `POST /transactions/{id}/pay` con `{ cardToken }`); la idempotencia y el
  descuento condicional de stock descritos aquí siguen vigentes.

## Contexto

Un reintento por timeout no debe cobrar dos veces; dos compradores simultáneos no deben dejar
stock negativo; y un pago aprobado cuya reserva de stock falla debe compensarse.

## Decisión

- **Idempotencia:** `POST /transactions` exige `Idempotency-Key` (UUID). Al crear se guarda
  `idempotencyKey` (único) y `requestHash` (SHA-256 del cuerpo normalizado, con los ítems
  ordenados por `productId`). Misma clave + mismo hash → se devuelve el recurso existente
  (201/200); misma clave + otro cuerpo → 409 `IDEMPOTENCY_KEY_REUSED`. El pago se completa con
  `POST /transactions/{id}/pay` (`{ cardToken, installments? }`, ver ADR-007): un reintento sobre
  una transacción ya procesada responde 409 `ALREADY_PROCESSED` sin volver a consultar la
  pasarela ni a tocar stock.
- **Estados:** `PENDING → APPROVED | DECLINED | ERROR | VOIDED`. Pagar una transacción que no
  está en `PENDING` → 409 `ALREADY_PROCESSED`.
- **Stock:** al quedar `APPROVED` contra la pasarela, dentro de una transacción Prisma y por
  cada línea (`TransactionItem`) del carrito:
  `UPDATE products SET stock = stock - $qty, version = version + 1 WHERE id = $id AND stock >= $qty`.
  Si `count = 0` en alguna línea → se revierten los descuentos ya hechos y se compensa:
  `gateway.void(gatewayTransactionId)` y transacción `VOIDED`. Si todas las líneas se descuentan:
  `APPROVED`, se crea `Delivery` (`PENDING_ASSIGNMENT`) y un `StockMovement` negativo por línea.
- **Pasarela caída/timeout:** la transacción permanece `PENDING`; el adaptador reintenta 3 veces
  con backoff; la conciliación llega por webhook firmado o consulta programada.
- **Creación:** no reserva stock; se revalida stock al crear y se recalcula el precio siempre desde
  la base de datos (se ignora cualquier precio enviado por el cliente). La reserva definitiva es
  el descuento condicional al aprobar.

## Consecuencias

- 20 compras simultáneas sobre stock 5 → exactamente 5 `APPROVED` y stock final 0 (prueba de
  integración con PostgreSQL real).
- Un pago aprobado sin stock queda `VOIDED`, nunca inconsistente.
