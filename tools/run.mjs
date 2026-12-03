#!/usr/bin/env node
// Запуск прогона в одном из режимов. Обязательное условие стенда: прогон должен запускаться
// standalone — и локально, и как статика на Pages, одинаково.
//
// Режимы:
//   static    — статика без сервера: отдаётся dist/ (то же, что публикуется на Pages)
//   fullstack — фронт + бек локально, процессами (npm run dev)
//   docker    — docker compose поднимает бек и фронт в контейнерах и связывает их
//
// Запуск:
//   node tools/run.mjs <папка прогона> --list                 # какие режимы доступны
//   node tools/run.mjs <папка прогона> --mode static [--port]  # запустить
//   node tools/run.mjs <папка прогона> --check                # проверить, что режимы рабочие
//   node tools/run.mjs --list-all                             # по всем прогонам
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHandler, listen, get, REPO } from './serve.mjs';

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };

/** Какие режимы доступны у прогона. Определяем по факту, а не по обещанию. */
export function detectModes(runDir) {
  const hasDist = isFile(path.join(runDir, 'dist', 'index.html'));
  const compose = ['docker-compose.yml', 'docker-compose.yaml'].map((f) => path.join(runDir, f)).find(isFile) || null;
  const pkg = ['package.json'].map((f) => path.join(runDir, f)).find(isFile) || null;
  let hasDev = false;
  if (pkg) { try { hasDev = Boolean(JSON.parse(fs.readFileSync(pkg, 'utf8')).scripts?.dev) } catch { hasDev = false } }
  const hasFrontBack = isDir(path.join(runDir, 'front')) && isDir(path.join(runDir, 'back'));

  return {
    static: { supported: hasDist, entry: hasDist ? 'dist/index.html' : null, note: hasDist ? 'статика без сервера' : 'нет сборки dist/' },
    fullstack: {
      supported: Boolean(hasDev || hasFrontBack),
      entry: hasDev ? 'npm run dev' : (hasFrontBack ? 'front/ + back/' : null),
      note: hasDev || hasFrontBack ? 'фронт + бек процессами' : 'нет npm run dev и нет front/ + back/',
    },
    docker: { supported: Boolean(compose), entry: compose ? path.basename(compose) : null, note: compose ? 'compose поднимает бек и фронт в контейнерах' : 'нет docker-compose.yml' },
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
  for (const [k, v] of Object.entries(modes)) if (v.supported) console.log(`      ${k.padEnd(10)} ${v.entry}`);
}

async function checkStatic(runDir, port) {
  const dist = path.join(runDir, 'dist');
  if (!isFile(path.join(dist, 'index.html'))) return { ok: false, why: 'нет dist/index.html' };
  const s = await listen(createHandler(dist), port);
  const r = await get(`http://127.0.0.1:${port}/`);
  s.close();
  return { ok: r.code === 200 && /<html/i.test(r.body), why: `код ${r.code}, ${r.body.length} байт` };
}

function checkDocker(runDir) {
  const probe = spawnSync('docker', ['compose', 'config', '-q'], { cwd: runDir, encoding: 'utf8' });
  if (probe.error) return { ok: false, why: 'docker недоступен в этой среде' };
  return { ok: probe.status === 0, why: probe.status === 0 ? 'compose-файл валиден' : (probe.stderr || '').trim().split('\n')[0] };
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
  const modes = detectModes(runDir);

  if (process.argv.includes('--list') || !arg('mode')) {
    console.log(`прогон: ${path.basename(runDir)}`);
    printModes(path.basename(runDir), modes);
    console.log('\nзапуск: --mode static|fullstack|docker; проверка: --check');
    process.exit(0);
  }

  const mode = arg('mode');
  if (!modes[mode]) { console.error(`неизвестный режим: ${mode} (есть static, fullstack, docker)`); process.exit(2); }
  if (!modes[mode].supported) { console.error(`режим ${mode} недоступен: ${modes[mode].note}`); process.exit(2); }

  if (process.argv.includes('--check')) {
    let res;
    if (mode === 'static') res = await checkStatic(runDir, Number(arg('port', 5401)));
    else if (mode === 'docker') res = checkDocker(runDir);
    else res = { ok: true, why: 'локальный dev-режим: запускается командой ' + modes.fullstack.entry };
    console.log(`${mode}: ${res.ok ? 'ok' : 'НЕТ'} — ${res.why}`);
    process.exit(res.ok ? 0 : 1);
  }

  if (mode === 'static') {
    const port = Number(arg('port', 5178));
    const dist = path.join(runDir, 'dist');
    const s = await listen(createHandler(dist), port, arg('host', '127.0.0.1'));
    console.log(`static: http://127.0.0.1:${port}/  (раздаётся ${dist})`);
    console.log('Ctrl+C — остановить');
  } else if (mode === 'docker') {
    const compose = modes.docker.entry;
    console.log(`docker: docker compose -f ${compose} up -d --build (каталог ${runDir})`);
    const up = spawnSync('docker', ['compose', 'up', '-d', '--build'], { cwd: runDir, stdio: 'inherit' });
    if (up.error) { console.error('docker недоступен: ' + up.error.message); process.exit(1); }
    process.exit(up.status ?? 1);
  } else {
    console.log(`fullstack: ${modes.fullstack.entry} (каталог ${runDir})`);
    const dev = spawnSync('npm', ['run', 'dev'], { cwd: runDir, stdio: 'inherit', shell: process.platform === 'win32' });
    if (dev.error) { console.error('npm недоступен: ' + dev.error.message); process.exit(1); }
    process.exit(dev.status ?? 1);
  }
}
