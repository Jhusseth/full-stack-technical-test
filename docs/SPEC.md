# SPEC.md — Checkout con tarjeta (FullStack Test)

> **Nota (v5.0):** este documento describe la versión anterior basada en el widget/iframe.
> El estado vigente del repositorio es el **pago directo con tarjeta con tokenización en el
> navegador**: captura y validación en nuestra UI, tokenización directa contra la pasarela con la
> llave pública (`GET /api/v1/gateway/config`), `POST /api/v1/transactions/{id}/pay` con
> `{ cardToken }` y resumen en backdrop. Consulta [`README.md`](../README.md) y
> [`docs/adr/ADR-007-direct-card-api.md`](adr/ADR-007-direct-card-api.md) como fuente de verdad.

> Versión: 4.0 · Estado: **as-built** — describe lo que realmente está implementado en el repositorio
> Base: enunciado "FullStack Development Test" (rev. 9/Oct/2025)
> Entorno único: `prod` (sandbox de la pasarela, sin dinero real)
> Documentos relacionados: [`README.md`](../README.md) (guía de uso y resultados) y [`docs/adr/`](adr/) (decisiones)

### Changelog v3.1 → v4.0

| Cambio | Antes (v3.1) | Ahora (v4.0) |
|--------|--------------|--------------|
| Flujo | 5 pantallas, producto único, modal de tarjeta propio | Landing + catálogo + **carrito multi-producto** + modal con **stepper de 3 pasos** + **widget de la pasarela (iframe)** + página de resultado |
| Captura de tarjeta | Validación Luhn/marca/vencimiento en nuestra UI; `TokenizationPort`; `POST /transactions/{id}/payments` con `cardToken` | La tarjeta se escribe **dentro del widget** de la pasarela; el backend recibe solo `gatewayTransactionId` en `POST /transactions/{id}/confirm` |
| Datos | `Transaction.productId` + `quantity` | Modelo `TransactionItem` (líneas); importes recalculados en servidor desde las líneas |
| Origen de CloudFront | HTTPS:443 con dominio propio, Caddy + ACME | **HTTP:80** contra la IP elástica, sin dominio ni ACME (ADR-004) |
| Config del frontend | Llave pública de tokenización inyectada en el build (`VITE_*`) | La config firmada del widget llega en **runtime** en la respuesta de la transacción; no hay `VITE_` de pasarela |
| Webhooks | "valida firma" | Checksum **HMAC-SHA256 de `X-Event-Id` + `X-Event-Timestamp`** con el *events secret* |
| Plan de fases (§12) | Plan a ejecutar | Tabla de **estado real** (hecho / pendiente) |

---

## 0. Cumplimiento del enunciado y decisiones de costo

| Requisito del enunciado | Cómo se cumple |
|-------------------------|----------------|
| SPA en ReactJS o VueJS, sin otros frameworks | React 19 + Vite 6 + TypeScript (`strict`) |
| Mobile-first y responsiva (ref. iPhone SE 2020, 1334 × 750) | Tailwind (flexbox y grid). Pruebas en 375 × 667 y 1334 × 750; E2E con perfiles iPhone SE y Pixel 7 |
| Redux o Vuex obligatorio, alineado a Flux | Redux Toolkit (`catalog`, `cart`, `checkout`, `transaction`) + `redux-persist` |
| Datos de la transacción en estado o localStorage, de forma segura | Persistencia en localStorage (`checkout.v2`) solo de `cart.items` y de campos no sensibles de `checkout`; **nunca** datos de tarjeta ni el objeto `transaction` |
| Backend en JavaScript/TypeScript con Nest.js, Grape o Sinatra | NestJS 11 + TypeScript sobre Express 5 |
| Lógica fuera de controladores, hexagonal, ports & adapters | Capas `domain`, `application`, `infrastructure`, `presentation` por módulo |
| Railway Oriented Programming en casos de uso | `neverthrow` (`ResultAsync`); errores como unión discriminada `DomainError` |
| PostgreSQL o DynamoDB, modelo en README | PostgreSQL en Prisma Postgres (plan gratuito, `sslmode=require`) |
| ORM y serialización libres | Prisma ORM 6, class-validator/class-transformer (DTOs) y zod (configuración de entorno) |
| Base sembrada con productos dummy, sin endpoint de creación | `backend/prisma/seed.ts` (4 productos). No existe `POST /products` |
| Pruebas unitarias con Jest en frontend y backend, cobertura > 80 % | Jest en ambos, umbral global de 80 % en las cuatro métricas (bloquea el merge) |
| Publicar en cloud, AWS recomendado | CloudFront + S3 privado con OAC (frontend), CloudFront + EC2 `t3.micro` con ECS `networkMode: host` + Caddy (API) |
| Repo público en GitHub, sin el nombre de la pasarela | Se usan `PaymentGateway` / `payment-gateway` / `PAYMENT_GATEWAY_*` |
| Llaves sandbox sin exponer | AWS Systems Manager Parameter Store (`SecureString`, KMS `alias/aws/ssm`) + variables de GitHub solo para `cd-infra` |
| Flujo de negocio | Sección 2 (landing, catálogo, carrito, stepper, widget, resultado) |
| OWASP, HTTPS y cabeceras (bonus) | Sección 6.8 y ADR-005 |
| CSS con flexbox o grid (bonus) | Sección 5.5 |
| Pruebas en varios navegadores (bonus) | Playwright en Chromium, Firefox, WebKit + iPhone SE y Pixel 7 |

### Decisiones de costo, seguridad y alcance

| Decisión | Motivo |
|----------|--------|
| **Un solo entorno (`prod`)** | El enunciado no pide entornos separados. Dos entornos duplicarían el costo |
| **Sin ALB** | Cuesta ~$10–11 en 2 semanas sin aportar nada que CloudFront y Caddy no den |
| **Sin WAF** | ~$5 al mes por ACL más reglas. Se sustituye por `@nestjs/throttler`, validación estricta y Caddy |
| **Sin Secrets Manager** | $0.40 por secreto al mes. **Parameter Store SecureString** (nivel estándar) es gratuito y cifra con KMS |
| **Sin NAT Gateway** | ~$15 en 2 semanas. La instancia va en subred pública con IP elástica |
| **Sin RDS** | PostgreSQL gratuito en Prisma Postgres |
| **Origen HTTP:80 (ADR-004)** | CloudFront no valida certificados para IPs; HTTPS en el origen obligaría a dominio propio y ACME. Se acepta HTTP en el tramo CloudFront → EC2 con verificación de origen en dos capas (SG + `X-Origin-Verify`) |
| **CloudFront con dominio predeterminado** (`dxxxx.cloudfront.net`) | Evita dominio y certificado propios |
| **Frontend y API en el mismo origen** (`/` y `/api`) | Elimina CORS y simplifica la seguridad |
| **Pago en el widget de la pasarela (iframe)** | El PAN/CVC nunca pasa por nuestra UI ni por nuestro backend (reduce el alcance PCI) |

---

## 1. Objetivo y alcance

Tienda con landing page, catálogo con stock, carrito multi-producto y checkout con tarjeta en una
pasarela en modo **sandbox**.

**Incluye:** landing promocional, catálogo con stock, carrito multi-producto, checkout guiado en 3
pasos (contacto, entrega, resumen y pago), captura de tarjeta dentro del widget de la pasarela,
resumen de cargos, pago verificado en servidor, actualización atómica de stock, asignación de
entrega, recuperación tras refresh y pantalla de resultado.

**Fuera de alcance:** creación de productos por API, pagos reales, reembolsos automáticos,
multi-bodega, autenticación de usuarios, entornos adicionales de desarrollo o staging.

---

## 2. Flujo de negocio

```
Landing (/) ──► Productos (/products) ──► Carrito (drawer) ──► Modal checkout (stepper 3 pasos)
                                                                    ① Contacto → ② Entrega → ③ Resumen y pago
                                                                              │  (abre el widget de la pasarela)
                                                                              ▼
                                              Resultado (/checkout/result) ──► Volver a la tienda (stock actualizado)
```

1. **Landing (`/`):** hero con CTA, garantías, "cómo funciona", testimonios estáticos y CTA final.
   El header tiene tabs **Inicio / Productos** y el botón del carrito con contador.
2. **Productos (`/products`):** catálogo con stock real; "Agregar al carrito" y control de
   cantidades cuando el producto ya está en el carrito. Sin stock, no se puede agregar.
3. **Carrito (drawer lateral):** líneas con cantidad ± y eliminar, subtotal, estado vacío y CTA
   "Continuar con el pago" (revalida stock al máximo permitido).
4. **CheckoutModal con stepper de 3 pasos:**
   - **① Contacto:** correo, nombre completo, teléfono (opcional).
   - **② Entrega:** dirección, ciudad, departamento, código postal, indicaciones.
   - **③ Resumen y pago:** productos, cargo base, envío y total + botón "Pagar". Al pulsarlo se
     crea la transacción `PENDING` y se abre el **widget de la pasarela** (iframe) donde el usuario
     escribe la tarjeta y completa el pago.
   - Cada paso valida antes de "Continuar"; "Atrás" conserva lo escrito; el stepper marca ✓ en los
     pasos completados y `aria-current="step"` en el actual.
   - Mientras se confirma el pago se muestra un **backdrop bloqueante** con reintento idempotente
     (si el usuario cierra el widget sin pagar o la pasarela falla).
5. **Resultado (`/checkout/result`):** aprobado, rechazado, error, anulado o pendiente, con número
   de transacción, productos, total y datos de entrega; botón "Volver a la tienda".

**Secuencia al pulsar "Pagar":**

1. `POST /api/v1/transactions` con las líneas del carrito (`items[]`), contacto y entrega, y la
   cabecera `Idempotency-Key`. El servidor recalcula importes y responde `PENDING` + referencia
   (`CHK-AAAAMMDD-NNNNNN`) + **configuración firmada del widget** (`scriptUrl`, `publicKey`,
   `currency`, `amountInCents`, `reference`, `signatureIntegrity`).
2. El frontend abre `WidgetCheckout` (script `widget.js` de la pasarela). El usuario elige método
   de pago y escribe la tarjeta **dentro del iframe**; nuestro código no ve el PAN.
3. El widget devuelve el id de la transacción de la pasarela (informativo) →
   `POST /api/v1/transactions/{id}/confirm` con `{ gatewayTransactionId }`.
4. El backend **consulta la transacción en la pasarela y verifica** referencia, monto y moneda
   (nunca confía en el navegador) y aplica `APPROVED` (descuenta stock de todas las líneas y crea
   la entrega de forma atómica), `DECLINED`, `ERROR`, `VOIDED` (compensación si falta stock) o deja
   `PENDING` para conciliar por webhook.

---

## 3. Arquitectura

### 3.1 Vista general

```
Usuario ──HTTPS──► CloudFront (dxxxx.cloudfront.net)
                    │  Response headers policy (cabeceras de seguridad)
                    │
                    ├── /*      ──► S3 privado (SPA React, con OAC)
                    │
                    └── /api/*  ──HTTP:80──► IP elástica (Security Group: solo prefijo
                                              com.amazonaws.global.cloudfront.origin-facing)
                                              │  + header X-Origin-Verify
                                              ▼
                                          EC2 t3.micro (subred pública, ASG 1/1)
                                          ├── Caddy (:80): valida X-Origin-Verify (403 si falla),
                                          │   reverse_proxy a 127.0.0.1:3000, access log JSON
                                          └── ECS: contenedor NestJS en 127.0.0.1:3000 (networkMode host)
                                              │
                                              ▼
                                          PostgreSQL (Prisma Postgres, DATABASE_URL en Parameter Store)
                                          Pasarela de pagos (sandbox, HTTPS saliente)
                                              ▲
                                              └── webhook (HMAC-SHA256) → CloudFront → /api/v1/webhooks/payment-gateway
```

### 3.2 Origen HTTP:80 sin dominio ni ACME (ADR-004)

- CloudFront usa como origen la **IP elástica** (puerto 80, `origin_protocol_policy = "http-only"`).
  No se necesita dominio propio, DNS ni certificados para el origen.
- **Caddy** corre en la instancia (instalado por `user-data`, gestionado por systemd), escucha solo
  en el puerto 80, valida `X-Origin-Verify` y hace `reverse_proxy` a `127.0.0.1:3000`.
- **Mitigaciones obligatorias** del tramo sin TLS (ADR-004):
  1. Security Group: puerto 80 **solo** desde el prefijo administrado de CloudFront.
  2. `X-Origin-Verify`: CloudFront inyecta el valor de `/checkout/prod/origin-secret`; lo validan
     Caddy **y** el guard de NestJS (`crypto.timingSafeEqual`).
  3. Superficie mínima: solo `/api/v1/*`; `/metrics` solo en loopback; `/docs` desactivado en prod
     salvo `ENABLE_DOCS=true`.
  4. Cabeceras de seguridad en CloudFront y Helmet en la API.
  5. Acceso administrativo solo por SSM Session Manager; puerto 22 cerrado.
- El visitante siempre navega por **HTTPS** (CloudFront `redirect-to-https`, TLS 1.2+).

### 3.3 Por qué Caddy está en el host y no en ECS

Con `awsvpc`, cada tarea tiene su propio ENI y la IP elástica no llegaría a la tarea sin un ALB o un
NLB. Por eso NestJS usa **modo de red `host`** (escucha en `127.0.0.1:3000`) y Caddy vive en el
host. Así el tráfico llega a `localhost:3000` sin abrir el puerto 3000 en el Security Group.

---

## 4. Estructura del repositorio (monorepo)

Nomenclatura: el repositorio y el código no usan el nombre de la pasarela. Se usan términos como
`PaymentGateway` o `payment-gateway`.

```
checkout-platform/
├── .github/
│   ├── workflows/            # ci-frontend, ci-backend, ci-e2e, ci-infra, codeql, cd-frontend, cd-backend, cd-infra
│   ├── dependabot.yml
│   ├── pull_request_template.md
│   └── CODEOWNERS
├── .husky/                   # hook de pre-commit (commitlint)
├── .tools/                   # binario de terraform para ejecución local
├── docs/
│   ├── adr/                  # ADR-001 … ADR-007
│   ├── design-system/        # guía visual (MASTER.md)
│   ├── postman/checkout.postman_collection.json
│   ├── openapi.json          # exportado desde Swagger
│   └── SPEC.md               # este documento
├── frontend/                 # React 19 + Vite + TypeScript
├── backend/                  # NestJS 11 + TypeScript + Prisma
├── e2e/                      # Playwright (Chromium, Firefox, WebKit, iPhone SE, Pixel 7)
├── infra/                    # Terraform
│   ├── modules/
│   │   ├── network/          # VPC, subred pública, security groups
│   │   ├── edge/             # CloudFront, OAC, response headers policy, origen /api HTTP:80
│   │   ├── frontend-hosting/ # S3 privado para la SPA
│   │   ├── backend-host/     # EIP, ASG 1/1 t3.micro, AMI ECS, user-data (Caddy, EIP, CloudWatch)
│   │   ├── ecs/              # Cluster, capacity provider, definición de tarea, servicio, migración
│   │   ├── ecr/              # Repositorio de imágenes inmutable
│   │   ├── parameters/       # SSM Parameter Store SecureString/String
│   │   ├── observability/    # Log groups, dashboard, alarmas, SNS
│   │   └── github-oidc/      # Rol de despliegue para GitHub Actions
│   └── envs/
│       └── prod/             # Único entorno
├── docker-compose.yml        # Postgres + backend + frontend (Vite)
├── .editorconfig
├── .nvmrc                    # Node 24 LTS
├── .env.example              # Nombres de variables, sin valores reales
├── commitlint.config.cjs
└── README.md
```

**Convenciones**
- Ramas por funcionalidad: `feat/…`, `fix/…`, `docs/…`, etc.
- PR obligatorio a `master` con CI en verde y una revisión.
- Conventional Commits validados con commitlint (hook de Husky).
- Repositorio público.

---

## 5. Frontend (React SPA)

### 5.1 Stack

| Área | Elección |
|------|----------|
| Framework | React 19 + Vite 6 + TypeScript (`strict: true`) |
| Estado | Redux Toolkit + `redux-persist` (localStorage) |
| Enrutado | React Router 7 |
| Formularios | react-hook-form + zod |
| Estilos | Tailwind CSS (flexbox y grid) + `@fontsource` (Lexend / Source Sans 3 autoalojadas) |
| Pruebas unitarias | Jest + React Testing Library |
| Pruebas E2E (bonus) | Playwright (Chromium, Firefox, WebKit, iPhone SE, Pixel 7) |
| Calidad | ESLint (flat config, react-hooks, jsx-a11y) + Prettier + Stylelint + `tsc --noEmit` |

### 5.2 Arquitectura hexagonal

```
frontend/src/
├── domain/            # Tipos, cálculo estimado de cargos (pricing)
├── application/
│   ├── ports/         # CatalogPort, PaymentPort, PaymentWidgetPort, StoragePort
│   └── usecases/      # loadCatalog, startCheckout, recoverCheckout
├── infrastructure/
│   ├── http/          # api-client, HttpCatalogAdapter, HttpPaymentAdapter (/api/v1)
│   ├── gateway/       # WidgetPaymentAdapter (carga de widget.js, WidgetCheckout, iframe)
│   └── storage/       # LocalStorageAdapter (sin datos sensibles)
├── store/             # Slices: catalog, cart, checkout, transaction; thunks; persist config
├── features/          # Pantallas: landing, products, cart, checkout (modal + backdrop), result
├── shared/            # config/env, ui (Botón, Modal, Backdrop, Stepper, Alert, ProductImage…)
└── app/               # Providers, App (router), CheckoutModalHost, CheckoutRecovery, container
```

**Regla:** `features` y `shared/ui` dependen solo de `store` y `application`. Nunca importan de
`infrastructure`.

### 5.3 Estado y recuperación tras refresh

- Slice `checkout`: `step` (`CART | CHECKOUT | RESULT`), `items` (foto del carrito con precios
  congelados), `customer`, `delivery`, `transactionId`, `idempotencyKey`, `requestFingerprint`.
- Slice `cart`: líneas del carrito; slice `catalog`: catálogo; slice `transaction`: respuesta del
  servidor (no persistida).
- Persistencia en localStorage con clave versionada **`checkout.v2`** (solo `checkout` y `cart`,
  mediante transforms que descartan campos no persistibles).
- **Nunca** se persisten número de tarjeta, CVC, fecha ni token; tampoco la transacción completa.
- `CheckoutRecovery`: al cargar con un `transactionId` persistido y sin transacción en memoria
  (refresh durante el pago o el resultado), consulta `GET /api/v1/transactions/{id}` y muestra el
  estado real.
- Antes del resumen se revalida stock y se avisa si cambió; al volver a la tienda se recarga el
  stock.
- La `Idempotency-Key` y el `requestFingerprint` se guardan junto con el checkout para que un
  reintento no duplique el cobro.

### 5.4 Captura de tarjeta (delegada al widget de la pasarela)

| Regla | Implementación |
|-------|----------------|
| Quién captura la tarjeta | El **widget oficial de la pasarela** (iframe cargado desde `widget.scriptUrl`). Nuestra UI no renderiza inputs de PAN, vencimiento ni CVC |
| Validación de tarjeta | Nativa del widget de la pasarela (Luhn, marca, vencimiento, CVC). En nuestro código no hay algoritmos de tarjeta |
| Validación propia | Paso ① (correo, nombre, teléfono) y paso ② (dirección, ciudad, departamento, código postal, indicaciones) con `react-hook-form` + `zod` |
| Firma de integridad | `SHA-256(reference + amountInCents + currency + integritySecret)` calculada **siempre en el backend** y entregada en `widget.signatureIntegrity`; el secreto nunca llega al navegador |
| Datos que vuelven del widget | Solo `gatewayTransactionId` (informativo) → `POST /transactions/{id}/confirm`; el backend verifica la transacción contra la pasarela |
| Variables de build | Solo `VITE_API_BASE_URL` (por defecto `/api/v1`). **No hay** variables `VITE_*` de pasarela |
| Cancelación | Si el usuario cierra el widget sin pagar, el backdrop ofrece reintentar con la misma `Idempotency-Key` |

### 5.5 Diseño responsivo y rendimiento

- Mobile-first. Pruebas en 375 × 667 y 1334 × 750; E2E en perfiles iPhone SE y Pixel 7 verificando
  que no hay desbordamiento horizontal.
- Ningún elemento se sale del viewport. Sin anchos fijos. Modal, drawer y backdrop se adaptan.
- Imágenes con `width`, `height`, `aspect-ratio` y `loading="lazy"` fuera de pantalla.
- Iconos como SVG locales; sin emojis como iconos.
- Objetivos táctiles ≥ 48 px, foco visible y `prefers-reduced-motion` respetado.
- Paleta *trust navy + gold*; guía en `docs/design-system/checkout-platform/MASTER.md`.
- Objetivo Lighthouse móvil ≥ 90 en rendimiento y accesibilidad.

### 5.6 Seguridad en el cliente

- Sin `dangerouslySetInnerHTML`.
- Sin datos de tarjeta en consola, errores, analítica ni localStorage.
- La API se llama con ruta relativa (`/api/v1`), mismo origen que la SPA.
- La configuración del widget (URL del script, llave pública, monto, referencia y firma) se recibe
  del backend en runtime dentro de la respuesta de la transacción; el frontend no guarda llaves.
- CSP restrictiva en CloudFront (sin `unsafe-inline` innecesario; permite el script del widget).

---

## 6. Backend (NestJS)

### 6.1 Stack

| Área | Elección |
|------|----------|
| Runtime | Node.js 24 LTS, TypeScript (`strict`) |
| Framework | NestJS 11 con Express 5 |
| ORM | Prisma ORM 6 con PostgreSQL |
| Errores funcionales | `neverthrow` (ROP) |
| Validación | class-validator + class-transformer (ValidationPipe global); zod para validar el entorno |
| Documentación | @nestjs/swagger |
| Seguridad | helmet, @nestjs/throttler, guard de verificación de origen, límite de body 16 kb |
| Logs | nestjs-pino (JSON) con enmascaramiento |
| Métricas | prom-client |
| Salud | @nestjs/terminus |
| Pruebas | Jest + Supertest + Prisma + @testcontainers/postgresql |
| Calidad | ESLint, Prettier, `tsc --noEmit`, dependency-cruiser, `pnpm audit` |

### 6.2 Arquitectura hexagonal con módulos de NestJS

Un módulo por recurso de negocio, con capas `domain`, `application`, `infrastructure` y
`presentation`.

```
backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/           # init (CHECKs) + transaction_items (carrito multi-producto)
│   └── seed.ts               # Productos dummy
├── test/                     # Pruebas de integración (AppModule real, Testcontainers)
└── src/
    ├── main.ts               # Arranque
    ├── bootstrap.ts          # helmet, trust proxy, ValidationPipe, Swagger, CORS off
    ├── app.module.ts
    ├── shared/
    │   ├── result/           # DomainError, ProblemDetail (RFC 9457), filtro global, unwrap
    │   ├── config/           # Esquema zod de entorno validado al arranque
    │   ├── crypto/           # sha256Hex
    │   ├── security/         # comparación en tiempo constante, loopback
    │   ├── origin/           # OriginVerifyGuard (X-Origin-Verify)
    │   ├── logging/          # pino + mask-sensitive
    │   ├── metrics/          # prom-client, interceptor, /metrics solo loopback
    │   ├── health/           # liveness / readiness (+ indicador Prisma)
    │   └── prisma/           # PrismaService y módulo
    └── modules/
        ├── products/
        │   ├── domain/                 # Product y reglas de stock
        │   ├── application/
        │   │   ├── ports/              # ProductRepositoryPort
        │   │   └── use-cases/          # ListProducts, GetProduct
        │   ├── infrastructure/         # PrismaProductRepository
        │   └── presentation/           # ProductsController, presenter
        ├── customers/                  # Mismo patrón (upsert por correo)
        ├── deliveries/                 # GetDelivery + repositorio Prisma
        ├── transactions/
        │   ├── domain/                 # Transaction, máquina de estados, checkout-validation, widget-config
        │   ├── application/
        │   │   ├── ports/              # TransactionRepositoryPort, PaymentGatewayPort
        │   │   └── use-cases/          # CreateTransaction, ConfirmPayment, GetTransaction
        │   ├── infrastructure/         # PrismaTransactionRepository, HttpPaymentGatewayAdapter
        │   └── presentation/           # TransactionsController, DTOs, presenter
        └── webhooks/                   # ProcessWebhook + WebhooksController
```

**Reglas verificadas en CI con dependency-cruiser (el build falla si se rompen)**
- `domain` no importa de `@nestjs/*`, `@prisma/client`, `infrastructure` ni `presentation`.
- `application` no importa de `infrastructure` ni de `presentation`.
- `infrastructure` implementa los puertos de `application`. Nunca importa de `presentation`.
- Los controladores no tienen reglas de negocio.
- Los módulos se comunican por puertos o eventos, nunca por repositorios de otro módulo.

### 6.3 Railway Oriented Programming

- Cada caso de uso devuelve `ResultAsync<T, DomainError>` (`neverthrow`).
- Los pasos se encadenan con `andThen` y `map`. El primer error corta la cadena.
- `DomainError` es una unión discriminada por `kind`. El mapeador de presentación la traduce a
  `ProblemDetail` (RFC 9457) con un `switch` exhaustivo que el compilador valida.
- Las excepciones se reservan para fallos inesperados. Un filtro global responde 500 sin detalles
  internos.

```ts
// Unión real en backend/src/shared/result/domain-error.ts
type DomainError =
  | { kind: 'PRODUCT_NOT_FOUND'; productId: string }
  | { kind: 'OUT_OF_STOCK'; productId: string; requested: number; available: number }
  | { kind: 'TRANSACTION_NOT_FOUND'; transactionId: string }
  | { kind: 'CUSTOMER_NOT_FOUND'; customerId: string }
  | { kind: 'ALREADY_PROCESSED'; transactionId: string }
  | { kind: 'IDEMPOTENCY_KEY_REUSED'; key: string }
  | { kind: 'INVALID_IDEMPOTENCY_KEY' }
  | { kind: 'VALIDATION_FAILED'; fields: Record<string, string[]> }
  | { kind: 'CARD_DECLINED'; reason: string }
  | { kind: 'GATEWAY_UNAVAILABLE' }
  | { kind: 'GATEWAY_TRANSACTION_MISMATCH'; gatewayTransactionId: string }
  | { kind: 'INVALID_WEBHOOK_SIGNATURE' }
  | { kind: 'INVALID_TRANSITION'; from: string; to: string };
```

### 6.4 Contrato de la API

Prefijo `/api/v1`. Importes en **centavos** (enteros). Errores siempre como `ProblemDetail`
(RFC 9457) con `Content-Type: application/problem+json`. Documentado en Swagger (`/docs`),
`docs/openapi.json` y la colección de Postman.

| Método | Ruta | Propósito | Éxito | Errores |
|--------|------|-----------|-------|---------|
| GET | `/products` | Catálogo con stock | 200 | — |
| GET | `/products/{id}` | Detalle con stock | 200 | 400, 404 |
| POST | `/customers` | Crear o actualizar cliente por correo | 201 / 200 | 400 |
| POST | `/transactions` | Crea transacción `PENDING` con `items[]`, recalcula importes y devuelve config del widget. Requiere `Idempotency-Key`. | 201 + `Location` (200 en replay) | 400, 404, 409 |
| GET | `/transactions/{id}` | Estado actual + config del widget mientras `PENDING` (recuperación tras refresh) | 200 | 400, 404 |
| POST | `/transactions/{id}/confirm` | Verifica en la pasarela el pago hecho en el widget (`{ gatewayTransactionId }`) y aplica estado, stock y entrega | 200 | 400, 404, 409, 502 |
| GET | `/transactions/{id}/delivery` | Entrega asignada | 200 | 400, 404 |
| POST | `/webhooks/payment-gateway` | Eventos de la pasarela (`X-Event-Id`, `X-Event-Timestamp`, `X-Event-Checksum` HMAC-SHA256) | 200 | 401 |
| GET | `/health/liveness`, `/health/readiness` | Salud para ECS y smoke tests | 200 | 503 |
| GET | `/metrics` | Métricas Prometheus. Solo loopback, fuera de `/api/v1` | 200 | 403 |
| GET | `/docs` | Swagger UI. Desactivado en prod salvo `ENABLE_DOCS=true` | 200 | — |

Cabeceras: `Idempotency-Key` (obligatoria en la creación), `X-Request-Id` (se reutiliza o genera y
se devuelve), `X-Origin-Verify` (la añade CloudFront; Caddy y NestJS la exigen).

Ejemplo de creación:

```http
POST /api/v1/transactions
Idempotency-Key: 3f1c8a52-7d2e-4b8a-9c1d-2a6e5f0b9d11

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
  "currency": "COP",
  "widget": {
    "scriptUrl": "https://…/widget.js",
    "publicKey": "pub_test_…",
    "currency": "COP",
    "amountInCents": 61400000,
    "reference": "CHK-20261215-000123",
    "signatureIntegrity": "…"
  }
}
```

Confirmar pago: `POST /api/v1/transactions/{id}/confirm` con
`{ "gatewayTransactionId": "…" }`. El backend consulta la transacción en la pasarela (con Bearer
pública y reintento con la privada ante 401/403), verifica referencia, monto y moneda, y solo
entonces aplica el resultado. El backend **nunca** recibe PAN, CVC ni fecha de la tarjeta.

### 6.5 Validaciones de negocio

| Escenario | Comportamiento |
|-----------|----------------|
| Stock insuficiente de cualquier línea al crear | 409 `OUT_OF_STOCK` con el producto afectado; no se crea transacción |
| Carrito vacío, producto repetido o cantidad fuera de 1–10 | 400 `VALIDATION_FAILED` |
| El cliente envía un precio (`totalCents`, `unitPriceCents`, `lineTotalCents`) | Se acepta en el DTO y **se ignora**; el servidor recalcula desde la BD |
| El orden de los ítems cambia | El `requestHash` ordena por `productId`; la misma `Idempotency-Key` sigue siendo válida |
| Reintento por timeout con la misma `Idempotency-Key` y cuerpo | Devuelve la misma transacción (200) sin duplicar |
| Misma clave con otro cuerpo | 409 `IDEMPOTENCY_KEY_REUSED` (`requestHash` distinto) |
| Confirmar una transacción ya procesada | 409 `ALREADY_PROCESSED` sin volver a consultar la pasarela |
| Pasarela caída o timeout al confirmar | La transacción queda `PENDING`; 3 reintentos con backoff en el adaptador; 502 `GATEWAY_UNAVAILABLE`; conciliación por webhook o consulta programada |
| La pasarela reporta otra referencia/monto/moneda | 409 `GATEWAY_TRANSACTION_MISMATCH`; no se toca stock |
| Tarjeta rechazada | `DECLINED`, sin cambios en stock ni entrega |
| Aprobado pero sin stock en alguna línea entre pasos | Se revierte el descuento de las líneas anteriores → `void` en la pasarela → `VOIDED` (compensación) |
| Descuento de stock | `UPDATE products SET stock = stock - $1, version = version + 1 WHERE id = $2 AND stock >= $1` por línea, todo dentro de una misma transacción Prisma (todo o nada), solo tras confirmar `APPROVED` con la pasarela |
| Firma de webhook inválida | 401 `INVALID_WEBHOOK_SIGNATURE` |
| Correo o dirección inválidos | 400 `VALIDATION_FAILED` con detalle por campo |
| Ráfagas de peticiones | `@nestjs/throttler` por IP real (`trust proxy`): 120/min general, 20/min creación, 20/min confirmación, 300/min webhook |

### 6.6 Modelo de datos (Prisma + PostgreSQL)

```prisma
model Product {
  id           String            @id @default(uuid()) @db.Uuid
  sku          String            @unique @db.VarChar(32)
  name         String            @db.VarChar(120)
  description  String?
  imageUrl     String?           @db.VarChar(500)
  priceCents   BigInt
  stock        Int
  version      Int               @default(0)
  createdAt    DateTime          @default(now())
  updatedAt    DateTime          @updatedAt
  items        TransactionItem[]
  movements    StockMovement[]

  @@index([createdAt])
}

model Customer {
  id           String        @id @default(uuid()) @db.Uuid
  email        String        @unique @db.VarChar(254)
  fullName     String        @db.VarChar(120)
  phone        String?       @db.VarChar(20)
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt
  transactions Transaction[]
}

model Transaction {
  id                   String            @id @default(uuid()) @db.Uuid
  reference            String            @unique @db.VarChar(64)
  idempotencyKey       String            @unique @db.VarChar(64)
  requestHash          String            @db.VarChar(64)
  customerId           String            @db.Uuid
  productAmountCents   BigInt
  baseFeeCents         BigInt
  deliveryFeeCents     BigInt
  totalCents           BigInt
  currency             String            @default("COP") @db.Char(3)
  status               TransactionStatus
  gatewayTransactionId String?           @unique @db.VarChar(64)
  cardBrand            String?           @db.VarChar(16)
  cardLast4            String?           @db.Char(4)
  failureReason        String?           @db.VarChar(255)
  version              Int               @default(0)
  createdAt            DateTime          @default(now())
  updatedAt            DateTime          @updatedAt
  customer             Customer          @relation(fields: [customerId], references: [id])
  items                TransactionItem[]
  delivery             Delivery?
  movements            StockMovement[]

  @@index([status, createdAt])
  @@index([customerId])
}

model TransactionItem {
  id             String      @id @default(uuid()) @db.Uuid
  transactionId  String      @db.Uuid
  productId      String      @db.Uuid
  name           String      @db.VarChar(120)
  unitPriceCents BigInt
  quantity       Int
  lineTotalCents BigInt
  transaction    Transaction @relation(fields: [transactionId], references: [id])
  product        Product     @relation(fields: [productId], references: [id])

  @@index([transactionId])
  @@index([productId])
}

model Delivery {
  id            String         @id @default(uuid()) @db.Uuid
  transactionId String         @unique @db.Uuid
  addressLine   String         @db.VarChar(200)
  city          String         @db.VarChar(80)
  department    String         @db.VarChar(80)
  postalCode    String?        @db.VarChar(10)
  notes         String?        @db.VarChar(255)
  status        DeliveryStatus
  createdAt     DateTime       @default(now())
  transaction   Transaction    @relation(fields: [transactionId], references: [id])
}

model StockMovement {
  id            String       @id @default(uuid()) @db.Uuid
  productId     String       @db.Uuid
  transactionId String?      @db.Uuid
  delta         Int
  reason        String       @db.VarChar(32)
  createdAt     DateTime     @default(now())
  product       Product      @relation(fields: [productId], references: [id])
  transaction   Transaction? @relation(fields: [transactionId], references: [id])

  @@index([productId])
}

enum TransactionStatus { PENDING APPROVED DECLINED ERROR VOIDED }
enum DeliveryStatus    { PENDING_ASSIGNMENT ASSIGNED SHIPPED DELIVERED CANCELLED }
```

- **Carrito multi-producto:** las líneas viven en `TransactionItem` con nombre y precio congelados
  al crear la transacción; `Transaction` ya no tiene `productId` ni `quantity`. La migración
  `20261216000000_transaction_items` incluye migración de datos de transacciones existentes.
- **Restricciones `CHECK` en SQL** (no soportadas en Prisma): `Product.priceCents > 0`,
  `Product.stock >= 0`, `Transaction.totalCents > 0`, `TransactionItem.quantity > 0`,
  `TransactionItem.unitPriceCents > 0`, `TransactionItem.lineTotalCents > 0` y
  `TransactionItem.lineTotalCents = unitPriceCents * quantity`.
- **Migraciones:** `prisma migrate deploy` se ejecuta como **tarea puntual de ECS** en cada
  despliegue, antes de actualizar el servicio. Así `DATABASE_URL` nunca sale de Parameter Store ni
  pasa por GitHub.
- **Seed:** `prisma db seed` con 4 productos dummy (sin endpoint `POST /products`).
- Nunca se almacenan PAN, CVC ni fecha de vencimiento; solo `cardBrand` y `cardLast4` que devuelve
  la pasarela.

### 6.7 Configuración y secretos (Parameter Store)

**Parameter Store SecureString** guarda los secretos (nivel estándar gratuito, cifrado con la clave
KMS administrada por AWS `alias/aws/ssm`).

| Parámetro (ruta) | Tipo | Uso |
|------------------|------|-----|
| `/checkout/prod/database-url` | SecureString | `DATABASE_URL` (con `sslmode=require`) |
| `/checkout/prod/gateway/private-key` | SecureString | Llave privada de la pasarela |
| `/checkout/prod/gateway/integrity-secret` | SecureString | Firma de integridad SHA-256 |
| `/checkout/prod/gateway/events-secret` | SecureString | Verificación HMAC de webhooks |
| `/checkout/prod/origin-secret` | SecureString | Header `X-Origin-Verify` (32+ bytes aleatorios) |
| `/checkout/prod/gateway/public-key` | String | Llave pública del ambiente (la usan backend y widget en runtime) |
| `/checkout/prod/gateway/base-url` | String | URL base `/v1` de la pasarela sandbox |
| `/checkout/prod/gateway/widget-url` | String | URL del script `widget.js` de la pasarela |

- La definición de tarea de ECS referencia los parámetros con `secrets: [{ name, valueFrom: <ARN> }]`.
  El agente de ECS los lee al iniciar la tarea.
- El rol de ejecución de la tarea tiene `ssm:GetParameters` solo sobre `/checkout/prod/*` y
  `kms:Decrypt` sobre la clave de SSM.
- Configuración tipada y validada con zod al arrancar (`backend/src/shared/config/configuration.ts`):
  si falta una variable o es inválida, el proceso no inicia. En `NODE_ENV=production` la
  verificación de origen no puede desactivarse.
- Variables de entorno del backend (nombres, sin valores): `NODE_ENV`, `HOST`, `PORT`,
  `DATABASE_URL`, `TRUST_PROXY`, `LOG_LEVEL`, `ORIGIN_VERIFY_ENABLED`, `ORIGIN_SECRET`,
  `ENABLE_DOCS`, `PAYMENT_GATEWAY_BASE_URL`, `PAYMENT_GATEWAY_WIDGET_URL`,
  `PAYMENT_GATEWAY_PUBLIC_KEY`, `PAYMENT_GATEWAY_PRIVATE_KEY`,
  `PAYMENT_GATEWAY_INTEGRITY_SECRET`, `PAYMENT_GATEWAY_EVENTS_SECRET`,
  `PAYMENT_GATEWAY_TIMEOUT_MS`, `RATE_LIMIT_TTL_MS`, `RATE_LIMIT_LIMIT`,
  `PAYMENT_RATE_LIMIT_LIMIT`.
- `.env` en `.gitignore`. `.env.example` lista nombres sin valores reales.
- Las llaves no se escriben en el repositorio ni en logs. **La llave pública del widget no se
  inyecta en el build del frontend**: el backend la entrega en runtime en la respuesta de la
  transacción, junto con la firma de integridad.

**Nota:** los parámetros estándar tienen límite de 4 KB por valor. Las llaves caben de sobra.

### 6.8 Seguridad (OWASP Top 10 2025 y ASVS) — ver ADR-005

**Verificación de origen (sin ALB ni WAF, origen HTTP:80 según ADR-004)**
- El Security Group de la instancia permite el puerto 80 solo desde el prefijo administrado
  `com.amazonaws.global.cloudfront.origin-facing`. Nadie más puede llegar al origen.
- CloudFront añade el header `X-Origin-Verify` con el valor de `/checkout/prod/origin-secret`.
  Caddy lo comprueba antes de enviar la petición a NestJS (403 si falta o no coincide) y el guard
  de NestJS lo vuelve a validar con comparación en tiempo constante (`crypto.timingSafeEqual`).
- Advertencia: el valor del header queda en la configuración de CloudFront, legible para quien
  tenga permisos sobre CloudFront. Aceptable para esta prueba con permisos restringidos al rol de
  despliegue; rotarlo implica actualizar el parámetro y redesplegar la distribución.

**Cabeceras de seguridad**
- CloudFront (response headers policy): `Strict-Transport-Security`
  (`max-age=63072000; includeSubDomains; preload`), `Content-Security-Policy` restrictiva,
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` mínima,
  `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`,
  `X-XSS-Protection: 0`; se eliminan `Server` y `X-Powered-By`.
- Helmet en NestJS para las respuestas de la API.

**Pago con el widget (PCI)**
- El PAN/CVC se escriben **dentro del iframe del widget** de la pasarela; ni nuestra UI ni nuestro
  backend los ven, registran o persisten.
- Firma de integridad `SHA-256(reference + amountInCents + currency + integritySecret)` calculada
  siempre en el servidor.
- Al confirmar, el backend consulta la pasarela y verifica referencia, monto y moneda antes de
  tocar stock, entrega o estado; el estado que reporta el navegador no se usa para decidir.
- Webhooks verificados con HMAC-SHA256 de `X-Event-Id` + `X-Event-Timestamp` usando el *events
  secret*, con `crypto.timingSafeEqual`.

**Otros controles**
- **TLS:** TLS 1.2+ entre visitante y CloudFront; PostgreSQL con `sslmode=require`; salida a la
  pasarela por HTTPS.
- **Validación doble:** DTOs con class-validator en presentación y reglas de dominio en el núcleo;
  `ValidationPipe` global con `whitelist`, `forbidNonWhitelisted`, `transform`; body limitado a 16 kb.
- **Logs limpios:** sin PAN, CVC, tokens ni llaves (6.9).
- **Contenedor:** usuario no root `1001:1001`, imagen `node:24-alpine` multietapa, rootfs de solo
  lectura salvo `/tmp`, `initProcessEnabled`.
- **Dependencias:** `pnpm-lock.yaml` (con `--frozen-lockfile`), scripts de instalación bloqueados por defecto (`allowBuilds`), `pnpm audit --audit-level=high` en CI, Dependabot, CodeQL, Trivy,
  ECR inmutable con escaneo al subir.
- **Host:** AMI ECS optimizada resuelta por SSM, IMDSv2 obligatorio, disco raíz cifrado, acceso
  administrativo por SSM Session Manager. **No se abre el puerto 22.**
- **Objetivo:** calificación A o superior en Mozilla Observatory (pendiente de ejecutar sobre la
  URL desplegada).

### 6.9 Logs y métricas

**Logs (nestjs-pino, JSON)**
- Campos: `timestamp`, `level`, `service`, `requestId` (cabecera `X-Request-Id`), `route`, `status`,
  `latencyMs`, `transactionId`, `reference`.
- Enmascaramiento de `email`, `phone`, `authorization`, `x-origin-verify`, `x-event-checksum` y
  cualquier campo que contenga `secret` o `key`.
- Nivel `info`. Stack trace solo en `error`.
- Caddy escribe su log de acceso en JSON; el agente de CloudWatch lo envía a CloudWatch Logs.
- Retención: 30 días.

**Métricas (prom-client)**
- `payments_total{status}`, `payment_gateway_duration_seconds`, `payment_gateway_errors_total`,
  `http_request_duration_seconds`, `stock_conflicts_total`, `idempotency_replays_total`.
- `/metrics` solo responde en loopback (403 en otro caso), fuera de `/api/v1`. El agente de
  CloudWatch lo recoge y lo publica como métricas personalizadas (`namespace CheckoutPlatform`).

**Alarmas (CloudWatch → SNS)**
- Errores 5xx de la API (`CheckoutPlatform/Api5xxErrors`).
- CPU del servicio ECS alto.
- Instancias en servicio del ASG por debajo de 1.
- CPU de la instancia EC2 alta.
- Créditos de CPU de t3 (CPUCreditBalance) bajos.

---

## 7. Pruebas

### 7.1 Estrategia

```
            ┌────────────┐
            │ E2E        │  Playwright: Chromium, Firefox, WebKit, iPhone SE, Pixel 7
          ┌─┴────────────┴─┐
          │ Integración    │  Backend: Supertest sobre AppModule real (24 pruebas HTTP) + Testcontainers PostgreSQL
        ┌─┴────────────────┴─┐
        │ Unitarias          │  Dominio, casos de uso, adaptadores, slices, componentes
        └────────────────────┘
```

### 7.2 Umbrales de cobertura (bloquean el merge)

| Módulo | Herramienta | Umbral | Reporte |
|--------|-------------|--------|---------|
| Frontend | Jest `--coverage` | ≥ 80 % líneas, ramas, funciones y sentencias | `frontend/coverage` → README |
| Backend | Jest `--coverage` (`coverageThreshold` global) | ≥ 80 % en las cuatro métricas | `backend/coverage` → README |

### 7.3 Casos mínimos implementados

**Frontend (Jest + RTL)**
- Modelos, formato de moneda y cálculo estimado de cargos.
- Adaptadores HTTP (fetch, ProblemDetail, errores de red, `X-Request-Id`).
- Adaptador del widget de pago (carga única del script, callback, cancelación, errores).
- `localStorage` con fallback; slices y thunks (`cart`, `checkout`, idempotencia, reintentos,
  recuperación, persistencia sin datos de tarjeta).
- `Stepper`, landing, catálogo, drawer del carrito (cantidades, stock, Escape, estado vacío).
- `CheckoutModal`: validación de cada paso, "Atrás" conserva datos, resumen, error inline, error
  de pasarela con reintento, reanudación tras refresh.
- Pantalla de resultado por estado y `CheckoutRecovery`.
- Render sin desbordamiento horizontal a 375 px.

**Backend (Jest + Supertest + Testcontainers)**
- Dominio: cálculo de cargos, máquina de estados, validaciones de checkout, firma de integridad
  del widget, ROP.
- Casos de uso con puertos simulados: stock insuficiente, idempotencia, confirmación verificada
  contra la pasarela, compensación, webhook.
- Adaptador de pasarela: consulta GET con fallback de llave pública a privada, timeouts, 5xx,
  reintentos, respuestas no reintentables, firma con vectores conocidos.
- Guard de origen: sin header o con valor incorrecto → 403.
- Controladores: códigos del contrato y formato `ProblemDetail`.
- Webhook: firma válida e inválida.
- Integración HTTP con `AppModule` real (guards, throttler, Helmet, Swagger, `/metrics`).
- Concurrencia (PostgreSQL real): 20 compras simultáneas sobre stock 5 → exactamente 5 aprobadas y
  stock final 0; compra multi-producto atómica (stock A=3, B=2 → exactamente 2 aprobadas); los
  `CHECK` impiden stock negativo y precio 0.
- Reglas de arquitectura con dependency-cruiser.

**E2E (Playwright, bonus)**
- Flujo completo (landing → productos → carrito → modal de 3 pasos → resultado) en Chromium,
  Firefox, WebKit, iPhone SE y Pixel 7.
- Recarga de página en el resultado, validación paso a paso y verificación de que no hay
  desbordamiento horizontal.
- Se ejecuta contra `prod` desplegado (sandbox) y en local con Docker Compose (`E2E_BASE_URL`).

### 7.4 Resultados en el README

Snapshot actual en `README.md` §6 (fuente de verdad, se actualiza en cada ejecución):

| Fecha | Frontend (líneas / ramas) | Backend (líneas / ramas) | Unitarias OK | E2E OK |
|-------|---------------------------|--------------------------|--------------|--------|
| 2026-12-16 | 98.24 % / 95.34 % | 99.41 % / 86.25 % | 129 front + 237 back | Pendiente de ejecutar contra `prod` (requiere despliegue) |

---

## 8. Infraestructura como código (Terraform)

- Terraform ≥ 1.10. Estado en S3 con cifrado, versionado y bloqueo nativo (`use_lockfile`).
- **Un solo entorno** (`infra/envs/prod`), con su propio `tfvars` y su propia clave de estado.
- Etiquetas: `project = checkout-platform`, `environment = prod`, `owner`, `managed_by = terraform`.

### 8.1 Módulos

| Módulo | Recursos | Notas |
|--------|----------|-------|
| `network` | VPC, 1 subred pública, Internet Gateway, Security Group | Sin NAT Gateway. Ingreso: **80 solo desde el prefijo de CloudFront**; sin puerto 22 |
| `edge` | Distribución CloudFront con dos orígenes (S3 y EIP en **HTTP:80**), comportamientos `/api/*` (sin caché) y `/*`, OAC, response headers policy, origin request policy, header `X-Origin-Verify` | Dominio predeterminado `*.cloudfront.net` |
| `frontend-hosting` | Bucket S3 privado con cifrado y versionado | Solo accesible por CloudFront vía OAC |
| `backend-host` | EIP, launch template con AMI ECS optimizada para Amazon Linux 2023 (por SSM), ASG `min=1 max=1` con **t3.micro**, user-data (asocia la EIP, instala y configura Caddy en :80 y el agente de CloudWatch) | Volumen raíz gp3 de 20 GiB. Rol de instancia con `ec2:AssociateAddress` solo sobre su EIP. Sin llave SSH |
| `ecs` | Cluster, capacity provider, definición de tarea (`networkMode: host`, escucha en `127.0.0.1:3000`), servicio, tarea de migración | Rol de ejecución con acceso solo a `/checkout/prod/*` |
| `ecr` | Repositorio inmutable con escaneo al subir y política de retención | — |
| `parameters` | Parámetros SecureString y String de 6.7 | Clave KMS administrada por AWS |
| `observability` | Log groups, dashboard, alarmas, SNS | Namespace `CheckoutPlatform` |
| `github-oidc` | Proveedor OIDC y rol de despliegue limitado al repo y a `master` | Sin llaves de larga duración |

### 8.2 Cómputo: EC2 t3.micro con ECS y Caddy

- **Instancia:** `t3.micro` (2 vCPU de ráfaga, 1 GiB de RAM). `t4g.nano` (0.5 GiB) se descarta por
  quedarse corto para Node y Caddy.
- **Modo estándar de t3** (no ilimitado), para evitar cobros por créditos de CPU.
- **Memoria de la tarea:** 512 MiB. Caddy usa menos de 50 MiB.
- **Ciclo de vida:** si la instancia se reemplaza, el user-data asocia de nuevo la EIP; la IP no
  cambia y CloudFront sigue apuntando a ella.
- **Actualizaciones:** la AMI de ECS se resuelve desde SSM; el reemplazo de la instancia ocurre
  cuando se actualiza el launch template.
- **Free tier:** la t3.micro puede estar cubierta según la antigüedad de la cuenta y la región.
  Verificar en la consola.

### 8.3 Costo estimado (2 semanas, us-east-1, un solo entorno)

| Concepto | Costo aproximado |
|----------|------------------|
| IPv4 pública (EIP, $0.005/h) | ~$1.70 |
| EC2 t3.micro (si no cubre el free tier) | ~$3.50 |
| Volumen gp3 de 20 GiB | ~$0.75 |
| CloudFront (dentro del nivel gratuito permanente) | $0.00 |
| S3, ECR, SSM Parameter Store estándar, CloudWatch básico | < $1.00 |
| Dominio / Route53 | $0.00 (no se requiere; ADR-004) |
| **Total aproximado** | **$5 a $8** |

Los precios son aproximados. Confírmalos en la calculadora de AWS antes de desplegar.

Para cerrar al terminar: `terraform destroy` en `infra/envs/prod` (o `cd-infra` con
`confirm_destroy=DESTROY`) y liberar la EIP.

### 8.4 Base de datos

Prisma Postgres (plan gratuito). La cadena de conexión se guarda en /checkout/prod/database-url
(SecureString) con `sslmode=require`. El tráfico sale por internet, cifrado con TLS.

---

## 9. CI/CD con GitHub Actions

### 9.1 Workflows

| Workflow | Disparador | Pasos |
|----------|------------|-------|
| `ci-frontend.yml` | push (excepto `master`) y PR con cambios en `frontend/**` | push: `pnpm install --frozen-lockfile` → Jest con cobertura · PR: además ESLint → Prettier `--check` → Stylelint → `tsc --noEmit` → `pnpm audit --audit-level=high` → build |
| `ci-backend.yml` | push (excepto `master`) y PR con cambios en `backend/**` | push: `pnpm install --frozen-lockfile` → Prisma generate → Jest cobertura · PR: además Prisma validate → ESLint → Prettier `--check` → `tsc --noEmit` → Testcontainers → dependency-cruiser → `pnpm audit` → build → Docker + Trivy |
| `ci-e2e.yml` | Tras `cd-frontend` (workflow_run) o manual | Playwright en Chromium, Firefox y WebKit + perfiles móviles contra `prod`. Sube reportes como artefacto |
| `ci-infra.yml` | PR con cambios en `infra/**` | `terraform fmt -check` → `init` → `validate` → `tflint` → `checkov` → `plan` (si hay rol OIDC) |
| `codeql.yml` | PR (`master`, `develop`, `certification`), push a `master` y semanal | CodeQL `javascript-typescript` (SARIF como artefacto) |
| `cd-backend.yml` | Push a `master` (`backend/**`) o manual | Build con etiqueta del SHA → push a ECR → **tarea puntual de migración** (`prisma migrate deploy`) → registrar nueva definición de tarea → `update-service` con `wait services-stable` → smoke test de `/api/v1/health/readiness` |
| `cd-frontend.yml` | Push a `master` (`frontend/**`) o manual | Build → `aws s3 sync` (assets `immutable`, `index.html` `no-cache`) → invalidación de CloudFront → comprobación de cabeceras con `curl` |
| `cd-infra.yml` | `workflow_dispatch` (entorno `prod` con aprobación) | `terraform init/plan/apply` desde plan guardado; `destroy` solo escribiendo `DESTROY` |

### 9.2 Reglas del pipeline

- AWS con **OIDC**. No hay llaves de AWS en GitHub.
- Acciones de terceros fijadas por SHA de commit.
- Permisos mínimos por job (`contents: read` por defecto; `id-token: write` donde se despliega).
- **Un solo entorno de GitHub: `prod`**, con aprobación manual para `cd-infra`.
- **Variables de repositorio (no secretas):** `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`,
  `ECS_CLUSTER`, `ECS_SERVICE`, `TASK_FAMILY`, `MIGRATION_FAMILY`, `SPA_BUCKET`,
  `CLOUDFRONT_DISTRIBUTION_ID`, `APP_URL`, `TF_STATE_BUCKET`.
- **GitHub Secrets (solo para `cd-infra`, nunca se usan en código):** `TF_VAR_DATABASE_URL`,
  `TF_VAR_GATEWAY_PRIVATE_KEY`, `TF_VAR_GATEWAY_INTEGRITY_SECRET`,
  `TF_VAR_GATEWAY_EVENTS_SECRET`, `TF_VAR_ORIGIN_SECRET`. Ninguna llave de la pasarela ni
  `DATABASE_URL` se exponen a los workflows de aplicación.
- Caché de pnpm y de Docker. `concurrency` por rama.
- Protección de `master`: CI obligatorio, revisión obligatoria, historial lineal, sin push directo.
- Dependabot para pnpm, GitHub Actions, Docker y Terraform.

### 9.3 Linters y calidad

| Área | Herramientas |
|------|--------------|
| TypeScript | ESLint (typescript-eslint, react-hooks, jsx-a11y en frontend), Prettier, `tsc --noEmit` |
| CSS | Stylelint |
| Arquitectura | dependency-cruiser |
| Terraform | `terraform fmt`, tflint, checkov |
| Docker | hadolint |
| Commits y PR | commitlint, plantilla de PR con checklist |
| Seguridad | CodeQL, Trivy, `pnpm audit`, Dependabot |

---

## 10. Despliegue del frontend y del origen de la API

- **Frontend:** build de Vite con nombres hasheados. `index.html` con `no-cache`, activos con
  `max-age=31536000, immutable`. CloudFront devuelve `index.html` ante 403 y 404 para que las rutas
  de la SPA funcionen.
- **Comportamientos de CloudFront:**
  - `/*` → S3 (con caché, OAC).
  - `/api/*` → IP elástica en **HTTP:80** (`origin_protocol_policy = "http-only"`), sin caché, con
    `AllViewerExceptHostHeader` para reenviar cabeceras (`Idempotency-Key`, `Content-Type`,
    `X-Request-Id`) y sin reenviar `Host`.
  - Header personalizado `X-Origin-Verify` hacia el origen (6.8); Caddy y NestJS lo validan.
- **Métodos permitidos hacia `/api/*`:** GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE.
- **Compresión** activada en CloudFront.
- **Respuestas de error del origen:** no se cachean.
- **Pago:** el script `widget.js` y el iframe los sirve la pasarela sobre HTTPS; la CSP de
  CloudFront permite ese origen.

---

## 11. README.md (requisitos de la rúbrica)

El [`README.md`](../README.md) ya cubre:

1. Descripción, alcance y decisiones (enlace a `docs/adr/`), incluido el motivo de no usar ALB y
   del origen HTTP:80.
2. Diagramas (Mermaid) de arquitectura y secuencia del pago.
3. Modelo de datos: ER y esquema Prisma resumido.
4. Contrato de la API: Swagger UI, `docs/openapi.json` y colección de Postman.
5. Ejecución local con Docker Compose, comandos de frontend y backend, y seed.
6. Pruebas y cobertura (tabla 7.4).
7. Pipeline CI/CD y lista de nombres de secretos y parámetros (sin valores).
8. URL de CloudFront, URL de la API (`/api/v1`) y resultado de Mozilla Observatory (pendientes de
   rellenar tras el despliegue).
9. Controles de seguridad OWASP Top 10 2025, HTTPS, cabeceras y tokenización/widget.
10. Limitaciones y trabajo futuro.

---

## 12. Estado de ejecución

| Fase | Entregable | Estado | Evidencia |
|------|------------|--------|-----------|
| 0. Fundamentos | Repo público, README, ADR, linters, commitlint, plantillas | **Hecho** | `README.md`, `docs/adr/ADR-001…003`, `.husky`, `.github` |
| 1. Infra base | Terraform `prod`: VPC, OIDC, estado remoto, ECR, parámetros | **Hecho (código); apply pendiente de ejecutar en AWS** | `infra/envs/prod`, `infra/modules/*` |
| 2. Backend dominio | `domain` y `application` con ROP y pruebas | **Hecho** | `backend/src/modules/*`, specs |
| 3. Backend adaptadores | Prisma, migraciones, seed, controladores, pasarela HTTP, webhooks, guard de origen, widget | **Hecho** | `backend/src/modules/*/infrastructure`, `test/db.integration.spec.ts` |
| 4. Frontend núcleo | Store, landing, catálogo, carrito, schemas con zod, persistencia | **Hecho** | `frontend/src/store`, `features/*`, `domain/*` |
| 5. Frontend pago | Modal stepper, backdrop, widget de la pasarela, resultado, recuperación tras refresh | **Hecho** | `features/checkout`, `features/result`, `app/CheckoutRecovery.tsx` |
| 6. Despliegue | EIP, ASG t3.micro con Caddy (HTTP:80), CloudFront con dos orígenes, ECS, workflows CD | **Hecho (código y workflows); despliegue en AWS pendiente de confirmar** | `infra/modules/{edge,backend-host,ecs}`, `.github/workflows/cd-*` |
| 7. Seguridad y observabilidad | Cabeceras, origen verificado, logs, métricas, alarmas, helm/ADR-005 | **Hecho (código); verificación en prod y Observatory pendientes** | `shared/{origin,security,logging,metrics}`, `modules/observability` |
| 8. E2E y cierre | Playwright 5 proyectos, README, Postman, `terraform destroy` al final | **E2E escrito; pendiente ejecutar contra prod y cerrar recursos** | `e2e/tests/checkout.spec.ts`, `docs/postman/` |

**Pendiente de ejecución (no de código):**
1. Desplegar con `terraform apply` en `infra/envs/prod` y publicar la primera imagen/SPA vía CD.
2. Ejecutar la suite E2E contra la URL de CloudFront y registrar el resultado en README §6.
3. Ejecutar Mozilla Observatory y anotar la calificación en README §8.
4. Al terminar la evaluación, `terraform destroy` y liberar la EIP.

---

## 13. Definición de terminado

- [x] Flujo completo (landing, catálogo, carrito, stepper, widget, resultado) implementado, con
      recuperación tras refresh.
- [x] La transacción pasa por `PENDING` y termina en `APPROVED`, `DECLINED`, `ERROR` o `VOIDED`,
      con stock y entrega consistentes (probado con PostgreSQL real y concurrencia).
- [x] Ningún dato sensible en logs, base de datos, localStorage ni respuestas de la API.
- [x] Cobertura ≥ 80 % en frontend y backend, con resultados en el README.
- [x] Linters, dependency-cruiser y pruebas en verde en los workflows de PR (configurados).
- [x] Despliegue automático desde `master` a `prod` con OIDC y sin llaves en el repositorio
      (workflows y Terraform listos).
- [x] El origen no responde a peticiones que no vengan de CloudFront ni tengan el header correcto
      (SG + Caddy + guard de NestJS).
- [x] HTTPS de extremo a extremo para el visitante y cabeceras de seguridad configuradas.
- [x] Repositorio sin el nombre de la pasarela en código ni README; commitlint y convenciones.
- [ ] Despliegue real en AWS ejecutado y URLs registradas en el README.
- [ ] E2E ejecutado contra `prod` y Mozilla Observatory medido.
- [ ] `terraform destroy` al finalizar.

---

## 14. Mapa de la rúbrica

| Criterio | Puntos | Cómo se cubre |
|----------|--------|---------------|
| README completo | 5 | Sección 11 y `README.md` |
| Imágenes rápidas y sin desbordes | 5 | 5.5 |
| Flujo de pago completo | 20 | Secciones 2, 5 y 6.4 (widget de la pasarela + confirmación verificada) |
| API correcta | 20 | Sección 6 |
| Cobertura > 80 % frontend y backend | 30 | Sección 7 |
| App y API desplegadas | 20 | Secciones 8, 9 y 10 |
| Bonus OWASP, HTTPS y cabeceras | 5 | 6.8 y 10 |
| Bonus responsivo y navegadores | 5 | 5.5 y 7.3 (Playwright) |
| Bonus CSS | 10 | Tailwind con grid y flexbox |
| Bonus clean code | 10 | Linters y reglas de arquitectura |
| Bonus hexagonal | 10 | 6.2 |
| Bonus ROP | 10 | 6.3 |

Mínimo para completar la prueba: **100 puntos**.

---

## 15. Decisiones confirmadas y pendientes

**Confirmado**
1. Backend en NestJS 11 + TypeScript, con Prisma 6 y PostgreSQL (Prisma Postgres).
2. `DATABASE_URL` en Parameter Store SecureString con `sslmode=require`.
3. Cómputo en EC2 t3.micro con ECS en modo host y Caddy en el host, escuchando en HTTP:80 (ADR-004).
4. CloudFront sirve `/` (S3 con OAC) y `/api` (EIP por HTTP:80). Sin ALB, WAF, Secrets Manager, NAT
   ni dominio propio.
5. Pago en el widget oficial de la pasarela (iframe); la tarjeta nunca pasa por nuestra UI ni
   backend; confirmación verificada en servidor y conciliación por webhook.
6. Carrito multi-producto con `TransactionItem` y stock condicional atómico por línea.
7. Jest en frontend y backend con cobertura ≥ 80 %; Playwright como bonus (5 proyectos).
8. Un solo entorno: `prod`, con sandbox de la pasarela. Rama principal `master`.

**Pendiente**
1. Ejecutar el despliegue real en AWS (`terraform apply` + CD inicial) y registrar las URLs en el
   README.
2. Ejecutar E2E contra `prod`, Mozilla Observatory y actualizar la tabla 7.4.
3. Confirmar con la pasarela la especificación vigente de firma de integridad y webhooks antes de
   conectar credenciales reales (el adaptador ya implementa y prueba vectores conocidos).
4. Región asumida `us-east-1` por costo (parametrizable en `variables.tf`).
