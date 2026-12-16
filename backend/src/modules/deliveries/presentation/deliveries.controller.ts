import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { unwrapResult } from '../../../shared/result/unwrap';
import { GetDeliveryUseCase } from '../application/use-cases/get-delivery.use-case';

export interface DeliveryResponse {
  id: string;
  transactionId: string;
  addressLine: string;
  city: string;
  department: string;
  postalCode: string | null;
  notes: string | null;
  status: string;
}

@ApiTags('deliveries')
@Controller('transactions')
export class DeliveriesController {
  constructor(private readonly getDelivery: GetDeliveryUseCase) {}

  @Get(':id/delivery')
  @ApiOperation({ summary: 'Entrega asignada a la transacción' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Entrega' })
  @ApiResponse({ status: 404, description: 'TRANSACTION_NOT_FOUND' })
  async getByTransaction(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() request: Request,
  ): Promise<DeliveryResponse> {
    const delivery = await unwrapResult(this.getDelivery.execute(id), request.originalUrl);
    return { ...delivery };
  }
}
