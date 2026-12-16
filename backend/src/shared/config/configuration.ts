import { z } from 'zod';

const booleanString = z.preprocess((value) => {
  if (typeof value === 'string') {
    return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase());
  }
  return value;
}, z.boolean());

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(1),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    ORIGIN_VERIFY_ENABLED: booleanString.default(true),
    ORIGIN_SECRET: z.string().min(16).optional(),
    ENABLE_DOCS: booleanString.default(false),
    PAYMENT_GATEWAY_BASE_URL: z.string().url(),
    PAYMENT_GATEWAY_WIDGET_URL: z.string().url(),
    PAYMENT_GATEWAY_PUBLIC_KEY: z.string().min(1),
    PAYMENT_GATEWAY_PRIVATE_KEY: z.string().min(1),
    PAYMENT_GATEWAY_INTEGRITY_SECRET: z.string().min(1),
    PAYMENT_GATEWAY_EVENTS_SECRET: z.string().min(1),
    PAYMENT_GATEWAY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
    RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60000),
    RATE_LIMIT_LIMIT: z.coerce.number().int().min(1).default(120),
    PAYMENT_RATE_LIMIT_LIMIT: z.coerce.number().int().min(1).default(15),
  })
  .superRefine((env, ctx) => {
    if (env.ORIGIN_VERIFY_ENABLED && (!env.ORIGIN_SECRET || env.ORIGIN_SECRET.length < 16)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ORIGIN_SECRET'],
        message:
          'ORIGIN_SECRET debe tener al menos 16 caracteres cuando la verificación está activa',
      });
    }
    if (env.NODE_ENV === 'production' && env.ORIGIN_VERIFY_ENABLED === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ORIGIN_VERIFY_ENABLED'],
        message: 'La verificación de origen no puede desactivarse en producción',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

/** Valida el entorno al arranque: si algo falta, el proceso no inicia. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuración inválida: ${issues}`);
  }
  return parsed.data;
}

export const appConfigProvider = {
  provide: APP_CONFIG,
  useFactory: () => loadConfig(process.env),
};
