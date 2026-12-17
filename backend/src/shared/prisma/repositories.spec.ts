import type { PrismaService } from './prisma.service';
import { PrismaCustomerRepository } from '../../modules/customers/infrastructure/prisma-customer.repository';
import { PrismaDeliveryRepository } from '../../modules/deliveries/infrastructure/prisma-delivery.repository';
import { PrismaProductRepository } from '../../modules/products/infrastructure/prisma-product.repository';
import { PrismaTransactionRepository } from '../../modules/transactions/infrastructure/prisma-transaction.repository';

type AnyMock = jest.Mock;

function prismaMock() {
  return {
    product: { findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
    customer: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    transaction: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    delivery: { findUnique: jest.fn(), update: jest.fn() },
    stockMovement: { create: jest.fn() },
    $transaction: jest.fn(),
  };
}

const productRow = {
  id: 'p1',
  sku: 'SKU-1',
  name: 'Producto',
  description: 'Desc',
  imageUrl: null,
  priceCents: BigInt(25000000),
  stock: 5,
  version: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const itemRow = {
  id: 'ti1',
  transactionId: 't1',
  productId: 'p1',
  name: 'Producto de prueba',
  unitPriceCents: BigInt(10000),
  quantity: 2,
  lineTotalCents: BigInt(20000),
};

const itemRow2 = {
  id: 'ti2',
  transactionId: 't1',
  productId: 'p2',
  name: 'Segundo producto',
  unitPriceCents: BigInt(5000),
  quantity: 1,
  lineTotalCents: BigInt(5000),
};

const txRow = {
  id: 't1',
  reference: 'CHK-20261215-000001',
  idempotencyKey: 'idem-key-12345678',
  requestHash: 'hash',
  customerId: 'c1',
  productAmountCents: BigInt(20000),
  baseFeeCents: BigInt(300000),
  deliveryFeeCents: BigInt(1500000),
  totalCents: BigInt(1820000),
  currency: 'COP',
  status: 'PENDING' as const,
  gatewayTransactionId: null,
  cardBrand: null,
  cardLast4: null,
  failureReason: null,
  version: 0,
  createdAt: new Date('2026-12-15T10:00:00Z'),
  updatedAt: new Date('2026-12-15T10:00:00Z'),
  items: [itemRow],
};

const customerRow = {
  id: 'c1',
  email: 'ana@correo.com',
  fullName: 'Ana Pérez',
  phone: '+573001112233',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const deliveryRow = {
  id: 'd1',
  transactionId: 't1',
  addressLine: 'Cra 7 # 45-10',
  city: 'Bogotá',
  department: 'Cundinamarca',
  postalCode: '110111',
  notes: null,
  status: 'PENDING_ASSIGNMENT' as const,
  createdAt: new Date(),
};

describe('PrismaProductRepository', () => {
  it('findAll mapea BigInt a number y ordena por createdAt', async () => {
    const prisma = prismaMock();
    (prisma.product.findMany as AnyMock).mockResolvedValue([productRow]);
    const result = await new PrismaProductRepository(prisma as unknown as PrismaService).findAll();
    expect(result[0]!.priceCents).toBe(25000000);
    expect(result[0]!.stock).toBe(5);
    expect(prisma.product.findMany).toHaveBeenCalledWith({ orderBy: { createdAt: 'asc' } });
  });

  it('findById devuelve null cuando no existe y la entidad cuando existe', async () => {
    const prisma = prismaMock();
    const repo = new PrismaProductRepository(prisma as unknown as PrismaService);
    (prisma.product.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findById('x')).resolves.toBeNull();
    (prisma.product.findUnique as AnyMock).mockResolvedValueOnce(productRow);
    await expect(repo.findById('p1')).resolves.toMatchObject({ id: 'p1', sku: 'SKU-1' });
  });
});

describe('PrismaCustomerRepository', () => {
  it('findById devuelve null o el cliente', async () => {
    const prisma = prismaMock();
    const repo = new PrismaCustomerRepository(prisma as unknown as PrismaService);
    (prisma.customer.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findById('c1')).resolves.toBeNull();
    (prisma.customer.findUnique as AnyMock).mockResolvedValueOnce(customerRow);
    await expect(repo.findById('c1')).resolves.toMatchObject({ id: 'c1', email: 'ana@correo.com' });
  });

  it('findByEmail devuelve null o el cliente', async () => {
    const prisma = prismaMock();
    const repo = new PrismaCustomerRepository(prisma as unknown as PrismaService);
    (prisma.customer.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findByEmail('x@y.co')).resolves.toBeNull();
    (prisma.customer.findUnique as AnyMock).mockResolvedValueOnce(customerRow);
    await expect(repo.findByEmail('ana@correo.com')).resolves.toMatchObject({ id: 'c1' });
  });

  it('upsertByEmail crea si no existe', async () => {
    const prisma = prismaMock();
    const repo = new PrismaCustomerRepository(prisma as unknown as PrismaService);
    (prisma.customer.findUnique as AnyMock).mockResolvedValue(null);
    (prisma.customer.create as AnyMock).mockResolvedValue(customerRow);
    const result = await repo.upsertByEmail({
      email: 'ana@correo.com',
      fullName: 'Ana Pérez',
      phone: '+573001112233',
    });
    expect(result.created).toBe(true);
    expect(result.customer.email).toBe('ana@correo.com');
    expect(prisma.customer.create).toHaveBeenCalled();
  });

  it('upsertByEmail actualiza solo si cambiaron nombre o teléfono', async () => {
    const prisma = prismaMock();
    const repo = new PrismaCustomerRepository(prisma as unknown as PrismaService);
    (prisma.customer.findUnique as AnyMock).mockResolvedValue(customerRow);
    const unchanged = await repo.upsertByEmail({
      email: 'ana@correo.com',
      fullName: 'Ana Pérez',
      phone: '+573001112233',
    });
    expect(unchanged.created).toBe(false);
    expect(prisma.customer.update).not.toHaveBeenCalled();

    (prisma.customer.update as AnyMock).mockResolvedValue({ ...customerRow, fullName: 'Ana P.' });
    const changed = await repo.upsertByEmail({
      email: 'ana@correo.com',
      fullName: 'Ana P.',
      phone: '+573001112233',
    });
    expect(changed.customer.fullName).toBe('Ana P.');
    expect(prisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { fullName: 'Ana P.', phone: '+573001112233' },
    });
  });
});

describe('PrismaTransactionRepository', () => {
  function build() {
    const prisma = prismaMock();
    const repo = new PrismaTransactionRepository(prisma as unknown as PrismaService);
    return { prisma, repo };
  }

  it('findById / findByReference / findByGatewayTransactionId incluyen las líneas', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(txRow);
    const tx = await repo.findById('t1');
    expect(tx).toMatchObject({ id: 't1', totalCents: 1820000 });
    expect(tx?.items).toEqual([
      {
        productId: 'p1',
        name: 'Producto de prueba',
        unitPriceCents: 10000,
        quantity: 2,
        lineTotalCents: 20000,
      },
    ]);
    expect(prisma.transaction.findUnique).toHaveBeenCalledWith({
      where: { id: 't1' },
      include: { items: true },
    });

    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findById('nope')).resolves.toBeNull();

    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(txRow);
    await expect(repo.findByReference('CHK-20261215-000001')).resolves.toMatchObject({ id: 't1' });

    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(txRow);
    await expect(repo.findByGatewayTransactionId('gw-1')).resolves.toMatchObject({ id: 't1' });
  });

  it('findByIdempotencyKey devuelve null o la transacción con su hash', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findByIdempotencyKey('k')).resolves.toBeNull();
    (prisma.transaction.findUnique as AnyMock).mockResolvedValueOnce(txRow);
    await expect(repo.findByIdempotencyKey('k')).resolves.toEqual(
      expect.objectContaining({ requestHash: 'hash' }),
    );
    expect(prisma.transaction.findUnique).toHaveBeenLastCalledWith({
      where: { idempotencyKey: 'k' },
      include: { items: true },
    });
  });

  it('nextReference cuenta las transacciones del día, rellena a 6 dígitos y añade sufijo aleatorio', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.count as AnyMock).mockResolvedValue(122);
    const ref = await repo.nextReference(new Date('2026-12-15T23:00:00Z'));
    expect(ref).toMatch(/^CHK-20261215-000123-[0-9A-F]{6}$/);
    expect(prisma.transaction.count).toHaveBeenCalledWith({
      where: { reference: { startsWith: 'CHK-20261215-' } },
    });
  });

  it('nextReference genera sufijos distintos para la misma secuencia (sin colisión entre entornos)', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.count as AnyMock).mockResolvedValue(0);
    const refs = await Promise.all(
      Array.from({ length: 20 }, () => repo.nextReference(new Date('2026-12-15T23:00:00Z'))),
    );
    expect(new Set(refs).size).toBe(20);
  });

  it('create guarda las líneas con BigInt y crea la entrega PENDING_ASSIGNMENT', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.create as AnyMock).mockResolvedValue(txRow);
    const tx = await repo.create({
      id: 't1',
      reference: 'CHK-20261215-000001',
      idempotencyKey: 'idem-key-12345678',
      requestHash: 'hash',
      customerId: 'c1',
      items: [
        {
          productId: 'p1',
          name: 'Producto de prueba',
          unitPriceCents: 10000,
          quantity: 2,
          lineTotalCents: 20000,
        },
        {
          productId: 'p2',
          name: 'Segundo producto',
          unitPriceCents: 5000,
          quantity: 1,
          lineTotalCents: 5000,
        },
      ],
      productAmountCents: 25000,
      baseFeeCents: 300000,
      deliveryFeeCents: 1500000,
      totalCents: 1825000,
      currency: 'COP',
      delivery: {
        addressLine: 'Cra 7 # 45-10',
        city: 'Bogotá',
        department: 'Cundinamarca',
        postalCode: '110111',
        notes: null,
      },
    });
    expect(tx.status).toBe('PENDING');
    const createArgs = (prisma.transaction.create as AnyMock).mock.calls[0][0];
    expect(createArgs.include).toEqual({ items: true });
    expect(createArgs.data).toMatchObject({
      status: 'PENDING',
      totalCents: BigInt(1825000),
      productAmountCents: BigInt(25000),
      delivery: {
        create: expect.objectContaining({ status: 'PENDING_ASSIGNMENT', city: 'Bogotá' }),
      },
      items: {
        create: [
          {
            productId: 'p1',
            name: 'Producto de prueba',
            unitPriceCents: BigInt(10000),
            quantity: 2,
            lineTotalCents: BigInt(20000),
          },
          {
            productId: 'p2',
            name: 'Segundo producto',
            unitPriceCents: BigInt(5000),
            quantity: 1,
            lineTotalCents: BigInt(5000),
          },
        ],
      },
    });
    expect(createArgs.data).not.toHaveProperty('productId');
  });

  it('updateStatus aplica solo los campos presentes en el patch', async () => {
    const { prisma, repo } = build();
    (prisma.transaction.update as AnyMock).mockResolvedValue({ ...txRow, status: 'DECLINED' });
    await repo.updateStatus('t1', 'DECLINED');
    expect(prisma.transaction.update).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      data: { status: 'DECLINED', version: { increment: 1 } },
      include: { items: true },
    });

    (prisma.transaction.update as AnyMock).mockResolvedValue({
      ...txRow,
      status: 'VOIDED',
      gatewayTransactionId: 'gw-1',
      failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
    });
    const tx = await repo.updateStatus('t1', 'VOIDED', {
      gatewayTransactionId: 'gw-1',
      cardBrand: null,
      cardLast4: '4242',
      failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
    });
    expect(tx.status).toBe('VOIDED');
    expect(prisma.transaction.update).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      data: {
        status: 'VOIDED',
        version: { increment: 1 },
        gatewayTransactionId: 'gw-1',
        cardBrand: null,
        cardLast4: '4242',
        failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
      },
      include: { items: true },
    });
  });

  function txClientMock() {
    return {
      product: { updateMany: jest.fn() },
      stockMovement: { create: jest.fn().mockResolvedValue({}) },
      delivery: { update: jest.fn().mockResolvedValue({}) },
      transaction: { update: jest.fn() },
    };
  }

  it('completeApprovedPayment descuenta todas las líneas, registra movimientos, asigna entrega y aprueba', async () => {
    const { prisma, repo } = build();
    const txClient = txClientMock();
    txClient.product.updateMany.mockResolvedValue({ count: 1 });
    txClient.transaction.update.mockResolvedValue({
      ...txRow,
      items: [itemRow, itemRow2],
      status: 'APPROVED',
      gatewayTransactionId: 'gw-1',
      cardBrand: 'VISA',
      cardLast4: '4242',
    });
    (prisma.$transaction as AnyMock).mockImplementation(
      async (cb: (tx: typeof txClient) => unknown) => cb(txClient),
    );

    const result = await repo.completeApprovedPayment({
      transactionId: 't1',
      items: [
        { productId: 'p1', quantity: 2 },
        { productId: 'p2', quantity: 1 },
      ],
      gatewayTransactionId: 'gw-1',
      cardBrand: 'VISA',
      cardLast4: '4242',
    });

    expect(result.outcome).toBe('APPROVED');
    if (result.outcome === 'APPROVED') {
      expect(result.transaction.status).toBe('APPROVED');
      expect(result.transaction.items).toHaveLength(2);
    }
    expect(txClient.product.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'p1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 }, version: { increment: 1 } },
    });
    expect(txClient.product.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'p2', stock: { gte: 1 } },
      data: { stock: { decrement: 1 }, version: { increment: 1 } },
    });
    expect(txClient.stockMovement.create).toHaveBeenNthCalledWith(1, {
      data: { productId: 'p1', transactionId: 't1', delta: -2, reason: 'PAYMENT_APPROVED' },
    });
    expect(txClient.stockMovement.create).toHaveBeenNthCalledWith(2, {
      data: { productId: 'p2', transactionId: 't1', delta: -1, reason: 'PAYMENT_APPROVED' },
    });
    expect(txClient.delivery.update).toHaveBeenCalledWith({
      where: { transactionId: 't1' },
      data: { status: 'ASSIGNED' },
    });
    expect(txClient.transaction.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: {
        status: 'APPROVED',
        gatewayTransactionId: 'gw-1',
        cardBrand: 'VISA',
        cardLast4: '4242',
        failureReason: null,
        version: { increment: 1 },
      },
      include: { items: true },
    });
  });

  it('si una línea no tiene stock revierte la transacción y devuelve OUT_OF_STOCK', async () => {
    const { prisma, repo } = build();
    const txClient = txClientMock();
    txClient.product.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    // Simula el rollback de PostgreSQL: el callback lanza y Prisma revierte todo.
    (prisma.$transaction as AnyMock).mockImplementation(
      async (cb: (tx: typeof txClient) => unknown) => cb(txClient),
    );

    const result = await repo.completeApprovedPayment({
      transactionId: 't1',
      items: [
        { productId: 'p1', quantity: 2 },
        { productId: 'p2', quantity: 1 },
      ],
      gatewayTransactionId: 'gw-1',
    });

    expect(result).toEqual({ outcome: 'OUT_OF_STOCK' });
    expect(txClient.product.updateMany).toHaveBeenCalledTimes(2);
    // Solo se registró el movimiento de la primera línea antes de abortar.
    expect(txClient.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(txClient.delivery.update).not.toHaveBeenCalled();
    expect(txClient.transaction.update).not.toHaveBeenCalled();
  });

  it('propaga errores inesperados de la transacción', async () => {
    const { prisma, repo } = build();
    (prisma.$transaction as AnyMock).mockRejectedValue(new Error('conexión perdida'));
    await expect(
      repo.completeApprovedPayment({
        transactionId: 't1',
        items: [{ productId: 'p1', quantity: 1 }],
        gatewayTransactionId: 'gw-1',
      }),
    ).rejects.toThrow('conexión perdida');
  });
});

describe('PrismaDeliveryRepository', () => {
  it('devuelve la entrega o null', async () => {
    const prisma = prismaMock();
    const repo = new PrismaDeliveryRepository(prisma as unknown as PrismaService);
    (prisma.delivery.findUnique as AnyMock).mockResolvedValueOnce(null);
    await expect(repo.findByTransactionId('t1')).resolves.toBeNull();
    (prisma.delivery.findUnique as AnyMock).mockResolvedValueOnce(deliveryRow);
    await expect(repo.findByTransactionId('t1')).resolves.toEqual({
      id: 'd1',
      transactionId: 't1',
      addressLine: 'Cra 7 # 45-10',
      city: 'Bogotá',
      department: 'Cundinamarca',
      postalCode: '110111',
      notes: null,
      status: 'PENDING_ASSIGNMENT',
    });
  });
});
