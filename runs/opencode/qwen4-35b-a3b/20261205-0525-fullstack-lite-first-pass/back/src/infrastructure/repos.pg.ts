/**
 * Адаптеры репозиториев (порты домена → PostgreSQL). Один репозиторий на агрегат,
 * только параметризованные запросы (S12). ORM-сущности наружу не протаскиваются:
 * строки БД маппятся в доменные объекты через fromRow.
 */
import type { PoolClient } from 'pg';
import { query, withTransaction } from './pg';
import type { Core, CoreEvent, CoreRow } from '../domain/core';
import type { TelemetryRow } from '../domain/telemetry';
import type { User, UserEvent, UserRow } from '../domain/user';
import type {
  CoreRepository,
  IdempotencyRepository,
  OutboxRepository,
  OutboxRow,
  SessionRepository,
  SessionRow,
  TelemetryRepository,
  UserRepository,
} from '../domain/ports';

interface CoreRecord extends Record<string, unknown> {
  id: string;
  owner_id: string;
  name: string;
  version: number;
  particle_count: number;
  speed: string;
  link_density: string;
  pulse_hz: string;
  accent_id: string;
  topology_id: string;
  active_preset_id: string;
}

function toRow(rec: CoreRecord, selection: string[]): CoreRow {
  return {
    id: rec.id,
    ownerId: rec.owner_id,
    name: rec.name,
    version: Number(rec.version),
    particleCount: Number(rec.particle_count),
    speed: Number(rec.speed),
    linkDensity: Number(rec.link_density),
    pulseHz: Number(rec.pulse_hz),
    accentId: rec.accent_id,
    topologyId: rec.topology_id,
    activePresetId: rec.active_preset_id,
    selection,
  };
}

/** Репозиторий ядер: создание (INSERT) и сохранение с проверкой версии (оптимистичная блокировка). */
export class PgCoreRepository implements CoreRepository {
  /** Новое ядро: INSERT ядра, выбора и событий в одной транзакции. */
  async create(core: Core, events: CoreEvent[]): Promise<void> {
    const p = core.projection();
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO cores (id, owner_id, name, version, particle_count, speed, link_density, pulse_hz, accent_id, topology_id, active_preset_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.id, core.ownerId, core.name, p.version, p.particleCount, p.speed, p.linkDensity, p.pulseHz,
         p.accent.mode === 'auto' ? 'auto' : p.accent.effectiveId, p.topologyId, p.activePresetId],
      );
      for (const nodeId of p.selection) {
        await client.query('INSERT INTO core_selection (core_id, node_id) VALUES ($1,$2)', [core.id, nodeId]);
      }
      for (const e of events) {
        await client.query('INSERT INTO outbox (event_type, payload) VALUES ($1,$2)', [e.type, JSON.stringify(e)]);
      }
    });
  }

  async findById(id: string): Promise<{ core: Core; row: CoreRow } | null> {
    const recs = await query<CoreRecord>('SELECT * FROM cores WHERE id = $1', [id]);
    if (recs.length === 0) return null;
    const sel = await query<{ node_id: string }>('SELECT node_id FROM core_selection WHERE core_id = $1 ORDER BY node_id', [id]);
    const row = toRow(recs[0], sel.map((s) => s.node_id));
    const { Core: CoreClass } = await import('../domain/core');
    return { core: CoreClass.fromRow(row), row };
  }

  async findMine(ownerId: string): Promise<Core[]> {
    const recs = await query<CoreRecord>('SELECT * FROM cores WHERE owner_id = $1 ORDER BY created_at', [ownerId]);
    const out: Core[] = [];
    for (const rec of recs) {
      const sel = await query<{ node_id: string }>('SELECT node_id FROM core_selection WHERE core_id = $1 ORDER BY node_id', [rec.id]);
      const { Core: CoreClass } = await import('../domain/core');
      out.push(CoreClass.fromRow(toRow(rec, sel.map((s) => s.node_id))));
    }
    return out;
  }

  /**
   * Сохранение агрегата: UPDATE с проверкой ожидаемой версии (WHERE version = old).
   * Если версию уже изменили — 0 обновлений, команда падает VERSION_CONFLICT (B5).
   */
  async save(core: Core, before: CoreRow, events: CoreEvent[]): Promise<void> {
    const p = core.projection();
    await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE cores SET version = $1, particle_count = $2, speed = $3, link_density = $4, pulse_hz = $5,
                        accent_id = $6, topology_id = $7, active_preset_id = $8, updated_at = now()
         WHERE id = $9 AND version = $10`,
        [p.version, p.particleCount, p.speed, p.linkDensity, p.pulseHz, p.accent.mode === 'auto' ? 'auto' : p.accent.effectiveId,
         p.topologyId, p.activePresetId, core.id, before.version],
      );
      if (res.rowCount === 0) {
        const { DomainError } = await import('../domain/errors');
        throw new DomainError('VERSION_CONFLICT', 'версия ядра изменилась concurrently');
      }
      // Выбор: полная перезапись строк выбора (агрегат хранит его целиком).
      await client.query('DELETE FROM core_selection WHERE core_id = $1', [core.id]);
      for (const nodeId of p.selection) {
        await client.query('INSERT INTO core_selection (core_id, node_id) VALUES ($1,$2)', [core.id, nodeId]);
      }
      // События — в исходящую таблицу в той же транзакции (F10: событие не теряется).
      for (const e of events) {
        await client.query('INSERT INTO outbox (event_type, payload) VALUES ($1,$2)', [e.type, JSON.stringify(e)]);
      }
    });
  }
}

/** Репозиторий пользователей. */
export class PgUserRepository implements UserRepository {
  async save(user: User): Promise<void> {
    await query(
      `INSERT INTO users (id, email, password_hash, role) VALUES ($1,$2,$3,$4)
       ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
      [user.id, user.emailValue, user.hashValue, user.roleValue],
    );
  }

  async findByEmail(email: string): Promise<UserRow | null> {
    const recs = await query<Record<string, unknown>>('SELECT * FROM users WHERE email = $1', [email]);
    return recs.length ? toUserRow(recs[0]) : null;
  }

  async findById(id: string): Promise<UserRow | null> {
    const recs = await query<Record<string, unknown>>('SELECT * FROM users WHERE id = $1', [id]);
    return recs.length ? toUserRow(recs[0]) : null;
  }

  async list(cursor: string | null, limit: number): Promise<{ items: UserRow[]; nextCursor: string | null }> {
    // Курсор пользователей — created_at + id; подпись проверяется на границе API.
    const params: unknown[] = [limit + 1];
    let where = '';
    if (cursor) {
      const parsed = JSON.parse(Buffer.from(cursor.split('.')[0], 'base64url').toString('utf8')) as { createdAt: string; id: string };
      where = 'WHERE (created_at, id) > ($2::timestamptz, $3::uuid)';
      params.splice(1, 0, parsed.createdAt, parsed.id);
    }
    const recs = await query<Record<string, unknown>>(`SELECT * FROM users ${where} ORDER BY created_at, id LIMIT $1`, params);
    const hasMore = recs.length > limit;
    const items = recs.slice(0, limit).map(toUserRow);
    const last = items[items.length - 1];
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id })).toString('base64url') : null;
    return { items, nextCursor };
  }
}

function toUserRow(rec: Record<string, unknown>): UserRow {
  return {
    id: String(rec.id),
    email: String(rec.email),
    passwordHash: String(rec.password_hash),
    role: String(rec.role),
    createdAt: new Date(String(rec.created_at)),
  };
}

/** Репозиторий телеметрии: вставка + страница с курсором (ts, id). */
export class PgTelemetryRepository implements TelemetryRepository {
  async append(coreId: string, row: TelemetryRow): Promise<void> {
    await query(
      'INSERT INTO telemetry (core_id, ts, source, level, code, value, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [coreId, row.ts, row.source, row.level, row.code, row.value, row.note],
    );
    // История ≤ 240 строк: самые старые вытесняются (домен задаёт правило, БД хранит).
    await query(
      `DELETE FROM telemetry WHERE core_id = $1 AND id <= (
         SELECT id FROM telemetry WHERE core_id = $1 ORDER BY ts DESC, id DESC OFFSET 239 LIMIT 1
       )`,
      [coreId],
    );
  }

  async page(
    coreId: string,
    opts: { since?: Date; limit: number; cursor: string | null },
  ): Promise<{ items: TelemetryRow[]; nextCursor: string | null }> {
    const params: unknown[] = [coreId, opts.limit + 1];
    let where = 'WHERE core_id = $1';
    if (opts.since) {
      where += ' AND ts >= $3';
      params.push(opts.since);
    }
    if (opts.cursor) {
      const parsed = JSON.parse(Buffer.from(opts.cursor.split('.')[0], 'base64url').toString('utf8')) as { ts: string; id: number };
      const idx = params.push(parsed.ts, parsed.id);
      where += ` AND (ts, id) < ($${idx - 1}::timestamptz, $${idx}::bigint)`;
    }
    const recs = await query<Record<string, unknown>>(
      `SELECT * FROM telemetry ${where} ORDER BY ts DESC, id DESC LIMIT $2`,
      params,
    );
    const hasMore = recs.length > opts.limit;
    const rows = recs.slice(0, opts.limit).map((r) => ({
      id: Number(r.id),
      coreId,
      ts: new Date(String(r.ts)),
      source: String(r.source),
      level: String(r.level) as TelemetryRow['level'],
      code: String(r.code),
      value: Number(r.value),
      note: String(r.note),
    }));
    const last = rows[rows.length - 1];
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ ts: last.ts.toISOString(), id: last.id })).toString('base64url') : null;
    return { items: rows, nextCursor };
  }
}

/** Репозиторий сессий (refresh-токены): в БД только хеши (S4). */
export class PgSessionRepository implements SessionRepository {
  async create(session: SessionRow): Promise<void> {
    await query(
      'INSERT INTO sessions (id, user_id, family_id, token_hash, expires_at, revoked_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [session.id, session.userId, session.familyId, session.tokenHash, session.expiresAt, session.revokedAt],
    );
  }

  async findByTokenHash(hash: string): Promise<SessionRow | null> {
    const recs = await query<Record<string, unknown>>('SELECT * FROM sessions WHERE token_hash = $1', [hash]);
    if (recs.length === 0) return null;
    const r = recs[0];
    return {
      id: String(r.id),
      userId: String(r.user_id),
      familyId: String(r.family_id),
      tokenHash: String(r.token_hash),
      expiresAt: new Date(String(r.expires_at)),
      revokedAt: r.revoked_at ? new Date(String(r.revoked_at)) : null,
    };
  }

  async revoke(id: string): Promise<void> {
    await query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
  }

  async revokeFamily(familyId: string): Promise<number> {
    const res = await query<{ id: string }>(
      'UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL RETURNING id',
      [familyId],
    );
    return res.length;
  }

  async activeCount(): Promise<number> {
    const res = await query<{ count: string }>('SELECT count(*)::text AS count FROM sessions WHERE revoked_at IS NULL AND expires_at > now()');
    return Number(res[0].count);
  }
}

/** Реестр ключей идемпотентности: повтор возвращает результат первого вызова (B4). */
export class PgIdempotencyRepository implements IdempotencyRepository {
  async get(userId: string, route: string, key: string): Promise<{ status: number; body: unknown } | null> {
    const recs = await query<Record<string, unknown>>(
      'SELECT response_status, response_body FROM idempotency_keys WHERE user_id = $1 AND route = $2 AND key = $3',
      [userId, route, key],
    );
    if (recs.length === 0) return null;
    return { status: Number(recs[0].response_status), body: recs[0].response_body };
  }

  async put(userId: string, route: string, key: string, status: number, body: unknown): Promise<void> {
    await query(
      `INSERT INTO idempotency_keys (user_id, route, key, response_status, response_body)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id, route, key) DO NOTHING`,
      [userId, route, key, status, JSON.stringify(body)],
    );
  }
}

/** Исходящая таблица событий (transactional outbox). */
export class PgOutboxRepository implements OutboxRepository {
  async add(events: Array<{ eventType: string; payload: unknown }>): Promise<void> {
    for (const e of events) {
      await query('INSERT INTO outbox (event_type, payload) VALUES ($1,$2)', [e.eventType, JSON.stringify(e.payload)]);
    }
  }

  async takeUnpublished(limit: number): Promise<OutboxRow[]> {
    const recs = await query<Record<string, unknown>>(
      'SELECT id, event_type, payload FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',
      [limit],
    );
    return recs.map((r) => ({ id: Number(r.id), eventType: String(r.event_type), payload: r.payload }));
  }

  async markPublished(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await query('UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [ids]);
  }

  async pendingCount(): Promise<number> {
    const res = await query<{ count: string }>('SELECT count(*)::text AS count FROM outbox WHERE published_at IS NULL');
    return Number(res[0].count);
  }
}

/** Хелпер для транзакционных вставок из воркера. */
export async function insertTelemetryInTx(client: PoolClient, coreId: string, row: TelemetryRow): Promise<void> {
  await client.query(
    'INSERT INTO telemetry (core_id, ts, source, level, code, value, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [coreId, row.ts, row.source, row.level, row.code, row.value, row.note],
  );
}