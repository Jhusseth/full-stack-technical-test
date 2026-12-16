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

  confirmPayment(transactionId: string, gatewayTransactionId: string): Promise<Transaction> {
    return apiRequest<Transaction>(`/transactions/${encodeURIComponent(transactionId)}/confirm`, {
      method: 'POST',
      body: { gatewayTransactionId },
    });
  }

  getTransaction(id: string): Promise<Transaction> {
    return apiRequest<Transaction>(`/transactions/${encodeURIComponent(id)}`);
  }
}
