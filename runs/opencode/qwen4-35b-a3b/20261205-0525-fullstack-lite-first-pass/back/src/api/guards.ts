/**
 * Guard аутентификации: access-токен из `Authorization: Bearer`.
 * Подпись проверяется всегда; alg фиксируется (HS256) — alg=none и подмена алгоритма отклоняются (S1/S2).
 * Просроченный/чужой/«из будущего» (nbf) токен — 401 UNAUTHENTICATED.
 */
import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { DomainError } from '../domain/errors';
import { wiring } from '../wiring';
import type { TokenSignerPort } from '../domain/ports';

export interface AuthUser {
  sub: string;
  email: string;
  role: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const header = req.headers['authorization'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw || !raw.startsWith('Bearer ')) {
      throw new DomainError('UNAUTHENTICATED', 'нужен заголовок Authorization: Bearer <accessToken>');
    }
    const payload = wiring().signer.verify(raw.slice('Bearer '.length));
    if (!payload) {
      throw new DomainError('UNAUTHENTICATED', 'токен не прошёл проверку');
    }
    // Пользователь запроса — в объекте запроса для контроллеров.
    (req as unknown as { user: AuthUser }).user = { sub: payload.sub, email: payload.email, role: payload.role };
    return true;
  }
}

/** Проверка роли admin для /admin/* (S19): попытка из-под user — 403 FORBIDDEN. */
@Injectable()
export class AdminGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<{ user?: AuthUser }>();
    if (!req.user || req.user.role !== 'admin') {
      throw new DomainError('FORBIDDEN', 'нужна роль admin');
    }
    return true;
  }
}