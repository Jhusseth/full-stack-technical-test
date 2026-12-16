import type { PaymentWidgetConfig } from '../../domain/models';

export interface WidgetPaymentResult {
  gatewayTransactionId: string;
  status: string;
}

/** Puerto para abrir el widget de pago de la pasarela (iframe) y esperar su resultado. */
export interface PaymentWidgetPort {
  /** Resuelve con la transacción de la pasarela o null si el usuario cerró sin pagar. */
  open(config: PaymentWidgetConfig): Promise<WidgetPaymentResult | null>;
}
