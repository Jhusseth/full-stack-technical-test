export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/**
 * Error que lanza el adaptador cuando la pasarela rechaza la petición (HTTP 4xx, p. ej. 422 por
 * un acceptance_token ya usado o una firma inválida). No es un fallo de disponibilidad: la
 * pasarela respondió y hay que propagar el motivo real que reportó.
 */
export class NonRetryableGatewayError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Tipo de error reportado por la pasarela (p. ej. INPUT_VALIDATION_ERROR). */
    public readonly gatewayType: string | null = null,
    /** Motivo legible reportado por la pasarela. */
    public readonly reason: string | null = null,
  ) {
    super(message);
    this.name = 'NonRetryableGatewayError';
  }
}

/** Transacción tal como la reporta la pasarela al consultarla por su id. */
export interface GatewayTransactionView {
  id: string;
  status: string;
  reference: string | null;
  amountCents: number | null;
  currency: string | null;
  statusMessage: string | null;
  /** Marca y últimos 4 dígitos que reporta la pasarela (nunca se reciben del navegador). */
  cardBrand?: string | null;
  cardLast4?: string | null;
}

/** Cabeceras de verificación que envía la pasarela en cada evento. */
export interface WebhookSignatureHeaders {
  eventId: string | undefined;
  timestamp: string | undefined;
  checksum: string | undefined;
}

export interface GatewayCustomerInput {
  email: string;
  fullName: string;
  phone: string | null;
}

export interface ChargeCardTokenCommand {
  reference: string;
  amountCents: number;
  currency: string;
  signatureIntegrity: string;
  customer: GatewayCustomerInput;
  /** Token de tarjeta generado en el navegador con la llave pública de la pasarela. */
  cardToken: string;
  /** Número de cuotas con las que se cobra la tarjeta (1 = pago único). */
  installments: number;
}

export interface PaymentGatewayPort {
  /**
   * Consulta una transacción en la pasarela por su id (verificación server-side).
   * Usa Bearer con la llave pública y, si la pasarela responde 401/403, reintenta con la privada.
   */
  getTransaction(gatewayTransactionId: string): Promise<GatewayTransactionView>;
  /**
   * Cobra con un token de tarjeta llamando directamente al API de la pasarela:
   * si ya existe una transacción con nuestra referencia la reconcilia (idempotencia), si no
   * obtiene el acceptance_token del comercio y crea la transacción con la llave privada.
   * Si queda PENDING, consulta su estado hasta que sea terminal.
   */
  chargeWithToken(command: ChargeCardTokenCommand): Promise<GatewayTransactionView>;
  /** Anula un cobro aprobado (compensación cuando no hay stock). */
  void(gatewayTransactionId: string, reference: string): Promise<void>;
  /**
   * Verifica el checksum del webhook en tiempo constante:
   * HMAC-SHA256(eventId + timestamp) con el secreto de eventos.
   */
  verifyWebhookSignature(headers: WebhookSignatureHeaders): boolean;
}
