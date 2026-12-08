#!/usr/bin/env node
/**
 * F4: накат дампа БД. Аргумент — путь к дампу; без аргумента берётся самый
 * свежий из .backups/. Публичная схема пересоздаётся, дамп накладывается
 * с ON_ERROR_STOP (любая ошибка — отказ, а не «почти наложилось»).
 *
 * Контроль: после наката таблицы на месте и данные читаются (count по users/cores).
 *
 * Запуск: из корня прогона `npm run db:restore [путь-к-дампу]`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.resolve(here, '..');

function compose(args, opts = {}) {
  return spawnSync('docker', ['compose', ...args], { cwd: runDir, encoding: 'utf8', ...opts });
}

function pickDump() {
  if (process.argv[2]) return path.resolve(process.argv[2]);
  const dir = path.join(runDir, '.backups');
  if (!fs.existsSync(dir)) return null;
  const dumps = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  return dumps.length > 0 ? path.join(dir, dumps[dumps.length - 1]) : null;
}

const target = pickDump();
if (!target || !fs.existsSync(target)) {
  console.error('дамп не найден: укажи путь или сделай npm run db:backup');
  process.exit(1);
}
console.log('накат дампа:', path.relative(runDir, target));

// 1. Пересоздание публичной схемы (дамп содержит CREATE TABLE без IF NOT EXISTS).
const drop = compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-v', 'ON_ERROR_STOP=1', '-c',
  'DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO qnc;']);
if (drop.status !== 0) {
  console.error('не удалось пересоздать схему:', drop.stderr || drop.stdout);
  process.exit(1);
}

// 2. Накат дампа через stdin контейнера.
const dump = fs.readFileSync(target, 'utf8');
const apply = compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-v', 'ON_ERROR_STOP=1'], { input: dump });
if (apply.status !== 0) {
  console.error('дамп не накатился:', (apply.stderr || apply.stdout).slice(-800));
  process.exit(1);
}

// 3. Контроль: таблицы на месте, демо-пользователь читается.
const check = compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-tAc',
  "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public') || '|' || (SELECT count(*) FROM users) || '|' || (SELECT count(*) FROM cores)"]);
if (check.status !== 0) {
  console.error('контрольный запрос не прошёл:', check.stderr);
  process.exit(1);
}
const [tables, users, cores] = check.stdout.trim().split('|');
if (Number(tables) < 11) {
  console.error('после наката таблиц меньше ожидаемых:', tables, '< 11');
  process.exit(1);
}
console.log(`накат контрол: таблиц ${tables}, users ${users}, cores ${cores} — данные вернулись`);
