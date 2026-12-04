// Адаптер репозитория User. Пароль в БД — только хеш bcrypt/argon2id (C9); наружу не отдаётся.

import { Database } from '../database';
import { UserRepository } from '../../../domain/ports';
import { User } from '../../../domain/user/user';

interface UserRow { id: string; email: string; password_hash: string; role: string; token_version: number }

function rowToUser(row: UserRow): User {
  return User.reconstitute(row.id, row.email, row.password_hash, row.role, row.token_version);
}

export class PgUserRepository implements UserRepository {
  constructor(private readonly db: Database) {}

  async findByEmail(email: string): Promise<User | null> {
    const r = await this.db.query(
      'SELECT id, email, password_hash, role, token_version FROM users WHERE email = $1', [email]);
    return r.rowCount ? rowToUser(r.rows[0] as UserRow) : null;
  }

  async findById(id: string): Promise<User | null> {
    const r = await this.db.query(
      'SELECT id, email, password_hash, role, token_version FROM users WHERE id = $1', [id]);
    return r.rowCount ? rowToUser(r.rows[0] as UserRow) : null;
  }

  async insert(user: User): Promise<void> {
    await this.db.query(
      'INSERT INTO users (id, email, password_hash, role, token_version) VALUES ($1,$2,$3,$4,$5)',
      [user.id, user.email.value, user.passwordHash.value, user.role, user.tokenVersion]);
  }

  async update(user: User): Promise<void> {
    await this.db.query(
      'UPDATE users SET role = $1, token_version = $2 WHERE id = $3',
      [user.role, user.tokenVersion, user.id]);
  }
}
