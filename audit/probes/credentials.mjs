#!/usr/bin/env node
// Проба «единый dev-доступ»: имена и значения учётных данных берутся из одного стандарта
// (doc/dev-credentials.md), а не придумываются каждым прогоном. Проверяем ПОЛОЖИТЕЛЬНО: то, что должно
// быть в прогоне, там есть. Отрицательное («есть лишние пароли») не ищем: у тестов бывают свои
// «неверные» пароли, и придирка на ровном месте хуже пропуска — лишнее читает аудитор.
//
// Запуск: node audit/probes/credentials.mjs --dir <папка прогона> [--json <файл>]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const runDir = path.resolve(arg('dir') || '.');
// fileURLToPath, а не url.pathname: путь стенда кириллический, а pathname отдаёт %D0%... — файл «не найден».
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const stdPath = path.join(repoRoot, 'doc', 'dev-credentials.md');

const findings = [];
const notes = [];
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

// 1) стандарт стенда
const std = read(stdPath);
if (!std) {
  findings.push({ id: 'no-standard', severity: 'major', file: 'doc/dev-credentials.md', line: 1, detail: 'нет стандарта dev-доступа — проверять нечего' });
} else {
  // из таблиц стандарта: | сервис | `VAR` | `value` |
  const pairs = [];
  for (const line of std.split(/\r?\n/)) {
    const m = line.match(/^\|[^|]*\|\s*`([A-Z_]+)`\s*\|\s*`([^`]+)`\s*\|/);
    if (m) pairs.push([m[1], m[2]]);
  }
  const demo = (std.match(/`(observer@[a-z.]+)`/) || [])[1] || null;

  // 2) .env.example: каждый объявленный ключ с объявленным значением
  const envPath = path.join(runDir, '.env.example');
  const env = read(envPath);
  if (!env) {
    findings.push({ id: 'no-env-example', severity: 'major', file: '.env.example', line: 1, detail: 'нет .env.example — аудитор не поднимет прогон из чистого клона' });
  } else {
    for (const [k, want] of pairs) {
      const m = env.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.*)$', 'm'));
      if (!m) { findings.push({ id: 'env-key-missing', severity: 'major', file: '.env.example', line: 1, detail: `в .env.example нет ${k} (по стандарту: ${want})` }); continue; }
      const got = m[1].trim().replace(/^["']|["']$/g, '');
      if (got !== want) findings.push({ id: 'env-value-other', severity: 'major', file: '.env.example', line: 1, detail: `${k}=${got || '(пусто)'}, а по стандарту ${k}=${want}` });
    }
  }

  // 3) демо-аккаунт объявлен там, где аудитор его прочтёт: README прогона или приёмка
  if (demo) {
    let where = [];
    if ((read(path.join(runDir, 'README.md')) || '').includes(demo)) where.push('README.md');
    const acc = path.join(runDir, 'acceptance');
    if (fs.existsSync(acc)) for (const f of fs.readdirSync(acc)) {
      if ((read(path.join(acc, f)) || '').includes(demo)) { where.push('acceptance/' + f); break; }
    }
    if (!where.length) findings.push({ id: 'demo-account-not-declared', severity: 'major', file: 'README.md', line: 1, detail: `демо-аккаунт ${demo} нигде не объявлен — аудитор не войдёт, не читая код` });
    else notes.push({ id: 'demo-account', severity: 'notice', file: where[0], line: 1, detail: `демо-аккаунт объявлен в ${where.join(', ')}` });
  }
}

const result = { target: runDir, summary: { run: path.basename(runDir), findings: findings.length, notes: notes.length }, findings, notes };
const out = arg('json');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(`credentials: находок ${findings.length}, замечаний ${notes.length}`);
for (const f of findings) console.log(`  [${f.severity}] ${f.file}:${f.line} — ${f.detail}`);
for (const f of notes) console.log(`  [${f.severity}] ${f.file}:${f.line} — ${f.detail}`);
process.exit(findings.length ? 1 : 0);
