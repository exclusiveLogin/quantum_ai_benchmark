// Путь чтения: запросы (DOMAIN.md «CQRS»). Отдельный от команд — SQL-проекциями, без
// загрузки агрегатов; состояние не мутирует (D3). Курсоры непрозрачные и подписанные (S17).

import { Database } from '../infra/db/database';
import { TelemetryRepository } from '../domain/ports';
import { DomainError } from '../domain/shared';
import { ParticleCount, Speed, LinkDensity, PulseHz, TopologyId, AccentId } from '../domain/core/value-objects';
import { ConflictError, NotFoundError, ValidationError } from './errors';
import { buildProjection, CoreProjection } from './projection';
import { CursorCodec } from '../infra/security/cursor-codec';

export interface Page<T> { items: T[]; nextCursor: string | null }

const DEFAULT_LIMIT = 20; // API.md «Пагинация»
const MAX_LIMIT = 100;

export function readLimit(raw: unknown): number {
  if (raw === undefined || raw === '') return DEFAULT_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw new ValidationError([{ field: 'limit', rule: `целое 1..${MAX_LIMIT}, по умолчанию ${DEFAULT_LIMIT}` }]);
  }
  return n;
}

function readSince(raw: unknown): Date | undefined {
  if (raw === undefined || raw === '') return undefined;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw new ValidationError([{ field: 'since', rule: 'ISO-дата' }]);
  return d;
}

interface CoreRow {
  id: string; particle_count: number; speed: number; link_density: number; pulse_hz: number;
  topology_id: string; active_preset_id: string | null; accent_id: string; selection: unknown;
  version: number;
}

export class CoreQueries {
  constructor(
    private readonly db: Database,
    private readonly telemetryRepo: TelemetryRepository,
    private readonly cursor: CursorCodec,
  ) {}

  /** Проекция состояния своего ядра; чужое неотличимо от отсутствующего (S18). */
  async getCore(id: string, actorId: string): Promise<CoreProjection> {
    const r = await this.db.query(
      'SELECT id, particle_count, speed, link_density, pulse_hz, topology_id, active_preset_id,' +
      ' accent_id, selection, version FROM cores WHERE id = $1 AND owner_id = $2', [id, actorId]);
    if (!r.rowCount) throw new NotFoundError();
    const row = r.rows[0] as CoreRow;

    // Правила значений — в домене: повреждённое/вписанное мимо домена состояние отклоняется
    // и на чтении (DomainError → 409 CONFLICT), а не только при загрузке агрегата (D2).
    try {
      ParticleCount.from(row.particle_count); Speed.from(row.speed); LinkDensity.from(row.link_density);
      PulseHz.from(row.pulse_hz); TopologyId.from(row.topology_id); AccentId.from(row.accent_id);
    } catch (e) {
      if (e instanceof DomainError) throw new ConflictError('состояние ядра нарушает доменный инвариант');
      throw e;
    }

    return buildProjection({
      id: row.id, version: row.version, particleCount: Number(row.particle_count), speed: Number(row.speed),
      linkDensity: Number(row.link_density), pulseHz: Number(row.pulse_hz), topologyId: row.topology_id,
      activePresetId: row.active_preset_id, accentId: row.accent_id, selection: row.selection as string[], nodeCount: 8,
    });
  }

  /** Список СВОИХ ядер, ключсет-пагинация (created_at,id). */
  async listCores(actorId: string, limit: number, cursorRaw?: string): Promise<Page<{ id: string; name: string; version: number }>> {
    const params: unknown[] = [actorId];
    let where = 'owner_id = $1';
    if (cursorRaw) {
      const c = this.cursor.decode(cursorRaw);
      if (typeof c.c !== 'string' || typeof c.s !== 'string') {
        throw new ValidationError([{ field: 'cursor', rule: 'курсор списка ядер повреждён' }]);
      }
      params.push(c.c, c.s);
      where += ' AND (created_at, id) > ($2::timestamptz, $3)';
    }
    params.push(limit + 1);
    const r = await this.db.query(
      `SELECT id, name, version, created_at::text AS created_at FROM cores WHERE ${where}` +
      ` ORDER BY created_at ASC, id ASC LIMIT $${params.length}`, params);

    const rows = r.rows as { id: string; name: string; version: number; created_at: string }[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(({ id, name, version }) => ({ id, name, version }));
    const lastRow = items.length ? rows[items.length - 1] : null;
    return {
      items,
      // created_at::text — полная микросекундная точность Postgres: миллисекундный ISO-курсор
      // обрезал бы хвост и та же строка попадала на следующую страницу повторно.
      nextCursor: hasMore && lastRow ? this.cursor.encode({ c: lastRow.created_at, s: lastRow.id }) : null,
    };
  }

  /** Проект лога телеметрии; владение проверяется запросом к cores (S22). */
  async telemetryPage(
    coreId: string, actorId: string, limit: number, opts: { sinceRaw?: string; cursorRaw?: string },
  ): Promise<Page<{ id: number; ts: string; level: string; source: string; code: string; value: number; unit: string }>> {
    const own = await this.db.query('SELECT 1 FROM cores WHERE id = $1 AND owner_id = $2', [coreId, actorId]);
    if (!own.rowCount) throw new NotFoundError();

    const since = readSince(opts.sinceRaw);
    let afterId: number | undefined;
    if (opts.cursorRaw) {
      const c = this.cursor.decode(opts.cursorRaw);
      if (typeof c.i !== 'number') throw new ValidationError([{ field: 'cursor', rule: 'курсор телеметрии повреждён' }]);
      afterId = c.i;
    }

    const rows = await this.telemetryRepo.page(coreId, { since, afterId, limit: limit + 1 });
    const hasMore = rows.length > limit;
    const kept = rows.slice(0, limit);
    return {
      items: kept.map((l) => ({
        id: l.id, ts: l.ts.toISOString(), level: l.level, source: l.source, code: l.code,
        value: l.valueNumber, unit: l.valueUnit,
      })),
      nextCursor: hasMore && kept.length ? this.cursor.encode({ i: kept[kept.length - 1].id }) : null,
    };
  }

  /** Справочники (запросы): читаются из посеянных таблиц; имена таблиц фиксированы кодом (S12). */
  async catalog<T>(table: 'nodes' | 'presets' | 'topologies' | 'accents'): Promise<T[]> {
    const r = await this.db.query(`SELECT * FROM ${table} ORDER BY ord ASC`);
    return r.rows as T[];
  }

  /** Пользователи — только для администратора (роль проверяет guard). */
  async usersPage(limit: number, cursorRaw?: string): Promise<Page<{ id: string; email: string; role: string }>> {
    const params: unknown[] = [];
    let where = 'TRUE';
    if (cursorRaw) {
      const c = this.cursor.decode(cursorRaw);
      if (typeof c.c !== 'string' || typeof c.s !== 'string') {
        throw new ValidationError([{ field: 'cursor', rule: 'курсор списка пользователей повреждён' }]);
      }
      params.push(c.c, c.s);
      where = '(created_at, id) > ($1::timestamptz, $2)';
    }
    params.push(limit + 1);
    const r = await this.db.query(
      `SELECT id, email, role, created_at::text AS created_at FROM users WHERE ${where}` +
      ` ORDER BY created_at ASC, id ASC LIMIT $${params.length}`, params);

    const rows = r.rows as { id: string; email: string; role: string; created_at: string }[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(({ id, email, role }) => ({ id, email, role }));
    const lastRow = items.length ? rows[items.length - 1] : null;
    return {
      items,
      nextCursor: hasMore && lastRow ? this.cursor.encode({ c: lastRow.created_at, s: lastRow.id }) : null,
    };
  }
}
