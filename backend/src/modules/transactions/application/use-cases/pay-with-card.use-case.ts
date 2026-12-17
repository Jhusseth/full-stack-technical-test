import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync } from 'neverthrow';
import { APP_CONFIG, type AppConfig } from '../../../../shared/config/configuration';
import { MetricsService } from '../../../../shared/metrics/metrics.service';
import { validationError, type DomainError } from '../../../../shared/result/domain-error';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from '../../../customers/application/ports/customer.repository.port';
import { calculateIntegritySignature } from '../../domain/payment-signature';
import type { Transaction } from '../../domain/transaction';
import {
  NonRetryableGatewayError,
  PAYMENT_GATEWAY,
  type PaymentGatewayPort,
} from '../ports/payment-gateway.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';
import { ApplyGatewayResultService } from '../services/apply-gateway-result.service';

export interface PayWithCardCommand {
  transactionId: string;
  /** Token de tarjeta generado en el navegador con la llave pública de la pasarela. */
  cardToken: string;
  /** Número de cuotas (1 a 36). Por defecto 1. */
  installments?: number;
}

/** Los tokens de tarjeta de la pasarela tienen el formato `tok_<ambiente>_<…>`. */
const CARD_TOKEN_PATTERN = /^tok_[A-Za-z0-9_]{4,251}$/;
const MAX_INSTALLMENTS = 36;

/**
 * Paga una transacción PENDING con un token de tarjeta llamando directamente al API de la
 * pasarela. El backend nunca recibe PAN, CVC ni fecha de vencimiento: la tarjeta se validó y
 * tokenizó en el navegador con la llave pública. Aquí se valida el formato del token, se crea
 * la transacción en la pasarela con la llave privada y se aplica el resultado (stock, entrega y
 * estado) con las mismas garantías que la confirmación verificada.
 */
@Injectable()
export class PayWithCardUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(CUSTOMER_REPOSITORY) private readonly customers: CustomerRepositoryPort,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
    private readonly applyResult: ApplyGatewayResultService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly metrics: MetricsService,
  ) {}

  execute(command: PayWithCardCommand): ResultAsync<Transaction, DomainError> {
    const cardToken = command.cardToken?.trim() ?? '';
    if (!CARD_TOKEN_PATTERN.test(cardToken)) {
      return errAsync(
        validationError({
          cardToken: ['El token de la tarjeta no es válido. Vuelve a intentarlo.'],
        }),
      );
    }

    const installments = command.installments ?? 1;
    if (!Number.isInteger(installments) || installments < 1 || installments > MAX_INSTALLMENTS) {
      return errAsync(
        validationError({
          installments: ['El número de cuotas debe ser un entero entre 1 y 36.'],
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

        return ResultAsync.fromSafePromise(this.customers.findById(transaction.customerId)).andThen(
          (customer): ResultAsync<Transaction, DomainError> => {
            if (!customer) {
              return errAsync({ kind: 'CUSTOMER_NOT_FOUND', customerId: transaction.customerId });
            }

            const startedAt = Date.now();
            const signatureIntegrity = calculateIntegritySignature(
              transaction.reference,
              transaction.totalCents,
              transaction.currency,
              this.config.PAYMENT_GATEWAY_INTEGRITY_SECRET,
            );

            return ResultAsync.fromPromise(
              this.gateway.chargeWithToken({
                reference: transaction.reference,
                amountCents: transaction.totalCents,
                currency: transaction.currency,
                signatureIntegrity,
                customer: {
                  email: customer.email,
                  fullName: customer.fullName,
                  phone: customer.phone,
                },
                cardToken,
                installments,
              }),
              (error): DomainError => {
                // Un rechazo 4xx de la pasarela no es indisponibilidad: se propaga el motivo
                // real que reportó la pasarela (p. ej. token de aceptación ya usado).
                if (error instanceof NonRetryableGatewayError) {
                  return {
                    kind: 'GATEWAY_REJECTED',
                    gatewayStatus: error.status,
                    gatewayType: error.gatewayType,
                    reason: error.reason ?? error.message,
                  };
                }
                return { kind: 'GATEWAY_UNAVAILABLE' };
              },
            )
              .mapErr((error): DomainError => {
                this.metrics.incGatewayErrors();
                return error;
              })
              .andThen((gatewayTransaction): ResultAsync<Transaction, DomainError> => {
                this.metrics.observeGatewayDuration((Date.now() - startedAt) / 1000);
                return this.applyResult.apply(transaction, gatewayTransaction);
              });
          },
        );
      },
    );
  }
}
