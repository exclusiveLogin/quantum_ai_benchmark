// Служебные эндпоинты вне /api/v1 (ACCEPTANCE A2): живость и готовность (БД + Redis).

import { Controller, Get, Res } from '@nestjs/common';
import { Response } from 'express';
import { Redis } from 'ioredis';
import { Database } from '../../infra/db/database';
import { errorBody } from '../filters';
import { currentRequestId } from '../../observability';
import { APP_VERSION } from '../../version';

@Controller()
export class HealthController {
  constructor(private readonly db: Database, private readonly redis: Redis) {}

  /** Готовность не должна ждать зависшего драйвера: гонка с таймером. */
  private async within<T>(p: Promise<T>, ms: number): Promise<T | false> {
    return await Promise.race([p, new Promise<false>((r) => setTimeout(() => r(false), ms))]);
  }

  @Get('health')
  health(): { status: string; version: string } {
    // процесс жив — зависимостей не касаемся; версия — для E9 (откуда взялся контракт)
    return { status: 'ok', version: APP_VERSION };
  }

  @Get('api/v1/health')
  healthAliased(): { status: string; version: string } {
    return this.health();
  }

  @Get('health/ready')
  async ready(@Res() res: Response): Promise<void> {
    const dbOk = await this.within(this.db.ping(), 1000);
    let redisOk = false;
    try { redisOk = (await this.within(this.redis.ping(), 1000)) === 'PONG'; } catch { /* ниже */ }

    if (dbOk && redisOk) {
      res.json({ status: 'ready', db: true, redis: true });
      return;
    }
    res.status(503).json(errorBody('INTERNAL', 'сервис не готов', currentRequestId(), [
      { field: 'db', rule: dbOk ? 'ок' : 'не отвечает' },
      { field: 'redis', rule: redisOk ? 'ок' : 'не отвечает' },
    ]));
  }

  @Get('api/v1/health/ready')
  async readyAliased(@Res() res: Response): Promise<void> {
    await this.ready(res);
  }
}
