import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** Métricas Prometheus de la aplicación. */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  private readonly paymentsTotal = new Counter({
    name: 'payments_total',
    help: 'Pagos procesados por estado final',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });

  private readonly gatewayDuration = new Histogram({
    name: 'payment_gateway_duration_seconds',
    help: 'Duración de la llamada a la pasarela de pagos',
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 8],
    registers: [this.registry],
  });

  private readonly gatewayErrors = new Counter({
    name: 'payment_gateway_errors_total',
    help: 'Errores de comunicación o rechazos de la pasarela',
    registers: [this.registry],
  });

  private readonly httpDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duración de las peticiones HTTP',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [this.registry],
  });

  private readonly stockConflicts = new Counter({
    name: 'stock_conflicts_total',
    help: 'Pagos aprobados sin stock disponible (compensados con VOIDED)',
    registers: [this.registry],
  });

  private readonly idempotencyReplays = new Counter({
    name: 'idempotency_replays_total',
    help: 'Reintentos que devolvieron una transacción ya existente',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  recordPayment(status: string): void {
    this.paymentsTotal.inc({ status });
  }

  observeGatewayDuration(seconds: number): void {
    this.gatewayDuration.observe(seconds);
  }

  incGatewayErrors(): void {
    this.gatewayErrors.inc();
  }

  observeHttpRequest(method: string, route: string, status: number, seconds: number): void {
    this.httpDuration.observe({ method, route, status: String(status) }, seconds);
  }

  incStockConflicts(): void {
    this.stockConflicts.inc();
  }

  incIdempotencyReplays(): void {
    this.idempotencyReplays.inc();
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }
}
