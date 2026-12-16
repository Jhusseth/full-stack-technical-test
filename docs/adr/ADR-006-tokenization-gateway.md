# ADR-006 — Pago con el widget de la pasarela y adaptador de pasarela de pagos

- Estado: **sustituido por [ADR-007](ADR-007-direct-card-api.md)** (pago directo con tarjeta vía API de la pasarela)
- Fecha: 2026-12-15

## Contexto

La pasarela sandbox exige que el backend nunca reciba PAN, CVC ni fecha completa de la tarjeta.
El nombre de la pasarela no debe aparecer en el repositorio. Para desarrollo no hay llaves reales:
se usan placeholders y un adaptador mockeable.

La primera versión de este ADR proponía capturar y tokenizar la tarjeta en nuestra propia UI
(Luhn, marca, vencimiento, `TokenizationPort` + `LocalTokenizationAdapter`, y enviar
`{ cardToken, acceptanceToken, installments }` al backend). Se descartó porque ampliaba nuestra
superficie PCI y obligaba a mantener validaciones de tarjeta propias. El diseño vigente delega la
captura en el **widget oficial de la pasarela**.

## Decisión

- **Captura en el widget (iframe):** al crear la transacción `PENDING`, el backend devuelve en la
  respuesta de `POST /transactions` (y en `GET /transactions/{id}` mientras siga `PENDING`) la
  configuración firmada del widget:
  `widget: { scriptUrl, publicKey, currency, amountInCents, reference, signatureIntegrity }`.
  El frontend carga `widget.js` (`PaymentWidgetPort` / `WidgetPaymentAdapter`) y abre
  `WidgetCheckout`. El usuario elige método de pago y escribe la tarjeta **dentro del iframe**;
  ni nuestra UI ni nuestro backend ven, registran o persisten PAN, CVC ni vencimiento. La UI no
  implementa validaciones de tarjeta propias.
- **Firma de integridad en el servidor:** `signatureIntegrity` es
  `SHA-256(reference + amountInCents + currency + integritySecret)` y se calcula **siempre en el
  backend** (`widget-config.ts`); el secreto de integridad nunca llega al navegador.
- **Confirmación verificada:** al cerrarse el widget, el frontend envía solo
  `{ gatewayTransactionId }` a `POST /api/v1/transactions/{id}/confirm`. El estado que reporta el
  navegador no se usa para decidir: el backend consulta la transacción en la pasarela y verifica
  referencia, monto y moneda contra la nuestra antes de tocar stock, entrega o estado. Si no
  coinciden → 409 `GATEWAY_TRANSACTION_MISMATCH`.
- **Sin variables de pasarela en el build:** el frontend solo conoce `VITE_API_BASE_URL`; la
  configuración del widget llega en runtime desde el backend (única fuente de verdad).
- `PaymentGatewayPort` (puerto de aplicación) expone la consulta de transacción, la anulación
  (`void`) y la verificación de webhooks. `HttpPaymentGatewayAdapter` implementa:
  - Consulta `GET /transactions/{id}` con `Authorization: Bearer` de la llave pública y reintento
    con la llave privada si responde 401/403, más anulación `POST /transactions/{id}/void`.
  - Timeout con `AbortController` y reintentos acotados (3, backoff exponencial con jitter); las
    respuestas no reintentables cortan la cadena.
  - Verificación de webhooks con HMAC-SHA256 de `X-Event-Id` + `X-Event-Timestamp` usando el
    *events secret* y `crypto.timingSafeEqual`.
  - Errores mapeados a `DomainError` (`CARD_DECLINED`, `GATEWAY_UNAVAILABLE`,
    `GATEWAY_TRANSACTION_MISMATCH`, `INVALID_WEBHOOK_SIGNATURE`, …).
- Los nombres de variables y rutas usan `PAYMENT_GATEWAY_*` / `/gateway/*` y `/webhooks/payment-gateway`;
  no aparece la marca de la pasarela.

## Consecuencias

- El alcance PCI se reduce: la tarjeta solo existe dentro del iframe de la pasarela.
- Cambiar de pasarela requiere un nuevo adaptador de widget (`PaymentWidgetPort`) y de API
  (`PaymentGatewayPort`), y ajustar la firma de integridad si cambia el contrato.
- Las pruebas usan un adaptador falso; la firma se prueba con vectores conocidos.
- La especificación vigente de firma de integridad y webhooks debe confirmarse antes de conectar
  credenciales reales (pendiente documentado en el README).
