import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { makeStore, type AppStore } from '../src/store';

export function makeTestStore(usePersistence = false): AppStore {
  return makeStore(usePersistence);
}

export function renderWithStore(
  ui: ReactElement,
  options: { store?: AppStore; route?: string } = {},
) {
  const store = options.store ?? makeTestStore();
  const result = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[options.route ?? '/']}>{ui}</MemoryRouter>
    </Provider>,
  );
  return { store, ...result };
}

export const UUID_PRODUCT = '11111111-1111-4111-8111-111111111111';
export const UUID_PRODUCT_2 = '55555555-5555-4555-8555-555555555555';
export const UUID_TRANSACTION = '33333333-3333-4333-8333-333333333333';

export function aProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: UUID_PRODUCT,
    sku: 'AUR-001',
    name: 'Audífonos Aurora Pro',
    description: 'Cancelación activa de ruido',
    imageUrl: null,
    priceCents: 25_000_000,
    stock: 5,
    available: true,
    ...overrides,
  };
}

export function aTransactionItem(overrides: Record<string, unknown> = {}) {
  return {
    productId: UUID_PRODUCT,
    name: 'Audífonos Aurora Pro',
    unitPriceCents: 25_000_000,
    quantity: 1,
    lineTotalCents: 25_000_000,
    ...overrides,
  };
}

export function aTransaction(overrides: Record<string, unknown> = {}) {
  return {
    id: UUID_TRANSACTION,
    reference: 'CHK-20261215-000001',
    status: 'PENDING',
    items: [aTransactionItem()],
    productAmountCents: 25_000_000,
    baseFeeCents: 300_000,
    deliveryFeeCents: 1_500_000,
    totalCents: 26_800_000,
    currency: 'COP',
    cardBrand: null,
    cardLast4: null,
    failureReason: null,
    createdAt: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

/** Tarjeta VISA de prueba con estructura válida (Luhn, vencimiento futuro, CVC). */
export const validCardInput = {
  number: '4242 4242 4242 4242',
  expMonth: '12',
  expYear: '2035',
  cvc: '123',
  cardHolder: 'Ana Pérez',
};

export const normalizedCardInput = {
  number: '4242424242424242',
  expMonth: '12',
  expYear: '2035',
  cvc: '123',
  cardHolder: 'Ana Pérez',
};

export const validCardToken = 'tok_test_1234567890abcdef';

export function aTokenizedCard(overrides: Record<string, unknown> = {}) {
  return {
    token: validCardToken,
    brand: 'VISA',
    last4: '4242',
    ...overrides,
  };
}

export const validContact = {
  email: 'ana@correo.com',
  fullName: 'Ana Pérez',
  phone: '+573001112233',
};

export const validDelivery = {
  addressLine: 'Cra 7 # 45-10',
  city: 'Bogotá',
  department: 'Cundinamarca',
  postalCode: '110111',
  notes: 'Torre 2',
};
