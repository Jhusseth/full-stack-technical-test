import { Module } from '@nestjs/common';
import { UpsertCustomerUseCase } from './application/use-cases/upsert-customer.use-case';
import { CUSTOMER_REPOSITORY } from './application/ports/customer.repository.port';
import { PrismaCustomerRepository } from './infrastructure/prisma-customer.repository';
import { CustomersController } from './presentation/customers.controller';

@Module({
  controllers: [CustomersController],
  providers: [
    UpsertCustomerUseCase,
    { provide: CUSTOMER_REPOSITORY, useClass: PrismaCustomerRepository },
  ],
  exports: [CUSTOMER_REPOSITORY],
})
export class CustomersModule {}
