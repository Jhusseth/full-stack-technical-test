import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { CustomersModule } from './modules/customers/customers.module';
import { DeliveriesModule } from './modules/deliveries/deliveries.module';
import { ProductsModule } from './modules/products/products.module';
import { TransactionsModule } from './modules/transactions/transactions.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { AppConfigModule } from './shared/config/config.module';
import { APP_CONFIG, type AppConfig } from './shared/config/configuration';
import { HealthModule } from './shared/health/health.module';
import { buildLoggerParams } from './shared/logging/logger.config';
import { MetricsController } from './shared/metrics/metrics.controller';
import { MetricsInterceptor } from './shared/metrics/metrics.interceptor';
import { MetricsModule } from './shared/metrics/metrics.module';
import { OriginVerifyGuard } from './shared/origin/origin-verify.guard';
import { PrismaModule } from './shared/prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    LoggerModule.forRoot(buildLoggerParams()),
    AppConfigModule,
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        throttlers: [
          {
            name: 'default',
            ttl: config.RATE_LIMIT_TTL_MS,
            limit: config.RATE_LIMIT_LIMIT,
          },
        ],
      }),
    }),
    PrismaModule,
    MetricsModule,
    ProductsModule,
    CustomersModule,
    TransactionsModule,
    DeliveriesModule,
    WebhooksModule,
    HealthModule,
  ],
  controllers: [MetricsController],
  providers: [
    { provide: APP_GUARD, useClass: OriginVerifyGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
  ],
})
export class AppModule {}
