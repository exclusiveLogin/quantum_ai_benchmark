// Хранилище refresh-сессий (S4–S6): непрозрачный токен, в Redis — только его SHA-256.
// Ротация при каждом обновлении; повторное использование отозванного/повёрнутого токена —
// «USED»: отзыв всей цепочки (семьи) и всех access-токенов пользователя.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';

const REFRESH_TTL_SEC = 30 * 24 * 3600; // 30 дней (API.md)

interface Record { u: string; f: string; used?: boolean }

/**
 * Атомарное потребление refresh: маркер отзыва семьи, флаг used, пометка.
 * Возвращает 'REVOKED' | 'MISSING' | 'USED' | JSON записи (до пометки).
 */
const CONSUME = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 'REVOKED' end
local v = redis.call('GET', KEYS[1])
if not v then return 'MISSING' end
local o = cjson.decode(v)
if o.used then return 'USED' end
o.used = true
redis.call('SET', KEYS[1], cjson.encode(o), 'KEEPTTL')
return v
`;

export type RotateResult =
  | { ok: true; userId: string; familyId: string }
  | { ok: false; reason: 'unknown' | 'chain-revoked' | 'reuse'; userId?: string };

export class RefreshStore {
  constructor(private readonly redis: Redis) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Выдача refresh; familyId — цепочка сессий (новая при логине, та же при ротации). */
  async issue(userId: string, familyId?: string): Promise<{ token: string; familyId: string }> {
    const token = randomBytes(32).toString('base64url');
    const fam = familyId ?? randomUUID();
    const rec: Record = { u: userId, f: fam };
    await this.redis.set(`rf:${this.hash(token)}`, JSON.stringify(rec), 'EX', REFRESH_TTL_SEC);
    return { token, familyId: fam };
  }

  /**
   * Ротация refresh (S4–S5). null — неизвестен/удалён/цепочка отозвана;
   * 'reuse' — повторное использование повёрнутого токена: семья отзывается целиком.
   */
  async rotate(token: string): Promise<RotateResult> {
    const h = this.hash(token);
    // сначала читаем запись, чтобы узнать семью — дальше всё атомарно в Lua
    const raw = await this.redis.get(`rf:${h}`);
    if (!raw) return { ok: false, reason: 'unknown' }; // неизвестен или удалён (logout)
    let famGuess: string;
    try { famGuess = (JSON.parse(raw) as Record).f; } catch { return { ok: false, reason: 'unknown' }; }

    const res = await this.redis.eval(CONSUME, 2, `rf:${h}`, `fam:${famGuess}:revoked`) as string;
    if (res === 'MISSING') return { ok: false, reason: 'unknown' };
    if (res === 'REVOKED') return { ok: false, reason: 'chain-revoked' }; // вся цепочка отозвана ранее
    if (res === 'USED') {
      await this.revokeFamily(famGuess); // S5: повторное использование — отзыв всей цепочки
      let uid = '';
      try { uid = (JSON.parse(raw) as Record).u; } catch { /* нет пользователя — нечего и отзывать */ }
      return { ok: false, reason: 'reuse', userId: uid || undefined };
    }
    const rec = JSON.parse(res) as Record;
    return { ok: true, userId: rec.u, familyId: rec.f };
  }

  /** Отмена выдачи/выход: токен перестаёт существовать — повтор после logout даёт 401 (S6). */
  async revokeToken(token: string): Promise<void> {
    await this.redis.del(`rf:${this.hash(token)}`);
  }

  /** Отзыв всей цепочки сессий. */
  async revokeFamily(familyId: string): Promise<void> {
    await this.redis.set(`fam:${familyId}:revoked`, '1', 'EX', REFRESH_TTL_SEC);
  }

  /** Проверка маркера отзыва семьи — использует access-токен с этим sid (S5). */
  async isFamilyRevoked(familyId: string): Promise<boolean> {
    return (await this.redis.exists(`fam:${familyId}:revoked`)) === 1;
  }

  // ---------- отзыв access-токенов (S6) ----------

  /** Бан конкретного access-токена на время его жизни. */
  async denyAccessToken(jti: string, ttlSec: number): Promise<void> {
    if (ttlSec > 0) await this.redis.set(`deny:${jti}`, '1', 'EX', ttlSec);
  }

  async isAccessTokenDenied(jti: string): Promise<boolean> {
    return (await this.redis.exists(`deny:${jti}`)) === 1;
  }
}
