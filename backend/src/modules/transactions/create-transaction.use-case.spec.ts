import {
  aCustomer,
  aProduct,
  aTransaction,
  aTransactionItem,
  PRODUCT_ID,
  SECOND_PRODUCT_ID,
  validCheckoutCommand,
} from '../../../test/factories';
import { MetricsService } from '../../shared/metrics/metrics.service';
import type { CustomerRepositoryPort } from '../customers/application/ports/customer.repository.port';
import type { ProductRepositoryPort } from '../products/application/ports/product.repository.port';
import type { TransactionRepositoryPort } from './application/ports/transaction.repository.port';
import { CreateTransactionUseCase } from './application/use-cases/create-transaction.use-case';

interface Mocks {
  transactions: jest.Mocked<TransactionRepositoryPort>;
  products: jest.Mocked<ProductRepositoryPort>;
  customers: jest.Mocked<CustomerRepositoryPort>;
  metrics: MetricsService;
}

function setup(
  overrides: {
    products?: Record<string, ReturnType<typeof aProduct> | null>;
    existing?: { transaction: ReturnType<typeof aTransaction>; requestHash: string } | null;
  } = {},
): { useCase: CreateTransactionUseCase; mocks: Mocks } {
  const productMap: Record<string, ReturnType<typeof aProduct> | null> = overrides.products ?? {
    [PRODUCT_ID]: aProduct(),
  };

  const transactions = {
    findById: jest.fn(),
    findByReference: jest.fn(),
    findByGatewayTransactionId: jest.fn(),
    findByIdempotencyKey: jest.fn().mockResolvedValue(overrides.existing ?? null),
    nextReference: jest.fn().mockResolvedValue('CHK-20261215-000001'),
    create: jest.fn().mockImplementation(async (record) =>
      aTransaction({
        id: record.id,
        reference: record.reference,
        idempotencyKey: record.idempotencyKey,
        requestHash: record.requestHash,
        items: record.items,
      }),
    ),
    updateStatus: jest.fn(),
    completeApprovedPayment: jest.fn(),
  } as unknown as jest.Mocked<TransactionRepositoryPort>;

  const products = {
    findAll: jest.fn(),
    findById: jest.fn(async (id: string) =>
      Object.prototype.hasOwnProperty.call(productMap, id) ? productMap[id] : null,
    ),
  } as unknown as jest.Mocked<ProductRepositoryPort>;

  const customers = {
    findById: jest.fn(),
    findByEmail: jest.fn(),
    upsertByEmail: jest.fn().mockResolvedValue({ customer: aCustomer(), created: true }),
  } as unknown as jest.Mocked<CustomerRepositoryPort>;

  const metrics = new MetricsService();
  const useCase = new CreateTransactionUseCase(transactions, products, customers, metrics);
  return { useCase, mocks: { transactions, products, customers, metrics } };
}

describe('CreateTransactionUseCase', () => {
  it('crea la transacción PENDING con una línea y cargos recalculados en el servidor', async () => {
    const { useCase, mocks } = setup();
    const result = await useCase.execute(validCheckoutCommand);
    expect(result.isOk()).toBe(true);
    const created = result._unsafeUnwrap();
    expect(created.replayed).toBe(false);
    expect(created.transaction.status).toBe('PENDING');
    expect(mocks.transactions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'idem-key-12345678',
        items: [
          {
            productId: PRODUCT_ID,
            name: 'Producto de prueba',
            unitPriceCents: 10_000,
            quantity: 2,
            lineTotalCents: 20_000,
          },
        ],
        productAmountCents: 20_000,
        baseFeeCents: 300_000,
        deliveryFeeCents: 1_500_000,
        totalCents: 1_820_000,
        currency: 'COP',
        delivery: expect.objectContaining({ addressLine: 'Cra 7 # 45-10', postalCode: '110111' }),
      }),
    );
    expect(mocks.customers.upsertByEmail).toHaveBeenCalledWith({
      email: 'ana@correo.com',
      fullName: 'Ana Pérez',
      phone: '+573001112233',
    });
  });

  it('crea la transacción con varios productos y suma sus totales', async () => {
    const { useCase, mocks } = setup({
      products: {
        [PRODUCT_ID]: aProduct({ priceCents: 10_000 }),
        [SECOND_PRODUCT_ID]: aProduct({
          id: SECOND_PRODUCT_ID,
          sku: 'SKU-2',
          name: 'Segundo producto',
          priceCents: 5_000,
          stock: 3,
        }),
      },
    });
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 2 },
        { productId: SECOND_PRODUCT_ID, quantity: 3 },
      ],
    });
    expect(result.isOk()).toBe(true);
    const created = result._unsafeUnwrap().transaction;
    expect(created.items).toHaveLength(2);
    expect(created.productAmountCents).toBe(35_000);
    expect(created.totalCents).toBe(35_000 + 300_000 + 1_500_000);
    // Los ítems se normalizan ordenados por productId
    expect(mocks.transactions.create.mock.calls[0]![0].items.map((i) => i.productId)).toEqual([
      PRODUCT_ID,
      SECOND_PRODUCT_ID,
    ]);
  });

  it('cambiar el orden del carrito no cambia el requestHash (idempotencia estable)', async () => {
    const products = {
      [PRODUCT_ID]: aProduct(),
      [SECOND_PRODUCT_ID]: aProduct({ id: SECOND_PRODUCT_ID, sku: 'SKU-2' }),
    };
    const first = setup({ products });
    await first.useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 1 },
        { productId: SECOND_PRODUCT_ID, quantity: 1 },
      ],
    });
    const hashA = first.mocks.transactions.create.mock.calls[0]![0].requestHash;

    const second = setup({ products });
    await second.useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: SECOND_PRODUCT_ID, quantity: 1 },
        { productId: PRODUCT_ID, quantity: 1 },
      ],
    });
    const hashB = second.mocks.transactions.create.mock.calls[0]![0].requestHash;
    expect(hashA).toBe(hashB);
  });

  it('recalcula el total ignorando cualquier precio del cliente', async () => {
    const { useCase, mocks } = setup({
      products: { [PRODUCT_ID]: aProduct({ priceCents: 1_000 }) },
    });
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPriceCents: 1, lineTotalCents: 1 }],
      totalCents: 1,
    } as never);
    const transaction = result._unsafeUnwrap().transaction;
    expect(transaction.productAmountCents).toBe(1_000);
    expect(mocks.transactions.create).toHaveBeenCalledWith(
      expect.objectContaining({ productAmountCents: 1_000 }),
    );
  });

  it.each([[undefined], [''], ['corta'], ['x'.repeat(65)]])(
    'rechaza Idempotency-Key inválida %p',
    async (key) => {
      const { useCase, mocks } = setup();
      const result = await useCase.execute({ ...validCheckoutCommand, idempotencyKey: key });
      expect(result.isErr() && result.error).toEqual({ kind: 'INVALID_IDEMPOTENCY_KEY' });
      expect(mocks.transactions.findByIdempotencyKey).not.toHaveBeenCalled();
    },
  );

  it('reintento con la misma clave y mismo cuerpo devuelve la transacción existente (replay)', async () => {
    const { useCase, mocks } = setup();
    const first = await useCase.execute(validCheckoutCommand);
    const created = first._unsafeUnwrap().transaction;
    const existing = { transaction: created, requestHash: created.requestHash };
    const replay = setup({ existing });
    const result = await replay.useCase.execute({
      ...validCheckoutCommand,
      customer: { ...validCheckoutCommand.customer, email: 'ANA@correo.com' },
    });
    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual({ transaction: existing.transaction, replayed: true });
    expect(replay.mocks.transactions.create).not.toHaveBeenCalled();
    expect(replay.mocks.metrics).toBeDefined();
    expect(mocks.transactions.create).toHaveBeenCalledTimes(1);
  });

  it('misma clave con otro cuerpo devuelve IDEMPOTENCY_KEY_REUSED', async () => {
    const { useCase } = setup();
    const first = await useCase.execute(validCheckoutCommand);
    const created = first._unsafeUnwrap().transaction;
    const replay = setup({
      existing: { transaction: created, requestHash: 'hash-de-otro-cuerpo' },
    });
    const result = await replay.useCase.execute(validCheckoutCommand);
    expect(result.isErr() && result.error).toEqual({
      kind: 'IDEMPOTENCY_KEY_REUSED',
      key: 'idem-key-12345678',
    });
    expect(replay.mocks.transactions.create).not.toHaveBeenCalled();
  });

  it('devuelve VALIDATION_FAILED con errores por campo (carrito, cliente y entrega)', async () => {
    const { useCase, mocks } = setup();
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [{ productId: PRODUCT_ID, quantity: 0 }],
      customer: { email: 'mal', fullName: '' },
      delivery: { addressLine: '', city: '', department: '' },
    });
    expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
    if (result.isErr() && result.error.kind === 'VALIDATION_FAILED') {
      expect(result.error.fields['items.0.quantity']).toBeDefined();
      expect(result.error.fields['customer.email']).toBeDefined();
      expect(result.error.fields['delivery.city']).toBeDefined();
    }
    expect(mocks.products.findById).not.toHaveBeenCalled();
  });

  it('rechaza carrito vacío y productos repetidos sin consultar la base', async () => {
    const { useCase, mocks } = setup();
    const empty = await useCase.execute({ ...validCheckoutCommand, items: [] });
    expect(empty.isErr() && empty.error.kind).toBe('VALIDATION_FAILED');
    const dup = await useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 1 },
        { productId: PRODUCT_ID, quantity: 1 },
      ],
    });
    expect(dup.isErr() && dup.error.kind).toBe('VALIDATION_FAILED');
    expect(mocks.products.findById).not.toHaveBeenCalled();
  });

  it('devuelve PRODUCT_NOT_FOUND si un producto del carrito no existe', async () => {
    const { useCase, mocks } = setup({
      products: { [PRODUCT_ID]: aProduct(), [SECOND_PRODUCT_ID]: null },
    });
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 1 },
        { productId: SECOND_PRODUCT_ID, quantity: 1 },
      ],
    });
    expect(result.isErr() && result.error).toEqual({
      kind: 'PRODUCT_NOT_FOUND',
      productId: SECOND_PRODUCT_ID,
    });
    expect(mocks.transactions.create).not.toHaveBeenCalled();
  });

  it('devuelve OUT_OF_STOCK del primer ítem sin stock y no crea la transacción', async () => {
    const { useCase, mocks } = setup({
      products: {
        [PRODUCT_ID]: aProduct({ stock: 1 }),
        [SECOND_PRODUCT_ID]: aProduct({ id: SECOND_PRODUCT_ID, sku: 'SKU-2', stock: 10 }),
      },
    });
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 2 },
        { productId: SECOND_PRODUCT_ID, quantity: 1 },
      ],
    });
    expect(result.isErr() && result.error).toEqual({
      kind: 'OUT_OF_STOCK',
      productId: PRODUCT_ID,
      requested: 2,
      available: 1,
    });
    expect(mocks.transactions.create).not.toHaveBeenCalled();
    expect(mocks.customers.upsertByEmail).not.toHaveBeenCalled();
  });

  it('si el segundo ítem no tiene stock tampoco crea la transacción', async () => {
    const { useCase, mocks } = setup({
      products: {
        [PRODUCT_ID]: aProduct({ stock: 10 }),
        [SECOND_PRODUCT_ID]: aProduct({ id: SECOND_PRODUCT_ID, sku: 'SKU-2', stock: 0 }),
      },
    });
    const result = await useCase.execute({
      ...validCheckoutCommand,
      items: [
        { productId: PRODUCT_ID, quantity: 1 },
        { productId: SECOND_PRODUCT_ID, quantity: 1 },
      ],
    });
    expect(result.isErr() && result.error).toEqual({
      kind: 'OUT_OF_STOCK',
      productId: SECOND_PRODUCT_ID,
      requested: 1,
      available: 0,
    });
    expect(mocks.transactions.create).not.toHaveBeenCalled();
  });

  it('no muta el arreglo de items recibido', async () => {
    const { useCase } = setup({ products: { [PRODUCT_ID]: aProduct() } });
    const items = [{ productId: PRODUCT_ID, quantity: 1 }];
    await useCase.execute({ ...validCheckoutCommand, items });
    expect(items).toEqual([{ productId: PRODUCT_ID, quantity: 1 }]);
  });

  it('la fábrica de items de prueba conserva los valores por defecto', () => {
    expect(aTransactionItem({ quantity: 5 }).lineTotalCents).toBe(20_000);
  });
});
