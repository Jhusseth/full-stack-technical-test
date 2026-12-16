import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { MetricsController } from './metrics.controller';
import { MetricsInterceptor } from './metrics.interceptor';
import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  it('registra todas las métricas y las expone en formato Prometheus', async () => {
    const metrics = new MetricsService();
    metrics.recordPayment('APPROVED');
    metrics.recordPayment('DECLINED');
    metrics.observeGatewayDuration(0.4);
    metrics.incGatewayErrors();
    metrics.observeHttpRequest('GET', '/products', 200, 0.1);
    metrics.incStockConflicts();
    metrics.incIdempotencyReplays();

    const text = await metrics.render();
    expect(text).toContain('payments_total{status="APPROVED"} 1');
    expect(text).toContain('payments_total{status="DECLINED"} 1');
    expect(text).toContain('payment_gateway_errors_total 1');
    expect(text).toContain('stock_conflicts_total 1');
    expect(text).toContain('idempotency_replays_total 1');
    expect(text).toContain('payment_gateway_duration_seconds');
    expect(text).toContain('http_request_duration_seconds');
    expect(metrics.contentType).toContain('text/plain');
  });
});

describe('MetricsInterceptor', () => {
  it('observa la duración de la petición al finalizar', async () => {
    const metrics = new MetricsService();
    const spy = jest.spyOn(metrics, 'observeHttpRequest');
    const interceptor = new MetricsInterceptor(metrics);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', route: { path: '/transactions' } }),
        getResponse: () => ({ statusCode: 201 }),
      }),
    } as unknown as ExecutionContext;

    await lastValueFrom(interceptor.intercept(context, { handle: () => of('ok') }));
    expect(spy).toHaveBeenCalledWith('POST', '/transactions', 201, expect.any(Number));
  });

  it('usa unknown como ruta si no hay route', async () => {
    const metrics = new MetricsService();
    const spy = jest.spyOn(metrics, 'observeHttpRequest');
    const interceptor = new MetricsInterceptor(metrics);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', path: '/metrics' }),
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as unknown as ExecutionContext;
    await lastValueFrom(interceptor.intercept(context, { handle: () => of(null) }));
    expect(spy).toHaveBeenCalledWith('GET', 'unknown', 200, expect.any(Number));
  });
});

describe('MetricsController', () => {
  it('responde las métricas a conexiones desde loopback', async () => {
    const controller = new MetricsController(new MetricsService());
    const setHeader = jest.fn();
    const send = jest.fn();
    const request = { socket: { remoteAddress: '127.0.0.1' } } as never;
    await controller.getMetrics(request, { setHeader, send } as never);
    expect(setHeader).toHaveBeenCalledWith('Content-Type', expect.stringContaining('text/plain'));
    expect(send).toHaveBeenCalledWith(expect.stringContaining('process_cpu_user_seconds_total'));
  });

  it.each(['10.0.0.4', '::ffff:10.0.0.4', ''])('rechaza con 403 la IP remota %p', async (ip) => {
    const controller = new MetricsController(new MetricsService());
    const request = { socket: { remoteAddress: ip } } as never;
    await expect(
      controller.getMetrics(request, { setHeader: jest.fn(), send: jest.fn() } as never),
    ).rejects.toThrow(ForbiddenException);
  });
});
