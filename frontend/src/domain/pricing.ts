import type { CartLine, CheckoutItem } from './models';

export const BASE_FEE_CENTS = 300_000;
export const DELIVERY_FEE_CENTS = 1_500_000;
export const MAX_ITEM_QUANTITY = 10;

export interface CartTotals {
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

/** Estimación local de cargos; el servidor siempre recalcula los importes autoritativos. */
export function calculateCartTotals(
  lines: readonly Pick<CheckoutItem, 'unitPriceCents' | 'quantity'>[],
): CartTotals {
  const productAmountCents = lines.reduce(
    (total, line) => total + line.unitPriceCents * line.quantity,
    0,
  );
  return {
    productAmountCents,
    baseFeeCents: BASE_FEE_CENTS,
    deliveryFeeCents: DELIVERY_FEE_CENTS,
    totalCents: productAmountCents + BASE_FEE_CENTS + DELIVERY_FEE_CENTS,
  };
}

/** Convierte líneas del carrito en líneas de checkout con precio congelado. */
export function toCheckoutItems(
  lines: readonly Pick<CartLine, 'productId' | 'name' | 'unitPriceCents' | 'quantity'>[],
): CheckoutItem[] {
  return lines.map((line) => ({
    productId: line.productId,
    name: line.name,
    unitPriceCents: line.unitPriceCents,
    quantity: line.quantity,
    lineTotalCents: line.unitPriceCents * line.quantity,
  }));
}
