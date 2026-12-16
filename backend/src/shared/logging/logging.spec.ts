import { maskSensitive } from './mask-sensitive';
import { REDACT_PATHS, buildLoggerParams, generateRequestId } from './logger.config';

describe('maskSensitive', () => {
  it('enmascara claves sensibles de forma recursiva sin mutar la entrada', () => {
    const input = {
      email: 'ana@correo.com',
      phone: '+573001112233',
      nested: {
        cardToken: 'tok_123',
        safe: 'ok',
        list: [{ cvc: '123', amount: 100 }],
        authorization: 'Bearer x',
      },
      secretKey: 's3cr3t',
      key: 'k',
    };
    const output = maskSensitive(input);
    expect(output).toEqual({
      email: '[REDACTED]',
      phone: '[REDACTED]',
      nested: {
        cardToken: '[REDACTED]',
        safe: 'ok',
        list: [{ cvc: '[REDACTED]', amount: 100 }],
        authorization: '[REDACTED]',
      },
      secretKey: '[REDACTED]',
      key: '[REDACTED]',
    });
    expect(input.email).toBe('ana@correo.com');
  });

  it('soporta primitivos, null y referencias circulares', () => {
    expect(maskSensitive(null)).toBeNull();
    expect(maskSensitive(5)).toBe(5);
    expect(maskSensitive('texto')).toBe('texto');
    const cyclic: Record<string, unknown> = { name: 'x' };
    cyclic.self = cyclic;
    expect(maskSensitive(cyclic)).toEqual({ name: 'x', self: '[Circular]' });
  });
});

describe('logger config', () => {
  it('expone rutas de redacción sensibles', () => {
    expect(REDACT_PATHS).toEqual(
      expect.arrayContaining([
        'req.headers.authorization',
        'req.headers["x-origin-verify"]',
        'req.body.cardToken',
        'req.body.card',
        'req.body.card.*',
      ]),
    );
  });

  it('generateRequestId reutiliza un X-Request-Id válido', () => {
    const headers: Record<string, string | string[]> = { 'x-request-id': 'req-12345678-abcd' };
    const res = { setHeader: jest.fn() };
    const id = generateRequestId({ headers } as never, res as never);
    expect(id).toBe('req-12345678-abcd');
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-12345678-abcd');
  });

  it('generateRequestId genera uno nuevo si el header no es válido o falta', () => {
    const res = { setHeader: jest.fn() };
    const id = generateRequestId({ headers: { 'x-request-id': 'bad id!' } } as never, res as never);
    expect(id).not.toBe('bad id!');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const id2 = generateRequestId(
      { headers: { 'x-request-id': ['a-12345678', 'b'] } } as never,
      res as never,
    );
    expect(id2).toBe('a-12345678');
  });

  it('buildLoggerParams configura nivel, redacción, serializers y formatters', () => {
    const params = buildLoggerParams('debug');
    const pinoHttp = params.pinoHttp as Record<string, jest.Mock | Record<string, unknown>>;
    expect(pinoHttp.level).toBe('debug');
    expect(pinoHttp.redact).toMatchObject({ censor: '[REDACTED]' });
    const autoLogging = pinoHttp.autoLogging as { ignore: (req: { url?: string }) => boolean };
    expect(autoLogging.ignore({ url: '/api/v1/health/liveness' })).toBe(true);
    expect(autoLogging.ignore({ url: '/api/v1/products' })).toBe(false);
    const customProps = pinoHttp.customProps as (req: { id: unknown }) => unknown;
    expect(customProps({ id: 'abc' })).toEqual({ requestId: 'abc', service: 'checkout-api' });
    const serializers = pinoHttp.serializers as {
      req: (r: Record<string, unknown>) => unknown;
      res: (r: Record<string, unknown>) => unknown;
    };
    expect(serializers.req({ id: 1, method: 'GET', url: '/x', remoteAddress: '1.1.1.1' })).toEqual({
      id: 1,
      method: 'GET',
      url: '/x',
      remoteAddress: '1.1.1.1',
    });
    expect(serializers.res({ statusCode: 200 })).toEqual({ statusCode: 200 });
    const formatters = pinoHttp.formatters as { level: (label: string) => unknown };
    expect(formatters.level('info')).toEqual({ level: 'info' });
    expect(buildLoggerParams().pinoHttp).toBeDefined();
  });
});
