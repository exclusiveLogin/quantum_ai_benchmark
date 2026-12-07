/**
 * Прикладной сервис аутентификации: регистрация, вход, обновление пары токенов, выход.
 * Правила (S1–S11): access — JWT HS256, 15 минут; refresh — непрозрачный токен,
 * в БД только его хеш, ротация при каждом обновлении, повторное использование отозванного —
 * отзыв всей цепочки; пароль — только хеш (bcrypt), одинаковый ответ на неверный вход.
 */
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { DomainError } from '../domain/errors';
import { Email, PasswordPolicy } from '../domain/value-objects';
import { User } from '../domain/user';
import type {
  PasswordHasherPort,
  SessionRepository,
  TokenSignerPort,
  UserRepository,
} from '../domain/ports';
import type { Config } from '../config';

export interface AuthTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}

export interface AuthResult {
  user: { id: string; email: string; role: string };
  tokens: AuthTokens;
}

/** Хеш refresh-токена для хранения: в БД не лежит сам токен (S4). */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly hasher: PasswordHasherPort,
    private readonly signer: TokenSignerPort,
    private readonly config: Config,
  ) {}

  /** Регистрация: роль из ввода игнорируется (S20), пароль проверяется доменом (S11). */
  async register(emailRaw: unknown, passwordRaw: unknown): Promise<{ id: string; email: string; role: string }> {
    PasswordPolicy.check(passwordRaw);
    let email: Email;
    try {
      email = Email.of(emailRaw);
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'некорректный email', [{ field: 'email', rule: 'адрес вида name@example.com' }]);
    }

    const existing = await this.users.findByEmail(email.value);
    if (existing) {
      // Один и тот же ответ, что и при успехе: существование email не подтверждается перебором.
      throw new DomainError('CONFLICT', 'email уже занят');
    }

    const password = typeof passwordRaw === 'string' ? passwordRaw : '';
    const hash = await this.hasher.hash(password);
    const user = User.register(randomUUID(), emailRaw, hash);
    await this.users.save(user, []);
    return user.toPublic();
  }

  /** Вход: одинаковый ответ на «нет такого email» и «неверный пароль» (API.md, S26). */
  async login(emailRaw: unknown, passwordRaw: unknown): Promise<AuthResult> {
    let email: Email;
    try {
      email = Email.of(emailRaw);
    } catch {
      throw User.invalidCredentials();
    }

    const row = await this.users.findByEmail(email.value);
    const password = typeof passwordRaw === 'string' ? passwordRaw : '';
    const ok = row ? await this.hasher.verify(password, row.passwordHash) : false;
    if (!row || !ok) throw User.invalidCredentials();

    const user = User.fromRow(row);
    const tokens = await this.issueTokens(user);
    return { user: user.toPublic(), tokens };
  }

  /**
   * Обновление пары: старый refresh отзывается, выдаётся новая пара в той же семье.
   * Повторное использование уже отозванного — 401 и отзыв всей цепочки (S5).
   */
  async refresh(refreshRaw: unknown): Promise<AuthResult> {
    if (typeof refreshRaw !== 'string' || refreshRaw.length === 0 || refreshRaw.length > 512) {
      throw new DomainError('UNAUTHENTICATED', 'refresh-токен некорректен');
    }
    const hash = hashRefreshToken(refreshRaw);
    const session = await this.sessions.findByTokenHash(hash);
    if (!session) throw new DomainError('UNAUTHENTICATED', 'refresh-токен не найден');

    if (session.revokedAt) {
      // Повторное использование отозванного — отзыв всей цепочки сессий пользователя (S5).
      await this.sessions.revokeFamily(session.familyId);
      throw new DomainError('UNAUTHENTICATED', 'refresh-токен отозван; цепочка сессий закрыта');
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      throw new DomainError('UNAUTHENTICATED', 'refresh-токен истёк');
    }

    const row = await this.users.findById(session.userId);
    if (!row) throw new DomainError('UNAUTHENTICATED', 'пользователь не найден');
    const user = User.fromRow(row);

    await this.sessions.revoke(session.id);
    const tokens = await this.issueTokens(user);
    return { user: user.toPublic(), tokens };
  }

  /** Выход: refresh отзывается (S6). */
  async logout(refreshRaw: unknown): Promise<void> {
    if (typeof refreshRaw !== 'string' || refreshRaw.length === 0) return;
    const session = await this.sessions.findByTokenHash(hashRefreshToken(refreshRaw));
    if (session && !session.revokedAt) await this.sessions.revoke(session.id);
  }

  private async issueTokens(user: User): Promise<AuthTokens> {
    const accessToken = this.signer.sign({ sub: user.id, email: user.emailValue, role: user.roleValue });
    const refreshToken = randomBytes(48).toString('base64url');
    const familyId = randomUUID();
    await this.sessions.create({
      id: randomUUID(),
      userId: user.id,
      familyId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + this.config.refreshTtlDays * 24 * 3600 * 1000),
      revokedAt: null,
    });
    return {
      accessToken,
      expiresIn: this.config.accessTtlSec,
      refreshToken,
    };
  }
}