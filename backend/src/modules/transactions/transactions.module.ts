import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { ProductsModule } from '../products/products.module';
import { ConfirmPaymentUseCase } from './application/use-cases/confirm-payment.use-case';
import { CreateTransactionUseCase } from './application/use-cases/create-transaction.use-case';
import { GetTransactionUseCase } from './application/use-cases/get-transaction.use-case';
import { PayWithCardUseCase } from './application/use-cases/pay-with-card.use-case';
import { ApplyGatewayResultService } from './application/services/apply-gateway-result.service';
import { PAYMENT_GATEWAY } from './application/ports/payment-gateway.port';
import { TRANSACTION_REPOSITORY } from './application/ports/transaction.repository.port';
import { HttpPaymentGatewayAdapter } from './infrastructure/http-payment-gateway.adapter';
import { PrismaTransactionRepository } from './infrastructure/prisma-transaction.repository';
import { GatewayConfigController } from './presentation/gateway-config.controller';
import { TransactionsController } from './presentation/transactions.controller';

@Module({
  imports: [ProductsModule, CustomersModule],
  controllers: [TransactionsController, GatewayConfigController],
  providers: [
    CreateTransactionUseCase,
    PayWithCardUseCase,
    ConfirmPaymentUseCase,
    GetTransactionUseCase,
    ApplyGatewayResultService,
    { provide: TRANSACTION_REPOSITORY, useClass: PrismaTransactionRepository },
    { provide: PAYMENT_GATEWAY, useClass: HttpPaymentGatewayAdapter },
  ],
  exports: [TRANSACTION_REPOSITORY, PAYMENT_GATEWAY, GetTransactionUseCase],
})
export class TransactionsModule {}
