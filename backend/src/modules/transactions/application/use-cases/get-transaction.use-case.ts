import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import type { DomainError } from '../../../../shared/result/domain-error';
import type { Transaction } from '../../domain/transaction';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepositoryPort,
} from '../ports/transaction.repository.port';

@Injectable()
export class GetTransactionUseCase {
  constructor(
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepositoryPort,
  ) {}

  execute(transactionId: string): ResultAsync<Transaction, DomainError> {
    return ResultAsync.fromSafePromise(this.transactions.findById(transactionId)).andThen(
      (transaction) =>
        transaction
          ? okAsync<Transaction, DomainError>(transaction)
          : errAsync<Transaction, DomainError>({
              kind: 'TRANSACTION_NOT_FOUND',
              transactionId,
            }),
    );
  }
}
