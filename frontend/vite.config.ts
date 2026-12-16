import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Configuración pública inyectada en build-time. La pasarela (URL base + llave pública) se
// obtiene en runtime desde el backend (GET /api/v1/gateway/config), igual en todos los entornos.
const appConfig = {
  apiBaseUrl: process.env.VITE_API_BASE_URL ?? '/api/v1',
};

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_CONFIG__: JSON.stringify(appConfig),
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
  preview: {
    port: 4173,
  },
  build: {
    sourcemap: false,
    target: 'es2022',
    cssCodeSplit: true,
  },
});
