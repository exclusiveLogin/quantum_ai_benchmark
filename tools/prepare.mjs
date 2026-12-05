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
// демо: workflow их не дублирует. Первым делом собирается дашборд (tools/dash.mjs): его страница
// должна быть самодостаточной — zod и схема вшиты, node_modules на площадку не едет.
//
// Код возврата: 0 — стенд подготовлен (даже если часть сборок не прошла: дашборд покажет это
// отсутствием ссылки). С --strict несобранный прогон = ошибка (для CI).
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanRuns, detectTest, frontPart, buildDir, dataFile, isFile, newestMtime, trackedRuns, runKey } from './scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const NO_BUILD = process.argv.includes('--no-build');
const STRICT = process.argv.includes('--strict');
const ONLY = arg('only');

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } };
const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', timeout: 600000 });

// дашборд: один собранный файл вместо страницы, тянущей zod из node_modules
{
  const d = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dash.mjs')], { encoding: 'utf8', timeout: 120000 });
  process.stdout.write(((d.stdout || '') + (d.stderr || '')).split('\n').slice(0, 2).join('\n') + '\n');
  if (d.status !== 0) console.log('  ! дашборд не собрался — площадка будет без страницы');
}

const results = [];

/**
 * На стенд попадают только прогоны, которые лежат в git ЭТОГО чекаута: прогон из ветки, рабочей копии
 * или чужого дерева на площадку не уезжает. На CI чекаут — это main, поэтому на Pages уезжает main.
 * git недоступен — сборку не блокируем, но говорим об этом прямо (и в манифест такой прогон не попадёт).
 */
const tracked = trackedRuns(ROOT);
if (!tracked) console.log('  ! git недоступен — фильтр «только прогоны из этого чекаута» не применён');

const allRuns = scanRuns(path.join(ROOT, 'runs')).filter((r) => !ONLY || r.rel.includes(ONLY));
const runs = [];
for (const r of allRuns) {
  const rel = runKey(r.rel);
  if (tracked && !tracked.has(rel)) {
    results.push({ r, state: 'пропуск', why: 'прогона нет в git этого чекаута (ветка или рабочая копия) — на стенд не уезжает' });
    continue;
  }
  runs.push(r);
}

for (const r of runs) {
  // Фронт: front/ (частей две) либо корень прогона (часть одна — демо). Серверный прогон без фронта
  // собирать нечего: он поднимается контейнером в режиме full.
  const front = frontPart(r.dir);
  if (!front) { results.push({ r, state: 'пропуск', why: 'серверный прогон: фронта нет, собирается в контейнере' }); continue; }
  const pkgPath = path.join(front.dir, 'package.json');
  const pkg = readJson(pkgPath);
  const distIndex = path.join(front.dir, 'dist', 'index.html');

  if (!pkg || !pkg.scripts || !pkg.scripts.build) { results.push({ r, state: 'пропуск', why: 'нет сборки (build) в package.json фронта' }); continue; }

  if (isFile(distIndex) && !NO_BUILD) {
    const fresh = fs.statSync(distIndex).mtimeMs;
    const newest = newestMtime(front.dir);
    if (fresh >= newest) { results.push({ r, state: 'уже собрано', why: 'сборка свежее исходников' }); continue; }
  }
  if (NO_BUILD) { results.push({ r, state: 'пропуск', why: '--no-build' }); continue; }

  const hasModules = fs.existsSync(path.join(front.dir, 'node_modules'));
  if (!hasModules) {
    const useCi = isFile(path.join(front.dir, 'package-lock.json'));
    const inst = run('npm', [useCi ? 'ci' : 'install', '--no-audit', '--no-fund'], front.dir);
    if (inst.status !== 0) {
      results.push({ r, state: 'ОШИБКА', why: 'зависимости не встали: ' + ((inst.stderr || inst.stdout || '').split('\n').filter(Boolean).pop() || 'см. лог') });
      continue;
    }
  }

  const t0 = Date.now();
  const b = run('npm', ['run', 'build'], front.dir);
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  if (b.status !== 0) {
    const last = (b.stderr || b.stdout || '').split('\n').filter(Boolean).pop() || 'см. лог';
    results.push({ r, state: 'ОШИБКА', why: `сборка упала за ${dt}с: ${last.slice(0, 120)}` });
  } else if (!isFile(distIndex)) {
    results.push({ r, state: 'ОШИБКА', why: `сборка прошла, но сборки фронта нет (${dt}с)` });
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
  const build = buildDir(r.dir);
  if (!build) continue;                       // нет сборки фронта — публиковать нечего
  // публикуем только то, что реально открывается из вложенного пути
  if (/(?:src|href)="\//.test(fs.readFileSync(path.join(build.dir, 'index.html'), 'utf8'))) {
    results.push({ r, state: 'ОШИБКА', why: 'сборка ссылается на ресурсы от корня — не публикуется' });
    continue;
  }
  // Отсутствие data.json (требование канона для новых прогонов) помечается в отчёте проблемой,
  // но публикацию не отменяет: сборка, которая открывается из своей папки, показывается как есть.
  // в манифесте указываем и папку прогона, и папку сборки: workflow копирует ровно это
  publish.push({ rel: r.rel + '/', build: build.rel });
}
const siteFile = path.join(ROOT, 'reports', 'site.json');
try {
  fs.writeFileSync(siteFile, JSON.stringify({ generated: new Date().toISOString(), publish }, null, 2) + '\n', 'utf8');
  console.log(`  публикуется статикой: ${publish.length}${publish.length ? ' — ' + publish.map((e) => e.rel + ' (из ' + e.build + ')').join(', ') : ''}`);
} catch (e) {
  console.log('  ! не удалось записать reports/site.json: ' + e.message);
}

const failed = results.filter((x) => x.state === 'ОШИБКА');
const built = results.filter((x) => x.state === 'собрано').length;
console.log(`PREP — ${failed.length ? `не собрано: ${failed.length}` : 'PASS'}: собрано ${built}, пропущено ${results.length - built - failed.length}${rep.status === 0 ? ', отчёты собраны' : ', ОТЧЁТЫ НЕ СОБРАЛИСЬ'}`);
process.exit(rep.status !== 0 || (STRICT && failed.length) ? 1 : 0);
