// Подключение к PostgreSQL и единица работы. Транзакционный клиент передаётся через
// AsyncLocalStorage — порты репозиториев остаются чистыми (без параметров-«проводников»).

import { Pool, PoolClient, QueryResult } from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

const txStorage = new AsyncLocalStorage<PoolClient>();

export class Database {
  readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10 });
  }

  /** Выполняет fn внутри одной транзакции; репозитории внутри видят её клиент. */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStorage.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* уже отменена */ }
      throw e;
    } finally {
      client.release();
    }
  }

  /** Запрос вне явной транзакции — через пул. */
  query(text: string, params?: unknown[]): Promise<QueryResult> {
    return txStorage.getStore()?.query(text, params) ?? this.pool.query(text, params);
  }

  async ping(): Promise<boolean> {
    try { await this.pool.query('SELECT 1'); return true; } catch { return false; }
  }

  async close(): Promise<void> { await this.pool.end(); }
}
