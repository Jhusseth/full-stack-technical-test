export interface AppConfig {
  apiBaseUrl: string;
}

/**
 * Configuración pública inyectada por Vite en build-time (`define.__APP_CONFIG__`).
 * En Jest se define como global en test/setup.ts.
 * La configuración de la pasarela (script del widget, llave pública, monto, referencia y firma)
 * NO vive aquí: llega en runtime en la respuesta de POST /api/v1/transactions, una única fuente
 * de verdad en el backend.
 */
export function getAppConfig(): AppConfig {
  const raw = (globalThis as { __APP_CONFIG__?: Partial<AppConfig> }).__APP_CONFIG__;
  return {
    apiBaseUrl: raw?.apiBaseUrl ?? '/api/v1',
  };
}
