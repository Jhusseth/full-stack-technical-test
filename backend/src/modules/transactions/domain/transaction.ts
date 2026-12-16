import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../../../shared/result/domain-error';

export const TRANSACTION_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export const DELIVERY_STATUSES = [
  'PENDING_ASSIGNMENT',
  'ASSIGNED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const CURRENCY = 'COP';
export const BASE_FEE_CENTS = 300_000;
export const DELIVERY_FEE_CENTS = 1_500_000;
export const MAX_QUANTITY = 10;
export const MAX_ITEMS = 10;

/** Línea de la transacción: un producto del carrito con su precio congelado al crear. */
export interface TransactionItemProps {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface PricedItemInput {
  unitPriceCents: number;
  quantity: number;
}

export interface TransactionProps {
  id: string;
  reference: string;
  idempotencyKey: string;
  requestHash: string;
  customerId: string;
  items: TransactionItemProps[];
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  currency: string;
  status: TransactionStatus;
  gatewayTransactionId: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  failureReason: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Charges {
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

/**
 * Calcula los cargos siempre en el servidor a partir de las líneas del carrito.
 * El precio unitario viene de la base de datos; nunca se acepta un precio del cliente.
 */
export function calculateCharges(items: readonly PricedItemInput[]): Charges {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError('El carrito debe tener al menos un producto');
  }
  if (items.length > MAX_ITEMS) {
    throw new RangeError(`El carrito no puede superar ${MAX_ITEMS} productos distintos`);
  }
  const productAmountCents = items.reduce((total, item) => {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      throw new RangeError(`La cantidad debe ser un entero entre 1 y ${MAX_QUANTITY}`);
    }
    if (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents <= 0) {
      throw new RangeError('El precio unitario debe ser un entero positivo en centavos');
    }
    return total + item.unitPriceCents * item.quantity;
  }, 0);

  return {
    productAmountCents,
    baseFeeCents: BASE_FEE_CENTS,
    deliveryFeeCents: DELIVERY_FEE_CENTS,
    totalCents: productAmountCents + BASE_FEE_CENTS + DELIVERY_FEE_CENTS,
  };
}

/** Máquina de estados de la transacción. */
export const ALLOWED_TRANSITIONS: Readonly<
  Record<TransactionStatus, readonly TransactionStatus[]>
> = {
  PENDING: ['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'],
  ERROR: ['APPROVED', 'DECLINED', 'VOIDED'],
  DECLINED: ['APPROVED'],
  APPROVED: ['VOIDED'],
  VOIDED: [],
};

export function canTransition(from: TransactionStatus, to: TransactionStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function transition(
  from: TransactionStatus,
  to: TransactionStatus,
): Result<TransactionStatus, DomainError> {
  return canTransition(from, to)
    ? ok(to)
    : err({ kind: 'INVALID_TRANSITION', from, to } as DomainError);
}

export class Transaction {
  private constructor(private readonly props: TransactionProps) {}

  static fromPersistence(props: TransactionProps): Transaction {
    return new Transaction({ ...props, items: props.items.map((item) => ({ ...item })) });
  }

  get id(): string {
    return this.props.id;
  }
  get reference(): string {
    return this.props.reference;
  }
  get idempotencyKey(): string {
    return this.props.idempotencyKey;
  }
  get requestHash(): string {
    return this.props.requestHash;
  }
  get customerId(): string {
    return this.props.customerId;
  }
  get items(): readonly TransactionItemProps[] {
    return this.props.items;
  }
  get productAmountCents(): number {
    return this.props.productAmountCents;
  }
  get baseFeeCents(): number {
    return this.props.baseFeeCents;
  }
  get deliveryFeeCents(): number {
    return this.props.deliveryFeeCents;
  }
  get totalCents(): number {
    return this.props.totalCents;
  }
  get currency(): string {
    return this.props.currency;
  }
  get status(): TransactionStatus {
    return this.props.status;
  }
  get gatewayTransactionId(): string | null {
    return this.props.gatewayTransactionId;
  }
  get cardBrand(): string | null {
    return this.props.cardBrand;
  }
  get cardLast4(): string | null {
    return this.props.cardLast4;
  }
  get failureReason(): string | null {
    return this.props.failureReason;
  }

  isPayable(): boolean {
    return this.props.status === 'PENDING';
  }

  toProps(): TransactionProps {
    return { ...this.props, items: this.props.items.map((item) => ({ ...item })) };
  }
}
