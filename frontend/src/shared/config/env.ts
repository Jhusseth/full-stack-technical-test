export interface AppConfig {
  apiBaseUrl: string;
}

/**
 * Configuración pública inyectada por Vite en build-time (`define.__APP_CONFIG__`).
 * En Jest se define como global en test/setup.ts.
 * Las llaves y secretos de la pasarela NO viven aquí: el frontend obtiene la config pública de
 * tokenización (URL + llave pública) en GET /api/v1/gateway/config, tokeniza la tarjeta
 * directamente contra la pasarela y al backend solo le envía el token.
 */
export function getAppConfig(): AppConfig {
  const raw = (globalThis as { __APP_CONFIG__?: Partial<AppConfig> }).__APP_CONFIG__;
  return {
    apiBaseUrl: raw?.apiBaseUrl ?? '/api/v1',
  };
}
