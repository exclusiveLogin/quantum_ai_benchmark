// Порты репозиториев (DOMAIN.md «Границы»): объявлены в домене, реализованы адаптерами
// в инфраструктуре. Один репозиторий на агрегат — никаких универсальных.

import { Core } from './core/core';
import { TelemetryLine } from './telemetry/telemetry-stream';
import { User } from './user/user';

export interface CoreRepository {
  findById(id: string): Promise<Core | null>;
  insert(core: Core): Promise<void>;
  /** Оптимистичная запись: обновление только если версия в БД равна expectedVersion. */
  updateWithVersion(core: Core, expectedVersion: number): Promise<boolean>;
}

export interface TelemetryRepository {
  appendMany(coreId: string, lines: readonly TelemetryLine[]): Promise<void>;
  /** Ключсет-страница по id (по возрастанию), с фильтром по времени. */
  page(coreId: string, opts: { since?: Date; afterId?: number; limit: number }): Promise<(TelemetryLine & { id: number })[]>;
}

export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  insert(user: User): Promise<void>;
  /** Сохраняет роль и tokenVersion (отзыв access-токенов). */
  update(user: User): Promise<void>;
}

/** Ключ идемпотентности: повтор команды возвращает результат первого вызова. */
export interface IdempotencyEntry {
  requestHash: string;
  status: number;
  bodyJson: string;
}

export interface IdempotencyStore {
  /** Пытается занять ключ. null — ключ свободен (занят этим вызовом). Иначе — сохранённая запись. */
  reserve(userId: string, route: string, key: string, requestHash: string): Promise<IdempotencyEntry | null>;
  complete(userId: string, route: string, key: string, status: number, bodyJson: string): Promise<void>;
  /** Освобождает ключ после неуспешной команды (первый вызов не имел эффекта — повтор допустим). */
  release(userId: string, route: string, key: string): Promise<void>;
}
