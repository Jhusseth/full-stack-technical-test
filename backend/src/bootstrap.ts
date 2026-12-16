import { RequestMethod, ValidationPipe, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { APP_CONFIG, type AppConfig } from './shared/config/configuration';
import { GlobalExceptionFilter } from './shared/result/global-exception.filter';

export const MAX_BODY_SIZE = '16kb';

type RequestWithRawBody = Request & { rawBody?: string };

/**
 * Configuración HTTP compartida por main.ts y las pruebas de integración.
 * La app debe crearse con `bodyParser: false` para que este parser capture el cuerpo crudo.
 * Orden: trust proxy → headers de seguridad → body limitado → validación → filtro → prefijo.
 */
export function configureApp(app: INestApplication): AppConfig {
  const config = app.get<AppConfig>(APP_CONFIG);
  const express = app.getHttpAdapter().getInstance();

  express.set('trust proxy', config.TRUST_PROXY);
  express.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: [],
        },
      },
      hsts: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
      noSniff: true,
    }),
  );

  // Límite de tamaño del cuerpo (mitiga payloads gigantes) y captura del raw body
  // para verificar la firma HMAC de los webhooks sin reserializar.
  // Cabeceras que Helmet no emite por defecto y que CloudFront también refuerza en el borde.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      'Permissions-Policy',
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    );
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  app.use(
    json({
      limit: MAX_BODY_SIZE,
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'metrics', method: RequestMethod.GET }],
  });

  if (config.ENABLE_DOCS) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Checkout Platform API')
      .setDescription(
        'API de checkout con tarjeta. Importes en centavos. Errores como ProblemDetail (RFC 9457).',
      )
      .setVersion('1.0.0')
      .addServer('/api/v1')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  return config;
}
