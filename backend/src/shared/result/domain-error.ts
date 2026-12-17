/**
 * Errores de dominio: unión discriminada por `kind`.
 * El mapeador de presentación la traduce a ProblemDetail (RFC 9457) con un switch exhaustivo.
 */
export type DomainError =
  | { kind: 'PRODUCT_NOT_FOUND'; productId: string }
  | { kind: 'OUT_OF_STOCK'; productId: string; requested: number; available: number }
  | { kind: 'TRANSACTION_NOT_FOUND'; transactionId: string }
  | { kind: 'CUSTOMER_NOT_FOUND'; customerId: string }
  | { kind: 'ALREADY_PROCESSED'; transactionId: string }
  | { kind: 'IDEMPOTENCY_KEY_REUSED'; key: string }
  | { kind: 'INVALID_IDEMPOTENCY_KEY' }
  | { kind: 'VALIDATION_FAILED'; fields: Record<string, string[]> }
  | { kind: 'CARD_DECLINED'; reason: string }
  | { kind: 'GATEWAY_UNAVAILABLE' }
  | {
      kind: 'GATEWAY_REJECTED';
      gatewayStatus: number;
      gatewayType: string | null;
      reason: string;
    }
  | { kind: 'GATEWAY_TRANSACTION_MISMATCH'; gatewayTransactionId: string }
  | { kind: 'INVALID_WEBHOOK_SIGNATURE' }
  | { kind: 'INVALID_TRANSITION'; from: string; to: string };

export function validationError(fields: Record<string, string[]>): DomainError {
  return { kind: 'VALIDATION_FAILED', fields };
}
