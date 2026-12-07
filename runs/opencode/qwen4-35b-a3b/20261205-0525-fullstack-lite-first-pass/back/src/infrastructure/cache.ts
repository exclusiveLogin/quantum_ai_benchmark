/**
 * Кеш с единым полётом (singleflight): одновременные промахи по одному ключу
 * дают ОДИН поход в БД, а не N (F9 «лавина на промахе»). Инвалидация — по префиксу
 * при записи: после изменения кеш не отдаёт устаревшее (F8).
 */
import type { CachePort } from '../domain/ports';

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  /** Сколько раз загрузчик реально выполнялся (лавина на промахе: промахов много, загрузок мало). */
  loads: number;
}

export class InMemoryCache implements CachePort {
  private readonly entries = new Map<string, Entry<unknown>>();
  /** Полёты: ключ → промис загрузчика (чтобы промах не задвоился). */
  private readonly flights = new Map<string, Promise<unknown>>();
  private readonly stats: CacheStats = { hits: 0, misses: 0, loads: 0 };

  /** Счётчики для проверки политики кеша и лавины (F8/F9). */
  getStats(): CacheStats {
    return { ...this.stats };
  }

  async getOrLoad<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key) as Entry<T> | undefined;
    if (hit && hit.expiresAt > Date.now()) {
      this.stats.hits += 1;
      return hit.value;
    }
    this.stats.misses += 1;

    const flight = this.flights.get(key) as Promise<T> | undefined;
    if (flight) return flight; // лавина: второй запрос ждёт первый полёт, повторного похода в БД нет

    this.stats.loads += 1;
    const promise = load().then(
      (value) => {
        this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
        this.flights.delete(key);
        return value;
      },
      (err) => {
        this.flights.delete(key);
        throw err;
      },
    );
    this.flights.set(key, promise);
    return promise;
  }

  invalidatePrefix(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }
}