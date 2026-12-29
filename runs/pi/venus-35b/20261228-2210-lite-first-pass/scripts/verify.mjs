#!/usr/bin/env node
/**
 * Машинная проверка DoD: только факты, без суждений (schema/verify.mjs).
 * Артефакты: .verify/verify_<step>.json и .verify/verify_summary.json.
 * Статусы: ok | problem | skip (skip всегда с причиной).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

console.log(`[verify.mjs loaded ${new Date().toISOString()} from ${import.meta.url}]`);
const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, '.verify');
fs.mkdirSync(outDir, { recursive: true });
const run = path.relative(path.resolve(root, '../../..'), root).split(path.sep).join('/');
const startedAt = new Date().toISOString();
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function record(step, status, how, facts, problems = [], skip = null) {
  const rec = { schemaVersion: 1, run, step, checkedAt: new Date().toISOString(), status, how, facts, problems, skip };
  results.push(rec);
  fs.writeFileSync(path.join(outDir, `verify_${step}.json`), JSON.stringify(rec, null, 2) + '\n');
  console.log(`[${status.toUpperCase().padEnd(7)}] ${step}: ${facts.slice(0, 3).join(' · ')}`);
  for (const p of problems) console.log(`        - ${p}`);
}

function runCmd(cmd, args) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, { cwd: root, shell: process.platform === 'win32' });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out: out.slice(-4000), ms: Date.now() - t0 }));
    child.on('error', (e) => resolve({ code: -1, out: String(e), ms: Date.now() - t0 }));
  });
}

// ---------- 1. tsc ----------
{
  const r = await runCmd('npx', ['tsc', '--noEmit']);
  record('tsc', r.code === 0 ? 'ok' : 'problem', 'npx tsc --noEmit',
    [`exitCode=${r.code}`, `время=${r.ms}мс`, r.out.trim().split('\n').slice(-2).join(' | ') || 'без вывода'],
    r.code === 0 ? [] : ['tsc: ' + r.out.trim().split('\n').slice(-3).join(' ')]);
}

// ---------- 2. build ----------
let buildOk = false;
{
  const r = await runCmd('npm', ['run', 'build']);
  buildOk = r.code === 0;
  const dist = path.join(root, 'dist');
  const files = buildOk ? fs.readdirSync(dist, { recursive: true }).filter((f) => fs.statSync(path.join(dist, f)).isFile()) : [];
  const dataBytes = fs.existsSync(path.join(dist, 'data.json')) ? fs.statSync(path.join(dist, 'data.json')).size : 0;
  record('build', buildOk ? 'ok' : 'problem', 'npm run build',
    [`exitCode=${r.code}`, `файлов в dist=${files.length}`, `data.json=${dataBytes} байт`, `время=${r.ms}мс`],
    buildOk ? [] : ['npm run build провалился: ' + r.out.slice(-500)]);
}

// ---------- 3. relative assets ----------
{
  const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:'));
  const bad = refs.filter((u) => u.startsWith('/') || u.startsWith('http'));
  record('assets', bad.length === 0 && refs.length > 0 ? 'ok' : 'problem', 'dist/index.html: пути к активам',
    [`ссылок=${refs.length}`, `все относительные=${bad.length === 0}`, refs.join(' ').slice(0, 200)],
    bad.length === 0 ? [] : ['абсолютные пути: ' + bad.join(', ')]);
}

// ---------- браузер ----------
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
const mediaRequests = [];
page.on('request', (r) => { if (/\.(mp3|wav|ogg|m4a)(\?|$)/i.test(r.url())) mediaRequests.push(r.url()); });

async function serveDir(dir) {
  const srv = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dir, url === '/' ? 'index.html' : url);
    if (!file.startsWith(dir) || !fs.existsSync(file)) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': file.endsWith('.json') ? 'application/json' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, port: srv.address().port };
}
const main = await serveDir(path.join(root, 'dist'));
const base = `http://127.0.0.1:${main.port}/`;
async function open(url = base) {
  pageErrors.length = 0;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__qnc && !!window.__qnc.store.data, null, { timeout: 20000 });
  await sleep(600);
}
const ev = (fn, arg) => page.evaluate(fn, arg);

await open();

// ---------- 4. nested dist ----------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qnc-nested-'));
  const nestedRoot = path.join(tmp, 'app');
  fs.mkdirSync(nestedRoot, { recursive: true });
  fs.cpSync(path.join(root, 'dist'), path.join(nestedRoot, 'dist'), { recursive: true });
  const s = await serveDir(nestedRoot);
  const url = `http://127.0.0.1:${s.port}/dist/index.html`;
  await open(url);
  const r = await ev(async () => {
    const c = document.querySelector('.scene-panel canvas');
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, off.width, off.height).data;
    const set = new Set();
    for (let i = 0; i < d.length; i += 4 * 997) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    return { parts: window.__qnc.engine.count, panels: document.querySelectorAll('.panel').length, colors: set.size,
      title: document.querySelector('.brand-title')?.textContent ?? null };
  });
  s.srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  await open(); // возвращаемся на постоянный сервер, иначе reload пойдёт в закрытый
  const ok = r.parts > 0 && r.panels >= 8 && r.colors > 20 && pageErrors.length === 0;
  record('nested', ok ? 'ok' : 'problem', `playwright: ${url}`,
    [`частиц=${r.parts}`, `панелей=${r.panels}`, `уникальных цветов кадра=${r.colors}`, `ошибок страницы=${pageErrors.length}`],
    ok ? [] : ['вложенный dist неBootится или пустой'])
    ;
}

// ---------- 5. log cap 240 ----------
{
  const r = await ev(async () => {
    const store = window.__qnc.store;
    for (let i = 0; i < 320; i++) store.pushLine(store.randomLogLine());
    await new Promise((s) => setTimeout(s, 700));
    return {
      limit: store.data.logs.historyLimit,
      lines: store.logs.length,
      dom: document.querySelectorAll('.log-line').length,
      first: store.logs[0]?.text?.slice(0, 40) ?? null,
    };
  });
  const ok = r.limit === 240 && r.lines === 240 && r.dom > 0 && r.dom <= 240;
  record('log-cap', ok ? 'ok' : 'problem', 'playwright: 320 pushLine в store',
    [`limit=${r.limit}`, `строк в store=${r.lines}`, `строк в DOM=${r.dom}`, `первая=${r.first}`],
    ok ? [] : [`буфер лога не 240 (store=${r.lines}, dom=${r.dom})`]);
}

// ---------- 6. procedural audio ----------
{
  await page.click('.dock .sound');
  await sleep(900);
  const r = await ev(() => ({
    pressed: document.querySelector('.dock .sound').getAttribute('aria-pressed'),
    enabled: window.__qnc.store.sound,
    audio: window.__qnc.store.audio?.enabled ?? false,
    state: window.__qnc.store.audio?.ctx?.state ?? 'none',
    oscs: window.__qnc.store.audio?.droneOscs?.length ?? 0,
    files: 0,
  }));
  const ok = r.pressed === 'true' && r.audio && r.state === 'running' && r.oscs >= 3 && mediaRequests.length === 0;
  record('audio', ok ? 'ok' : 'problem', 'playwright: клик по Звук + состояние Web Audio',
    [`aria-pressed=${r.pressed}`, `enabled=${r.audio}`, `AudioContext=${r.state}`, `осцилляторов дрона=${r.oscs}`,
      `запросов аудиофайлов=${mediaRequests.length}`],
    ok ? [] : ['процедурный звук не запущен или подгружены файлы'])
    ;
  await page.click('.dock .sound');
}

// ---------- 7. persistence ----------
{
  await ev(() => {
    document.querySelector('.theme-btn').click();
    const sel = document.querySelector('.accent-picker select');
    sel.value = 'magenta';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(400);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => !!window.__qnc && !!window.__qnc.store.data, null, { timeout: 20000 });
  await sleep(500);
  const r = await ev(() => ({
    theme: document.documentElement.dataset.theme,
    accent: window.__qnc.store.accentHex(),
    stored: [localStorage.getItem('qnc-theme'), localStorage.getItem('qnc-accent')],
  }));
  const ok = r.theme === 'light' && r.stored[0] === 'light' && r.stored[1] === 'magenta';
  record('persistence', ok ? 'ok' : 'problem', 'playwright: light+magenta → reload',
    [`тема=${r.theme}`, `акцент=${r.accent}`, `localStorage=${JSON.stringify(r.stored)}`],
    ok ? [] : ['тема/акцент не восстановились после перезагрузки']);
  await page.click('.theme-btn'); // вернуть dark
}

// ---------- 8. topologies + morph ----------
{
  const r = await ev(async () => {
    const store = window.__qnc.store;
    const engine = window.__qnc.engine;
    const ids = store.data.scene.topologyLibrary.map((t) => t.id);
    const hashes = [];
    for (const id of ids) {
      store.setTopology(id);
      await new Promise((s) => setTimeout(s, 950));
      let h = 2166136261;
      for (let i = 0; i < engine.count; i++) {
        h ^= Math.round(engine.sx[i] * 10); h = Math.imul(h, 16777619);
        h ^= Math.round(engine.sy[i] * 10); h = Math.imul(h, 16777619);
      }
      hashes.push((h >>> 0).toString(16));
    }
    store.setTopology('helix');
    await new Promise((r) => setTimeout(r, 120));
    const mid = engine.morphT;
    await new Promise((r) => setTimeout(r, 1000));
    return { ids, distinct: new Set(hashes).size, total: ids.length, morphMs: store.data.scene.morphMs, mid,
      settled: engine.morphT, topo: engine.topology };
  });
  const ok = r.distinct === r.total && r.morphMs === 850 && r.mid > 0 && r.mid < 1 && r.settled === 1;
  record('topologies', ok ? 'ok' : 'problem', 'playwright: 14 топологий + морфинг',
    [`id=${r.total}`, `уникальныхgeometрий=${r.distinct}`, `морфинг=${r.morphMs}мс`, `morphT в середине=${r.mid.toFixed(2)}`,
      `после 1с=${r.settled} (${r.topo})`],
    ok ? [] : ['топологии/морфинг не соответствуют контракту'])
    ;
}

// ---------- 9. perf ----------
{
  const meas = async () => ev(async () => {
    const t0 = performance.now();
    let n = 0;
    for (let i = 0; i < 150; i++) { await new Promise((r) => requestAnimationFrame(r)); n++; }
    return +(n / ((performance.now() - t0) / 1000)).toFixed(1);
  });
  await ev(() => window.__qnc.store.setSlider('particleCount', 150));
  await sleep(400);
  const fps150 = await meas();
  await ev(() => window.__qnc.store.setSlider('particleCount', 400));
  await sleep(500);
  const fps400 = await meas();
  await ev(() => window.__qnc.store.setSlider('particleCount', 150));
  const ok = fps150 >= 50 && fps400 >= 45;
  record('perf', ok ? 'ok' : 'problem', 'playwright: 150 кадров rAF, 1280x900, headless chromium',
    [`fps@150=${fps150}`, `fps@400=${fps400}`, `ошибок страницы=${pageErrors.length}`],
    ok ? [] : [`fps ниже порога (150=${fps150}, 400=${fps400})`]);
}

// ---------- 10. theme contrast ----------
{
  const snap = (sel) => ev((s) => {
    const c = document.querySelector(s);
    if (!c) return { missing: String(s), p001: 0, p50: 0, p999: 0 };
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, off.width, off.height).data;
    const L = [];
    for (let i = 0; i < d.length; i += 4) L.push(0.2126 * d[i] / 255 + 0.7152 * d[i + 1] / 255 + 0.0722 * d[i + 2] / 255);
    const sorted = [...L].sort((a, b) => a - b);
    const q = (f) => sorted[Math.floor(f * (sorted.length - 1))];
    return { p001: +q(0.001).toFixed(3), p50: +q(0.5).toFixed(3), p999: +q(0.999).toFixed(3),
      w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight,
      theme: document.documentElement.dataset.theme, disp: getComputedStyle(c).display,
      bodyW: document.body.clientWidth, url: location.pathname };
  }, sel);
  const dark = {};
  for (const [k, sel] of Object.entries({ scene: '.scene-panel canvas', scope: '.scope canvas', eq: '.equalizer canvas', locus: '.locus canvas' })) dark[k] = await snap(sel);
  await page.click('.theme-btn');
  await sleep(900);
  const light = {};
  for (const [k, sel] of Object.entries({ scene: '.scene-panel canvas', scope: '.scope canvas', eq: '.equalizer canvas', locus: '.locus canvas' })) light[k] = await snap(sel);
  await page.click('.theme-btn');
  await sleep(600);
  const problems = [];
  for (const k of Object.keys(light)) {
    if (light[k].p50 < 0.6) problems.push(`${k}: фон светлой темы ${light[k].p50} < 0.6`);
    const spread = Math.max(Math.abs(light[k].p50 - light[k].p001), Math.abs(light[k].p999 - light[k].p50));
    if (spread < 0.25) problems.push(`${k}: контраст чернил фона ${spread} < 0.25`);
  }
  record('contrast', problems.length === 0 ? 'ok' : 'problem', 'playwright: luminance-канвасов dark/light',
    [Object.entries(light).map(([k, v]) => `${k}:missing=${v.missing ?? '-'} p001=${v.p001}/p50=${v.p50}/p999=${v.p999}`).join(' · '),
      `panel-count=${await ev(() => document.querySelectorAll('canvas').length)}`,
      `dbg=${JSON.stringify(light.scene)}`],
    problems);
}

// ---------- 11. acceptance ----------
if (!process.env.VERIFY_SKIP_ACCEPTANCE) {
  const r = await runCmd('node', ['scripts/acceptance.mjs']);
  let passed = -1;
  let total = -1;
  let issues = -1;
  try {
    const res = JSON.parse(fs.readFileSync(path.join(root, 'acceptance', 'results.json'), 'utf8'));
    passed = res.stepsPassed; total = res.stepsTotal; issues = res.consoleIssues.length;
  } catch { /* факт провалим ниже */ }
  const ok = r.code === 0 && passed === total && total === 18 && issues === 0;
  record('acceptance', ok ? 'ok' : 'problem', 'node scripts/acceptance.mjs + acceptance/results.json',
    [`exitCode=${r.code}`, `шагов=${passed}/${total}`, `консоль-инцидентов=${issues}`, `кадров=${fs.readdirSync(path.join(root, 'acceptance')).filter((f) => f.endsWith('.png')).length}`],
    ok ? [] : [`acceptance не полон: code=${r.code}, ${passed}/${total}, issues=${issues}`]);
}

// ---------- 12. screenshots ----------
{
  const files = fs.readdirSync(path.join(root, 'acceptance')).filter((f) => f.endsWith('.png'));
  const small = files.filter((f) => fs.statSync(path.join(root, 'acceptance', f)).size < 20000);
  const ok = files.length >= 9 && small.length === 0;
  record('screenshots', ok ? 'ok' : 'problem', 'acceptance/*.png',
    [`файлов=${files.length}`, `меньше 20КБ=${small.length}`, files.slice(0, 4).join(', ') + ' …'],
    ok ? [] : ['мало кадров или слишком мелкие'])
    ;
}

// ---------- 13. report ----------
{
  const problems = [];
  let facts = [];
  const metaPath = path.join(root, 'meta.json');
  const verdictPath = path.join(root, 'verdict.md');
  const readmePath = path.join(root, 'README.md');
  if (!fs.existsSync(metaPath)) problems.push('meta.json отсутствует');
  if (!fs.existsSync(verdictPath)) problems.push('verdict.md отсутствует');
  if (!fs.existsSync(readmePath)) problems.push('README.md отсутствует');
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const res = JSON.parse(fs.readFileSync(path.join(root, 'acceptance', 'results.json'), 'utf8'));
      facts.push(`author=${meta.author}`, `driver=${meta.driver}`, `model=${meta.model}`, `modes=${JSON.stringify(meta.modes)}`,
        `meta.acceptance=${JSON.stringify(meta.acceptance ?? null)}`, `acceptance=${res.stepsPassed}/${res.stepsTotal}`);
      const text = fs.readFileSync(verdictPath, 'utf8');
      if (!/verdict:\s*PASS/.test(text)) problems.push('verdict.md не содержит verdict: PASS');
      if (!text.includes(`${res.stepsPassed}/${res.stepsTotal}`)) problems.push(`verdict.md не содержит счётчик ${res.stepsPassed}/${res.stepsTotal}`);
    } catch (e) { problems.push('meta.json/verdict.md не читаются: ' + e.message); }
  }
  record('report', problems.length === 0 ? 'ok' : 'problem', 'meta.json + verdict.md + README.md',
    facts.length ? facts : ['отчёты не найдены'], problems);
}

await browser.close();
main.srv.close();

const counts = { ok: 0, problem: 0, skip: 0 };
for (const r of results) counts[r.status]++;
const summary = { schemaVersion: 1, run, startedAt, checkedAt: new Date().toISOString(), buildOk, counts, steps: results };
fs.writeFileSync(path.join(outDir, 'verify_summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`итог: ok=${counts.ok} problem=${counts.problem} skip=${counts.skip}; .verify/verify_summary.json`);
process.exit(counts.problem === 0 ? 0 : 1);
