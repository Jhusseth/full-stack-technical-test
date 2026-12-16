import type { CatalogPort } from '../application/ports/catalog.port';
import type { PaymentPort } from '../application/ports/payment.port';
import { LoadCatalogUseCase } from '../application/usecases/load-catalog.use-case';
import { RecoverCheckoutUseCase } from '../application/usecases/recover-checkout.use-case';
import { StartCheckoutUseCase } from '../application/usecases/start-checkout.use-case';
import { aProduct, aTransaction, aWidgetConfig } from '../../test/utils';
import { ApiError, apiRequest, createRequestId, toProblem } from './http/api-client';
import { HttpCatalogAdapter } from './http/http-catalog.adapter';
import { HttpPaymentAdapter } from './http/http-payment.adapter';
import { WidgetPaymentAdapter, loadWidgetScript } from './gateway/widget-payment.adapter';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('apiRequest', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('hace GET con Accept y X-Request-Id y devuelve el JSON', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, [aProduct()]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const result = await apiRequest<unknown[]>('/products');
    expect(result).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/products');
    expect(init.method).toBe('GET');
    expect(init.headers.Accept).toBe('application/json');
    expect(init.headers['X-Request-Id']).toBeTruthy();
    expect(init.body).toBeUndefined();
  });

  it('envía body JSON e Idempotency-Key en POST', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(201, aTransaction()));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await apiRequest('/transactions', {
      method: 'POST',
      body: { a: 1 },
      idempotencyKey: 'key-12345678',
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers['Idempotency-Key']).toBe('key-12345678');
    expect(init.body).toBe('{"a":1}');
  });

  it('convierte fallos de red en ApiError de red', async () => {
    globalThis.fetch = jest
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
    await expect(apiRequest('/products')).rejects.toMatchObject({
      problem: { title: 'Sin conexión', status: 0 },
    });
  });

  it('propaga un ProblemDetail del servidor', async () => {
    const problem = { type: 't', title: 'Stock insuficiente', status: 409, detail: 'Solo hay 1' };
    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse(409, problem)) as unknown as typeof fetch;
    await expect(apiRequest('/transactions')).rejects.toMatchObject({ problem });
  });

  it('usa un ProblemDetail genérico si el error no es JSON o no tiene forma de ProblemDetail', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('no json');
        },
      })
      .mockResolvedValueOnce(
        jsonResponse(400, { message: 'otro formato' }),
      ) as unknown as typeof fetch;

    await expect(apiRequest('/x')).rejects.toMatchObject({
      problem: { status: 500, title: 'No se pudo completar la solicitud' },
    });
    await expect(apiRequest('/x')).rejects.toMatchObject({
      problem: { status: 400, title: 'No se pudo completar la solicitud' },
    });
  });

  it('toProblem devuelve el ProblemDetail de ApiError o el genérico', () => {
    const problem = { type: 't', title: 'X', status: 400, detail: 'detalle' };
    expect(toProblem(new ApiError(problem))).toBe(problem);
    expect(toProblem(new Error('boom'))).toMatchObject({ title: 'Error inesperado', status: 0 });
  });

  it('createRequestId usa randomUUID si existe y si no un id alternativo', () => {
    expect(createRequestId()).toMatch(/^[0-9a-f-]{36}$/);
    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    expect(createRequestId()).toMatch(/^req-/);
    Object.defineProperty(globalThis, 'crypto', { value: originalCrypto, configurable: true });
  });
});

describe('adaptadores HTTP', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('HttpCatalogAdapter llama a /products y /products/:id', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, [aProduct()]))
      .mockResolvedValueOnce(jsonResponse(200, aProduct()));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const adapter = new HttpCatalogAdapter();
    await expect(adapter.listProducts()).resolves.toHaveLength(1);
    await expect(adapter.getProduct('id con espacio')).resolves.toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
    });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/products');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/products/id%20con%20espacio');
  });

  it('HttpPaymentAdapter usa los endpoints correctos (crear, confirmar y consultar)', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, aTransaction()));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const adapter = new HttpPaymentAdapter();

    const input = {
      items: [{ productId: 'p1', quantity: 2 }],
      customer: { email: 'a@b.co', fullName: 'Ana' },
      delivery: { addressLine: 'Calle 1', city: 'Cali', department: 'Valle' },
    };
    await adapter.createTransaction(input, 'idem-12345678');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/transactions');
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('idem-12345678');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(input);

    await adapter.confirmPayment('t1', 'gw-123');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/transactions/t1/confirm');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ gatewayTransactionId: 'gw-123' });
    // El frontend nunca envía estados ni tokens de tarjeta: solo el id de la pasarela
    expect(fetchMock.mock.calls[1][1].body).not.toContain('status');

    await adapter.getTransaction('t1');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/transactions/t1');
    expect(fetchMock.mock.calls[2][1].method).toBe('GET');
  });
});

describe('casos de uso de la aplicación', () => {
  const paymentsMock = (): jest.Mocked<PaymentPort> => ({
    createTransaction: jest.fn().mockResolvedValue(aTransaction()),
    confirmPayment: jest.fn().mockResolvedValue(aTransaction()),
    getTransaction: jest.fn().mockResolvedValue(aTransaction({ id: 't1' })),
  });

  it('LoadCatalogUseCase delega list y getById', async () => {
    const catalog: jest.Mocked<CatalogPort> = {
      listProducts: jest.fn().mockResolvedValue([aProduct()]),
      getProduct: jest.fn().mockResolvedValue(aProduct({ id: 'p1' })),
    };
    const useCase = new LoadCatalogUseCase(catalog);
    await expect(useCase.list()).resolves.toHaveLength(1);
    await expect(useCase.getById('p1')).resolves.toMatchObject({ id: 'p1' });
  });

  it('StartCheckoutUseCase delega en el puerto de pagos con la clave', async () => {
    const payments = paymentsMock();
    const input = {
      items: [{ productId: '55555555-5555-4555-8555-555555555555', quantity: 1 }],
      customer: { email: 'a@b.co', fullName: 'Ana' },
      delivery: { addressLine: 'Calle 1', city: 'Cali', department: 'Valle' },
    };
    await new StartCheckoutUseCase(payments).execute(input, 'idem-12345678');
    expect(payments.createTransaction).toHaveBeenCalledWith(input, 'idem-12345678');
  });

  it('RecoverCheckoutUseCase consulta la transacción', async () => {
    const payments = paymentsMock();
    await expect(new RecoverCheckoutUseCase(payments).execute('t1')).resolves.toMatchObject({
      id: 't1',
    });
  });
});

describe('WidgetPaymentAdapter', () => {
  const config = aWidgetConfig();

  afterEach(() => {
    delete (window as unknown as { WidgetCheckout?: unknown }).WidgetCheckout;
    document.head.innerHTML = '';
  });

  it('carga el script, abre el widget con la configuración firmada y devuelve la transacción de la pasarela', async () => {
    const loader = jest.fn().mockResolvedValue(undefined);
    const open = jest.fn((callback: (result: unknown) => void) =>
      callback({ transaction: { id: 'gw-99', status: 'APPROVED' } }),
    );
    const ctor = jest.fn().mockImplementation(() => ({ open }));
    (window as unknown as { WidgetCheckout: unknown }).WidgetCheckout = ctor;

    const adapter = new WidgetPaymentAdapter(loader);
    const result = await adapter.open(config);

    expect(result).toEqual({ gatewayTransactionId: 'gw-99', status: 'APPROVED' });
    expect(loader).toHaveBeenCalledWith('https://checkout.test.local/widget.js');
    expect(ctor).toHaveBeenCalledWith({
      currency: 'COP',
      amountInCents: 26_800_000,
      reference: 'CHK-20261215-000001',
      publicKey: 'pub_test_placeholder',
      signature: { integrity: 'firma-de-integridad' },
    });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('devuelve null si el usuario cierra el widget sin completar el pago', async () => {
    const ctor = jest.fn().mockImplementation(() => ({
      open: (callback: (result: unknown) => void) => callback({}),
    }));
    (window as unknown as { WidgetCheckout: unknown }).WidgetCheckout = ctor;
    const adapter = new WidgetPaymentAdapter(jest.fn().mockResolvedValue(undefined));
    await expect(adapter.open(config)).resolves.toBeNull();

    (window as unknown as { WidgetCheckout: unknown }).WidgetCheckout = jest
      .fn()
      .mockImplementation(() => ({
        open: (callback: (result: unknown) => void) =>
          callback({ transaction: { status: 'APPROVED' } }),
      }));
    await expect(adapter.open(config)).resolves.toBeNull();
  });

  it('usa PENDING como estado por defecto y convierte ids numéricos a string', async () => {
    (window as unknown as { WidgetCheckout: unknown }).WidgetCheckout = jest
      .fn()
      .mockImplementation(() => ({
        open: (callback: (result: unknown) => void) => callback({ transaction: { id: 12345 } }),
      }));
    const adapter = new WidgetPaymentAdapter(jest.fn().mockResolvedValue(undefined));
    await expect(adapter.open(config)).resolves.toEqual({
      gatewayTransactionId: '12345',
      status: 'PENDING',
    });
  });

  it('falla con ApiError claro si el widget no está disponible tras cargar el script', async () => {
    const adapter = new WidgetPaymentAdapter(jest.fn().mockResolvedValue(undefined));
    await expect(adapter.open(config)).rejects.toMatchObject({
      problem: { title: 'No pudimos abrir la pasarela de pago' },
    });
  });

  it('propaga el error del loader si el script de la pasarela no carga', async () => {
    const adapter = new WidgetPaymentAdapter(
      jest.fn().mockRejectedValue(
        new ApiError({
          type: 't',
          title: 'No pudimos cargar la pasarela de pago',
          status: 0,
          detail: 'x',
        }),
      ),
    );
    await expect(adapter.open(config)).rejects.toMatchObject({
      problem: { title: 'No pudimos cargar la pasarela de pago' },
    });
  });

  it('loadWidgetScript resuelve al instante si el widget ya está cargado en la página', async () => {
    (window as unknown as { WidgetCheckout: unknown }).WidgetCheckout = jest.fn();
    await expect(
      loadWidgetScript('https://checkout.test.local/widget.js'),
    ).resolves.toBeUndefined();
    expect(document.head.querySelectorAll('script')).toHaveLength(0);
  });

  it('loadWidgetScript inyecta el script una sola vez y resuelve con su evento load', async () => {
    const first = loadWidgetScript('https://checkout.test.local/widget.js');
    const second = loadWidgetScript('https://checkout.test.local/widget.js');
    const scripts = document.head.querySelectorAll<HTMLScriptElement>('script');
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.src).toBe('https://checkout.test.local/widget.js');
    expect(scripts[0]!.async).toBe(true);
    expect(scripts[0]!.getAttribute('data-payment-widget-script')).toBe('true');
    scripts[0]!.dispatchEvent(new Event('load'));
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
  });

  it('loadWidgetScript rechaza con ApiError si el script falla al cargar', async () => {
    const promise = loadWidgetScript('https://checkout.test.local/widget.js');
    const script = document.head.querySelector<HTMLScriptElement>('script')!;
    script.dispatchEvent(new Event('error'));
    await expect(promise).rejects.toMatchObject({
      problem: { title: 'No pudimos cargar la pasarela de pago' },
    });
  });
});
