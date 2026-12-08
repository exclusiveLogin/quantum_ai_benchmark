/**
 * Порты (репозитории и сервисы) — объявлены в домене, реализованы адаптерами
 * в инфраструктуре (DOMAIN.md «Границы»). Домен ничего не знает о БД, Redis и HTTP.
 */
import type { Core, CoreEvent, CoreRow } from './core';
import type { TelemetryRow } from './telemetry';
import type { User, UserEvent, UserRow } from './user';

export interface SessionRow {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Репозиторий ядер — на агрегат Core, не «универсальный на всё». */
export interface CoreRepository {
  /** INSERT нового ядра + выбор + события в outbox — одной транзакцией. */
  create(core: Core, events: CoreEvent[]): Promise<void>;
  save(core: Core, row: CoreRow, events: CoreEvent[]): Promise<void>;
  findById(id: string): Promise<{ core: Core; row: CoreRow } | null>;
  findMine(ownerId: string): Promise<Core[]>;
}

export interface UserRepository {
  save(user: User, events: UserEvent[]): Promise<void>;
  findByEmail(email: string): Promise<UserRow | null>;
  findById(id: string): Promise<UserRow | null>;
  list(cursor: string | null, limit: number): Promise<{ items: UserRow[]; nextCursor: string | null }>;
}

export interface TelemetryRepository {
  append(coreId: string, row: TelemetryRow): Promise<void>;
  page(
    coreId: string,
    opts: { since?: Date; limit: number; cursor: string | null },
  ): Promise<{ items: TelemetryRow[]; nextCursor: string | null }>;
}

export interface SessionRepository {
  create(session: SessionRow): Promise<void>;
  findByTokenHash(hash: string): Promise<SessionRow | null>;
  revoke(id: string): Promise<void>;
  /** Отзыв всей цепочки сессий семьи (S5: повторное использование отозванного refresh). */
  revokeFamily(familyId: string): Promise<number>;
  activeCount(): Promise<number>;
}

export interface IdempotencyRepository {
  get(userId: string, route: string, key: string): Promise<{ status: number; body: unknown } | null>;
  put(userId: string, route: string, key: string, status: number, body: unknown): Promise<void>;
}

export interface OutboxRow {
  id: number;
  eventType: string;
  payload: unknown;
}

export interface OutboxRepository {
  add(events: Array<{ eventType: string; payload: unknown }>): Promise<void>;
  takeUnpublished(limit: number): Promise<OutboxRow[]>;
  markPublished(ids: number[]): Promise<void>;
  pendingCount(): Promise<number>;
}

/** Кеш с единым полётом: одновременные промахи не устраивают шквал в БД (F9). */
export interface CachePort {
  getOrLoad<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T>;
  invalidatePrefix(prefix: string): void;
}

/** Ограничитель частоты (S29): Redis-счётчик с окном; при отказе Redis — политика вызывающей стороны. */
export interface RateLimiterPort {
  hit(key: string, limit: number, windowSec: number): Promise<{ allowed: boolean; retryAfterSec: number }>;
}

/** Хешер паролей: argon2id или bcrypt (S9). Реализация — инфраструктура. */
export interface PasswordHasherPort {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

/** Подписант/проверяющий access-токенов (S1–S3): алгоритм фиксируется на стороне проверки. */
export interface TokenSignerPort {
  sign(payload: { sub: string; email: string; role: string }): string;
  /** Возвращает payload или null (просрочен, чужая подпись, alg=none, подмена алгоритма). */
  verify(token: string): { sub: string; email: string; role: string; exp: number } | null;
}

/** Публикатор доменных событий в очередь (RabbitMQ); при отказе брокера не роняет запрос (F10). */
export interface EventPublisherPort {
  publish(eventType: string, payload: unknown): Promise<void>;
}