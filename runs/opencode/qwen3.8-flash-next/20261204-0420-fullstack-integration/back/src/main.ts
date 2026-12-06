// Точка входа: конфиг из env (падение на старте при отсутствии секретов), миграции и seed
// до открытия порта, единый формат ошибок, лимит тела 256 КБ, защитные заголовки.

import 'reflect-metadata';
import express, { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './infra/config/env';
import { buildContainer } from './container';
import { AllExceptionsFilter, errorBody } from './http/filters';
import { currentRequestId, log, newRequestId, runWithContext } from './observability';

async function bootstrap(): Promise<void> {
  const config = loadConfig(); // S8/S30: секреты только из env; значений в репозитории нет
  const container = await buildContainer(config); // миграции + seed до открытия порта (ACCEPTANCE «подготовка»)

  const app = await NestFactory.create<NestExpressApplication>(AppModule.forContainer(container), {
    logger: false, bodyParser: false,
  });
  const server = app.getHttpAdapter().getInstance() as express.Express;
  server.disable('x-powered-by'); // S28 — стек не раскрываем

  // requestId для каждого запроса (E5) + защитные заголовки на каждом ответе (S28);
  // путь с «..» отклоняется до маршрутизации (S14)
  app.use((req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    const requestId = newRequestId();
    runWithContext({ requestId, method: req.method, route: req.path }, () => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      res.removeHeader('Server');

      const raw = req.originalUrl ?? req.url;
      if (raw.includes('..') || raw.toLowerCase().includes('%2e%2e')) {
        res.status(400).json(errorBody('VALIDATION_FAILED', 'путь не должен содержать ..', requestId,
          [{ field: 'path', rule: 'без .. и абсолютных путей' }]));
        return;
      }
      next();
    });
  });

  // CORS — по списку из env, не «*» с credentials (S27)
  app.enableCors({
    origin: config.corsOrigins.length > 0 ? [...config.corsOrigins] : false,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'If-Match'],
    exposedHeaders: ['ETag'],
  });

  // тело не больше 256 КБ (S24); ошибки разбора — в едином формате (B7)
  const jsonParser = express.json({ limit: 256 * 1024 });
  app.use((req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    jsonParser(req, res, (err?: unknown) => {
      if (!err) return next();
      const e = err as { type?: string; status?: number };
      const requestId = currentRequestId();
      if (e.type === 'entity.too.large' || e.status === 413) {
        res.status(413).json(errorBody('VALIDATION_FAILED', 'размер тела превышает 256 КБ', requestId,
          [{ field: 'body', rule: 'до 256 КБ' }]));
        return;
      }
      if (e.type === 'entity.parse.failed' || err instanceof SyntaxError) {
        res.status(400).json(errorBody('VALIDATION_FAILED', 'тело не является корректным JSON', requestId,
          [{ field: 'body', rule: 'корректный JSON' }]));
        return;
      }
      next(err);
    });
  });

  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  await app.init();
  // несуществующий маршрут — тоже единый формат (B7)
  server.use((_req, res) => {
    res.status(404).json(errorBody('NOT_FOUND', 'нет ресурса', currentRequestId()));
  });

  await app.listen(config.port, '0.0.0.0');
  log.info('сервис запущен', { port: config.port });

  const shutdown = (signal: string): void => {
    log.info('остановка по сигналу', { signal });
    void Promise.allSettled([app.close(), container.queue.close(), container.db.close(), container.redis.quit().catch(() => undefined)])
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((e: unknown) => {
  // причина коротко и без секретов; стек — только если это не конфигурация (и так без путей наружу)
  log.error('сервис не запустился', { reason: String((e as Error)?.message ?? e).slice(0, 200) });
  process.exit(1);
});
