import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/configuration';
import { loadConfig } from '../config/configuration';
import { ORIGIN_HEADER, OriginVerifyGuard } from './origin-verify.guard';

function contextWithHeader(value?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        header: (name: string) => (name === ORIGIN_HEADER ? value : undefined),
      }),
    }),
  } as unknown as ExecutionContext;
}

function buildConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    ORIGIN_VERIFY_ENABLED: 'true',
    ORIGIN_SECRET: 'origin-secret-0123456789',
    PAYMENT_GATEWAY_BASE_URL: 'https://gateway.test.local/v1',
    PAYMENT_GATEWAY_WIDGET_URL: 'https://checkout.test.local/widget.js',
    PAYMENT_GATEWAY_PUBLIC_KEY: 'pub',
    PAYMENT_GATEWAY_PRIVATE_KEY: 'prv',
    PAYMENT_GATEWAY_INTEGRITY_SECRET: 'i',
    PAYMENT_GATEWAY_EVENTS_SECRET: 'e',
    ...overrides,
  });
}

describe('OriginVerifyGuard', () => {
  it('permite el paso cuando la verificación está desactivada (dev/test)', () => {
    const guard = new OriginVerifyGuard(buildConfig({ ORIGIN_VERIFY_ENABLED: 'false' }));
    expect(guard.canActivate(contextWithHeader())).toBe(true);
  });

  it('permite con el header correcto', () => {
    const guard = new OriginVerifyGuard(buildConfig());
    expect(guard.canActivate(contextWithHeader('origin-secret-0123456789'))).toBe(true);
  });

  it.each([[undefined], [''], ['valor-incorrecto'], ['origin-secret-0123456789 ']])(
    'rechaza con 403 cuando el header es %p',
    (value) => {
      const guard = new OriginVerifyGuard(buildConfig());
      expect(() => guard.canActivate(contextWithHeader(value))).toThrow(ForbiddenException);
    },
  );

  it('rechaza si no hay secreto esperado', () => {
    const config = { ...buildConfig(), ORIGIN_SECRET: undefined } as AppConfig;
    const guard = new OriginVerifyGuard(config);
    expect(() => guard.canActivate(contextWithHeader('cualquiera'))).toThrow(ForbiddenException);
  });

  it('se puede instanciar con el token de configuración', () => {
    const guard = new OriginVerifyGuard(buildConfig());
    expect(APP_CONFIG).toBeDefined();
    expect(guard).toBeInstanceOf(OriginVerifyGuard);
  });
});
