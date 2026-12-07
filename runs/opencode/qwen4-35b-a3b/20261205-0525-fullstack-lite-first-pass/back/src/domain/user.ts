/**
 * Агрегат `User`: владелец ядер; email нормализован и уникален, пароль — только хеш,
 * роль — отдельная команда с проверкой прав. Модуль чист (D5).
 */
import { DomainError } from './errors';
import { Email, PasswordHash, Role } from './value-objects';

export interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  role: string;
  createdAt: Date;
}

export interface UserEvent {
  type: 'UserRegistered' | 'UserRoleChanged' | 'SessionIssued' | 'SessionRevoked';
  userId: string;
  at: string;
  data: Record<string, unknown>;
}

export class User {
  private constructor(
    readonly id: string,
    private email: Email,
    private passwordHash: PasswordHash,
    private role: Role,
    readonly createdAt: Date,
  ) {}

  /** Регистрация: роль берётся только из домена (`user`), НЕ из ввода (S20: эскалация отклоняется). */
  static register(id: string, emailRaw: unknown, passwordHash: string): User {
    const email = Email.of(emailRaw);
    const hash = PasswordHash.of(passwordHash);
    return new User(id, email, hash, Role.of('user'), new Date());
  }

  static fromRow(row: UserRow): User {
    return new User(
      row.id,
      Email.of(row.email),
      PasswordHash.of(row.passwordHash),
      Role.of(row.role),
      row.createdAt,
    );
  }

  get emailValue(): string {
    return this.email.value;
  }

  get roleValue(): 'user' | 'admin' {
    return this.role.value;
  }

  get hashValue(): string {
    return this.passwordHash.value;
  }

  isAdmin(): boolean {
    return this.role.value === 'admin';
  }

  /** Смена роли — отдельная команда (вызывается из admin-обработчика с проверкой прав). */
  changeRole(newRole: unknown, events: UserEvent[]): void {
    const role = Role.of(newRole);
    if (role.value === this.role.value) return; // повтор идемпотентен
    this.role = role;
    events.push({
      type: 'UserRoleChanged',
      userId: this.id,
      at: new Date().toISOString(),
      data: { role: role.value },
    });
  }

  /** Публичное представление — без хеша и без внутренних подробностей (S7/S10). */
  toPublic() {
    return { id: this.id, email: this.email.value, role: this.role.value };
  }

  /** Проверка пароля при входе: одинаковый текст ошибки для «нет такого email» и «неверный пароль». */
  static invalidCredentials(): DomainError {
    return new DomainError('UNAUTHENTICATED', 'неверный email или пароль');
  }
}