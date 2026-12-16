import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/configuration';
import { Throttle } from '@nestjs/throttler';

export interface GatewayPublicConfig {
  tokenizeUrl: string;
  publicKey: string;
}

@ApiTags('gateway')
@Controller('gateway')
export class GatewayConfigController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /**
   * Configuración pública mínima para que el navegador tokenice la tarjeta directamente contra
   * la pasarela: URL de tokenización y llave pública. Nunca expone llaves privadas ni secretos.
   */
  @Get('config')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Configuración pública de tokenización (URL de tokens y llave pública)',
  })
  @ApiResponse({ status: 200, description: 'Configuración pública (sin secretos)' })
  config_(): GatewayPublicConfig {
    return {
      tokenizeUrl: `${this.config.PAYMENT_GATEWAY_BASE_URL.replace(/\/$/, '')}/tokens/cards`,
      publicKey: this.config.PAYMENT_GATEWAY_PUBLIC_KEY,
    };
  }
}
