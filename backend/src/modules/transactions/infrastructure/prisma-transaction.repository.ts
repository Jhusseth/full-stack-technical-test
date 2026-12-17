import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  Prisma,
  Transaction as PrismaTransaction,
  TransactionItem as PrismaTransactionItem,
} from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { Transaction, type TransactionStatus } from '../domain/transaction';
import type {
  CompletePaymentResult,
  CreateTransactionRecord,
  IdempotencyLookup,
  StatusPatch,
  TransactionRepositoryPort,
} from '../application/ports/transaction.repository.port';

type PrismaTransactionWithItems = PrismaTransaction & { items: PrismaTransactionItem[] };

const WITH_ITEMS = { items: true } satisfies Prisma.TransactionInclude;

/** Señal interna para revertir la transacción de BD cuando un ítem se queda sin stock. */
class OutOfStockSignal extends Error {}

function toDomain(row: PrismaTransactionWithItems): Transaction {
  return Transaction.fromPersistence({
    id: row.id,
    reference: row.reference,
    idempotencyKey: row.idempotencyKey,
    requestHash: row.requestHash,
    customerId: row.customerId,
    items: row.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      unitPriceCents: Number(item.unitPriceCents),
      quantity: item.quantity,
      lineTotalCents: Number(item.lineTotalCents),
    })),
    productAmountCents: Number(row.productAmountCents),
    baseFeeCents: Number(row.baseFeeCents),
    deliveryFeeCents: Number(row.deliveryFeeCents),
    totalCents: Number(row.totalCents),
    currency: row.currency,
    status: row.status,
    gatewayTransactionId: row.gatewayTransactionId,
    cardBrand: row.cardBrand,
    cardLast4: row.cardLast4,
    failureReason: row.failureReason,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function referenceDateKey(now: Date): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

@Injectable()
export class PrismaTransactionRepository implements TransactionRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Transaction | null> {
    const row = await this.prisma.transaction.findUnique({ where: { id }, include: WITH_ITEMS });
    return row ? toDomain(row) : null;
  }

  async findByReference(reference: string): Promise<Transaction | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { reference },
      include: WITH_ITEMS,
    });
    return row ? toDomain(row) : null;
  }

  async findByGatewayTransactionId(gatewayTransactionId: string): Promise<Transaction | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { gatewayTransactionId },
      include: WITH_ITEMS,
    });
    return row ? toDomain(row) : null;
  }

  async findByIdempotencyKey(key: string): Promise<IdempotencyLookup | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { idempotencyKey: key },
      include: WITH_ITEMS,
    });
    return row ? { transaction: toDomain(row), requestHash: row.requestHash } : null;
  }

  /**
   * Referencia legible y única: `CHK-<AAAAMMDD>-<secuencia>-<sufijo aleatorio>`.
   *
   * El sufijo aleatorio evita colisiones cuando varias bases de datos/ambientes comparten la
   * misma cuenta de la pasarela (p. ej. sandbox en local y producción) o cuando la secuencia
   * diaria se reinicia tras recrear la base: la referencia es la clave de idempotencia en la
   * pasarela, así que no puede repetirse entre entornos.
   */
  async nextReference(now: Date): Promise<string> {
    const prefix = `CHK-${referenceDateKey(now)}-`;
    const count = await this.prisma.transaction.count({
      where: { reference: { startsWith: prefix } },
    });
    const sequence = String(count + 1).padStart(6, '0');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `${prefix}${sequence}-${suffix}`;
  }

  async create(record: CreateTransactionRecord): Promise<Transaction> {
    const row = await this.prisma.transaction.create({
      data: {
        id: record.id,
        reference: record.reference,
        idempotencyKey: record.idempotencyKey,
        requestHash: record.requestHash,
        customerId: record.customerId,
        productAmountCents: BigInt(record.productAmountCents),
        baseFeeCents: BigInt(record.baseFeeCents),
        deliveryFeeCents: BigInt(record.deliveryFeeCents),
        totalCents: BigInt(record.totalCents),
        currency: record.currency,
        status: 'PENDING',
        items: {
          create: record.items.map((item) => ({
            productId: item.productId,
            name: item.name,
            unitPriceCents: BigInt(item.unitPriceCents),
            quantity: item.quantity,
            lineTotalCents: BigInt(item.lineTotalCents),
          })),
        },
        delivery: {
          create: {
            addressLine: record.delivery.addressLine,
            city: record.delivery.city,
            department: record.delivery.department,
            postalCode: record.delivery.postalCode,
            notes: record.delivery.notes,
            status: 'PENDING_ASSIGNMENT',
          },
        },
      },
      include: WITH_ITEMS,
    });
    return toDomain(row);
  }

  async updateStatus(
    id: string,
    status: TransactionStatus,
    patch: StatusPatch = {},
  ): Promise<Transaction> {
    const row = await this.prisma.transaction.update({
      where: { id },
      data: {
        status,
        version: { increment: 1 },
        ...(patch.gatewayTransactionId !== undefined
          ? { gatewayTransactionId: patch.gatewayTransactionId }
          : {}),
        ...(patch.cardBrand !== undefined ? { cardBrand: patch.cardBrand } : {}),
        ...(patch.cardLast4 !== undefined ? { cardLast4: patch.cardLast4 } : {}),
        ...(patch.failureReason !== undefined ? { failureReason: patch.failureReason } : {}),
      },
      include: WITH_ITEMS,
    });
    return toDomain(row);
  }

  async completeApprovedPayment(input: {
    transactionId: string;
    items: { productId: string; quantity: number }[];
    gatewayTransactionId: string;
    cardBrand?: string | null;
    cardLast4?: string | null;
  }): Promise<CompletePaymentResult> {
    try {
      return await this.prisma.$transaction(async (tx): Promise<CompletePaymentResult> => {
        for (const item of input.items) {
          // Descuento condicional por línea: solo resta si hay stock suficiente.
          const updated = await tx.product.updateMany({
            where: { id: item.productId, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity }, version: { increment: 1 } },
          });
          if (updated.count === 0) {
            // Revierte los descuentos ya aplicados a las líneas anteriores.
            throw new OutOfStockSignal(item.productId);
          }
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              transactionId: input.transactionId,
              delta: -item.quantity,
              reason: 'PAYMENT_APPROVED',
            },
          });
        }

        await tx.delivery.update({
          where: { transactionId: input.transactionId },
          data: { status: 'ASSIGNED' },
        });
        const row = await tx.transaction.update({
          where: { id: input.transactionId },
          data: {
            status: 'APPROVED',
            gatewayTransactionId: input.gatewayTransactionId,
            cardBrand: input.cardBrand ?? null,
            cardLast4: input.cardLast4 ?? null,
            failureReason: null,
            version: { increment: 1 },
          },
          include: WITH_ITEMS,
        });
        return { outcome: 'APPROVED', transaction: toDomain(row) };
      });
    } catch (error) {
      if (error instanceof OutOfStockSignal) {
        return { outcome: 'OUT_OF_STOCK' };
      }
      throw error;
    }
  }
}
