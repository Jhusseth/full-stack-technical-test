import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import type { DomainError } from '../../../../shared/result/domain-error';
import {
  DELIVERY_REPOSITORY,
  type DeliveryRepositoryPort,
  type DeliveryView,
} from '../ports/delivery.repository.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../../../transactions/application/ports/transaction.repository.port';

@Injectable()
export class GetDeliveryUseCase {
  constructor(
    @Inject(DELIVERY_REPOSITORY) private readonly deliveries: DeliveryRepositoryPort,
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
  ) {}

  execute(transactionId: string): ResultAsync<DeliveryView, DomainError> {
    return ResultAsync.fromSafePromise(this.transactions.findById(transactionId)).andThen(
      (transaction) => {
        if (!transaction) {
          return errAsync<DeliveryView, DomainError>({
            kind: 'TRANSACTION_NOT_FOUND',
            transactionId,
          });
        }
        return ResultAsync.fromSafePromise(
          this.deliveries.findByTransactionId(transactionId),
        ).andThen((delivery) =>
          delivery
            ? okAsync<DeliveryView, DomainError>(delivery)
            : errAsync<DeliveryView, DomainError>({
                kind: 'TRANSACTION_NOT_FOUND',
                transactionId,
              }),
        );
      },
    );
  }
}
