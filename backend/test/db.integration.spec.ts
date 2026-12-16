import { execSync } from 'node:child_process';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaClient } from '@prisma/client';

/**
 * Pruebas de integración contra PostgreSQL real (Testcontainers).
 * Se ejecutan solo con RUN_DB_TESTS=1 (CI) para no exigir Docker en cada `npm test`.
 */
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

describeDb('Prisma + PostgreSQL real (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('checkout_test')
      .withUsername('checkout')
      .withPassword('checkout')
      .start();
    const url = container.getConnectionUri();
    process.env.DATABASE_URL = url;
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
    prisma = new PrismaClient({ datasources: { db: { url } } });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('20 compras simultáneas sobre stock 5 → exactamente 5 aprobadas y stock final 0', async () => {
    const product = await prisma.product.create({
      data: {
        sku: 'CONC-001',
        name: 'Producto concurrencia',
        priceCents: BigInt(1_000_000),
        stock: 5,
      },
    });

    const attempts = Array.from({ length: 20 }, () =>
      prisma.$transaction(async (tx) => {
        // Mismo UPDATE condicional que usa completeApprovedPayment.
        const updated = await tx.product.updateMany({
          where: { id: product.id, stock: { gte: 1 } },
          data: { stock: { decrement: 1 }, version: { increment: 1 } },
        });
        return updated.count === 1 ? 'APPROVED' : 'OUT_OF_STOCK';
      }),
    );

    const results = await Promise.all(attempts);
    const approved = results.filter((r) => r === 'APPROVED').length;
    const finalProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });

    expect(approved).toBe(5);
    expect(finalProduct.stock).toBe(0);
    expect(finalProduct.version).toBe(5);
  }, 60_000);

  it('compra multi-producto atómica: 5 intentos con stock A=3, B=2 → exactamente 2 aprobados', async () => {
    class OutOfStockSignal extends Error {}
    const productA = await prisma.product.create({
      data: { sku: 'MULTI-A', name: 'Producto A', priceCents: BigInt(1_000), stock: 3 },
    });
    const productB = await prisma.product.create({
      data: { sku: 'MULTI-B', name: 'Producto B', priceCents: BigInt(2_000), stock: 2 },
    });

    const attempt = () =>
      prisma
        .$transaction(async (tx) => {
          for (const productId of [productA.id, productB.id]) {
            const updated = await tx.product.updateMany({
              where: { id: productId, stock: { gte: 1 } },
              data: { stock: { decrement: 1 }, version: { increment: 1 } },
            });
            if (updated.count === 0) {
              throw new OutOfStockSignal();
            }
          }
          return 'APPROVED';
        })
        .catch((error: unknown) => {
          if (error instanceof OutOfStockSignal) {
            return 'OUT_OF_STOCK';
          }
          throw error;
        });

    const results = await Promise.all(Array.from({ length: 5 }, attempt));
    expect(results.filter((result) => result === 'APPROVED')).toHaveLength(2);

    const finalA = await prisma.product.findUniqueOrThrow({ where: { id: productA.id } });
    const finalB = await prisma.product.findUniqueOrThrow({ where: { id: productB.id } });
    // El rollback devuelve el stock de A cuando B se agota: nunca queda descuadre.
    expect(finalA.stock).toBe(1);
    expect(finalB.stock).toBe(0);
  }, 60_000);

  it('las restricciones CHECK impiden stock negativo y precios no positivos', async () => {
    const product = await prisma.product.create({
      data: { sku: 'CHK-001', name: 'Check', priceCents: BigInt(100), stock: 1 },
    });
    await expect(
      prisma.product.update({ where: { id: product.id }, data: { stock: -1 } }),
    ).rejects.toThrow();
    await expect(
      prisma.product.update({ where: { id: product.id }, data: { priceCents: BigInt(0) } }),
    ).rejects.toThrow();
  });
});
