import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';

/** Rutas de pino que se enmascaran siempre en los logs de acceso. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-origin-verify"]',
  'req.headers["x-gateway-signature"]',
  'req.headers["idempotency-key"]',
  'res.headers["set-cookie"]',
  'req.body.email',
  'req.body.phone',
  'req.body.cardToken',
  'req.body.acceptanceToken',
  'req.body.customer.email',
  'req.body.customer.phone',
  // Datos de tarjeta del pago directo: nunca deben aparecer en los logs.
  'req.body.card',
  'req.body.card.*',
];

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/** Reutiliza un X-Request-Id válido o genera uno nuevo; lo devuelve en la respuesta. */
export function generateRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers['x-request-id'];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const id = candidate && REQUEST_ID_PATTERN.test(candidate) ? candidate : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

export function buildLoggerParams(level = process.env.LOG_LEVEL ?? 'info'): Params {
  return {
    pinoHttp: {
      level,
      genReqId: generateRequestId,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      autoLogging: {
        ignore: (req) => (req.url ?? '').includes('/health'),
      },
      customProps: (req) => ({ requestId: req.id, service: 'checkout-api' }),
      serializers: {
        req(req: { id?: unknown; method?: string; url?: string; remoteAddress?: string }) {
          return {
            id: req.id,
            method: req.method,
            url: req.url,
            remoteAddress: req.remoteAddress,
          };
        },
        res(res: { statusCode?: number }) {
          return { statusCode: res.statusCode };
        },
      },
      formatters: {
        level: (label) => ({ level: label }),
      },
    },
  };
}
