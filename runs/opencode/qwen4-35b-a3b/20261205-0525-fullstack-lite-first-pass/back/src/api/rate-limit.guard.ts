/**
 * Rate limit (S29): вход — 10/мин на IP+email; команды — 60/мин на пользователя;
 * остальное — 300/мин. Превышение — 429 RATE_LIMITED с Retry-After.
 * Лимит не обходится сменой регистра email: ключ нормализуется (lowercase).
 */
import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { DomainError } from '../domain/errors';
import { wiring } from '../wiring';
import type { RateLimiterPort } from '../domain/ports';

export type RateScope = 'login' | 'commands' | 'other';

const LIMITS: Record<RateScope, { limit: number; windowSec: number }> = {
  login: { limit: 10, windowSec: 60 },
  commands: { limit: 60, windowSec: 60 },
  other: { limit: 300, windowSec: 60 },
};

@Injectable()
export class RateLimitGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<{
      method: string;
      path: string;
      ip: string;
      user?: { sub: string };
      body?: Record<string, unknown>;
    }>();

    const scope: RateScope =
      req.path.includes('/auth/login') ? 'login'
      : isCommand(req) ? 'commands'
      : 'other';

    // Ключ: пользователь (если вошёл) или IP; для входа — ещё и нормализованный email.
    const who = req.user?.sub ?? req.ip ?? 'anonymous';
    let key = `${scope}:${who}`;
    if (scope === 'login') {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      key = `login:${req.ip ?? 'anonymous'}:${email}`;
    }

    const { allowed, retryAfterSec } = await wiring().limiter.hit(key, LIMITS[scope].limit, LIMITS[scope].windowSec);
    if (!allowed) {
      const err = new DomainError('RATE_LIMITED', 'превышен лимит запросов') as DomainError & { retryAfterSec?: number };
      err.retryAfterSec = retryAfterSec;
      throw err;
    }
    return true;
  }
}

function isCommand(req: { method: string; path: string }): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.path.startsWith('/api/v1/cores');
}