import { createHash } from 'node:crypto';
import {
  aTransaction,
  aTransactionItem,
  PRODUCT_ID,
  SECOND_PRODUCT_ID,
} from '../../../test/factories';
import {
  validateCartItems,
  validateCheckoutInput,
  validateDeliveryInput,
  type CheckoutInput,
} from './domain/checkout-validation';
import {
  BASE_FEE_CENTS,
  DELIVERY_FEE_CENTS,
  MAX_ITEMS,
  MAX_QUANTITY,
  canTransition,
  calculateCharges,
  transition,
} from './domain/transaction';
import { presentTransaction } from './presentation/transaction.presenter';
import { buildWidgetConfig, calculateIntegritySignature } from './domain/widget-config';

describe('calculateCharges', () => {
  it('suma las líneas del carrito + cargo base + envío, siempre en centavos', () => {
    expect(
      calculateCharges([
        { unitPriceCents: 25_000_000, quantity: 2 },
        { unitPriceCents: 9_900_000, quantity: 1 },
      ]),
    ).toEqual({
      productAmountCents: 59_900_000,
      baseFeeCents: BASE_FEE_CENTS,
      deliveryFeeCents: DELIVERY_FEE_CENTS,
      totalCents: 59_900_000 + 300_000 + 1_500_000,
    });
  });

  it('acepta una sola línea', () => {
    expect(calculateCharges([{ unitPriceCents: 1_000, quantity: 3 }]).productAmountCents).toBe(
      3_000,
    );
  });

  it.each([[], 'no-array', undefined, null])('rechaza un carrito vacío o inválido %p', (items) => {
    expect(() => calculateCharges(items as never)).toThrow(RangeError);
  });

  it('rechaza más de MAX_ITEMS líneas', () => {
    const items = Array.from({ length: MAX_ITEMS + 1 }, () => ({
      unitPriceCents: 1_000,
      quantity: 1,
    }));
    expect(() => calculateCharges(items)).toThrow(/10 productos/);
  });

  it.each([0, -1, 1.5, MAX_QUANTITY + 1, Number.NaN])('rechaza cantidad inválida %p', (qty) => {
    expect(() => calculateCharges([{ unitPriceCents: 100, quantity: qty }])).toThrow(RangeError);
  });

  it.each([0, -10, 9.99, Number.NaN])('rechaza precio inválido %p', (price) => {
    expect(() => calculateCharges([{ unitPriceCents: price, quantity: 1 }])).toThrow(RangeError);
  });
});

describe('máquina de estados', () => {
  it.each([
    ['PENDING', 'APPROVED'],
    ['PENDING', 'DECLINED'],
    ['PENDING', 'ERROR'],
    ['PENDING', 'VOIDED'],
    ['ERROR', 'APPROVED'],
    ['DECLINED', 'APPROVED'],
    ['APPROVED', 'VOIDED'],
  ] as const)('permite %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(transition(from, to).isOk()).toBe(true);
  });

  it.each([
    ['APPROVED', 'PENDING'],
    ['VOIDED', 'APPROVED'],
    ['DECLINED', 'ERROR'],
    ['PENDING', 'PENDING'],
    ['ERROR', 'PENDING'],
  ] as const)('rechaza %s → %s con INVALID_TRANSITION', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    const result = transition(from, to);
    expect(result.isErr() && result.error).toEqual({ kind: 'INVALID_TRANSITION', from, to });
  });
});

describe('validación del carrito', () => {
  const items = [
    { productId: PRODUCT_ID, quantity: 1 },
    { productId: SECOND_PRODUCT_ID, quantity: 2 },
  ];

  it('acepta un carrito válido', () => {
    expect(validateCartItems(items)).toEqual({});
  });

  it('rechaza carrito vacío o que no es arreglo', () => {
    expect(validateCartItems([]).items).toBeDefined();
    expect(validateCartItems(undefined as never).items).toBeDefined();
    expect(validateCartItems('x' as never).items).toBeDefined();
  });

  it('rechaza más de MAX_ITEMS productos distintos', () => {
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, index) => ({
      productId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      quantity: 1,
    }));
    expect(validateCartItems(many).items?.[0]).toMatch(/10 productos/);
  });

  it('rechaza productId inválido, duplicado y cantidad fuera de rango', () => {
    const errors = validateCartItems([
      { productId: 'no-uuid', quantity: 0 },
      { productId: PRODUCT_ID, quantity: 1 },
      { productId: PRODUCT_ID, quantity: 1 },
      { productId: SECOND_PRODUCT_ID, quantity: MAX_QUANTITY + 1 },
    ]);
    expect(Object.keys(errors).sort()).toEqual(
      ['items.0.productId', 'items.0.quantity', 'items.2.productId', 'items.3.quantity'].sort(),
    );
    expect(errors['items.2.productId']?.[0]).toMatch(/repetido/);
  });

  it('trata como duplicado el mismo UUID en distinto formato de mayúsculas', () => {
    const upper = { productId: PRODUCT_ID.toUpperCase(), quantity: 1 };
    const errors = validateCartItems([{ productId: PRODUCT_ID, quantity: 1 }, upper]);
    expect(errors['items.1.productId']).toBeDefined();
  });
});

describe('validación de checkout', () => {
  const valid: CheckoutInput = {
    items: [{ productId: PRODUCT_ID, quantity: 1 }],
    customer: { email: 'a@b.co', fullName: 'Ana', phone: '+573001112233' },
    delivery: {
      addressLine: 'Cra 7 # 45-10',
      city: 'Bogotá',
      department: 'Cundinamarca',
      postalCode: '110111',
      notes: 'Torre 2',
    },
  };

  it('acepta un checkout válido', () => {
    expect(validateCheckoutInput(valid)).toEqual({});
  });

  it('valida la entrega campo por campo', () => {
    const errors = validateDeliveryInput({
      addressLine: 'x',
      city: '',
      department: 'A',
      postalCode: 'abc',
      notes: 'n'.repeat(256),
    });
    expect(Object.keys(errors).sort()).toEqual(
      ['addressLine', 'city', 'department', 'notes', 'postalCode'].sort(),
    );
    expect(
      validateDeliveryInput({
        addressLine: '  Calle 10 # 20-30 ',
        city: 'Cali',
        department: 'Valle',
      }),
    ).toEqual({});
  });

  it('prefija errores de cliente, entrega e items', () => {
    const errors = validateCheckoutInput({
      ...valid,
      items: [{ productId: 'mal', quantity: 0 }],
      customer: { email: 'mal', fullName: '' },
      delivery: { addressLine: '', city: '', department: '' },
    });
    expect(errors['items.0.productId']).toBeDefined();
    expect(errors['items.0.quantity']).toBeDefined();
    expect(errors['customer.email']).toBeDefined();
    expect(errors['customer.fullName']).toBeDefined();
    expect(errors['delivery.addressLine']).toBeDefined();
    expect(errors['delivery.city']).toBeDefined();
    expect(errors['delivery.department']).toBeDefined();
  });
});

describe('Transaction y presenter', () => {
  it('expone todas sus propiedades y es pagable solo en PENDING', () => {
    const tx = aTransaction();
    expect(tx.id).toBeTruthy();
    expect(tx.reference).toBe('CHK-20261215-000001');
    expect(tx.idempotencyKey).toBe('idem-key-12345678');
    expect(tx.requestHash).toBe('hash');
    expect(tx.customerId).toBeTruthy();
    expect(tx.items).toEqual([aTransactionItem()]);
    expect(tx.productAmountCents).toBe(20_000);
    expect(tx.baseFeeCents).toBe(300_000);
    expect(tx.deliveryFeeCents).toBe(1_500_000);
    expect(tx.totalCents).toBe(1_820_000);
    expect(tx.currency).toBe('COP');
    expect(tx.status).toBe('PENDING');
    expect(tx.gatewayTransactionId).toBeNull();
    expect(tx.cardBrand).toBeNull();
    expect(tx.cardLast4).toBeNull();
    expect(tx.failureReason).toBeNull();
    expect(tx.isPayable()).toBe(true);
    expect(aTransaction({ status: 'APPROVED' }).isPayable()).toBe(false);
    expect(tx.toProps().reference).toBe(tx.reference);
  });

  it('copia las líneas para no compartir referencias mutables', () => {
    const tx = aTransaction();
    const props = tx.toProps();
    props.items[0]!.name = 'mutado';
    expect(tx.items[0]!.name).toBe('Producto de prueba');
    const second = aTransaction();
    second.toProps().items.push(aTransactionItem({ name: 'extra' }));
    expect(tx.items).toHaveLength(1);
  });

  it('suma varias líneas en los totales', () => {
    const tx = aTransaction({
      items: [
        aTransactionItem(),
        aTransactionItem({
          productId: SECOND_PRODUCT_ID,
          name: 'Segundo',
          unitPriceCents: 5_000,
          quantity: 1,
          lineTotalCents: 5_000,
        }),
      ],
    });
    expect(tx.productAmountCents).toBe(25_000);
    expect(tx.totalCents).toBe(1_825_000);
  });

  it('presentTransaction incluye items y no expone idempotencyKey ni requestHash', () => {
    const response = presentTransaction(aTransaction({ cardBrand: 'VISA', cardLast4: '4242' }));
    expect(response).toMatchObject({
      reference: 'CHK-20261215-000001',
      status: 'PENDING',
      cardBrand: 'VISA',
      cardLast4: '4242',
      totalCents: 1_820_000,
      createdAt: '2026-12-15T10:00:00.000Z',
      items: [
        {
          productId: PRODUCT_ID,
          name: 'Producto de prueba',
          unitPriceCents: 10_000,
          quantity: 2,
          lineTotalCents: 20_000,
        },
      ],
    });
    expect(response).not.toHaveProperty('idempotencyKey');
    expect(response).not.toHaveProperty('requestHash');
  });
});

describe('widget de pago (config pública y firma de integridad)', () => {
  const params = {
    scriptUrl: 'https://checkout.test.local/widget.js',
    publicKey: 'pub_test_key',
    integritySecret: 'test_integrity_secret',
  };

  it('calculateIntegritySignature es SHA-256(reference + amountInCents + currency + secret)', () => {
    // Vector conocido calculado con sha256sum
    const expected = createHash('sha256')
      .update('CHK-20261215-0000011820000COPtest_integrity_secret')
      .digest('hex');
    expect(
      calculateIntegritySignature('CHK-20261215-000001', 1_820_000, 'COP', 'test_integrity_secret'),
    ).toBe(expected);
  });

  it('buildWidgetConfig expone solo valores públicos y la firma del servidor', () => {
    const config = buildWidgetConfig(aTransaction(), params);
    expect(config).toEqual({
      scriptUrl: 'https://checkout.test.local/widget.js',
      publicKey: 'pub_test_key',
      currency: 'COP',
      amountInCents: 1_820_000,
      reference: 'CHK-20261215-000001',
      signatureIntegrity: calculateIntegritySignature(
        'CHK-20261215-000001',
        1_820_000,
        'COP',
        'test_integrity_secret',
      ),
    });
    expect(JSON.stringify(config)).not.toContain('test_integrity_secret');
  });

  it('presentTransaction incluye el widget cuando se pasa y null si no', () => {
    const widget = buildWidgetConfig(aTransaction(), params);
    expect(presentTransaction(aTransaction(), widget).widget).toEqual(widget);
    expect(presentTransaction(aTransaction()).widget).toBeNull();
  });
});
