import { getAppConfig } from './env';

describe('getAppConfig', () => {
  afterEach(() => {
    (globalThis as Record<string, unknown>).__APP_CONFIG__ = { apiBaseUrl: '/api/v1' };
  });

  it('lee la URL base de la API inyectada en build-time', () => {
    expect(getAppConfig()).toEqual({ apiBaseUrl: '/api/v1' });
  });

  it('usa /api/v1 por defecto si la configuración no está definida o está incompleta', () => {
    (globalThis as Record<string, unknown>).__APP_CONFIG__ = undefined;
    expect(getAppConfig()).toEqual({ apiBaseUrl: '/api/v1' });
    (globalThis as Record<string, unknown>).__APP_CONFIG__ = { apiBaseUrl: '/custom' };
    expect(getAppConfig().apiBaseUrl).toBe('/custom');
    (globalThis as Record<string, unknown>).__APP_CONFIG__ = {};
    expect(getAppConfig().apiBaseUrl).toBe('/api/v1');
  });
});
