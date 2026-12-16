import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync } from 'neverthrow';
import { normalizeEmail, validateCustomerInput, type CustomerInput } from '../../domain/customer';
import type { DomainError } from '../../../../shared/result/domain-error';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
  type UpsertCustomerResult,
} from '../ports/customer.repository.port';

@Injectable()
export class UpsertCustomerUseCase {
  constructor(@Inject(CUSTOMER_REPOSITORY) private readonly customers: CustomerRepositoryPort) {}

  execute(input: CustomerInput): ResultAsync<UpsertCustomerResult, DomainError> {
    const errors = validateCustomerInput(input);
    if (Object.keys(errors).length > 0) {
      return errAsync({ kind: 'VALIDATION_FAILED', fields: errors });
    }
    const data = {
      email: normalizeEmail(input.email),
      fullName: input.fullName.trim(),
      phone: input.phone?.trim() || null,
    };
    return ResultAsync.fromSafePromise(this.customers.upsertByEmail(data));
  }
}
