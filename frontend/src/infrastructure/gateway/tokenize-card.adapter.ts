import { z } from 'zod';
import type { TokenizeCardPort } from '../../application/ports/tokenize-card.port';
import { normalizeCard, type CardInput, type TokenizedCard } from '../../domain/card';
import { ApiError, apiRequest } from '../http/api-client';

export interface GatewayPublicConfig {
  tokenizeUrl: string;
  publicKey: string;
}

const configSchema = z.object({
  tokenizeUrl: z.string().url(),
  publicKey: z.string().min(1),
});

const tokenSchema = z.object({
  data: z.object({
    id: z.string().regex(/^tok_[A-Za-z0-9_]+$/),
    brand: z.string().nullable().optional(),
    last_four: z.string().nullable().optional(),
  }),
});

const TOKENIZE_TIMEOUT_MS = 15_000;

function tokenizeError(
  title: string,
  status: number,
  detail: string,
  type = 'tokenization-failed',
): ApiError {
  return new ApiError({
    type: `https://errors.checkout-platform.local/${type}`,
    title,
    status,
    detail,
  });
}

/**
 * Adaptador de tokenización de tarjeta:
 * 1. Obtiene (y cachea) la configuración pública del backend (`GET /gateway/config`): URL de
 *    tokenización y llave pública. La llave pública no es un secreto; las privadas y los
 *    secretos de integridad/eventos nunca salen del backend.
 * 2. Llama directamente a la pasarela con esos datos y devuelve solo el token.
 *
 * El PAN/CVC nunca se envían a nuestro backend ni se registran: si la tokenización falla, el
 * error mostrado es genérico y no incluye datos de la tarjeta.
 */
export class TokenizeCardAdapter implements TokenizeCardPort {
  private configPromise: Promise<GatewayPublicConfig> | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly timeoutMs: number = TOKENIZE_TIMEOUT_MS,
  ) {}

  async tokenize(card: CardInput): Promise<TokenizedCard> {
    const config = await this.getConfig();
    const normalized = normalizeCard(card);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(config.tokenizeUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.publicKey}`,
        },
        body: JSON.stringify({
          number: normalized.number,
          exp_month: normalized.expMonth,
          // La pasarela exige el año en dos dígitos (p. ej. 2035 → "35").
          exp_year: normalized.expYear.slice(-2),
          cvc: normalized.cvc,
          card_holder: normalized.cardHolder,
        }),
        signal: controller.signal,
      });
    } catch {
      throw tokenizeError(
        'Pasarela no disponible',
        502,
        'No fue posible conectar con la pasarela de pagos. Intenta de nuevo.',
        'gateway-unavailable',
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw this.mapGatewayError(response.status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw tokenizeError(
        'Pasarela no disponible',
        502,
        'La pasarela devolvió una respuesta inválida. Intenta de nuevo.',
        'gateway-unavailable',
      );
    }
    const parsed = tokenSchema.safeParse(payload);
    if (!parsed.success) {
      throw tokenizeError(
        'Pasarela no disponible',
        502,
        'La pasarela devolvió una respuesta inválida. Intenta de nuevo.',
        'gateway-unavailable',
      );
    }
    return {
      token: parsed.data.data.id,
      brand: parsed.data.data.brand ?? null,
      last4: parsed.data.data.last_four ?? null,
    };
  }

  private async getConfig(): Promise<GatewayPublicConfig> {
    if (!this.configPromise) {
      const request = apiRequest<GatewayPublicConfig>('/gateway/config').then((config) => {
        const parsed = configSchema.safeParse(config);
        if (!parsed.success) {
          throw tokenizeError(
            'Configuración de pago no disponible',
            502,
            'No fue posible obtener la configuración de la pasarela. Intenta de nuevo.',
            'gateway-unavailable',
          );
        }
        return parsed.data;
      });
      this.configPromise = request.catch((error: unknown) => {
        this.configPromise = null;
        throw error;
      });
    }
    return this.configPromise;
  }

  private mapGatewayError(status: number): ApiError {
    if (status === 429) {
      return tokenizeError(
        'Demasiados intentos',
        429,
        'Espera un momento antes de intentar tokenizar la tarjeta de nuevo.',
      );
    }
    if (status >= 400 && status < 500) {
      return tokenizeError(
        'No pudimos validar la tarjeta',
        400,
        'Revisa los datos de la tarjeta e inténtalo de nuevo.',
      );
    }
    return tokenizeError(
      'Pasarela no disponible',
      502,
      'No fue posible tokenizar la tarjeta. Intenta de nuevo.',
      'gateway-unavailable',
    );
  }
}
