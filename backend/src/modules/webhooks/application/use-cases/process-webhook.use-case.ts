import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import { z } from 'zod';
import type { DomainError } from '../../../../shared/result/domain-error';
import {
  PAYMENT_GATEWAY,
  type PaymentGatewayPort,
  type WebhookSignatureHeaders,
} from '../../../transactions/application/ports/payment-gateway.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../../../transactions/application/ports/transaction.repository.port';
import { transition, type TransactionStatus } from '../../../transactions/domain/transaction';

const HANDLED_STATUSES = ['APPROVED', 'DECLINED', 'VOIDED', 'ERROR'] as const;
type HandledStatus = (typeof HANDLED_STATUSES)[number];

function isHandledStatus(status: string): status is HandledStatus {
  return (HANDLED_STATUSES as readonly string[]).includes(status);
}

/** Evento de la pasarela: `data.transaction` contiene el id, la referencia y el estado. */
const webhookSchema = z.object({
  event: z.string().min(1),
  data: z.object({
    transaction: z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      reference: z.string().optional(),
      status: z.string().min(1),
    }),
  }),
});

export interface WebhookInput {
  rawBody: string;
  headers: WebhookSignatureHeaders;
}

export interface WebhookOutcome {
  received: true;
  updated: boolean;
}

@Injectable()
export class ProcessWebhookUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
  ) {}

  execute(input: WebhookInput): ResultAsync<WebhookOutcome, DomainError> {
    if (!this.gateway.verifyWebhookSignature(input.headers)) {
      return errAsync({ kind: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    let json: unknown;
    try {
      json = JSON.parse(input.rawBody);
    } catch {
      return errAsync({
        kind: 'VALIDATION_FAILED',
        fields: { body: ['El cuerpo del webhook no es JSON válido.'] },
      });
    }

    const parsed = webhookSchema.safeParse(json);
    if (!parsed.success) {
      return errAsync({
        kind: 'VALIDATION_FAILED',
        fields: {
          body: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
        },
      });
    }

    const { id, reference, status: rawStatus } = parsed.data.data.transaction;
    if (!isHandledStatus(rawStatus)) {
      // Eventos con estados no terminales (p. ej. PENDING) se confirman sin cambios.
      return okAsync({ received: true, updated: false });
    }
    const status: HandledStatus = rawStatus;

    return ResultAsync.fromSafePromise(this.findTransaction(id, reference)).andThen(
      (transaction): ResultAsync<WebhookOutcome, DomainError> => {
        if (!transaction || transaction.status === status) {
          return okAsync({ received: true, updated: false });
        }
        if (transition(transaction.status, status).isErr()) {
          return okAsync({ received: true, updated: false });
        }

        if (status === 'APPROVED') {
          return ResultAsync.fromSafePromise(
            this.transactions.completeApprovedPayment({
              transactionId: transaction.id,
              items: transaction.items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
              })),
              gatewayTransactionId: id,
            }),
          ).andThen((completion): ResultAsync<WebhookOutcome, DomainError> => {
            if (completion.outcome === 'APPROVED') {
              return okAsync({ received: true, updated: true });
            }
            // Aprobado en la pasarela pero sin stock: compensar.
            return ResultAsync.fromPromise(
              this.gateway.void(id, transaction.reference),
              (): DomainError => ({ kind: 'GATEWAY_UNAVAILABLE' }),
            )
              .orElse(() => okAsync(undefined))
              .andThen(() =>
                ResultAsync.fromSafePromise(
                  this.transactions.updateStatus(transaction.id, 'VOIDED', {
                    gatewayTransactionId: id,
                    failureReason: 'OUT_OF_STOCK_AFTER_PAYMENT',
                  }),
                ).map(() => ({ received: true as const, updated: true })),
              );
          });
        }

        const patch =
          status === 'ERROR' || status === 'VOIDED' ? { gatewayTransactionId: id } : undefined;
        return ResultAsync.fromSafePromise(
          this.transactions.updateStatus(transaction.id, status as TransactionStatus, patch),
        ).map(() => ({ received: true as const, updated: true }));
      },
    );
  }

  private async findTransaction(id: string, reference?: string) {
    if (reference) {
      const byReference = await this.transactions.findByReference(reference);
      if (byReference) {
        return byReference;
      }
    }
    return this.transactions.findByGatewayTransactionId(id);
  }
}
