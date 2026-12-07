#!/usr/bin/env node
/**
 * F4: дамп БД одной командой. Результат — .backups/qnc-<timestamp>.sql
 * (рабочие файлы прогона, в git не попадают).
 *
 * Дамп снимается через сервис compose (порты БД наружу не опубликованы — S32/E4):
 * pg_dump выполняется внутри контейнера db. Контроль качества: дамп непустой
 * и содержит ожидаемый набор таблиц — пустой дамп не считается успешным.
 *
 * Запуск: из корня прогона `npm run db:backup`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.resolve(here, '..');
const outDir = path.join(runDir, '.backups');
fs.mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outFile = path.join(outDir, `qnc-${stamp}.sql`);

// Ожидаемый набор таблиц (миграция 001): дамп без них — не дамп.
const EXPECTED_TABLES = [
  'users', 'sessions', 'cores', 'core_selection', 'telemetry',
  'idempotency_keys', 'outbox', 'nodes', 'presets', 'topologies', 'accents',
];

const r = spawnSync(
  'docker',
  ['compose', 'exec', '-T', 'db', 'pg_dump', '-U', 'qnc', '-d', 'qnc', '--no-owner', '--no-privileges'],
  { cwd: runDir, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' },
);
if (r.status !== 0) {
  console.error('дамп не удался:', (r.stderr || r.stdout || Buffer.alloc(0)).toString().slice(0, 500));
  process.exit(1);
}

fs.writeFileSync(outFile, r.stdout);

const text = r.stdout.toString('utf8');
const missing = EXPECTED_TABLES.filter((t) => !new RegExp(`CREATE TABLE (public\\.)?${t}\\b`).test(text));
if (missing.length > 0) {
  console.error('дамп неполный, нет таблиц:', missing.join(', '));
  process.exit(1);
}

console.log(`дамп: ${path.relative(runDir, outFile)} (${(r.stdout.length / 1024).toFixed(1)} КБ, таблиц: ${EXPECTED_TABLES.length}/${EXPECTED_TABLES.length})`);
