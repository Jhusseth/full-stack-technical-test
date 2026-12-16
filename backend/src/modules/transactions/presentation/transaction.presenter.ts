import type { Transaction } from '../domain/transaction';
import type { PaymentWidgetConfig } from '../domain/widget-config';

export interface TransactionItemResponse {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface TransactionResponse {
  id: string;
  reference: string;
  status: string;
  items: TransactionItemResponse[];
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  currency: string;
  cardBrand: string | null;
  cardLast4: string | null;
  failureReason: string | null;
  createdAt: string;
  /** Configuración del widget de pago; solo presente mientras la transacción es PENDING. */
  widget: PaymentWidgetConfig | null;
}

/** Proyección pública: nunca expone idempotencyKey, requestHash ni datos internos. */
export function presentTransaction(
  transaction: Transaction,
  widget: PaymentWidgetConfig | null = null,
): TransactionResponse {
  const props = transaction.toProps();
  return {
    id: props.id,
    reference: props.reference,
    status: props.status,
    items: props.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      unitPriceCents: item.unitPriceCents,
      quantity: item.quantity,
      lineTotalCents: item.lineTotalCents,
    })),
    productAmountCents: props.productAmountCents,
    baseFeeCents: props.baseFeeCents,
    deliveryFeeCents: props.deliveryFeeCents,
    totalCents: props.totalCents,
    currency: props.currency,
    cardBrand: props.cardBrand,
    cardLast4: props.cardLast4,
    failureReason: props.failureReason,
    createdAt: props.createdAt.toISOString(),
    widget,
  };
}
