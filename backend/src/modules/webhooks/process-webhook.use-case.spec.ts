import { aTransaction } from '../../../test/factories';
import type {
  PaymentGatewayPort,
  WebhookSignatureHeaders,
} from '../transactions/application/ports/payment-gateway.port';
import type { TransactionRepositoryPort } from '../transactions/application/ports/transaction.repository.port';
import type { Transaction, TransactionStatus } from '../transactions/domain/transaction';
import { ProcessWebhookUseCase } from './application/use-cases/process-webhook.use-case';

const VALID_HEADERS: WebhookSignatureHeaders = {
  eventId: 'evt-1',
  timestamp: '1700000000',
  checksum: 'valid-checksum',
};

function invalidHeaders(overrides: Partial<WebhookSignatureHeaders> = {}): WebhookSignatureHeaders {
  return { ...VALID_HEADERS, checksum: 'bad-checksum', ...overrides };
}

function body(status: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    event: 'transaction.updated',
    data: {
      transaction: { id: 'gw-1', reference: 'CHK-20261215-000001', status, ...extra },
    },
  });
}

function setup(
  options: {
    transaction?: Transaction | null;
    byReference?: Transaction | null;
    completion?: { outcome: 'APPROVED'; transaction: Transaction } | { outcome: 'OUT_OF_STOCK' };
    voidFails?: boolean;
  } = {},
) {
  const transaction = options.transaction === undefined ? aTransaction() : options.transaction;
  const transactions = {
    findByReference: jest.fn().mockResolvedValue(options.byReference ?? null),
    findByGatewayTransactionId: jest.fn().mockResolvedValue(transaction),
    updateStatus: jest
      .fn()
      .mockImplementation(async (_id: string, status: TransactionStatus) =>
        aTransaction({ status }),
      ),
    completeApprovedPayment: jest.fn().mockResolvedValue(
      options.completion ?? {
        outcome: 'APPROVED',
        transaction: aTransaction({ status: 'APPROVED', gatewayTransactionId: 'gw-1' }),
      },
    ),
  } as unknown as jest.Mocked<TransactionRepositoryPort>;

  const gateway = {
    verifyWebhookSignature: jest.fn(
      (headers: WebhookSignatureHeaders) =>
        headers.eventId === VALID_HEADERS.eventId &&
        headers.timestamp === VALID_HEADERS.timestamp &&
        headers.checksum === VALID_HEADERS.checksum,
    ),
    void: jest.fn(
      options.voidFails
        ? async () => {
            throw new Error('void failed');
          }
        : async () => undefined,
    ),
    getTransaction: jest.fn(),
  } as unknown as jest.Mocked<PaymentGatewayPort>;

  return {
    useCase: new ProcessWebhookUseCase(transactions, gateway),
    transactions,
    gateway,
  };
}

describe('ProcessWebhookUseCase', () => {
  it('checksum inválido o cabeceras ausentes → INVALID_WEBHOOK_SIGNATURE', async () => {
    const { useCase, transactions } = setup();
    const cases: WebhookSignatureHeaders[] = [
      invalidHeaders(),
      invalidHeaders({ checksum: undefined }),
      invalidHeaders({ eventId: undefined }),
      invalidHeaders({ timestamp: undefined }),
    ];
    for (const headers of cases) {
      const result = await useCase.execute({ rawBody: body('APPROVED'), headers });
      expect(result.isErr() && result.error).toEqual({ kind: 'INVALID_WEBHOOK_SIGNATURE' });
    }
    expect(transactions.findByReference).not.toHaveBeenCalled();
  });

  it('JSON inválido → VALIDATION_FAILED', async () => {
    const { useCase } = setup();
    const result = await useCase.execute({ rawBody: '{no-json', headers: VALID_HEADERS });
    expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
  });

  it('esquema inválido (sin data.transaction) → VALIDATION_FAILED con detalle', async () => {
    const { useCase } = setup();
    const result = await useCase.execute({
      rawBody: JSON.stringify({ event: 'x', data: { status: 'APPROVED' } }),
      headers: VALID_HEADERS,
    });
    expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
    if (result.isErr() && result.error.kind === 'VALIDATION_FAILED') {
      expect(result.error.fields.body?.length).toBeGreaterThan(0);
    }
  });

  it('estados no terminales (PENDING) se confirman sin actualizar nada', async () => {
    const { useCase, transactions } = setup();
    const result = await useCase.execute({ rawBody: body('PENDING'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value).toEqual({ received: true, updated: false });
    expect(transactions.findByReference).not.toHaveBeenCalled();
  });

  it('transacción desconocida → 200 received sin actualizar', async () => {
    const { useCase } = setup({ transaction: null });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value).toEqual({ received: true, updated: false });
  });

  it('busca primero por reference y luego por gatewayTransactionId', async () => {
    const tx = aTransaction();
    const { useCase, transactions } = setup({ byReference: tx, transaction: null });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value.updated).toBe(true);
    expect(transactions.findByReference).toHaveBeenCalledWith('CHK-20261215-000001');
  });

  it('busca por gatewayTransactionId si no hay reference', async () => {
    const tx = aTransaction({ status: 'ERROR' });
    const { useCase, transactions } = setup({ transaction: tx });
    const raw = JSON.stringify({
      event: 'transaction.updated',
      data: { transaction: { id: 99, status: 'DECLINED' } },
    });
    const result = await useCase.execute({ rawBody: raw, headers: VALID_HEADERS });
    expect(result.isOk() && result.value.updated).toBe(true);
    expect(transactions.findByGatewayTransactionId).toHaveBeenCalledWith('99');
  });

  it('mismo estado → no actualiza', async () => {
    const { useCase, transactions } = setup({ transaction: aTransaction({ status: 'APPROVED' }) });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value).toEqual({ received: true, updated: false });
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
  });

  it('transición no permitida → no actualiza (p. ej. VOIDED → APPROVED)', async () => {
    const { useCase, transactions } = setup({ transaction: aTransaction({ status: 'VOIDED' }) });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value).toEqual({ received: true, updated: false });
    expect(transactions.updateStatus).not.toHaveBeenCalled();
  });

  it('APPROVED sobre PENDING/ERROR concilia y descuenta stock', async () => {
    const { useCase, transactions } = setup({ transaction: aTransaction({ status: 'ERROR' }) });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value).toEqual({ received: true, updated: true });
    expect(transactions.completeApprovedPayment).toHaveBeenCalledWith({
      transactionId: '33333333-3333-4333-8333-333333333333',
      items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 2 }],
      gatewayTransactionId: 'gw-1',
    });
  });

  it('APPROVED sin stock → anula y marca VOIDED', async () => {
    const { useCase, transactions, gateway } = setup({
      transaction: aTransaction({ status: 'ERROR' }),
      completion: { outcome: 'OUT_OF_STOCK' },
    });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value.updated).toBe(true);
    expect(gateway.void).toHaveBeenCalledWith('gw-1', 'CHK-20261215-000001');
    expect(transactions.updateStatus).toHaveBeenCalledWith(
      '33333333-3333-4333-8333-333333333333',
      'VOIDED',
      { gatewayTransactionId: 'gw-1', failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT' },
    );
  });

  it('APPROVED sin stock y fallo en void → igual marca VOIDED', async () => {
    const { useCase, transactions } = setup({
      transaction: aTransaction({ status: 'PENDING' }),
      completion: { outcome: 'OUT_OF_STOCK' },
      voidFails: true,
    });
    const result = await useCase.execute({ rawBody: body('APPROVED'), headers: VALID_HEADERS });
    expect(result.isOk() && result.value.updated).toBe(true);
    expect(transactions.updateStatus).toHaveBeenCalledWith(
      '33333333-3333-4333-8333-333333333333',
      'VOIDED',
      expect.objectContaining({ gatewayTransactionId: 'gw-1' }),
    );
  });

  it.each(['DECLINED', 'ERROR', 'VOIDED'] as const)(
    'evento %s actualiza el estado (con gatewayTransactionId en ERROR/VOIDED)',
    async (status) => {
      const { useCase, transactions } = setup();
      const result = await useCase.execute({ rawBody: body(status), headers: VALID_HEADERS });
      expect(result.isOk() && result.value.updated).toBe(true);
      expect(transactions.updateStatus).toHaveBeenCalledWith(
        '33333333-3333-4333-8333-333333333333',
        status,
        status === 'DECLINED' ? undefined : { gatewayTransactionId: 'gw-1' },
      );
    },
  );
});
