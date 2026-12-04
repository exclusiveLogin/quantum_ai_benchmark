// Адаптер репозитория агрегата Core (порт — domain/ports.ts). Только параметризованные запросы (S12).
// Загрузка строгая: невалидное состояние в таблице поднимет DomainError при восстановлении
// агрегата — правило живёт в домене, прямая правка в БД его не обходит (D2).

import { Database } from '../database';
import { CoreRepository } from '../../../domain/ports';
import { Core, CoreState } from '../../../domain/core/core';

interface CoreRow {
  id: string; owner_id: string; name: string;
  particle_count: number; speed: number; link_density: number; pulse_hz: number;
  accent_id: string; topology_id: string; active_preset_id: string | null;
  selection: unknown; version: number;
}

function rowToCore(row: CoreRow): Core {
  const state: CoreState = {
    id: row.id, ownerId: row.owner_id, name: row.name,
    particleCount: Number(row.particle_count), speed: Number(row.speed),
    linkDensity: Number(row.link_density), pulseHz: Number(row.pulse_hz),
    accentId: row.accent_id, topologyId: row.topology_id,
    activePresetId: row.active_preset_id, selection: row.selection as string[], version: row.version,
  };
  return Core.reconstitute(state); // инварианты проверяются здесь
}

export class PgCoreRepository implements CoreRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string): Promise<Core | null> {
    const r = await this.db.query(
      'SELECT id, owner_id, name, particle_count, speed, link_density, pulse_hz,' +
      ' accent_id, topology_id, active_preset_id, selection, version' +
      ' FROM cores WHERE id = $1', [id]);
    if (!r.rowCount) return null;
    return rowToCore(r.rows[0] as CoreRow);
  }

  async insert(core: Core): Promise<void> {
    const s = core.snapshot();
    await this.db.query(
      'INSERT INTO cores (id, owner_id, name, particle_count, speed, link_density, pulse_hz,' +
      ' accent_id, topology_id, active_preset_id, selection, version)' +
      ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)',
      [s.id, s.ownerId, s.name, s.particleCount, s.speed, s.linkDensity, s.pulseHz,
        s.accentId, s.topologyId, s.activePresetId, JSON.stringify(s.selection), core.version]);
  }

  async updateWithVersion(core: Core, expectedVersion: number): Promise<boolean> {
    const s = core.snapshot();
    const r = await this.db.query(
      'UPDATE cores SET name=$1, particle_count=$2, speed=$3, link_density=$4, pulse_hz=$5,' +
      ' accent_id=$6, topology_id=$7, active_preset_id=$8, selection=$9::jsonb, version=$10' +
      ' WHERE id=$11 AND version=$12',
      [s.name, s.particleCount, s.speed, s.linkDensity, s.pulseHz, s.accentId, s.topologyId,
        s.activePresetId, JSON.stringify(s.selection), expectedVersion + 1, core.id, expectedVersion]);
    if (!r.rowCount) return false;
    core.markSaved(expectedVersion + 1);
    return true;
  }
}
