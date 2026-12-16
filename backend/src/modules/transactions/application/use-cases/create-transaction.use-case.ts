import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import { sha256Hex, stableStringify } from '../../../../shared/crypto/hash';
import { MetricsService } from '../../../../shared/metrics/metrics.service';
import type { DomainError } from '../../../../shared/result/domain-error';
import { normalizeEmail, type CustomerInput } from '../../../customers/domain/customer';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from '../../../customers/application/ports/customer.repository.port';
import type { Product } from '../../../products/domain/product';
import {
  PRODUCT_REPOSITORY,
  type ProductRepositoryPort,
} from '../../../products/application/ports/product.repository.port';
import {
  validateCheckoutInput,
  type CartItemInput,
  type DeliveryInput,
} from '../../domain/checkout-validation';
import {
  CURRENCY,
  calculateCharges,
  type Transaction,
  type TransactionItemProps,
} from '../../domain/transaction';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';

export interface CreateTransactionCommand {
  idempotencyKey: string | undefined;
  items: CartItemInput[];
  customer: CustomerInput;
  delivery: DeliveryInput;
}

export interface CreatedTransaction {
  transaction: Transaction;
  replayed: boolean;
}

interface NormalizedCheckout {
  items: { productId: string; quantity: number }[];
  customer: { email: string; fullName: string; phone: string | null };
  delivery: {
    addressLine: string;
    city: string;
    department: string;
    postalCode: string | null;
    notes: string | null;
  };
}

function normalizeItems(items: readonly CartItemInput[] | undefined): NormalizedCheckout['items'] {
  if (!Array.isArray(items)) {
    return [];
  }
  return (
    items
      .map((item) => ({
        productId: (item?.productId ?? '').trim().toLowerCase(),
        quantity: item?.quantity,
      }))
      // El hash y la persistencia no dependen del orden en que el carrito envió los productos.
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
  );
}

function normalizeCheckout(command: CreateTransactionCommand): NormalizedCheckout {
  return {
    items: normalizeItems(command.items),
    customer: {
      email: normalizeEmail(command.customer?.email ?? ''),
      fullName: (command.customer?.fullName ?? '').trim(),
      phone: command.customer?.phone?.trim() || null,
    },
    delivery: {
      addressLine: (command.delivery?.addressLine ?? '').trim(),
      city: (command.delivery?.city ?? '').trim(),
      department: (command.delivery?.department ?? '').trim(),
      postalCode: command.delivery?.postalCode?.trim() || null,
      notes: command.delivery?.notes?.trim() || null,
    },
  };
}

@Injectable()
export class CreateTransactionUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepositoryPort,
    @Inject(CUSTOMER_REPOSITORY) private readonly customers: CustomerRepositoryPort,
    private readonly metrics: MetricsService,
  ) {}

  execute(command: CreateTransactionCommand): ResultAsync<CreatedTransaction, DomainError> {
    const key = command.idempotencyKey?.trim() ?? '';
    if (key.length < 8 || key.length > 64) {
      return errAsync({ kind: 'INVALID_IDEMPOTENCY_KEY' });
    }

    const normalized = normalizeCheckout(command);
    const requestHash = sha256Hex(stableStringify(normalized));

    return ResultAsync.fromSafePromise(this.transactions.findByIdempotencyKey(key)).andThen(
      (existing): ResultAsync<CreatedTransaction, DomainError> => {
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return errAsync({ kind: 'IDEMPOTENCY_KEY_REUSED', key });
          }
          this.metrics.incIdempotencyReplays();
          return okAsync({ transaction: existing.transaction, replayed: true });
        }

        const errors = validateCheckoutInput(normalized);
        if (Object.keys(errors).length > 0) {
          return errAsync({ kind: 'VALIDATION_FAILED', fields: errors });
        }

        return ResultAsync.combine(
          normalized.items.map((item) =>
            ResultAsync.fromSafePromise(this.products.findById(item.productId)),
          ),
        ).andThen((maybeProducts): ResultAsync<CreatedTransaction, DomainError> => {
          const validated: { product: Product; quantity: number }[] = [];
          for (let index = 0; index < normalized.items.length; index += 1) {
            const item = normalized.items[index];
            const product = maybeProducts[index];
            if (!item || !product) {
              return errAsync({
                kind: 'PRODUCT_NOT_FOUND',
                productId: item?.productId ?? normalized.items[index]?.productId ?? '',
              });
            }
            if (!product.hasStock(item.quantity)) {
              return errAsync({
                kind: 'OUT_OF_STOCK',
                productId: product.id,
                requested: item.quantity,
                available: product.stock,
              });
            }
            validated.push({ product, quantity: item.quantity });
          }

          const pricedItems: TransactionItemProps[] = validated.map(({ product, quantity }) => ({
            productId: product.id,
            name: product.name,
            unitPriceCents: product.priceCents,
            quantity,
            lineTotalCents: product.priceCents * quantity,
          }));
          const charges = calculateCharges(pricedItems);

          return ResultAsync.fromSafePromise(
            this.customers.upsertByEmail(normalized.customer),
          ).andThen(({ customer }) =>
            ResultAsync.fromSafePromise(this.transactions.nextReference(new Date())).andThen(
              (reference) =>
                ResultAsync.fromSafePromise(
                  this.transactions.create({
                    id: randomUUID(),
                    reference,
                    idempotencyKey: key,
                    requestHash,
                    customerId: customer.id,
                    items: pricedItems,
                    ...charges,
                    currency: CURRENCY,
                    delivery: normalized.delivery,
                  }),
                ).map((transaction) => ({ transaction, replayed: false })),
            ),
          );
        });
      },
    );
  }
}
