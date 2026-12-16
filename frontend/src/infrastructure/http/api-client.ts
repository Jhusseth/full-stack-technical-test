import { isProblemDetail, type ProblemDetail } from '../../domain/models';
import { getAppConfig } from '../../shared/config/env';

export class ApiError extends Error {
  constructor(public readonly problem: ProblemDetail) {
    super(problem.detail);
    this.name = 'ApiError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
}

export const NETWORK_PROBLEM: ProblemDetail = {
  type: 'https://errors.checkout-platform.local/network-error',
  title: 'Sin conexión',
  status: 0,
  detail: 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.',
};

const UNEXPECTED_PROBLEM: ProblemDetail = {
  type: 'https://errors.checkout-platform.local/unexpected',
  title: 'Error inesperado',
  status: 0,
  detail: 'Ocurrió un error inesperado. Intenta de nuevo.',
};

export function createRequestId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Cliente HTTP mínimo para /api/v1: mismo origen, JSON, ProblemDetail y X-Request-Id. */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
  baseUrl: string = getAppConfig().apiBaseUrl,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Request-Id': createRequestId(),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(NETWORK_PROBLEM);
  }

  if (!response.ok) {
    let problem: ProblemDetail = {
      type: 'https://errors.checkout-platform.local/http-error',
      title: 'No se pudo completar la solicitud',
      status: response.status,
      detail: 'El servidor respondió con un error. Intenta de nuevo.',
    };
    try {
      const data: unknown = await response.json();
      if (isProblemDetail(data)) {
        problem = data;
      }
    } catch {
      // El cuerpo no era JSON: se conserva el ProblemDetail genérico.
    }
    throw new ApiError(problem);
  }

  return (await response.json()) as T;
}

/** Normaliza cualquier error lanzado por un caso de uso a ProblemDetail para la UI. */
export function toProblem(error: unknown): ProblemDetail {
  if (error instanceof ApiError) {
    return error.problem;
  }
  return UNEXPECTED_PROBLEM;
}
