import { aTransaction } from '../../../test/factories';
import { MetricsService } from '../../shared/metrics/metrics.service';
import type {
  GatewayTransactionView,
  PaymentGatewayPort,
} from './application/ports/payment-gateway.port';
import type { TransactionRepositoryPort } from './application/ports/transaction.repository.port';
import { ApplyGatewayResultService } from './application/services/apply-gateway-result.service';
import { ConfirmPaymentUseCase } from './application/use-cases/confirm-payment.use-case';
import type { Transaction, TransactionStatus } from './domain/transaction';

const baseCommand = {
  transactionId: '33333333-3333-4333-8333-333333333333',
  gatewayTransactionId: 'gw-1',
};

function gatewayView(overrides: Partial<GatewayTransactionView> = {}): GatewayTransactionView {
  return {
    id: 'gw-1',
    status: 'APPROVED',
    reference: 'CHK-20261215-000001',
    amountCents: 1_820_000,
    currency: 'COP',
    statusMessage: null,
    ...overrides,
  };
}

function setup(
  options: {
    transaction?: Transaction | null;
    view?: GatewayTransactionView;
    getTransaction?: () => Promise<GatewayTransactionView>;
    completion?: { outcome: 'APPROVED'; transaction: Transaction } | { outcome: 'OUT_OF_STOCK' };
    voidImpl?: () => Promise<void>;
  } = {},
) {
  const transaction = options.transaction === undefined ? aTransaction() : options.transaction;
  const transactions = {
    findById: jest.fn().mockResolvedValue(transaction),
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
    getTransaction: jest.fn(options.getTransaction ?? (async () => options.view ?? gatewayView())),
    chargeWithToken: jest.fn(),
    void: jest.fn(options.voidImpl ?? (async () => undefined)),
    verifyWebhookSignature: jest.fn(),
  } as unknown as jest.Mocked<PaymentGatewayPort>;

  const metrics = new MetricsService();
  const applyResult = new ApplyGatewayResultService(transactions, gateway, metrics);
  const useCase = new ConfirmPaymentUseCase(transactions, gateway, applyResult, metrics);
  return { useCase, transactions, gateway, metrics };
}

describe('ConfirmPaymentUseCase', () => {
  it.each([[undefined], [''], ['ab'], ['x'.repeat(65)]])(
    'gatewayTransactionId inválido %p → VALIDATION_FAILED sin consultar la base',
    async (gatewayTransactionId) => {
      const { useCase, transactions } = setup();
      const result = await useCase.execute({ ...baseCommand, gatewayTransactionId });
      expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
      expect(transactions.findById).not.toHaveBeenCalled();
    },
  );

  it('transacción inexistente → TRANSACTION_NOT_FOUND', async () => {
    const { useCase, gateway } = setup({ transaction: null });
    const result = await useCase.execute(baseCommand);
    expect(result.isErr() && result.error).toEqual({
      kind: 'TRANSACTION_NOT_FOUND',
      transactionId: baseCommand.transactionId,
    });
    expect(gateway.getTransaction).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'] as const)(
    'transacción ya procesada (%s) → ALREADY_PROCESSED sin consultar la pasarela',
    async (status) => {
      const { useCase, gateway } = setup({ transaction: aTransaction({ status }) });
      const result = await useCase.execute(baseCommand);
      expect(result.isErr() && result.error).toEqual({
        kind: 'ALREADY_PROCESSED',
        transactionId: baseCommand.transactionId,
      });
      expect(gateway.getTransaction).not.toHaveBeenCalled();
    },
  );

  it('pasarela caída → GATEWAY_UNAVAILABLE y la transacción queda PENDING', async () => {
    const { useCase, transactions, metrics } = setup({
      getTransaction: async () => {
        throw new Error('timeout');
      },
    });
    const spy = jest.spyOn(metrics, 'incGatewayErrors');
    const result = await useCase.execute(baseCommand);
    expect(result.isErr() && result.error).toEqual({ kind: 'GATEWAY_UNAVAILABLE' });
    expect(transactions.updateStatus).not.toHaveBeenCalled();
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalled();
  });

  it.each([
    ['referencia distinta', { reference: 'CHK-OTRA' }],
    ['monto distinto', { amountCents: 1_819_999 }],
    ['moneda distinta', { currency: 'USD' }],
    ['referencia ausente', { reference: null }],
  ])('no confía en el cliente: %s → GATEWAY_TRANSACTION_MISMATCH', async (_name, overrides) => {
    const { useCase, transactions, gateway } = setup({ view: gatewayView(overrides) });
    const result = await useCase.execute(baseCommand);
    expect(result.isErr() && result.error).toEqual({
      kind: 'GATEWAY_TRANSACTION_MISMATCH',
      gatewayTransactionId: 'gw-1',
    });
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
    expect(transactions.updateStatus).not.toHaveBeenCalled();
    expect(gateway.void).not.toHaveBeenCalled();
  });

  it('acepta currency ausente/null de la pasarela si referencia y monto coinciden', async () => {
    const { useCase, transactions } = setup({ view: gatewayView({ currency: null }) });
    const result = await useCase.execute(baseCommand);
    expect(result.isOk() && result.value.status).toBe('APPROVED');
    expect(transactions.completeApprovedPayment).toHaveBeenCalled();
  });

  it('APPROVED → descuenta stock de todas las líneas y asigna la transacción de la pasarela', async () => {
    const { useCase, transactions, metrics } = setup();
    const spy = jest.spyOn(metrics, 'recordPayment');
    const result = await useCase.execute(baseCommand);
    expect(result.isOk() && result.value.status).toBe('APPROVED');
    expect(transactions.completeApprovedPayment).toHaveBeenCalledWith({
      transactionId: baseCommand.transactionId,
      items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 2 }],
      gatewayTransactionId: 'gw-1',
    });
    expect(spy).toHaveBeenCalledWith('APPROVED');
  });

  it('normaliza a mayúsculas el estado de la pasarela (aprobado en minúsculas)', async () => {
    const { useCase, transactions } = setup({ view: gatewayView({ status: 'approved' }) });
    const result = await useCase.execute(baseCommand);
    expect(result.isOk()).toBe(true);
    expect(transactions.completeApprovedPayment).toHaveBeenCalled();
  });

  it('aprobado pero sin stock → anula en pasarela y queda VOIDED', async () => {
    const { useCase, transactions, gateway, metrics } = setup({
      completion: { outcome: 'OUT_OF_STOCK' },
    });
    const spy = jest.spyOn(metrics, 'incStockConflicts');
    const result = await useCase.execute(baseCommand);
    expect(result.isOk() && result.value.status).toBe('VOIDED');
    expect(gateway.void).toHaveBeenCalledWith('gw-1', 'CHK-20261215-000001');
    expect(transactions.updateStatus).toHaveBeenCalledWith(baseCommand.transactionId, 'VOIDED', {
      gatewayTransactionId: 'gw-1',
      failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
    });
    expect(spy).toHaveBeenCalled();
  });

  it('si la anulación falla, igual deja VOIDED y registra el error de pasarela', async () => {
    const { useCase, transactions, metrics } = setup({
      completion: { outcome: 'OUT_OF_STOCK' },
      voidImpl: async () => {
        throw new Error('void failed');
      },
    });
    const spy = jest.spyOn(metrics, 'incGatewayErrors');
    const result = await useCase.execute(baseCommand);
    expect(result.isOk() && result.value.status).toBe('VOIDED');
    expect(transactions.updateStatus).toHaveBeenCalledWith(
      baseCommand.transactionId,
      'VOIDED',
      expect.objectContaining({ failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT' }),
    );
    expect(spy).toHaveBeenCalled();
  });

  it('DECLINED → estado DECLINED con mensaje de la pasarela (o mensaje por defecto)', async () => {
    const withMessage = setup({
      view: gatewayView({ status: 'DECLINED', statusMessage: 'Fondos insuficientes' }),
    });
    const r1 = await withMessage.useCase.execute(baseCommand);
    expect(r1.isOk() && r1.value.status).toBe('DECLINED');
    expect(withMessage.transactions.updateStatus).toHaveBeenCalledWith(
      baseCommand.transactionId,
      'DECLINED',
      { gatewayTransactionId: 'gw-1', failureReason: 'Fondos insuficientes' },
    );

    const withoutMessage = setup({ view: gatewayView({ status: 'DECLINED' }) });
    await withoutMessage.useCase.execute(baseCommand);
    expect(withoutMessage.transactions.updateStatus).toHaveBeenCalledWith(
      baseCommand.transactionId,
      'DECLINED',
      { gatewayTransactionId: 'gw-1', failureReason: 'Pago rechazado por la pasarela' },
    );
    expect(withoutMessage.transactions.completeApprovedPayment).not.toHaveBeenCalled();
  });

  it.each(['ERROR', 'VOIDED'] as const)(
    '%s → actualiza el estado con gatewayTransactionId y motivo por defecto',
    async (status) => {
      const { useCase, transactions } = setup({ view: gatewayView({ status }) });
      const result = await useCase.execute(baseCommand);
      expect(result.isOk() && result.value.status).toBe(status);
      expect(transactions.updateStatus).toHaveBeenCalledWith(baseCommand.transactionId, status, {
        gatewayTransactionId: 'gw-1',
        failureReason: 'Error reportado por la pasarela',
      });
    },
  );

  it('PENDING u otro estado no terminal deja la transacción como está (se concilia por webhook)', async () => {
    const tx = aTransaction();
    const { useCase, transactions } = setup({
      transaction: tx,
      view: gatewayView({ status: 'PENDING' }),
    });
    const result = await useCase.execute(baseCommand);
    expect(result.isOk() && result.value).toBe(tx);
    expect(transactions.updateStatus).not.toHaveBeenCalled();
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
  });
});
