import { HttpException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { errAsync, ok, okAsync } from 'neverthrow';
import type { DomainError } from './domain-error';
import { domainErrorToProblem } from './problem-detail';
import { ProblemDetailException } from './problem-detail.exception';
import { unwrapResult, unwrapSync } from './unwrap';
import { GlobalExceptionFilter } from './global-exception.filter';

const ALL_ERRORS: DomainError[] = [
  { kind: 'PRODUCT_NOT_FOUND', productId: 'p1' },
  { kind: 'OUT_OF_STOCK', productId: 'p1', requested: 3, available: 1 },
  { kind: 'TRANSACTION_NOT_FOUND', transactionId: 't1' },
  { kind: 'CUSTOMER_NOT_FOUND', customerId: 'c1' },
  { kind: 'ALREADY_PROCESSED', transactionId: 't1' },
  { kind: 'IDEMPOTENCY_KEY_REUSED', key: 'key-12345678' },
  { kind: 'INVALID_IDEMPOTENCY_KEY' },
  { kind: 'VALIDATION_FAILED', fields: { email: ['inválido'] } },
  { kind: 'CARD_DECLINED', reason: 'Fondos insuficientes' },
  { kind: 'GATEWAY_UNAVAILABLE' },
  {
    kind: 'GATEWAY_REJECTED',
    gatewayStatus: 422,
    gatewayType: 'INPUT_VALIDATION_ERROR',
    reason: 'acceptance_token: El token de aceptación ya fue usado',
  },
  { kind: 'GATEWAY_TRANSACTION_MISMATCH', gatewayTransactionId: 'gw-1' },
  { kind: 'INVALID_WEBHOOK_SIGNATURE' },
  { kind: 'INVALID_TRANSITION', from: 'APPROVED', to: 'PENDING' },
];

describe('domainErrorToProblem', () => {
  it.each(ALL_ERRORS)('mapea %o a un ProblemDetail válido', (error) => {
    const problem = domainErrorToProblem(error, '/api/v1/test');
    expect(problem.status).toBeGreaterThanOrEqual(400);
    expect(problem.title).toBeTruthy();
    expect(problem.detail).toBeTruthy();
    expect(problem.type).toBe('about:blank');
    expect(problem.instance).toBe('/api/v1/test');
  });

  it('omite instance cuando no se pasa', () => {
    const problem = domainErrorToProblem({ kind: 'GATEWAY_UNAVAILABLE' });
    expect(problem.instance).toBeUndefined();
    expect(problem.status).toBe(502);
  });

  it('propaga el motivo real cuando la pasarela rechaza la solicitud', () => {
    const problem = domainErrorToProblem(
      {
        kind: 'GATEWAY_REJECTED',
        gatewayStatus: 422,
        gatewayType: 'INPUT_VALIDATION_ERROR',
        reason: 'acceptance_token: El token de aceptación ya fue usado',
      },
      '/api/v1/transactions/t1/pay',
    );
    expect(problem).toMatchObject({
      type: 'about:blank',
      title: 'La pasarela rechazó la solicitud',
      status: 502,
      detail:
        'La pasarela respondió HTTP 422 (INPUT_VALIDATION_ERROR): acceptance_token: El token de aceptación ya fue usado',
    });
  });

  it('incluye errores por campo en OUT_OF_STOCK y VALIDATION_FAILED', () => {
    expect(
      domainErrorToProblem({ kind: 'OUT_OF_STOCK', productId: 'p', requested: 2, available: 0 })
        .errors,
    ).toEqual({ quantity: ['Disponible: 0'] });
    expect(
      domainErrorToProblem({ kind: 'VALIDATION_FAILED', fields: { a: ['b'] } }).errors,
    ).toEqual({ a: ['b'] });
  });
});

describe('unwrap', () => {
  it('unwrapSync devuelve el valor en Ok', () => {
    expect(unwrapSync(ok(42))).toBe(42);
  });

  it('la unión es exhaustiva: el default devuelve la variante no contemplada sin romper tipos', () => {
    const unknown = { kind: 'UNKNOWN_KIND' } as unknown as DomainError;
    expect(domainErrorToProblem(unknown, '/x')).toBe(unknown);
  });

  it('unwrapSync lanza ProblemDetailException en Err', () => {
    const result = { isErr: () => true, error: { kind: 'GATEWAY_UNAVAILABLE' } } as never;
    expect(() => unwrapSync(result, '/x')).toThrow(ProblemDetailException);
  });

  it('unwrapResult resuelve el valor en Ok y lanza en Err', async () => {
    await expect(unwrapResult(okAsync('ok'))).resolves.toBe('ok');
    await expect(
      unwrapResult(errAsync({ kind: 'INVALID_IDEMPOTENCY_KEY' }), '/y'),
    ).rejects.toMatchObject({ problem: { status: 400, instance: '/y' } });
  });
});

function createHost(): {
  host: ArgumentsHost;
  status: jest.Mock;
  type: jest.Mock;
  send: jest.Mock;
  setStatus: (code: number) => void;
} {
  let statusCode = 200;
  const send = jest.fn();
  const type = jest.fn().mockReturnValue({ send });
  const status = jest.fn((code: number) => {
    statusCode = code;
    return { type };
  });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status, type, send }),
      getRequest: () => ({ originalUrl: '/api/v1/transactions' }),
    }),
    getArgs: () => [],
    getArgByIndex: () => undefined,
    switchToRpc: () => ({}) as never,
    switchToWs: () => ({}) as never,
    getType: () => 'http',
    setStatus: (code: number) => {
      statusCode = code;
    },
    getStatus: () => statusCode,
  } as unknown as ArgumentsHost;
  return { host, status, type, send, setStatus: () => undefined };
}

describe('GlobalExceptionFilter', () => {
  const filter = new GlobalExceptionFilter();

  it('responde tal cual un ProblemDetailException', () => {
    const { host, status, type, send } = createHost();
    filter.catch(
      new ProblemDetailException({
        type: 't',
        title: 'x',
        status: 404,
        detail: 'no',
      }),
      host,
    );
    expect(status).toHaveBeenCalledWith(404);
    expect(type).toHaveBeenCalledWith('application/problem+json');
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, instance: '/api/v1/transactions' }),
    );
  });

  it('traduce HttpException con mensaje en array a errors', () => {
    const { host, send } = createHost();
    filter.catch(new HttpException({ message: ['a', 'b'] }, 400), host);
    const sent = send.mock.calls[0][0];
    expect(sent.status).toBe(400);
    expect(sent.errors).toEqual({ _: ['a', 'b'] });
  });

  it('traduce HttpException con mensaje string', () => {
    const { host, send } = createHost();
    filter.catch(new HttpException('Prohibido', 403), host);
    expect(send.mock.calls[0][0]).toMatchObject({ status: 403, detail: 'Prohibido' });
  });

  it('usa el título por defecto para estados no mapeados', () => {
    const { host, send } = createHost();
    filter.catch(new HttpException('Teapot', 418), host);
    expect(send.mock.calls[0][0].title).toBe('Error');
  });

  it('responde 500 genérico y sin detalles internos para errores desconocidos', () => {
    const { host, send } = createHost();
    const internal = new Error('DATABASE_URL=secret-password');
    filter.catch(internal, host);
    const sent = send.mock.calls[0][0];
    expect(sent.status).toBe(500);
    expect(JSON.stringify(sent)).not.toContain('secret-password');
  });

  it('soporta valores no-Error lanzados', () => {
    const { host, send } = createHost();
    filter.catch('boom', host);
    expect(send.mock.calls[0][0].status).toBe(500);
  });
});
