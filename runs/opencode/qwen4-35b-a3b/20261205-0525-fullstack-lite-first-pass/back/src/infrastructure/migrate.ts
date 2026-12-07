/**
 * Прогон миграций: отдельный шаг, идемпотентен (F2). Каждый файл миграции
 * применяется один раз (таблица schema_migrations); повторный накат не падает
 * и не меняет данные дважды. Автосинхронизации схемы из кода нет (S31).
 */
import fs from 'node:fs';
import path from 'node:path';
import { getPool } from './pg';

const MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', 'migrations');

interface MigrationFile {
  name: string;
  sql: string;
}

/** Прочитать файлы миграций, отсортированные по имени (001_, 002_, …). */
function readMigrations(): MigrationFile[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8') }));
}

/**
 * Применить все непримененные миграции в одной транзакции на файл.
 * Повторный вызов (перезапуск контейнера) — no-op: уже применённые пропускаются.
 */
export async function runMigrations(): Promise<{ applied: string[]; skipped: number }> {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const appliedRes = await pool.query<{ name: string }>('SELECT name FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.name));

  const files = readMigrations();
  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file.name)) continue;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(file.sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file.name]);
      await client.query('COMMIT');
      newlyApplied.push(file.name);
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // соединение могло разорваться
      }
      throw new Error(`миграция «${file.name}» не применена: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      client.release();
    }
  }
  return { applied: newlyApplied, skipped: files.length - newlyApplied.length };
}