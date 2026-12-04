// Хранилище ключей идемпотентности (Postgres): уникальность (пользователь, маршрут, ключ),
// жизнь не менее 24 часов; протухшие строки вычищаются при записи.

import { Database } from '../database';
import { IdempotencyStore, IdempotencyEntry } from '../../../domain/ports';

interface Row { request_hash: string; status: number; body_json: string }

export class PgIdempotencyStore implements IdempotencyStore {
  constructor(private readonly db: Database) {}

  async reserve(userId: string, route: string, key: string, requestHash: string): Promise<IdempotencyEntry | null> {
    // чистка старше 25 часов — не мешает записи жить минимум сутки (API.md «Идемпотентность»)
    await this.db.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '25 hours'");

    const ins = await this.db.query(
      'INSERT INTO idempotency_keys (user_id, route, key, request_hash, status, body_json)' +
      " VALUES ($1,$2,$3,$4,0,'') ON CONFLICT (user_id, route, key) DO NOTHING",
      [userId, route, key, requestHash]);
    if (ins.rowCount && ins.rowCount > 0) return null; // ключ занят этим вызовом

    const r = await this.db.query(
      'SELECT request_hash, status, body_json FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3',
      [userId, route, key]);
    if (!r.rowCount) return null; // гонка: запись только что удалили — считаем новым вызовом
    const row = r.rows[0] as Row;
    return { requestHash: row.request_hash, status: row.status, bodyJson: row.body_json };
  }

  async complete(userId: string, route: string, key: string, status: number, bodyJson: string): Promise<void> {
    await this.db.query(
      'UPDATE idempotency_keys SET status = $1, body_json = $2 WHERE user_id=$3 AND route=$4 AND key=$5',
      [status, bodyJson, userId, route, key]);
  }

  async release(userId: string, route: string, key: string): Promise<void> {
    await this.db.query(
      'DELETE FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3', [userId, route, key]);
  }
}
