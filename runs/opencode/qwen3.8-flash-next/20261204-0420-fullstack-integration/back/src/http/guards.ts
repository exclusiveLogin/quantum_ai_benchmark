// Гварды HTTP: аутентификация, роли, ограничение частоты (S19, S22, S29).
// Каждый эндпоинт проверяет права сам — guards навешаны явно на контроллеры/методы.

import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { JwtService, VerifiedAccess } from '../infra/security/jwt.service';
import { AuthService } from '../application/auth-service';
import { RateLimiter } from '../infra/redis/rate-limiter';
import { ForbiddenError, UnauthenticatedError } from '../application/errors';
import { setRequestUser } from '../observability';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { auth?: VerifiedAccess }
  }
}

function requestOf(ctx: ExecutionContext): Request {
  return ctx.switchToHttp().getRequest<Request>();
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = requestOf(ctx);
    const header = req.header('authorization') ?? '';
    if (!header.startsWith('Bearer ')) throw new UnauthenticatedError();

    let payload: VerifiedAccess;
    try {
      payload = this.jwt.verify(header.slice(7).trim()); // подпись + exp/nbf, alg зафиксирован (S1–S3)
    } catch {
      throw new UnauthenticatedError(); // причина только в лог, наружу — единый 401
    }

    if (!(await this.auth.sessionAlive(payload))) {
      throw new UnauthenticatedError('токен отозван'); // logout / отзыв цепочки (S5, S6)
    }

    req.auth = payload;
    setRequestUser(payload.sub);
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const auth = requestOf(ctx).auth;
    if (!auth) throw new UnauthenticatedError();
    if (auth.role !== 'admin') throw new ForbiddenError('/admin доступен только роли admin'); // S19
    return true;
  }
}

/** «Всё остальное» — 300 запросов в минуту на пользователя. */
@Injectable()
export class ReadLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = requestOf(ctx);
    await this.limiter.hit(`read:${req.auth?.sub ?? 'anon'}`, 300, 60);
    return true;
  }
}

/** Команды — 60 в минуту на пользователя. */
@Injectable()
export class CommandLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = requestOf(ctx);
    await this.limiter.hit(`cmd:${req.auth?.sub ?? 'anon'}`, 60, 60);
    return true;
  }
}

/** Вход — 10 попыток в минуту на IP+email. Email нормализуется: регистр лимит не обходит (C6). */
@Injectable()
export class LoginLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = requestOf(ctx);
    const email = String((req.body as { email?: unknown } | undefined)?.email ?? '')
      .trim().toLowerCase(); // нормализация до подсчёта (S29 «не обходится сменой регистра»)
    await this.limiter.hit(`login:${req.ip}:${email}`, 10, 60);
    return true;
  }
}
