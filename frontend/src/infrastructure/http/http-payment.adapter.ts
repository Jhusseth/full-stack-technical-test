import type { PaymentPort } from '../../application/ports/payment.port';
import type { CreateTransactionInput, Transaction } from '../../domain/models';
import { apiRequest } from './api-client';

export class HttpPaymentAdapter implements PaymentPort {
  createTransaction(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction> {
    return apiRequest<Transaction>('/transactions', {
      method: 'POST',
      body: input,
      idempotencyKey,
    });
  }

  payWithCard(transactionId: string, cardToken: string): Promise<Transaction> {
    return apiRequest<Transaction>(`/transactions/${encodeURIComponent(transactionId)}/pay`, {
      method: 'POST',
      body: { cardToken },
    });
  }

  getTransaction(id: string): Promise<Transaction> {
    return apiRequest<Transaction>(`/transactions/${encodeURIComponent(id)}`);
  }
}
