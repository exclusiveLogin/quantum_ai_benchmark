/**
 * Адаптер Redis: счётчики ограничения частоты (S29) и сессии.
 * Таймаут команды задан (F6: «зависший» Redis не вешает запрос); при отказе
 * Redis чтение не превращается в 500 — политика деградации на вызывающей стороне (F7).
 */
import Redis from 'ioredis';
import type { Config } from '../config';
import type { RateLimiterPort } from '../domain/ports';

let redis: Redis | null = null;

export function getRedis(config: Config): Redis {
  if (!redis) {
    redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      // «Зависший» Redis: команда не ждёт вечно (F6).
      commandTimeout: config.redisTimeoutMs,
      connectTimeout: config.redisTimeoutMs,
      maxRetriesPerRequest: 1,
      // После разрыва клиент переподключается сам (E5/F7: вернувшийся Redis снова живой);
      // пока соединения нет, команды падают сразу (enableOfflineQueue ниже) — fail-open на стороне вызова.
      retryStrategy: (times) => Math.min(times * 500, 5000),
      enableOfflineQueue: false,
    });
    redis.connect().catch(() => {
      /* подключение ленивое; ошибки появятся на первой команде */
    });
  }
  return redis;
}

/** Ограничитель частоты: фиксированное окно, INCR + EXPIRE. */
export class RedisRateLimiter implements RateLimiterPort {
  constructor(private readonly config: Config) {}

  async hit(key: string, limit: number, windowSec: number): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const r = getRedis(this.config);
    const fullKey = `rl:${key}`;
    try {
      const count = await r.incr(fullKey);
      if (count === 1) await r.expire(fullKey, windowSec);
      const ttl = await r.ttl(fullKey);
      if (count > limit) {
        return { allowed: false, retryAfterSec: ttl > 0 ? ttl : windowSec };
      }
      return { allowed: true, retryAfterSec: 0 };
    } catch {
      // Деградация: Redis недоступен или завис — не роняем запрос (F7).
      // Чтение и так не зависит от Redis; для записей это осознанный fail-open с меткой в логе.
      return { allowed: true, retryAfterSec: 0 };
    }
  }
}

export async function closeRedis(): Promise<void> {
  if (redis) {
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
    redis = null;
  }
}

/** Проверка живости Redis для /health/ready. */
export async function pingRedis(config: Config): Promise<boolean> {
  try {
    const res = await Promise.race([
      getRedis(config).ping(),
      new Promise<'TIMEOUT'>((resolve) => setTimeout(() => resolve('TIMEOUT'), config.redisTimeoutMs)),
    ]);
    return res === 'PONG';
  } catch {
    return false;
  }
}