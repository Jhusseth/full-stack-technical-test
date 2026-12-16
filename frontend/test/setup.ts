import { TextDecoder, TextEncoder } from 'node:util';
import '@testing-library/jest-dom';

// react-router 7 necesita TextEncoder/TextDecoder en jsdom.
if (typeof globalThis.TextEncoder === 'undefined') {
  Object.assign(globalThis, { TextEncoder, TextDecoder });
}

// Configuración inyectada por Vite (define) que en Jest declaramos como global.
(globalThis as Record<string, unknown>).__APP_CONFIG__ = {
  apiBaseUrl: '/api/v1',
};

// jsdom no implementa matchMedia ni crypto.randomUUID en todas las versiones.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }),
  });
}

if (!globalThis.crypto?.randomUUID) {
  Object.defineProperty(globalThis, 'crypto', {
    value: {
      ...globalThis.crypto,
      randomUUID: () => '00000000-0000-4000-8000-000000000000',
      getRandomValues: <T extends ArrayBufferView | null>(array: T): T => array,
    },
    configurable: true,
  });
}
