import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/configuration';
import { safeEqual } from '../../../shared/security/safe-compare';
import {
  NonRetryableGatewayError,
  type ChargeCardTokenCommand,
  type GatewayTransactionView,
  type PaymentGatewayPort,
  type WebhookSignatureHeaders,
} from '../application/ports/payment-gateway.port';

export { NonRetryableGatewayError };

const transactionDataSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  status: z.string(),
  reference: z.string().nullable().optional(),
  amount_in_cents: z.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  status_message: z.string().nullable().optional(),
  payment_method: z
    .object({
      extra: z
        .object({
          brand: z.string().nullable().optional(),
          last_four: z.string().nullable().optional(),
        })
        .partial()
        .optional(),
    })
    .partial()
    .optional(),
});

const gatewayTransactionSchema = z.object({
  data: transactionDataSchema,
});

const transactionListSchema = z.object({
  data: z.array(transactionDataSchema),
});

const merchantSchema = z.object({
  data: z.object({
    presigned_acceptance: z.object({
      acceptance_token: z.string().min(1),
    }),
  }),
});

const TERMINAL_STATUSES = ['APPROVED', 'DECLINED', 'ERROR', 'VOIDED'];

type FetchLike = typeof fetch;

interface RequestOptions {
  method: 'GET' | 'POST';
  body?: unknown;
  /** Llave con la que se autentica la petición; por defecto la pública (Bearer pub_…). */
  bearer?: string;
}

/**
 * Adaptador HTTP de la pasarela de pagos (sandbox).
 *
 * Flujo directo con tarjeta tokenizada en el navegador (el backend nunca ve PAN/CVC):
 * 1. `GET /transactions?reference=…` (llave privada) → reintento idempotente.
 * 2. `GET /merchants/{public_key}` → acceptance_token del comercio (de un solo uso: se pide
 *    uno nuevo por cada creación de transacción).
 * 3. `POST /transactions` (llave privada) con la firma de integridad, el token de tarjeta y los
 *    datos del cliente → transacción en la pasarela.
 * 4. Si la transacción queda PENDING, `GET /transactions/{id}` hasta estado terminal.
 *
 * La marca y los últimos 4 dígitos se toman de la respuesta de la pasarela
 * (`payment_method.extra`), nunca del navegador.
 *
 * También consulta y verifica transacciones, anula cobros aprobados y verifica el checksum de
 * webhooks: HMAC-SHA256(eventId + timestamp). Timeout por intento y 3 reintentos con backoff.
 */
@Injectable()
export class HttpPaymentGatewayAdapter implements PaymentGatewayPort {
  private readonly logger = new Logger(HttpPaymentGatewayAdapter.name);
  private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init);
  /** Milisegundos base del backoff; las pruebas lo ponen en 0. */
  protected retryBaseDelayMs = 200;
  protected readonly maxAttempts = 3;
  /** Espera base entre consultas de estado mientras la transacción no es terminal. */
  protected pollDelayMs = 1500;
  protected readonly maxPollAttempts = 10;
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async getTransaction(gatewayTransactionId: string): Promise<GatewayTransactionView> {
    const path = `/transactions/${encodeURIComponent(gatewayTransactionId)}`;
    let payload: unknown;
    try {
      payload = await this.requestWithRetries(path, { method: 'GET' });
    } catch (error) {
      const canRetryWithPrivateKey =
        error instanceof NonRetryableGatewayError && (error.status === 401 || error.status === 403);
      if (!canRetryWithPrivateKey) {
        throw error;
      }
      payload = await this.requestWithRetries(path, {
        method: 'GET',
        bearer: this.config.PAYMENT_GATEWAY_PRIVATE_KEY,
      });
    }
    return this.parseTransaction(payload);
  }

  async chargeWithToken(command: ChargeCardTokenCommand): Promise<GatewayTransactionView> {
    // Reintento idempotente: si ya existe una transacción en la pasarela con nuestra referencia
    // (p. ej. un intento anterior quedó PENDING), se reconcilia esa en vez de cobrar de nuevo.
    const existing = await this.findTransactionByReference(command.reference);
    if (existing) {
      return this.pollUntilTerminal(existing);
    }

    const acceptanceToken = await this.getAcceptanceToken();
    const created = await this.createGatewayTransaction(command, acceptanceToken);
    return this.pollUntilTerminal(created);
  }

  async void(gatewayTransactionId: string, reference: string): Promise<void> {
    await this.requestWithRetries(
      `/transactions/${encodeURIComponent(gatewayTransactionId)}/void`,
      {
        method: 'POST',
        bearer: this.config.PAYMENT_GATEWAY_PRIVATE_KEY,
        body: { reference },
      },
    );
  }

  /**
   * Checksum de eventos de la pasarela: HMAC-SHA256 de `eventId + timestamp` con el
   * secreto de eventos, comparado en tiempo constante.
   */
  verifyWebhookSignature(headers: WebhookSignatureHeaders): boolean {
    const { eventId, timestamp, checksum } = headers;
    if (!eventId || !timestamp || !checksum) {
      return false;
    }
    const expected = createHmac('sha256', this.config.PAYMENT_GATEWAY_EVENTS_SECRET)
      .update(`${eventId}${timestamp}`, 'utf8')
      .digest('hex');
    return safeEqual(checksum.trim().toLowerCase(), expected);
  }

  /**
   * El `acceptance_token` de la pasarela es de un solo uso: reutilizar el de una transacción
   * anterior hace que el `POST /transactions` se rechace con 422 ("El token de aceptación ya
   * fue usado"). Por eso se pide uno nuevo para cada creación de transacción.
   */
  private async getAcceptanceToken(): Promise<string> {
    const payload = await this.requestWithRetries(
      `/merchants/${encodeURIComponent(this.config.PAYMENT_GATEWAY_PUBLIC_KEY)}`,
      { method: 'GET' },
    );
    const parsed = merchantSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error('Respuesta inválida de la pasarela de pagos (acceptance_token)');
    }
    return parsed.data.data.presigned_acceptance.acceptance_token;
  }

  private async createGatewayTransaction(
    command: ChargeCardTokenCommand,
    acceptanceToken: string,
  ): Promise<GatewayTransactionView> {
    const payload = await this.requestWithRetries('/transactions', {
      method: 'POST',
      bearer: this.config.PAYMENT_GATEWAY_PRIVATE_KEY,
      body: {
        amount_in_cents: command.amountCents,
        currency: command.currency,
        signature: command.signatureIntegrity,
        customer_email: command.customer.email,
        reference: command.reference,
        payment_method: {
          type: 'CARD',
          token: command.cardToken,
          installments: command.installments,
        },
        acceptance_token: acceptanceToken,
        customer_data: {
          full_name: command.customer.fullName,
          ...(command.customer.phone ? { phone_number: command.customer.phone } : {}),
        },
      },
    });
    return this.parseTransaction(payload);
  }

  private async pollUntilTerminal(
    initial: GatewayTransactionView,
  ): Promise<GatewayTransactionView> {
    let view = initial;
    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      if (TERMINAL_STATUSES.includes(view.status.toUpperCase())) {
        break;
      }
      await this.sleep(this.pollDelayMs);
      const polled = await this.getTransaction(view.id);
      view = {
        ...polled,
        cardBrand: view.cardBrand ?? polled.cardBrand,
        cardLast4: view.cardLast4 ?? polled.cardLast4,
      };
    }
    return view;
  }

  private async findTransactionByReference(
    reference: string,
  ): Promise<GatewayTransactionView | null> {
    const payload = await this.requestWithRetries(
      `/transactions?reference=${encodeURIComponent(reference)}`,
      { method: 'GET', bearer: this.config.PAYMENT_GATEWAY_PRIVATE_KEY },
    );
    const parsed = transactionListSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error('Respuesta inválida de la pasarela de pagos (consulta por referencia)');
    }
    const item = parsed.data.data.find((transaction) => transaction.reference === reference);
    return item ? this.toView(item) : null;
  }

  private parseTransaction(payload: unknown): GatewayTransactionView {
    const parsed = gatewayTransactionSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error('Respuesta inválida de la pasarela de pagos');
    }
    return this.toView(parsed.data.data);
  }

  private toView(data: z.infer<typeof transactionDataSchema>): GatewayTransactionView {
    return {
      id: data.id,
      status: data.status,
      reference: data.reference ?? null,
      amountCents: data.amount_in_cents ?? null,
      currency: data.currency ?? null,
      statusMessage: data.status_message ?? null,
      cardBrand: data.payment_method?.extra?.brand ?? null,
      cardLast4: data.payment_method?.extra?.last_four ?? null,
    };
  }

  private async requestWithRetries(path: string, options: RequestOptions): Promise<unknown> {
    let lastError: unknown = new Error('Pasarela no disponible');

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        return await this.requestOnce(path, options);
      } catch (error) {
        lastError = error;
        if (error instanceof NonRetryableGatewayError) {
          break;
        }
        if (attempt < this.maxAttempts) {
          await this.sleep(this.retryBaseDelayMs * 2 ** (attempt - 1));
        }
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    this.logger.warn(`Fallo llamando a la pasarela ${options.method} ${path}: ${message}`);
    throw lastError;
  }

  private async requestOnce(path: string, options: RequestOptions): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.PAYMENT_GATEWAY_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: `Bearer ${options.bearer ?? this.config.PAYMENT_GATEWAY_PUBLIC_KEY}`,
        'X-Request-Id': crypto.randomUUID(),
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const response = await this.fetchImpl(`${this.config.PAYMENT_GATEWAY_BASE_URL}${path}`, {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        const rejection = await this.readGatewayRejection(response);
        throw new NonRetryableGatewayError(
          `Pasarela rechazó la petición (HTTP ${response.status}${
            rejection.type ? ` ${rejection.type}` : ''
          }): ${rejection.reason}`,
          response.status,
          rejection.type,
          rejection.reason,
        );
      }
      if (!response.ok) {
        const body = await this.readBodySnippet(response);
        throw new Error(`Pasarela respondió HTTP ${response.status}: ${body}`);
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Lee un fragmento del cuerpo de una respuesta de error de la pasarela para diagnóstico
   * (nunca contiene datos de tarjeta; la pasarela no los devuelve). Máximo 500 caracteres.
   */
  private async readBodySnippet(response: Response): Promise<string> {
    try {
      const text = await response.text();
      return text.slice(0, 500);
    } catch {
      return '(sin cuerpo)';
    }
  }

  /**
   * Extrae el tipo y el motivo legibles del error de la pasarela. Formato esperado:
   * `{ "error": { "type": "INPUT_VALIDATION_ERROR", "messages": { campo: ["motivo"] } } }`,
   * donde `messages` también puede ser un array de strings o faltar.
   */
  private async readGatewayRejection(
    response: Response,
  ): Promise<{ type: string | null; reason: string }> {
    let raw = '';
    try {
      raw = await response.text();
    } catch {
      return { type: null, reason: '(sin cuerpo)' };
    }
    const fallback = raw.slice(0, 500) || '(sin cuerpo)';
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      const error = parsed.error;
      if (error && typeof error === 'object') {
        const candidate = error as { type?: unknown; reason?: unknown; messages?: unknown };
        const type = typeof candidate.type === 'string' ? candidate.type : null;
        const messages = flattenGatewayMessages(candidate.messages);
        if (typeof candidate.reason === 'string' && candidate.reason.trim()) {
          messages.push(candidate.reason.trim());
        }
        const reason = messages.join('; ') || fallback;
        return { type, reason };
      }
    } catch {
      // El cuerpo no es JSON: se usa el texto tal cual.
    }
    return { type: null, reason: fallback };
  }

  protected sleep(ms: number): Promise<void> {
    if (ms <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

function flattenGatewayMessages(value: unknown, field?: string): string[] {
  if (typeof value === 'string') {
    return [field ? `${field}: ${value}` : value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenGatewayMessages(item, field));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
      flattenGatewayMessages(item, key),
    );
  }
  return [];
}
