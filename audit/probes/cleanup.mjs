#!/usr/bin/env node
// Проба «убрал за собой»: команда, поднявшая контейнеры, обязана снести их при ЛЮБОМ коде выхода.
//
// Зачем. Стенд — одна машина: оставленный стек занимает порты и тома, и следующий прогон падает на
// подъёме. Требование канона: снос живёт в самом скрипте (trap EXIT / try-finally / process.on), а не
// «потом руками». Здесь два сигнала:
//   статика — есть файл/скрипт, который ПОДНИМАЕТ стек, но сноса рядом нет → находка;
//   факт    — на момент проверки стек прогона поднят (мог остаться от прогона или от ручной проверки),
//             и висят тома с меткой проекта → сообщение (не находка: чужой подъём выглядит так же).
//
// Запуск: node audit/probes/cleanup.mjs --dir <папка прогона> [--json <файл>]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);
// Только СКРИПТЫ: в `docker-compose.yml` команды писать негде, а `acceptance/results.json` — артефакт,
// в котором просто процитирован подъём. Их проверка давала бы находки на ровном месте.
const EXT = new Set(['.mjs', '.cjs', '.js', '.ts', '.sh', '.ps1']);
const isScript = (name) => EXT.has(path.extname(name).toLowerCase()) || name === 'package.json';
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const runDir = path.resolve(arg('dir') || '.');
const runName = path.basename(runDir);

function walk(dir, out = []) {
  let es = [];
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p, out); }
    else if (isScript(e.name)) out.push(p);
  }
  return out;
}

const UP = /(docker\s+compose|docker-compose)\s+up\b/;
const DOWN = /(docker\s+compose|docker-compose)\s+down\b/;
const GUARD = /trap\s|finally\b|process\.on\(\s*['"](exit|SIGINT|SIGTERM)|process\.once\(\s*['"](exit|SIGINT|SIGTERM)/;

const findings = [];
const notes = [];
const raisers = [];
for (const file of walk(runDir)) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
  if (!UP.test(text)) continue;
  const rel = path.relative(runDir, file).replace(/\\/g, '/');
  raisers.push(rel);
  // Поднимает — должен и опускать. Три исхода:
  //   сторож (trap/finally/process.on) — снос гарантирован и на падении, и на прерывании;
  //   только `compose down` — снос есть, но не гарантирован: на упавшей команде до него не дойдут;
  //   ничего — находка: после выхода контейнеры останутся.
  const line = (text.split(/\r?\n/).findIndex((l) => UP.test(l)) + 1) || 1;
  if (GUARD.test(text)) continue;
  if (DOWN.test(text)) {
    notes.push({ id: 'teardown-not-guaranteed', severity: 'notice', file: rel, line,
      detail: 'снос в скрипте есть, но без сторожа (trap/finally): на падении или Ctrl-C до него не дойдёт — проверь прогоном команды' });
    continue;
  }
  findings.push({
    id: 'no-teardown', severity: 'major', file: rel, line,
    detail: 'файл поднимает стек, но сноса в нём нет: нет `compose down` и нет trap/finally — контейнеры останутся после выхода',
  });
}

// факт: что висит прямо сейчас (чужой подъём неотличим — поэтому это сообщение, а не находка)
let live = null;
if (raisers.length) {
  const dc = spawnSync('docker version --format "{{.Server.Version}}"', { encoding: 'utf8', shell: true, timeout: 60000 });
  if (!dc.error && dc.status === 0) {
    const ps = spawnSync('docker compose ps -q', { cwd: runDir, encoding: 'utf8', shell: true, timeout: 60000 });
    const containers = (ps.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const vol = spawnSync(`docker volume ls -q --filter label=com.docker.compose.project=${runName}`, { encoding: 'utf8', shell: true, timeout: 60000 });
    const volumes = (vol.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    live = { containers: containers.length, volumes: volumes.length };
  }
}

const result = {
  target: runDir,
  summary: { run: runName, raisers: raisers.length, findings: findings.length, notes: notes.length, live },
  findings, notes,
};
const out = arg('json');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(`cleanup: файлов-подъёмщиков ${raisers.length}, находок ${findings.length}, замечаний ${notes.length}` +
  (live ? `, поднято сейчас: контейнеров ${live.containers}, томов ${live.volumes}` : ''));
for (const f of findings) console.log(`  [${f.severity}] ${f.file}:${f.line} — ${f.detail}`);
for (const f of notes) console.log(`  [${f.severity}] ${f.file}:${f.line} — ${f.detail}`);
if (live && (live.containers || live.volumes)) {
  console.log(`  подсказка: стек прогона поднят на момент проверки — если он остался от прогона, это нарушение уборки (снос: docker compose down -v)`);
}
process.exit(findings.length ? 1 : 0);
