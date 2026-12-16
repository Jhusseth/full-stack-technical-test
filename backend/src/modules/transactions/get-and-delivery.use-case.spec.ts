import { aTransaction } from '../../../test/factories';
import type {
  DeliveryRepositoryPort,
  DeliveryView,
} from '../deliveries/application/ports/delivery.repository.port';
import { GetDeliveryUseCase } from '../deliveries/application/use-cases/get-delivery.use-case';
import type { TransactionRepositoryPort } from './application/ports/transaction.repository.port';
import { GetTransactionUseCase } from './application/use-cases/get-transaction.use-case';

const delivery: DeliveryView = {
  id: '44444444-4444-4444-8444-444444444444',
  transactionId: '33333333-3333-4333-8333-333333333333',
  addressLine: 'Cra 7 # 45-10',
  city: 'Bogotá',
  department: 'Cundinamarca',
  postalCode: '110111',
  notes: null,
  status: 'PENDING_ASSIGNMENT',
};

describe('GetTransactionUseCase', () => {
  it('devuelve la transacción si existe', async () => {
    const repo = {
      findById: jest.fn().mockResolvedValue(aTransaction()),
    } as unknown as TransactionRepositoryPort;
    const result = await new GetTransactionUseCase(repo).execute(delivery.transactionId);
    expect(result.isOk() && result.value.id).toBe(delivery.transactionId);
  });

  it('devuelve TRANSACTION_NOT_FOUND si no existe', async () => {
    const repo = {
      findById: jest.fn().mockResolvedValue(null),
    } as unknown as TransactionRepositoryPort;
    const result = await new GetTransactionUseCase(repo).execute('no-existe');
    expect(result.isErr() && result.error).toEqual({
      kind: 'TRANSACTION_NOT_FOUND',
      transactionId: 'no-existe',
    });
  });
});

describe('GetDeliveryUseCase', () => {
  function build(options: { transaction?: unknown; delivery?: DeliveryView | null } = {}) {
    const transactions = {
      findById: jest
        .fn()
        .mockResolvedValue(
          options.transaction === undefined ? aTransaction() : options.transaction,
        ),
    } as unknown as TransactionRepositoryPort;
    const deliveries = {
      findByTransactionId: jest
        .fn()
        .mockResolvedValue(options.delivery === undefined ? delivery : options.delivery),
    } as unknown as DeliveryRepositoryPort;
    return new GetDeliveryUseCase(deliveries, transactions);
  }

  it('devuelve la entrega de la transacción', async () => {
    const result = await build().execute(delivery.transactionId);
    expect(result.isOk() && result.value).toEqual(delivery);
  });

  it('transacción inexistente → TRANSACTION_NOT_FOUND', async () => {
    const result = await build({ transaction: null }).execute('x');
    expect(result.isErr() && result.error.kind).toBe('TRANSACTION_NOT_FOUND');
  });

  it('transacción sin entrega → TRANSACTION_NOT_FOUND', async () => {
    const result = await build({ delivery: null }).execute(delivery.transactionId);
    expect(result.isErr() && result.error.kind).toBe('TRANSACTION_NOT_FOUND');
  });
});
