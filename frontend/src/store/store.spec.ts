import { services } from '../app/container';
import type { ProblemDetail, Transaction } from '../domain/models';
import * as apiClient from '../infrastructure/http/api-client';
import {
  aProduct,
  aTransaction,
  makeTestStore,
  UUID_PRODUCT,
  UUID_PRODUCT_2,
  UUID_TRANSACTION,
  aTokenizedCard,
  normalizedCardInput,
  validCardInput,
  validCardToken,
  validContact,
  validDelivery,
} from '../../test/utils';
import {
  addItem,
  cartReducer,
  clearCart,
  closeCart,
  openCart,
  removeItem,
  selectCartCount,
  selectCartSubtotalCents,
  setQuantity,
} from './cartSlice';
import { catalogReducer, initialCatalogState } from './catalogSlice';
import {
  beginCheckout,
  checkoutReducer,
  initialCheckoutState,
  pickPersistedCheckout,
  prepareCheckout,
  resetCheckout,
  setCustomer,
  setDelivery,
  setStep,
  setTransactionId,
} from './checkoutSlice';
import { cartTransform, checkoutTransform, persistConfig, PERSIST_KEY } from './index';
import {
  buildCheckoutPayload,
  loadCatalogThunk,
  loadProductThunk,
  normalizeCustomerAndDelivery,
  payTransactionThunk,
  recoverCheckoutThunk,
  startCheckoutThunk,
} from './thunks';
import {
  clearPaymentError,
  initialTransactionState,
  paymentFailed,
  paymentStarted,
  paymentSucceeded,
  resetTransaction,
  setTransactionFromServer,
  transactionReducer,
} from './transactionSlice';

const problem: ProblemDetail = {
  type: 't',
  title: 'Error de prueba',
  status: 409,
  detail: 'Algo salió mal',
};

const productA = aProduct();
const productB = aProduct({
  id: UUID_PRODUCT_2,
  sku: 'TEC-002',
  name: 'Teclado Nórdico',
  priceCents: 10_000_000,
  stock: 4,
});

const checkoutItems = [
  {
    productId: UUID_PRODUCT,
    name: productA.name,
    unitPriceCents: productA.priceCents,
    quantity: 2,
    lineTotalCents: 50_000_000,
  },
  {
    productId: UUID_PRODUCT_2,
    name: productB.name,
    unitPriceCents: productB.priceCents,
    quantity: 1,
    lineTotalCents: 10_000_000,
  },
];

afterEach(() => {
  jest.restoreAllMocks();
});

describe('cartSlice', () => {
  it('addItem agrega un producto nuevo, abre el drawer y respeta el stock', () => {
    let state = cartReducer(undefined, { type: '@@init' });
    state = cartReducer(state, addItem({ product: aProduct() as never }));
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      productId: UUID_PRODUCT,
      quantity: 1,
      unitPriceCents: 25_000_000,
      stock: 5,
    });
    expect(state.isOpen).toBe(true);
  });

  it('addItem con cantidad explícita limita al stock y a 10 unidades', () => {
    let state = cartReducer(undefined, { type: '@@init' });
    state = cartReducer(
      state,
      addItem({ product: aProduct({ stock: 50 }) as never, quantity: 25 }),
    );
    expect(state.items[0]!.quantity).toBe(10);
    state = cartReducer(state, addItem({ product: aProduct({ stock: 2 }) as never, quantity: 5 }));
    expect(state.items[0]!.quantity).toBe(2);
  });

  it('addItem ignora productos agotados', () => {
    const state = cartReducer(
      undefined,
      addItem({ product: aProduct({ stock: 0, available: false }) as never }),
    );
    expect(state.items).toHaveLength(0);
    expect(state.isOpen).toBe(false);
  });

  it('addItem sobre un producto existente suma cantidades y actualiza precio/stock', () => {
    let state = cartReducer(undefined, addItem({ product: aProduct() as never }));
    state = cartReducer(
      state,
      addItem({ product: aProduct({ priceCents: 24_000_000, stock: 8 }) as never, quantity: 2 }),
    );
    expect(state.items[0]).toMatchObject({ quantity: 3, unitPriceCents: 24_000_000, stock: 8 });
  });

  it('setQuantity ajusta, elimina en 0, ignora productos ausentes y respeta límites', () => {
    let state = cartReducer(undefined, addItem({ product: aProduct({ stock: 3 }) as never }));
    state = cartReducer(state, setQuantity({ productId: UUID_PRODUCT, quantity: 99 }));
    expect(state.items[0]!.quantity).toBe(3);
    state = cartReducer(state, setQuantity({ productId: 'no-existe', quantity: 2 }));
    expect(state.items[0]!.quantity).toBe(3);
    state = cartReducer(state, setQuantity({ productId: UUID_PRODUCT, quantity: -1 }));
    expect(state.items).toHaveLength(0);
  });

  it('removeItem, clearCart, openCart y closeCart', () => {
    let state = cartReducer(undefined, addItem({ product: productB as never }));
    state = cartReducer(state, closeCart());
    expect(state.isOpen).toBe(false);
    state = cartReducer(state, openCart());
    expect(state.isOpen).toBe(true);
    state = cartReducer(state, removeItem('otro'));
    expect(state.items).toHaveLength(1);
    state = cartReducer(state, removeItem(UUID_PRODUCT_2));
    expect(state.items).toHaveLength(0);
    state = cartReducer(state, addItem({ product: productA as never }));
    state = cartReducer(state, clearCart());
    expect(state.items).toHaveLength(0);
  });

  it('selectores cuentan unidades y subtotal', () => {
    let cart = cartReducer(undefined, addItem({ product: productA as never, quantity: 2 }));
    cart = cartReducer(cart, addItem({ product: productB as never, quantity: 1 }));
    expect(selectCartCount({ cart })).toBe(3);
    expect(selectCartSubtotalCents({ cart })).toBe(60_000_000);
    expect(selectCartCount({ cart: { items: [], isOpen: false } })).toBe(0);
  });
});

describe('checkoutSlice', () => {
  it('beginCheckout abre el checkout con los ítems congelados y limpia el intento previo', () => {
    const dirty = {
      ...initialCheckoutState,
      transactionId: 't1',
      idempotencyKey: 'idem-12345678',
      requestFingerprint: 'fp',
      customer: validContact,
    };
    const state = checkoutReducer(dirty, beginCheckout({ items: checkoutItems }));
    expect(state).toMatchObject({
      step: 'CHECKOUT',
      items: checkoutItems,
      transactionId: null,
      idempotencyKey: null,
      requestFingerprint: null,
      customer: validContact,
    });
  });

  it('setCustomer, setDelivery, prepareCheckout, setTransactionId y setStep', () => {
    let state = checkoutReducer(initialCheckoutState, setCustomer(validContact));
    state = checkoutReducer(state, setDelivery(validDelivery));
    state = checkoutReducer(
      state,
      prepareCheckout({ idempotencyKey: 'idem-12345678', requestFingerprint: 'fp' }),
    );
    state = checkoutReducer(state, setTransactionId('t1'));
    state = checkoutReducer(state, setStep('CHECKOUT'));
    expect(state).toMatchObject({
      step: 'CHECKOUT',
      customer: validContact,
      delivery: validDelivery,
      transactionId: 't1',
      idempotencyKey: 'idem-12345678',
      requestFingerprint: 'fp',
    });
  });

  it('resetCheckout vuelve al estado inicial', () => {
    const dirty = checkoutReducer(initialCheckoutState, beginCheckout({ items: checkoutItems }));
    expect(checkoutReducer(dirty, resetCheckout())).toEqual(initialCheckoutState);
  });

  it('pickPersistedCheckout solo conserva campos no sensibles', () => {
    const state = {
      ...initialCheckoutState,
      step: 'CHECKOUT' as const,
      items: checkoutItems,
      cardNumber: '4242424242424242',
    };
    const persisted = pickPersistedCheckout(state as never);
    expect(persisted).toEqual({
      step: 'CHECKOUT',
      items: checkoutItems,
      customer: null,
      delivery: null,
      transactionId: null,
      idempotencyKey: null,
      requestFingerprint: null,
    });
    expect(JSON.stringify(persisted)).not.toContain('4242');
  });
});

describe('transactionSlice', () => {
  it('gestiona el ciclo de pago sin datos de tarjeta', () => {
    let state = transactionReducer(initialTransactionState, paymentStarted());
    expect(state).toMatchObject({ paymentStatus: 'PROCESSING', error: null });
    state = transactionReducer(state, paymentFailed(problem));
    expect(state).toMatchObject({ paymentStatus: 'ERROR', error: problem });
    state = transactionReducer(
      state,
      paymentSucceeded(aTransaction({ status: 'APPROVED' }) as unknown as Transaction),
    );
    expect(state).toMatchObject({ paymentStatus: 'DONE', error: null });
    expect(state.transaction?.status).toBe('APPROVED');
    expect(state).not.toHaveProperty('cardData');
  });

  it('paymentStarted limpia el error previo y resetTransaction reinicia', () => {
    const withError = transactionReducer(initialTransactionState, paymentFailed(problem));
    const started = transactionReducer(withError, paymentStarted());
    expect(started.error).toBeNull();
    expect(transactionReducer(started, resetTransaction())).toEqual(initialTransactionState);
  });

  it('clearPaymentError vuelve a IDLE y limpia el error', () => {
    const errored = transactionReducer(initialTransactionState, paymentFailed(problem));
    const cleared = transactionReducer(errored, clearPaymentError());
    expect(cleared).toMatchObject({ paymentStatus: 'IDLE', error: null });
  });

  it('setTransactionFromServer guarda la transacción sin datos de tarjeta', () => {
    const state = transactionReducer(
      initialTransactionState,
      setTransactionFromServer(aTransaction() as unknown as Transaction),
    );
    expect(state.transaction?.id).toBe(UUID_TRANSACTION);
    expect(state).not.toHaveProperty('card');
  });
});

describe('catalogSlice', () => {
  it('recorre los estados de catálogo y producto', () => {
    let state = catalogReducer(initialCatalogState, { type: 'catalog/catalogRequested' });
    expect(state.listStatus).toBe('loading');
    state = catalogReducer(state, { type: 'catalog/catalogFailed', payload: problem });
    expect(state).toMatchObject({ listStatus: 'failed', error: problem });
    state = catalogReducer(state, { type: 'catalog/catalogSucceeded', payload: [aProduct()] });
    expect(state).toMatchObject({
      listStatus: 'succeeded',
      error: problem,
      items: [expect.objectContaining({ id: UUID_PRODUCT })],
    });
    state = catalogReducer(state, { type: 'catalog/productRequested' });
    expect(state).toMatchObject({ productStatus: 'loading', error: null });
    state = catalogReducer(state, { type: 'catalog/productSucceeded', payload: aProduct() });
    expect(state.current?.id).toBe(UUID_PRODUCT);
    state = catalogReducer(state, { type: 'catalog/productFailed', payload: problem });
    expect(state).toMatchObject({ productStatus: 'failed', error: problem });
  });
});

describe('persistencia', () => {
  it('la clave está versionada y solo se persisten checkout y cart', () => {
    expect(PERSIST_KEY).toBe('checkout.v2');
    expect(persistConfig.whitelist).toEqual(['checkout', 'cart']);
  });

  it('checkoutTransform filtra al persistir y rehidrata con valores por defecto', () => {
    const inbound = checkoutTransform.in as unknown as (state: unknown, key: string) => unknown;
    const outbound = checkoutTransform.out as unknown as (state: unknown, key: string) => unknown;
    const persisted = inbound(
      { ...initialCheckoutState, step: 'CHECKOUT', items: checkoutItems, extra: 'secreto' },
      'checkout',
    );
    expect(persisted).toEqual(expect.objectContaining({ step: 'CHECKOUT', items: checkoutItems }));
    expect(persisted).not.toHaveProperty('extra');
    expect(outbound({ step: 'RESULT' }, 'checkout')).toEqual({
      ...initialCheckoutState,
      step: 'RESULT',
    });
  });

  it('cartTransform solo persiste las líneas y rehidrata el drawer cerrado', () => {
    const inbound = cartTransform.in as unknown as (state: unknown, key: string) => unknown;
    const outbound = cartTransform.out as unknown as (state: unknown, key: string) => unknown;
    const lines = [
      { productId: 'p1', name: 'X', imageUrl: null, unitPriceCents: 100, quantity: 2, stock: 5 },
    ];
    expect(inbound({ items: lines, isOpen: true }, 'cart')).toEqual({ items: lines });
    expect(outbound(undefined, 'cart')).toEqual({ items: [], isOpen: false });
    expect(outbound({ items: lines }, 'cart')).toEqual({ items: lines, isOpen: false });
  });

  it('los transforms ignoran otras slices', () => {
    const outbound = checkoutTransform.out as unknown as (state: unknown, key: string) => unknown;
    const transactionState = { transaction: aTransaction() };
    expect(outbound(transactionState, 'transaction')).toBe(transactionState);
  });
});

describe('normalizeCustomerAndDelivery', () => {
  it('normaliza textos y omite opcionales vacíos', () => {
    expect(
      normalizeCustomerAndDelivery({
        customer: { email: ' Ana@Correo.com ', fullName: ' Ana Pérez ', phone: '  ' },
        delivery: {
          addressLine: ' Cra 7 # 45-10 ',
          city: ' Bogotá ',
          department: ' Cundinamarca ',
          postalCode: '',
          notes: '   ',
        },
      }),
    ).toEqual({
      customer: { email: 'ana@correo.com', fullName: 'Ana Pérez' },
      delivery: { addressLine: 'Cra 7 # 45-10', city: 'Bogotá', department: 'Cundinamarca' },
    });
  });

  it('conserva opcionales con valor', () => {
    expect(
      normalizeCustomerAndDelivery({ customer: validContact, delivery: validDelivery }),
    ).toEqual({
      customer: validContact,
      delivery: validDelivery,
    });
  });

  it.each([
    [{ ...validContact, email: ' ' }, validDelivery],
    [{ ...validContact, fullName: '' }, validDelivery],
    [validContact, { ...validDelivery, addressLine: '' }],
    [validContact, { ...validDelivery, city: ' ' }],
    [validContact, { ...validDelivery, department: '' }],
  ])('devuelve null si falta un dato obligatorio (%#)', (customer, delivery) => {
    expect(normalizeCustomerAndDelivery({ customer, delivery })).toBeNull();
  });
});

describe('buildCheckoutPayload', () => {
  it('devuelve null sin ítems o sin datos de contacto/entrega', () => {
    expect(
      buildCheckoutPayload(initialCheckoutState, {
        customer: validContact,
        delivery: validDelivery,
      }),
    ).toBeNull();
    expect(
      buildCheckoutPayload(
        { ...initialCheckoutState, items: checkoutItems },
        { customer: { email: '', fullName: '', phone: '' }, delivery: validDelivery },
      ),
    ).toBeNull();
  });

  it('ordena los ítems por productId para que el hash sea estable', () => {
    const state = { ...initialCheckoutState, items: checkoutItems };
    const payload = buildCheckoutPayload(state, {
      customer: validContact,
      delivery: validDelivery,
    });
    expect(payload).toEqual({
      items: [
        { productId: UUID_PRODUCT, quantity: 2 },
        { productId: UUID_PRODUCT_2, quantity: 1 },
      ],
      customer: validContact,
      delivery: validDelivery,
    });

    const reversed = buildCheckoutPayload(
      { ...initialCheckoutState, items: [...checkoutItems].reverse() },
      { customer: validContact, delivery: validDelivery },
    );
    expect(reversed).toEqual(payload);
  });
});

function startableStore() {
  const store = makeTestStore();
  store.dispatch(beginCheckout({ items: checkoutItems }));
  store.dispatch(setCustomer(validContact));
  store.dispatch(setDelivery(validDelivery));
  return store;
}

describe('thunks de catálogo', () => {
  it('loadCatalogThunk carga el catálogo y gestiona errores', async () => {
    const store = makeTestStore();
    jest.spyOn(services, 'listProducts').mockResolvedValueOnce([aProduct() as never]);
    await store.dispatch(loadCatalogThunk());
    expect(store.getState().catalog.listStatus).toBe('succeeded');
    expect(store.getState().catalog.items).toHaveLength(1);

    jest.spyOn(services, 'listProducts').mockRejectedValueOnce(new Error('red'));
    await store.dispatch(loadCatalogThunk());
    expect(store.getState().catalog.listStatus).toBe('failed');
    expect(store.getState().catalog.error?.title).toBe('Error inesperado');
  });

  it('loadProductThunk carga el producto y gestiona errores', async () => {
    const store = makeTestStore();
    jest.spyOn(services, 'getProduct').mockResolvedValueOnce(aProduct() as never);
    await store.dispatch(loadProductThunk(UUID_PRODUCT));
    expect(store.getState().catalog.current?.id).toBe(UUID_PRODUCT);

    jest.spyOn(services, 'getProduct').mockRejectedValueOnce(new apiClient.ApiError(problem));
    await store.dispatch(loadProductThunk('otro'));
    expect(store.getState().catalog.productStatus).toBe('failed');
    expect(store.getState().catalog.error).toEqual(problem);
  });
});

describe('startCheckoutThunk', () => {
  it('rechaza sin carrito o sin datos de contacto/entrega', async () => {
    const emptyStore = makeTestStore();
    await expect(
      emptyStore.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery })),
    ).rejects.toThrow(/Completa tus datos/);

    const noDetails = makeTestStore();
    noDetails.dispatch(beginCheckout({ items: checkoutItems }));
    await expect(
      noDetails.dispatch(
        startCheckoutThunk({
          customer: { email: '', fullName: '', phone: '' },
          delivery: validDelivery,
        }),
      ),
    ).rejects.toThrow(/Completa tus datos/);
  });

  it('crea la transacción con las líneas del carrito, Idempotency-Key nueva y la guarda', async () => {
    const store = startableStore();
    jest.spyOn(apiClient, 'createRequestId').mockReturnValue('idem-key-00000001');
    const startSpy = jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction() as unknown as Transaction);

    const tx = await store.dispatch(
      startCheckoutThunk({ customer: validContact, delivery: validDelivery }),
    );
    expect(tx.id).toBe(UUID_TRANSACTION);
    expect(startSpy).toHaveBeenCalledWith(
      {
        items: [
          { productId: UUID_PRODUCT, quantity: 2 },
          { productId: UUID_PRODUCT_2, quantity: 1 },
        ],
        customer: validContact,
        delivery: validDelivery,
      },
      'idem-key-00000001',
    );
    const state = store.getState();
    expect(state.checkout).toMatchObject({
      step: 'CHECKOUT',
      transactionId: UUID_TRANSACTION,
      idempotencyKey: 'idem-key-00000001',
    });
    expect(state.transaction.transaction?.id).toBe(UUID_TRANSACTION);
  });

  it('si la transacción ya existe con el mismo cuerpo, la recupera en vez de crear otra', async () => {
    const store = startableStore();
    store.dispatch(
      prepareCheckout({ idempotencyKey: 'idem-key-00000001', requestFingerprint: '' }),
    );
    // Primero crea para fijar el fingerprint real
    jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction() as unknown as Transaction);
    await store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery }));

    const recoverSpy = jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as unknown as Transaction);
    const startSpy = jest.spyOn(services, 'startCheckout');
    await store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery }));
    expect(recoverSpy).toHaveBeenCalledWith(UUID_TRANSACTION);
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it('reutiliza la clave si falla el primer intento con el mismo cuerpo y la cambia si el cuerpo cambia', async () => {
    const store = startableStore();
    jest
      .spyOn(apiClient, 'createRequestId')
      .mockReturnValueOnce('idem-key-00000001')
      .mockReturnValueOnce('idem-key-00000002');
    const startSpy = jest
      .spyOn(services, 'startCheckout')
      .mockRejectedValueOnce(new apiClient.ApiError(problem))
      .mockRejectedValueOnce(new apiClient.ApiError(problem))
      .mockResolvedValueOnce(aTransaction() as unknown as Transaction);

    await expect(
      store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery })),
    ).rejects.toBeInstanceOf(apiClient.ApiError);
    await expect(
      store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery })),
    ).rejects.toBeInstanceOf(apiClient.ApiError);
    expect(startSpy.mock.calls[1]![1]).toBe('idem-key-00000001');

    await store.dispatch(
      startCheckoutThunk({
        customer: validContact,
        delivery: { ...validDelivery, city: 'Cali' },
      }),
    );
    expect(startSpy.mock.calls[2]![1]).toBe('idem-key-00000002');
  });

  it('si ya existía una transacción pero cambió el cuerpo, genera clave nueva y crea otra', async () => {
    const store = startableStore();
    jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction() as unknown as Transaction);
    await store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery }));
    const firstKey = store.getState().checkout.idempotencyKey;

    jest.spyOn(apiClient, 'createRequestId').mockReturnValue('idem-key-00000009');
    const startSpy = jest.spyOn(services, 'startCheckout');
    const recoverSpy = jest.spyOn(services, 'recoverCheckout');
    await store.dispatch(
      startCheckoutThunk({ customer: validContact, delivery: { ...validDelivery, city: 'Cali' } }),
    );
    expect(recoverSpy).not.toHaveBeenCalled();
    expect(startSpy).toHaveBeenLastCalledWith(expect.anything(), 'idem-key-00000009');
    expect(store.getState().checkout.idempotencyKey).not.toBe(firstKey);
  });

  it('mantiene el paso CHECKOUT si ya estaba ahí', async () => {
    const store = startableStore();
    // beginCheckout deja step=CART; forzamos CHECKOUT para cubrir la rama
    store.dispatch(setStep('CHECKOUT'));
    jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction() as unknown as Transaction);
    await store.dispatch(startCheckoutThunk({ customer: validContact, delivery: validDelivery }));
    expect(store.getState().checkout.step).toBe('CHECKOUT');
  });
});

describe('payTransactionThunk', () => {
  function preparedStore() {
    const store = startableStore();
    store.dispatch(addItem({ product: aProduct() as never }));
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    store.dispatch(
      prepareCheckout({ idempotencyKey: 'idem-key-12345678', requestFingerprint: 'fp' }),
    );
    return store;
  }

  it('sin transacción PENDING devuelve null y deja error explicativo', async () => {
    const store = startableStore();
    store.dispatch(addItem({ product: aProduct() as never }));
    const tokenizeSpy = jest.spyOn(services, 'tokenizeCard');
    const paySpy = jest.spyOn(services, 'payWithCard');
    const result = await store.dispatch(payTransactionThunk(validCardInput));
    expect(result).toBeNull();
    expect(tokenizeSpy).not.toHaveBeenCalled();
    expect(paySpy).not.toHaveBeenCalled();
    expect(store.getState().transaction.paymentStatus).toBe('ERROR');
    expect(store.getState().transaction.error?.title).toBe('Faltan datos de pago');
  });

  it('tokeniza la tarjeta en el navegador, envía solo el token al backend, vacía el carrito y avanza a RESULT', async () => {
    const store = preparedStore();
    const tokenizeSpy = jest.spyOn(services, 'tokenizeCard').mockResolvedValue(aTokenizedCard());
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockResolvedValue(aTransaction({ status: 'APPROVED' }) as unknown as Transaction);

    const result = await store.dispatch(payTransactionThunk(validCardInput, 6));
    expect(result?.status).toBe('APPROVED');
    expect(tokenizeSpy).toHaveBeenCalledWith(normalizedCardInput);
    expect(paySpy).toHaveBeenCalledWith(UUID_TRANSACTION, validCardToken, 6);
    const state = store.getState();
    expect(state.transaction).toMatchObject({ paymentStatus: 'DONE', error: null });
    expect(state.checkout.step).toBe('RESULT');
    expect(state.cart.items).toEqual([]);
    // La tarjeta nunca se persiste en el estado
    expect(JSON.stringify(state)).not.toContain('4242424242424242');
  });

  it('si falla la tokenización guarda el ProblemDetail y no llama al backend', async () => {
    const store = preparedStore();
    const tokenProblem: ProblemDetail = {
      type: 't',
      title: 'No pudimos validar la tarjeta',
      status: 400,
      detail: 'Revisa los datos de la tarjeta e inténtalo de nuevo.',
    };
    const tokenizeSpy = jest
      .spyOn(services, 'tokenizeCard')
      .mockRejectedValueOnce(new apiClient.ApiError(tokenProblem))
      .mockResolvedValueOnce(aTokenizedCard());
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockResolvedValue(aTransaction({ status: 'APPROVED' }) as unknown as Transaction);

    const first = await store.dispatch(payTransactionThunk(validCardInput));
    expect(first).toBeNull();
    expect(paySpy).not.toHaveBeenCalled();
    expect(store.getState().transaction).toMatchObject({
      paymentStatus: 'ERROR',
      error: tokenProblem,
    });
    expect(store.getState().checkout.step).toBe('CHECKOUT');

    const retry = await store.dispatch(payTransactionThunk(validCardInput));
    expect(retry?.status).toBe('APPROVED');
    expect(tokenizeSpy).toHaveBeenCalledTimes(2);
    expect(paySpy).toHaveBeenCalledTimes(1);
  });

  it('si el cobro falla (p. ej. pasarela caída) devuelve null, guarda el ProblemDetail y permite reintentar', async () => {
    const store = preparedStore();
    const gatewayProblem: ProblemDetail = {
      type: 't',
      title: 'Pasarela no disponible',
      status: 502,
      detail: 'Intenta de nuevo',
    };
    jest.spyOn(services, 'tokenizeCard').mockResolvedValue(aTokenizedCard());
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockRejectedValueOnce(new apiClient.ApiError(gatewayProblem))
      .mockResolvedValueOnce(aTransaction({ status: 'APPROVED' }) as unknown as Transaction);

    const first = await store.dispatch(payTransactionThunk(validCardInput));
    expect(first).toBeNull();
    expect(store.getState().transaction).toMatchObject({
      paymentStatus: 'ERROR',
      error: gatewayProblem,
    });
    expect(store.getState().checkout.step).toBe('CHECKOUT');

    const retry = await store.dispatch(payTransactionThunk(validCardInput));
    expect(retry?.status).toBe('APPROVED');
    expect(paySpy).toHaveBeenCalledTimes(2);
    expect(paySpy.mock.calls[1]).toEqual([UUID_TRANSACTION, validCardToken, 1]);
  });
});

describe('recoverCheckoutThunk', () => {
  it.each([
    ['APPROVED', 'RESULT'],
    ['DECLINED', 'RESULT'],
  ] as const)('estado %s → step %s', async (status, step) => {
    const store = makeTestStore();
    store.dispatch(setStep('CHECKOUT'));
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status }) as unknown as Transaction);
    await store.dispatch(recoverCheckoutThunk(UUID_TRANSACTION));
    expect(store.getState().transaction.transaction?.status).toBe(status);
    expect(store.getState().checkout.step).toBe(step);
  });

  it('estado PENDING conserva el paso actual (el modal sigue abierto para reintentar el pago)', async () => {
    const store = makeTestStore();
    store.dispatch(setStep('CHECKOUT'));
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as unknown as Transaction);
    await store.dispatch(recoverCheckoutThunk(UUID_TRANSACTION));
    expect(store.getState().transaction.transaction?.status).toBe('PENDING');
    expect(store.getState().checkout.step).toBe('CHECKOUT');
  });

  it('si la consulta falla guarda el error en el estado', async () => {
    const store = makeTestStore();
    jest.spyOn(services, 'recoverCheckout').mockRejectedValue(new apiClient.ApiError(problem));
    await store.dispatch(recoverCheckoutThunk(UUID_TRANSACTION));
    expect(store.getState().transaction).toMatchObject({ paymentStatus: 'ERROR', error: problem });
  });
});
