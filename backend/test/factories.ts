import { Customer, type CustomerProps } from '../src/modules/customers/domain/customer';
import { Product, type ProductProps } from '../src/modules/products/domain/product';
import {
  Transaction,
  type TransactionItemProps,
  type TransactionProps,
} from '../src/modules/transactions/domain/transaction';

export const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
export const SECOND_PRODUCT_ID = '55555555-5555-4555-8555-555555555555';

export function aProduct(overrides: Partial<ProductProps> = {}): Product {
  return Product.fromPersistence({
    id: PRODUCT_ID,
    sku: 'SKU-1',
    name: 'Producto de prueba',
    description: 'Descripción',
    imageUrl: null,
    priceCents: 10_000,
    stock: 5,
    version: 0,
    ...overrides,
  });
}

export function aCustomer(overrides: Partial<CustomerProps> = {}): Customer {
  return Customer.fromPersistence({
    id: '22222222-2222-4222-8222-222222222222',
    email: 'ana@correo.com',
    fullName: 'Ana Pérez',
    phone: '+573001112233',
    ...overrides,
  });
}

export function aTransactionItem(
  overrides: Partial<TransactionItemProps> = {},
): TransactionItemProps {
  return {
    productId: PRODUCT_ID,
    name: 'Producto de prueba',
    unitPriceCents: 10_000,
    quantity: 2,
    lineTotalCents: 20_000,
    ...overrides,
  };
}

export function aTransaction(overrides: Partial<TransactionProps> = {}): Transaction {
  const items = overrides.items ?? [aTransactionItem()];
  const productAmountCents = items.reduce((total, item) => total + item.lineTotalCents, 0);
  const baseFeeCents = 300_000;
  const deliveryFeeCents = 1_500_000;
  return Transaction.fromPersistence({
    id: '33333333-3333-4333-8333-333333333333',
    reference: 'CHK-20261215-000001',
    idempotencyKey: 'idem-key-12345678',
    requestHash: 'hash',
    customerId: '22222222-2222-4222-8222-222222222222',
    items,
    productAmountCents,
    baseFeeCents,
    deliveryFeeCents,
    totalCents: productAmountCents + baseFeeCents + deliveryFeeCents,
    currency: 'COP',
    status: 'PENDING',
    gatewayTransactionId: null,
    cardBrand: null,
    cardLast4: null,
    failureReason: null,
    version: 0,
    createdAt: new Date('2026-12-15T10:00:00.000Z'),
    updatedAt: new Date('2026-12-15T10:00:00.000Z'),
    ...overrides,
  });
}

export const validCheckoutCommand = {
  idempotencyKey: 'idem-key-12345678',
  items: [{ productId: PRODUCT_ID, quantity: 2 }],
  customer: { email: 'Ana@Correo.com ', fullName: ' Ana Pérez ', phone: '+573001112233' },
  delivery: {
    addressLine: 'Cra 7 # 45-10',
    city: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: '110111',
  },
};
