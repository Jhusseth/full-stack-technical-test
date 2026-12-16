import type { Customer } from '../domain/customer';

export interface CustomerResponse {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
}

export function presentCustomer(customer: Customer): CustomerResponse {
  return {
    id: customer.id,
    email: customer.email,
    fullName: customer.fullName,
    phone: customer.phone,
  };
}
