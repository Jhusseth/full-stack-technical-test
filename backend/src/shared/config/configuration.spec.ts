import { appConfigProvider, loadConfig } from './configuration';

function baseEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    ORIGIN_VERIFY_ENABLED: 'true',
    ORIGIN_SECRET: 'super-secret-origin-value',
    PAYMENT_GATEWAY_BASE_URL: 'https://gateway.test.local/v1',
    PAYMENT_GATEWAY_WIDGET_URL: 'https://checkout.test.local/widget.js',
    PAYMENT_GATEWAY_PUBLIC_KEY: 'pub',
    PAYMENT_GATEWAY_PRIVATE_KEY: 'prv',
    PAYMENT_GATEWAY_INTEGRITY_SECRET: 'integrity',
    PAYMENT_GATEWAY_EVENTS_SECRET: 'events',
    ...overrides,
  };
}

describe('loadConfig', () => {
  it('carga una configuración válida con valores por defecto', () => {
    const config = loadConfig(baseEnv());
    expect(config.PORT).toBe(3000);
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.ORIGIN_VERIFY_ENABLED).toBe(true);
    expect(config.ENABLE_DOCS).toBe(false);
    expect(config.PAYMENT_GATEWAY_TIMEOUT_MS).toBe(8000);
    expect(config.RATE_LIMIT_LIMIT).toBe(120);
  });

  it.each([
    ['true', true],
    ['1', true],
    ['yes', true],
    ['on', true],
    ['false', false],
    ['0', false],
    ['no', false],
  ])('interpreta booleanos de entorno %s → %s', (raw, expected) => {
    const config = loadConfig(baseEnv({ ENABLE_DOCS: raw }));
    expect(config.ENABLE_DOCS).toBe(expected);
  });

  it('lanza un error claro si falta DATABASE_URL', () => {
    const env = baseEnv();
    delete env.DATABASE_URL;
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
  });

  it('exige ORIGIN_SECRET de al menos 16 caracteres si la verificación está activa', () => {
    expect(() => loadConfig(baseEnv({ ORIGIN_SECRET: 'corto' }))).toThrow(/ORIGIN_SECRET/);
    expect(() => loadConfig(baseEnv({ ORIGIN_SECRET: undefined }))).toThrow(/ORIGIN_SECRET/);
  });

  it('permite desactivar la verificación fuera de producción', () => {
    const config = loadConfig(
      baseEnv({ ORIGIN_VERIFY_ENABLED: 'false', ORIGIN_SECRET: undefined }),
    );
    expect(config.ORIGIN_VERIFY_ENABLED).toBe(false);
  });

  it('prohíbe desactivar la verificación de origen en producción', () => {
    expect(() =>
      loadConfig(baseEnv({ NODE_ENV: 'production', ORIGIN_VERIFY_ENABLED: 'false' })),
    ).toThrow(/producción|produccion/);
  });

  it('valida URL de la pasarela y puertos', () => {
    expect(() => loadConfig(baseEnv({ PAYMENT_GATEWAY_BASE_URL: 'no-es-url' }))).toThrow();
    expect(() => loadConfig(baseEnv({ PAYMENT_GATEWAY_WIDGET_URL: 'no-es-url' }))).toThrow();
    expect(() => loadConfig(baseEnv({ PORT: '70000' }))).toThrow();
  });

  it('el provider de Nest usa process.env', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/x';
    process.env.PAYMENT_GATEWAY_BASE_URL = 'https://gateway.test.local/v1';
    process.env.PAYMENT_GATEWAY_WIDGET_URL = 'https://checkout.test.local/widget.js';
    process.env.PAYMENT_GATEWAY_PUBLIC_KEY = 'pub';
    process.env.PAYMENT_GATEWAY_PRIVATE_KEY = 'prv';
    process.env.PAYMENT_GATEWAY_INTEGRITY_SECRET = 'i';
    process.env.PAYMENT_GATEWAY_EVENTS_SECRET = 'e';
    process.env.ORIGIN_VERIFY_ENABLED = 'false';
    process.env.ORIGIN_SECRET = 'provider-origin-secret-123456';
    const config = appConfigProvider.useFactory();
    expect(config.DATABASE_URL).toContain('localhost');
  });
});
