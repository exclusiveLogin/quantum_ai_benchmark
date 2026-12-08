/**
 * Служебные эндпоинты (API.md): /health — живость процесса, /health/ready — готовность
 * (БД и Redis отвечают). Версия сборки видна в /health (F12).
 */
import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { wiring } from '../../wiring';
import { query } from '../../infrastructure/pg';
import { pingRedis } from '../../infrastructure/redis';

const startedAt = Date.now();

@Controller()
export class HealthController {
  /** GET /health — 200, живость процесса + версия сборки (F12). */
  @Get('health')
  health() {
    const { config } = wiring();
    return {
      status: 'ok',
      version: config.buildVersion,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    };
  }

  /**
   * GET /health/ready — готовность: БД и Redis отвечают.
   * При отказе — 503 с честной структурой: что именно не отвечает (F6/F7: деградация видна).
   */
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const { config } = wiring();
    const checks: Record<string, boolean> = {};

    try {
      await query('SELECT 1');
      checks.database = true;
    } catch {
      checks.database = false;
    }
    checks.redis = await pingRedis(config);

    const ok = checks.database && checks.redis;
    res.status(ok ? 200 : 503);
    return { status: ok ? 'ready' : 'degraded', checks };
  }
}