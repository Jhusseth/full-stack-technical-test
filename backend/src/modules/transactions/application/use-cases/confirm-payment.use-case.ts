import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import { MetricsService } from '../../../../shared/metrics/metrics.service';
import { validationError, type DomainError } from '../../../../shared/result/domain-error';
import type { GatewayTransactionView } from '../ports/payment-gateway.port';
import { PAYMENT_GATEWAY, type PaymentGatewayPort } from '../ports/payment-gateway.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';
import type { Transaction, TransactionStatus } from '../../domain/transaction';

export interface ConfirmPaymentCommand {
  transactionId: string;
  gatewayTransactionId: string | undefined;
}

const GATEWAY_STATUSES: readonly TransactionStatus[] = ['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'];

/**
 * Confirma un pago hecho en el widget de la pasarela. Nunca confía en el estado que reporta
 * el navegador: consulta la transacción en la pasarela y verifica que referencia, monto y
 * moneda coincidan con nuestra transacción antes de aplicar stock/entrega o el estado final.
 */
@Injectable()
export class ConfirmPaymentUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
    private readonly metrics: MetricsService,
  ) {}

  execute(command: ConfirmPaymentCommand): ResultAsync<Transaction, DomainError> {
    const gatewayTransactionId = command.gatewayTransactionId?.trim() ?? '';
    if (gatewayTransactionId.length < 3 || gatewayTransactionId.length > 64) {
      return errAsync(
        validationError({
          gatewayTransactionId: ['El identificador de la transacción de la pasarela no es válido.'],
        }),
      );
    }

    return ResultAsync.fromSafePromise(this.transactions.findById(command.transactionId)).andThen(
      (transaction): ResultAsync<Transaction, DomainError> => {
        if (!transaction) {
          return errAsync({ kind: 'TRANSACTION_NOT_FOUND', transactionId: command.transactionId });
        }
        if (!transaction.isPayable()) {
          return errAsync({ kind: 'ALREADY_PROCESSED', transactionId: transaction.id });
        }

        const startedAt = Date.now();
        return ResultAsync.fromPromise(
          this.gateway.getTransaction(gatewayTransactionId),
          (): DomainError => ({ kind: 'GATEWAY_UNAVAILABLE' }),
        )
          .mapErr((error): DomainError => {
            this.metrics.incGatewayErrors();
            return error;
          })
          .andThen((gatewayTransaction): ResultAsync<Transaction, DomainError> => {
            this.metrics.observeGatewayDuration((Date.now() - startedAt) / 1000);
            return this.applyGatewayResult(transaction, gatewayTransaction);
          });
      },
    );
  }

  private applyGatewayResult(
    transaction: Transaction,
    gatewayTransaction: GatewayTransactionView,
  ): ResultAsync<Transaction, DomainError> {
    const matches =
      gatewayTransaction.reference === transaction.reference &&
      gatewayTransaction.amountCents === transaction.totalCents &&
      (gatewayTransaction.currency === null ||
        gatewayTransaction.currency === transaction.currency);
    if (!matches) {
      return errAsync({
        kind: 'GATEWAY_TRANSACTION_MISMATCH',
        gatewayTransactionId: gatewayTransaction.id,
      });
    }

    const status = gatewayTransaction.status.toUpperCase() as TransactionStatus;
    if (!GATEWAY_STATUSES.includes(status)) {
      // PENDING u otro estado no terminal: se deja igual y se concilia por webhook/consulta.
      return okAsync(transaction);
    }

    if (status === 'APPROVED') {
      return ResultAsync.fromSafePromise(
        this.transactions.completeApprovedPayment({
          transactionId: transaction.id,
          items: transaction.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
          })),
          gatewayTransactionId: gatewayTransaction.id,
        }),
      ).andThen((completion): ResultAsync<Transaction, DomainError> => {
        if (completion.outcome === 'APPROVED') {
          this.metrics.recordPayment('APPROVED');
          return okAsync(completion.transaction);
        }
        // Aprobado en la pasarela pero sin stock: compensar con anulación.
        this.metrics.incStockConflicts();
        this.metrics.recordPayment('VOIDED');
        return ResultAsync.fromPromise(
          this.gateway.void(gatewayTransaction.id, transaction.reference),
          (): DomainError => ({ kind: 'GATEWAY_UNAVAILABLE' }),
        )
          .orElse(() => {
            this.metrics.incGatewayErrors();
            return okAsync(undefined);
          })
          .andThen(() =>
            ResultAsync.fromSafePromise(
              this.transactions.updateStatus(transaction.id, 'VOIDED', {
                gatewayTransactionId: gatewayTransaction.id,
                failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
              }),
            ),
          );
      });
    }

    this.metrics.recordPayment(status);
    if (status === 'DECLINED') {
      this.metrics.incGatewayErrors();
    }
    return ResultAsync.fromSafePromise(
      this.transactions.updateStatus(transaction.id, status, {
        gatewayTransactionId: gatewayTransaction.id,
        failureReason:
          gatewayTransaction.statusMessage ??
          (status === 'DECLINED'
            ? 'Pago rechazado por la pasarela'
            : 'Error reportado por la pasarela'),
      }),
    );
  }
}
