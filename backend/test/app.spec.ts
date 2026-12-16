import { createHash, createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { Customer, type CustomerProps } from '../src/modules/customers/domain/customer';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
  type UpsertCustomerData,
  type UpsertCustomerResult,
} from '../src/modules/customers/application/ports/customer.repository.port';
import { Product, type ProductProps } from '../src/modules/products/domain/product';
import {
  PRODUCT_REPOSITORY,
  type ProductRepositoryPort,
} from '../src/modules/products/application/ports/product.repository.port';
import {
  DELIVERY_REPOSITORY,
  type DeliveryRepositoryPort,
  type DeliveryView,
} from '../src/modules/deliveries/application/ports/delivery.repository.port';
import {
  TRANSACTION_REPOSITORY,
  type CompletePaymentResult,
  type CreateTransactionRecord,
  type IdempotencyLookup,
  type StatusPatch,
  type TransactionRepositoryPort,
} from '../src/modules/transactions/application/ports/transaction.repository.port';
import {
  PAYMENT_GATEWAY,
  type ChargeCardTokenCommand,
  type GatewayTransactionView,
  type PaymentGatewayPort,
} from '../src/modules/transactions/application/ports/payment-gateway.port';
import {
  Transaction,
  type TransactionProps,
  type TransactionStatus,
} from '../src/modules/transactions/domain/transaction';
import { PrismaService } from '../src/shared/prisma/prisma.service';

const ORIGIN_SECRET = 'integration-origin-secret-123456';
const EVENTS_SECRET = 'events_test_secret';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const SECOND_PRODUCT_ID = '55555555-5555-4555-8555-555555555555';
const MISSING_ID = '99999999-9999-4999-8999-999999999999';
const IDEM_KEY = 'idem-key-12345678';

class InMemoryStore {
  products = new Map<string, Product>();
  customers = new Map<string, Customer>();
  transactions = new Map<string, Transaction>();
  deliveries = new Map<string, DeliveryView>();
  sequence = 0;
  gatewayCalls = 0;
  gatewayMode: 'OK' | 'THROW' = 'OK';
  lastCharge: ChargeCardTokenCommand | null = null;
  gatewayView: GatewayTransactionView = {
    id: 'gw-integration-1',
    status: 'APPROVED',
    reference: 'CHK-0',
    amountCents: 0,
    currency: 'COP',
    statusMessage: null,
  };

  constructor() {
    this.reset();
  }

  reset(): void {
    this.products.clear();
    this.customers.clear();
    this.transactions.clear();
    this.deliveries.clear();
    this.sequence = 0;
    this.gatewayCalls = 0;
    this.gatewayMode = 'OK';
    this.lastCharge = null;
    this.gatewayView = {
      id: 'gw-integration-1',
      status: 'APPROVED',
      reference: 'CHK-0',
      amountCents: 0,
      currency: 'COP',
      statusMessage: null,
    };
    const productProps: ProductProps = {
      id: PRODUCT_ID,
      sku: 'AUR-001',
      name: 'Audífonos Aurora Pro',
      description: 'Cancelación activa de ruido',
      imageUrl: null,
      priceCents: 25_000_000,
      stock: 5,
      version: 0,
    };
    this.products.set(PRODUCT_ID, Product.fromPersistence(productProps));
    const secondProps: ProductProps = {
      id: SECOND_PRODUCT_ID,
      sku: 'TEC-002',
      name: 'Teclado mecánico Nórdico 75',
      description: 'Teclado compacto',
      imageUrl: null,
      priceCents: 10_000_000,
      stock: 4,
      version: 0,
    };
    this.products.set(SECOND_PRODUCT_ID, Product.fromPersistence(secondProps));
  }

  productRepo(): ProductRepositoryPort {
    return {
      findAll: async () => [...this.products.values()],
      findById: async (id) => this.products.get(id) ?? null,
    };
  }

  customerRepo(): CustomerRepositoryPort {
    return {
      findById: async (id) => this.customers.get(id) ?? null,
      findByEmail: async (email) =>
        [...this.customers.values()].find((c) => c.email === email) ?? null,
      upsertByEmail: async (data: UpsertCustomerData): Promise<UpsertCustomerResult> => {
        const existing = [...this.customers.values()].find((c) => c.email === data.email);
        if (existing) {
          const updated = Customer.fromPersistence({
            id: existing.id,
            email: data.email,
            fullName: data.fullName,
            phone: data.phone,
          });
          this.customers.set(updated.id, updated);
          return { customer: updated, created: false };
        }
        this.sequence += 1;
        const props: CustomerProps = {
          id: `22222222-2222-4222-8222-2222222222${String(this.sequence).padStart(2, '0')}`,
          email: data.email,
          fullName: data.fullName,
          phone: data.phone,
        };
        const created = Customer.fromPersistence(props);
        this.customers.set(created.id, created);
        return { customer: created, created: true };
      },
    };
  }

  deliveryRepo(): DeliveryRepositoryPort {
    return {
      findByTransactionId: async (transactionId) => this.deliveries.get(transactionId) ?? null,
    };
  }

  transactionRepo(): TransactionRepositoryPort {
    const toRecord = (tx: Transaction): TransactionProps => tx.toProps();
    return {
      findById: async (id) => this.transactions.get(id) ?? null,
      findByReference: async (reference) =>
        [...this.transactions.values()].find((t) => t.reference === reference) ?? null,
      findByGatewayTransactionId: async (gatewayId) =>
        [...this.transactions.values()].find((t) => t.gatewayTransactionId === gatewayId) ?? null,
      findByIdempotencyKey: async (key): Promise<IdempotencyLookup | null> => {
        const found = [...this.transactions.values()].find((t) => t.idempotencyKey === key);
        return found ? { transaction: found, requestHash: found.requestHash } : null;
      },
      nextReference: async (now) => {
        this.sequence += 1;
        const date = now.toISOString().slice(0, 10).replace(/-/g, '');
        return `CHK-${date}-${String(this.sequence).padStart(6, '0')}`;
      },
      create: async (record: CreateTransactionRecord) => {
        const now = new Date();
        const tx = Transaction.fromPersistence({
          id: record.id,
          reference: record.reference,
          idempotencyKey: record.idempotencyKey,
          requestHash: record.requestHash,
          customerId: record.customerId,
          items: record.items,
          productAmountCents: record.productAmountCents,
          baseFeeCents: record.baseFeeCents,
          deliveryFeeCents: record.deliveryFeeCents,
          totalCents: record.totalCents,
          currency: record.currency,
          status: 'PENDING',
          gatewayTransactionId: null,
          cardBrand: null,
          cardLast4: null,
          failureReason: null,
          version: 0,
          createdAt: now,
          updatedAt: now,
        });
        this.transactions.set(tx.id, tx);
        this.deliveries.set(tx.id, {
          id: `delivery-${tx.id}`,
          transactionId: tx.id,
          ...record.delivery,
          status: 'PENDING_ASSIGNMENT',
        });
        return tx;
      },
      updateStatus: async (id, status: TransactionStatus, patch: StatusPatch = {}) => {
        const current = this.transactions.get(id);
        if (!current) throw new Error('not found');
        const props = {
          ...toRecord(current),
          status,
          gatewayTransactionId:
            patch.gatewayTransactionId !== undefined
              ? patch.gatewayTransactionId
              : current.gatewayTransactionId,
          cardBrand: patch.cardBrand !== undefined ? patch.cardBrand : current.cardBrand,
          cardLast4: patch.cardLast4 !== undefined ? patch.cardLast4 : current.cardLast4,
          failureReason:
            patch.failureReason !== undefined ? patch.failureReason : current.failureReason,
        };
        const updated = Transaction.fromPersistence(props);
        this.transactions.set(id, updated);
        return updated;
      },
      completeApprovedPayment: async (input): Promise<CompletePaymentResult> => {
        for (const item of input.items) {
          const product = this.products.get(item.productId);
          if (!product || product.stock < item.quantity) {
            return { outcome: 'OUT_OF_STOCK' };
          }
        }
        for (const item of input.items) {
          const product = this.products.get(item.productId)!;
          const p = product.toProps();
          this.products.set(
            product.id,
            Product.fromPersistence({ ...p, stock: p.stock - item.quantity }),
          );
        }
        const delivery = this.deliveries.get(input.transactionId);
        if (delivery) this.deliveries.set(input.transactionId, { ...delivery, status: 'ASSIGNED' });
        const updated = await this.transactionRepo().updateStatus(input.transactionId, 'APPROVED', {
          gatewayTransactionId: input.gatewayTransactionId,
          cardBrand: input.cardBrand ?? null,
          cardLast4: input.cardLast4 ?? null,
          failureReason: null,
        });
        return { outcome: 'APPROVED', transaction: updated };
      },
    };
  }

  gateway(): PaymentGatewayPort {
    return {
      getTransaction: async (gatewayTransactionId: string): Promise<GatewayTransactionView> => {
        this.gatewayCalls += 1;
        if (this.gatewayMode === 'THROW') throw new Error('gateway down');
        return { ...this.gatewayView, id: gatewayTransactionId };
      },
      chargeWithToken: async (command: ChargeCardTokenCommand): Promise<GatewayTransactionView> => {
        this.gatewayCalls += 1;
        this.lastCharge = command;
        if (this.gatewayMode === 'THROW') throw new Error('gateway down');
        return { ...this.gatewayView };
      },
      void: async () => {
        this.gatewayCalls += 1;
      },
      verifyWebhookSignature: (headers) => {
        if (!headers.eventId || !headers.timestamp || !headers.checksum) return false;
        const expected = createHmac('sha256', EVENTS_SECRET)
          .update(`${headers.eventId}${headers.timestamp}`)
          .digest('hex');
        return headers.checksum === expected;
      },
    };
  }
}

function validTransactionBody() {
  return {
    items: [{ productId: PRODUCT_ID, quantity: 2 }],
    customer: { email: 'cliente@correo.com', fullName: 'Ana Pérez', phone: '+573001112233' },
    delivery: {
      addressLine: 'Cra 7 # 45-10',
      city: 'Bogotá',
      department: 'Cundinamarca',
      postalCode: '110111',
    },
  };
}

describe('API HTTP (integración)', () => {
  let app: INestApplication;
  let store: InMemoryStore;
  let dbHealthy = true;

  const api = () => request(app.getHttpServer());
  const authed = () => ({
    get: (url: string) => api().get(url).set('X-Origin-Verify', ORIGIN_SECRET),
    post: (url: string) => api().post(url).set('X-Origin-Verify', ORIGIN_SECRET),
  });

  beforeAll(async () => {
    process.env.ORIGIN_VERIFY_ENABLED = 'true';
    process.env.ORIGIN_SECRET = ORIGIN_SECRET;
    process.env.ENABLE_DOCS = 'true';
    process.env.RATE_LIMIT_LIMIT = '10000';
    process.env.PAYMENT_RATE_LIMIT_LIMIT = '10000';

    store = new InMemoryStore();
    const prismaFake = {
      $connect: jest.fn(),
      $disconnect: jest.fn(),
      $queryRaw: jest.fn(async () => {
        if (!dbHealthy) throw new Error('db down');
        return [{ '?column?': 1 }];
      }),
    };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaFake)
      .overrideProvider(PRODUCT_REPOSITORY)
      .useValue(store.productRepo())
      .overrideProvider(CUSTOMER_REPOSITORY)
      .useValue(store.customerRepo())
      .overrideProvider(TRANSACTION_REPOSITORY)
      .useValue(store.transactionRepo())
      .overrideProvider(DELIVERY_REPOSITORY)
      .useValue(store.deliveryRepo())
      .overrideProvider(PAYMENT_GATEWAY)
      .useValue(store.gateway())
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    store.reset();
    dbHealthy = true;
  });

  describe('verificación de origen y cabeceras', () => {
    it('rechaza con 403 (ProblemDetail) peticiones sin X-Origin-Verify', async () => {
      const response = await api().get('/api/v1/products');
      expect(response.status).toBe(403);
      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(response.body).toMatchObject({ status: 403, title: 'Prohibido' });
    });

    it('rechaza con 403 un X-Origin-Verify incorrecto', async () => {
      const response = await api().get('/api/v1/products').set('X-Origin-Verify', 'incorrecto');
      expect(response.status).toBe(403);
    });

    it('añade todas las cabeceras de seguridad y oculta X-Powered-By', async () => {
      const response = await authed().get('/api/v1/products');
      expect(response.status).toBe(200);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['strict-transport-security']).toContain('max-age=63072000');
      expect(response.headers['content-security-policy']).toContain("default-src 'self'");
      expect(response.headers['content-security-policy']).toContain("object-src 'none'");
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(response.headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(response.headers['permissions-policy']).toBeDefined();
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-request-id']).toBeDefined();
      expect(response.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: PRODUCT_ID,
            priceCents: 25_000_000,
            stock: 5,
            available: true,
          }),
        ]),
      );
    });

    it('reutiliza X-Request-Id válido enviado por CloudFront', async () => {
      const response = await authed()
        .get('/api/v1/products')
        .set('X-Request-Id', 'req-abcdefgh-1234');
      expect(response.headers['x-request-id']).toBe('req-abcdefgh-1234');
    });

    it('rechaza cuerpos mayores a 16kb con 413', async () => {
      const response = await authed()
        .post('/api/v1/customers')
        .send({ email: 'a@b.co', fullName: 'Ana', padding: 'x'.repeat(20_000) });
      expect(response.status).toBe(413);
    });
  });

  describe('productos', () => {
    it('GET /products/:id devuelve el producto', async () => {
      const response = await authed().get(`/api/v1/products/${PRODUCT_ID}`);
      expect(response.status).toBe(200);
      expect(response.body.name).toBe('Audífonos Aurora Pro');
    });

    it('GET /products/:id con id no UUID → 400 y con inexistente → 404 ProblemDetail', async () => {
      const bad = await authed().get('/api/v1/products/no-es-uuid');
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({ status: 400, title: 'Solicitud inválida' });

      const missing = await authed().get(`/api/v1/products/${MISSING_ID}`);
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({
        title: 'Producto no encontrado',
        instance: `/api/v1/products/${MISSING_ID}`,
      });
    });
  });

  describe('clientes', () => {
    it('POST /customers crea (201) y luego actualiza (200)', async () => {
      const first = await authed()
        .post('/api/v1/customers')
        .send({ email: 'nuevo@correo.com', fullName: 'Nuevo Cliente' });
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({ email: 'nuevo@correo.com', fullName: 'Nuevo Cliente' });

      const second = await authed().post('/api/v1/customers').send({
        email: 'nuevo@correo.com',
        fullName: 'Nombre Actualizado',
        phone: '+573001112233',
      });
      expect(second.status).toBe(200);
      expect(second.body).toMatchObject({ id: first.body.id, fullName: 'Nombre Actualizado' });
    });

    it('valida el cuerpo (400) y rechaza campos desconocidos', async () => {
      const invalid = await authed().post('/api/v1/customers').send({ email: 'mal', fullName: '' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.errors._).toBeDefined();

      const extra = await authed()
        .post('/api/v1/customers')
        .send({ email: 'ok@correo.com', fullName: 'Ok', admin: true });
      expect(extra.status).toBe(400);
    });
  });

  describe('flujo de transacción y pago directo con tarjeta', () => {
    const CARD_TOKEN = 'tok_stagtest_5113_1234567890abcdef';

    function validCardBody() {
      return { cardToken: CARD_TOKEN };
    }

    async function createTransaction(key = IDEM_KEY, body = validTransactionBody()) {
      return authed().post('/api/v1/transactions').set('Idempotency-Key', key).send(body);
    }

    function pay(txId: string, body: object = validCardBody()) {
      return authed().post(`/api/v1/transactions/${txId}/pay`).send(body);
    }

    function setGatewayView(
      tx: { reference: string; totalCents: number },
      overrides: Partial<GatewayTransactionView> = {},
    ) {
      store.gatewayView = {
        id: 'gw-integration-1',
        status: 'APPROVED',
        reference: tx.reference,
        amountCents: tx.totalCents,
        currency: 'COP',
        statusMessage: null,
        ...overrides,
      };
    }

    function confirm(txId: string, gatewayTransactionId = 'gw-integration-1') {
      return authed().post(`/api/v1/transactions/${txId}/confirm`).send({ gatewayTransactionId });
    }

    it('exige Idempotency-Key (400)', async () => {
      const response = await authed().post('/api/v1/transactions').send(validTransactionBody());
      expect(response.status).toBe(400);
      expect(response.body.title).toBe('Idempotency-Key inválida');
    });

    it('crea PENDING con Location, recalcula importes, es idempotente y no expone secretos', async () => {
      const body = { ...validTransactionBody(), totalCents: 1 };
      const created = await createTransaction('idem-flow-0001', body);
      expect(created.status).toBe(201);
      expect(created.headers.location).toBe(`/api/v1/transactions/${created.body.id}`);
      expect(created.body).toMatchObject({
        status: 'PENDING',
        productAmountCents: 50_000_000,
        baseFeeCents: 300_000,
        deliveryFeeCents: 1_500_000,
        totalCents: 51_800_000,
        currency: 'COP',
      });
      expect(created.body).not.toHaveProperty('idempotencyKey');
      expect(created.body).not.toHaveProperty('widget');
      expect(JSON.stringify(created.body)).not.toContain('integrity_test_placeholder');
      expect(JSON.stringify(created.body)).not.toContain('prv_test_placeholder');

      const replay = await createTransaction('idem-flow-0001', validTransactionBody());
      expect(replay.status).toBe(200);
      expect(replay.body.id).toBe(created.body.id);

      const reused = await createTransaction('idem-flow-0001', {
        ...validTransactionBody(),
        items: [{ productId: PRODUCT_ID, quantity: 1 }],
      });
      expect(reused.status).toBe(409);
      expect(reused.body.title).toBe('Idempotency-Key reutilizada');
    });

    it('pago directo con tarjeta APPROVED: llama al API de la pasarela con firma del servidor, descuenta stock y asigna entrega', async () => {
      const stockBefore = store.products.get(PRODUCT_ID)!.stock;
      const created = await createTransaction('idem-flow-0020');
      const txId = created.body.id;
      setGatewayView(created.body, { cardBrand: 'VISA', cardLast4: '4242' });

      const expectedSignature = createHash('sha256')
        .update(`${created.body.reference}51800000COPintegrity_test_placeholder`)
        .digest('hex');

      const paid = await pay(txId, { cardToken: CARD_TOKEN, installments: 3 });
      expect(paid.status).toBe(200);
      expect(paid.body).toMatchObject({
        status: 'APPROVED',
        cardBrand: 'VISA',
        cardLast4: '4242',
      });
      expect(store.lastCharge).toEqual({
        reference: created.body.reference,
        amountCents: 51_800_000,
        currency: 'COP',
        signatureIntegrity: expectedSignature,
        customer: { email: 'cliente@correo.com', fullName: 'Ana Pérez', phone: '+573001112233' },
        cardToken: CARD_TOKEN,
        installments: 3,
      });
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockBefore - 2);
      expect(store.deliveries.get(txId)!.status).toBe('ASSIGNED');
      expect(store.transactions.get(txId)!.gatewayTransactionId).toBe('gw-integration-1');
      expect(store.gatewayCalls).toBe(1);

      const again = await pay(txId);
      expect(again.status).toBe(409);
      expect(again.body.title).toBe('Transacción ya procesada');
      expect(store.gatewayCalls).toBe(1);
    });

    it('pago con tarjeta: exige un token válido y rechaza datos de tarjeta en claro (400) sin llamar a la pasarela', async () => {
      const created = await createTransaction('idem-flow-0021');
      const invalidToken = await pay(created.body.id, { cardToken: '4242 4242 4242 4242' });
      expect(invalidToken.status).toBe(400);
      expect(invalidToken.body.title).toBe('Solicitud inválida');
      expect(invalidToken.body.errors._).toBeDefined();

      const tooManyInstallments = await pay(created.body.id, {
        cardToken: CARD_TOKEN,
        installments: 40,
      });
      expect(tooManyInstallments.status).toBe(400);

      // Los datos de tarjeta en claro ya no forman parte del contrato: el whitelist los rechaza.
      const rawCard = await pay(created.body.id, {
        card: {
          number: '4242424242424242',
          expMonth: '12',
          expYear: '2035',
          cvc: '123',
          cardHolder: 'Ana Pérez',
        },
      });
      expect(rawCard.status).toBe(400);
      expect(JSON.stringify(rawCard.body)).not.toContain('4242424242424242');

      const missing = await pay(MISSING_ID);
      expect(missing.status).toBe(404);
      expect(missing.body.title).toBe('Transacción no encontrada');
      expect(store.gatewayCalls).toBe(0);
    });

    it('GET /gateway/config expone solo la URL de tokens y la llave pública, nunca secretos', async () => {
      const response = await authed().get('/api/v1/gateway/config');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        tokenizeUrl: `${process.env.PAYMENT_GATEWAY_BASE_URL}/tokens/cards`,
        publicKey: process.env.PAYMENT_GATEWAY_PUBLIC_KEY,
      });
      const raw = JSON.stringify(response.body);
      expect(raw).not.toContain(process.env.PAYMENT_GATEWAY_PRIVATE_KEY!);
      expect(raw).not.toContain(process.env.PAYMENT_GATEWAY_INTEGRITY_SECRET!);
      expect(raw).not.toContain(process.env.PAYMENT_GATEWAY_EVENTS_SECRET!);
    });

    it('pago con tarjeta rechazado → 200 DECLINED sin tocar stock; pasarela caída → 502 y queda PENDING', async () => {
      const stockBefore = store.products.get(PRODUCT_ID)!.stock;
      const declinedTx = await createTransaction('idem-flow-0022');
      setGatewayView(declinedTx.body, {
        status: 'DECLINED',
        statusMessage: 'Fondos insuficientes',
      });
      const declined = await pay(declinedTx.body.id);
      expect(declined.status).toBe(200);
      expect(declined.body).toMatchObject({
        status: 'DECLINED',
        failureReason: 'Fondos insuficientes',
      });
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockBefore);

      const downTx = await createTransaction('idem-flow-0023');
      store.gatewayMode = 'THROW';
      const down = await pay(downTx.body.id);
      expect(down.status).toBe(502);
      expect(down.body.title).toBe('Pasarela no disponible');
      const after = await authed().get(`/api/v1/transactions/${downTx.body.id}`);
      expect(after.body.status).toBe('PENDING');
    });

    it('devuelve 400, 404 y 409 de negocio con ProblemDetail', async () => {
      const invalid = await createTransaction('idem-flow-0002', {
        ...validTransactionBody(),
        items: [{ productId: PRODUCT_ID, quantity: 0 }],
      });
      expect(invalid.status).toBe(400);

      const missing = await createTransaction('idem-flow-0003', {
        ...validTransactionBody(),
        items: [{ productId: MISSING_ID, quantity: 2 }],
      });
      expect(missing.status).toBe(404);
      expect(missing.body.title).toBe('Producto no encontrado');

      const outOfStock = await createTransaction('idem-flow-0004', {
        ...validTransactionBody(),
        items: [{ productId: PRODUCT_ID, quantity: 10 }],
      });
      expect(outOfStock.status).toBe(409);
      expect(outOfStock.body.title).toBe('Stock insuficiente');
    });

    it('carrito multi-producto: suma líneas y confirmar APPROVED descuenta el stock de cada producto', async () => {
      const stockA = store.products.get(PRODUCT_ID)!.stock;
      const stockB = store.products.get(SECOND_PRODUCT_ID)!.stock;
      const created = await createTransaction('idem-flow-0010', {
        ...validTransactionBody(),
        items: [
          { productId: PRODUCT_ID, quantity: 2 },
          { productId: SECOND_PRODUCT_ID, quantity: 1 },
        ],
        totalCents: 1,
      } as never);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        status: 'PENDING',
        productAmountCents: 60_000_000,
        totalCents: 61_800_000,
      });
      expect(created.body.items).toEqual([
        {
          productId: PRODUCT_ID,
          name: 'Audífonos Aurora Pro',
          unitPriceCents: 25_000_000,
          quantity: 2,
          lineTotalCents: 50_000_000,
        },
        {
          productId: SECOND_PRODUCT_ID,
          name: 'Teclado mecánico Nórdico 75',
          unitPriceCents: 10_000_000,
          quantity: 1,
          lineTotalCents: 10_000_000,
        },
      ]);

      setGatewayView(created.body);
      const confirmed = await confirm(created.body.id);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toMatchObject({ status: 'APPROVED' });
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockA - 2);
      expect(store.products.get(SECOND_PRODUCT_ID)!.stock).toBe(stockB - 1);
      expect(store.gatewayCalls).toBe(1);
    });

    it('carrito multi-producto con un ítem sin stock → 409 sin crear transacción', async () => {
      const response = await createTransaction('idem-flow-0011', {
        ...validTransactionBody(),
        items: [
          { productId: PRODUCT_ID, quantity: 1 },
          { productId: SECOND_PRODUCT_ID, quantity: 10 },
        ],
      });
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ title: 'Stock insuficiente' });
    });

    it('GET /transactions/:id devuelve la transacción PENDING (o 404)', async () => {
      const created = await createTransaction('idem-flow-0005');
      const found = await authed().get(`/api/v1/transactions/${created.body.id}`);
      expect(found.status).toBe(200);
      expect(found.body.reference).toMatch(/^CHK-\d{8}-\d{6}$/);
      expect(found.body).toMatchObject({ status: 'PENDING', currency: 'COP' });
      expect(found.body).not.toHaveProperty('widget');

      const missing = await authed().get(`/api/v1/transactions/${MISSING_ID}`);
      expect(missing.status).toBe(404);
      expect(missing.body.title).toBe('Transacción no encontrada');
    });

    it('confirm APPROVED descuenta stock, asigna entrega, guarda el id de pasarela y bloquea doble confirmación', async () => {
      const stockBefore = store.products.get(PRODUCT_ID)!.stock;
      const created = await createTransaction('idem-flow-0006');
      const txId = created.body.id;

      const pendingDelivery = await authed().get(`/api/v1/transactions/${txId}/delivery`);
      expect(pendingDelivery.status).toBe(200);
      expect(pendingDelivery.body).toMatchObject({ status: 'PENDING_ASSIGNMENT', city: 'Bogotá' });

      setGatewayView(created.body);
      const confirmed = await confirm(txId);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toMatchObject({
        status: 'APPROVED',
        cardBrand: null,
        cardLast4: null,
      });
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockBefore - 2);
      expect(store.transactions.get(txId)!.gatewayTransactionId).toBe('gw-integration-1');
      expect(store.gatewayCalls).toBe(1);

      const delivery = await authed().get(`/api/v1/transactions/${txId}/delivery`);
      expect(delivery.body.status).toBe('ASSIGNED');

      const again = await confirm(txId);
      expect(again.status).toBe(409);
      expect(again.body.title).toBe('Transacción ya procesada');
      expect(store.gatewayCalls).toBe(1);
    });

    it('no confía en el cliente: si la pasarela reporta otro monto/referencia → 409 mismatch y sin tocar stock', async () => {
      const created = await createTransaction('idem-flow-0012');
      setGatewayView(created.body, { amountCents: created.body.totalCents - 100 });
      const stockBefore = store.products.get(PRODUCT_ID)!.stock;

      const response = await confirm(created.body.id);
      expect(response.status).toBe(409);
      expect(response.body.title).toBe('Transacción de pasarela no coincide');
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockBefore);
      const after = await authed().get(`/api/v1/transactions/${created.body.id}`);
      expect(after.body.status).toBe('PENDING');
    });

    it('pago rechazado por la pasarela → 200 DECLINED sin tocar stock', async () => {
      const created = await createTransaction('idem-flow-0007');
      setGatewayView(created.body, { status: 'DECLINED', statusMessage: 'Fondos insuficientes' });
      const stockBefore = store.products.get(PRODUCT_ID)!.stock;

      const response = await confirm(created.body.id);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        status: 'DECLINED',
        failureReason: 'Fondos insuficientes',
      });
      expect(store.products.get(PRODUCT_ID)!.stock).toBe(stockBefore);
    });

    it('estado PENDING en la pasarela → 200 PENDING (sin cambios, se concilia por webhook)', async () => {
      const created = await createTransaction('idem-flow-0013');
      setGatewayView(created.body, { status: 'PENDING' });
      const response = await confirm(created.body.id);
      expect(response.status).toBe(200);
      expect(response.body.status).toBe('PENDING');
    });

    it('pasarela caída → 502 GATEWAY_UNAVAILABLE y la transacción queda PENDING', async () => {
      const created = await createTransaction('idem-flow-0008');
      store.gatewayMode = 'THROW';
      const response = await confirm(created.body.id);
      expect(response.status).toBe(502);
      expect(response.body.title).toBe('Pasarela no disponible');
      const after = await authed().get(`/api/v1/transactions/${created.body.id}`);
      expect(after.body.status).toBe('PENDING');
    });

    it('valida el DTO de confirmación y la existencia de la transacción', async () => {
      const bad = await authed()
        .post(`/api/v1/transactions/${MISSING_ID}/confirm`)
        .send({ gatewayTransactionId: '' });
      expect(bad.status).toBe(400);

      const missing = await authed()
        .post(`/api/v1/transactions/${MISSING_ID}/confirm`)
        .send({ gatewayTransactionId: 'gw-1' });
      expect(missing.status).toBe(404);
    });

    it('GET /transactions/:id/delivery inexistente → 404', async () => {
      const missing = await authed().get(`/api/v1/transactions/${MISSING_ID}/delivery`);
      expect(missing.status).toBe(404);
    });
  });

  describe('webhooks', () => {
    const EVENT_ID = 'evt_hook_0001';
    const EVENT_TIMESTAMP = '1700000000';

    function checksumFor(eventId = EVENT_ID, timestamp = EVENT_TIMESTAMP): string {
      return createHmac('sha256', EVENTS_SECRET).update(`${eventId}${timestamp}`).digest('hex');
    }

    function webhookPayload(status: string, reference?: string): string {
      return JSON.stringify({
        event: 'transaction.updated',
        data: {
          transaction: { id: 'gw-hook-1', reference, status },
        },
      });
    }

    it('checksum inválido o cabeceras ausentes → 401', async () => {
      const raw = webhookPayload('DECLINED', 'CHK-1');
      const bad = await api()
        .post('/api/v1/webhooks/payment-gateway')
        .set('X-Origin-Verify', ORIGIN_SECRET)
        .set('X-Event-Id', EVENT_ID)
        .set('X-Event-Timestamp', EVENT_TIMESTAMP)
        .set('X-Event-Checksum', 'checksum-malo')
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(bad.status).toBe(401);
      expect(bad.body.title).toBe('Firma de webhook inválida');

      const missing = await api()
        .post('/api/v1/webhooks/payment-gateway')
        .set('X-Origin-Verify', ORIGIN_SECRET)
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(missing.status).toBe(401);
    });

    it('checksum válido con data.transaction concilia el estado (ERROR → APPROVED)', async () => {
      const created = await authed()
        .post('/api/v1/transactions')
        .set('Idempotency-Key', 'idem-hook-0001')
        .send(validTransactionBody());
      const txId = created.body.id;
      const current = store.transactions.get(txId)!;
      store.transactions.set(
        txId,
        Transaction.fromPersistence({ ...current.toProps(), status: 'ERROR' }),
      );

      const raw = webhookPayload('APPROVED', created.body.reference);
      const response = await api()
        .post('/api/v1/webhooks/payment-gateway')
        .set('X-Origin-Verify', ORIGIN_SECRET)
        .set('X-Event-Id', EVENT_ID)
        .set('X-Event-Timestamp', EVENT_TIMESTAMP)
        .set('X-Event-Checksum', checksumFor())
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ received: true, updated: true });
      expect(store.transactions.get(txId)!.status).toBe('APPROVED');
    });

    it('evento con estado no terminal (PENDING) responde 200 sin cambios', async () => {
      const raw = webhookPayload('PENDING', 'CHK-inexistente');
      const response = await api()
        .post('/api/v1/webhooks/payment-gateway')
        .set('X-Origin-Verify', ORIGIN_SECRET)
        .set('X-Event-Id', EVENT_ID)
        .set('X-Event-Timestamp', EVENT_TIMESTAMP)
        .set('X-Event-Checksum', checksumFor())
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ received: true, updated: false });
    });
  });

  describe('salud, métricas y documentación', () => {
    it('GET liveness responde 200', async () => {
      const response = await authed().get('/api/v1/health/liveness');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    });

    it('GET readiness responde 200 con base de datos sana y 503 si falla', async () => {
      const ok = await authed().get('/api/v1/health/readiness');
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('ok');

      dbHealthy = false;
      const failing = await authed().get('/api/v1/health/readiness');
      expect(failing.status).toBe(503);
    });

    it('GET /metrics responde en loopback (sin prefijo /api/v1) e incluye métricas de negocio', async () => {
      const response = await api().get('/metrics');
      expect(response.status).toBe(200);
      expect(response.text).toContain('payments_total');
      expect(response.text).toContain('http_request_duration_seconds');
    });

    it('GET /docs sirve Swagger UI cuando ENABLE_DOCS=true', async () => {
      const response = await api().get('/docs').redirects(1);
      expect([200, 301]).toContain(response.status);
      const html = await api().get('/docs/');
      expect(html.status).toBe(200);
      expect(html.text).toContain('swagger');
    });
  });
});
