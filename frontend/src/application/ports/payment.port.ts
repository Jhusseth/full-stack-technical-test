import type { CreateTransactionInput, Transaction } from '../../domain/models';

export interface PaymentPort {
  createTransaction(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction>;
  /** Pide al backend que verifique en la pasarela el pago hecho en el widget y aplique el resultado. */
  confirmPayment(transactionId: string, gatewayTransactionId: string): Promise<Transaction>;
  getTransaction(id: string): Promise<Transaction>;
}
