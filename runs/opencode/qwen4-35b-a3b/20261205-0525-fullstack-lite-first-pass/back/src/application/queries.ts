/**
 * Запросы чтения: отдельный путь CQRS — не грузят агрегаты ради мутаций, не мутируют
 * состояние, отдают проекции/DTO (DOMAIN.md). Чтение не меняет ни версию, ни телеметрию (D3).
 */
import { DomainError } from '../domain/errors';
import { sceneSnapshot } from '../domain/reference';
import { encodeCursor, decodeCursor } from '../api/cursor';
import type { Core, CoreProjection } from '../domain/core';
import type {
  CachePort,
  CoreRepository,
  TelemetryRepository,
  UserRepository,
} from '../domain/ports';
import type { MessageBus } from './bus';

export interface QueryDeps {
  cores: CoreRepository;
  telemetry: TelemetryRepository;
  users: UserRepository;
  cache: CachePort;
  /** Секрет для подписи курсоров: курсор непрозрачен и проверяем (S17). */
  cursorSecret: string;
}

/** Проекция состояния ядра с проверкой владения (чужое — 404, S18). */
export async function getOwnedProjection(deps: QueryDeps, coreId: string, userId: string): Promise<CoreProjection> {
  return deps.cache.getOrLoad(`core:${coreId}:projection`, 5000, async () => {
    const found = await deps.cores.findById(coreId);
    if (!found || found.core.ownerId !== userId) throw new DomainError('NOT_FOUND', 'ядро не найдено');
    return found.core.projection();
  });
}

/** Список своих ядер (без чужих). */
export async function listMine(deps: QueryDeps, userId: string): Promise<CoreProjection[]> {
  const cores = await deps.cores.findMine(userId);
  return cores.map((c: Core) => c.projection());
}

/** Справочный снимок сцены — та же форма, что data.json (B4). Кеш 60 с, единый полёт на промахе (F9). */
export function sceneSnapshotQuery(deps: QueryDeps) {
  return deps.cache.getOrLoad('scene:snapshot', 60_000, async () => sceneSnapshot());
}

/** Страница телеметрии: курсорная пагинация, limit по умолчанию 20, максимум 100 (API.md). */
export async function telemetryPage(
  deps: QueryDeps,
  coreId: string,
  userId: string,
  opts: { since?: string; limit?: unknown; cursor?: unknown },
): Promise<{ items: Array<{ ts: string; source: string; level: string; code: string; value: number; note: string }>; nextCursor: string | null }> {
  // Владение проверяется до чтения телеметрии.
  const found = await deps.cores.findById(coreId);
  if (!found || found.core.ownerId !== userId) throw new DomainError('NOT_FOUND', 'ядро не найдено');

  let limit = 20;
  if (opts.limit !== undefined) {
    if (typeof opts.limit !== 'number' || !Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > 100) {
      throw new DomainError('VALIDATION_FAILED', 'limit — целое 1..100', [{ field: 'limit', rule: '1..100' }]);
    }
    limit = opts.limit;
  }

  let cursor: string | null = null;
  if (opts.cursor !== undefined && opts.cursor !== null && opts.cursor !== '') {
    if (typeof opts.cursor !== 'string') throw new DomainError('VALIDATION_FAILED', 'курсор — строка', [{ field: 'cursor', rule: 'строка' }]);
    decodeCursor(opts.cursor, deps.cursorSecret); // проверяем подпись до похода в БД
    cursor = opts.cursor;
  }

  let since: Date | undefined;
  if (opts.since !== undefined && opts.since !== null && opts.since !== '') {
    const d = new Date(String(opts.since));
    if (Number.isNaN(d.getTime())) throw new DomainError('VALIDATION_FAILED', 'since — дата в ISO', [{ field: 'since', rule: 'ISO 8601' }]);
    since = d;
  }

  const page = await deps.telemetry.page(coreId, { since, limit, cursor });
  const items = page.items.map((r) => ({
    ts: r.ts.toISOString(),
    source: r.source,
    level: r.level,
    code: r.code,
    value: r.value,
    note: r.note,
  }));
  const last = page.items[page.items.length - 1];
  const nextCursor = page.nextCursor && last ? encodeCursor({ ts: last.ts.toISOString(), id: last.id ?? 0 }, deps.cursorSecret) : null;
  return { items, nextCursor };
}

/** Регистрация запросов в шине (чтение — отдельный путь). */
export function registerQueries(bus: MessageBus, deps: QueryDeps): void {
  bus.onQuery('GetSceneSnapshot', async () => sceneSnapshotQuery(deps));
  bus.onQuery('GetCoreProjection', async (q: { coreId: string; userId: string }) => getOwnedProjection(deps, q.coreId, q.userId));
  bus.onQuery('ListMyCores', async (q: { userId: string }) => listMine(deps, q.userId));
  bus.onQuery('TelemetryPage', async (q: { coreId: string; userId: string; since?: string; limit?: unknown; cursor?: unknown }) =>
    telemetryPage(deps, q.coreId, q.userId, { since: q.since, limit: q.limit, cursor: q.cursor }));
}