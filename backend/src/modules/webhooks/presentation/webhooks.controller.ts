import { Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { unwrapResult } from '../../../shared/result/unwrap';
import {
  ProcessWebhookUseCase,
  type WebhookOutcome,
} from '../application/use-cases/process-webhook.use-case';

type RequestWithRawBody = Request & { rawBody?: string };

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly processWebhook: ProcessWebhookUseCase) {}

  @Post('payment-gateway')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Eventos de la pasarela (checksum HMAC-SHA256 de eventId + timestamp)',
  })
  @ApiHeader({ name: 'x-event-id', required: true })
  @ApiHeader({ name: 'x-event-timestamp', required: true })
  @ApiHeader({ name: 'x-event-checksum', required: true })
  @ApiResponse({ status: 200, description: 'Evento recibido' })
  @ApiResponse({ status: 401, description: 'INVALID_WEBHOOK_SIGNATURE' })
  async handle(
    @Req() request: RequestWithRawBody,
    @Headers('x-event-id') eventId: string | undefined,
    @Headers('x-event-timestamp') timestamp: string | undefined,
    @Headers('x-event-checksum') checksum: string | undefined,
  ): Promise<WebhookOutcome> {
    const rawBody =
      typeof request.rawBody === 'string' ? request.rawBody : JSON.stringify(request.body ?? {});
    return unwrapResult(
      this.processWebhook.execute({ rawBody, headers: { eventId, timestamp, checksum } }),
      request.originalUrl,
    );
  }
}
