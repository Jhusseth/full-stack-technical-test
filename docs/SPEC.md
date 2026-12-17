# SPEC.md — Checkout con tarjeta (FullStack Test)

> Versión: 5.0 · Estado: **as-built** — describe lo que realmente está implementado en el repositorio
> Base: enunciado "FullStack Development Test" (rev. 9/Oct/2025)
> Entorno único: `prod` (sandbox de la pasarela, sin dinero real)
> Documentos relacionados: [`README.md`](../README.md) (guía de uso y resultados) y [`docs/adr/`](adr/) (decisiones)

### Changelog v4.0 → v5.0

| Cambio | Antes (v4.0) | Ahora (v5.0) |
|--------|--------------|--------------|
| Captura de tarjeta | Widget/iframe oficial de la pasarela; el backend recibe `gatewayTransactionId` en `POST /transactions/{id}/confirm` | **Captura y validación en nuestra UI** (paso ③ del modal). Tokenización **en el navegador** con la llave pública (`GET /gateway/config`) y cobro en el backend vía `POST /transactions/{id}/pay` con `{ cardToken, installments? }` (ADR-007) |
| Flujo UI | Stepper de 3 pasos (Contacto → Entrega → Resumen y pago) | Stepper de **4 pasos** (Contacto → Entrega → Tarjeta → Resumen), con **cuotas** (1, 2, 3, 6, 12) y resumen en backdrop |
| Backdrop | Backdrop tras abrir el widget | **Backdrop de pago** bloqueante mientras se cobra, con reintento idempotente |
| Config de pasarela | Config firmada del widget en la respuesta de la transacción; parámetro SSM `widget-url` | `GET /api/v1/gateway/config` entrega `{ tokenizeUrl, publicKey }`; **sin** variable de widget ni parámetro SSM `widget-url` |
| Infraestructura | Terraform | **CloudFormation** (`infra/cloudformation/template.yaml`); Terraform queda como legado en `infra/modules` e `infra/envs` |
| CI/CD infra | `terraform fmt/plan/apply`, `TF_VAR_*`, `TF_STATE_BUCKET` | `cfn-lint` + `checkov` + changeset; `aws cloudformation deploy`; secrets `DATABASE_URL`, `GATEWAY_*`, `ORIGIN_SECRET` |
| `confirm` | Único camino de confirmación de pago | Pasa a ser **conciliación** (re-verifica en la pasarela una transacción existente) |

---

## 0. Cumplimiento del enunciado y decisiones de costo

| Requisito del enunciado | Cómo se cumple |
|-------------------------|----------------|
| SPA en ReactJS o VueJS, sin otros frameworks | React 19 + Vite + TypeScript (`strict`) |
| Mobile-first y responsiva (ref. iPhone SE 2020, 1334 × 750) | Tailwind (flexbox y grid). Pruebas en 375 × 667 y 1334 × 750; E2E con perfiles iPhone SE y Pixel 7 |
| Redux o Vuex obligatorio, alineado a Flux | Redux Toolkit (`catalog`, `cart`, `checkout`, `transaction`) + `redux-persist` |
| Datos de la transacción en estado o localStorage, de forma segura | Persistencia en localStorage (`checkout.v2`) solo de `cart.items` y de campos no sensibles de `checkout`; **nunca** datos de tarjeta ni el objeto `transaction` |
| Backend en JavaScript/TypeScript con Nest.js, Grape o Sinatra | NestJS 11 + TypeScript sobre Express 5 |
| Lógica fuera de controladores, hexagonal, ports & adapters | Capas `domain`, `application`, `infrastructure`, `presentation` por módulo (verificado con dependency-cruiser) |
| Railway Oriented Programming en casos de uso | `neverthrow` (`ResultAsync`); errores como unión discriminada `DomainError` |
| PostgreSQL o DynamoDB, modelo en README | PostgreSQL en Prisma Postgres (plan gratuito, `sslmode=require`) |
| ORM y serialización libres | Prisma ORM 6, class-validator/class-transformer (DTOs) y zod (configuración de entorno y formularios del frontend) |
| Base sembrada con productos dummy, sin endpoint de creación | `backend/prisma/seed.ts` (4 productos). No existe `POST /products` |
| Pruebas unitarias con Jest en frontend y backend, cobertura > 80 % | Jest en ambos, umbral global de 80 % en las cuatro métricas (bloquea el merge) |
| Publicar en cloud, AWS recomendado | CloudFront + S3 privado con OAC (frontend), CloudFront + EC2 `t3.micro` con ECS `networkMode: host` + Caddy (API), CloudFormation |
| Repo público en GitHub, sin el nombre de la pasarela | Se usan `PaymentGateway` / `payment-gateway` / `PAYMENT_GATEWAY_*` |
| Llaves sandbox sin exponer | AWS Systems Manager Parameter Store (`SecureString`, KMS `alias/aws/ssm`) + variables de GitHub solo para `cd-infra` |
| Flujo de negocio | Sección 2 (landing, catálogo, carrito, stepper de 4 pasos, tarjeta, resumen en backdrop, resultado) |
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
| **Tokenización en el navegador (ADR-007)** | El PAN/CVC se validan en nuestra UI pero **nunca llegan a nuestro backend**; el navegador llama a la pasarela con la llave pública y el backend solo recibe el token. Reduce el alcance PCI sin renunciar a la validación y detección de marca exigidas por el enunciado |

---

## 1. Objetivo y alcance

Tienda con landing page, catálogo con stock, carrito multi-producto y checkout con tarjeta en una
pasarela en modo **sandbox**.

**Incluye:** landing promocional, catálogo con stock, carrito multi-producto, checkout guiado en 4
pasos (contacto, entrega, tarjeta, resumen), captura y validación de tarjeta con detección
VISA/MasterCard, vencimiento MM/AA, selección de cuotas, resumen de cargos con botón de pago en
backdrop, tokenización en el navegador, pago verificado en servidor, actualización atómica de
stock, asignación de entrega, recuperación tras refresh y pantalla de resultado.

**Fuera de alcance:** creación de productos por API, pagos reales, reembolsos automáticos,
multi-bodega, autenticación de usuarios, entornos adicionales de desarrollo o staging.

---

## 2. Flujo de negocio

```
Landing (/) ──► Productos (/products) ──► Carrito (drawer) ──► Modal checkout (stepper 4 pasos)
                                                     ① Contacto → ② Entrega → ③ Tarjeta → ④ Resumen (Pagar)
                                                                                            │
                                                                                            ▼ (backdrop)
                                               Resultado (/checkout/result) ──► Volver a la tienda (stock actualizado)
```

1. **Landing (`/`):** hero con CTA, garantías, "cómo funciona", testimonios estáticos y CTA final.
   El header tiene tabs **Inicio / Productos** y el botón del carrito con contador.
2. **Productos (`/products`):** catálogo con stock real; "Agregar al carrito" y control de
   cantidades cuando el producto ya está en el carrito. Sin stock, no se puede agregar.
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
   misma `Idempotency-Key`).
6. **Resultado (`/checkout/result`):** aprobado, rechazado, error, anulado o pendiente, con número
   de transacción, productos, total, marca/últimos 4 dígitos y datos de entrega; botón "Volver a
   la tienda".

**Secuencia al pulsar "Pagar":**

1. `POST /api/v1/transactions` con las líneas del carrito (`items[]`), contacto y entrega, y la
   cabecera `Idempotency-Key`. El servidor recalcula importes y responde `PENDING` + referencia
   (`CHK-AAAAMMDD-NNNNNN-XXXXXX`, con sufijo aleatorio para no colisionar entre entornos que comparten la pasarela) + totales.
2. **Tokenización en el navegador:** el frontend obtiene la configuración pública
   (`GET /api/v1/gateway/config` → `{ tokenizeUrl, publicKey }`) y llama directamente a
   `POST {tokenizeUrl}` con la llave pública y los datos de la tarjeta → `{ id: "tok_…",
   brand, last_four }`. El PAN/CVC **nunca se envían a nuestro backend ni se guardan**.
3. `POST /api/v1/transactions/{id}/pay` con `{ cardToken, installments }`:
   - El backend valida el formato del token y las cuotas (1–36, por defecto 1).
   - `GET /v1/transactions?reference=…` (llave privada) → reintento idempotente si ya existe.
   - `GET /v1/merchants/{publicKey}` → `acceptance_token` (de un solo uso: se pide uno nuevo por cobro).
   - `POST /v1/transactions` (llave privada) con `reference`, `amount_in_cents`, `currency`,
     firma de integridad `SHA-256(reference + amountInCents + currency + integritySecret)`,
     `payment_method: { type: CARD, token, installments }`, `customer_data` y `customer_email`.
   - Si queda `PENDING`, `GET /v1/transactions/{id}` hasta estado terminal (con timeout → queda
     `PENDING` y se concilia por webhook).
   - La marca y los últimos 4 dígitos se toman de la respuesta de la pasarela
     (`payment_method.extra`), nunca del navegador.
4. El backend **verifica** referencia, monto y moneda reportados por la pasarela y aplica el
   resultado de forma atómica: `APPROVED` descuenta stock de **todas** las líneas y asigna la
   entrega; `DECLINED` / `ERROR` / `VOIDED` no tocan stock; si está aprobado pero falta stock se
   compensa con `void` y queda `VOIDED`.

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
                                              ├── tokenización directa del navegador (llave pública, HTTPS)
                                              └── webhook (HMAC-SHA256) → CloudFront → /api/v1/webhooks/payment-gateway
```

### 3.2 Origen HTTP:80 sin dominio ni ACME (ADR-004)

- CloudFront usa como origen la **IP elástica** (puerto 80, `origin_protocol_policy = "http-only"`).
  No se necesita dominio propio, DNS ni certificados para el origen.
- **Caddy** corre en la instancia (instalado por `user-data`, gestionado por systemd), escucha solo
  en el puerto 80, valida `X-Origin-Verify` y hace `reverse_proxy` a `127.0.0.1:3000`.
- **Mitigaciones obligatorias** del tramo sin TLS (ADR-004):
  1. Security Group: puerto 80 **solo** desde el prefijo administrado de CloudFront.
  2. `X-Origin-Verify`: CloudFront inyecta el valor de `/prod/origin-secret`; lo validan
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
├── .tools/                   # binario de terraform para ejecución local (legado)
├── docs/
│   ├── adr/                  # ADR-001 … ADR-008
│   ├── design-system/        # guía visual (MASTER.md)
│   ├── postman/checkout.postman_collection.json
│   ├── openapi.json          # exportado desde Swagger
│   └── SPEC.md               # este documento
├── frontend/                 # React 19 + Vite + TypeScript
├── backend/                  # NestJS 11 + TypeScript + Prisma
├── e2e/                      # Playwright (Chromium, Firefox, WebKit, iPhone SE, Pixel 7)
├── infra/
│   ├── cloudformation/       # infraestructura vigente (template.yaml + scripts + README)
│   ├── modules/              # Terraform legado
│   └── envs/prod/            # Terraform legado (único entorno)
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
| Framework | React 19 + Vite + TypeScript (`strict: true`) |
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
├── domain/            # Tipos, cálculo estimado de cargos (pricing), dominio de tarjeta
│                      # (Luhn, detección VISA/MasterCard/AMEX/Diners, formateo, vencimiento MM/AA)
├── application/
│   ├── ports/         # CatalogPort, PaymentPort, TokenizeCardPort, StoragePort
│   └── usecases/      # loadCatalog, startCheckout, recoverCheckout
├── infrastructure/
│   ├── http/          # api-client, HttpCatalogAdapter, HttpPaymentAdapter (/api/v1)
│   ├── gateway/       # tokenize-card.adapter.ts (llamada directa a la pasarela con llave pública)
│   └── storage/       # LocalStorageAdapter (sin datos sensibles)
├── store/             # Slices: catalog, cart, checkout, transaction; thunks; persist config
├── features/          # Pantallas: landing, products, cart, checkout (modal + backdrop), result
├── shared/            # config/env, ui (Button, Modal, Backdrop, Stepper, Alert, ProductImage…)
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
  estado real (reanudación del checkout).
- Antes del resumen se revalida stock y se avisa si cambió; al volver a la tienda se recarga el
  stock.
- La `Idempotency-Key` y el `requestFingerprint` se guardan junto con el checkout para que un
  reintento no duplique el cobro.

### 5.4 Captura de tarjeta (en nuestra UI + tokenización en el navegador)

| Regla | Implementación |
|-------|----------------|
| Quién captura la tarjeta | Nuestra UI, paso ③ del modal (`CheckoutModal`): número, titular, vencimiento MM/AA, CVC y cuotas |
| Validación de tarjeta | Dominio propio (`frontend/src/domain/card.ts`) + zod: **Luhn**, longitud, detección de marca **VISA / MasterCard** (con logo) y AMEX/Diners, vencimiento no vencido, CVC 3–4 dígitos, titular |
| Dónde viven los datos | Solo en el estado local del componente (memoria). **Nunca** en Redux, `localStorage`, logs ni en el backend |
| Tokenización | El frontend pide `GET /api/v1/gateway/config` (`{ tokenizeUrl, publicKey }`) y llama directamente a `POST {tokenizeUrl}` por HTTPS con la llave pública; recibe el token (`tok_…`) |
| Datos que van al backend | Solo `{ cardToken }` (y las cuotas) en `POST /transactions/{id}/pay`. Nuestro backend nunca ve PAN/CVC |
| Firma de integridad | `SHA-256(reference + amountInCents + currency + integritySecret)` calculada **siempre en el backend**; el secreto nunca llega al navegador |
| Cuotas | Selector 1, 2, 3, 6 o 12 en el paso ③; se muestran en el resumen y se envían al backend (que acepta 1–36, por defecto 1) |
| Variables de build | Solo `VITE_API_BASE_URL` (por defecto `/api/v1`). **No hay** variables `VITE_*` de pasarela |
| Error de pasarela | El backdrop muestra el error y ofrece reintentar con la misma transacción e `Idempotency-Key` |

### 5.5 Diseño responsivo y rendimiento

- Mobile-first. Pruebas en 375 × 667 y 1334 × 750; E2E en perfiles iPhone SE y Pixel 7 verificando
  que no hay desbordamiento horizontal.
- Ningún elemento se sale del viewport. Sin anchos fijos. Modal, drawer y backdrop se adaptan.
- Imágenes con `width`, `height`, `aspect-ratio` y `loading="lazy"` fuera de pantalla.
- Iconos como SVG locales; sin emojis como iconos.
- Objetivos táctiles ≥ 48 px, foco visible y `prefers-reduced-motion` respetado.
- Paleta *trust navy + gold*; guía en `docs/design-system/checkout-platform/MASTER.md`.
- Objetivo Lighthouse móvil ≥ 90 en rendimiento y accesibilidad.
- Backdrop Material Design (`shared/ui/Backdrop.tsx`) bloqueante durante el cobro y para el error.

### 5.6 Seguridad en el cliente

- Sin `dangerouslySetInnerHTML`.
- Sin datos de tarjeta en consola, errores, analítica ni localStorage.
- La API se llama con ruta relativa (`/api/v1`), mismo origen que la SPA.
- Del backend solo se recibe configuración pública de tokenización (`tokenizeUrl`, `publicKey`);
  las llaves privadas y secretos nunca llegan al navegador.
- CSP restrictiva en CloudFront (sin `unsafe-inline` innecesario; permite la conexión HTTPS a la
  pasarela para tokenizar).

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
        │   ├── domain/                 # Transaction, máquina de estados, checkout-validation, payment-signature
        │   ├── application/
        │   │   ├── ports/              # TransactionRepositoryPort, PaymentGatewayPort
        │   │   └── use-cases/          # CreateTransaction, PayWithCard, ConfirmPayment, GetTransaction
        │   ├── infrastructure/         # PrismaTransactionRepository, HttpPaymentGatewayAdapter
        │   └── presentation/           # TransactionsController, GatewayConfigController, DTOs, presenter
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
  | { kind: 'GATEWAY_REJECTED'; gatewayStatus: number; gatewayType: string | null; reason: string }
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
| POST | `/transactions` | Crea transacción `PENDING` con `items[]`, recalcula importes. Requiere `Idempotency-Key`. | 201 + `Location` (200 en replay) | 400, 404, 409 |
| GET | `/transactions/{id}` | Estado actual (recuperación tras refresh) | 200 | 400, 404 |
| GET | `/gateway/config` | Config pública de tokenización: `{ tokenizeUrl, publicKey }` (sin secretos) | 200 | — |
| POST | `/transactions/{id}/pay` | Recibe `{ cardToken, installments? }`, llama al API de la pasarela y aplica estado, stock y entrega | 200 | 400, 404, 409, 502 |
| POST | `/transactions/{id}/confirm` | Re-verifica en la pasarela una transacción por su id (conciliación) | 200 | 400, 404, 409, 502 |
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
  "currency": "COP"
}
```

Pago con tarjeta tokenizada (sandbox). El token se obtiene en el navegador llamando directamente a
la pasarela (`POST {tokenizeUrl}` con la llave pública de `/gateway/config`):

```http
POST /api/v1/transactions/e7a1c0de-.../pay
Content-Type: application/json

{
  "cardToken": "tok_test_1234567890abcdef",
  "installments": 3
}
```

`installments` es opcional (entero 1–36, por defecto 1); el frontend ofrece 1, 2, 3, 6 o 12. El
backend **nunca** recibe PAN, CVC ni fecha de la tarjeta: si se intenta enviar
`{ "card": { "number": … } }`, el `ValidationPipe` global lo rechaza con 400.

### 6.5 Validaciones de negocio

| Escenario | Comportamiento |
|-----------|----------------|
| Stock insuficiente de cualquier línea al crear | 409 `OUT_OF_STOCK` con el producto afectado; no se crea transacción |
| Carrito vacío, producto repetido o cantidad fuera de 1–10 | 400 `VALIDATION_FAILED` |
| El cliente envía un precio (`totalCents`, `unitPriceCents`, `lineTotalCents`) | Se acepta en el DTO y **se ignora**; el servidor recalcula desde la BD |
| El orden de los ítems cambia | El `requestHash` ordena por `productId`; la misma `Idempotency-Key` sigue siendo válida |
| Reintento por timeout con la misma `Idempotency-Key` y cuerpo | Devuelve la misma transacción (200) sin duplicar |
| Misma clave con otro cuerpo | 409 `IDEMPOTENCY_KEY_REUSED` (`requestHash` distinto) |
| Tarjeta con número inválido (Luhn/longitud), mes/año inválido o vencido, CVC o titular inválidos | Validación en el paso ③ del modal (Zod + dominio) antes de tokenizar; no se llama a la pasarela |
| `cardToken` ausente o con formato inválido (no `tok_…`) | 400 `Solicitud inválida`; no se consulta la pasarela |
| `installments` fuera de 1–36 o no entero | 400 `VALIDATION_FAILED`; no se consulta la pasarela |
| El cliente intenta enviar PAN/CVC al backend (`card{…}`) | 400 por whitelist estricto; nuestro backend nunca acepta datos de tarjeta |
| Pagar/confirmar una transacción ya procesada | 409 `ALREADY_PROCESSED` sin volver a consultar/cobrar en la pasarela |
| Pasarela caída / timeout al pagar o consultar | La transacción queda `PENDING`; 3 reintentos con backoff en el adaptador; 502 `GATEWAY_UNAVAILABLE` |
| La pasarela rechaza la petición (4xx, p. ej. 422 `INPUT_VALIDATION_ERROR`) | La transacción queda `PENDING`; 502 `GATEWAY_REJECTED` con el motivo real de la pasarela en `detail` |
| La pasarela reporta otra referencia/monto/moneda | 409 `GATEWAY_TRANSACTION_MISMATCH`; no se toca stock |
| Tarjeta rechazada | `DECLINED` con el mensaje de la pasarela, sin cambios en stock ni entrega |
| Aprobado pero sin stock en alguna línea entre pasos | Se revierte el descuento de las líneas anteriores → `void` en la pasarela → `VOIDED` (compensación) |
| Descuento de stock | `UPDATE products SET stock = stock - $1, version = version + 1 WHERE id = $2 AND stock >= $1` por línea, todo dentro de una misma transacción Prisma (todo o nada), solo tras confirmar `APPROVED` con la pasarela |
| Firma de webhook inválida | 401 `INVALID_WEBHOOK_SIGNATURE` |
| Correo o dirección inválidos | 400 `VALIDATION_FAILED` con detalle por campo |
| Ráfagas de peticiones | `@nestjs/throttler` por IP real (`trust proxy`): 120/min general, 60/min config, 20/min creación, 20/min pago/confirmación, 300/min webhook |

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
  al crear la transacción; `Transaction` no tiene `productId` ni `quantity`. La migración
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
  la pasarela (o se derivan de la tarjeta validada si no vienen).

### 6.7 Configuración y secretos (Parameter Store)

**Parameter Store SecureString** guarda los secretos (nivel estándar gratuito, cifrado con la clave
KMS administrada por AWS `alias/aws/ssm`).

| Parámetro (ruta) | Tipo | Uso |
|------------------|------|-----|
| `/prod/database-url` | SecureString | `DATABASE_URL` (con `sslmode=require`) |
| `/prod/gateway/private-key` | SecureString | Llave privada de la pasarela |
| `/prod/gateway/integrity-secret` | SecureString | Firma de integridad SHA-256 |
| `/prod/gateway/events-secret` | SecureString | Verificación HMAC de webhooks |
| `/prod/origin-secret` | SecureString | Header `X-Origin-Verify` (32+ bytes aleatorios) |
| `/prod/gateway/public-key` | String | Llave pública del ambiente (se entrega al navegador en `/gateway/config`) |
| `/prod/gateway/base-url` | String | URL base `/v1` de la pasarela sandbox |

- La definición de tarea de ECS referencia los parámetros con `secrets: [{ name, valueFrom: <ARN> }]`.
  El agente de ECS los lee al iniciar la tarea.
- El rol de ejecución de la tarea tiene `ssm:GetParameters` solo sobre `/prod/*` y
  `kms:Decrypt` sobre la clave de SSM.
- Configuración tipada y validada con zod al arrancar (`backend/src/shared/config/configuration.ts`):
  si falta una variable o es inválida, el proceso no inicia. En `NODE_ENV=production` la
  verificación de origen no puede desactivarse.
- Variables de entorno del backend (nombres, sin valores): `NODE_ENV`, `HOST`, `PORT`,
  `DATABASE_URL`, `TRUST_PROXY`, `LOG_LEVEL`, `ORIGIN_VERIFY_ENABLED`, `ORIGIN_SECRET`,
  `ENABLE_DOCS`, `PAYMENT_GATEWAY_BASE_URL`, `PAYMENT_GATEWAY_PUBLIC_KEY`,
  `PAYMENT_GATEWAY_PRIVATE_KEY`, `PAYMENT_GATEWAY_INTEGRITY_SECRET`,
  `PAYMENT_GATEWAY_EVENTS_SECRET`, `PAYMENT_GATEWAY_TIMEOUT_MS`, `RATE_LIMIT_TTL_MS`,
  `RATE_LIMIT_LIMIT`, `PAYMENT_RATE_LIMIT_LIMIT`.
- `.env` en `.gitignore`. `.env.example` lista nombres sin valores reales.
- Las llaves no se escriben en el repositorio ni en logs. **La llave pública de tokenización no se
  inyecta en el build del frontend**: el backend la entrega en runtime en `GET /gateway/config`.

**Nota:** los parámetros estándar tienen límite de 4 KB por valor. Las llaves caben de sobra.

### 6.8 Seguridad (OWASP Top 10 2025 y ASVS) — ver ADR-005

**Verificación de origen (sin ALB ni WAF, origen HTTP:80 según ADR-004)**
- El Security Group de la instancia permite el puerto 80 solo desde el prefijo administrado
  `com.amazonaws.global.cloudfront.origin-facing`. Nadie más puede llegar al origen.
- CloudFront añade el header `X-Origin-Verify` con el valor de `/prod/origin-secret`.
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

**Pago con tarjeta tokenizada y datos sensibles (ADR-007)**
- Los datos de tarjeta se capturan y validan en el paso ③ del modal y **se tokenizan en el
  navegador** llamando directamente a la pasarela por HTTPS con la llave pública obtenida de
  `GET /api/v1/gateway/config`. El PAN/CVC **nunca llegan a nuestro backend**: en
  `POST /api/v1/transactions/{id}/pay` solo viaja `{ cardToken, installments? }`.
- El backend valida el formato del token, crea la transacción en la pasarela con la llave privada
  y la firma de integridad, y no persiste ni registra datos de tarjeta (pino enmascara además
  `req.body.card` y `req.body.card.*` como defensa en profundidad).
- Del pago solo se guardan `cardBrand` y `cardLast4` que devuelve la pasarela
  (`payment_method.extra`), nunca valores enviados por el navegador.
- La tarjeta tampoco se guarda en Redux ni en `localStorage`.
- El resultado que reporta el navegador no se usa para decidir: el backend consulta/verifica la
  transacción en la pasarela (referencia, monto y moneda) antes de tocar stock, entrega o estado.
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
- Enmascaramiento de `email`, `phone`, `card`, `card.*`, `authorization`, `x-origin-verify`,
  `x-event-checksum`, `*secret*`, `*key*`.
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
          │ Integración    │  Backend: Supertest sobre AppModule real + Testcontainers PostgreSQL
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
- Dominio de tarjeta: Luhn, detección VISA/MasterCard/AMEX/Diners, formateo, normalización.
- Esquemas Zod: contacto, entrega y tarjeta con vencimiento MM/AA y cuotas.
- Adaptadores HTTP (fetch, ProblemDetail, errores de red, `X-Request-Id`).
- Adaptador de tokenización: config pública cacheada, llamada directa a la pasarela con llave
  pública, mapeo de errores sin filtrar la tarjeta.
- `localStorage` con fallback; slices y thunks (`cart`, `checkout`, idempotencia, reintentos,
  recuperación, pago con tarjeta sin persistirla).
- `Stepper`, landing, catálogo, drawer del carrito (cantidades, stock, Escape, estado vacío).
- `CheckoutModal`: validación de cada paso, marca detectada, "Atrás" conserva datos, resumen en
  backdrop con cuotas, error inline, error de pasarela con reintento, reanudación tras refresh.
- Pantalla de resultado por estado y `CheckoutRecovery`.
- Render sin desbordamiento horizontal a 375 px.

**Backend (Jest + Supertest + Testcontainers)**
- Dominio: cálculo de cargos, máquina de estados, validaciones de checkout, firma de integridad,
  ROP.
- Casos de uso con puertos simulados: stock insuficiente, idempotencia, pago con token de tarjeta
  (cuotas incluidas), confirmación verificada contra la pasarela, compensación, webhook.
- Adaptador de pasarela: acceptance token nuevo por cobro, creación de transacción con token, polling,
  consulta GET con fallback de llave pública a privada, timeouts, 5xx, reintentos, respuestas no
  reintentables, extracción de marca/last4 de `payment_method.extra`, firma con vectores conocidos.
- Guard de origen: sin header o con valor incorrecto → 403.
- Controladores: códigos del contrato y formato `ProblemDetail`.
- Webhook: firma válida e inválida.
- Integración HTTP con `AppModule` real (guards, throttler, Helmet, Swagger, `/gateway/config` sin
  secretos, `/metrics`).
- Concurrencia (PostgreSQL real): 20 compras simultáneas sobre stock 5 → exactamente 5 aprobadas y
  stock final 0; compra multi-producto atómica (stock A=3, B=2 → exactamente 2 aprobadas); los
  `CHECK` impiden stock negativo y precio 0.
- Reglas de arquitectura con dependency-cruiser.

**E2E (Playwright, bonus)**
- Flujo completo (landing → productos → carrito → modal de 4 pasos con tarjeta y cuotas →
  resumen y pago → resultado) en Chromium, Firefox, WebKit, iPhone SE y Pixel 7.
- Recarga de página en el resultado, validación paso a paso y verificación de que no hay
  desbordamiento horizontal.
- Se ejecuta contra `prod` desplegado (sandbox) y en local con Docker Compose (`E2E_BASE_URL`).

### 7.4 Resultados en el README

Snapshot actual en `README.md` §6 (fuente de verdad, se actualiza en cada ejecución):

| Fecha | Frontend (líneas / ramas) | Backend (líneas / ramas) | Unitarias OK | E2E OK |
|-------|---------------------------|--------------------------|--------------|--------|
| 2026-12-16 | 98.24 % / 94.61 % | 99.37 % / 86.56 % | 147 front + 277 back (3 skipped) | Pendiente de ejecutar contra `prod` (requiere despliegue) |

---

## 8. Infraestructura como código (CloudFormation)

- Plantilla única: `infra/cloudformation/template.yaml` (CloudFormation gestiona su propio estado,
  sin bucket de estado). Terraform anterior se conserva como legado en `infra/modules` e
  `infra/envs`.
- **Un solo entorno** (`prod`), con parámetros `Project`, `Environment`, `Owner`,
  `AvailabilityZone`, `InstanceType`, `PriceClass`, `ImageTag`, `AlertEmail`,
  `CloudFrontPrefixListId`, `GatewayBaseUrl`, `GatewayPublicKey`, `DatabaseUrl`,
  `GatewayPrivateKey`, `GatewayIntegritySecret`, `GatewayEventsSecret`, `OriginSecret`.
- Scripts: `changeset-preview.sh` (vista previa sin ejecutar) y `delete-stack.sh` (cierre).
- Etiquetas: `project = checkout-platform`, `environment = prod`, `owner`, `managed_by = cloudformation`.

### 8.1 Recursos

| Área | Recursos | Notas |
|------|----------|-------|
| Red | VPC, 1 subred pública, Internet Gateway, Security Group | Sin NAT Gateway. Ingreso: **80 solo desde el prefijo de CloudFront**; sin puerto 22 |
| Edge | Distribución CloudFront con dos orígenes (S3 y EIP en **HTTP:80**), comportamientos `/api/*` (sin caché) y `/*`, OAC, response headers policy, origin request policy, header `X-Origin-Verify` | Dominio predeterminado `*.cloudfront.net` |
| Frontend hosting | Bucket S3 privado con cifrado, versionado y política que solo permite CloudFront vía OAC | — |
| Backend host | EIP, launch template con AMI ECS optimizada para Amazon Linux 2023 (por SSM), ASG `min=1 max=1` con **t3.micro**, user-data (asocia la EIP, instala y configura Caddy en :80 y el agente de CloudWatch) | Volumen raíz gp3 de 20 GiB. Rol de instancia con `ec2:AssociateAddress` solo sobre su EIP. Sin llave SSH |
| ECS | Cluster, capacity provider, definición de tarea (`networkMode: host`, escucha en `127.0.0.1:3000`), servicio, tarea de migración | Rol de ejecución con acceso solo a `/prod/*` |
| ECR | Repositorio inmutable con escaneo al subir y política de retención | — |
| Parámetros | Parámetros SecureString y String de 6.7 | Clave KMS administrada por AWS |
| Observabilidad | Log groups, dashboard, alarmas, SNS | Namespace `CheckoutPlatform` |
| GitHub OIDC | Proveedor OIDC y rol de despliegue limitado al repo y a `master` | Sin llaves de larga duración |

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

Para cerrar al terminar: `bash infra/cloudformation/scripts/delete-stack.sh prod-checkout-platform`
(o `cd-infra` con `confirm_destroy=DESTROY`) y liberar la EIP.

### 8.4 Base de datos

Prisma Postgres (plan gratuito). La cadena de conexión se guarda en `/prod/database-url`
(SecureString) con `sslmode=require`. El tráfico sale por internet, cifrado con TLS.

---

## 9. CI/CD con GitHub Actions

### 9.1 Workflows

| Workflow | Disparador | Pasos |
|----------|------------|-------|
| `ci-frontend.yml` | push (excepto `master`) y PR con cambios en `frontend/**` | push: `pnpm install --frozen-lockfile` → Jest con cobertura · PR: además ESLint → Prettier `--check` → Stylelint → `tsc --noEmit` → `pnpm audit --audit-level=high` → build |
| `ci-backend.yml` | push (excepto `master`) y PR con cambios en `backend/**` | push: `pnpm install --frozen-lockfile` → Prisma generate → Jest cobertura · PR: además Prisma validate → ESLint → Prettier `--check` → `tsc --noEmit` → Testcontainers → dependency-cruiser → `pnpm audit` → build → Docker + Trivy |
| `ci-e2e.yml` | Tras `cd-frontend` (workflow_run) o manual | Playwright en Chromium, Firefox y WebKit + perfiles móviles contra `prod`. Sube reportes como artefacto |
| `ci-infra.yml` | PR con cambios en `infra/cloudformation/**` | `cfn-lint infra/cloudformation/template.yaml` → `checkov` (framework `cloudformation`) → changeset de solo lectura (si hay rol OIDC) |
| `codeql.yml` | PR (`master`, `develop`, `certification`), push a `master` y semanal | CodeQL `javascript-typescript` (SARIF como artefacto) |
| `cd-backend.yml` | Push a `master` (`backend/**`) o manual | Build con etiqueta del SHA → push a ECR → **tarea puntual de migración** (`prisma migrate deploy`) → registrar nueva definición de tarea → `update-service` con `wait services-stable` → smoke test de `/api/v1/health/readiness` |
| `cd-frontend.yml` | Push a `master` (`frontend/**`) o manual | Build → `aws s3 sync` (assets `immutable`, `index.html` `no-cache`) → invalidación de CloudFront → comprobación de cabeceras con `curl` |
| `cd-infra.yml` | `workflow_dispatch` (entorno `prod` con aprobación) | `preview` (changeset sin ejecutar) / `deploy` (`aws cloudformation deploy`) / `delete-stack` (solo escribiendo `DESTROY`) |

### 9.2 Reglas del pipeline

- AWS con **OIDC**. No hay llaves de AWS en GitHub.
- Acciones de terceros fijadas por SHA de commit.
- Permisos mínimos por job (`contents: read` por defecto; `id-token: write` donde se despliega).
- **Un solo entorno de GitHub: `prod`**, con aprobación manual para `cd-infra`.
- **Variables de repositorio (no secretas):** `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`,
  `ECS_CLUSTER`, `ECS_SERVICE`, `TASK_FAMILY`, `GATEWAY_BASE_URL`, `GATEWAY_PUBLIC_KEY`, `SPA_BUCKET`,
  `CLOUDFRONT_DISTRIBUTION_ID`, `APP_URL`.
- **GitHub Secrets (solo para `cd-infra`/`cd-backend` como variables de entorno, nunca en código):** `DATABASE_URL`,
  `GATEWAY_PRIVATE_KEY`, `GATEWAY_INTEGRITY_SECRET`, `GATEWAY_EVENTS_SECRET`, `ORIGIN_SECRET`.
  Ninguna llave de la pasarela ni `DATABASE_URL` se exponen a los workflows de aplicación.
- Caché de pnpm y de Docker. `concurrency` por rama.
- Protección de `master`: CI obligatorio, revisión obligatoria, historial lineal, sin push directo.
- Dependabot para pnpm, GitHub Actions, Docker y Terraform.

### 9.3 Linters y calidad

| Área | Herramientas |
|------|--------------|
| TypeScript | ESLint (typescript-eslint, react-hooks, jsx-a11y en frontend), Prettier, `tsc --noEmit` |
| CSS | Stylelint |
| Arquitectura | dependency-cruiser |
| Infraestructura | `cfn-lint`, `checkov` |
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
    `X-Request-Id`, `X-Origin-Verify`) y sin reenviar `Host`.
  - Header personalizado `X-Origin-Verify` hacia el origen (6.8); Caddy y NestJS lo validan.
- **Métodos permitidos hacia `/api/*`:** GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE.
- **Compresión** activada en CloudFront.
- **Respuestas de error del origen:** no se cachean.
- **Tokenización:** el navegador llama por HTTPS a `POST {tokenizeUrl}` de la pasarela
  (`PAYMENT_GATEWAY_BASE_URL` + `/tokens/cards`, entregado por `/gateway/config`); la CSP de
  CloudFront permite ese origen en `connect-src`.

---

## 11. README.md (requisitos de la rúbrica)

El [`README.md`](../README.md) cubre:

1. Descripción, alcance y decisiones (enlace a `docs/adr/`), incluido el motivo de no usar ALB y
   del origen HTTP:80.
2. Diagramas (Mermaid) de arquitectura y secuencia del pago.
3. Modelo de datos: ER y esquema Prisma resumido.
4. Contrato de la API: Swagger UI, `docs/openapi.json` y colección de Postman.
5. Ejecución local con Docker Compose, comandos de frontend y backend, y seed.
6. Pruebas y cobertura (tabla 7.4).
7. Pipeline CI/CD y lista de nombres de secretos y parámetros (sin valores).
8. URL de CloudFront, URL de la API (`/api/v1`) y resultado de Mozilla Observatory.
9. Controles de seguridad OWASP Top 10 2025, HTTPS, cabeceras y pago con tarjeta tokenizada.
10. Limitaciones y trabajo futuro.

---

## 12. Estado de ejecución

| Fase | Entregable | Estado | Evidencia |
|------|------------|--------|-----------|
| 0. Fundamentos | Repo público, README, ADR, linters, commitlint, plantillas | **Hecho** | `README.md`, `docs/adr/ADR-001…008`, `.husky`, `.github` |
| 1. Infra base | CloudFormation `prod`: VPC, OIDC, ECR, SSM, CloudFront, ECS, alarmas | **Hecho (código); despliegue según `cd-infra`** | `infra/cloudformation/template.yaml`, `infra/cloudformation/scripts` |
| 2. Backend dominio | `domain` y `application` con ROP y pruebas | **Hecho** | `backend/src/modules/*`, specs |
| 3. Backend adaptadores | Prisma, migraciones, seed, controladores, pasarela HTTP, webhooks, guard de origen, `/gateway/config` | **Hecho** | `backend/src/modules/*/infrastructure`, `test/db.integration.spec.ts` |
| 4. Frontend núcleo | Store, landing, catálogo, carrito, schemas con zod, persistencia | **Hecho** | `frontend/src/store`, `features/*`, `domain/*` |
| 5. Frontend pago | Modal stepper 4 pasos, tarjeta con Luhn/marca/cuotas, tokenización en navegador, backdrop, resultado, recuperación tras refresh | **Hecho** | `features/checkout`, `features/result`, `infrastructure/gateway`, `app/CheckoutRecovery.tsx` |
| 6. Despliegue | EIP, ASG t3.micro con Caddy (HTTP:80), CloudFront con dos orígenes, ECS, workflows CD, CloudFormation | **Hecho (código y workflows); registrar URL de CloudFront en README** | `infra/cloudformation/template.yaml`, `.github/workflows/cd-*` |
| 7. Seguridad y observabilidad | Cabeceras, origen verificado, logs, métricas, alarmas, ADR-005 | **Hecho (código); verificación en prod y Observatory pendientes** | `shared/{origin,security,logging,metrics}`, plantilla CloudFormation |
| 8. E2E y cierre | Playwright 5 proyectos, README, Postman, `delete-stack.sh` al final | **E2E escrito; pendiente ejecutar contra prod y cerrar recursos** | `e2e/tests/checkout.spec.ts`, `docs/postman/` |

**Pendiente de ejecución (no de código):**
1. Registrar en README §8 la URL de CloudFront del stack desplegado.
2. Ejecutar la suite E2E contra la URL de CloudFront y registrar el resultado en README §6.
3. Ejecutar Mozilla Observatory y anotar la calificación en README §8.
4. Al terminar la evaluación, `delete-stack.sh` (o `cd-infra` con `confirm_destroy=DESTROY`) y
   liberar la EIP.

---

## 13. Definición de terminado

- [x] Flujo completo (landing, catálogo, carrito, stepper de 4 pasos con tarjeta y cuotas,
      resumen en backdrop, resultado) implementado, con recuperación tras refresh.
- [x] La transacción pasa por `PENDING` y termina en `APPROVED`, `DECLINED`, `ERROR` o `VOIDED`,
      con stock y entrega consistentes (probado con PostgreSQL real y concurrencia).
- [x] Ningún dato sensible en logs, base de datos, localStorage ni respuestas de la API; el
      PAN/CVC nunca llega al backend.
- [x] Cobertura ≥ 80 % en frontend y backend, con resultados en el README.
- [x] Linters, dependency-cruiser y pruebas en verde en los workflows de PR (configurados).
- [x] Despliegue automático desde `master` a `prod` con OIDC y sin llaves en el repositorio
      (workflows y CloudFormation listos).
- [x] El origen no responde a peticiones que no vengan de CloudFront ni tengan el header correcto
      (SG + Caddy + guard de NestJS).
- [x] HTTPS de extremo a extremo para el visitante y cabeceras de seguridad configuradas.
- [x] Repositorio sin el nombre de la pasarela en código ni README; commitlint y convenciones.
- [ ] URL de CloudFront registrada en el README.
- [ ] E2E ejecutado contra `prod` y Mozilla Observatory medido.
- [ ] `delete-stack.sh` ejecutado al finalizar.

---

## 14. Mapa de la rúbrica

| Criterio | Puntos | Cómo se cubre |
|----------|--------|---------------|
| README completo | 5 | Sección 11 y `README.md` |
| Imágenes rápidas y sin desbordes | 5 | 5.5 |
| Flujo de pago completo | 20 | Secciones 2, 5 y 6.4 (captura y validación en UI, tokenización en navegador, backdrop y resultado) |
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
5. Pago directo con tarjeta: captura y validación en nuestra UI, tokenización en el navegador con
   llave pública y cobro en el backend con el token (`POST /transactions/{id}/pay`); el PAN/CVC
   nunca llega a nuestro backend (ADR-007).
6. Carrito multi-producto con `TransactionItem` y stock condicional atómico por línea (ADR-008).
7. Jest en frontend y backend con cobertura ≥ 80 %; Playwright como bonus (5 proyectos).
8. Un solo entorno: `prod`, con sandbox de la pasarela. Rama principal `master`.
9. Infraestructura gestionada con CloudFormation (`infra/cloudformation/template.yaml`).

**Pendiente**
1. Registrar la URL de CloudFront del stack desplegado en README §8.
2. Ejecutar E2E contra `prod`, Mozilla Observatory y actualizar la tabla 7.4.
3. Región asumida `us-east-1` por costo (parametrizable en la plantilla).
