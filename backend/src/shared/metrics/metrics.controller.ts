import { Controller, ForbiddenException, Get, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { isLoopbackAddress } from '../security/loopback';
import { MetricsService } from './metrics.service';

/**
 * /metrics solo responde a conexiones desde loopback (agente de CloudWatch en el host).
 * Las peticiones que llegan vía CloudFront/Caddy tienen otra IP remota y reciben 403.
 */
@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  async getMetrics(@Req() request: Request, @Res() response: Response): Promise<void> {
    if (!isLoopbackAddress(request.socket?.remoteAddress)) {
      throw new ForbiddenException('Métricas solo accesibles desde localhost');
    }
    response.setHeader('Content-Type', this.metrics.contentType);
    response.send(await this.metrics.render());
  }
}
