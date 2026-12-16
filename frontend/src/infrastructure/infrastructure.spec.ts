import type { CatalogPort } from '../application/ports/catalog.port';
import type { PaymentPort } from '../application/ports/payment.port';
import { LoadCatalogUseCase } from '../application/usecases/load-catalog.use-case';
import { RecoverCheckoutUseCase } from '../application/usecases/recover-checkout.use-case';
import { StartCheckoutUseCase } from '../application/usecases/start-checkout.use-case';
import {
  aProduct,
  aTokenizedCard,
  aTransaction,
  normalizedCardInput,
  validCardToken,
} from '../../test/utils';
import { ApiError, apiRequest, createRequestId, toProblem } from './http/api-client';
import { HttpCatalogAdapter } from './http/http-catalog.adapter';
import { TokenizeCardAdapter } from './gateway/tokenize-card.adapter';
import { HttpPaymentAdapter } from './http/http-payment.adapter';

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

  it('HttpPaymentAdapter usa los endpoints correctos (crear, pagar con tarjeta y consultar)', async () => {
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

    await adapter.payWithCard('t1', validCardToken, 3);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/transactions/t1/pay');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      cardToken: validCardToken,
      installments: 3,
    });
    // El backend solo recibe el token: nunca PAN, CVC ni vencimiento
    expect(fetchMock.mock.calls[1][1].body).not.toMatch(/4242424242424242|"cvc"|expMonth|expYear/);

    await adapter.getTransaction('t1');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/transactions/t1');
    expect(fetchMock.mock.calls[2][1].method).toBe('GET');
  });
});

describe('casos de uso de la aplicación', () => {
  const paymentsMock = (): jest.Mocked<PaymentPort> => ({
    createTransaction: jest.fn().mockResolvedValue(aTransaction()),
    payWithCard: jest.fn().mockResolvedValue(aTransaction()),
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

describe('TokenizeCardAdapter (tokenización directa en el navegador)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function gatewayResponses() {
    return jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          tokenizeUrl: 'https://gateway.test.local/v1/tokens/cards',
          publicKey: 'pub_test_123',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(201, {
          data: { id: validCardToken, brand: 'VISA', last_four: '4242' },
        }),
      );
  }

  it('obtiene la config pública, cachea la llamada y tokeniza con la llave pública', async () => {
    const fetchMock = gatewayResponses();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const adapter = new TokenizeCardAdapter();

    const result = await adapter.tokenize(normalizedCardInput);
    expect(result).toEqual(aTokenizedCard());
    // La config se pide a nuestro backend (ruta relativa, apiRequest) y se cachea
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/gateway/config');
    // La tokenización va directa a la pasarela con llave pública y año de 2 dígitos
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://gateway.test.local/v1/tokens/cards');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer pub_test_123');
    expect(JSON.parse(init.body)).toEqual({
      number: '4242424242424242',
      exp_month: '12',
      exp_year: '35',
      cvc: '123',
      card_holder: 'Ana Pérez',
    });

    // Segunda tokenización: reutiliza la config cacheada
    fetchMock.mockResolvedValueOnce(
      jsonResponse(201, { data: { id: 'tok_test_otro123456', brand: null, last_four: null } }),
    );
    const second = await adapter.tokenize({ ...normalizedCardInput, number: '5555555555554444' });
    expect(second).toEqual({ token: 'tok_test_otro123456', brand: null, last4: null });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('mapea errores de la pasarela a ProblemDetail sin exponer la tarjeta', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          tokenizeUrl: 'https://gateway.test.local/v1/tokens/cards',
          publicKey: 'pub_test_123',
        }),
      )
      .mockResolvedValueOnce(jsonResponse(422, { error: { messages: { number: ['bad'] } } }))
      .mockResolvedValueOnce(jsonResponse(429, {}))
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(201, { data: { id: 'no-es-token' } }))
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => {
          throw new Error('no json');
        },
      }) as unknown as typeof fetch;
    const adapter = new TokenizeCardAdapter();

    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 400, title: 'No pudimos validar la tarjeta' },
    });
    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 429, title: 'Demasiados intentos' },
    });
    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 502, title: 'Pasarela no disponible' },
    });
    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 502, title: 'Pasarela no disponible' },
    });
    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 502, title: 'Pasarela no disponible' },
    });
  });

  it('si falla la red o la config pública devuelve errores claros y no cachea el fallo', async () => {
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          tokenizeUrl: 'https://gateway.test.local/v1/tokens/cards',
          publicKey: 'pub_test_123',
        }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const adapter = new TokenizeCardAdapter();

    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { title: 'Sin conexión' },
    });
    // Reintento: vuelve a pedir la config (no se cacheó el error) y falla al tokenizar
    await expect(adapter.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { status: 502, title: 'Pasarela no disponible' },
    });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/gateway/config');

    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse(200, { tokenizeUrl: 'x' })) as unknown as typeof fetch;
    const badConfig = new TokenizeCardAdapter();
    await expect(badConfig.tokenize(normalizedCardInput)).rejects.toMatchObject({
      problem: { title: 'Configuración de pago no disponible' },
    });
  });
});
