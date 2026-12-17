import type { DomainError } from './domain-error';

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  errors?: Record<string, string[]>;
}

/**
 * Traduce un DomainError a ProblemDetail (RFC 9457).
 * El `never` garantiza en compilación que todas las variantes están cubiertas.
 */
export function domainErrorToProblem(error: DomainError, instance?: string): ProblemDetail {
  const base = instance ? { instance } : {};
  switch (error.kind) {
    case 'PRODUCT_NOT_FOUND':
      return {
        type: 'about:blank',
        title: 'Producto no encontrado',
        status: 404,
        detail: `No existe el producto ${error.productId}.`,
        ...base,
      };
    case 'OUT_OF_STOCK':
      return {
        type: 'about:blank',
        title: 'Stock insuficiente',
        status: 409,
        detail: `Solicitaste ${error.requested} unidades y solo hay ${error.available}.`,
        ...base,
        errors: { quantity: [`Disponible: ${error.available}`] },
      };
    case 'TRANSACTION_NOT_FOUND':
      return {
        type: 'about:blank',
        title: 'Transacción no encontrada',
        status: 404,
        detail: `No existe la transacción ${error.transactionId}.`,
        ...base,
      };
    case 'CUSTOMER_NOT_FOUND':
      return {
        type: 'about:blank',
        title: 'Cliente no encontrado',
        status: 404,
        detail: `No existe el cliente ${error.customerId}.`,
        ...base,
      };
    case 'ALREADY_PROCESSED':
      return {
        type: 'about:blank',
        title: 'Transacción ya procesada',
        status: 409,
        detail: `La transacción ${error.transactionId} ya fue procesada.`,
        ...base,
      };
    case 'IDEMPOTENCY_KEY_REUSED':
      return {
        type: 'about:blank',
        title: 'Idempotency-Key reutilizada',
        status: 409,
        detail: `La Idempotency-Key ${error.key} ya se usó con un cuerpo distinto.`,
        ...base,
      };
    case 'INVALID_IDEMPOTENCY_KEY':
      return {
        type: 'about:blank',
        title: 'Idempotency-Key inválida',
        status: 400,
        detail: 'La cabecera Idempotency-Key es obligatoria y debe tener entre 8 y 64 caracteres.',
        ...base,
      };
    case 'VALIDATION_FAILED':
      return {
        type: 'about:blank',
        title: 'Datos inválidos',
        status: 400,
        detail: 'Uno o más campos no son válidos.',
        ...base,
        errors: error.fields,
      };
    case 'CARD_DECLINED':
      return {
        type: 'about:blank',
        title: 'Pago rechazado',
        status: 402,
        detail: error.reason,
        ...base,
      };
    case 'GATEWAY_UNAVAILABLE':
      return {
        type: 'about:blank',
        title: 'Pasarela no disponible',
        status: 502,
        detail: 'No fue posible comunicarse con la pasarela de pagos. Intenta de nuevo.',
        ...base,
      };
    case 'GATEWAY_REJECTED':
      return {
        type: 'about:blank',
        title: 'La pasarela rechazó la solicitud',
        status: 502,
        detail: `La pasarela respondió HTTP ${error.gatewayStatus}${
          error.gatewayType ? ` (${error.gatewayType})` : ''
        }: ${error.reason}`,
        ...base,
      };
    case 'GATEWAY_TRANSACTION_MISMATCH':
      return {
        type: 'about:blank',
        title: 'Transacción de pasarela no coincide',
        status: 409,
        detail: `La transacción ${error.gatewayTransactionId} de la pasarela no coincide con la referencia, el monto o la moneda de esta compra.`,
        ...base,
      };
    case 'INVALID_WEBHOOK_SIGNATURE':
      return {
        type: 'about:blank',
        title: 'Firma de webhook inválida',
        status: 401,
        detail: 'La firma del webhook no es válida.',
        ...base,
      };
    case 'INVALID_TRANSITION':
      return {
        type: 'about:blank',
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
