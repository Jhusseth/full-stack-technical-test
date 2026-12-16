import type { Transaction } from '../../domain/models';
import type { PaymentPort } from '../ports/payment.port';

export class RecoverCheckoutUseCase {
  constructor(private readonly payments: PaymentPort) {}

  execute(transactionId: string): Promise<Transaction> {
    return this.payments.getTransaction(transactionId);
  }
}
