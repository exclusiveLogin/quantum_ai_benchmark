// Аутентификация: регистрация, вход, ротация refresh, выход (API.md «Аутентификация»).
// Неверный вход отвечает одинаково для «нет такого email» и «неверный пароль».

import { randomUUID } from 'node:crypto';
import { User, Email, PasswordHasher } from '../domain/user/user';
import { UserRepository } from '../domain/ports';
import { JwtService, ACCESS_TTL_SEC } from '../infra/security/jwt.service';
import { RefreshStore } from '../infra/redis/refresh-store';
import { ConflictError, UnauthenticatedError, ValidationError } from './errors';
import { EventBus } from './event-bus';

export interface TokenPair { accessToken: string; expiresIn: number; refreshToken: string }
export interface PrincipalView { id: string; email: string; role: 'user' | 'admin' }

const INVALID_CREDENTIALS = 'неверные учётные данные';

// фиктивный хеш для «пользователя-которого-нет»: время ответа не выдаёт существование email
const DUMMY_HASH = '$2b$12$8k3z5x0YQeG6uJm4Wq2t1eZ9sN7pLcVbHfRdXaKjQwEyTuIoPnMlS';

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly jwt: JwtService,
    private readonly sessions: RefreshStore,
    private readonly hasher: PasswordHasher,
    private readonly bus: EventBus,
  ) {}

  /** Регистрация. Роль в теле игнорируется (S20): DTO берёт только email/пароль, роль даёт домен. */
  async register(emailRaw: unknown, passwordRaw: unknown): Promise<PrincipalView> {
    if (typeof emailRaw !== 'string') throw new ValidationError([{ field: 'email', rule: 'строка' }]);
    if (typeof passwordRaw !== 'string') throw new ValidationError([{ field: 'password', rule: 'строка' }]);

    const id = randomUUID();
    // правила email/пароля — в домене (User.register): длина ≥12, нормализация, формат хеша
    const user = await User.register(id, emailRaw, passwordRaw, this.hasher);
    try {
      await this.users.insert(user);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictError('email уже занят'); // уникальность — доменное правило повторa
      throw e;
    }
    await this.bus.publish(user.pullDomainEvents());
    return { id: user.id, email: user.email.value, role: user.role };
  }

  async login(emailRaw: unknown, passwordRaw: unknown): Promise<TokenPair> {
    if (typeof passwordRaw !== 'string' || passwordRaw.length === 0) {
      throw new ValidationError([{ field: 'password', rule: 'непустая строка' }]);
    }
    let email: Email;
    try {
      email = Email.from(emailRaw); // нормализация к нижнему регистру (C6)
    } catch {
      await this.hasher.verify(passwordRaw, DUMMY_HASH).catch(() => undefined);
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }

    const user = await this.users.findByEmail(email.value);
    if (!user) {
      await this.hasher.verify(passwordRaw, DUMMY_HASH).catch(() => undefined); // выравнивание времени
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }
    const ok = await user.verifyPassword(passwordRaw, this.hasher);
    if (!ok) throw new UnauthenticatedError(INVALID_CREDENTIALS);

    return this.issuePair(user);
  }

  /** Ротация refresh (S4/S5): старый токен гаснет; переиспользование — отзыв всей цепочки. */
  async refresh(refreshTokenRaw: unknown): Promise<TokenPair> {
    if (typeof refreshTokenRaw !== 'string' || refreshTokenRaw.length === 0 || refreshTokenRaw.length > 512) {
      throw new ValidationError([{ field: 'refreshToken', rule: 'непрозрачный токен до 512 символов' }]);
    }
    const res = await this.sessions.rotate(refreshTokenRaw);
    if (!res.ok) {
      // reuse: семья уже отозвана адаптером — access-токены этой цепочки перестают проходить guard
      throw new UnauthenticatedError('refresh отозван или недействителен');
    }
    const user = await this.users.findById(res.userId);
    if (!user) throw new UnauthenticatedError();

    return this.issuePair(user, res.familyId); // та же цепочка сессий
  }

  /** Выход: refresh отзывается; выданный access банится до конца своей жизни (S6). */
  async logout(refreshTokenRaw: unknown, access?: { jti: string; ttlSec: number }): Promise<void> {
    if (typeof refreshTokenRaw !== 'string' || refreshTokenRaw.length === 0) {
      throw new ValidationError([{ field: 'refreshToken', rule: 'непустая строка' }]);
    }
    await this.sessions.revokeToken(refreshTokenRaw);
    if (access?.jti) await this.sessions.denyAccessToken(access.jti, Math.max(1, access.ttlSec));
  }

  private async issuePair(user: User, familyId?: string): Promise<TokenPair> {
    const { token: refreshToken, familyId: sid } = await this.sessions.issue(user.id, familyId);
    const { token: accessToken } = this.jwt.sign({
      sub: user.id, role: user.role, tv: user.tokenVersion, sid,
    });
    return { accessToken, expiresIn: ACCESS_TTL_SEC, refreshToken };
  }

  /** Проверка живости access-токена guard'ом: подпись + бан jti + семья не отозвана. */
  async sessionAlive(payload: { sub: string; tv: number; jti: string; sid: string }): Promise<boolean> {
    if (await this.sessions.isAccessTokenDenied(payload.jti)) return false;
    if (await this.sessions.isFamilyRevoked(payload.sid)) return false;
    const user = await this.users.findById(payload.sub);
    if (!user) return false;
    return user.tokenVersion === payload.tv; // рост версии гасит все прежние access
  }

  async principal(id: string): Promise<PrincipalView> {
    const user = await this.users.findById(id);
    if (!user) throw new UnauthenticatedError();
    return { id: user.id, email: user.email.value, role: user.role };
  }
}
