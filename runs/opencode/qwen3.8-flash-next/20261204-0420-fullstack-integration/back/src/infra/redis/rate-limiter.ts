// Redis: клиент + ограничение частоты (S29). Окно фиксированное, атомарно через Lua —
// счётчик и TTL не разъезжаются при гонке.

import { Redis } from 'ioredis';
import { log } from '../../observability';

const INCR_WINDOW = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {c, redis.call('PTTL', KEYS[1])}
`;

export class RateLimiter {
  constructor(private readonly redis: Redis) {}

  /** true — пропускать; иначе бросает Retry-After (секунды до конца окна). */
  async hit(bucket: string, limit: number, windowSec: number): Promise<void> {
    const key = `rl:${bucket}`;
    const res = await this.redis.eval(INCR_WINDOW, 1, key, String(windowSec * 1000)) as [number, number];
    const [count, pttl] = [Number(res[0]), Number(res[1])];
    if (count > limit) {
      const { RateLimitedError } = await import('../../application/errors');
      throw new RateLimitedError(Math.max(1, Math.ceil(pttl / 1000)));
    }
  }

  async ping(): Promise<boolean> {
    try { return (await this.redis.ping()) === 'PONG'; } catch (e) {
      log.warn('redis недоступен', { reason: (e as Error).message });
      return false;
    }
  }
}
