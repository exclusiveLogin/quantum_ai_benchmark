/**
 * Сиид домена: идемпотентен (ON CONFLICT DO NOTHING) — повторный запуск не ломает состояние (A4).
 * Наполняет справочники (8 узлов, 4 пресета, 14 топологий, 7 акцентов) из доменных данных
 * и создаёт демо-аккаунты из окружения (doc/dev-credentials.md) с ядром на пользователя.
 */
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getPool, withTransaction } from './pg';
import { ACCENTS, NODES, PRESETS, TOPOLOGIES } from '../domain/reference';
import { Core } from '../domain/core';
import type { Config } from '../config';

export async function seed(config: Config): Promise<{ seeded: boolean; reason?: string }> {
  const pool = getPool();

  // Справочники — вставляем, если пусто (повторный запуск не дублирует).
  const nodeCount = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM nodes');
  if (Number(nodeCount.rows[0].count) === 0) {
    await withTransaction(async (client) => {
      for (let i = 0; i < NODES.length; i++) {
        const n = NODES[i];
        await client.query(
          'INSERT INTO nodes (id, name, channel, voltage, load, sort_order) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
          [n.id, n.name, n.channel, n.voltage, n.load, i],
        );
      }
      for (let i = 0; i < PRESETS.length; i++) {
        const p = PRESETS[i];
        await client.query(
          `INSERT INTO presets (id, label, accent, topology, topology_alt, speed, link_density, pulse_hz, log_mood, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
          [p.id, p.label, p.accent, p.topology, p.topologyAlt ?? null, p.speed, p.linkDensity, p.pulseHz, p.logMood, i],
        );
      }
      for (let i = 0; i < TOPOLOGIES.length; i++) {
        const t = TOPOLOGIES[i];
        await client.query(
          'INSERT INTO topologies (id, label, family, tilt_x, tilt_y, sort_order) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
          [t.id, t.label, t.family, t.camera.tiltX, t.camera.tiltY, i],
        );
      }
      for (let i = 0; i < ACCENTS.length; i++) {
        const a = ACCENTS[i];
        await client.query(
          'INSERT INTO accents (id, label, hex, sort_order) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
          [a.id, a.label, a.hex, i],
        );
      }
    });
  }

  // Демо-аккаунты: только из env (S30); пароли — только хешем (S9).
  for (const account of config.seed) {
    const existing = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [account.email]);
    if (existing.rows.length > 0) continue;

    const userId = randomUUID();
    const hash = await bcrypt.hash(account.password, 10);
    await withTransaction(async (client) => {
      await client.query(
        'INSERT INTO users (id, email, password_hash, role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING',
        [userId, account.email, hash, account.role],
      );
      // coresPerUser: 1 — ядро на пользователя (settings.json seed).
      const core = Core.create(randomUUID(), userId, `Ядро ${account.email}`);
      const p = core.projection();
      await client.query(
        `INSERT INTO cores (id, owner_id, name, version, particle_count, speed, link_density, pulse_hz, accent_id, topology_id, active_preset_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING`,
        [p.id, userId, core.name, p.version, p.particleCount, p.speed, p.linkDensity, p.pulseHz, 'auto', p.topologyId, p.activePresetId],
      );
    });
  }

  return { seeded: true };
}