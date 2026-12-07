/**
 * Метрики ресурсов (fullstack PROMPT §3): heap, cpu, latency, eventLoopLag, sessions —
 * с сервера; плюс счётчики кеша (F8/F9) и глубина очереди (F10). Доступ — по access-токену:
 * численность сессий и состояние процессов наружу без входа не отдаются.
 * «Недоступно» отличается от нуля: при отказе зависимости — -1 и пометка stale (H2).
 */
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { wiring } from '../../wiring';
import { JwtAuthGuard } from '../guards';
import { RateLimitGuard } from '../rate-limit.guard';
import { collectMetrics } from '../../application/metrics-service';
import { QUEUE_NAME } from '../../infrastructure/rabbit';
import type { AuthUser } from '../guards';

interface ReqWithUser extends Request {
  user?: AuthUser;
}

@Controller('api/v1/metrics')
@UseGuards(JwtAuthGuard, RateLimitGuard)
export class MetricsController {
  /** GET /api/v1/metrics — серверные метрики ресурсов. */
  @Get()
  async metrics(@Req() _req: ReqWithUser) {
    const { config, sessions, cache } = wiring();
    const base = await collectMetrics(sessions, config.buildVersion);

    // Глубина очереди: честно -1, если брокер недоступен (не ноль — ноль врёт).
    let queueDepth = -1;
    try {
      const { getChannel } = await import('../../infrastructure/rabbit');
      const ch = getChannel();
      if (ch) {
        const info = await ch.checkQueue(QUEUE_NAME);
        queueDepth = info.messageCount;
      }
    } catch {
      queueDepth = -1;
    }

    return {
      ...base,
      cache: cache.getStats(),
      queue: { depth: queueDepth },
    };
  }
}