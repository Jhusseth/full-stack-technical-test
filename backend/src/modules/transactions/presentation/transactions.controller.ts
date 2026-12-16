import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/configuration';
import { unwrapResult } from '../../../shared/result/unwrap';
import { ConfirmPaymentUseCase } from '../application/use-cases/confirm-payment.use-case';
import { CreateTransactionUseCase } from '../application/use-cases/create-transaction.use-case';
import { GetTransactionUseCase } from '../application/use-cases/get-transaction.use-case';
import type { Transaction } from '../domain/transaction';
import { buildWidgetConfig, type PaymentWidgetConfig } from '../domain/widget-config';
import { ConfirmPaymentDto } from './dto/confirm-payment.dto';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { presentTransaction, type TransactionResponse } from './transaction.presenter';

@ApiTags('transactions')
@Controller('transactions')
export class TransactionsController {
  constructor(
    private readonly createTransaction: CreateTransactionUseCase,
    private readonly confirmPayment: ConfirmPaymentUseCase,
    private readonly getTransaction: GetTransactionUseCase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** El widget de pago solo tiene sentido mientras la transacción está PENDING. */
  private widgetFor(transaction: Transaction): PaymentWidgetConfig | null {
    if (!transaction.isPayable()) {
      return null;
    }
    return buildWidgetConfig(transaction, {
      scriptUrl: this.config.PAYMENT_GATEWAY_WIDGET_URL,
      publicKey: this.config.PAYMENT_GATEWAY_PUBLIC_KEY,
      integritySecret: this.config.PAYMENT_GATEWAY_INTEGRITY_SECRET,
    });
  }

  private present(transaction: Transaction): TransactionResponse {
    return presentTransaction(transaction, this.widgetFor(transaction));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Crea una transacción PENDING con las líneas del carrito, recalcula importes y devuelve la configuración del widget de pago',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID de 8 a 64 caracteres' })
  @ApiResponse({ status: 201, description: 'Transacción creada (Location apunta al recurso)' })
  @ApiResponse({ status: 200, description: 'Reintento idempotente: misma transacción' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED / INVALID_IDEMPOTENCY_KEY' })
  @ApiResponse({ status: 404, description: 'PRODUCT_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'OUT_OF_STOCK / IDEMPOTENCY_KEY_REUSED' })
  async create(
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateTransactionDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TransactionResponse> {
    const result = await unwrapResult(
      this.createTransaction.execute({
        idempotencyKey,
        items: dto.items,
        customer: dto.customer,
        delivery: dto.delivery,
      }),
      request.originalUrl,
    );
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    response.setHeader('Location', `/api/v1/transactions/${result.transaction.id}`);
    return this.present(result.transaction);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Estado actual de la transacción (recuperación tras refresh)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Transacción' })
  @ApiResponse({ status: 404, description: 'TRANSACTION_NOT_FOUND' })
  async getById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() request: Request,
  ): Promise<TransactionResponse> {
    const transaction = await unwrapResult(this.getTransaction.execute(id), request.originalUrl);
    return this.present(transaction);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Verifica en la pasarela el pago hecho en el widget y aplica el resultado (stock/entrega/estado)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Transacción con su estado verificado' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 404, description: 'TRANSACTION_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'ALREADY_PROCESSED / GATEWAY_TRANSACTION_MISMATCH' })
  @ApiResponse({ status: 502, description: 'GATEWAY_UNAVAILABLE (la transacción queda PENDING)' })
  async confirm(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ConfirmPaymentDto,
    @Req() request: Request,
  ): Promise<TransactionResponse> {
    const transaction = await unwrapResult(
      this.confirmPayment.execute({
        transactionId: id,
        gatewayTransactionId: dto.gatewayTransactionId,
      }),
      request.originalUrl,
    );
    return this.present(transaction);
  }
}
