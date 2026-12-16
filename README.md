# Checkout Platform

Tienda con **landing page**, catálogo con tabs (Inicio / Productos), **carrito multi-producto** y
checkout con tarjeta mediante un **modal con stepper de 3 pasos** (Contacto → Entrega → Resumen y
pago), donde el pago se completa en el **widget oficial de la pasarela** (iframe): la tarjeta
nunca pasa por nuestra UI ni por nuestro backend. Pasarela en modo **sandbox** (sin dinero real). Monorepo con
**React 19 + Vite** (frontend), **NestJS 11** (backend hexagonal + Railway Oriented Programming) e
**infraestructura Terraform** en AWS (CloudFront + S3 + EC2 `t3.micro` con ECS en modo host + Caddy).

> Nomenclatura: el repositorio y el código no usan el nombre de la pasarela; se usan términos
> como `PaymentGateway` / `payment-gateway`.

---

## 1. Descripción, alcance y decisiones

**Flujo de negocio:**

```
Landing (/) ──► Productos (/products) ──► Carrito (drawer) ──► Modal checkout (stepper 3 pasos)
                                                                    ① Contacto → ② Entrega → ③ Resumen y pago (abre el widget de la pasarela)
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
4. **CheckoutModal con stepper de 3 pasos:**
   - **① Contacto:** correo, nombre completo, teléfono (opcional).
   - **② Entrega:** dirección, ciudad, departamento, código postal, indicaciones.
   - **③ Resumen y pago:** productos, cargo base, envío y total + botón "Pagar". Al pulsarlo se
     crea la transacción `PENDING` y se abre el **widget de la pasarela** (iframe) donde el usuario
     ingresa la tarjeta y completa el pago; al volver, el backend verifica la transacción en la
     pasarela y aplica el resultado.
   - Cada paso valida antes de "Continuar"; "Atrás" conserva lo escrito; el stepper marca ✓ en
     los pasos completados y `aria-current="step"` en el actual.
   - Mientras se confirma el pago se muestra un **backdrop bloqueante** con reintento idempotente
     (si el usuario cierra el widget sin pagar o la pasarela falla).
5. **Resultado (`/checkout/result`):** aprobado, rechazado, error, anulado o pendiente, con número
   de transacción, productos, total y datos de entrega; botón "Volver a la tienda".

**Secuencia al pulsar "Pagar":**

1. `POST /api/v1/transactions` con las líneas del carrito → transacción `PENDING` + referencia
   (`CHK-AAAAMMDD-NNNNNN`) **+ configuración firmada del widget** (`scriptUrl`, `publicKey`,
   `currency`, `amountInCents`, `reference`, `signatureIntegrity` calculada en el servidor).
2. El frontend abre el **widget de la pasarela** (`WidgetCheckout`): el usuario elige método de
   pago y escribe la tarjeta **dentro del iframe de la pasarela** (nuestro código no ve el PAN).
3. El widget devuelve el id de la transacción de la pasarela → `POST /api/v1/transactions/{id}/confirm`:
   el backend **consulta la transacción en la pasarela y verifica** referencia, monto y moneda
   (nunca confía en el navegador) y aplica `APPROVED` (descuenta stock de **todas** las líneas y
   asigna entrega de forma atómica), `DECLINED`, `ERROR`, `VOIDED` (compensación si falta stock)
   o deja `PENDING` para conciliar por webhook.

**Incluye:** landing, catálogo con stock, carrito multi-producto, checkout guiado en 3 pasos,
captura de tarjeta validada, resumen de cargos, pago, actualización atómica de stock, entrega y
recuperación tras refresh.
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
| Pagos | Widget de la pasarela (iframe) + verificación server-side y webhooks (`PaymentGatewayPort`) |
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
  U[Usuario] -->|HTTPS TLS 1.2+| CF["CloudFront (dxxxx.cloudfront.net)<br/>Response Headers Policy OWASP"]
  CF -->|"/* (OAC, caché)"| S3["S3 privado<br/>SPA React"]
  CF -->|"/api/* (http-only:80)<br/>X-Origin-Verify"| EIP["IP elástica"]
  EIP --> EC2
  subgraph EC2["EC2 t3.micro (ASG 1/1, subred pública)"]
    CADDY["Caddy :80<br/>403 sin X-Origin-Verify<br/>access log JSON"] -->|reverse_proxy 127.0.0.1:3000| API["Contenedor NestJS<br/>ECS networkMode host"]
  end
  API -->|"TLS (sslmode=require)"| PG["PostgreSQL<br/>Prisma Postgres"]
  API -->|"HTTPS + firma SHA-256"| GW["Pasarela de pagos<br/>sandbox"]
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
  participant W as Widget de la pasarela (iframe)
  participant GW as API de la pasarela

  U->>SPA: Contacto (1) y Entrega (2) en el modal
  U->>SPA: Paso 3: pulsa "Pagar"
  SPA->>CF: POST /api/v1/transactions (Idempotency-Key, items, contacto, entrega)
  CF->>API: + X-Origin-Verify
  API->>DB: ¿Idempotency-Key existe? (requestHash)
  API->>DB: Recalcula cargos y crea Transaction PENDING + Delivery
  API-->>SPA: 201 (PENDING, reference, totales, widget: scriptUrl/publicKey/monto/firma)
  SPA->>W: Abre WidgetCheckout({ currency, amountInCents, reference, publicKey, signature })
  U->>W: Elige método y escribe la tarjeta (PAN/CVC solo dentro del iframe)
  W->>GW: Tokeniza y crea/cobra la transacción (firma de integridad verificada por la pasarela)
  W-->>SPA: callback con transaction.id y status (informativo)
  SPA->>CF: POST /api/v1/transactions/{id}/confirm { gatewayTransactionId }
  CF->>API: + X-Origin-Verify
  API->>GW: GET /transactions/{gatewayId} (Bearer pública; fallback privada)
  API->>API: Verifica reference + amount_in_cents + currency contra nuestra transacción
  alt APPROVED y hay stock
    API->>DB: $transaction: UPDATE stock condicional por línea + APPROVED + Delivery ASSIGNED + StockMovement
    API-->>SPA: 200 APPROVED
  else APPROVED sin stock
    API->>GW: void (compensación)
    API->>DB: VOIDED
    API-->>SPA: 200 VOIDED
  else DECLINED / ERROR / VOIDED
    API->>DB: estado final (sin tocar stock)
    API-->>SPA: 200 DECLINED / ERROR / VOIDED
  else PENDING en la pasarela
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

- **Carrito multi-producto:** `Transaction` ya no apunta a un solo producto; sus líneas viven en
  `TransactionItem` (nombre y precio congelados al crear la transacción). Los totales
  (`productAmountCents`, cargos y `totalCents`) se recalculan siempre en el servidor a partir de
  las líneas.
- Importes en **centavos** (`BigInt` en Prisma, `number` en dominio/JSON). Moneda `COP`.
- Restricciones `CHECK` (`priceCents > 0`, `stock >= 0`, `quantity > 0`, `totalCents > 0`) en la
  migración SQL inicial (`backend/prisma/migrations/20261215000000_init/migration.sql`).
- Nunca se almacenan PAN, CVC ni fecha de vencimiento; solo `cardBrand` y `cardLast4` que devuelve
  la pasarela.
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
| POST | `/transactions/{id}/confirm` | Verifica en la pasarela el pago hecho en el widget (`{ gatewayTransactionId }`) y aplica stock/entrega/estado | 200 | 400, 404, 409, 502 |
| GET | `/transactions/{id}/delivery` | Entrega asignada | 200 | 400, 404 |
| POST | `/webhooks/payment-gateway` | Eventos de la pasarela (firma HMAC-SHA256) | 200 | 401 |
| GET | `/health/liveness`, `/health/readiness` | Salud para ECS y smoke tests | 200 | 503 |
| GET | `/metrics` | Métricas Prometheus (solo loopback, fuera de `/api/v1`) | 200 | 403 |
| GET | `/docs` | Swagger UI (solo con `ENABLE_DOCS=true`) | 200 | — |

- Contrato OpenAPI: [`docs/openapi.json`](docs/openapi.json) (exportable desde Swagger UI).
- Colección Postman: [`docs/postman/checkout.postman_collection.json`](docs/postman/checkout.postman_collection.json).
- Cabeceras: `Idempotency-Key` (obligatoria en la creación), `X-Request-Id` (se reutiliza o
  genera y se devuelve), `X-Origin-Verify` (la añade CloudFront; Caddy y NestJS la exigen).
- La respuesta de `POST /transactions` y `GET /transactions/{id}` (mientras está `PENDING`)
  incluye `widget: { scriptUrl, publicKey, currency, amountInCents, reference, signatureIntegrity }`.
  La firma es `SHA-256(reference + amountInCents + currency + integritySecret)` y se calcula
  **siempre en el backend**; los secretos nunca llegan al navegador.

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

### Validaciones de negocio implementadas

| Escenario | Comportamiento |
|-----------|----------------|
| Stock insuficiente de cualquier línea al crear | 409 `OUT_OF_STOCK` con el producto afectado; no se crea transacción |
| Carrito vacío, producto repetido o cantidad fuera de 1–10 | 400 `VALIDATION_FAILED` |
| El cliente envía un precio (`totalCents`, `unitPriceCents`, `lineTotalCents`) | Se acepta en el DTO y **se ignora**; el servidor recalcula desde la BD |
| El orden de los ítems cambia | El `requestHash` ordena por `productId`; la misma `Idempotency-Key` sigue siendo válida |
| Reintento por timeout con la misma `Idempotency-Key` y cuerpo | Devuelve la misma transacción (200) sin duplicar |
| Misma clave con otro cuerpo | 409 `IDEMPOTENCY_KEY_REUSED` (`requestHash` distinto) |
| Confirmar una transacción ya procesada | 409 `ALREADY_PROCESSED` sin volver a consultar la pasarela |
| Pasarela caída / timeout al confirmar | La transacción queda `PENDING`; 3 reintentos con backoff en el adaptador; 502 `GATEWAY_UNAVAILABLE` |
| La pasarela reporta otra referencia/monto/moneda | 409 `GATEWAY_TRANSACTION_MISMATCH`; no se toca stock |
| Tarjeta rechazada | `DECLINED`, sin cambios en stock ni entrega |
| Aprobado pero sin stock en alguna línea entre pasos | Se revierte el descuento de las líneas anteriores → `void` en pasarela → `VOIDED` (compensación) |
| Descuento de stock | `UPDATE ... WHERE id = ? AND stock >= ?` por cada línea, todas dentro de una misma transacción Prisma (todo o nada), solo tras confirmar `APPROVED` con la pasarela |
| Firma de webhook inválida | 401 `INVALID_WEBHOOK_SIGNATURE` |
| Correo / dirección inválidos | 400 `VALIDATION_FAILED` con detalle por campo |
| Ráfagas | `@nestjs/throttler` por IP real (`trust proxy`): 120/min general, 20/min creación, 20/min confirmación |

---

## 5. Ejecución local

Requisitos: Node 24 (`.nvmrc`), npm, Docker + Docker Compose.

```bash
# 1) Todo con Docker Compose (Postgres + backend + frontend Vite) contra la pasarela real de sandbox
cp .env.example .env    # rellena las 2 URLs (API /v1 y widget.js) y las 4 llaves del sandbox (6 valores)
docker compose up --build
# SPA:  http://localhost:8080
# API:  http://localhost:3000/api/v1  (Swagger en http://localhost:3000/docs)
# El frontend recibe del backend la config firmada del widget (no hay variables VITE_ de pasarela).
# El paso 3 del modal abre el widget oficial de la pasarela para ingresar la tarjeta.

# 2) O por partes
cd backend
cp ../.env.example .env             # ajusta DATABASE_URL a tu PostgreSQL local
npm ci
npx prisma generate
npx prisma migrate deploy           # crea tablas, índices y CHECKs
npx prisma db seed                  # 4 productos dummy (sin endpoint POST /products)
npm run start:dev                   # API en http://localhost:3000

cd ../frontend
npm ci
npm run dev                         # SPA en http://localhost:5173 (proxy /api → :3000)
```

- El frontend llama a `/api/v1` por ruta relativa (mismo origen; sin CORS).
- El frontend no guarda URL, llave pública ni datos de tarjeta: recibe del backend la config
  firmada del widget (`widget` en la transacción) y abre el iframe de la pasarela.
- Sin `ORIGIN_VERIFY_ENABLED=true` en local; en producción es obligatorio (el arranque falla si
  se intenta desactivar con `NODE_ENV=production`).

---

## 6. Pruebas y cobertura

```bash
cd backend  && npm run test:coverage   # Jest + Supertest + Prisma mock + Testcontainers (opcional)
cd frontend && npm run test:coverage   # Jest + React Testing Library
cd backend  && RUN_DB_TESTS=1 npx jest test/db.integration.spec.ts --coverage=false
cd backend  && npm run test:arch       # dependency-cruiser (reglas hexagonales)
cd e2e      && npm ci && npx playwright install --with-deps && npm test
```

Los umbrales globales de cobertura (**≥ 80 %** en líneas, ramas, funciones y sentencias) están en
`backend/jest.config.cjs` y `frontend/jest.config.cjs` y **bloquean el merge**.

| Fecha | Frontend (líneas / ramas) | Backend (líneas / ramas) | Unitarias OK | E2E OK |
|-------|---------------------------|--------------------------|--------------|--------|
| 2026-12-16 | 98.24 % / 95.34 % | 99.41 % / 86.25 % | 129 front + 237 back | Pendiente de ejecutar contra `prod` (requiere despliegue) |

**Qué se prueba:**

- **Frontend:** modelos, formato de moneda y cálculo estimado de cargos, adaptadores HTTP
  (fetch, ProblemDetail, red, `X-Request-Id`), adaptador del widget de pago (carga única del
  script, callback, cancelación, errores),
  `localStorage` con fallback, slices y thunks (`cart`, `checkout`, idempotencia,
  reintentos, recuperación, persistencia sin datos de tarjeta), `Stepper`, landing, catálogo,
  drawer del carrito (cantidades, stock, Escape, estado vacío), `CheckoutModal` (validación de
  cada paso, "Atrás" conserva datos, marca en vivo, resumen, error inline, error de pasarela con
  reintento, reanudación tras refresh), resultado por estado y `CheckoutRecovery`.
- **Backend:** dominio puro (cargos, máquina de estados, validaciones, firma de integridad del
  widget), casos de uso ROP (stock, idempotencia, confirmación verificada contra la pasarela,
  compensación, webhook), guard de origen, configuración zod, filtro global RFC 9457, adaptador de
  pasarela (consulta GET con fallback de llave pública a privada, timeout, reintentos,
  non-retryable), repositorios Prisma
  (incluido descuento condicional) y **24 pruebas HTTP de integración** con `AppModule` real,
  guards, throttler, Helmet, ProblemDetail, Swagger y `/metrics`.
- **PostgreSQL real (Testcontainers):** 20 compras simultáneas sobre stock 5 → exactamente 5
  aprobadas y stock final 0; compra multi-producto atómica (5 intentos con stock A=3, B=2 →
  exactamente 2 aprobados, sin descuadre); los `CHECK` impiden stock negativo y precio 0.
- **E2E (Playwright, bonus):** flujo completo (landing → productos → carrito → modal de 3 pasos →
  resultado) en Chromium, Firefox, WebKit, iPhone SE y Pixel 7, con recarga en el resultado,
  validación paso a paso y verificación de que no hay desbordamiento horizontal.

---

## 7. CI/CD (GitHub Actions) y secretos

| Workflow | Disparador | Pasos |
|----------|------------|-------|
| `ci-frontend.yml` | PR `frontend/**` | `npm ci` → ESLint → Prettier → Stylelint → `tsc` → Jest con cobertura → `npm audit --audit-level=high` → build |
| `ci-backend.yml` | PR `backend/**` | `npm ci` → Prisma generate/validate → ESLint → Prettier → `tsc` → Jest cobertura → Testcontainers → dependency-cruiser → `npm audit` → build → Docker + Trivy |
| `ci-infra.yml` | PR `infra/**` | `terraform fmt -check` → `init` → `validate` → `tflint` → `checkov` → `plan` (si hay rol OIDC) |
| `codeql.yml` | PR / push `master` / semanal | CodeQL `javascript-typescript` |
| `cd-backend.yml` | push `master` (`backend/**`) o manual | Build → push ECR (SHA inmutable) → **tarea ECS de migración** (`prisma migrate deploy`) → nueva definición de tarea → `update-service` + `wait services-stable` → smoke test readiness |
| `cd-frontend.yml` | push `master` (`frontend/**`) o manual | Build → `s3 sync` (assets `immutable`, `index.html` `no-cache`) → invalidación CloudFront → verificación de cabeceras |
| `cd-infra.yml` | `workflow_dispatch` (entorno `prod` con aprobación) | `terraform init/plan/apply` desde plan guardado; `destroy` solo escribiendo `DESTROY` |
| `ci-e2e.yml` | tras `cd-frontend` o manual | Playwright en 3 motores + perfiles móviles contra `prod`; reporte como artefacto |

**Reglas:** AWS por **OIDC** (sin llaves de larga duración); acciones de terceros fijadas por SHA;
permisos mínimos por job (`contents: read` por defecto); un solo entorno de GitHub (`prod`);
`concurrency` por rama; Dependabot para npm, Actions, Docker y Terraform; `master` protegida con
CI, revisión, historial lineal y sin push directo; commits validados con commitlint
(`commitlint.config.cjs`).

**Variables de repositorio (no secretas):** `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`,
`ECS_CLUSTER`, `ECS_SERVICE`, `TASK_FAMILY`, `MIGRATION_FAMILY`, `SPA_BUCKET`,
`CLOUDFRONT_DISTRIBUTION_ID`, `APP_URL`, `TF_STATE_BUCKET`.

**Secrets de GitHub (solo para `cd-infra`, nunca se usan en código):** `TF_VAR_DATABASE_URL`,
`TF_VAR_GATEWAY_PRIVATE_KEY`, `TF_VAR_GATEWAY_INTEGRITY_SECRET`,
`TF_VAR_GATEWAY_EVENTS_SECRET`, `TF_VAR_ORIGIN_SECRET`.

**Parámetros en AWS SSM Parameter Store** (`/checkout/prod/…`, los secretos como `SecureString`
cifrados con `alias/aws/ssm`; los lee el agente de ECS al iniciar la tarea):

| Parámetro | Tipo | Uso |
|-----------|------|-----|
| `/checkout/prod/database-url` | SecureString | `DATABASE_URL` (con `sslmode=require`) |
| `/checkout/prod/gateway/private-key` | SecureString | Llave privada de la pasarela |
| `/checkout/prod/gateway/integrity-secret` | SecureString | Firma de integridad SHA-256 |
| `/checkout/prod/gateway/events-secret` | SecureString | Verificación HMAC de webhooks |
| `/checkout/prod/origin-secret` | SecureString | Header `X-Origin-Verify` (32+ bytes aleatorios) |
| `/checkout/prod/gateway/public-key` | String | Llave pública del ambiente; el backend la entrega en runtime en la respuesta de la transacción (no se inyecta en el build del frontend) |
| `/checkout/prod/gateway/base-url` | String | URL base `/v1` de la pasarela sandbox |
| `/checkout/prod/gateway/widget-url` | String | URL del script `widget.js` de la pasarela |

---

## 8. Despliegue

```bash
# Estado remoto (una vez): bucket S3 versionado y cifrado
aws s3 mb s3://<TF_STATE_BUCKET> --region us-east-1
aws s3api put-bucket-versioning --bucket <TF_STATE_BUCKET> --versioning-configuration Status=Enabled

cd infra/envs/prod
terraform init -backend-config="bucket=<TF_STATE_BUCKET>" -backend-config="key=prod/terraform.tfstate" -backend-config="region=us-east-1"
export TF_VAR_database_url="postgresql://…?sslmode=require"
export TF_VAR_origin_secret="$(openssl rand -hex 32)"
export TF_VAR_gateway_private_key="…" TF_VAR_gateway_integrity_secret="…" TF_VAR_gateway_events_secret="…"
terraform plan -out=tfplan && terraform apply tfplan
```

- Salidas: `cloudfront_url`, `api_url`, `cloudfront_distribution_id`, `backend_eip`, `ecr_repository_url`,
  `github_deploy_role_arn`, etc.
- Tras el primer `apply`, carga las variables de repositorio de GitHub y haz push a `master` para
  que `cd-backend` publique la primera imagen y `cd-frontend` publique la SPA.
- **URLs de la prueba** (rellenar tras el despliegue):
  - SPA: `https://<distribution>.cloudfront.net/`
  - API: `https://<distribution>.cloudfront.net/api/v1`
  - Mozilla Observatory: _pendiente de ejecutar sobre la URL desplegada_ (objetivo A/A+).
- **Cierre:** `terraform destroy` en `infra/envs/prod` (o `cd-infra` con `confirm_destroy=DESTROY`)
  y liberar la EIP.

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

## 9. Seguridad (OWASP Top 10 2025, HTTPS, cabeceras y tokenización)

Resumen de controles:

| Categoría | Controles clave |
|-----------|-----------------|
| A01 Broken Access Control | Guard de origen en Caddy + NestJS; SG solo desde prefijo de CloudFront; `/metrics` solo loopback; `/docs` off en prod; sin endpoints de administración; UUID v4 no enumerables |
| A02 Security Misconfiguration | Config zod al arranque (falla si falta algo); Helmet; cabeceras en CloudFront; contenedor non-root `1001:1001`, rootfs read-only, `initProcessEnabled`, IMDSv2; S3 público bloqueado; errores 500 genéricos |
| A03 Supply Chain | lockfiles, `npm audit` en CI, Dependabot, Actions por SHA, CodeQL, Trivy, ECR inmutable con escaneo, `node:24-alpine` |
| A04 Cryptographic Failures | TLS 1.2+ en CloudFront y PostgreSQL (`sslmode=require`); secretos `SecureString` + KMS; firma SHA-256 de integridad; HMAC-SHA256 de webhooks con `timingSafeEqual`; nunca PAN/CVC |
| A05 Injection | Prisma parametrizado; `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`, `transform`); class-validator + reglas de dominio; CSP; sin `dangerouslySetInnerHTML`; Zod en frontend; body limitado a 16 kb |
| A06 Insecure Design | ROP; importes recalculados en servidor; idempotencia con `requestHash`; máquina de estados; stock condicional atómico + compensación `VOIDED`; throttler con `trust proxy` |
| A07 Authentication Failures | Sin cuentas de usuario en el alcance; infraestructura por OIDC y SSM Session Manager; throttling estricto en creación y pago |
| A08 Integrity Failures | Firma de webhook e integridad; imágenes inmutables; deploy solo desde `master` con CI + revisión |
| A09 Logging & Alerting | pino JSON con `X-Request-Id` y redacción de PII/tokens/secretos; Caddy access log JSON; retención 30 días; métricas Prometheus; alarmas 5xx/CPU/créditos/instancia; SNS |
| A10 Exceptional Conditions | Filtro global 500 sin detalles; timeouts + 3 reintentos con backoff; `.orElse` en compensación; `orElse`/ROP corta en el primer error |

**Cabeceras (CloudFront Response Headers Policy + Helmet):** `Strict-Transport-Security`
(`max-age=63072000; includeSubDomains; preload`), `Content-Security-Policy` restrictiva,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
strict-origin-when-cross-origin`, `Permissions-Policy` mínima, `Cross-Origin-Opener-Policy:
same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-XSS-Protection: 0`; se elimina
`Server`/`X-Powered-By`.

**Pago con el widget de la pasarela (PCI):** el PAN/CVC se escriben **dentro del iframe del
widget** de la pasarela; ni nuestra UI ni nuestro backend los ven, registran o persisten. El
backend solo entrega la configuración pública firmada (`scriptUrl`, `publicKey`, `currency`,
`amountInCents`, `reference`, `signatureIntegrity`) y la firma de integridad
`SHA-256(reference + amountInCents + currency + integritySecret)` se calcula **siempre en el
servidor** (el secreto nunca llega al navegador). Al cerrarse el widget, el frontend envía solo
el id de la transacción de la pasarela a `POST /api/v1/transactions/{id}/confirm`; el backend
**consulta la pasarela y verifica** referencia, monto y moneda antes de tocar stock, entrega o
estado (el estado que reporta el navegador no se usa para decidir).

**Conexión con la pasarela real (sandbox):** el adaptador HTTP del backend implementa el
contrato de la pasarela: consulta de transacción (`GET /transactions/{id}` con
`Authorization: Bearer` de la llave pública y reintento con la privada si responde 401/403),
anulación (`POST /transactions/{id}/void`), timeout + 3 reintentos con backoff, y **webhooks
verificados con checksum HMAC-SHA256 de `X-Event-Id` + `X-Event-Timestamp`** usando el
*events secret* (comparación en tiempo constante) con payload `data.transaction.{id, reference,
status}`.

El modelo de ambientes es el de la pasarela: **dos URLs (API y widget) y cuatro llaves por
ambiente**. Sandbox: `pub_test_…`, `prv_test_…`, `test_integrity_…`, `test_events_…`; producción:
`pub_prod_…`, `prv_prod_…`, `prod_integrity_…`, `prod_events_…`. Cambiar de ambiente es cambiar
esos 6 valores en `.env` (o en SSM/Terraform en prod):

| Variable | Qué poner |
|----------|-----------|
| `PAYMENT_GATEWAY_BASE_URL` | URL base `/v1` del API del ambiente (sandbox o producción) |
| `PAYMENT_GATEWAY_WIDGET_URL` | URL del script `widget.js` del ambiente |
| `PAYMENT_GATEWAY_PUBLIC_KEY` | Llave pública del ambiente (`pub_test_…` / `pub_prod_…`) |
| `PAYMENT_GATEWAY_PRIVATE_KEY` | Llave privada del ambiente (`prv_test_…` / `prv_prod_…`) |
| `PAYMENT_GATEWAY_INTEGRITY_SECRET` | Secreto de integridad (`test_integrity_…` / `prod_integrity_…`) |
| `PAYMENT_GATEWAY_EVENTS_SECRET` | Secreto de eventos (`test_events_…` / `prod_events_…`) |

En la pasarela configura el webhook hacia
`https://<distribution>.cloudfront.net/api/v1/webhooks/payment-gateway` para los eventos de
transacción. No hay pasarela simulada: Docker Compose exige estas 6 variables en `.env`.

**Logs y métricas:** `payments_total{status}`, `payment_gateway_duration_seconds`,
`payment_gateway_errors_total`, `http_request_duration_seconds`, `stock_conflicts_total`,
`idempotency_replays_total`; campos enmascarados (`email`, `phone`, `authorization`, `x-origin-verify`, `x-event-checksum`, `*secret*`, `*key*`). Alarmas: 5xx, CPU ECS, instancia ASG, créditos de CPU t3.

---

## 10. Limitaciones y trabajo futuro

- Un solo entorno `prod` y una sola instancia (sin alta disponibilidad); escalar exigiría ALB/NLB
  y `awsvpc`.
- Sin WAF ni GuardDuty por costo (se mitiga con SG + verificación de origen + throttler + Helmet);
  añadirlos si el tráfico o el cumplimiento lo requieren.
- La pasarela real debe confirmar la especificación vigente de firma de integridad y webhooks; el
  adaptador HTTP está listo con placeholders y pruebas de vectores conocidos.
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
│   ├── openapi.json          Contrato OpenAPI 3.0.3
│   └── postman/              Colección Postman
├── frontend/                 React 19 + Vite + Redux Toolkit + Tailwind + Jest
├── backend/                  NestJS 11 + Prisma + neverthrow + Jest
├── e2e/                      Playwright (3 motores + perfiles móviles)
├── infra/                    Terraform: modules/* y envs/prod
├── docker-compose.yml        Postgres + backend (sandbox real vía .env) + frontend
└── README.md
```
