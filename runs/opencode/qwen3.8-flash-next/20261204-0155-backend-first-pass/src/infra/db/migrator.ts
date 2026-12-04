// Мигратор: применяет migrations/*.sql по порядку на пустую БД (S31 — никакого synchronize).
// Повторный запуск безопасен: применённые миграции записаны в schema_migrations.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from './database';
import { log } from '../../observability';

export async function runMigrations(db: Database, dir: string): Promise<void> {
  const client = await db.pool.connect();
  try {
    // блокировка: параллельные старты не накладывают миграции друг на друга
    await client.query('SELECT pg_advisory_lock(72630001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (done.rowCount && done.rowCount > 0) continue;

      const sql = readFileSync(join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log.info('миграция применена', { migration: file });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(72630001)'); } catch { /* соединение уходит */ }
    client.release();
  }
}
