import { createHmac } from 'node:crypto';
import { APP_CONFIG, loadConfig, type AppConfig } from '../../../shared/config/configuration';
import {
  HttpPaymentGatewayAdapter,
  NonRetryableGatewayError,
} from './http-payment-gateway.adapter';

function config(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    ORIGIN_VERIFY_ENABLED: 'false',
    PAYMENT_GATEWAY_BASE_URL: 'https://gateway.test.local/v1',
    PAYMENT_GATEWAY_WIDGET_URL: 'https://checkout.test.local/widget.js',
    PAYMENT_GATEWAY_PUBLIC_KEY: 'pub_test',
    PAYMENT_GATEWAY_PRIVATE_KEY: 'prv_test',
    PAYMENT_GATEWAY_INTEGRITY_SECRET: 'integrity_secret',
    PAYMENT_GATEWAY_EVENTS_SECRET: 'events_secret',
    PAYMENT_GATEWAY_TIMEOUT_MS: '1000',
    ...overrides,
  });
}

function jsonResponse(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response;
}

function gatewayTransaction(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      id: 'gw-1',
      status: 'APPROVED',
      reference: 'CHK-20261215-000001',
      amount_in_cents: 1_820_000,
      currency: 'COP',
      status_message: null,
      ...overrides,
    },
  };
}

function build(fetchImpl: jest.Mock, cfg: AppConfig = config()) {
  const adapter = new HttpPaymentGatewayAdapter(cfg);
  (adapter as unknown as { fetchImpl: jest.Mock }).fetchImpl = fetchImpl;
  (adapter as unknown as { retryBaseDelayMs: number }).retryBaseDelayMs = 0;
  return adapter;
}

describe('HttpPaymentGatewayAdapter — getTransaction', () => {
  it('consulta GET /transactions/{id} con Bearer de la llave pública y mapea la respuesta', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, gatewayTransaction()));
    const adapter = build(fetchImpl);

    const result = await adapter.getTransaction('gw-1');
    expect(result).toEqual({
      id: 'gw-1',
      status: 'APPROVED',
      reference: 'CHK-20261215-000001',
      amountCents: 1_820_000,
      currency: 'COP',
      statusMessage: null,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://gateway.test.local/v1/transactions/gw-1');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.headers.Authorization).toBe('Bearer pub_test');
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.headers['X-Request-Id']).toBeTruthy();
  });

  it('acepta id numérico y campos opcionales ausentes', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        data: { id: 12345, status: 'PENDING' },
      }),
    );
    const result = await build(fetchImpl).getTransaction('12345');
    expect(result).toEqual({
      id: '12345',
      status: 'PENDING',
      reference: null,
      amountCents: null,
      currency: null,
      statusMessage: null,
    });
  });

  it.each([401, 403])(
    'si la pasarela responde %i con la llave pública, reintenta con la privada',
    async (status) => {
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(status, {}))
        .mockResolvedValueOnce(
          jsonResponse(200, gatewayTransaction({ status: 'DECLINED', status_message: 'Fondos' })),
        );
      const result = await build(fetchImpl).getTransaction('gw-1');
      expect(result.status).toBe('DECLINED');
      expect(result.statusMessage).toBe('Fondos');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[0]![1].headers.Authorization).toBe('Bearer pub_test');
      expect(fetchImpl.mock.calls[1]![1].headers.Authorization).toBe('Bearer prv_test');
    },
  );

  it('si ambas llaves son rechazadas lanza NonRetryableGatewayError sin más reintentos', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(401, {}));
    const adapter = build(fetchImpl);
    await expect(adapter.getTransaction('gw-1')).rejects.toBeInstanceOf(NonRetryableGatewayError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('404 no se reintenta y lanza NonRetryableGatewayError', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(404, {}));
    await expect(build(fetchImpl).getTransaction('gw-inexistente')).rejects.toBeInstanceOf(
      NonRetryableGatewayError,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('5xx se reintenta 3 veces con backoff y termina lanzando', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(503, {}));
    await expect(build(fetchImpl).getTransaction('gw-1')).rejects.toThrow(/HTTP 503/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('408, 429 y errores de red se reintentan hasta tener éxito', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, {}))
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(jsonResponse(200, gatewayTransaction({ status: 'DECLINED' })));
    const result = await build(fetchImpl).getTransaction('gw-1');
    expect(result.status).toBe('DECLINED');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('rechaza respuestas con esquema inválido', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { unexpected: true }));
    await expect(build(fetchImpl).getTransaction('gw-1')).rejects.toThrow(/Respuesta inválida/);
  });

  it('aborta por timeout y lanza tras agotar intentos', async () => {
    jest.useFakeTimers();
    const fetchImpl = jest.fn().mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
    );
    const adapter = build(fetchImpl, config({ PAYMENT_GATEWAY_TIMEOUT_MS: '1000' }));
    (adapter as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async () => undefined;
    const promise = adapter.getTransaction('gw-1');
    const assertion = expect(promise).rejects.toThrow(/Aborted/);
    await jest.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });
});

describe('HttpPaymentGatewayAdapter — void y webhooks', () => {
  it('void llama al endpoint de anulación con Bearer de la llave pública y la referencia', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    await build(fetchImpl).void('gw-1', 'CHK-1');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://gateway.test.local/v1/transactions/gw-1/void');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer pub_test');
    expect(JSON.parse(init.body)).toEqual({ reference: 'CHK-1' });
  });

  it('verifyWebhookSignature valida HMAC-SHA256(eventId + timestamp) con el events secret', () => {
    const adapter = build(jest.fn(), config());
    const eventId = 'evt_1234567890';
    const timestamp = '1700000000';
    const checksum = createHmac('sha256', 'events_secret')
      .update(`${eventId}${timestamp}`)
      .digest('hex');

    expect(adapter.verifyWebhookSignature({ eventId, timestamp, checksum })).toBe(true);
    expect(
      adapter.verifyWebhookSignature({ eventId, timestamp, checksum: checksum.toUpperCase() }),
    ).toBe(true);
    expect(adapter.verifyWebhookSignature({ eventId, timestamp, checksum: ` ${checksum} ` })).toBe(
      true,
    );
    // Firma de otro evento, timestamp alterado o cabecera ausente → inválido
    expect(adapter.verifyWebhookSignature({ eventId: 'otro_evento', timestamp, checksum })).toBe(
      false,
    );
    expect(adapter.verifyWebhookSignature({ eventId, timestamp: '1700000001', checksum })).toBe(
      false,
    );
    expect(adapter.verifyWebhookSignature({ eventId, timestamp, checksum: 'otra' })).toBe(false);
    expect(adapter.verifyWebhookSignature({ eventId, timestamp, checksum: undefined })).toBe(false);
    expect(adapter.verifyWebhookSignature({ eventId: undefined, timestamp, checksum })).toBe(false);
    expect(adapter.verifyWebhookSignature({ eventId, timestamp: undefined, checksum })).toBe(false);
  });

  it('expone el token de configuración esperado', () => {
    expect(APP_CONFIG).toBeDefined();
  });
});
