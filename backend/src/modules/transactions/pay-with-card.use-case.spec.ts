import { aCustomer, aTransaction } from '../../../test/factories';
import { loadConfig } from '../../shared/config/configuration';
import { MetricsService } from '../../shared/metrics/metrics.service';
import type { CustomerRepositoryPort } from '../customers/application/ports/customer.repository.port';
import {
  NonRetryableGatewayError,
  type ChargeCardTokenCommand,
  type GatewayTransactionView,
  type PaymentGatewayPort,
} from './application/ports/payment-gateway.port';
import type { TransactionRepositoryPort } from './application/ports/transaction.repository.port';
import { ApplyGatewayResultService } from './application/services/apply-gateway-result.service';
import { PayWithCardUseCase } from './application/use-cases/pay-with-card.use-case';
import type { Transaction, TransactionStatus } from './domain/transaction';

const TRANSACTION_ID = '33333333-3333-4333-8333-333333333333';
const VALID_TOKEN = 'tok_stagtest_5113_1234567890abcdef';

function gatewayView(overrides: Partial<GatewayTransactionView> = {}): GatewayTransactionView {
  return {
    id: 'gw-1',
    status: 'APPROVED',
    reference: 'CHK-20261215-000001',
    amountCents: 1_820_000,
    currency: 'COP',
    statusMessage: null,
    cardBrand: 'VISA',
    cardLast4: '4242',
    ...overrides,
  };
}

function setup(
  options: {
    transaction?: Transaction | null;
    customer?: ReturnType<typeof aCustomer> | null;
    view?: GatewayTransactionView;
    chargeWithToken?: (command: ChargeCardTokenCommand) => Promise<GatewayTransactionView>;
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
        transaction: aTransaction({
          status: 'APPROVED',
          gatewayTransactionId: 'gw-1',
          cardBrand: 'VISA',
          cardLast4: '4242',
        }),
      },
    ),
  } as unknown as jest.Mocked<TransactionRepositoryPort>;

  const customers = {
    findById: jest
      .fn()
      .mockResolvedValue(options.customer === undefined ? aCustomer() : options.customer),
    findByEmail: jest.fn(),
    upsertByEmail: jest.fn(),
  } as unknown as jest.Mocked<CustomerRepositoryPort>;

  const chargeWithToken = jest.fn(
    options.chargeWithToken ?? (async () => options.view ?? gatewayView()),
  );
  const gateway = {
    getTransaction: jest.fn(),
    chargeWithToken,
    void: jest.fn(options.voidImpl ?? (async () => undefined)),
    verifyWebhookSignature: jest.fn(),
  } as unknown as jest.Mocked<PaymentGatewayPort>;

  const config = loadConfig({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    ORIGIN_VERIFY_ENABLED: 'false',
    PAYMENT_GATEWAY_BASE_URL: 'https://gateway.test.local/v1',
    PAYMENT_GATEWAY_PUBLIC_KEY: 'pub_test',
    PAYMENT_GATEWAY_PRIVATE_KEY: 'prv_test',
    PAYMENT_GATEWAY_INTEGRITY_SECRET: 'integrity_secret',
    PAYMENT_GATEWAY_EVENTS_SECRET: 'events_secret',
  });

  const metrics = new MetricsService();
  const applyResult = new ApplyGatewayResultService(transactions, gateway, metrics);
  const useCase = new PayWithCardUseCase(
    transactions,
    customers,
    gateway,
    applyResult,
    config,
    metrics,
  );
  return { useCase, transactions, customers, gateway, metrics, chargeWithToken };
}

describe('PayWithCardUseCase (token de tarjeta)', () => {
  it.each([
    [undefined],
    [''],
    ['   '],
    ['4242424242424242'],
    ['tok_'],
    ['pk_test_123456'],
    ['tok_con guion'],
    ['tok_' + 'a'.repeat(260)],
  ])(
    'token inválido %p → VALIDATION_FAILED sin consultar la base ni la pasarela',
    async (cardToken) => {
      const { useCase, transactions, gateway } = setup();
      const result = await useCase.execute({
        transactionId: TRANSACTION_ID,
        cardToken: cardToken as string,
      });
      expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
      if (result.isErr() && result.error.kind === 'VALIDATION_FAILED') {
        expect(result.error.fields.cardToken).toBeDefined();
      }
      expect(transactions.findById).not.toHaveBeenCalled();
      expect(gateway.chargeWithToken).not.toHaveBeenCalled();
    },
  );

  it('transacción inexistente → TRANSACTION_NOT_FOUND', async () => {
    const { useCase, gateway } = setup({ transaction: null });
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isErr() && result.error).toEqual({
      kind: 'TRANSACTION_NOT_FOUND',
      transactionId: TRANSACTION_ID,
    });
    expect(gateway.chargeWithToken).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'] as const)(
    'transacción ya procesada (%s) → ALREADY_PROCESSED sin cobrar',
    async (status) => {
      const { useCase, gateway } = setup({ transaction: aTransaction({ status }) });
      const result = await useCase.execute({
        transactionId: TRANSACTION_ID,
        cardToken: VALID_TOKEN,
      });
      expect(result.isErr() && result.error).toEqual({
        kind: 'ALREADY_PROCESSED',
        transactionId: TRANSACTION_ID,
      });
      expect(gateway.chargeWithToken).not.toHaveBeenCalled();
    },
  );

  it('cliente inexistente → CUSTOMER_NOT_FOUND sin cobrar', async () => {
    const { useCase, gateway } = setup({ customer: null });
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isErr() && result.error).toEqual({
      kind: 'CUSTOMER_NOT_FOUND',
      customerId: '22222222-2222-4222-8222-222222222222',
    });
    expect(gateway.chargeWithToken).not.toHaveBeenCalled();
  });

  it('cobra con el token, la firma de integridad del servidor y los datos del cliente', async () => {
    const { useCase, chargeWithToken } = setup();
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isOk() && result.value.status).toBe('APPROVED');
    expect(chargeWithToken).toHaveBeenCalledWith({
      reference: 'CHK-20261215-000001',
      amountCents: 1_820_000,
      currency: 'COP',
      signatureIntegrity: expect.stringMatching(/^[0-9a-f]{64}$/),
      customer: {
        email: 'ana@correo.com',
        fullName: 'Ana Pérez',
        phone: '+573001112233',
      },
      cardToken: VALID_TOKEN,
      installments: 1,
    });
  });

  it('envía a la pasarela el número de cuotas elegido por el usuario', async () => {
    const { useCase, chargeWithToken } = setup();
    const result = await useCase.execute({
      transactionId: TRANSACTION_ID,
      cardToken: VALID_TOKEN,
      installments: 6,
    });
    expect(result.isOk() && result.value.status).toBe('APPROVED');
    expect(chargeWithToken).toHaveBeenCalledWith(
      expect.objectContaining({ cardToken: VALID_TOKEN, installments: 6 }),
    );
  });

  it.each([0, -1, 37, 2.5, Number.NaN])(
    'cuotas inválidas %p → VALIDATION_FAILED sin consultar la base ni la pasarela',
    async (installments) => {
      const { useCase, transactions, gateway } = setup();
      const result = await useCase.execute({
        transactionId: TRANSACTION_ID,
        cardToken: VALID_TOKEN,
        installments,
      });
      expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
      if (result.isErr() && result.error.kind === 'VALIDATION_FAILED') {
        expect(result.error.fields.installments).toBeDefined();
      }
      expect(transactions.findById).not.toHaveBeenCalled();
      expect(gateway.chargeWithToken).not.toHaveBeenCalled();
    },
  );

  it('APPROVED → aplica stock/entrega con marca y últimos 4 que reporta la pasarela', async () => {
    const { useCase, transactions, metrics } = setup();
    const spy = jest.spyOn(metrics, 'recordPayment');
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isOk() && result.value.status).toBe('APPROVED');
    expect(transactions.completeApprovedPayment).toHaveBeenCalledWith({
      transactionId: TRANSACTION_ID,
      items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 2 }],
      gatewayTransactionId: 'gw-1',
      cardBrand: 'VISA',
      cardLast4: '4242',
    });
    expect(spy).toHaveBeenCalledWith('APPROVED');
  });

  it('rechazo 4xx de la pasarela → GATEWAY_REJECTED con el motivo real y la transacción queda PENDING', async () => {
    const { useCase, transactions, metrics } = setup({
      chargeWithToken: async () => {
        // El adaptador lanza NonRetryableGatewayError con el detalle de la pasarela.
        throw new NonRetryableGatewayError(
          'Pasarela rechazó la petición (HTTP 422 INPUT_VALIDATION_ERROR): acceptance_token: El token de aceptación ya fue usado',
          422,
          'INPUT_VALIDATION_ERROR',
          'acceptance_token: El token de aceptación ya fue usado',
        );
      },
    });
    const spy = jest.spyOn(metrics, 'incGatewayErrors');
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isErr() && result.error).toEqual({
      kind: 'GATEWAY_REJECTED',
      gatewayStatus: 422,
      gatewayType: 'INPUT_VALIDATION_ERROR',
      reason: 'acceptance_token: El token de aceptación ya fue usado',
    });
    expect(transactions.updateStatus).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalled();
  });

  it('pasarela caída → GATEWAY_UNAVAILABLE y la transacción queda PENDING', async () => {
    const { useCase, transactions, metrics } = setup({
      chargeWithToken: async () => {
        throw new Error('timeout');
      },
    });
    const spy = jest.spyOn(metrics, 'incGatewayErrors');
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isErr() && result.error).toEqual({ kind: 'GATEWAY_UNAVAILABLE' });
    expect(transactions.updateStatus).not.toHaveBeenCalled();
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalled();
  });

  it.each([
    ['referencia distinta', { reference: 'CHK-OTRA' }],
    ['monto distinto', { amountCents: 1_819_999 }],
    ['moneda distinta', { currency: 'USD' }],
  ])(
    'respuesta de pasarela inconsistente: %s → GATEWAY_TRANSACTION_MISMATCH',
    async (_name, overrides) => {
      const { useCase, transactions } = setup({ view: gatewayView(overrides) });
      const result = await useCase.execute({
        transactionId: TRANSACTION_ID,
        cardToken: VALID_TOKEN,
      });
      expect(result.isErr() && result.error).toEqual({
        kind: 'GATEWAY_TRANSACTION_MISMATCH',
        gatewayTransactionId: 'gw-1',
      });
      expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
      expect(transactions.updateStatus).not.toHaveBeenCalled();
    },
  );

  it('DECLINED → estado DECLINED con el mensaje de la pasarela, sin tocar stock', async () => {
    const { useCase, transactions } = setup({
      view: gatewayView({ status: 'DECLINED', statusMessage: 'Fondos insuficientes' }),
    });
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isOk() && result.value.status).toBe('DECLINED');
    expect(transactions.updateStatus).toHaveBeenCalledWith(TRANSACTION_ID, 'DECLINED', {
      gatewayTransactionId: 'gw-1',
      cardBrand: 'VISA',
      cardLast4: '4242',
      failureReason: 'Fondos insuficientes',
    });
    expect(transactions.completeApprovedPayment).not.toHaveBeenCalled();
  });

  it('aprobado pero sin stock → anula en pasarela y queda VOIDED', async () => {
    const { useCase, transactions, gateway } = setup({
      completion: { outcome: 'OUT_OF_STOCK' },
    });
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isOk() && result.value.status).toBe('VOIDED');
    expect(gateway.void).toHaveBeenCalledWith('gw-1', 'CHK-20261215-000001');
    expect(transactions.updateStatus).toHaveBeenCalledWith(TRANSACTION_ID, 'VOIDED', {
      gatewayTransactionId: 'gw-1',
      cardBrand: 'VISA',
      cardLast4: '4242',
      failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
    });
  });

  it('PENDING en la pasarela deja la transacción como está (se concilia por webhook)', async () => {
    const tx = aTransaction();
    const { useCase, transactions } = setup({
      transaction: tx,
      view: gatewayView({ status: 'PENDING' }),
    });
    const result = await useCase.execute({ transactionId: TRANSACTION_ID, cardToken: VALID_TOKEN });
    expect(result.isOk() && result.value).toBe(tx);
    expect(transactions.updateStatus).not.toHaveBeenCalled();
  });
});
