import { LoadCatalogUseCase } from '../application/usecases/load-catalog.use-case';
import { RecoverCheckoutUseCase } from '../application/usecases/recover-checkout.use-case';
import { StartCheckoutUseCase } from '../application/usecases/start-checkout.use-case';
import type { CardInput, TokenizedCard } from '../domain/card';
import type { CreateTransactionInput, Product, Transaction } from '../domain/models';
import { TokenizeCardAdapter } from '../infrastructure/gateway/tokenize-card.adapter';
import { HttpCatalogAdapter } from '../infrastructure/http/http-catalog.adapter';
import { HttpPaymentAdapter } from '../infrastructure/http/http-payment.adapter';

/** Composition root: aquí (y solo aquí) se conectan adaptadores con casos de uso. */
export interface CheckoutServices {
  listProducts(): Promise<Product[]>;
  getProduct(id: string): Promise<Product>;
  startCheckout(input: CreateTransactionInput, idempotencyKey: string): Promise<Transaction>;
  /** Tokeniza la tarjeta directamente contra la pasarela (nunca sale hacia nuestro backend). */
  tokenizeCard(card: CardInput): Promise<TokenizedCard>;
  payWithCard(
    transactionId: string,
    cardToken: string,
    installments?: number,
  ): Promise<Transaction>;
  recoverCheckout(transactionId: string): Promise<Transaction>;
}

export function createServices(): CheckoutServices {
  const catalog = new HttpCatalogAdapter();
  const payments = new HttpPaymentAdapter();
  const tokenizer = new TokenizeCardAdapter();

  const loadCatalog = new LoadCatalogUseCase(catalog);
  const startCheckout = new StartCheckoutUseCase(payments);
  const recoverCheckout = new RecoverCheckoutUseCase(payments);

  return {
    listProducts: () => loadCatalog.list(),
    getProduct: (id) => loadCatalog.getById(id),
    startCheckout: (input, key) => startCheckout.execute(input, key),
    tokenizeCard: (card) => tokenizer.tokenize(card),
    payWithCard: (transactionId, cardToken, installments) =>
      payments.payWithCard(transactionId, cardToken, installments),
    recoverCheckout: (id) => recoverCheckout.execute(id),
  };
}

export const services: CheckoutServices = createServices();
