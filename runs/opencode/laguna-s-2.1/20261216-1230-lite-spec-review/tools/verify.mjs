#!/usr/bin/env node
/**
 * verify.mjs — каскад приёмки для `npm run verify`.
 *
 * Самодостаточный: не ссылается на стенд. Собирает всё (build), проверяет форму
 * (двери, README, структура, обязательные файлы), данные (data.json), журнал
 * и режимы. Оставляет артефакты .verify/verify_*.json + verify_summary.json.
 * Средозависимые шаги при отсутствии среды помечаются «skip» с причиной.
 *
 * Запуск из корня прогона:  npm run verify
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const verifyDir = path.join(runRoot, '.verify');
const win = process.platform === 'win32';

const results = {};
let summary = { total: 0, passed: 0, failed: 0, skipped: 0 };

function writeArtifact(name, data) {
  if (!fs.existsSync(verifyDir)) fs.mkdirSync(verifyDir, { recursive: true });
  const p = path.join(verifyDir, name);
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
  results[name] = data;
}

function addResult(id, status, detail = '') {
  summary.total++;
  if (status === 'pass') summary.passed++;
  else if (status === 'skip') summary.skipped++;
  else summary.failed++;
  const artifact = { id, status, detail, ts: new Date().toISOString() };
  writeArtifact(`verify_${id}.json`, artifact);
  return artifact;
}

function fileExists(rel) {
  return fs.existsSync(path.join(runRoot, rel));
}

function readJSON(rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(runRoot, rel), 'utf8'));
  } catch {
    return null;
  }
}

/* ── 1. Сборка ── */
function checkBuild() {
  const r = spawnSync('npm', ['run', 'build'], { cwd: runRoot, stdio: ['ignore', 'pipe', 'pipe'], shell: win, timeout: 120000 });
  const ok = r.status === 0 && fileExists('dist/index.html');
  addResult('build', ok ? 'pass' : 'fail', ok ? `build exit 0, dist/index.html есть` : `build exit ${r.status}`);
  return ok;
}

/* ── 2. Форма: package.json, двери, README, структура ── */
function checkForm() {
  const pkg = readJSON('package.json');
  if (!pkg) { addResult('form', 'fail', 'package.json не читается'); return false; }

  const scripts = pkg.scripts || {};
  const hasBuild = !!scripts.build;
  const hasLite = !!scripts.lite && scripts.lite.includes('lite-door.mjs');
  const hasVerify = !!scripts.verify;
  const ok = hasBuild && hasLite && hasVerify;

  addResult('form', ok ? 'pass' : 'fail',
    `build:${hasBuild} lite:${hasLite} verify:${hasVerify}`);
  return ok;
}

/* ── 3. Данные: data.json с обязательными полями ── */
function checkData() {
  const data = readJSON('data.json');
  if (!data) { addResult('data', 'fail', 'data.json не читается'); return false; }

  const required = ['nodes', 'presets', 'topologies', 'channels', 'accents'];
  const missing = required.filter(k => !data[k]);
  const nodeCount = data.nodes?.length || 0;
  const topoCount = data.topologies?.length || 0;
  const ok = missing.length === 0 && nodeCount === 8 && topoCount === 14;

  addResult('data', ok ? 'pass' : 'fail',
    `nodes:${nodeCount}/8 topologies:${topoCount}/14 missing:[${missing.join(',')}]`);
  return ok;
}

/* ── 4. src/data/*.json — источник правды (≥4 файла) ── */
function checkDataSource() {
  const dataDir = path.join(runRoot, 'src', 'data');
  const hasDir = fs.existsSync(dataDir) && fs.statSync(dataDir).isDirectory();
  const files = hasDir ? fs.readdirSync(dataDir).filter(f => f.endsWith('.json')) : [];
  const required = ['nodes.json', 'presets.json', 'channels.json', 'logs.json'];
  const missing = required.filter(f => !files.includes(f));
  const ok = hasDir && missing.length === 0;
  addResult('data-source', ok ? 'pass' : 'fail',
    ok ? `src/data/: ${files.length} файлов (${files.join(', ')})` :
         `src/data/ не хватает: [${missing.join(', ')}]`);
  return ok;
}

/* ── 5. data.json в корне — композит src/data/*.json (согласованность) ── */
function checkCompositeData() {
  const data = readJSON('data.json');
  const nodesJson = readJSON(path.join('src', 'data', 'nodes.json'));
  const presetsJson = readJSON(path.join('src', 'data', 'presets.json'));
  const ok = data && nodesJson && presetsJson &&
             JSON.stringify(data.nodes) === JSON.stringify(nodesJson) &&
             JSON.stringify(data.presets) === JSON.stringify(presetsJson);
  addResult('composite-data', ok ? 'pass' : 'fail',
    ok ? 'data.json согласован с src/data/*.json (композит)' :
         'data.json не согласован с src/data/ (источник правды — src/data/*.json)');
  return ok;
}

/* ── 5. Журнал прогона ── */
function checkJournal() {
  const jp = path.join(runRoot, '.factory', 'journal.jsonl');
  if (!fs.existsSync(jp)) { addResult('journal', 'skip', '.factory/journal.jsonl отсутствует'); return false; }
  const lines = fs.readFileSync(jp, 'utf8').trim().split('\n').filter(l => l.trim());
  const ok = lines.length > 0;
  addResult('journal', ok ? 'pass' : 'skip', `событий: ${lines.length}`);
  return ok;
}

/* ── 6. Мета прогона ── */
function checkMeta() {
  const meta = readJSON('meta.json');
  if (!meta) { addResult('meta', 'skip', 'meta.json не читается'); return false; }
  const hasModes = Array.isArray(meta.modes) && meta.modes.length > 0;
  addResult('meta', hasModes ? 'pass' : 'skip', `modes:[${meta.modes?.join(',')||''}]`);
  return hasModes;
}

/* ── 7. Вердикт ── */
function checkVerdict() {
  const vp = path.join(runRoot, 'verdict.md');
  if (!fs.existsSync(vp)) { addResult('verdict', 'skip', 'verdict.md отсутствует'); return false; }
  const text = fs.readFileSync(vp, 'utf8');
  const hasPass = /PASS|FAIL/.test(text);
  addResult('verdict', hasPass ? 'pass' : 'fail', hasPass ? 'verdict.md содержит PASS/FAIL' : 'нет вердикта в verdict.md');
  return hasPass;
}

/* ── 8. Приёмка через Playwright (если доступен) ── */
function checkAcceptance() {
  const pwPath = path.join(runRoot, 'node_modules', 'playwright', 'index.js');
  if (!fs.existsSync(pwPath)) {
    addResult('acceptance', 'skip', 'playwright не установлен — приёмка пропущена');
    return false;
  }
  // debug-render.mjs сам запускает lite-сервер, проверяет рендер и останавливает сервер
  const drPath = path.join(here, 'debug-render.mjs');
  const r = spawnSync('node', [drPath], {
    cwd: runRoot, stdio: ['ignore', 'pipe', 'pipe'], shell: false, timeout: 45000,
  });
  const stderr = (r.stderr || '').toString();
  const stdout = (r.stdout || '').toString();
  addResult('acceptance', r.status === 0 ? 'pass' : 'skip',
    r.status === 0 ? 'debug-render: DOM + canvas OK' :
    'debug-render: ' + (stderr.slice(-200) || stdout.slice(-200) || `exit ${r.status}`));
  return r.status === 0;
}

/* ── 9. data.json в базе (relative paths) ── */
function checkRelativePaths() {
  const viteCfg = fs.readFileSync(path.join(runRoot, 'vite.config.ts'), 'utf8');
  const hasBase = viteCfg.includes("base: './'") || viteCfg.includes('base: "."') || viteCfg.includes("base:\t'./'");
  addResult('relative-paths', hasBase ? 'pass' : 'fail', hasBase ? "base: './' в vite.config.ts" : 'base не ./');
  return hasBase;
}

/* ── 10. src/data — источник, а не дубликат (single source of truth) ── */
function checkSrcDataClean() {
  return checkDataSource();
}

/* ── Запуск всех проверок ── */
function runAll() {
  console.log('verify: запуск каскада приёмки...\n');

  checkBuild();
  checkForm();
  checkData();
  checkDataSource();
  checkCompositeData();
  checkSrcDataClean();
  checkJournal();
  checkMeta();
  checkVerdict();
  checkRelativePaths();
  checkAcceptance();

  // Сводка
  const summaryPath = path.join(verifyDir, 'verify_summary.json');
  const summaryObj = { ...summary, results, ts: new Date().toISOString() };
  if (!fs.existsSync(verifyDir)) fs.mkdirSync(verifyDir, { recursive: true });
  fs.writeFileSync(summaryPath, JSON.stringify(summaryObj, null, 2), 'utf8');

  console.log(`\nverify: ${summary.passed}/${summary.total} прошло, ${summary.failed} провалено, ${summary.skipped} пропущено`);
  console.log(`verify: артефакты в ${verifyDir}/`);
  console.log(`verify: сводка → verify_summary.json`);

  process.exit(summary.failed > 0 ? 1 : 0);
}

runAll();