#!/usr/bin/env node
// Аудит — сборка проб по одному прогону в слой `.verify/` (`audit_*`) для внутреннего аудитора
// и независимого судьи. Пишет результат строго в `<прогон>/.verify/` с префиксом `audit_`.
//
// Запуск:
//   node run.mjs <папка прогона> [--modules <node_modules прогона>] [--exe <браузер>]
//                [--app <каталог со сборкой>] [--concept <понятие>]... [--out <каталог>]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const argAll = (n) => { const o = []; process.argv.forEach((a, i) => { if (a === '--' + n) o.push(process.argv[i + 1]); }); return o; };

const runDir = path.resolve(process.argv[2] || '.');
if (!fs.existsSync(runDir)) { console.error('нет папки прогона: ' + runDir); process.exit(2); }
const outDir = path.resolve(arg('out') || path.join(runDir, '.verify'));
fs.mkdirSync(outDir, { recursive: true });
const stamp = path.basename(runDir);
const modules = arg('modules');
const exe = arg('exe');

function probe(script, args, outName) {
  const out = path.join(outDir, `audit_${outName}.json`);
  const r = spawnSync(process.execPath, [path.join(HERE, 'probes', script), ...args, '--json', out],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let data = null;
  try { data = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null; } catch { data = null; }
  return { script, code: r.status, data, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim().slice(0, 400) };
}

const results = { run: runDir, generated: new Date().toISOString(), probes: {} };

// 1) качество кода (статически, всегда)
results.probes.quality = probe('quality.mjs', ['--dir', runDir], 'quality');

// 1.5) подглядывание: следы чужих прогонов в своих артефактах (статика, всегда)
results.probes.foreign = probe('foreign-runs.mjs', ['--dir', runDir], 'foreign-runs');
// 1.6) единый dev-доступ: имена и значения учётных данных — из стандарта, а не свои у каждого прогона
results.probes.credentials = probe('credentials.mjs', ['--dir', runDir], 'credentials');

// 1.7) уборка за собой: снос предусмотрен в скриптах прогона + что поднято на момент проверки.
// Ставим ДО серверной пробы: та поднимает стек сама, и факт «поднято» был бы её заслугой, а не прогона.
results.probes.cleanup = probe('cleanup.mjs', ['--dir', runDir], 'cleanup');

// 2) поведение (нужна сборка; берём --app, иначе dist/, иначе папку прогона)
const appDir = arg('app') || (fs.existsSync(path.join(runDir, 'dist')) ? path.join(runDir, 'dist') : null);
if (appDir && fs.existsSync(path.join(appDir, 'index.html'))) {
  const a = ['--dir', appDir];
  if (modules) a.push('--modules', modules);
  if (exe) a.push('--exe', exe);
  results.probes.behavior = probe('behavior.mjs', a, 'behavior');
} else {
  results.probes.behavior = { script: 'behavior.mjs', code: null, skipped: true,
    reason: 'нет собранного приложения (dist/index.html или --app) — сначала сборка прогона' };
}

// 2.5) серверный стек: машинная проба compose (не определение режима full). Если стек уже поднят — не трогаем его
// (проверяем как есть); иначе поднимаем. Полный цикл down -v/up — по флагу --cycle.
const composeFile = ['docker-compose.yml', 'docker-compose.yaml'].map((f) => path.join(runDir, f)).find((f) => fs.existsSync(f));
if (composeFile) {
  const outModes = path.join(outDir, 'audit_modes.json');
  const a = ['--dir', runDir, '--json', outModes];
  const ps = spawnSync('docker compose ps -q', { cwd: runDir, encoding: 'utf8', shell: true });
  const alreadyUp = ps.status === 0 && (ps.stdout || '').trim().length > 0;
  if (alreadyUp) a.push('--no-up');
  if (process.argv.includes('--cycle')) a.push('--cycle');
  const r = spawnSync(process.execPath, [path.join(HERE, 'attack.mjs'), ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let data = null;
  try { data = fs.existsSync(outModes) ? JSON.parse(fs.readFileSync(outModes, 'utf8')) : null; } catch { data = null; }
  results.probes.modes = { script: 'attack.mjs', code: r.status, data, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim().slice(0, 400) };
} else {
  results.probes.modes = { script: 'attack.mjs', code: null, skipped: true,
    reason: 'нет docker-compose.yml — режим full недоступен у этого прогона' };
}

// 3) задел под масштабируемость
const concepts = argAll('concept');
if (concepts.length || arg('patch')) {
  const a = ['--dir', runDir];
  for (const c of concepts) a.push('--concept', c);
  if (arg('patch')) a.push('--patch', arg('patch'));
  results.probes.extension = probe('extension.mjs', a, 'extension');
}

const verdict = (p) => p.skipped ? 'SKIP' : (p.code === 0 ? 'PASS' : p.code === null ? 'SKIP' : 'FAIL');
console.log(`audit: ${stamp}`);
for (const [name, p] of Object.entries(results.probes)) {
  console.log(`  ${name.padEnd(10)} ${verdict(p)}${p.reason ? ' — ' + p.reason : ''}${p.stdout ? '\n     ' + p.stdout.split('\n').join('\n     ') : ''}`);
}
const checks = Object.fromEntries(Object.entries(results.probes).map(([k, v]) => [k, { verdict: verdict(v), code: v.code, skipped: !!v.skipped, reason: v.reason || null }]));
fs.writeFileSync(path.join(outDir, 'audit_summary.json'), JSON.stringify({
  run: runDir, generated: results.generated, probes: checks,
}, null, 2) + '\n', 'utf8');

// Режимы машинного слоя: lite — по пробам поведения на сборке (данные читаются из data.json),
// full — по серверной пробе. «Не проверялся» пишем честно, а не зелёным.
const liteMode = !appDir
  ? { state: 'not_checked', how: 'нет сборки фронта — режим lite проверять нечем' }
  : (results.probes.behavior.code === 0
    ? { state: 'ok', how: 'сборка отдаётся как страница, данные читаются из data.json (пробы поведения)' }
    : { state: 'fail', how: 'пробы поведения по сборке провалились' });
const fullMode = (results.probes.modes && results.probes.modes.data && results.probes.modes.data.modes && results.probes.modes.data.modes.full)
  || { state: 'not_checked', how: results.probes.modes && results.probes.modes.reason ? results.probes.modes.reason : 'нет compose — режим full недоступен' };
const modesOut = { lite: liteMode, full: fullMode };

// Вердикт машинного слоя аудита — отдельным файлом, чтобы дашборд не выдавал его за приговор судьи.
// Машинный слой это ПОЛ: «ничего не сломалось». Приговор выносит судья и пишет СВОЙ файл
// (judge_verdict.json); этот файл его не подменяет.
const probed = Object.values(results.probes).filter((p) => !p.skipped);
const vals = probed.map(verdict);
const machineVerdict = vals.includes('FAIL') ? 'FAIL' : (vals.length ? 'PASS' : 'SKIP');
fs.writeFileSync(path.join(outDir, 'audit_verdict.json'), JSON.stringify({
  run: path.basename(runDir), generated: results.generated,
  layer: 'machine', verdict: machineVerdict, checks,
  // Что машинный слой РЕАЛЬНО прогнал по режимам: дашборд показывает это отдельно от «по факту».
  modes: modesOut,
  note: 'машинный слой аудита: пол, а не приговор; вердикт судьи пишется отдельным файлом judge_verdict.json',
}, null, 2) + '\n', 'utf8');
console.log(`режимы (машинный слой): lite=${modesOut.lite.state} full=${modesOut.full.state}`);
console.log(`вердикт (машинный слой): ${machineVerdict}`);
console.log(`результаты: ${outDir}`);
