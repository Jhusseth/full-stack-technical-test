import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../config/configuration';
import { isLoopbackAddress } from '../security/loopback';
import { safeEqual } from '../security/safe-compare';

export const ORIGIN_HEADER = 'x-origin-verify';

/**
 * Segunda capa de verificación de origen (la primera es Caddy en el host):
 * exige el header X-Origin-Verify con el secreto compartido, comparado en tiempo constante.
 * Excepciones acotadas a loopback: /metrics (solo lo consume el agente local; el controlador
 * vuelve a exigir loopback) y los health checks internos de ECS/Caddy.
 */
@Injectable()
export class OriginVerifyGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.config.ORIGIN_VERIFY_ENABLED) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const path = request.path ?? request.url ?? '';

    if (path === '/metrics' || path.startsWith('/metrics/')) {
      return true;
    }
    if (
      (path.startsWith('/api/v1/health') || path.startsWith('/health')) &&
      isLoopbackAddress(request.socket?.remoteAddress)
    ) {
      return true;
    }

    const provided = request.header(ORIGIN_HEADER) ?? '';
    const expected = this.config.ORIGIN_SECRET ?? '';
    if (!expected || !safeEqual(provided, expected)) {
      throw new ForbiddenException('Origen no permitido');
    }
    return true;
  }
}
