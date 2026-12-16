import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { services } from '../app/container';
import { App, AppRoutes } from '../app/App';
import { ApiError } from '../infrastructure/http/api-client';
import { addItem, closeCart, openCart } from '../store/cartSlice';
import {
  beginCheckout,
  prepareCheckout,
  setCustomer,
  setDelivery,
  setStep,
  setTransactionId,
} from '../store/checkoutSlice';
import { buildCheckoutPayload } from '../store/thunks';
import { getResultContent } from './result/resultContent';
import {
  aProduct,
  aTransaction,
  aTransactionItem,
  aTokenizedCard,
  makeTestStore,
  validCardInput,
  validCardToken,
  renderWithStore,
  UUID_PRODUCT,
  UUID_PRODUCT_2,
  UUID_TRANSACTION,
  validContact,
  validDelivery,
} from '../../test/utils';

afterEach(() => {
  jest.restoreAllMocks();
});

const productA = aProduct();
const productB = aProduct({
  id: UUID_PRODUCT_2,
  sku: 'TEC-002',
  name: 'Teclado Nórdico',
  priceCents: 10_000_000,
  stock: 4,
});

function fillField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillContact() {
  fillField('Correo electrónico', 'ana@correo.com');
  fillField('Nombre completo', 'Ana Pérez');
  fillField('Teléfono (opcional)', '+573001112233');
}

function fillDelivery() {
  fillField('Dirección', 'Cra 7 # 45-10');
  fillField('Ciudad', 'Bogotá');
  fillField('Departamento', 'Cundinamarca');
  fillField('Código postal', '110111');
  fillField('Indicaciones (opcional)', 'Torre 2');
}

async function goToCardStep(store: ReturnType<typeof makeTestStore>, withTwoItems = false) {
  store.dispatch(addItem({ product: productA as never }));
  if (withTwoItems) {
    store.dispatch(addItem({ product: productB as never }));
  }
  store.dispatch(openCart());
  renderWithStore(<App />, { store, route: '/products' });
  await userEvent.click(screen.getByRole('button', { name: 'Continuar con el pago' }));
  await screen.findByRole('dialog', { name: 'Finalizar compra' });
  fillContact();
  await userEvent.click(screen.getByRole('button', { name: 'Continuar a entrega' }));
  fillDelivery();
  await userEvent.click(screen.getByRole('button', { name: 'Continuar a pago' }));
  await screen.findByRole('heading', { name: 'Datos de la tarjeta' });
}

function fillCard(
  overrides: { number?: string; expiry?: string; cardHolder?: string; cvc?: string } = {},
) {
  const expiry =
    overrides.expiry ?? `${validCardInput.expMonth}/${validCardInput.expYear.slice(-2)}`;
  fillField('Número de tarjeta', overrides.number ?? validCardInput.number);
  fillField('Nombre del titular', overrides.cardHolder ?? validCardInput.cardHolder);
  fillField('Vencimiento', expiry);
  fillField('CVC', overrides.cvc ?? validCardInput.cvc);
}

describe('LandingPage', () => {
  it('muestra hero, garantías, cómo funciona, testimonios y CTA con enlaces a productos', async () => {
    const { container } = renderWithStore(<App />, { route: '/' });
    expect(
      screen.getByRole('heading', { level: 1, name: /Tu compra, lista en cuatro pasos/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Explorar productos' })).toHaveAttribute(
      'href',
      '/products',
    );
    expect(screen.getByRole('link', { name: 'Ver cómo funciona' })).toHaveAttribute(
      'href',
      '#como-funciona',
    );
    expect(
      screen.getByRole('heading', { name: 'De la vitrina al pago, sin fricción' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Elige tus productos' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Completa tus datos en 4 pasos' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Paga con tarjeta de forma segura' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Compradores que confiaron en el proceso' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: '5 de 5 estrellas' })).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Ir a productos' })).toHaveAttribute(
      'href',
      '/products',
    );
    expect(screen.getByText('4 pasos')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(container.querySelector('main')).toBeInTheDocument();
  });

  it('navega a productos desde el CTA del hero', async () => {
    jest.spyOn(services, 'listProducts').mockResolvedValue([]);
    renderWithStore(<App />, { route: '/' });
    await userEvent.click(screen.getByRole('link', { name: 'Explorar productos' }));
    expect(await screen.findByRole('heading', { name: 'Nuestros productos' })).toBeInTheDocument();
  });
});

describe('ProductsPage y carrito', () => {
  it('muestra el estado de carga y luego los productos con botón de agregar', async () => {
    jest.spyOn(services, 'listProducts').mockResolvedValue([productA as never]);
    renderWithStore(<App />, { route: '/products' });
    expect(screen.getByText('Cargando productos…')).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Audífonos Aurora Pro' }),
    ).toBeInTheDocument();
    expect(screen.getByText('5 disponibles')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Agregar Audífonos Aurora Pro al carrito' }),
    ).toBeEnabled();
  });

  it('muestra badge Agotado con el botón deshabilitado y estado vacío', async () => {
    jest
      .spyOn(services, 'listProducts')
      .mockResolvedValueOnce([aProduct({ available: false, stock: 0, description: null }) as never])
      .mockResolvedValueOnce([]);
    const { unmount } = renderWithStore(<App />, { route: '/products' });
    expect(await screen.findByText('Agotado')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Agregar Audífonos Aurora Pro al carrito' }),
    ).toBeDisabled();
    unmount();

    renderWithStore(<App />, { route: '/products' });
    expect(await screen.findByText('No hay productos disponibles')).toBeInTheDocument();
  });

  it('muestra error del catálogo y permite reintentar', async () => {
    const spy = jest
      .spyOn(services, 'listProducts')
      .mockRejectedValueOnce(
        new ApiError({ type: 't', title: 'Error', status: 500, detail: 'Fallo de red' }),
      )
      .mockResolvedValueOnce([productA as never]);
    renderWithStore(<App />, { route: '/products' });
    expect(await screen.findByText('No pudimos cargar el catálogo')).toBeInTheDocument();
    expect(screen.getByText('Fallo de red')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(
      await screen.findByRole('heading', { name: 'Audífonos Aurora Pro' }),
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('agrega productos al carrito, abre el drawer, ajusta cantidades y elimina', async () => {
    jest.spyOn(services, 'listProducts').mockResolvedValue([productA as never, productB as never]);
    const store = makeTestStore();
    renderWithStore(<App />, { store, route: '/products' });
    await screen.findByRole('heading', { name: 'Audífonos Aurora Pro' });

    await userEvent.click(
      screen.getByRole('button', { name: 'Agregar Audífonos Aurora Pro al carrito' }),
    );
    const drawer = await screen.findByRole('dialog', { name: 'Tu carrito' });
    expect(within(drawer).getByText('Audífonos Aurora Pro')).toBeInTheDocument();
    expect(store.getState().cart.items).toHaveLength(1);
    expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

    // Ajustar cantidad desde el drawer
    await userEvent.click(
      within(drawer).getByRole('button', { name: 'Agregar una unidad de Audífonos Aurora Pro' }),
    );
    expect(within(drawer).getByLabelText('Cantidad de Audífonos Aurora Pro')).toHaveTextContent(
      '2',
    );
    expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('500.000');

    await userEvent.click(
      within(drawer).getByRole('button', { name: 'Quitar una unidad de Audífonos Aurora Pro' }),
    );
    expect(within(drawer).getByLabelText('Cantidad de Audífonos Aurora Pro')).toHaveTextContent(
      '1',
    );

    // Ajustar cantidad desde la tarjeta del producto (inCart + / -)
    const card = screen.getByRole('article', { name: 'Audífonos Aurora Pro' });
    await userEvent.click(
      within(card).getByRole('button', { name: 'Agregar una unidad de Audífonos Aurora Pro' }),
    );
    expect(
      within(card).getByLabelText('Cantidad de Audífonos Aurora Pro en el carrito'),
    ).toHaveTextContent('2');
    await userEvent.click(
      within(card).getByRole('button', { name: 'Quitar una unidad de Audífonos Aurora Pro' }),
    );
    expect(
      within(card).getByLabelText('Cantidad de Audífonos Aurora Pro en el carrito'),
    ).toHaveTextContent('1');
    await userEvent.click(
      within(card).getByRole('button', { name: 'Quitar Audífonos Aurora Pro del carrito' }),
    );
    expect(store.getState().cart.items).toHaveLength(0);

    // Volver a agregar y abrir el drawer con "Ver carrito"
    await userEvent.click(
      screen.getByRole('button', { name: 'Agregar Audífonos Aurora Pro al carrito' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Tu carrito' })).getAllByRole('button', {
        name: 'Cerrar carrito',
      })[0]!,
    );
    expect(screen.queryByRole('dialog', { name: 'Tu carrito' })).not.toBeInTheDocument();

    const cardAgain = screen.getByRole('article', { name: 'Audífonos Aurora Pro' });
    await userEvent.click(within(cardAgain).getByRole('button', { name: 'Ver carrito' }));
    const drawerAgain = await screen.findByRole('dialog', { name: 'Tu carrito' });
    await userEvent.click(
      within(drawerAgain).getByRole('button', { name: 'Eliminar Audífonos Aurora Pro' }),
    );
    expect(await within(drawerAgain).findByText('Tu carrito está vacío')).toBeInTheDocument();

    // Estado vacío: "Ver productos" cierra y navega
    await userEvent.click(within(drawerAgain).getByRole('button', { name: 'Ver productos' }));
    expect(screen.queryByRole('dialog', { name: 'Tu carrito' })).not.toBeInTheDocument();
    expect(store.getState().cart.isOpen).toBe(false);
  });

  it('el drawer vacío se cierra con Escape y con el botón X', async () => {
    const store = makeTestStore();
    store.dispatch(openCart());
    renderWithStore(<App />, { store, route: '/' });
    const drawer = await screen.findByRole('dialog', { name: 'Tu carrito' });
    expect(within(drawer).getByText('Tu carrito está vacío')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(store.getState().cart.isOpen).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Tu carrito' })).not.toBeInTheDocument();

    act(() => {
      store.dispatch(openCart());
    });
    await screen.findByRole('dialog', { name: 'Tu carrito' });
    const buttons = screen.getAllByRole('button', { name: 'Cerrar carrito' });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[1]!);
    expect(store.getState().cart.isOpen).toBe(false);
  });

  it('no permite superar el stock desde el drawer', async () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: aProduct({ stock: 1 }) as never }));
    store.dispatch(openCart());
    renderWithStore(<App />, { store, route: '/' });
    const drawer = await screen.findByRole('dialog', { name: 'Tu carrito' });
    expect(
      within(drawer).getByRole('button', { name: 'Agregar una unidad de Audífonos Aurora Pro' }),
    ).toBeDisabled();
    // Quitar la única unidad elimina el producto
    await userEvent.click(
      within(drawer).getByRole('button', { name: 'Quitar una unidad de Audífonos Aurora Pro' }),
    );
    expect(within(drawer).getByText('Tu carrito está vacío')).toBeInTheDocument();
    act(() => {
      store.dispatch(closeCart());
    });
  });
});

describe('CheckoutModal con stepper de 4 pasos y pago directo con tarjeta', () => {
  beforeEach(() => {
    jest.spyOn(services, 'tokenizeCard').mockResolvedValue(aTokenizedCard());
  });

  it('recorre Contacto → Entrega → Tarjeta → Resumen: detecta VISA, elige cuotas, crea PENDING y paga con tarjeta', async () => {
    const store = makeTestStore();
    jest.spyOn(services, 'listProducts').mockResolvedValue([productA as never]);
    const startSpy = jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    let resolvePayment!: (value: unknown) => void;
    const paySpy = jest.spyOn(services, 'payWithCard').mockReturnValue(
      new Promise((resolve) => {
        resolvePayment = resolve;
      }) as never,
    );

    await goToCardStep(store, true);

    const nav = screen.getByRole('navigation', { name: 'Progreso del checkout' });
    expect(within(nav).getAllByRole('listitem')).toHaveLength(4);
    expect(within(nav).getAllByRole('listitem')[2]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('heading', { name: 'Datos de la tarjeta' })).toBeInTheDocument();
    expect(screen.queryByTestId('card-brand')).not.toBeInTheDocument();

    fillCard();
    expect(screen.getByTestId('card-brand')).toHaveTextContent('Visa');
    expect(screen.getByLabelText('Visa detectada')).toBeInTheDocument();
    expect(screen.getByLabelText('Vencimiento')).toHaveValue('12/35');

    // El selector de cuotas ofrece 1, 2, 3, 6 y 12 con el valor de cada cuota
    const installmentsSelect = screen.getByLabelText('Cuotas');
    expect(within(installmentsSelect).getAllByRole('option')).toHaveLength(5);
    expect(
      within(installmentsSelect).getByRole('option', { name: /3 cuotas/ }),
    ).toBeInTheDocument();
    await userEvent.selectOptions(installmentsSelect, '3');

    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const summaryHeading = await screen.findByRole('heading', { name: 'Resumen de pago' });
    expect(summaryHeading).toBeInTheDocument();
    expect(screen.getByText('Paso 4 de 4 · Resumen')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Finalizar compra' });
    expect(within(dialog).getByTestId('checkout-total')).toHaveTextContent('368.000');
    expect(within(dialog).getByText(/Audífonos Aurora Pro/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Teclado Nórdico/)).toBeInTheDocument();
    expect(within(dialog).getAllByText('× 1')).toHaveLength(2);
    expect(within(dialog).getByText(/Visa •••• 4242/)).toBeInTheDocument();
    expect(within(dialog).getByText(/3 cuotas de/)).toBeInTheDocument();
    expect(paySpy).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Procesando tu pago' }),
    ).toBeInTheDocument();

    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    expect(startSpy).toHaveBeenCalledWith(
      {
        items: [
          { productId: UUID_PRODUCT, quantity: 1 },
          { productId: UUID_PRODUCT_2, quantity: 1 },
        ],
        customer: validContact,
        delivery: validDelivery,
      },
      expect.any(String),
    );
    await waitFor(() => expect(paySpy).toHaveBeenCalledWith(UUID_TRANSACTION, validCardToken, 3));

    resolvePayment(
      aTransaction({
        status: 'APPROVED',
        cardBrand: 'VISA',
        cardLast4: '4242',
        items: [
          aTransactionItem(),
          aTransactionItem({
            productId: UUID_PRODUCT_2,
            name: 'Teclado Nórdico',
            unitPriceCents: 10_000_000,
            quantity: 1,
            lineTotalCents: 10_000_000,
          }),
        ],
        productAmountCents: 35_000_000,
        totalCents: 36_800_000,
      }),
    );

    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(store.getState().cart.items).toEqual([]);
    expect(store.getState().checkout.step).toBe('RESULT');
    expect(screen.getByText('Teclado Nórdico')).toBeInTheDocument();
  });

  it('valida cada paso, detecta MasterCard, valida vencimiento Luhn y conserva lo escrito al volver', async () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: productA as never }));
    store.dispatch(openCart());
    renderWithStore(<App />, { store, route: '/products' });

    await userEvent.click(screen.getByRole('button', { name: 'Continuar con el pago' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    expect(within(dialog).getByText('Paso 1 de 4 · Contacto')).toBeInTheDocument();

    // Paso 1 vacío → errores
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a entrega' }));
    expect(await screen.findByText('Ingresa tu correo electrónico.')).toBeInTheDocument();
    expect(screen.getByText('El nombre debe tener entre 2 y 120 caracteres.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Datos de contacto' })).toBeInTheDocument();

    fillField('Correo electrónico', 'no-es-correo');
    fillField('Teléfono (opcional)', 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a entrega' }));
    expect(await screen.findByText('Ingresa un correo electrónico válido.')).toBeInTheDocument();
    expect(screen.getByText('Ingresa un teléfono válido (7 a 20 dígitos).')).toBeInTheDocument();

    fillContact();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a entrega' }));
    expect(
      await screen.findByRole('heading', { name: 'Dirección de entrega' }),
    ).toBeInTheDocument();
    expect(store.getState().checkout.customer).toEqual(validContact);

    // Paso 2 vacío → errores y luego avanzar
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a pago' }));
    expect(
      await screen.findByText('La dirección debe tener entre 5 y 200 caracteres.'),
    ).toBeInTheDocument();
    expect(screen.getByText('La ciudad debe tener entre 2 y 80 caracteres.')).toBeInTheDocument();
    expect(
      screen.getByText('El departamento debe tener entre 2 y 80 caracteres.'),
    ).toBeInTheDocument();

    fillDelivery();
    fillField('Código postal', 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a pago' }));
    expect(
      await screen.findByText('El código postal debe tener entre 4 y 10 dígitos.'),
    ).toBeInTheDocument();

    fillDelivery();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar a pago' }));
    await screen.findByRole('heading', { name: 'Datos de la tarjeta' });
    expect(store.getState().checkout.delivery).toEqual(validDelivery);

    // Paso 3: errores de validación de tarjeta (vencimiento único MM/AA)
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByText('Ingresa un número de tarjeta válido.')).toBeInTheDocument();
    expect(
      screen.getByText('El nombre del titular debe tener entre 2 y 120 caracteres.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Vencimiento inválido (MM/AA).')).toBeInTheDocument();
    expect(screen.getByText('CVC inválido (3 o 4 dígitos).')).toBeInTheDocument();

    // El vencimiento se auto-formatea como MM/AA al escribir
    fillField('Vencimiento', '1230');
    expect(screen.getByLabelText('Vencimiento')).toHaveValue('12/30');

    // Detección MasterCard y rechazo de Luhn inválido
    fillField('Número de tarjeta', '5555555555554444');
    expect(screen.getByTestId('card-brand')).toHaveTextContent('Mastercard');
    fillCard({ number: '4242424242424241' });
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByText('Ingresa un número de tarjeta válido.')).toBeInTheDocument();

    // Tarjeta vencida
    fillCard({ expiry: '11/20' });
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByText('La tarjeta está vencida.')).toBeInTheDocument();

    // Tarjeta válida → paso 4 Resumen; "Atrás" regresa a tarjeta conservando los datos
    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    await screen.findByRole('heading', { name: 'Resumen de pago' });
    expect(screen.getByText('Paso 4 de 4 · Resumen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(await screen.findByRole('heading', { name: 'Datos de la tarjeta' })).toBeInTheDocument();
    expect(screen.getByLabelText('Número de tarjeta')).toHaveValue('4242 4242 4242 4242');
    expect(screen.getByLabelText('Vencimiento')).toHaveValue('12/35');
    expect(screen.getByLabelText('Nombre del titular')).toHaveValue('Ana Pérez');

    // Atrás desde tarjeta conserva entrega y contacto
    await userEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(
      await screen.findByRole('heading', { name: 'Dirección de entrega' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Dirección')).toHaveValue('Cra 7 # 45-10');
    await userEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(await screen.findByRole('heading', { name: 'Datos de contacto' })).toBeInTheDocument();
    expect(screen.getByLabelText('Correo electrónico')).toHaveValue('ana@correo.com');

    // Cerrar con el botón X
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: 'Finalizar compra' })).not.toBeInTheDocument();
    expect(store.getState().checkout.step).toBe('CART');
  });

  it('error al crear la transacción: alerta en el backdrop con detalle, vuelve al resumen y no cobra', async () => {
    const store = makeTestStore();
    await goToCardStep(store);
    jest
      .spyOn(services, 'startCheckout')
      .mockRejectedValueOnce(
        new ApiError({ type: 't', title: 'Stock insuficiente', status: 409, detail: 'Solo hay 1' }),
      );
    const paySpy = jest.spyOn(services, 'payWithCard');
    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));

    const errorDialog = await screen.findByRole('alertdialog', {
      name: 'No pudimos procesar el pago',
    });
    expect(within(errorDialog).getByText('Solo hay 1')).toBeInTheDocument();
    expect(paySpy).not.toHaveBeenCalled();

    await userEvent.click(within(errorDialog).getByRole('button', { name: 'Volver al resumen' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Resumen de pago' })).toBeInTheDocument();
  });

  it('error al cobrar (pasarela caída): backdrop con error y reintento idempotente con la misma transacción', async () => {
    const store = makeTestStore();
    await goToCardStep(store);
    const startSpy = jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    const recoverSpy = jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockRejectedValueOnce(
        new ApiError({ type: 't', title: 'Pasarela no disponible', status: 502, detail: 'Caída' }),
      )
      .mockResolvedValueOnce(aTransaction({ status: 'APPROVED' }) as never);

    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));

    const errorDialog = await screen.findByRole('alertdialog', {
      name: 'No pudimos procesar el pago',
    });
    expect(within(errorDialog).getByText('Caída')).toBeInTheDocument();

    await userEvent.click(within(errorDialog).getByRole('button', { name: 'Reintentar pago' }));
    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(paySpy).toHaveBeenCalledTimes(2);
    expect(paySpy.mock.calls[0]).toEqual([UUID_TRANSACTION, validCardToken, 1]);
    expect(paySpy.mock.calls[1]).toEqual([UUID_TRANSACTION, validCardToken, 1]);
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(recoverSpy).toHaveBeenCalledWith(UUID_TRANSACTION);
  });

  it('si al reintentar la transacción ya fue aprobada, muestra el resultado sin volver a cobrar', async () => {
    const store = makeTestStore();
    await goToCardStep(store);
    jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'APPROVED' }) as never);
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockRejectedValueOnce(
        new ApiError({ type: 't', title: 'Pasarela no disponible', status: 502, detail: 'Caída' }),
      );

    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));
    const errorDialog = await screen.findByRole('alertdialog', {
      name: 'No pudimos procesar el pago',
    });
    await userEvent.click(within(errorDialog).getByRole('button', { name: 'Reintentar pago' }));

    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(paySpy).toHaveBeenCalledTimes(1);
    expect(store.getState().cart.items).toEqual([]);
  });

  it('si falla la tokenización en el navegador muestra el error en el backdrop y reintenta sin llamar al backend', async () => {
    const store = makeTestStore();
    await goToCardStep(store);
    const tokenizeSpy = jest
      .spyOn(services, 'tokenizeCard')
      .mockRejectedValueOnce(
        new ApiError({
          type: 't',
          title: 'No pudimos validar la tarjeta',
          status: 400,
          detail: 'Revisa los datos de la tarjeta e inténtalo de nuevo.',
        }),
      )
      .mockResolvedValueOnce(aTokenizedCard());
    jest
      .spyOn(services, 'startCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockResolvedValue(aTransaction({ status: 'APPROVED' }) as never);

    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));

    const errorDialog = await screen.findByRole('alertdialog', {
      name: 'No pudimos procesar el pago',
    });
    expect(
      within(errorDialog).getByText('Revisa los datos de la tarjeta e inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(paySpy).not.toHaveBeenCalled();

    await userEvent.click(within(errorDialog).getByRole('button', { name: 'Reintentar pago' }));
    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(tokenizeSpy).toHaveBeenCalledTimes(2);
    expect(paySpy).toHaveBeenCalledWith(UUID_TRANSACTION, validCardToken, 1);
  });

  it('tras un refresh en el paso de tarjeta recupera la transacción PENDING y permite pagar', async () => {
    const store = makeTestStore();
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
    const fingerprint = JSON.stringify(
      buildCheckoutPayload(store.getState().checkout, {
        customer: validContact,
        delivery: validDelivery,
      }),
    );
    store.dispatch(
      prepareCheckout({ idempotencyKey: 'idem-key-12345678', requestFingerprint: fingerprint }),
    );
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    jest.spyOn(services, 'listProducts').mockResolvedValue([productA as never]);
    const recoverSpy = jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(aTransaction({ status: 'PENDING' }) as never);
    const paySpy = jest
      .spyOn(services, 'payWithCard')
      .mockResolvedValue(aTransaction({ status: 'APPROVED' }) as never);

    renderWithStore(<App />, { store, route: '/products' });
    // El modal se abre directamente en el paso 3 (tarjeta) y la entrega/contacto siguen guardados
    expect(await screen.findByRole('heading', { name: 'Datos de la tarjeta' })).toBeInTheDocument();
    expect(screen.getByText('Paso 3 de 4 · Tarjeta')).toBeInTheDocument();
    expect(recoverSpy).toHaveBeenCalledWith(UUID_TRANSACTION);

    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finalizar compra' });
    expect(within(dialog).getByTestId('checkout-total')).toHaveTextContent('268.000');
    await userEvent.click(within(dialog).getByRole('button', { name: /Pagar/ }));

    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(paySpy).toHaveBeenCalledWith(UUID_TRANSACTION, validCardToken, 1);
  });

  it('usa valores por defecto vacíos si no hay contacto ni entrega persistidos', async () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: productA as never }));
    store.dispatch(openCart());
    renderWithStore(<App />, { store, route: '/products' });
    await userEvent.click(screen.getByRole('button', { name: 'Continuar con el pago' }));
    await screen.findByRole('dialog', { name: 'Finalizar compra' });
    expect(screen.getByLabelText('Correo electrónico')).toHaveValue('');
    expect(screen.getByLabelText('Teléfono (opcional)')).toHaveValue('');
  });

  it('si faltan datos al revisar el pago muestra el error inline sin abrir el backdrop', async () => {
    const store = makeTestStore();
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
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    store.dispatch(setStep('CHECKOUT'));
    // Sin customer/delivery persistidos, el modal abre en el paso 3 por tener transactionId
    renderWithStore(<App />, { store, route: '/products' });
    await screen.findByRole('heading', { name: 'Datos de la tarjeta' });
    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(
      await screen.findByText('Completa tus datos de contacto, entrega y carrito antes de pagar.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('sin ítems en el checkout no permite abrir el resumen de pago', async () => {
    const store = makeTestStore();
    store.dispatch(beginCheckout({ items: [] }));
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    jest.spyOn(services, 'listProducts').mockResolvedValue([]);
    renderWithStore(<App />, { store, route: '/products' });
    await screen.findByRole('heading', { name: 'Datos de la tarjeta' });
    fillCard();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(
      await screen.findByText('Completa tus datos de contacto, entrega y carrito antes de pagar.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('ResultPage', () => {
  it.each([
    ['APPROVED', 'success', '¡Pago aprobado!'],
    ['DECLINED', 'danger', 'Pago rechazado'],
    ['VOIDED', 'warning', 'Pago anulado'],
    ['ERROR', 'warning', 'No pudimos completar el pago'],
    ['PENDING', 'info', 'Pago pendiente de confirmación'],
  ] as const)('getResultContent: estado %s → tono %s y título %s', (status, tone, title) => {
    const content = getResultContent({ ...aTransaction(), status } as never);
    expect(content).toMatchObject({ tone, title });
    expect(content.detail.length).toBeGreaterThan(0);
    expect(content.stockNote.length).toBeGreaterThan(0);
  });

  it('usa mensajes específicos según failureReason', () => {
    const base = aTransaction();
    expect(
      getResultContent({ ...base, status: 'DECLINED', failureReason: null } as never).detail,
    ).toMatch(/rechazada/);
    expect(
      getResultContent({
        ...base,
        status: 'VOIDED',
        failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
      } as never).detail,
    ).toMatch(/agotó/);
    expect(
      getResultContent({ ...base, status: 'VOIDED', failureReason: 'Otro' } as never).detail,
    ).toBe('Otro');
    expect(
      getResultContent({ ...base, status: 'ERROR', failureReason: null } as never).detail,
    ).toMatch(/pasarela reportó/);
  });

  it('redirige a productos si no hay transactionId', async () => {
    jest.spyOn(services, 'listProducts').mockResolvedValue([]);
    renderWithStore(<AppRoutes />, { route: '/checkout/result' });
    expect(await screen.findByText('No hay productos disponibles')).toBeInTheDocument();
  });

  function seededResult(store: ReturnType<typeof makeTestStore>, transaction: unknown) {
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
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    store.dispatch(setStep('RESULT'));
    store.dispatch({ type: 'transaction/setTransactionFromServer', payload: transaction });
  }

  it('muestra estado, referencia, productos, total y entrega; vuelve a la tienda limpiando el estado', async () => {
    const store = makeTestStore();
    seededResult(store, aTransaction({ status: 'APPROVED', cardBrand: 'VISA', cardLast4: '4242' }));
    jest.spyOn(services, 'listProducts').mockResolvedValue([]);
    renderWithStore(<AppRoutes />, { route: '/checkout/result', store });
    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(screen.getByTestId('transaction-reference')).toHaveTextContent('CHK-20261215-000001');
    expect(screen.getAllByText('Audífonos Aurora Pro').length).toBeGreaterThan(0);
    expect(screen.getByText('Datos de entrega')).toBeInTheDocument();
    expect(screen.getByText('El stock del producto ya fue actualizado.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Volver a la tienda' }));
    expect(await screen.findByText('No hay productos disponibles')).toBeInTheDocument();
    expect(store.getState().checkout.step).toBe('CART');
    expect(store.getState().checkout.transactionId).toBeNull();
    expect(store.getState().transaction.transaction).toBeNull();
  });

  it('estado PENDING sin transacción en memoria consulta el servidor y permite reintentar la consulta', async () => {
    const store = makeTestStore();
    store.dispatch(setStep('RESULT'));
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    const recoverSpy = jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValueOnce(aTransaction({ status: 'PENDING', items: [] }) as never)
      .mockResolvedValueOnce(aTransaction({ status: 'APPROVED' }) as never);

    renderWithStore(<AppRoutes />, { route: '/checkout/result', store });
    expect(
      await screen.findByRole('heading', { name: 'Pago pendiente de confirmación' }),
    ).toBeInTheDocument();
    // Sin datos de entrega no se muestra el bloque de entrega
    expect(screen.queryByText('Datos de entrega')).not.toBeInTheDocument();
    // Sin productos en la transacción no se muestra el bloque de productos
    expect(screen.queryByRole('heading', { name: 'Productos' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' }));
    expect(await screen.findByRole('heading', { name: '¡Pago aprobado!' })).toBeInTheDocument();
    expect(recoverSpy).toHaveBeenCalledTimes(2);
  });

  it('si la recuperación falla muestra el estado ERROR reportado por el servidor', async () => {
    const store = makeTestStore();
    store.dispatch(setStep('RESULT'));
    store.dispatch(setTransactionId(UUID_TRANSACTION));
    jest
      .spyOn(services, 'recoverCheckout')
      .mockResolvedValue(
        aTransaction({ status: 'ERROR', failureReason: 'Error de pasarela' }) as never,
      );
    renderWithStore(<AppRoutes />, { route: '/checkout/result', store });
    expect(
      await screen.findByRole('heading', { name: 'No pudimos completar el pago' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Error de pasarela')).toBeInTheDocument();
  });

  it('muestra Rechazado y Pago anulado con sus acciones', async () => {
    jest.spyOn(services, 'listProducts').mockResolvedValue([]);
    for (const [status, title] of [
      ['DECLINED', 'Pago rechazado'],
      ['VOIDED', 'Pago anulado'],
    ] as const) {
      const store = makeTestStore();
      seededResult(store, aTransaction({ status, failureReason: 'Motivo de prueba' }));
      const { unmount } = renderWithStore(<AppRoutes />, { route: '/checkout/result', store });
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Consultar de nuevo' })).not.toBeInTheDocument();
      unmount();
    }
  });
});
