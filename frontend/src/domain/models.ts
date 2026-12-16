export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  stock: number;
  available: boolean;
}

export const TRANSACTION_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface TransactionItem {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

/** Configuración pública que devuelve el backend para abrir el widget de la pasarela. */
export interface PaymentWidgetConfig {
  scriptUrl: string;
  publicKey: string;
  currency: string;
  amountInCents: number;
  reference: string;
  signatureIntegrity: string;
}

export interface Transaction {
  id: string;
  reference: string;
  status: TransactionStatus;
  items: TransactionItem[];
  productAmountCents: number;
  baseFeeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  currency: string;
  cardBrand: string | null;
  cardLast4: string | null;
  failureReason: string | null;
  createdAt: string;
  /** Config del widget de pago; solo viene cuando la transacción está PENDING. */
  widget: PaymentWidgetConfig | null;
}

export interface CustomerInput {
  email: string;
  fullName: string;
  phone?: string;
}

export interface DeliveryInput {
  addressLine: string;
  city: string;
  department: string;
  postalCode?: string;
  notes?: string;
}

/** Línea del carrito tal como se guarda en el estado (persistida, sin datos sensibles). */
export interface CartLine {
  productId: string;
  name: string;
  imageUrl: string | null;
  unitPriceCents: number;
  quantity: number;
  stock: number;
}

/** Línea congelada del checkout: el precio y nombre no cambian aunque el catálogo cambie. */
export interface CheckoutItem {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface CreateTransactionInput {
  items: { productId: string; quantity: number }[];
  customer: CustomerInput;
  delivery: DeliveryInput;
}

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  errors?: Record<string, string[]>;
}

export function isTerminalStatus(status: TransactionStatus): boolean {
  return status !== 'PENDING';
}

export function isProblemDetail(value: unknown): value is ProblemDetail {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.title === 'string' &&
    typeof candidate.detail === 'string' &&
    typeof candidate.status === 'number'
  );
}

/** Formatea centavos como moneda local sin decimales (COP no usa centavos en la práctica). */
export function formatMoney(cents: number, currency = 'COP'): string {
  const amount = cents / 100;
  try {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `$ ${Math.round(amount).toLocaleString('es-CO')}`;
  }
}
