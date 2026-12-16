import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { DELIVERY_REPOSITORY } from './application/ports/delivery.repository.port';
import { GetDeliveryUseCase } from './application/use-cases/get-delivery.use-case';
import { PrismaDeliveryRepository } from './infrastructure/prisma-delivery.repository';
import { DeliveriesController } from './presentation/deliveries.controller';

@Module({
  imports: [TransactionsModule],
  controllers: [DeliveriesController],
  providers: [
    GetDeliveryUseCase,
    { provide: DELIVERY_REPOSITORY, useClass: PrismaDeliveryRepository },
  ],
})
export class DeliveriesModule {}
