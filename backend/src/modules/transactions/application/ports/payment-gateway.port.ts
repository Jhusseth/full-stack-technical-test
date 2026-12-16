export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** Transacción tal como la reporta la pasarela al consultarla por su id. */
export interface GatewayTransactionView {
  id: string;
  status: string;
  reference: string | null;
  amountCents: number | null;
  currency: string | null;
  statusMessage: string | null;
}

/** Cabeceras de verificación que envía la pasarela en cada evento. */
export interface WebhookSignatureHeaders {
  eventId: string | undefined;
  timestamp: string | undefined;
  checksum: string | undefined;
}

export interface PaymentGatewayPort {
  /**
   * Consulta una transacción en la pasarela por su id (verificación server-side del pago
   * hecho en el widget). Usa Bearer con la llave pública y, si la pasarela responde 401/403,
   * reintenta con la privada.
   */
  getTransaction(gatewayTransactionId: string): Promise<GatewayTransactionView>;
  /** Anula un cobro aprobado (compensación cuando no hay stock). */
  void(gatewayTransactionId: string, reference: string): Promise<void>;
  /**
   * Verifica el checksum del webhook en tiempo constante:
   * HMAC-SHA256(eventId + timestamp) con el secreto de eventos.
   */
  verifyWebhookSignature(headers: WebhookSignatureHeaders): boolean;
}
