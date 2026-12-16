import {
  BASE_FEE_CENTS,
  DELIVERY_FEE_CENTS,
  calculateCartTotals,
  toCheckoutItems,
} from './pricing';

describe('pricing', () => {
  it('calcula el subtotal y los cargos estimados de varias líneas', () => {
    expect(
      calculateCartTotals([
        { unitPriceCents: 25_000_000, quantity: 2 },
        { unitPriceCents: 9_900_000, quantity: 1 },
      ]),
    ).toEqual({
      productAmountCents: 59_900_000,
      baseFeeCents: BASE_FEE_CENTS,
      deliveryFeeCents: DELIVERY_FEE_CENTS,
      totalCents: 59_900_000 + BASE_FEE_CENTS + DELIVERY_FEE_CENTS,
    });
  });

  it('un carrito vacío solo suma los cargos fijos', () => {
    expect(calculateCartTotals([])).toEqual({
      productAmountCents: 0,
      baseFeeCents: BASE_FEE_CENTS,
      deliveryFeeCents: DELIVERY_FEE_CENTS,
      totalCents: BASE_FEE_CENTS + DELIVERY_FEE_CENTS,
    });
  });

  it('toCheckoutItems congela nombre, precio unitario y total de línea', () => {
    expect(
      toCheckoutItems([
        { productId: 'p1', name: 'Producto 1', unitPriceCents: 1_000, quantity: 3 },
        { productId: 'p2', name: 'Producto 2', unitPriceCents: 500, quantity: 1 },
      ]),
    ).toEqual([
      {
        productId: 'p1',
        name: 'Producto 1',
        unitPriceCents: 1_000,
        quantity: 3,
        lineTotalCents: 3_000,
      },
      {
        productId: 'p2',
        name: 'Producto 2',
        unitPriceCents: 500,
        quantity: 1,
        lineTotalCents: 500,
      },
    ]);
  });
});
