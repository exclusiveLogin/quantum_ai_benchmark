/**
 * Подписант access-токенов: JWT HS256, алгоритм ФИКСИРУЕТСЯ на стороне проверки (S1).
 * alg=none, подмена алгоритма (RS256/HS384), чужая подпись, истёкший и «из будущего» (nbf)
 * токен — не проходят (S2/S3). Секрет — только из env (S8).
 */
import jwt from 'jsonwebtoken';
import type { TokenSignerPort } from '../domain/ports';

export class JwtTokenSigner implements TokenSignerPort {
  constructor(
    private readonly secret: string,
    private readonly ttlSec: number,
  ) {}

  sign(payload: { sub: string; email: string; role: string }): string {
    // В payload нет чувствительного: ни пароля, ни хеша, ни внутренних идентификаторов БД (S7).
    return jwt.sign({ email: payload.email, role: payload.role }, this.secret, {
      algorithm: 'HS256',
      subject: payload.sub,
      expiresIn: this.ttlSec,
    });
  }

  verify(token: string): { sub: string; email: string; role: string; exp: number } | null {
    try {
      const payload = jwt.verify(token, this.secret, {
        algorithms: ['HS256'], // жёстко: alg=none и подмена алгоритма отклоняются
        clockTolerance: 0,
      }) as jwt.JwtPayload;
      if (!payload.sub || typeof payload.exp !== 'number') return null;
      return {
        sub: String(payload.sub),
        email: typeof payload.email === 'string' ? payload.email : '',
        role: typeof payload.role === 'string' ? payload.role : 'user',
        exp: payload.exp,
      };
    } catch {
      return null;
    }
  }
}