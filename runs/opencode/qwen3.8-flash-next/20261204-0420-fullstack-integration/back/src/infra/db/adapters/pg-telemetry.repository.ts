// Адаптер журнала телеметрии. Ограничение истории (≤240) принимает решение домен;
// здесь — вставка и ключсет-выборка страниц. Всё параметризовано (S12).

import { Database } from '../database';
import { TelemetryRepository } from '../../../domain/ports';
import { TelemetryLine, TelemetryLevel } from '../../../domain/telemetry/telemetry-stream';
import { TELEMETRY_HISTORY } from '../../../domain/catalog';

interface LineRow {
  id: string; ts: Date; level: string; source: string; code: string;
  value_number: number; value_unit: string;
}

export class PgTelemetryRepository implements TelemetryRepository {
  constructor(private readonly db: Database) {}

  async appendMany(coreId: string, lines: readonly TelemetryLine[]): Promise<void> {
    for (const l of lines) {
      await this.db.query(
        'INSERT INTO telemetry_lines (core_id, ts, level, source, code, value_number, value_unit)' +
        ' VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [coreId, l.ts, l.level, l.source, l.code, l.valueNumber, l.valueUnit]);
    }
    if (lines.length > 0) {
      // страховка от разрастания: за ядром живёт не больше TELEMETRY_HISTORY строк
      await this.db.query(
        'DELETE FROM telemetry_lines WHERE core_id = $1 AND id NOT IN' +
        ' (SELECT id FROM telemetry_lines WHERE core_id = $1 ORDER BY id DESC LIMIT $2)',
        [coreId, TELEMETRY_HISTORY]);
    }
  }

  async page(coreId: string, opts: { since?: Date; afterId?: number; limit: number }): Promise<(TelemetryLine & { id: number })[]> {
    const conds = ['core_id = $1'];
    const params: unknown[] = [coreId];
    if (opts.since) { params.push(opts.since); conds.push(`ts >= $${params.length}`); }
    if (opts.afterId !== undefined) { params.push(opts.afterId); conds.push(`id > $${params.length}`); }
    params.push(opts.limit);
    const r = await this.db.query(
      `SELECT id, ts, level, source, code, value_number, value_unit FROM telemetry_lines` +
      ` WHERE ${conds.join(' AND ')} ORDER BY id ASC LIMIT $${params.length}`, params);

    return (r.rows as LineRow[]).map((row) => ({
      id: Number(row.id), ts: new Date(row.ts), level: row.level as TelemetryLevel,
      source: row.source, code: row.code, valueNumber: Number(row.value_number), valueUnit: row.value_unit,
    }));
  }
}
