import type { Customer } from '../../domain/customer';

export const CUSTOMER_REPOSITORY = Symbol('CUSTOMER_REPOSITORY');

export interface UpsertCustomerData {
  email: string;
  fullName: string;
  phone: string | null;
}

export interface UpsertCustomerResult {
  customer: Customer;
  created: boolean;
}

export interface CustomerRepositoryPort {
  findById(id: string): Promise<Customer | null>;
  findByEmail(email: string): Promise<Customer | null>;
  upsertByEmail(data: UpsertCustomerData): Promise<UpsertCustomerResult>;
}
