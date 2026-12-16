import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import { MetricsService } from '../../../../shared/metrics/metrics.service';
import type { DomainError } from '../../../../shared/result/domain-error';
import type { Transaction, TransactionStatus } from '../../domain/transaction';
import type { GatewayTransactionView } from '../ports/payment-gateway.port';
import { PAYMENT_GATEWAY, type PaymentGatewayPort } from '../ports/payment-gateway.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';

const GATEWAY_STATUSES: readonly TransactionStatus[] = ['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'];

/**
 * Aplica el resultado de una transacción de la pasarela a nuestra transacción:
 * verifica referencia/monto/moneda, descuenta stock de forma atómica al aprobar, asigna la
 * entrega, compensa con anulación si no hay stock y actualiza el estado final.
 * Lo comparten el pago directo con tarjeta, la confirmación y la conciliación.
 */
@Injectable()
export class ApplyGatewayResultService {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
    private readonly metrics: MetricsService,
  ) {}

  apply(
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

    const cardData = {
      ...(gatewayTransaction.cardBrand !== undefined
        ? { cardBrand: gatewayTransaction.cardBrand }
        : {}),
      ...(gatewayTransaction.cardLast4 !== undefined
        ? { cardLast4: gatewayTransaction.cardLast4 }
        : {}),
    };

    if (status === 'APPROVED') {
      return ResultAsync.fromSafePromise(
        this.transactions.completeApprovedPayment({
          transactionId: transaction.id,
          items: transaction.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
          })),
          gatewayTransactionId: gatewayTransaction.id,
          ...cardData,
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
                ...cardData,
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
        ...cardData,
        failureReason:
          gatewayTransaction.statusMessage ??
          (status === 'DECLINED'
            ? 'Pago rechazado por la pasarela'
            : 'Error reportado por la pasarela'),
      }),
    );
  }
}
