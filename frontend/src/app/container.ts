import type {
  PaymentWidgetPort,
  WidgetPaymentResult,
} from '../application/ports/payment-widget.port';
import { LoadCatalogUseCase } from '../application/usecases/load-catalog.use-case';
import { RecoverCheckoutUseCase } from '../application/usecases/recover-checkout.use-case';
import { StartCheckoutUseCase } from '../application/usecases/start-checkout.use-case';
import type {
  CreateTransactionInput,
  PaymentWidgetConfig,
  Product,
  Transaction,
} from '../domain/models';
import { WidgetPaymentAdapter } from '../infrastructure/gateway/widget-payment.adapter';
import { HttpCatalogAdapter } from '../infrastructure/http/http-catalog.adapter';
import { HttpPaymentAdapter } from '../infrastructure/http/http-payment.adapter';

/** Composition root: aquí (y solo aquí) se conectan adaptadores con casos de uso. */
export interface CheckoutServices {
  listProducts(): Promise<Product[]>;
  getProduct(id: string): Promise<Product>;
  startCheckout(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction>;
  confirmPayment(transactionId: string, gatewayTransactionId: string): Promise<Transaction>;
  recoverCheckout(transactionId: string): Promise<Transaction>;
  openPaymentWidget(config: PaymentWidgetConfig): Promise<WidgetPaymentResult | null>;
}

export function createServices(): CheckoutServices {
  const catalog = new HttpCatalogAdapter();
  const payments = new HttpPaymentAdapter();
  const widget: PaymentWidgetPort = new WidgetPaymentAdapter();

  const loadCatalog = new LoadCatalogUseCase(catalog);
  const startCheckout = new StartCheckoutUseCase(payments);
  const recoverCheckout = new RecoverCheckoutUseCase(payments);

  return {
    listProducts: () => loadCatalog.list(),
    getProduct: (id) => loadCatalog.getById(id),
    startCheckout: (input, key) => startCheckout.execute(input, key),
    confirmPayment: (transactionId, gatewayTransactionId) =>
      payments.confirmPayment(transactionId, gatewayTransactionId),
    recoverCheckout: (id) => recoverCheckout.execute(id),
    openPaymentWidget: (config) => widget.open(config),
  };
}

export const services: CheckoutServices = createServices();
