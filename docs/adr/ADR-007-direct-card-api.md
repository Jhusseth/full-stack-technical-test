# ADR-007 — Pago directo con tarjeta: tokenización en el navegador y cobro en el backend

- Estado: aceptado (v2, sustituye la v1 que enviaba la tarjeta al backend)
- Fecha: 2026-12-16

## Contexto

El enunciado exige que el modal de checkout solicite los **datos de tarjeta** en nuestra propia
UI, los valide (estructura, detección VISA/MasterCard) y que, al pulsar «Pagar» en un backdrop
con el resumen, la app **llame al API de la pasarela** para completar el pago.

La v1 de este ADR hacía que el navegador enviara PAN/CVC a nuestro backend y que este tokenizara
contra la pasarela. Aunque viajaba por HTTPS y nunca se persistía ni logueaba, ampliaba el
alcance PCI (nuestros servidores procesaban datos de tarjeta). La pasarela permite tokenizar
desde el navegador con la llave pública (CORS abierto en sandbox) y es el patrón recomendado
para producción.

## Decisión

- **Captura y validación en nuestra UI:** paso ③ del modal (Luhn, marca con logo VISA/MasterCard,
  titular, mes, año no vencido y CVC). Los datos viven solo en memoria del componente y **nunca
  se persisten** en Redux, `localStorage` ni logs.
- **Tokenización en el navegador:** `GET /api/v1/gateway/config` entrega `{ tokenizeUrl,
  publicKey }` (ambos públicos, sin secretos). El frontend (`TokenizeCardAdapter`) llama
  directamente a `POST {tokenizeUrl}` con `Authorization: Bearer <publicKey>` y obtiene
  `{ id: "tok_…", brand, last_four }`. El PAN/CVC **no pasan por nuestro backend**.
- **Cobro en el backend con el token:** `POST /api/v1/transactions/{id}/pay` recibe solo
  `{ cardToken }`. `PayWithCardUseCase` valida el formato del token, y
  `HttpPaymentGatewayAdapter.chargeWithToken`:
  1. `GET /transactions?reference=…` (llave privada) → reintento idempotente si ya existe.
  2. `GET /merchants/{public_key}` → `acceptance_token` (de un solo uso: se pide uno nuevo por cobro).
  3. `POST /transactions` (llave privada) con la firma de integridad
     `SHA-256(reference + amountInCents + currency + integritySecret)` y
     `payment_method: { type: CARD, token, installments: 1 }`.
  4. Si queda `PENDING`, `GET /transactions/{id}` hasta estado terminal.
- **Aplicación verificada del resultado:** `ApplyGatewayResultService` comprueba referencia,
  monto y moneda, descuenta stock de forma atómica al aprobar, asigna la entrega, compensa con
  `void` si no hay stock y persiste solo `cardBrand` + `cardLast4` **tomados de la respuesta de
  la pasarela** (`payment_method.extra`), nunca del navegador.
- **Defensa en profundidad:** el DTO solo acepta `cardToken` (whitelist estricto rechaza `card`);
  pino enmascara `req.body.card` y `req.body.card.*` por si llegara cualquier dato de tarjeta;
  CSP/HTTPS se mantienen.

## Consecuencias

- El backend no procesa ni almacena PAN/CVC: reduce drásticamente el alcance PCI y responde de
  forma fuerte al criterio «Safely handling sensitive data».
- El navegador habla con dos orígenes (nuestro backend y la pasarela). En producción real hay
  que verificar la allowlist de orígenes/CORS del ambiente.
- El contrato `POST /transactions/{id}/pay` cambia de `card{…}` a `{ cardToken }`; el resto del
  flujo (stock, entrega, compensación, webhooks) no cambia.
