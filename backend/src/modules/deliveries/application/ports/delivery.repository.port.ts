import type { DeliveryStatus } from '../../../transactions/domain/transaction';

export const DELIVERY_REPOSITORY = Symbol('DELIVERY_REPOSITORY');

export interface DeliveryView {
  id: string;
  transactionId: string;
  addressLine: string;
  city: string;
  department: string;
  postalCode: string | null;
  notes: string | null;
  status: DeliveryStatus;
}

export interface DeliveryRepositoryPort {
  findByTransactionId(transactionId: string): Promise<DeliveryView | null>;
}
