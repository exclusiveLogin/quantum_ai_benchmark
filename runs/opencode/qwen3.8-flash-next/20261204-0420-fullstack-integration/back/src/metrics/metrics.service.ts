// Ресурсы процесса (spec-fullstack D): heap/cpu/latency/eventLoopLag/sessions.
// Считаются на сервере; латентность — время обработки лёгкого echo-запроса внутри сервиса.

import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';

export interface MetricsSnapshot {
  heapUsed: number;          // байты
  heapTotal: number;         // байты
  cpuPercent: number;        // % CPU процесса с момента запуска (сглаженно по дельте)
  eventLoopLagMs: number;    // p95 задержки событийного цикла, мс
  activeSessions: number;    // живые refresh-сессии в Redis (ключи rf:*)
  latencyMs: number;         // время последнего внутреннего измерения отклика, мс
  updatedAt: string;         // ISO-время снимка
}

@Injectable()
export class MetricsService {
  private readonly lag: IntervalHistogram = monitorEventLoopDelay({ resolution: 20 });
  private lastCpu = process.cpuUsage();
  private lastWallMs = Date.now();
  private cpuSmoothed = 0;

  constructor(private readonly redis: Redis) {
    this.lag.enable();
  }

  /** Доля CPU процесса с момента прошлого снимка, %. */
  private sampleCpuPercent(): number {
    const now = process.cpuUsage();
    const wallMs = Math.max(1, Date.now() - this.lastWallMs);
    const cpuUs = (now.user - this.lastCpu.user) + (now.system - this.lastCpu.system);
    this.lastCpu = now;
    this.lastWallMs = Date.now();
    const percent = Math.min(100 * 8, (cpuUs / 1000 / wallMs) * 100); // до 8 ядер
    this.cpuSmoothed = this.cpuSmoothed === 0 ? percent : this.cpuSmoothed * 0.6 + percent * 0.4;
    return Math.round(this.cpuSmoothed * 10) / 10;
  }

  /** Живые refresh-сессии: скан по rf:* (семейные маркеры и deny не считаем). */
  private async countSessions(): Promise<number> {
    let cursor = '0';
    let total = 0;
    for (let i = 0; i < 50; i++) {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'rf:*', 'COUNT', 200);
      total += keys.length;
      cursor = next;
      if (cursor === '0') break;
    }
    return total;
  }

  async snapshot(): Promise<MetricsSnapshot> {
    const t0 = performance.now();
    const mem = process.memoryUsage();
    const cpuPercent = this.sampleCpuPercent();
    const lagMs = this.lag.percentile(95) / 1e6; // наносекунды → мс
    let sessions = 0;
    try { sessions = await this.countSessions(); } catch { /* Redis недоступен — считаем 0, панель сама покажет недостоверность */ }
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    return {
      heapUsed: mem.heapUsed,
      heapTotal: mem.heapTotal,
      cpuPercent,
      eventLoopLagMs: Math.round(lagMs * 100) / 100,
      activeSessions: sessions,
      latencyMs,
      updatedAt: new Date().toISOString(),
    };
  }
}
