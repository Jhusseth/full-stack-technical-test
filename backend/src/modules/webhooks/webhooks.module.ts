import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { ProcessWebhookUseCase } from './application/use-cases/process-webhook.use-case';
import { WebhooksController } from './presentation/webhooks.controller';

@Module({
  imports: [TransactionsModule],
  controllers: [WebhooksController],
  providers: [ProcessWebhookUseCase],
})
export class WebhooksModule {}
