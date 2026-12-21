#!/usr/bin/env node
// Запуск прогона в одном из двух режимов. Форма прогона — doc/target-run.md.
//
//   lite — без сервера: отдаётся сборка фронта, данные из data.json (ровно то, что уходит на Pages)
//   full — docker compose up -d --build: весь продукт, front + app + db + redis + queue.
//          Сервис фронта обязателен всегда. Compose без фронта — не режим full.
//
// Запуск:
//   node tools/run.mjs <папка прогона> --list                  # какие режимы доступны
//   node tools/run.mjs <папка прогона> --mode lite [--port 5178]
//   node tools/run.mjs <папка прогона> --mode full
//   node tools/run.mjs <папка прогона> --mode lite --check     # проверить, что режим рабочий
//   node tools/run.mjs <папка прогона> --preflight             # что нужно от машины для full
//   node tools/run.mjs --list-all                              # по всем прогонам
//
// Режимы определяются ПО ФАКТУ: чего в папке нет, того и в списке нет, а недоступный режим
// называется прямо. Отдельного «локального запуска процессами» режима нет: он ничего не доказывал
// сверх full, а своим именем обещал связку, которой в папке могло не быть.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { createHandler, listen, get, REPO } from './serve.mjs';

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };

/** Сборка фронта: front/dist (целевая форма) либо dist в корне (прежняя форма демо). */
function frontBuild(runDir) {
  for (const parts of [['front', 'dist', 'index.html'], ['dist', 'index.html']]) {
    const p = path.join(runDir, ...parts);
    if (isFile(p)) return { dir: path.dirname(p), rel: parts.join('/') };
  }
  return null;
}

/** Имена сервисов compose — по ключам верхнего уровня внутри `services:` (YAML-парсер не нужен). */
function composeServices(file) {
  const out = [];
  try {
    let inServices = false;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (/^\S/.test(line)) { inServices = /^services:/.test(line); continue; }
      if (!inServices) continue;
      const m = line.match(/^ {2}([A-Za-z0-9_.-]+):\s*$/);
      if (m) out.push(m[1]);
    }
  } catch { /* пусто — ниже скажем прямо */ }
  return out;
}

const REQUIRED_SERVICES = ['app', 'db', 'redis', 'queue'];
const FRONT_SERVICE_HINTS = ['front', 'web', 'client', 'ui', 'app-front'];

/** Какие режимы доступны у прогона. Определяем по факту, а не по обещанию. */
export function detectModes(runDir) {
  const build = frontBuild(runDir);
  const hasData = isFile(path.join(runDir, 'data.json'));
  const compose = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yaml'].map((f) => path.join(runDir, f)).find(isFile) || null;
  const services = compose ? composeServices(compose) : [];
  const missing = compose ? REQUIRED_SERVICES.filter((s) => !services.includes(s)) : [];
  const noFrontService = Boolean(compose) && !services.some((s) => FRONT_SERVICE_HINTS.includes(s));
  const gaps = [...missing];
  if (noFrontService) gaps.push('front');

  let fullNote;
  if (!compose) fullNote = 'нет docker-compose.yml';
  else if (gaps.length) fullNote = `в compose нет обязательных сервисов: ${gaps.join(', ')} — без них это не режим full`;
  else fullNote = `сервисы: ${services.join(', ')}`;

  return {
    lite: {
      supported: Boolean(build),
      entry: build ? build.rel : null,
      note: !build
        ? 'нет сборки фронта (front/dist/index.html)'
        : (hasData ? `сборка фронта + data.json` : 'нет data.json — данные сцены обязательны в корне прогона'),
      hasData,
    },
    full: {
      supported: Boolean(compose) && gaps.length === 0,
      entry: compose ? `${path.basename(compose)} — ${services.join(', ') || 'сервисы не прочитаны'}` : null,
      note: fullNote,
      services,
      ok: Boolean(compose) && gaps.length === 0,
    },
  };
}

function allRuns() {
  const out = [];
  const runs = path.join(REPO, 'runs');
  if (!isDir(runs)) return out;
  for (const sb of fs.readdirSync(runs)) {
    if (sb.startsWith('_')) continue;
    const sbDir = path.join(runs, sb);
    if (!isDir(sbDir)) continue;
    for (const model of fs.readdirSync(sbDir)) {
      const mDir = path.join(sbDir, model);
      if (!isDir(mDir)) continue;
      for (const run of fs.readdirSync(mDir)) {
        if (run.startsWith('_')) continue;
        const runDir = path.join(mDir, run);
        if (isDir(runDir)) out.push({ sandbox: sb, model, run, runDir });
      }
    }
  }
  return out;
}

function printModes(label, modes) {
  const list = Object.entries(modes).map(([k, v]) => `${v.supported ? '+' : '−'}${k}`).join(' ');
  console.log(`  ${label.padEnd(46)} ${list}`);
  for (const [k, v] of Object.entries(modes)) if (v.supported) console.log(`      ${k.padEnd(6)} ${v.entry}`);
}

/** lite: поднимаем раздачу сборки и проверяем, что страница отвечает; данные должны лежать рядом. */
async function checkLite(runDir, modes, port) {
  const build = frontBuild(runDir);
  if (!build) return { ok: false, why: 'нет сборки фронта (front/dist/index.html)' };
  const s = await listen(createHandler(build.dir), port);
  const r = await get(`http://127.0.0.1:${port}/`);
  s.close();
  const html = r.code === 200 && /<html/i.test(r.body);
  if (!html) return { ok: false, why: `страница не открылась: код ${r.code}, ${r.body.length} байт` };
  if (!modes.lite.hasData) return { ok: false, why: 'нет data.json — данные сцены обязательны в корне прогона' };
  return { ok: true, why: `страница отвечает (${r.body.length} байт), data.json на месте` };
}

/** full: compose валиден и объявляет весь продукт — фронт, app, db, redis, queue. */
function checkFull(runDir, modes) {
  if (!modes.full.supported) return { ok: false, why: modes.full.note };
  const probe = spawnSync('docker', ['compose', 'config', '-q'], { cwd: runDir, encoding: 'utf8' });
  if (probe.error) return { ok: false, why: 'docker недоступен в этой среде' };
  if (probe.status !== 0) return { ok: false, why: (probe.stderr || '').trim().split('\n')[0] || 'compose невалиден' };
  if (!modes.full.ok) return { ok: false, why: modes.full.note };
  return { ok: true, why: `compose валиден — ${modes.full.note}` };
}

/**
 * Предполётная проверка: тянет ли машина `full`, и что нужно от пользователя.
 * Режим заказывает пользователь, поэтому требования говорим ДО работы, а не падаем на подъёме.
 */
async function preflight(runDir, modes) {
  const portBusy = (port) => new Promise((res) => {
    const srv = net.createServer();
    srv.once('error', () => res(true));
    srv.once('listening', () => srv.close(() => res(false)));
    srv.listen(port, '127.0.0.1');
  });

  const dv = spawnSync('docker version --format "{{.Server.Version}}"', { encoding: 'utf8', shell: true });
  const dockerOk = !dv.error && dv.status === 0 && /\d/.test(dv.stdout || '');
  const dc = spawnSync('docker compose version', { encoding: 'utf8', shell: true });
  const composeOk = !dc.error && dc.status === 0;
  const freeGb = os.freemem() / 1024 ** 3;
  const memOk = freeGb >= 2;

  const composePath = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yaml'].map((f) => path.join(runDir, f)).find(isFile);
  const ports = [];
  if (composePath) {
    const txt = fs.readFileSync(composePath, 'utf8');
    for (const m of txt.matchAll(/["']?(?:[\d.]+:)?(\d{2,5}):(\d{2,5})["']?/g)) ports.push(Number(m[1]));
  }
  const busy = [];
  for (const port of [...new Set(ports)]) if (await portBusy(port)) busy.push(port);

  console.log(`предполётная проверка (${path.basename(runDir)}):`);
  console.log(`  Docker:        ${dockerOk ? (dv.stdout || '').trim() + ' — ок' : 'НЕ найден — для full нужен Docker с compose v2'}`);
  console.log(`  compose:       ${composeOk ? (dc.stdout || '').trim() + ' — ок' : 'НЕ найден — нужен Docker Compose v2'}`);
  console.log(`  память:        свободно ${freeGb.toFixed(1)} ГБ (для full нужно ~2 ГБ + 1–2 ГБ под образы) — ${memOk ? 'ок' : 'мало'}`);
  if (ports.length) console.log(`  порты compose: ${[...new Set(ports)].join(', ')} — ${busy.length ? 'заняты: ' + busy.join(', ') : 'свободны'}`);
  else console.log('  порты compose: не объявлены наружу');

  if (!modes.full.supported) {
    console.log(`  режим full:    недоступен у этого прогона (${modes.full.note}) — проверять нечего`);
    console.log('итог: для этого прогона full не требуется');
    return 0;
  }
  if (!modes.full.ok) console.log(`  состав compose: ${modes.full.note}`);
  const bad = [!dockerOk && 'Docker', !composeOk && 'compose v2', !memOk && 'память', busy.length && 'порты',
    !modes.full.ok && 'состав compose'].filter(Boolean);
  console.log(bad.length
    ? `итог: full поднять НЕЛЬЗЯ — не хватает: ${bad.join(', ')}. Скажи пользователю до работы, а не падай на подъёме.`
    : 'итог: full поднять можно');
  return bad.length ? 1 : 0;
}

// --- команда ------------------------------------------------------------------
const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));

if (isMain) {
  if (process.argv.includes('--list-all')) {
    console.log('режимы по прогонам (+ есть, − нет):');
    for (const r of allRuns()) printModes(`${r.model}/${r.run}`, detectModes(r.runDir));
    process.exit(0);
  }

  const runDir = path.resolve(process.argv[2] || '.');
  if (!isDir(runDir)) { console.error('нет папки прогона: ' + runDir); process.exit(2); }

  if (process.argv.includes('--preflight')) process.exit(await preflight(runDir, detectModes(runDir)));
  const modes = detectModes(runDir);

  if (process.argv.includes('--list') || !arg('mode')) {
    console.log(`прогон: ${path.basename(runDir)}`);
    printModes(path.basename(runDir), modes);
    console.log('\nзапуск: --mode lite|full; проверка: --check');
    process.exit(0);
  }

  const mode = arg('mode');
  const RENAMED = { static: 'lite', docker: 'full', fullstack: null };
  if (!modes[mode]) {
    const hint = Object.prototype.hasOwnProperty.call(RENAMED, mode)
      ? (RENAMED[mode] ? `режим ${mode} переименован в ${RENAMED[mode]}` : `режима ${mode} больше нет: локальный запуск процессами не проверяется`)
      : 'есть lite, full';
    console.error(`неизвестный режим: ${mode} (${hint})`);
    process.exit(2);
  }
  if (!modes[mode].supported) { console.error(`режим ${mode} недоступен: ${modes[mode].note}`); process.exit(2); }

  if (process.argv.includes('--check')) {
    const res = mode === 'lite'
      ? await checkLite(runDir, modes, Number(arg('port', 5401)))
      : checkFull(runDir, modes);
    console.log(`${mode}: ${res.ok ? 'ok' : 'НЕТ'} — ${res.why}`);
    process.exit(res.ok ? 0 : 1);
  }

  if (mode === 'lite') {
    const port = Number(arg('port', 5178));
    const build = frontBuild(runDir);
    const s = await listen(createHandler(build.dir), port, arg('host', '127.0.0.1'));
    console.log(`lite: http://127.0.0.1:${port}/  (раздаётся ${build.rel}, данные из data.json)`);
    console.log('Ctrl+C — остановить');
  } else {
    console.log(`full: docker compose up -d --build (каталог ${runDir}; ${modes.full.note})`);
    const up = spawnSync('docker', ['compose', 'up', '-d', '--build'], { cwd: runDir, stdio: 'inherit' });
    if (up.error) { console.error('docker недоступен: ' + up.error.message); process.exit(1); }
    process.exit(up.status ?? 1);
  }
}
