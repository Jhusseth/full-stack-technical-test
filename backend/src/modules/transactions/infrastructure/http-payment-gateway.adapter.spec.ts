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
    text: async () => JSON.stringify(payload),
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
  (adapter as unknown as { pollDelayMs: number }).pollDelayMs = 0;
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
      cardBrand: null,
      cardLast4: null,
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
      cardBrand: null,
      cardLast4: null,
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

describe('HttpPaymentGatewayAdapter — chargeWithToken', () => {
  const chargeCommand = {
    reference: 'CHK-20261215-000001',
    amountCents: 1_820_000,
    currency: 'COP',
    signatureIntegrity: 'firma_integridad',
    customer: { email: 'ana@correo.com', fullName: 'Ana Pérez', phone: '+573001112233' },
    cardToken: 'tok_test_123456',
    installments: 3,
  };

  function emptyLookup() {
    return jsonResponse(200, { data: [] });
  }

  function merchantResponse() {
    return jsonResponse(200, {
      data: { presigned_acceptance: { acceptance_token: 'acceptance-token-1' } },
    });
  }

  function transactionWithCard(overrides: Record<string, unknown> = {}) {
    return {
      data: {
        id: 'gw-1',
        status: 'APPROVED',
        reference: 'CHK-20261215-000001',
        amount_in_cents: 1_820_000,
        currency: 'COP',
        status_message: null,
        payment_method: {
          type: 'CARD',
          extra: { brand: 'VISA', last_four: '4242' },
        },
        ...overrides,
      },
    };
  }

  function chargeFetch(createdStatus = 'APPROVED', pollStatus = 'APPROVED') {
    return jest
      .fn()
      .mockResolvedValueOnce(emptyLookup())
      .mockResolvedValueOnce(merchantResponse())
      .mockResolvedValueOnce(jsonResponse(200, transactionWithCard({ status: createdStatus })))
      .mockResolvedValue(jsonResponse(200, transactionWithCard({ status: pollStatus })));
  }

  it('busca por referencia, obtiene acceptance_token y crea la transacción con el token y la llave privada', async () => {
    const fetchImpl = chargeFetch();
    const adapter = build(fetchImpl);

    const result = await adapter.chargeWithToken(chargeCommand);

    expect(result).toEqual({
      id: 'gw-1',
      status: 'APPROVED',
      reference: 'CHK-20261215-000001',
      amountCents: 1_820_000,
      currency: 'COP',
      statusMessage: null,
      cardBrand: 'VISA',
      cardLast4: '4242',
    });

    const [lookupUrl, lookupInit] = fetchImpl.mock.calls[0];
    expect(lookupUrl).toBe(
      'https://gateway.test.local/v1/transactions?reference=CHK-20261215-000001',
    );
    expect(lookupInit.headers.Authorization).toBe('Bearer prv_test');

    const [merchantUrl, merchantInit] = fetchImpl.mock.calls[1];
    expect(merchantUrl).toBe('https://gateway.test.local/v1/merchants/pub_test');
    expect(merchantInit.headers.Authorization).toBe('Bearer pub_test');

    const [txUrl, txInit] = fetchImpl.mock.calls[2];
    expect(txUrl).toBe('https://gateway.test.local/v1/transactions');
    expect(txInit.headers.Authorization).toBe('Bearer prv_test');
    const body = JSON.parse(txInit.body);
    expect(body).toEqual({
      amount_in_cents: 1_820_000,
      currency: 'COP',
      signature: 'firma_integridad',
      customer_email: 'ana@correo.com',
      reference: 'CHK-20261215-000001',
      payment_method: { type: 'CARD', token: 'tok_test_123456', installments: 3 },
      acceptance_token: 'acceptance-token-1',
      customer_data: { full_name: 'Ana Pérez', phone_number: '+573001112233' },
    });
    // El backend nunca reenvía PAN, CVC ni vencimiento a la pasarela
    expect(txInit.body).not.toMatch(/4242424242424242|"cvc"|exp_month|exp_year/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('pide un acceptance_token nuevo en cada cobro (es de un solo uso) y omite phone_number si el cliente no tiene teléfono', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(emptyLookup())
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: { presigned_acceptance: { acceptance_token: 'acceptance-token-1' } },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, transactionWithCard()))
      .mockResolvedValueOnce(emptyLookup())
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: { presigned_acceptance: { acceptance_token: 'acceptance-token-2' } },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, transactionWithCard()));
    const adapter = build(fetchImpl);
    await adapter.chargeWithToken(chargeCommand);
    await adapter.chargeWithToken({
      ...chargeCommand,
      customer: { ...chargeCommand.customer, phone: null },
    });
    const merchantCalls = fetchImpl.mock.calls.filter(([url]) =>
      String(url).includes('/merchants/'),
    );
    expect(merchantCalls).toHaveLength(2);
    const firstTx = fetchImpl.mock.calls[2];
    const secondTx = fetchImpl.mock.calls[5];
    expect(JSON.parse(firstTx![1].body).acceptance_token).toBe('acceptance-token-1');
    expect(JSON.parse(secondTx![1].body).acceptance_token).toBe('acceptance-token-2');
    expect(JSON.parse(secondTx![1].body).customer_data).toEqual({ full_name: 'Ana Pérez' });
  });

  it('incluye el motivo de la pasarela cuando rechaza una petición (4xx)', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(emptyLookup())
      .mockResolvedValueOnce(merchantResponse())
      .mockResolvedValueOnce(
        jsonResponse(422, {
          error: {
            type: 'INPUT_VALIDATION_ERROR',
            messages: { acceptance_token: ['El token de aceptación ya fue usado'] },
          },
        }),
      );
    const error = await build(fetchImpl)
      .chargeWithToken(chargeCommand)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(NonRetryableGatewayError);
    expect(error).toMatchObject({
      status: 422,
      gatewayType: 'INPUT_VALIDATION_ERROR',
      reason: 'acceptance_token: El token de aceptación ya fue usado',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('reintento idempotente: si ya existe una transacción con nuestra referencia no vuelve a cobrar', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        data: [
          {
            id: 'gw-old',
            status: 'APPROVED',
            reference: 'CHK-20261215-000001',
            amount_in_cents: 1_820_000,
            currency: 'COP',
            payment_method: { extra: { brand: 'VISA', last_four: '4242' } },
          },
        ],
      }),
    );
    const result = await build(fetchImpl).chargeWithToken(chargeCommand);
    expect(result).toMatchObject({
      id: 'gw-old',
      status: 'APPROVED',
      cardBrand: 'VISA',
      cardLast4: '4242',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('si la transacción existente por referencia está PENDING la consulta hasta que es terminal', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [{ id: 'gw-old', status: 'PENDING', reference: 'CHK-20261215-000001' }],
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, transactionWithCard({ id: 'gw-old' })));
    const result = await build(fetchImpl).chargeWithToken(chargeCommand);
    expect(result.status).toBe('APPROVED');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('si la transacción queda PENDING consulta el estado hasta que es terminal', async () => {
    const fetchImpl = chargeFetch('PENDING', 'APPROVED');
    const result = await build(fetchImpl).chargeWithToken(chargeCommand);
    expect(result.status).toBe('APPROVED');
    expect(result.cardBrand).toBe('VISA');
    const [pollUrl, pollInit] = fetchImpl.mock.calls[3];
    expect(pollUrl).toBe('https://gateway.test.local/v1/transactions/gw-1');
    expect(pollInit.method).toBe('GET');
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('si tras agotar las consultas sigue PENDING devuelve la última vista', async () => {
    const fetchImpl = chargeFetch('PENDING', 'PENDING');
    const result = await build(fetchImpl).chargeWithToken(chargeCommand);
    expect(result.status).toBe('PENDING');
    // 1 búsqueda por referencia + 2 llamadas iniciales + 10 consultas de estado
    expect(fetchImpl).toHaveBeenCalledTimes(13);
  });

  it('rechaza respuestas con esquema inválido del comercio o de la búsqueda', async () => {
    const badMerchant = jest
      .fn()
      .mockResolvedValueOnce(emptyLookup())
      .mockResolvedValueOnce(jsonResponse(200, { data: {} }));
    await expect(build(badMerchant).chargeWithToken(chargeCommand)).rejects.toThrow(
      /acceptance_token/,
    );

    const badLookup = jest.fn().mockResolvedValue(jsonResponse(200, { data: {} }));
    await expect(build(badLookup).chargeWithToken(chargeCommand)).rejects.toThrow(
      /consulta por referencia/,
    );
  });
});

describe('HttpPaymentGatewayAdapter — void y webhooks', () => {
  it('void llama al endpoint de anulación con Bearer de la llave privada y la referencia', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    await build(fetchImpl).void('gw-1', 'CHK-1');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://gateway.test.local/v1/transactions/gw-1/void');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer prv_test');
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
