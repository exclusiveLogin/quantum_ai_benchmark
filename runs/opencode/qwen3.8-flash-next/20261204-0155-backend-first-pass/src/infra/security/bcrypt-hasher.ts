// Хеширование паролей: bcrypt, стоимость 12 (S9). Реализация порта PasswordHasher из домена.

import bcrypt from 'bcryptjs';
import { PasswordHasher } from '../../domain/user/user';

const COST = 12;

export class BcryptHasher implements PasswordHasher {
  async hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, COST);
  }

  async verify(plain: string, hash: string): Promise<boolean> {
    try {
      return await bcrypt.compare(plain, hash);
    } catch {
      return false; // повреждённый хеш — не пропускать
    }
  }
}
