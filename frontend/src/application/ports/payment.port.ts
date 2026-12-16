import type { CreateTransactionInput, Transaction } from '../../domain/models';

export interface PaymentPort {
  createTransaction(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction>;
  /** Envía el token de la tarjeta y las cuotas al backend para que cobre en la pasarela y aplique el resultado. */
  payWithCard(
    transactionId: string,
    cardToken: string,
    installments?: number,
  ): Promise<Transaction>;
  getTransaction(id: string): Promise<Transaction>;
}
