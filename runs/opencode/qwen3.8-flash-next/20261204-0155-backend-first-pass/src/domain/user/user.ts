// Агрегат User: email нормализован и уникален (уникальность — индекс БД + проверка приложения),
// пароль только хешем (argon2id/bcrypt), роль user|admin, смена роли — отдельная команда.
// Минимальная длина пароля 12 проверяется ДОМЕНОМ (S11), не только DTO.

import { AggregateRoot, DomainError, assert } from '../shared';
import { events } from '../events';

export class Email {
  private constructor(readonly value: string) {}
  static readonly RULE = 'корректный email, нормализуется к нижнему регистру';
  static from(raw: unknown): Email {
    assert(typeof raw === 'string' && raw.length <= 254, 'email', 'email: строка до 254 символов');
    const normalized = (raw as string).trim().toLowerCase();
    // rate-limit и поиск — по нормализованному значению: смена регистра не обходит ограничения (C6)
    assert(/^[^\s@,;"'\\]+@[^\s@.,;:"'\\]+\.[A-Za-z][A-Za-z0-9-]*$/.test(normalized), 'email', `email: ${Email.RULE}`);
    return new Email(normalized);
  }
}

export type RoleName = 'user' | 'admin';

export class Role {
  private constructor(readonly value: RoleName) {}
  static readonly RULE = 'user или admin';
  static from(raw: unknown): Role {
    assert(raw === 'user' || raw === 'admin', 'role', `роль: ${Role.RULE}`);
    return new Role(raw as RoleName);
  }
}

/** Хеш пароля: домен принимает только bcrypt/argon2id — слабый хеш не сможет существовать в модели (S9). */
export class PasswordHash {
  private constructor(readonly value: string) {}
  static readonly RULE = 'bcrypt ($2a$/$2b$) или argon2id';
  static from(raw: unknown): PasswordHash {
    assert(typeof raw === 'string', 'passwordHash', 'хеш должен быть строкой');
    const v = raw as string;
    assert(/^\$2[aby]\$\d{2}\$/.test(v) || /^\$argon2id\$/.test(v), 'passwordHash', `хеш пароля: ${PasswordHash.RULE}`);
    return new PasswordHash(v);
  }
}

/** Порт хеширования: реализация — инфраструктура. Домен не знает, чем именно хешируют. */
export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(plain: string, hash: string): Promise<boolean>;
}

export const PASSWORD_MIN_LENGTH = 12;

export class User extends AggregateRoot {
  private constructor(
    readonly id: string,
    public readonly email: Email,
    public readonly passwordHash: PasswordHash,
    private roleV: Role,
    /** версия токенов: рост отзывает все выданные access-токены (logout/компрометация) */
    public tokenVersion: number,
  ) {
    super();
  }

  static async register(id: string, emailRaw: unknown, passwordRaw: unknown, hasher: PasswordHasher): Promise<User> {
    const email = Email.from(emailRaw);
    assert(typeof passwordRaw === 'string', 'password', 'пароль должен быть строкой');
    // правило длины — в домене (S11): даже прямой вызов агрегата не примет короткий пароль
    assert((passwordRaw as string).length >= PASSWORD_MIN_LENGTH, 'password',
      `минимальная длина пароля ${PASSWORD_MIN_LENGTH} символов`);
    const hash = PasswordHash.from(await hasher.hash(passwordRaw as string));
    const user = new User(id, email, hash, Role.from('user'), 1);
    user.raise(events.userRegistered(id, email.value, 'user'));
    return user;
  }

  static reconstitute(id: string, email: string, passwordHash: string, role: string, tokenVersion: number): User {
    return new User(id, Email.from(email), PasswordHash.from(passwordHash), Role.from(role), tokenVersion);
  }

  get role(): RoleName {
    return this.roleV.value;
  }

  /** Смена роли — отдельная операция; права проверяет приложение (команда с проверкой роли администратора). */
  changeRole(newRole: unknown): void {
    const r = Role.from(newRole);
    if (r.value === this.roleV.value) return;
    this.roleV = r;
    this.raise(events.userRoleChanged(this.id, r.value));
  }

  async verifyPassword(plain: string, hasher: PasswordHasher): Promise<boolean> {
    return hasher.verify(plain, this.passwordHash.value);
  }

  /** Отзыв всех выданных access-токенов (logout, отзыв цепочки refresh). */
  bumpTokenVersion(): void {
    this.tokenVersion += 1;
  }
}
