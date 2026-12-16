import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/configuration';
import { safeEqual } from '../../../shared/security/safe-compare';
import type {
  GatewayTransactionView,
  PaymentGatewayPort,
  WebhookSignatureHeaders,
} from '../application/ports/payment-gateway.port';

const gatewayTransactionSchema = z.object({
  data: z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    status: z.string(),
    reference: z.string().nullable().optional(),
    amount_in_cents: z.number().nullable().optional(),
    currency: z.string().nullable().optional(),
    status_message: z.string().nullable().optional(),
  }),
});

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
 * El cobro con tarjeta lo realiza el **widget** de la pasarela en el navegador; este adaptador
 * se encarga de lo que debe vivir en el servidor:
 * - Consultar y verificar la transacción por su id (`GET /transactions/{id}`).
 * - Anular un cobro aprobado (`POST /transactions/{id}/void`).
 * - Verificar el checksum de webhooks: HMAC-SHA256(eventId + timestamp).
 *
 * Autenticación: `Authorization: Bearer <llave pública>`; si la pasarela responde 401/403 en la
 * consulta se reintenta con la llave privada. Timeout por intento y 3 reintentos con backoff.
 */
@Injectable()
export class HttpPaymentGatewayAdapter implements PaymentGatewayPort {
  private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init);
  /** Milisegundos base del backoff; las pruebas lo ponen en 0. */
  protected retryBaseDelayMs = 200;
  protected readonly maxAttempts = 3;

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

    const parsed = gatewayTransactionSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error('Respuesta inválida de la pasarela de pagos');
    }
    const data = parsed.data.data;
    return {
      id: data.id,
      status: data.status,
      reference: data.reference ?? null,
      amountCents: data.amount_in_cents ?? null,
      currency: data.currency ?? null,
      statusMessage: data.status_message ?? null,
    };
  }

  async void(gatewayTransactionId: string, reference: string): Promise<void> {
    await this.requestWithRetries(
      `/transactions/${encodeURIComponent(gatewayTransactionId)}/void`,
      {
        method: 'POST',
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
        throw new NonRetryableGatewayError(
          `Pasarela rechazó la petición (HTTP ${response.status})`,
          response.status,
        );
      }
      if (!response.ok) {
        throw new Error(`Pasarela respondió HTTP ${response.status}`);
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  protected sleep(ms: number): Promise<void> {
    if (ms <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export class NonRetryableGatewayError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'NonRetryableGatewayError';
  }
}
