import type {
  PaymentWidgetPort,
  WidgetPaymentResult,
} from '../../application/ports/payment-widget.port';
import type { PaymentWidgetConfig } from '../../domain/models';
import { ApiError } from '../http/api-client';

interface WidgetTransaction {
  id?: string | number;
  status?: string;
}

interface WidgetResult {
  transaction?: WidgetTransaction;
}

interface WidgetCheckoutInstance {
  open(callback: (result: WidgetResult) => void): void;
}

type WidgetCheckoutCtor = new (options: {
  currency: string;
  amountInCents: number;
  reference: string;
  publicKey: string;
  signature: { integrity: string };
}) => WidgetCheckoutInstance;

interface WidgetWindow extends Window {
  WidgetCheckout?: WidgetCheckoutCtor;
}

const SCRIPT_ATTRIBUTE = 'data-payment-widget-script';

function widgetError(title: string, detail: string): ApiError {
  return new ApiError({
    type: 'https://errors.checkout-platform.local/widget-error',
    title,
    status: 0,
    detail,
  });
}

/**
 * Carga el script oficial del widget de pago una sola vez (idempotente).
 * El script lo sirve la pasarela; el resto del flujo (iframe, tarjeta, 3DS) queda dentro de su
 * dominio: nuestro código nunca ve ni toca el PAN/CVC.
 */
export function loadWidgetScript(scriptUrl: string, doc: Document = document): Promise<void> {
  const win = doc.defaultView as WidgetWindow | null;
  if (win && typeof win.WidgetCheckout === 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = doc.querySelector<HTMLScriptElement>(`script[${SCRIPT_ATTRIBUTE}]`);
    const script = existing ?? doc.createElement('script');
    const onError = () =>
      reject(
        widgetError(
          'No pudimos cargar la pasarela de pago',
          'No fue posible cargar el widget de pagos. Revisa tu conexión e intenta de nuevo.',
        ),
      );
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.src = scriptUrl;
      script.async = true;
      script.setAttribute(SCRIPT_ATTRIBUTE, 'true');
      doc.head.appendChild(script);
    }
  });
}

/**
 * Adaptador del widget de la pasarela: abre el iframe con la configuración que firma el backend
 * y devuelve la transacción de la pasarela cuando el usuario termina (o null si cierra).
 */
export class WidgetPaymentAdapter implements PaymentWidgetPort {
  constructor(
    private readonly scriptLoader: (scriptUrl: string) => Promise<void> = (scriptUrl) =>
      loadWidgetScript(scriptUrl),
    private readonly pageWindow: () => WidgetWindow = () => window as WidgetWindow,
  ) {}

  async open(config: PaymentWidgetConfig): Promise<WidgetPaymentResult | null> {
    await this.scriptLoader(config.scriptUrl);
    const WidgetCheckout = this.pageWindow().WidgetCheckout;
    if (typeof WidgetCheckout !== 'function') {
      throw widgetError(
        'No pudimos abrir la pasarela de pago',
        'El widget de pagos no está disponible. Intenta de nuevo en unos segundos.',
      );
    }

    return new Promise((resolve) => {
      const checkout = new WidgetCheckout({
        currency: config.currency,
        amountInCents: config.amountInCents,
        reference: config.reference,
        publicKey: config.publicKey,
        signature: { integrity: config.signatureIntegrity },
      });
      checkout.open((result) => {
        const transaction = result?.transaction;
        if (!transaction || transaction.id === undefined || transaction.id === null) {
          resolve(null);
          return;
        }
        resolve({
          gatewayTransactionId: String(transaction.id),
          status: String(transaction.status ?? 'PENDING'),
        });
      });
    });
  }
}
