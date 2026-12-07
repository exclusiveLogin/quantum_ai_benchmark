/**
 * Точка входа сервиса: конфиг → пул БД → миграции (идемпотентные, F2) → сеем домен →
 * сборка зависимостей (wiring) → поллер outbox → NestJS (роуты, middleware, фильтр ошибок) →
 * воркер-потребитель очереди отдельным процессом → graceful shutdown (F5).
 *
 * Порядок раскатки (README, F1): сборка → миграции → запуск → готовность → smoke.
 * Миграции и сеем идемпотентны: повторный запуск состояние не ломает (A3/A4).
 */
import 'reflect-metadata';
import path from 'node:path';
import { fork } from 'node:child_process';
import {
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import { loadConfig, type Config } from './config';
import { initPool, closePool } from './infrastructure/pg';
import { runMigrations } from './infrastructure/migrate';
import { seed } from './infrastructure/seed';
import {
  PgCoreRepository,
  PgUserRepository,
  PgTelemetryRepository,
  PgSessionRepository,
  PgIdempotencyRepository,
  PgOutboxRepository,
} from './infrastructure/repos.pg';
import { InMemoryCache } from './infrastructure/cache';
import { JwtTokenSigner } from './infrastructure/jwt';
import { BcryptHasher } from './infrastructure/hash';
import { RedisRateLimiter, closeRedis, pingRedis } from './infrastructure/redis';
import { initAmqp, closeAmqp, publishEvent } from './infrastructure/rabbit';
import { OutboxPublisher } from './infrastructure/outbox-publisher';
import { AuthService } from './application/auth-service';
import { MessageBus } from './application/bus';
import { registerCommands } from './application/commands';
import { registerQueries } from './application/queries';
import { startEventLoopLagProbe } from './application/metrics-service';
import { initWiring } from './wiring';
import { AllExceptionsFilter } from './api/filters';
import { requestContextMiddleware, securityHeadersMiddleware } from './api/middleware';
import { AuthController } from './api/controllers/auth.controller';
import { CoresController } from './api/controllers/cores.controller';
import { SceneController } from './api/controllers/scene.controller';
import { AdminController } from './api/controllers/admin.controller';
import { HealthController } from './api/controllers/health.controller';
import { MetricsController } from './api/controllers/metrics.controller';

@Module({
  controllers: [
    AuthController,
    CoresController,
    SceneController,
    AdminController,
    HealthController,
    MetricsController,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // RequestHandler — обычная функция Express; Nest применяет её как middleware.
    consumer
      .apply(requestContextMiddleware, securityHeadersMiddleware)
      .forRoutes('*');
  }
}

async function bootstrap(): Promise<void> {
  const config: Config = loadConfig();

  // 1. БД: пул, миграции (идемпотентно), сеем домен.
  initPool(config);
  const migrations = await runMigrations();
  const seeded = await seed(config);
  console.log(JSON.stringify({
    level: 'info',
    msg: 'старт сервиса',
    version: config.buildVersion,
    migrations: migrations.applied.length ? migrations.applied : 'все применены ранее',
    skippedMigrations: migrations.skipped,
    seeded: seeded.seeded,
  }));

  // 2. Зависимости: репозитории, кеш, подписант, хешер, шина команд/запросов.
  const cores = new PgCoreRepository();
  const users = new PgUserRepository();
  const telemetry = new PgTelemetryRepository();
  const sessions = new PgSessionRepository();
  const idempotency = new PgIdempotencyRepository();
  const outbox = new PgOutboxRepository();

  const cache = new InMemoryCache();
  const signer = new JwtTokenSigner(config.jwtSecret, config.accessTtlSec);
  const hasher = new BcryptHasher();
  const auth = new AuthService(users, sessions, hasher, signer, config);
  const limiter = new RedisRateLimiter(config);

  const bus = new MessageBus();
  registerCommands(bus, { cores, telemetry, idempotency, cache });
  registerQueries(bus, { cores, telemetry, users, cache, cursorSecret: config.jwtSecret });

  // 3. Outbox-поллер: события уходят в очередь после фиксации; при отказе брокера ждут (F10).
  initAmqp(config);
  const publisher = new OutboxPublisher(outbox, { publish: publishEvent });
  publisher.start();

  // 4. Wiring: контроллеры и guard'ы берут зависимости отсюда.
  initWiring({ config, bus, auth, signer, limiter, cache, sessions, cursorSecret: config.jwtSecret });

  // 2.5. Прогрев Redis: первая команда при холодном соединении могла бы дать ложный
  //     «redis: false» в /health/ready сразу после старта. Ошибка прогрева не фатальна.
  pingRedis(config).catch(() => false);

  startEventLoopLagProbe();

  // 5. HTTP: NestJS. Тело запроса — свой парсер с лимитом 256 КБ (S24); встроенный выключен.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.use(express.json({ limit: '262144' }));
  app.set('trust proxy', 1); // один хоp — nginx фронт; IP клиента для rate limit (S29)
  // CORS по списку из env, не `*` вместе с credentials (S27). Токен — в заголовке, не в куках.
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || config.corsOrigins.includes(origin)) callback(null, true);
      else callback(new Error('CORS: источник не разрешён'));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'If-Match'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  });

  await app.listen(config.port);
  console.log(JSON.stringify({ level: 'info', msg: 'HTTP слушает', port: config.port }));

  // 6. Воркер очереди — отдельным процессом: его остановка не роняет API,
  //    события в durable-очереди ждут возврата (D7/F5).
  //    stdio: три канала + 'ipc' — fork требует IPC-канал, иначе фатальная ошибка.
  const worker = fork(path.join(__dirname, 'worker.js'), [], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env },
  });
  let workerExited = false;
  worker.on('exit', () => { workerExited = true; });

  // 7. Graceful shutdown (F5): доиграть запросы, доиграть событие воркера, закрыть соединения.
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ level: 'info', msg: 'graceful shutdown начат', signal }));

    // Воркер: SIGTERM → доиграть текущее сообщение → выйти (событие в очереди не потеряно).
    if (!workerExited) {
      worker.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          worker.kill('SIGKILL');
          resolve();
        }, 8000);
        worker.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    await publisher.stop(); // доиграть остаток outbox
    await app.close();      // доиграть запросы и закрыть HTTP
    await closeAmqp();
    await closeRedis();
    await closePool();
    console.log(JSON.stringify({ level: 'info', msg: 'graceful shutdown завершён' }));
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((e) => {
  console.error(JSON.stringify({
    level: 'fatal',
    msg: 'сервис не запущен',
    err: e instanceof Error ? e.message : String(e),
  }));
  process.exit(1);
});