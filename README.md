# Checkout Platform

Tienda con **landing page**, catálogo con tabs (Inicio / Productos), **carrito multi-producto** y
checkout con tarjeta mediante un **modal con stepper de 4 pasos** (Contacto → Entrega → Tarjeta →
Resumen) con **selector de cuotas** (1, 2, 3, 6 o 12) y el botón «Pagar» en el resumen; mientras
se procesa el cobro (o si falla) se muestra un **backdrop (Material Design)**. La tarjeta se
**tokeniza en el navegador** con la llave pública de la pasarela y
al backend solo llega el token; el backend crea la transacción contra el API de la pasarela con
la firma de integridad y la llave privada, y consulta el estado final. **El PAN/CVC nunca llega
a nuestros servidores**, no se persiste ni se registra en logs. Pasarela en modo **sandbox** (sin
dinero real). Monorepo con **React 19 + Vite** (frontend), **NestJS 11** (backend hexagonal +
Railway Oriented Programming) e **infraestructura CloudFormation** en AWS (CloudFront + S3 + EC2
`t3.micro` con ECS en modo host + Caddy).

> Nomenclatura: el repositorio y el código no usan el nombre de la pasarela; se usan términos
> como `PaymentGateway` / `payment-gateway`.

**App desplegada (AWS):** https://d2eas2vsf1616z.cloudfront.net/ · **API:** https://d2eas2vsf1616z.cloudfront.net/api/v1

---

## 1. Descripción, alcance y decisiones

**Flujo de negocio:**

```
Landing (/) ──► Productos (/products) ──► Carrito (drawer) ──► Modal checkout (stepper 4 pasos)
                                          ① Contacto → ② Entrega → ③ Tarjeta → ④ Resumen (Pagar)
                                                                              │
                                                                              ▼
                                              Resultado (/checkout/result) ──► Volver a la tienda (stock actualizado)
```

1. **Landing (`/`):** hero con propuesta de valor y CTA, garantías, "cómo funciona", testimonios
   (grid estático accesible, sin autoplay) y CTA final. El header tiene tabs **Inicio / Productos**
   y el botón del carrito con contador.
2. **Productos (`/products`):** catálogo con stock real, botón "Agregar al carrito" y control de
   cantidades cuando el producto ya está en el carrito.
3. **Carrito (drawer lateral):** líneas con cantidad ± y eliminar, subtotal, estado vacío y CTA
   "Continuar con el pago" (revalida stock al máximo permitido).
4. **CheckoutModal con stepper de 4 pasos:**
   - **① Contacto:** correo, nombre completo, teléfono (opcional).
   - **② Entrega:** dirección, ciudad, departamento, código postal, indicaciones.
   - **③ Tarjeta:** número (validación **Luhn** y detección de marca **VISA / MasterCard** con
     logo), nombre del titular, vencimiento único **MM/AA** (no vencido, auto-formateado), CVC
     (3–4 dígitos) y **cuotas** (1, 2, 3, 6 o 12). Los datos de tarjeta viven solo en memoria del
     componente: nunca se guardan en Redux ni en `localStorage`.
   - **④ Resumen:** productos, **cargo base**, **envío**, tarjeta (marca + últimos 4), cuotas y
     total con el botón **"Pagar"**.
   - Cada paso valida antes de "Continuar"; "Atrás" conserva lo escrito; el stepper marca ✓ en
     los pasos completados y `aria-current="step"` en el actual.
5. **Backdrop de pago (Material Design):** al pulsar "Pagar" pasa a estado bloqueante
   "Procesando tu pago…" y, si algo falla, ofrece **reintento idempotente** (misma transacción y
   misma `Idempotency-Key`). Las cuotas elegidas se envían al backend y a la pasarela.
6. **Resultado (`/checkout/result`):** aprobado, rechazado, error, anulado o pendiente, con número
   de transacción, productos, total, marca/últimos 4 dígitos y datos de entrega; botón "Volver a
   la tienda".

**Secuencia al pulsar "Pagar":**

1. `POST /api/v1/transactions` con las líneas del carrito → transacción `PENDING` + referencia
   (`CHK-AAAAMMDD-NNNNNN-XXXXXX`, con sufijo aleatorio para no colisionar entre entornos que comparten la pasarela) + totales recalculados en el servidor.
2. **Tokenización en el navegador:** el frontend obtiene la configuración pública
   (`GET /api/v1/gateway/config` → `{ tokenizeUrl, publicKey }`) y llama directamente a
   `POST {tokenizeUrl}` con la llave pública y los datos de la tarjeta → `{ id: "tok_…",
   brand, last_four }`. El PAN/CVC **nunca se envían a nuestro backend ni se guardan**.
3. `POST /api/v1/transactions/{id}/pay` con `{ cardToken, installments }`:
   - El backend valida el formato del token y las cuotas (1–36, por defecto 1) y **nunca ve la
     tarjeta**.
   - `GET /v1/transactions?reference=…` (llave privada) → reintento idempotente si ya existe.
   - `GET /v1/merchants/{publicKey}` → `acceptance_token` (de un solo uso: se pide uno nuevo en cada cobro).
   - `POST /v1/transactions` (llave privada) con `reference`, `amount_in_cents`, `currency`,
     firma de integridad `SHA-256(reference + amountInCents + currency + integritySecret)`,
     `payment_method: { type: CARD, token, installments }` (las cuotas elegidas en el paso ③),
     `customer_data` y `customer_email`.
   - Si queda `PENDING`, `GET /v1/transactions/{id}` hasta estado terminal (con timeout → queda
     `PENDING` y se concilia por webhook).
   - La marca y los últimos 4 dígitos se toman de la respuesta de la pasarela
     (`payment_method.extra`), nunca del navegador.
4. El backend **verifica** referencia, monto y moneda reportados por la pasarela y aplica el
   resultado de forma atómica: `APPROVED` descuenta stock de **todas** las líneas y asigna la
   entrega; `DECLINED` / `ERROR` / `VOIDED` no tocan stock; si está aprobado pero falta stock se
   compensa con `void` y queda `VOIDED`.

**Incluye:** landing, catálogo con stock, carrito multi-producto, checkout guiado en 4 pasos,
captura y validación de tarjeta con detección VISA/MasterCard, vencimiento MM/AA, cuotas,
resumen de cargos antes de pagar,
pago directo contra el API de la pasarela, actualización atómica de stock, entrega y recuperación
tras refresh.
**Fuera de alcance:** creación de productos por API, pagos reales, reembolsos automáticos,
multi-bodega, autenticación de usuarios, entornos adicionales.

### Decisiones de arquitectura

| Decisión | Detalle |
|----------|---------|
| Monorepo hexagonal + ROP | Capas `domain`/`application`/`infrastructure`/`presentation` por módulo y `neverthrow` en casos de uso |
| Un solo entorno `prod` | **Sin ALB, WAF, Secrets Manager ni NAT** (costo ~$5–9 en 2 semanas) |
| Edge y cómputo | CloudFront + S3 privado (OAC) y EC2 `t3.micro` con ECS `networkMode: host` + Caddy |
| Origen HTTP puerto 80 | **CloudFront → HTTP:80** con verificación de origen en dos capas (SG + `X-Origin-Verify`) |
| Seguridad | Controles y cabeceras alineados a OWASP Top 10 2025 |
| Pagos | Tokenización en el navegador con llave pública + cobro con token vía API de la pasarela (`PaymentGatewayPort.chargeWithToken`) + verificación server-side y webhooks |
| Consistencia | Idempotencia con `requestHash`, stock condicional atómico por línea del carrito y compensación `VOIDED` |

**Por qué no hay ALB:** cuesta ~$10–11 en dos semanas y no aporta nada que CloudFront (TLS del
visitante, cabeceras, caché, OAC) y Caddy (proxy local, verificación de origen, logs) no den.
**Por qué el origen va por HTTP:80:** decisión del propietario. CloudFront no valida
certificados para IPs, así que usar HTTPS en el origen obligaría a tener dominio propio y ACME.
A cambio, el puerto 80 de la IP elástica solo acepta tráfico desde el prefijo administrado
`com.amazonaws.global.cloudfront.origin-facing` y exige el header `X-Origin-Verify` (secreto de
32+ bytes en SSM `SecureString`) validado por Caddy **y** por un guard de NestJS. El visitante
siempre navega por HTTPS (TLS 1.2+ en CloudFront).

**Diseño del frontend:** paleta *trust navy + gold*, tipografías Lexend / Source Sans 3
autoalojadas con `@fontsource`, estilo minimalista, sin emojis como iconos, foco visible,
`prefers-reduced-motion` respetado, objetivos táctiles ≥ 48 px y mobile-first (375 × 667 y
1334 × 750).

---

## 2. Arquitectura

```mermaid
flowchart LR
  U[Usuario] -->|HTTPS TLS 1.2+| CF["CloudFront (d2eas2vsf1616z.cloudfront.net)<br/>Response Headers Policy OWASP"]
  CF -->|"/* (OAC, caché)"| S3["S3 privado<br/>SPA React"]
  CF -->|"/api/* (http-only:80)<br/>X-Origin-Verify"| EIP["IP elástica"]
  EIP --> EC2
  subgraph EC2["EC2 t3.micro (ASG 1/1, subred pública)"]
    CADDY["Caddy :80<br/>403 sin X-Origin-Verify<br/>access log JSON"] -->|reverse_proxy 127.0.0.1:3000| API["Contenedor NestJS<br/>ECS networkMode host"]
  end
  API -->|"TLS (sslmode=require)"| PG["PostgreSQL<br/>Prisma Postgres"]
  API -->|"HTTPS + firma SHA-256"| GW["API de la pasarela<br/>sandbox"]
  GW -.->|"webhook HMAC-SHA256"| CF
  API --> CW["CloudWatch Logs / Alarmas → SNS"]
  CADDY --> CW
```

**Seguridad de red:** Security Group del backend con ingreso **solo** al puerto 80 desde el
prefijo de CloudFront; puerto 22 cerrado (acceso por SSM Session Manager); IMDSv2 obligatorio;
disco raíz cifrado; bucket S3 con acceso público bloqueado, cifrado y versionado; ECR inmutable
con escaneo.

### Diagrama de secuencia del pago

```mermaid
sequenceDiagram
  actor U as Usuario
  participant SPA as React SPA (Redux)
  participant CF as CloudFront
  participant API as NestJS
  participant DB as PostgreSQL
  participant GW as API de la pasarela

  U->>SPA: Contacto (1), Entrega (2) y Tarjeta (3) en el modal
  U->>SPA: Backdrop Resumen → pulsa "Pagar"
  SPA->>CF: POST /api/v1/transactions (Idempotency-Key, items, contacto, entrega)
  CF->>API: + X-Origin-Verify
  API->>DB: ¿Idempotency-Key existe? (requestHash)
  API->>DB: Recalcula cargos y crea Transaction PENDING + Delivery
  API-->>SPA: 201 (PENDING, reference, totales)
  SPA->>CF: GET /api/v1/gateway/config
  API-->>SPA: { tokenizeUrl, publicKey } (sin secretos)
  SPA->>GW: POST {tokenizeUrl} (llave pública, PAN/CVC solo en el navegador)
  GW-->>SPA: token de tarjeta (tok_…)
  SPA->>CF: POST /api/v1/transactions/{id}/pay { cardToken }
  CF->>API: + X-Origin-Verify
  API->>API: Valida formato del token. Nunca ve PAN/CVC ni los persiste/loguea
  API->>GW: GET /transactions?reference=… → ¿ya existe? (reintento idempotente)
  API->>GW: GET /merchants/{publicKey} → acceptance_token (cache)
  API->>GW: POST /transactions (llave privada + firma de integridad + token)
  opt PENDING en la pasarela
    API->>GW: GET /transactions/{id} (poll hasta estado terminal)
  end
  API->>API: Verifica reference + amount_in_cents + currency contra nuestra transacción
  alt APPROVED y hay stock
    API->>DB: $transaction: UPDATE stock condicional por línea + APPROVED (cardBrand/cardLast4 de la pasarela) + Delivery ASSIGNED + StockMovement
    API-->>SPA: 200 APPROVED
  else APPROVED sin stock
    API->>GW: POST /transactions/{id}/void (compensación)
    API->>DB: VOIDED
    API-->>SPA: 200 VOIDED
  else DECLINED / ERROR / VOIDED
    API->>DB: estado final (sin tocar stock)
    API-->>SPA: 200 DECLINED / ERROR / VOIDED
  else PENDING tras timeout de consulta
    API-->>SPA: 200 PENDING (se concilia por webhook)
  else Timeout / caída o datos no coinciden
    API-->>SPA: 502 GATEWAY_UNAVAILABLE / 409 GATEWAY_TRANSACTION_MISMATCH
  end
  SPA->>SPA: Pantalla final → "Volver a la tienda" recarga stock
  GW-->>CF: webhook transaction.updated (X-Event-Id + X-Event-Timestamp + checksum HMAC) → conciliación
```

---

## 3. Modelo de datos

```mermaid
erDiagram
  PRODUCT ||--o{ TRANSACTION : "se compra"
  PRODUCT ||--o{ STOCK_MOVEMENT : "registra"
  CUSTOMER ||--o{ TRANSACTION : "realiza"
  TRANSACTION ||--o| DELIVERY : "tiene"
  TRANSACTION ||--o{ STOCK_MOVEMENT : "origina"

  PRODUCT { uuid id PK
    varchar sku UK
    varchar name
    bigint priceCents
    int stock
    int version }
  CUSTOMER { uuid id PK
    varchar email UK
    varchar fullName
    varchar phone }
  TRANSACTION { uuid id PK
    varchar reference UK
    varchar idempotencyKey UK
    varchar requestHash
    bigint totalCents
    enum status "PENDING|APPROVED|DECLINED|ERROR|VOIDED"
    varchar gatewayTransactionId UK
    varchar cardBrand
    char cardLast4
    varchar failureReason }
  DELIVERY { uuid id PK
    uuid transactionId FK,UK
    varchar addressLine
    varchar city
    varchar department
    varchar postalCode
    enum status "PENDING_ASSIGNMENT|ASSIGNED|SHIPPED|DELIVERED|CANCELLED" }
  STOCK_MOVEMENT { uuid id PK
    uuid productId FK
    uuid transactionId FK
    int delta
    varchar reason }
```

- **Carrito multi-producto:** `Transaction` no apunta a un solo producto; sus líneas viven en
  `TransactionItem` (nombre y precio congelados al crear la transacción). Los totales
  (`productAmountCents`, cargos y `totalCents`) se recalculan siempre en el servidor a partir de
  las líneas.
- Importes en **centavos** (`BigInt` en Prisma, `number` en dominio/JSON). Moneda `COP`.
- Restricciones `CHECK` (`priceCents > 0`, `stock >= 0`, `quantity > 0`, `totalCents > 0`) en la
  migración SQL inicial (`backend/prisma/migrations/20261215000000_init/migration.sql`).
- **Nunca se almacenan PAN, CVC ni fecha de vencimiento**; solo `cardBrand` y `cardLast4` que
  devuelve la pasarela al tokenizar (o se derivan de la tarjeta validada si no vienen).
- Esquema completo: [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma).

---

## 4. Contrato de la API

Prefijo `/api/v1`. Errores siempre como **ProblemDetail (RFC 9457)** con
`Content-Type: application/problem+json`. Documentación interactiva en `/docs` (Swagger UI,
desactivada en producción salvo `ENABLE_DOCS=true`).

| Método | Ruta | Propósito | Éxito | Errores |
|--------|------|-----------|-------|---------|
| GET | `/products` | Catálogo con stock | 200 | — |
| GET | `/products/{id}` | Detalle con stock | 200 | 400, 404 |
| POST | `/customers` | Crear o actualizar cliente por correo | 201 / 200 | 400 |
| POST | `/transactions` | Crea transacción `PENDING`, recalcula importes. Requiere `Idempotency-Key` | 201 + `Location` (200 en replay) | 400, 404, 409 |
| GET | `/transactions/{id}` | Estado actual (recuperación tras refresh) | 200 | 400, 404 |
| GET | `/gateway/config` | Config pública de tokenización: `{ tokenizeUrl, publicKey }` (sin secretos) | 200 | — |
| POST | `/transactions/{id}/pay` | Recibe `{ cardToken }`, llama al API de la pasarela (transacción + consulta de estado) y aplica stock/entrega/estado | 200 | 400, 404, 409, 502 |
| POST | `/transactions/{id}/confirm` | Re-verifica en la pasarela una transacción por su id (conciliación) | 200 | 400, 404, 409, 502 |
| GET | `/transactions/{id}/delivery` | Entrega asignada | 200 | 400, 404 |
| POST | `/webhooks/payment-gateway` | Eventos de la pasarela (firma HMAC-SHA256) | 200 | 401 |
| GET | `/health/liveness`, `/health/readiness` | Salud para ECS y smoke tests | 200 | 503 |
| GET | `/metrics` | Métricas Prometheus (solo loopback, fuera de `/api/v1`) | 200 | 403 |
| GET | `/docs` | Swagger UI (solo con `ENABLE_DOCS=true`) | 200 | — |

- Contrato OpenAPI: [`docs/openapi.json`](docs/openapi.json) (exportable desde Swagger UI).
- Colección Postman: [`docs/postman/checkout.postman_collection.json`](docs/postman/checkout.postman_collection.json).
- Cabeceras: `Idempotency-Key` (obligatoria en la creación), `X-Request-Id` (se reutiliza o
  genera y se devuelve), `X-Origin-Verify` (la añade CloudFront; Caddy y NestJS la exigen).
- Las llaves de la pasarela nunca salen del backend y la firma de integridad
  `SHA-256(reference + amountInCents + currency + integritySecret)` se calcula **siempre en el
  servidor**.

Ejemplo de creación:

```http
POST /api/v1/transactions
Idempotency-Key: 3f1c8a52-7d2e-4b8a-9c1d-2a6e5f0b9d11
Content-Type: application/json

{
  "items": [
    { "productId": "9b2e4f1a-...", "quantity": 2 },
    { "productId": "1c2d3e4f-...", "quantity": 1 }
  ],
  "customer": { "email": "cliente@correo.com", "fullName": "Ana Pérez", "phone": "+573001112233" },
  "delivery": { "addressLine": "Cra 7 # 45-10", "city": "Bogotá", "department": "Cundinamarca", "postalCode": "110111" }
}
```

```json
{
  "id": "e7a1c0de-...",
  "reference": "CHK-20261215-000123",
  "status": "PENDING",
  "items": [
    { "productId": "9b2e4f1a-...", "name": "Audífonos Aurora Pro", "unitPriceCents": 25000000, "quantity": 2, "lineTotalCents": 50000000 },
    { "productId": "1c2d3e4f-...", "name": "Lámpara Lumen", "unitPriceCents": 9900000, "quantity": 1, "lineTotalCents": 9900000 }
  ],
  "productAmountCents": 59900000,
  "baseFeeCents": 300000,
  "deliveryFeeCents": 1500000,
  "totalCents": 61400000,
  "currency": "COP"
}
```

Ejemplo de pago con tarjeta tokenizada (sandbox). El token se obtiene en el navegador llamando
directamente a la pasarela (`POST {tokenizeUrl}` con la llave pública de `/gateway/config`):

```http
POST /api/v1/transactions/e7a1c0de-.../pay
Content-Type: application/json

{
  "cardToken": "tok_test_1234567890abcdef",
  "installments": 3
}
```

`installments` es opcional (entero 1–36, por defecto 1); el frontend ofrece 1, 2, 3, 6 o 12.

Si se intenta enviar la tarjeta en claro (`{ "card": { "number": … } }`), el `ValidationPipe`
global la rechaza con 400 `Solicitud inválida` (whitelist estricto).

### Validaciones de negocio implementadas

| Escenario | Comportamiento |
|-----------|----------------|
| Stock insuficiente de cualquier línea al crear | 409 `OUT_OF_STOCK` con el producto afectado; no se crea transacción |
| Carrito vacío, producto repetido o cantidad fuera de 1–10 | 400 `VALIDATION_FAILED` |
| El cliente envía un precio (`totalCents`, `unitPriceCents`, `lineTotalCents`) | Se acepta en el DTO y **se ignora**; el servidor recalcula desde la BD |
| El orden de los ítems cambia | El `requestHash` ordena por `productId`; la misma `Idempotency-Key` sigue siendo válida |
| Reintento por timeout con la misma `Idempotency-Key` y cuerpo | Devuelve la misma transacción (200) sin duplicar |
| Misma clave con otro cuerpo | 409 `IDEMPOTENCY_KEY_REUSED` (`requestHash` distinto) |
| Tarjeta con número inválido (Luhn/longitud), mes/año inválido o vencido, CVC o titular inválidos | Validación en el paso ③ del modal (Zod) antes de tokenizar; no se llama a la pasarela |
| `cardToken` ausente o con formato inválido (no `tok_…`) | 400 `Solicitud inválida`; no se consulta la pasarela |
| `installments` fuera de 1–36 o no entero | 400 `VALIDATION_FAILED`; no se consulta la pasarela |
| El cliente intenta enviar PAN/CVC al backend (`card{…}`) | 400 por whitelist estricto; nuestro backend nunca acepta datos de tarjeta |
| Confirmar/pagar una transacción ya procesada | 409 `ALREADY_PROCESSED` sin volver a consultar/cobrar en la pasarela |
| Pasarela caída / timeout al pagar o consultar | La transacción queda `PENDING`; 3 reintentos con backoff en el adaptador; 502 `GATEWAY_UNAVAILABLE` |
| La pasarela rechaza la petición (4xx, p. ej. 422 `INPUT_VALIDATION_ERROR`) | La transacción queda `PENDING`; 502 `GATEWAY_REJECTED` con el motivo real de la pasarela en `detail` |
| La pasarela reporta otra referencia/monto/moneda | 409 `GATEWAY_TRANSACTION_MISMATCH`; no se toca stock |
| Tarjeta rechazada | `DECLINED` con el mensaje de la pasarela, sin cambios en stock ni entrega |
| Aprobado pero sin stock en alguna línea entre pasos | Se revierte el descuento de las líneas anteriores → `void` en pasarela → `VOIDED` (compensación) |
| Descuento de stock | `UPDATE ... WHERE id = ? AND stock >= ?` por cada línea, todas dentro de una misma transacción Prisma (todo o nada), solo tras confirmar `APPROVED` con la pasarela |
| Firma de webhook inválida | 401 `INVALID_WEBHOOK_SIGNATURE` |
| Correo / dirección inválidos | 400 `VALIDATION_FAILED` con detalle por campo |
| Ráfagas | `@nestjs/throttler` por IP real (`trust proxy`): 120/min general, 20/min creación, 20/min pago/confirmación |

---

## 5. Ejecución local

Requisitos: Node 24 (`.nvmrc`), pnpm (se activa con `corepack enable pnpm`, versión fijada en `packageManager`), Docker + Docker Compose.

```bash
# 1) Todo con Docker Compose (Postgres + backend + frontend Vite) contra la pasarela real de sandbox
cp .env.example .env    # rellena la URL base /v1 y las 4 llaves del sandbox (5 valores)
docker compose up --build
# SPA:  http://localhost:8080
# API:  http://localhost:3000/api/v1  (Swagger en http://localhost:3000/docs)
# El paso 3 del modal pide los datos de la tarjeta; el navegador la tokeniza directamente contra
# el sandbox y el backend cobra con el token. Usa tarjetas de prueba con estructura válida
# (p. ej. 4242 4242 4242 4242, 12/35, 123).

# 2) O por partes
cd backend
cp ../.env.example .env             # ajusta DATABASE_URL a tu PostgreSQL local
pnpm install --frozen-lockfile
pnpm exec prisma generate
pnpm exec prisma migrate deploy     # crea tablas, índices y CHECKs
pnpm exec prisma db seed            # 4 productos dummy (sin endpoint POST /products)
pnpm run start:dev                  # API en http://localhost:3000

cd ../frontend
pnpm install --frozen-lockfile
pnpm run dev                        # SPA en http://localhost:5173 (proxy /api → :3000)
```

- El frontend llama a `/api/v1` por ruta relativa (mismo origen; sin CORS).
- El frontend no guarda secretos: solo recibe la config pública de tokenización y tokeniza la
  tarjeta directamente contra la pasarela (HTTPS). Al backend solo le envía el token. La tarjeta
  no se persiste en Redux ni en `localStorage`.
- Sin `ORIGIN_VERIFY_ENABLED=true` en local; en producción es obligatorio (el arranque falla si
  se intenta desactivar con `NODE_ENV=production`).

---

## 6. Pruebas y cobertura

```bash
cd backend  && pnpm run test:coverage   # Jest + Supertest + Prisma mock + Testcontainers (opcional)
cd frontend && pnpm run test:coverage   # Jest + React Testing Library
cd backend  && RUN_DB_TESTS=1 pnpm exec jest test/db.integration.spec.ts --coverage=false
cd backend  && pnpm run test:arch       # dependency-cruiser (reglas hexagonales)
cd e2e      && pnpm install --frozen-lockfile && pnpm exec playwright install --with-deps && pnpm test
```

Los umbrales globales de cobertura (**≥ 80 %** en líneas, ramas, funciones y sentencias) están en
`backend/jest.config.cjs` y `frontend/jest.config.cjs` y **bloquean el merge**.

| Fecha | Frontend (líneas / ramas) | Backend (líneas / ramas) | Unitarias OK | E2E OK |
|-------|---------------------------|--------------------------|--------------|--------|
| 2026-12-16 | 98.24 % / 94.61 % | 99.37 % / 86.56 % | 147 front + 277 back (3 skipped) | Flujo API verificado contra sandbox UAT (tokenización + pago APPROVED, stock y entrega actualizados); E2E Playwright pendiente contra `prod` |

**Qué se prueba:**

- **Frontend:** modelos, formato de moneda, cálculo estimado de cargos, **dominio de tarjeta**
  (Luhn, detección VISA/MasterCard/AMEX/Diners, formateo, normalización), esquemas Zod (contacto,
  entrega y tarjeta con vencimiento), adaptadores HTTP (fetch, ProblemDetail, red,
  `X-Request-Id`), **adaptador de tokenización** (config pública cacheada, llamada directa a la
  pasarela con llave pública, mapeo de errores sin filtrar la tarjeta), `localStorage` con
  fallback, slices y thunks (`cart`, `checkout`, idempotencia,
  reintentos, recuperación, pago con tarjeta sin persistirla), `Stepper`, landing, catálogo,
  drawer del carrito, `CheckoutModal` (validación de cada paso, marca detectada, "Atrás" conserva
  datos, resumen en backdrop, error inline, error de pasarela con reintento, reanudación tras
  refresh), resultado por estado y `CheckoutRecovery`.
- **Backend:** dominio puro (cargos, máquina de estados, validaciones, firma de integridad),
  casos de uso ROP (stock, idempotencia, **pago con token de tarjeta**, confirmación verificada
  contra la pasarela, compensación, webhook), guard de origen,
  configuración zod, filtro global RFC 9457, adaptador de pasarela (acceptance token nuevo por cobro,
  tokenización, creación de transacción, polling, consulta GET con fallback de llave pública a
  privada, reintentos, non-retryable, extracción de marca/last4 de `payment_method.extra`),
  repositorios Prisma (incluido descuento condicional) y **pruebas HTTP de integración** con
  `AppModule` real, guards, throttler, Helmet, ProblemDetail, Swagger, `/gateway/config` (sin
  secretos) y `/metrics`. El flujo de pago con token se verificó además contra el sandbox UAT
  real: `APPROVED`, `cardBrand=cardLast4`, stock descontado y entrega `ASSIGNED`.
- **PostgreSQL real (Testcontainers):** 20 compras simultáneas sobre stock 5 → exactamente 5
  aprobadas y stock final 0; compra multi-producto atómica (5 intentos con stock A=3, B=2 →
  exactamente 2 aprobados, sin descuadre); los `CHECK` impiden stock negativo y precio 0.
- **E2E (Playwright, bonus):** flujo completo (landing → productos → carrito → modal de 4 pasos
  con tarjeta y cuotas → resumen y pago → resultado) en Chromium, Firefox, WebKit, iPhone SE y Pixel 7,
  con recarga en el resultado, validación paso a paso y verificación de que no hay desbordamiento
  horizontal.

---

## 7. CI/CD (GitHub Actions) y secretos

| Workflow | Disparador | Pasos |
|----------|------------|-------|
| `ci-frontend.yml` | push (excepto `master`) y PR `frontend/**` | push: `pnpm install --frozen-lockfile` → Jest con cobertura · PR: además ESLint → Prettier → Stylelint → `tsc` → `pnpm audit --audit-level=high` → build |
| `ci-backend.yml` | push (excepto `master`) y PR `backend/**` | push: `pnpm install --frozen-lockfile` → Prisma generate → Jest cobertura · PR: además Prisma validate → ESLint → Prettier → `tsc` → Testcontainers → dependency-cruiser → `pnpm audit` → build → Docker + Trivy |
| `ci-infra.yml` | PR `infra/cloudformation/**` | `cfn-lint` → `checkov` (framework `cloudformation`) → changeset de solo lectura (si hay rol OIDC) |
| `codeql.yml` | PR (`master`, `develop`, `certification`) / push `master` / semanal | CodeQL `javascript-typescript` (SARIF como artefacto) |
| `cd-backend.yml` | push `master` (`backend/**`) o manual | Build → push ECR (SHA inmutable) → nueva definición de tarea → **migraciones y seed directo contra la BD** (`prisma migrate deploy` + `prisma db seed`) → `update-service` + `wait services-stable` → smoke test readiness |
| `cd-frontend.yml` | push `master` (`frontend/**`) o manual | Build → `s3 sync` (assets `immutable`, `index.html` `no-cache`) → invalidación CloudFront → verificación de cabeceras |
| `cd-infra.yml` | `workflow_dispatch` (entorno `prod` con aprobación) | `preview` (changeset sin ejecutar) / `deploy` (`aws cloudformation deploy`); `delete-stack` solo escribiendo `DESTROY` |
| `ci-e2e.yml` | tras `cd-frontend` o manual | Playwright en 3 motores + perfiles móviles contra `prod`; reporte como artefacto |

**Reglas:** AWS por **OIDC** (sin llaves de larga duración); acciones de terceros fijadas por SHA;
permisos mínimos por job (`contents: read` por defecto); un solo entorno de GitHub (`prod`);
`concurrency` por rama; Dependabot para pnpm, Actions, Docker y Terraform; `master` protegida con
CI, revisión, historial lineal y sin push directo; commits validados con commitlint
(`commitlint.config.cjs`).

**Variables de repositorio (no secretas):** `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`,
`ECS_CLUSTER`, `ECS_SERVICE`, `TASK_FAMILY`, `GATEWAY_BASE_URL`, `GATEWAY_PUBLIC_KEY`, `SPA_BUCKET`,
`CLOUDFRONT_DISTRIBUTION_ID`, `APP_URL`.

**Secrets de GitHub (solo para `cd-infra`/`cd-backend` como variables de entorno, nunca en código):** `DATABASE_URL`,
`GATEWAY_PRIVATE_KEY`, `GATEWAY_INTEGRITY_SECRET`, `GATEWAY_EVENTS_SECRET`, `ORIGIN_SECRET`.

**Parámetros en AWS SSM Parameter Store** (`/prod/…`, los secretos como `SecureString`
cifrados con `alias/aws/ssm`; los lee el agente de ECS al iniciar la tarea):

| Parámetro | Tipo | Uso |
|-----------|------|-----|
| `/prod/database-url` | SecureString | `DATABASE_URL` (con `sslmode=require`) |
| `/prod/gateway/private-key` | SecureString | Llave privada de la pasarela |
| `/prod/gateway/integrity-secret` | SecureString | Firma de integridad SHA-256 |
| `/prod/gateway/events-secret` | SecureString | Verificación HMAC de webhooks |
| `/prod/origin-secret` | SecureString | Header `X-Origin-Verify` (32+ bytes aleatorios) |
| `/prod/gateway/public-key` | String | Llave pública del ambiente (tokenización de tarjetas) |
| `/prod/gateway/base-url` | String | URL base `/v1` de la pasarela sandbox |

`PAYMENT_GATEWAY_BASE_URL` y `PAYMENT_GATEWAY_PUBLIC_KEY` se resuelven **en el arranque de la
tarea** (`Secrets.ValueFrom` → SSM), igual que los secretos: el stack siembra los dos parámetros
String desde las vars de GitHub `GATEWAY_BASE_URL` / `GATEWAY_PUBLIC_KEY` en cada `cd-infra deploy`,
y si luego se actualiza el valor en Parameter Store, el cambio aplica al siguiente despliegue o
reinicio del servicio sin tocar el task definition.

---

## 8. Despliegue

CloudFormation gestiona su propio estado (no requiere bucket de estado). El detalle completo
está en `infra/cloudformation/README.md`.

```bash
STACK_NAME=prod-checkout-platform

# Vista previa (changeset sin ejecutar)
bash infra/cloudformation/scripts/changeset-preview.sh \
  "$STACK_NAME" infra/cloudformation/template.yaml

# Despliegue (crea o actualiza el stack)
# La plantilla supera el límite de 51,200 bytes del templateBody inline:
# con --s3-bucket la CLI la sube sola al bucket prod-deployments-<cuenta>
# (se crea si no existe con upload-template.sh --bucket).
DEPLOY_BUCKET=$(bash infra/cloudformation/scripts/upload-template.sh --bucket \
  "$STACK_NAME" infra/cloudformation/template.yaml)
aws cloudformation deploy \
  --stack-name "$STACK_NAME" \
  --template-file infra/cloudformation/template.yaml \
  --s3-bucket "$DEPLOY_BUCKET" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    "DatabaseUrl=postgresql://…?sslmode=require" \
    "OriginSecret=$(openssl rand -hex 32)" \
    "GatewayPrivateKey=…" \
    "GatewayIntegritySecret=…" \
    "GatewayEventsSecret=…"
```

- Salidas: `CloudFrontUrl`, `ApiUrl`, `CloudFrontDistributionId`, `BackendEip`, `EcrRepositoryUrl`,
  `EcsClusterName`, `EcsServiceName`, etc.
- Tras el primer despliegue, carga las variables de repositorio de GitHub y haz push a `master`
  para que `cd-backend` publique la primera imagen y `cd-frontend` publique la SPA.
- **URLs de la prueba** (app desplegada en AWS):
  - SPA: `https://d2eas2vsf1616z.cloudfront.net/`
  - API: `https://d2eas2vsf1616z.cloudfront.net/api/v1`
  - Swagger UI (si `ENABLE_DOCS=true`): `https://d2eas2vsf1616z.cloudfront.net/docs`
  - Mozilla Observatory: _pendiente de ejecutar sobre la URL desplegada_ (objetivo A/A+).
- **Cierre:** `bash infra/cloudformation/scripts/delete-stack.sh prod-checkout-platform` (o
  `cd-infra` con `confirm_destroy=DESTROY`).

### Costo estimado (2 semanas, us-east-1, un solo entorno)

| Concepto | Aprox. |
|----------|--------|
| IPv4 pública (EIP, $0.005/h) | ~$1.70 |
| EC2 t3.micro (si no cubre free tier) | ~$3.50 |
| Volumen gp3 20 GiB | ~$0.75 |
| CloudFront (nivel gratuito permanente) | $0.00 |
| S3, ECR, Parameter Store estándar, CloudWatch básico | < $1.00 |
| Dominio | $0.00 (no se requiere) |
| **Total** | **$5 a $8** |

---

## 9. Seguridad (OWASP Top 10 2025, HTTPS, cabeceras y pago con tarjeta)

Resumen de controles:

| Categoría | Controles clave |
|-----------|-----------------|
| A01 Broken Access Control | Guard de origen en Caddy + NestJS; SG solo desde prefijo de CloudFront; `/metrics` solo loopback; `/docs` off en prod; sin endpoints de administración; UUID v4 no enumerables |
| A02 Security Misconfiguration | Config zod al arranque (falla si falta algo); Helmet; cabeceras en CloudFront; contenedor non-root `1001:1001`, rootfs read-only, `initProcessEnabled`, IMDSv2; S3 público bloqueado; errores 500 genéricos |
| A03 Supply Chain | lockfiles pnpm con `--frozen-lockfile`, scripts de instalación bloqueados por defecto (`allowBuilds`), `pnpm audit` en CI, Dependabot, Actions por SHA, CodeQL, Trivy, ECR inmutable con escaneo, `node:24-alpine` sin npm en runtime |
| A04 Cryptographic Failures | TLS 1.2+ en CloudFront y PostgreSQL (`sslmode=require`); secretos `SecureString` + KMS; firma SHA-256 de integridad; HMAC-SHA256 de webhooks con `timingSafeEqual`; nunca PAN/CVC en reposo |
| A05 Injection | Prisma parametrizado; `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`, `transform`); class-validator + reglas de dominio; CSP; sin `dangerouslySetInnerHTML`; Zod en frontend; body limitado a 16 kb |
| A06 Insecure Design | ROP; importes recalculados en servidor; idempotencia con `requestHash`; máquina de estados; stock condicional atómico + compensación `VOIDED`; throttler con `trust proxy` |
| A07 Authentication Failures | Sin cuentas de usuario en el alcance; infraestructura por OIDC y SSM Session Manager; throttling estricto en creación y pago |
| A08 Integrity Failures | Firma de webhook e integridad; imágenes inmutables; deploy solo desde `master` con CI + revisión |
| A09 Logging & Alerting | pino JSON con `X-Request-Id` y redacción de PII/tarjeta/tokens/secretos; Caddy access log JSON; retención 30 días; métricas Prometheus; alarmas 5xx/CPU/créditos/instancia; SNS |
| A10 Exceptional Conditions | Filtro global 500 sin detalles; timeouts + 3 reintentos con backoff; `.orElse` en compensación; `orElse`/ROP corta en el primer error |

**Cabeceras (CloudFront Response Headers Policy + Helmet):** `Strict-Transport-Security`
(`max-age=63072000; includeSubDomains; preload`), `Content-Security-Policy` restrictiva,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
strict-origin-when-cross-origin`, `Permissions-Policy` mínima, `Cross-Origin-Opener-Policy:
same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-XSS-Protection: 0`; se elimina
`Server`/`X-Powered-By`.

**Pago con tarjeta tokenizada y datos sensibles:** los datos de tarjeta se capturan en el paso ③
del modal con validación de estructura (Luhn, marca, vencimiento, CVC) y **se tokenizan en el
navegador** llamando directamente a la pasarela por HTTPS con la llave pública obtenida de
`GET /api/v1/gateway/config`. El PAN/CVC **nunca llegan a nuestro backend**: en
`POST /api/v1/transactions/{id}/pay` solo viaja `{ cardToken }`. El backend valida el formato del
token, crea la transacción en la pasarela con la llave privada y la firma de integridad, y no
persiste ni registra datos de tarjeta (pino enmascara además `req.body.card` y
`req.body.card.*` como defensa en profundidad). Del pago solo se guardan `cardBrand` y
`cardLast4` que devuelve la pasarela (`payment_method.extra`), nunca valores enviados por el
navegador. La tarjeta tampoco se guarda en Redux ni en `localStorage`. El resultado que reporta
el navegador no se usa para decidir: el backend consulta/verifica la transacción en la pasarela
(referencia, monto y moneda) antes de tocar stock, entrega o estado.

**Conexión con la pasarela real (sandbox):** el adaptador HTTP del backend implementa el
contrato de la pasarela:
- **Tokenización (navegador, llave pública):** `GET /api/v1/gateway/config` entrega
  `{ tokenizeUrl, publicKey }`; el navegador llama `POST /tokens/cards` con `exp_year` en dos
  dígitos y recibe `{ id, brand, last_four }`. El backend no implementa esta llamada.
- `GET /transactions?reference=…` (llave privada) → **reintento idempotente**: si ya existe una
  transacción con nuestra referencia se reconcilia esa en vez de volver a cobrar.
- `GET /merchants/{public_key}` → `acceptance_token` (nuevo en cada cobro: el token es de un solo uso).
- `POST /transactions` (llave privada) con la firma de integridad como string y
  `payment_method: { type: CARD, token, installments }` (cuotas elegidas, 1–36, por defecto 1)
  → transacción.
- Poll `GET /transactions/{id}` si queda `PENDING` hasta estado terminal (hasta 10 consultas).
- Anulación (`POST /transactions/{id}/void`, llave privada), timeout + 3 reintentos con backoff.
- **Webhooks** verificados con checksum HMAC-SHA256 de `X-Event-Id` + `X-Event-Timestamp`
  usando el *events secret* (comparación en tiempo constante) con payload
  `data.transaction.{id, reference, status}`.

El modelo de ambientes es el de la pasarela: **una URL base `/v1` y cuatro llaves por
ambiente**. Sandbox: `pub_test_…`, `prv_test_…`, `test_integrity_…`, `test_events_…`; producción:
`pub_prod_…`, `prv_prod_…`, `prod_integrity_…`, `prod_events_…`. Cambiar de ambiente es cambiar
esos 5 valores en `.env` (o en los parámetros SSM/CloudFormation en prod):

| Variable | Qué poner |
|----------|-----------|
| `PAYMENT_GATEWAY_BASE_URL` | URL base `/v1` del API del ambiente (sandbox o producción) |
| `PAYMENT_GATEWAY_PUBLIC_KEY` | Llave pública del ambiente (`pub_test_…` / `pub_prod_…`); se entrega al navegador en `/gateway/config` para tokenizar |
| `PAYMENT_GATEWAY_PRIVATE_KEY` | Llave privada del ambiente (`prv_test_…` / `prv_prod_…`) |
| `PAYMENT_GATEWAY_INTEGRITY_SECRET` | Secreto de integridad (`test_integrity_…` / `prod_integrity_…`) |
| `PAYMENT_GATEWAY_EVENTS_SECRET` | Secreto de eventos (`test_events_…` / `prod_events_…`) |

En la pasarela configura el webhook hacia
`https://d2eas2vsf1616z.cloudfront.net/api/v1/webhooks/payment-gateway` para los eventos de
transacción. No hay pasarela simulada: Docker Compose exige estas 5 variables en `.env`.

**Logs y métricas:** `payments_total{status}`, `payment_gateway_duration_seconds`,
`payment_gateway_errors_total`, `http_request_duration_seconds`, `stock_conflicts_total`,
`idempotency_replays_total`; campos enmascarados (`email`, `phone`, `card`, `card.*`,
`authorization`, `x-origin-verify`, `x-event-checksum`, `*secret*`, `*key*`). Alarmas: 5xx, CPU
ECS, instancia ASG, créditos de CPU t3.

---

## 10. Limitaciones y trabajo futuro

- Un solo entorno `prod` y una sola instancia (sin alta disponibilidad); escalar exigiría ALB/NLB
  y `awsvpc`.
- Sin WAF ni GuardDuty por costo (se mitiga con SG + verificación de origen + throttler + Helmet);
  añadirlos si el tráfico o el cumplimiento lo requieren.
- La tokenización se hace directamente desde el navegador contra la pasarela (CORS abierto en el
  sandbox; verificar la allowlist de orígenes en producción real). El backend solo maneja el
  token: el alcance PCI se reduce a no almacenar ni procesar PAN/CVC.
- La reserva de stock es al aprobar el pago (no al crear la transacción); un pico de demanda puede
  producir `VOIDED` compensados.
- Reembolsos automáticos, conciliación programada (cron), reintentos de webhooks y multi-bodega
  quedan como trabajo futuro.
- El origen viaja por HTTP:80; volver a TLS solo requiere cambiar
  `origin_protocol_policy`, el puerto y Caddy, más un dominio para ACME.
- Rotar `origin_secret` requiere actualizar el parámetro y redesplegar la distribución.

---

## 11. Estructura del repositorio

```
├── .github/workflows/        CI/CD, CodeQL, Dependabot, plantilla de PR, CODEOWNERS
├── docs/
│   ├── SPEC.md               Especificación as-built (v5.0)
│   ├── adr/                  Decisiones de arquitectura (ADR-001 … ADR-008)
│   ├── openapi.json          Contrato OpenAPI 3.0.3
│   └── postman/              Colección Postman
├── frontend/                 React 19 + Vite + Redux Toolkit + Tailwind + Jest
├── backend/                  NestJS 11 + Prisma + neverthrow + Jest
├── e2e/                      Playwright (3 motores + perfiles móviles)
├── infra/                    CloudFormation (cloudformation/) · Terraform legado (modules/, envs/)
├── docker-compose.yml        Postgres + backend (sandbox real vía .env) + frontend
└── README.md
```
