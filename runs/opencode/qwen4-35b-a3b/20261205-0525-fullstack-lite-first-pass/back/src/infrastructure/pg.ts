/**
 * Адаптер хранилища: пул соединений PostgreSQL и типизированный query-хелпер.
 * Только параметризованные запросы (S12: склейка строк в SQL запрещена).
 */
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import type { Config } from '../config';

let pool: Pool | null = null;
let currentConfig: Config;

/** Инициализация пула: один раз при старте (initPool), дальше — только чтение через getPool(). */
export function initPool(config: Config): void {
  currentConfig = config;
  if (!pool) {
    pool = new Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
  }
}

/** Пул соединений; должен быть инициализирован initPool(config). */
export function getPool(): Pool {
  if (!pool) throw new Error('pg: пул не инициализирован — сначала initPool(config)');
  return pool;
}

/** Запрос с параметрами; строки — QueryResultRow. */
export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await getPool().query<T>(text, params);
  return res.rows;
}

/** Запуск в транзакции: commit при успехе, rollback при любой ошибке. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = getPool().connect();
  const conn = await client;
  try {
    await conn.query('BEGIN');
    const result = await fn(conn);
    await conn.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await conn.query('ROLLBACK');
    } catch {
      // соединение могло уже разорваться — откат не за что
    }
    throw e;
  } finally {
    conn.release();
  }
}

/** Закрыть пул (graceful shutdown). */
export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}