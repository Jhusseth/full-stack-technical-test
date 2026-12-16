import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ProblemDetailException } from './problem-detail.exception';
import type { ProblemDetail } from './problem-detail';

interface BodyParserError {
  status: number;
  type?: string;
}

/** Errores de express.json (payload demasiado grande, JSON inválido) traen `status` y `type`. */
function isBodyParserError(exception: unknown): exception is BodyParserError {
  if (typeof exception !== 'object' || exception === null) {
    return false;
  }
  const candidate = exception as { status?: unknown; type?: unknown };
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.status === 'number' &&
    candidate.status >= 400 &&
    candidate.status < 500
  );
}

const TITLES: Record<number, string> = {
  400: 'Solicitud inválida',
  401: 'No autorizado',
  403: 'Prohibido',
  404: 'No encontrado',
  405: 'Método no permitido',
  409: 'Conflicto',
  413: 'Payload demasiado grande',
  415: 'Tipo de contenido no soportado',
  429: 'Demasiadas solicitudes',
  500: 'Error interno del servidor',
  502: 'Pasarela no disponible',
};

function titleFor(status: number): string {
  return TITLES[status] ?? 'Error';
}

/**
 * Filtro global: todo error sale como ProblemDetail (RFC 9457) con content-type
 * application/problem+json. Los errores no controlados responden 500 genérico sin detalles.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const instance = request.originalUrl ?? request.url;

    let problem: ProblemDetail;

    if (exception instanceof ProblemDetailException) {
      problem = { ...exception.problem, instance };
    } else if (exception instanceof HttpException) {
      problem = this.fromHttpException(exception, instance);
    } else if (isBodyParserError(exception)) {
      problem = {
        type: 'https://errors.checkout-platform.local/http-payload',
        title: titleFor(exception.status),
        status: exception.status,
        detail:
          exception.status === 413
            ? 'El cuerpo de la petición es demasiado grande.'
            : 'El cuerpo de la petición no es válido.',
        instance,
      };
    } else {
      const error = exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error({ message: error.message, stack: error.stack, path: instance });
      problem = {
        type: 'https://errors.checkout-platform.local/internal-error',
        title: titleFor(500),
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        detail: 'Ocurrió un error inesperado. Intenta de nuevo más tarde.',
        instance,
      };
    }

    response.status(problem.status).type('application/problem+json').send(problem);
  }

  private fromHttpException(exception: HttpException, instance: string): ProblemDetail {
    const status = exception.getStatus();
    const payload = exception.getResponse();
    let detail = exception.message;
    let errors: Record<string, string[]> | undefined;

    if (typeof payload === 'object' && payload !== null) {
      const body = payload as Record<string, unknown>;
      if (Array.isArray(body.message)) {
        errors = { _: body.message.map(String) };
        detail = 'Uno o más campos no son válidos.';
      } else if (typeof body.message === 'string') {
        detail = body.message;
      }
    } else if (typeof payload === 'string') {
      detail = payload;
    }

    return {
      type: `https://errors.checkout-platform.local/http-${status}`,
      title: titleFor(status),
      status,
      detail,
      instance,
      ...(errors ? { errors } : {}),
    };
  }
}
