import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { persistStore } from 'redux-persist';
import { services } from '../app/container';
import { makeStore } from '../store';
import {
  beginCheckout,
  prepareCheckout,
  setCustomer,
  setDelivery,
  setStep,
  setTransactionId,
} from '../store/checkoutSlice';
import { addItem, openCart } from '../store/cartSlice';
import {
  aProduct,
  aTransaction,
  makeTestStore,
  renderWithStore,
  UUID_PRODUCT,
  UUID_TRANSACTION,
  validContact,
  validDelivery,
} from '../../test/utils';
import { App } from './App';
import { Providers } from './Providers';

afterEach(() => {
  jest.restoreAllMocks();
});

function seedCheckout(store: ReturnType<typeof makeTestStore>, status: 'PENDING' | 'APPROVED') {
  store.dispatch(
    beginCheckout({
      items: [
        {
          productId: UUID_PRODUCT,
          name: 'Audífonos Aurora Pro',
          unitPriceCents: 25_000_000,
          quantity: 1,
          lineTotalCents: 25_000_000,
        },
      ],
    }),
  );
  store.dispatch(setCustomer(validContact));
  store.dispatch(setDelivery(validDelivery));
  store.dispatch(
    prepareCheckout({ idempotencyKey: 'idem-key-12345678', requestFingerprint: 'fp' }),
  );
  store.dispatch(setTransactionId(UUID_TRANSACTION));
  if (status === 'APPROVED') {
    store.dispatch(setStep('RESULT'));
  }
}

describe('App y CheckoutRecovery', () => {
  it('muestra la landing sin consultar transacciones si no hay checkout pendiente', async () => {
    const recoverSpy = jest.spyOn(services, 'recoverCheckout');
    renderWithStore(<App />, { route: '/' });
    expect(
      screen.getByRole('heading', { level: 1, name: /Tu compra, lista en cuatro pasos/ }),
    ).toBeInTheDocument();
    expect(recoverSpy).not.toHaveBeenCalled();
  });

  it('recupera al cargar una transacción PENDING persistida: el modal se abre en el paso 3 (tarjeta)', async () => {
    const store = makeTestStore();
    seedCheckout(store, 'PENDING');
    jest.spyOn(services, 'listProducts').mockResolvedValue([aProduct() as never]);
    const recoverSpy = jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);

    renderWithStore(<App />, { route: '/products', store });
    expect(await screen.findByRole('heading', { name: 'Datos de la tarjeta' })).toBeInTheDocument();
    expect(recoverSpy).toHaveBeenCalledTimes(1);
    expect(recoverSpy).toHaveBeenCalledWith(UUID_TRANSACTION);
    expect(store.getState().checkout.step).toBe('CHECKOUT');
    expect(store.getState().transaction.transaction?.status).toBe('PENDING');
  });

  it('si la transacción recuperada ya está APPROVED navega a la pantalla de resultado', async () => {
    const store = makeTestStore();
    seedCheckout(store, 'PENDING');
    jest.spyOn(services, 'listProducts').mockResolvedValue([aProduct() as never]);
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(
        aTransaction({ status: 'APPROVED', cardBrand: 'VISA', cardLast4: '4242' }) as never,
      );

    renderWithStore(<App />, { route: '/products', store });
    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(store.getState().checkout.step).toBe('RESULT');
    expect(store.getState().transaction.transaction?.status).toBe('APPROVED');
  });

  it('el modal de checkout puede abrirse desde el carrito estando en la landing', async () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: aProduct() as never }));
    store.dispatch(openCart());
    renderWithStore(<App />, { store, route: '/' });
    const drawer = await screen.findByRole('dialog', { name: 'Tu carrito' });
    await userEvent.click(screen.getByRole('button', { name: 'Continuar con el pago' }));
    expect(await screen.findByRole('dialog', { name: 'Finalizar compra' })).toBeInTheDocument();
    expect(drawer).not.toBeInTheDocument();
    expect(screen.getByText('Paso 1 de 4 · Contacto')).toBeInTheDocument();
  });
});

describe('Providers con PersistGate', () => {
  it('muestra los hijos cuando la persistencia está lista', async () => {
    const store = makeStore(true);
    const persistor = persistStore(store);
    render(
      <Providers store={store} persistor={persistor}>
        <p>Listo</p>
      </Providers>,
    );
    expect(await screen.findByText('Listo')).toBeInTheDocument();
  });
});
