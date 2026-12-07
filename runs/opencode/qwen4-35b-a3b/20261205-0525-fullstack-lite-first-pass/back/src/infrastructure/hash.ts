/**
 * Хешер паролей: bcrypt (S9: argon2id или bcrypt; md5/sha1/«свой» хеш запрещены).
 * Пароль никогда не логируется и не возвращается (S10).
 */
import bcrypt from 'bcryptjs';
import type { PasswordHasherPort } from '../domain/ports';

export class BcryptHasher implements PasswordHasherPort {
  async hash(password: string): Promise<string> {
    return bcrypt.hash(password, 10);
  }

  async verify(password: string, hash: string): Promise<boolean> {
    try {
      return await bcrypt.compare(password, hash);
    } catch {
      return false;
    }
  }
}