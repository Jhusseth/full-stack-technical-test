import type { CreateTransactionInput, Transaction } from '../../domain/models';
import type { PaymentPort } from '../ports/payment.port';

export class StartCheckoutUseCase {
  constructor(private readonly payments: PaymentPort) {}

  execute(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction> {
    return this.payments.createTransaction(input, idempotencyKey);
  }
}
