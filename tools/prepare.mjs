#!/usr/bin/env node
// Подготовка стенда: собрать демо-прогоны и собрать отчёты. Выполняется перед дашбордом
// (автоматически через `predash`) и в CI. Запуск вручную: npm run prep
//
//   node tools/prepare.mjs [--no-build] [--strict] [--only <подстрока>]
//
// Что делает по каждому прогону:
//   - серверный/fullstack (есть compose) — пропускает: он собирается в контейнере;
//   - нет build-скрипта — пропускает: собирать нечего;
//   - dist свежее исходников — пропускает: «уже собрано»;
//   - иначе: ставит зависимости (если нет node_modules) и запускает сборку.
// Затем собирает отчёты (tools/reports.mjs). Это единственное место, где живут правила сборки
// демо: workflow их не дублирует.
//
// Код возврата: 0 — стенд подготовлен (даже если часть сборок не прошла: дашборд покажет это
// отсутствием ссылки). С --strict несобранный прогон = ошибка (для CI).
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanRuns, detectTest, isFile, newestMtime } from './scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const NO_BUILD = process.argv.includes('--no-build');
const STRICT = process.argv.includes('--strict');
const ONLY = arg('only');

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } };
const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', timeout: 600000 });

const runs = scanRuns(path.join(ROOT, 'runs')).filter((r) => !ONLY || r.rel.includes(ONLY));
const results = [];

for (const r of runs) {
  const test = detectTest(r.dir, r.name);
  const pkgPath = path.join(r.dir, 'package.json');
  const pkg = readJson(pkgPath);
  const hasCompose = isFile(path.join(r.dir, 'docker-compose.yml')) || isFile(path.join(r.dir, 'docker-compose.yaml'));
  const distIndex = path.join(r.dir, 'dist', 'index.html');

  if (test !== 'demo' || hasCompose) { results.push({ r, state: 'пропуск', why: 'нужен сервер: собирается в контейнере' }); continue; }
  if (!pkg || !pkg.scripts || !pkg.scripts.build) { results.push({ r, state: 'пропуск', why: 'нет сборки (build) в package.json' }); continue; }

  if (isFile(distIndex) && !NO_BUILD) {
    const fresh = fs.statSync(distIndex).mtimeMs;
    const newest = newestMtime(r.dir);
    if (fresh >= newest) { results.push({ r, state: 'уже собрано', why: 'dist свежее исходников' }); continue; }
  }
  if (NO_BUILD) { results.push({ r, state: 'пропуск', why: '--no-build' }); continue; }

  const hasModules = fs.existsSync(path.join(r.dir, 'node_modules'));
  if (!hasModules) {
    const useCi = isFile(path.join(r.dir, 'package-lock.json'));
    const inst = run('npm', [useCi ? 'ci' : 'install', '--no-audit', '--no-fund'], r.dir);
    if (inst.status !== 0) {
      results.push({ r, state: 'ОШИБКА', why: 'зависимости не встали: ' + ((inst.stderr || inst.stdout || '').split('\n').filter(Boolean).pop() || 'см. лог') });
      continue;
    }
  }

  const t0 = Date.now();
  const b = run('npm', ['run', 'build'], r.dir);
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  if (b.status !== 0) {
    const last = (b.stderr || b.stdout || '').split('\n').filter(Boolean).pop() || 'см. лог';
    results.push({ r, state: 'ОШИБКА', why: `сборка упала за ${dt}с: ${last.slice(0, 120)}` });
  } else if (!isFile(distIndex)) {
    results.push({ r, state: 'ОШИБКА', why: `сборка прошла, но нет dist/index.html (${dt}с)` });
  } else {
    results.push({ r, state: 'собрано', why: `${dt}с` });
  }
}

console.log('подготовка стенда:');
for (const { r, state, why } of results) {
  const mark = state === 'ОШИБКА' ? 'НЕТ ' : 'ok  ';
  console.log(`  ${mark} ${r.rel} — ${state}${why ? ` (${why})` : ''}`);
}
if (!results.length) console.log('  прогонов нет — собирать нечего');

// отчёты — всегда: дашборд читает только финальный артефакт
const rep = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'reports.mjs')], { encoding: 'utf8', timeout: 300000 });
process.stdout.write((rep.stdout || '').split('\n').slice(0, 2).join('\n') + '\n');

// список того, что публикуется статикой. Правило «какой прогон публикуется» живёт здесь,
// а не в YAML: workflow только читает этот манифест.
const publish = [];
for (const r of runs) {
  const test = detectTest(r.dir, r.name);
  const hasCompose = isFile(path.join(r.dir, 'docker-compose.yml')) || isFile(path.join(r.dir, 'docker-compose.yaml'));
  if (test !== 'demo' || hasCompose) continue;
  const distIndex = path.join(r.dir, 'dist', 'index.html');
  if (!isFile(distIndex)) continue;
  // публикуем только то, что реально открывается из вложенного пути
  if (/(?:src|href)="\//.test(fs.readFileSync(distIndex, 'utf8'))) {
    results.push({ r, state: 'ОШИБКА', why: 'сборка ссылается на ресурсы от корня — не публикуется' });
    continue;
  }
  publish.push(r.rel + '/');
}
const siteFile = path.join(ROOT, 'reports', 'site.json');
try {
  fs.writeFileSync(siteFile, JSON.stringify({ generated: new Date().toISOString(), publish }, null, 2) + '\n', 'utf8');
  console.log(`  публикуется статикой: ${publish.length}${publish.length ? ' — ' + publish.join(', ') : ''}`);
} catch (e) {
  console.log('  ! не удалось записать reports/site.json: ' + e.message);
}

const failed = results.filter((x) => x.state === 'ОШИБКА');
const built = results.filter((x) => x.state === 'собрано').length;
console.log(`PREP — ${failed.length ? `не собрано: ${failed.length}` : 'PASS'}: собрано ${built}, пропущено ${results.length - built - failed.length}${rep.status === 0 ? ', отчёты собраны' : ', ОТЧЁТЫ НЕ СОБРАЛИСЬ'}`);
process.exit(rep.status !== 0 || (STRICT && failed.length) ? 1 : 0);
