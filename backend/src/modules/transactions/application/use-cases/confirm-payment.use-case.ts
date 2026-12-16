import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync } from 'neverthrow';
import { MetricsService } from '../../../../shared/metrics/metrics.service';
import { validationError, type DomainError } from '../../../../shared/result/domain-error';
import type { GatewayTransactionView } from '../ports/payment-gateway.port';
import { PAYMENT_GATEWAY, type PaymentGatewayPort } from '../ports/payment-gateway.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';
import { ApplyGatewayResultService } from '../services/apply-gateway-result.service';
import type { Transaction } from '../../domain/transaction';

export interface ConfirmPaymentCommand {
  transactionId: string;
  gatewayTransactionId: string | undefined;
}

/**
 * Re-verifica contra la pasarela una transacción ya creada a partir del id de la transacción
 * de la pasarela. Nunca confía en el estado que reporta el navegador: consulta la transacción
 * en la pasarela y delega la aplicación del resultado (verificación de referencia/monto/moneda,
 * stock, entrega y estado) en ApplyGatewayResultService.
 */
@Injectable()
export class ConfirmPaymentUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
    private readonly applyResult: ApplyGatewayResultService,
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
            return this.applyResult.apply(
              transaction,
              gatewayTransaction as GatewayTransactionView,
            );
          });
      },
    );
  }
}
