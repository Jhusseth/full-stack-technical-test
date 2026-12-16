import type { Transaction, TransactionStatus } from '../../domain/transaction';

export const TRANSACTION_REPOSITORY = Symbol('TRANSACTION_REPOSITORY');

export interface CreateTransactionItemRecord {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface CreateTransactionRecord {
  id: string;
  reference: string;
  idempotencyKey: string;
  requestHash: string;
  customerId: string;
  items: CreateTransactionItemRecord[];
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  currency: string;
  delivery: {
    addressLine: string;
    city: string;
    department: string;
    postalCode: string | null;
    notes: string | null;
  };
}

export interface StatusPatch {
  gatewayTransactionId?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  failureReason?: string | null;
}

export type CompletePaymentResult =
  { outcome: 'APPROVED'; transaction: Transaction } | { outcome: 'OUT_OF_STOCK' };

export interface IdempotencyLookup {
  transaction: Transaction;
  requestHash: string;
}

export interface PaymentStockItem {
  productId: string;
  quantity: number;
}

export interface TransactionRepositoryPort {
  findById(id: string): Promise<Transaction | null>;
  findByReference(reference: string): Promise<Transaction | null>;
  findByGatewayTransactionId(gatewayTransactionId: string): Promise<Transaction | null>;
  findByIdempotencyKey(key: string): Promise<IdempotencyLookup | null>;
  nextReference(now: Date): Promise<string>;
  create(record: CreateTransactionRecord): Promise<Transaction>;
  updateStatus(id: string, status: TransactionStatus, patch?: StatusPatch): Promise<Transaction>;
  /**
   * Descuenta stock de cada línea de forma condicional y, solo si TODAS tienen stock, marca la
   * transacción APPROVED, asigna la entrega y registra los movimientos. Todo dentro de una misma
   * transacción de base de datos: si un ítem falla, se revierte el descuento de los anteriores.
   */
  completeApprovedPayment(input: {
    transactionId: string;
    items: PaymentStockItem[];
    gatewayTransactionId: string;
    cardBrand?: string | null;
    cardLast4?: string | null;
  }): Promise<CompletePaymentResult>;
}
