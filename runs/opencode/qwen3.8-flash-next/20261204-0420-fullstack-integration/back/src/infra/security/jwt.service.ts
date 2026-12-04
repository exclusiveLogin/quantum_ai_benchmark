// Access-токены: JWT HS256, алгоритм зафиксирован на стороне проверки (S1).
// `alg: none` и подмена алгоритма отклоняются: verify всегда с algorithms:['HS256'] (S2).
// exp обязателен (S3); nbf проверяется библиотекой. В payload — только sub/role/tv/jti (S7).

import { createHmac, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const ACCESS_TTL_SEC = 15 * 60; // 15 минут (API.md)

export interface AccessPayload {
  sub: string;      // id пользователя
  role: 'user' | 'admin';
  tv: number;       // версия токенов пользователя: рост отзывает все выданные access
  jti: string;      // уникальный id токена — для отзыва при logout
  sid: string;      // семья сессий (цепочка refresh): отзыв семьи гасит эти токены (S5)
}

/** Результат проверки: те же поля плюс exp — нужен для отзыва access-токена при logout (S6). */
export interface VerifiedAccess extends AccessPayload { readonly exp: number }

export class JwtService {
  constructor(private readonly secret: string, private readonly ttlSec: number = ACCESS_TTL_SEC) {}

  sign(payload: Omit<AccessPayload, 'jti'>): { token: string; jti: string; expiresAtSec: number } {
    const jti = randomUUID();
    const token = jwt.sign({ ...payload, jti }, this.secret, {
      algorithm: 'HS256',
      expiresIn: this.ttlSec,
    });
    return { token, jti, expiresAtSec: this.ttlSec };
  }

  /** Бросает JwtVerifyError при любой проблеме с токеном; наружу детали не уходят. */
  verify(token: string): VerifiedAccess {
    let decoded: string | jwt.JwtPayload;
    try {
      decoded = jwt.verify(token, this.secret, { algorithms: ['HS256'] }); // фиксированный список (S1/S2)
    } catch (e) {
      const name = (e as Error).name;
      if (name === 'TokenExpiredError') throw new JwtVerifyError('expired');
      if (name === 'NotBeforeError') throw new JwtVerifyError('notYetValid');
      throw new JwtVerifyError('invalid'); // в т.ч. bad signature, неверный alg
    }
    const p = decoded as jwt.JwtPayload;
    if (typeof p.sub !== 'string' || typeof p.jti !== 'string' || typeof p.tv !== 'number'
      || typeof p.sid !== 'string' || typeof p.exp !== 'number') {
      throw new JwtVerifyError('invalid'); // exp обязателен и проверяется (S3)
    }
    return { sub: p.sub, role: p.role === 'admin' ? 'admin' : 'user', tv: p.tv, jti: p.jti, sid: p.sid, exp: p.exp };
  }

  /** Подпись HMAC — ключ курсоров производим от секрета, но не тем же значением. */
  hmac(data: string): string {
    return createHmac('sha256', this.secret).update('cursor|').update(data).digest('base64url');
  }
}

export class JwtVerifyError extends Error {
  constructor(readonly reason: 'expired' | 'notYetValid' | 'invalid') { super(`jwt: ${reason}`); }
}
