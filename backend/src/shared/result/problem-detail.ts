import type { DomainError } from './domain-error';

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  errors?: Record<string, string[]>;
}

const ERROR_BASE = 'https://errors.checkout-platform.local';

/**
 * Traduce un DomainError a ProblemDetail (RFC 9457).
 * El `never` garantiza en compilación que todas las variantes están cubiertas.
 */
export function domainErrorToProblem(error: DomainError, instance?: string): ProblemDetail {
  const base = instance ? { instance } : {};
  switch (error.kind) {
    case 'PRODUCT_NOT_FOUND':
      return {
        type: `${ERROR_BASE}/product-not-found`,
        title: 'Producto no encontrado',
        status: 404,
        detail: `No existe el producto ${error.productId}.`,
        ...base,
      };
    case 'OUT_OF_STOCK':
      return {
        type: `${ERROR_BASE}/out-of-stock`,
        title: 'Stock insuficiente',
        status: 409,
        detail: `Solicitaste ${error.requested} unidades y solo hay ${error.available}.`,
        ...base,
        errors: { quantity: [`Disponible: ${error.available}`] },
      };
    case 'TRANSACTION_NOT_FOUND':
      return {
        type: `${ERROR_BASE}/transaction-not-found`,
        title: 'Transacción no encontrada',
        status: 404,
        detail: `No existe la transacción ${error.transactionId}.`,
        ...base,
      };
    case 'CUSTOMER_NOT_FOUND':
      return {
        type: `${ERROR_BASE}/customer-not-found`,
        title: 'Cliente no encontrado',
        status: 404,
        detail: `No existe el cliente ${error.customerId}.`,
        ...base,
      };
    case 'ALREADY_PROCESSED':
      return {
        type: `${ERROR_BASE}/already-processed`,
        title: 'Transacción ya procesada',
        status: 409,
        detail: `La transacción ${error.transactionId} ya fue procesada.`,
        ...base,
      };
    case 'IDEMPOTENCY_KEY_REUSED':
      return {
        type: `${ERROR_BASE}/idempotency-key-reused`,
        title: 'Idempotency-Key reutilizada',
        status: 409,
        detail: `La Idempotency-Key ${error.key} ya se usó con un cuerpo distinto.`,
        ...base,
      };
    case 'INVALID_IDEMPOTENCY_KEY':
      return {
        type: `${ERROR_BASE}/invalid-idempotency-key`,
        title: 'Idempotency-Key inválida',
        status: 400,
        detail: 'La cabecera Idempotency-Key es obligatoria y debe tener entre 8 y 64 caracteres.',
        ...base,
      };
    case 'VALIDATION_FAILED':
      return {
        type: `${ERROR_BASE}/validation-failed`,
        title: 'Datos inválidos',
        status: 400,
        detail: 'Uno o más campos no son válidos.',
        ...base,
        errors: error.fields,
      };
    case 'CARD_DECLINED':
      return {
        type: `${ERROR_BASE}/card-declined`,
        title: 'Pago rechazado',
        status: 402,
        detail: error.reason,
        ...base,
      };
    case 'GATEWAY_UNAVAILABLE':
      return {
        type: `${ERROR_BASE}/gateway-unavailable`,
        title: 'Pasarela no disponible',
        status: 502,
        detail: 'No fue posible comunicarse con la pasarela de pagos. Intenta de nuevo.',
        ...base,
      };
    case 'GATEWAY_TRANSACTION_MISMATCH':
      return {
        type: `${ERROR_BASE}/gateway-transaction-mismatch`,
        title: 'Transacción de pasarela no coincide',
        status: 409,
        detail: `La transacción ${error.gatewayTransactionId} de la pasarela no coincide con la referencia, el monto o la moneda de esta compra.`,
        ...base,
      };
    case 'INVALID_WEBHOOK_SIGNATURE':
      return {
        type: `${ERROR_BASE}/invalid-webhook-signature`,
        title: 'Firma de webhook inválida',
        status: 401,
        detail: 'La firma del webhook no es válida.',
        ...base,
      };
    case 'INVALID_TRANSITION':
      return {
        type: `${ERROR_BASE}/invalid-transition`,
        title: 'Transición de estado inválida',
        status: 409,
        detail: `No se puede pasar de ${error.from} a ${error.to}.`,
        ...base,
      };
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
}
