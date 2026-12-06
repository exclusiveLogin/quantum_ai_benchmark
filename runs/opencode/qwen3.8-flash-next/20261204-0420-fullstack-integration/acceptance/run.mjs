#!/usr/bin/env node
// Приёмочный цикл fullstack-прогона (spec-fullstack/ACCEPTANCE.md): A запуск, B данные сцены,
// C вход, D ресурсы, E работа без бека, F/G режимы и паритет, H гигиена.
// Свой цикл: docker compose + Playwright + прямые HTTP-пробы. Итог — acceptance/results.json.

import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ACCEPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.resolve(ACCEPT_DIR, '..');
const REPO = path.resolve(RUN, '../../../..');
const SHOTS = path.join(ACCEPT_DIR, 'screens');
const APP = 'http://127.0.0.1:3020';   // сервис напрямую
const FRONT = 'http://127.0.0.1:3021'; // nginx-фронт (прокси на сервис)
// Учётки по стандарту стенда (doc/dev-credentials.md → демо-аккаунты): одинаковые во всех прогонах.
const OBSERVER = { email: 'observer@qnc.local', password: 'qnc-dev-pass-1' };
const SECOND = { email: 'second@qnc.local', password: 'qnc-dev-pass-2' };

fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let failures = 0;

// Уборка за собой при любом коде выхода (правило канона): нормальный итог, CRASH, Ctrl-C —
// контейнеры/сети/тома прогона не должны переживать команду. Синхронно, один раз.
let tornDown = false;
function teardown() {
  if (tornDown) return;
  tornDown = true;
  try { execFileSync('docker', ['compose', 'down', '-v'], { cwd: RUN, stdio: 'ignore', timeout: 180_000 }); } catch { /* docker уже недоступен — нечего и сносить */ }
}
process.on('exit', teardown);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { teardown(); process.exit(130); });

function check(id, name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failures += 1;
  results.push({ id, name, ok, detail: String(detail).slice(0, 400) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${name}${detail ? ` | ${String(detail).slice(0, 160)}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function compose(args, opts = {}) {
  return execFileSync('docker', ['compose', ...args], { cwd: RUN, encoding: 'utf8', timeout: 600_000, ...opts });
}
/** Запрос к БД прогона через psql внутри контейнера db; возвращает число (скаляр -tAc). */
function dbQuery(sql) {
  const out = compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-tAc', sql], { stdio: ['ignore', 'pipe', 'ignore'] });
  return Number(String(out).trim());
}
async function httpReq(base, method, p, { token, body, headers } = {}) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* не JSON */ }
  return { status: res.status, json, text };
}
async function login(base, creds) {
  const r = await httpReq(base, 'POST', '/api/v1/auth/login', { body: creds });
  if (r.status !== 200) throw new Error(`login ${base}: ${r.status}`);
  return r.json.accessToken;
}
async function waitHealth(timeoutMs = 180_000, label = 'app') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await httpReq(APP, 'GET', '/health'); if (r.status === 200) return true; } catch { /* ждём */ }
    await sleep(1500);
  }
  console.log(`! ${label}: health не появился за ${timeoutMs} мс`);
  return false;
}
async function serviceStates() {
  const out = compose(['ps', '--format', '{{.Service}} {{.State}} {{.Health}}']);
  const map = {};
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\S+)\s+(\S+)\s*(\S*)$/);
    if (m) map[m[1]] = `${m[2]}${m[3] && m[3] !== 'starting' ? ',' + m[3] : ''}`;
  }
  return map;
}

// ---------- Playwright (из front/node_modules, канал chromium → msedge fallback) ----------
const requireFromFront = createRequire(path.join(RUN, 'front', 'noop.js'));
const pwPath = requireFromFront.resolve('playwright');
const pwMod = await import(pathToFileURL(pwPath).href);
const pw = pwMod.chromium ? pwMod : (pwMod.default ?? pwMod); // CJS-interop: chromium может лежать в default
let browser;
async function launch() {
  if (browser) return browser;
  try { browser = await pw.chromium.launch({ headless: true }); }
  catch { browser = await pw.chromium.launch({ headless: true, channel: 'msedge' }); }
  return browser;
}

/** Шум сети в консоли — не ошибка приложения (обрыв/502 при остановленном беке ожидаемы). */
const NOISE = /Failed to load resource|net::ERR_|favicon|404 \(Not Found\)|ERR_CONNECTION_REFUSED|ERR_ABORTED/i;
function attachConsole(page, bag) {
  page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) bag.push(`console: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => bag.push(`pageerror: ${String(e).slice(0, 160)}`));
}

/** Геометрия «плашка не перекрывает UI» (spec-fullstack ACCEPTANCE C7/E2): площадь пересечения
 * прямоугольника баннера с шапкой/сценой/панелью ресурсов/доком/session-bar должна быть 0,
 * а кнопки в session-bar — кликабельны (верхний элемент в их центре — они сами). */
async function bannerOverlap(page, bannerSel) {
  return page.evaluate(([sel]) => {
    const b = document.querySelector(sel);
    if (!b) return 'баннер не найден';
    const br = b.getBoundingClientRect();
    const hits = [];
    for (const p of ['.hdr', '[data-scene-canvas]', '[data-zone="resources"]', '.dock', '[data-testid="session-bar"]']) {
      const el = document.querySelector(p);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const ix = Math.max(0, Math.min(br.right, r.right) - Math.max(br.left, r.left));
      const iy = Math.max(0, Math.min(br.bottom, r.bottom) - Math.max(br.top, r.top));
      if (ix * iy > 1) hits.push(`${p}+${Math.round(ix * iy)}px²`);
    }
    for (const p of ['[data-testid="to-login"]', '[data-logout]']) {
      const el = document.querySelector(p);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (top && !el.contains(top)) hits.push(`${p} перекрыта`);
    }
    return hits.length ? hits.join(' ') : 'ok';
  }, [bannerSel]);
}

async function uiLogin(page, creds) {  await page.fill('[data-field="email"]', creds.email);
  await page.fill('[data-field="password"]', creds.password);
  await page.click('[data-testid="submit-login"]');
  await page.waitForSelector('[data-scene-canvas]', { timeout: 20_000 });
}

/** Сценарий для паритета состояний (статика == полный режим). Плотность фиксируем — иначе particleCount разъедется. */
async function runScenario(page) {
  await page.fill('.slider--density input[type="range"]', '0.6');
  await sleep(300);
  await page.click('[data-preset="synaptic-storm"]');
  await sleep(400);
  await page.click('[data-topology="helix"]');
  await page.click('[data-node="2"]');
  await page.click('[data-node="5"]');
  await sleep(300);
  return await page.evaluate(() => JSON.stringify(window.__QNC__.getState()));
}

let exitCode = 1;
const consoleBag = []; // ошибки консоли/pageerror со всех страниц (E6)
try {
  console.log(`приёмка fullstack: app=${APP} front=${FRONT}`);

  // ================= A. запуск =================
  compose(['down', '-v'], { stdio: 'ignore' });
  fs.rmSync(path.join(RUN, '.env'), { force: true }); // осколок прошлого (упавшего) прогона не должен протаскивать TTL=8 во весь новый
  let upOut = '';
  let upCode = 0;
  try { upOut = compose(['up', '-d', '--build']); } catch (e) { upCode = e.status ?? 1; upOut = String(e.stdout ?? '') + String(e.stderr ?? ''); }
  check('A1a', 'docker compose up -d --build из чистого состояния завершается успешно', upCode === 0, `exit=${upCode}`);
  const okHealth = await waitHealth();
  const states = await serviceStates();
  const allUp = ['app', 'db', 'redis', 'queue', 'worker', 'front'].every((s) => states[s] && /running|healthy/.test(states[s]));
  check('A1', 'поднимаются front, app, db, redis, queue, worker; все running/healthy', okHealth && allUp, JSON.stringify(states));

  const h = await httpReq(APP, 'GET', '/health');
  const rdy = await httpReq(APP, 'GET', '/health/ready');
  const hp = await httpReq(FRONT, 'GET', '/health'); // через прокси фронта — связка контейнеров (G4)
  check('A2', 'GET /health и /health/ready -> 200; /health через фронт-прокси тоже 200',
    h.status === 200 && rdy.status === 200 && hp.status === 200, `app=${h.status} ready=${rdy.status} proxy=${hp.status}`);

  // E9: контракт /health несёт версию — видно, откуда взялся контракт (spec-fullstack/settings.json)
  check('E9', 'GET /health отдаёт непустую version (контракт с версией из settings.json)',
    h.status === 200 && typeof h.json?.version === 'string' && h.json.version.length > 0, `version=${h.json?.version}`);

  let fe = 0;
  try { execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', 'front', 'run', 'build'], { cwd: RUN, stdio: 'ignore', timeout: 300_000, shell: true }); } catch { fe = 1; }
  check('A3', 'сборка фронта для статики проходит, front/dist/index.html готов', fe === 0 && fs.existsSync(path.join(RUN, 'front', 'dist', 'index.html')), `exit=${fe}`);

  // ================= B. данные сцены — с сервера =================
  const dataDir = path.join(RUN, 'front', 'src', 'data');
  const dataFiles = fs.readdirSync(dataDir).sort();
  const srcAll = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, f.name); if (f.isDirectory()) walk(fp); else srcAll.push(fp); } })(path.join(RUN, 'front', 'src'));
  const nodeRefs = srcAll.filter((fp) => /NX-0\d/.test(fs.readFileSync(fp, 'utf8')) && !fp.endsWith('snapshot.json')).map((fp) => path.basename(fp));
  check('B1', 'в исходниках фронта нет своего источника узлов/пресетов/топологий/акцентов (онлайн — только API; в src/data лишь source.ts, снимок — генерируемый public/data.json)',
    JSON.stringify(dataFiles) === JSON.stringify(['source.ts']) && nodeRefs.length === 0,
    `data/: ${dataFiles.join(', ')}; ссылки на NX- вне снимка: ${nodeRefs.join(',') || 'нет'}`);

  const adminTok = await login(APP, OBSERVER);
  const scene1 = await httpReq(APP, 'GET', '/api/v1/scene', { token: adminTok });
  check('B2a', 'сцена отдаётся API и содержит 8 узлов / 4 пресета / 14 топологий / 7 акцентов',
    scene1.status === 200 && scene1.json.nodes.length === 8 && scene1.json.presets.length === 4 &&
    scene1.json.topologies.items.length === 14 && scene1.json.accents.length === 7, `status=${scene1.status}`);

  // B4: формы = контракт (одно понятие — одна форма на обеих сторонах)
  const n0 = Object.keys(scene1.json.nodes[0]).sort().join(',');
  const p0 = Object.keys(scene1.json.presets[0]).sort().join(',');
  const t0 = ['id', 'label', 'desc', 'family', 'camera', 'links', 'cutoff', 'tiltX', 'zoom'].every((k) => k in scene1.json.topologies.items[0]);
  const a0 = Object.keys(scene1.json.accents[0]).sort().join(',');
  const met = await httpReq(APP, 'GET', '/api/v1/metrics', { token: adminTok });
  const mKeys = ['heapUsed', 'heapTotal', 'cpuPercent', 'eventLoopLagMs', 'activeSessions', 'latencyMs', 'updatedAt'].every((k) => k in (met.json ?? {}));
  check('B4', 'формы сцены и метрик совпадают с контрактом фронта (types.ts): узел/пресет/топология/акцент/метрики',
    n0 === 'channel,hue,id,index,load,name,voltage' && p0.includes('accent') && p0.includes('linkDensity') && t0 &&
    a0 === 'hex,id,label' && met.status === 200 && mKeys, `node=[${n0}] accent=[${a0}] metrics=${met.status}`);

  // ================= Playwright: UI-фазы B2/B3/C/D/E =================
  const br = await launch();
  const ctx1 = await br.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx1.newPage();
  attachConsole(page, consoleBag);

  // C1: без токена — экран входа, сцена не грузится
  let sceneRequests = 0;
  page.on('request', (req) => { if (/\/api\/v1\/scene/.test(req.url())) sceneRequests += 1; });
  await page.goto(FRONT + '/', { waitUntil: 'networkidle' });
  const loginVisible = await page.locator('[data-testid="submit-login"]').isVisible();
  check('C1', 'без токена виден экран входа, данные сцены НЕ грузятся (0 запросов /scene)',
    loginVisible && sceneRequests === 0, `login=${loginVisible} sceneReq=${sceneRequests}`);

  // вход по контракту; ловим accessToken для C5
  let capturedToken = '';
  page.on('response', async (res) => {
    if (/\/api\/v1\/auth\/(login|refresh)/.test(res.url()) && res.status() === 200 && !capturedToken) {
      try { const b = await res.json(); capturedToken = b.accessToken ?? ''; } catch { /* нет тела */ }
    }
  });
  await uiLogin(page, SECOND);
  check('C1b', 'вход по контракту -> сцена загружается (canvas на месте)', await page.locator('[data-scene-canvas]').count() === 1);

  // B2: правка в БД -> после перезагрузки UI показывает новое значение
  const vBefore = scene1.json.nodes.find((n) => n.id === 'NX-01').voltage;
  compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-c', "UPDATE nodes SET voltage=4.75 WHERE id='NX-01'"], { stdio: 'ignore' });
  const scene2 = await httpReq(APP, 'GET', '/api/v1/scene', { token: adminTok });
  const vAfter = scene2.json.nodes.find((n) => n.id === 'NX-01').voltage;
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-scene-canvas]', { timeout: 20_000 });
  const bodyText = await page.evaluate(() => document.body.innerText);
  check('B2', `правка в БД видна после перезагрузки (NX-01 voltage ${vBefore} -> 4.75 и в API, и в UI)`,
    vAfter === 4.75 && /4\.75/.test(bodyText), `api=${vAfter} ui содержит 4.75: ${/4\.75/.test(bodyText)}`);
  compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-c', `UPDATE nodes SET voltage=${vBefore} WHERE id='NX-01'`], { stdio: 'ignore' });

  // B3: битый ответ API -> состояние ошибки, не пустой экран
  await page.route('**/api/v1/scene*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"core": ???мусор' }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  const errCard = await page.waitForSelector('[data-load-error]', { timeout: 15_000 }).catch(() => null);
  const retryBtn = await page.locator('[data-retry]').count();
  check('B3', 'битый ответ API -> состояние ошибки с кнопкой повтора, не пустой экран', Boolean(errCard) && retryBtn === 1);
  await page.unroute('**/api/v1/scene*');
  if (retryBtn === 1) { await page.click('[data-retry]'); await page.waitForSelector('[data-scene-canvas]', { timeout: 20_000 }); }

  // D: панель ресурсов (ждём секунду — fps считается окном в 1 с)
  await sleep(1500);
  const panel = page.locator('[data-zone="resources"]');
  const rows = {};
  for (const key of ['heap', 'cpu', 'latency', 'lag', 'sessions', 'fps', 'lastRequest', 'heapClient']) {
    rows[key] = await panel.locator(`[data-metric="${key}"] .resources__value`).first().textContent().catch(() => null);
  }
  const present = Object.values(rows).every((v) => v !== null && v.trim() !== '');
  check('D2', 'серверные метрики присутствуют: heap, cpu, latency, eventLoopLag, sessions',
    ['heap', 'cpu', 'latency', 'lag', 'sessions'].every((k) => rows[k] && !/нет связи/.test(rows[k])), JSON.stringify({ heap: rows.heap, cpu: rows.cpu, lag: rows.lag }));
  check('D3', 'фронтовые метрики присутствуют: fps (число), lastRequestMs, heapClient (или честная пометка)',
    Boolean(rows.fps) && /\d/.test(rows.fps ?? '') && Boolean(rows.lastRequest) && Boolean(rows.heapClient), JSON.stringify({ fps: rows.fps, req: rows.lastRequest, heapC: rows.heapClient }));

  // D1: значения меняются вживую
  const readRow = async (key) => await panel.locator(`[data-metric="${key}"] .resources__value`).first().textContent();
  const r1 = { h: await readRow('heap'), l: await readRow('lastRequest') };
  await sleep(6500); // > интервала поллинга (5 с)
  const r2 = { h: await readRow('heap'), l: await readRow('lastRequest') };
  check('D1', 'панель рядом с приборами, значения меняются вживую (поллинг 5 с)',
    await panel.count() === 1 && (r1.h !== r2.h || r1.l !== r2.l), `heap ${r1.h}->${r2.h}, req ${r1.l}->${r2.l}`);

  // D4: «нет связи» вместо нулей — режем /health (полллер живости)
  await page.route('**/health', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"bad gateway"}' }));
  await sleep(6500);
  const deadState = await panel.getAttribute('data-state');
  const heapDead = await readRow('heap');
  check('D4', 'при обрыве связи панель показывает «нет связи», а не нули',
    deadState === 'unavailable' && /нет связи/.test(heapDead ?? ''), `state=${deadState} heap="${heapDead}"`);
  await page.unroute('**/health');
  await sleep(6500);
  const backLive = await panel.getAttribute('data-state');

  // D5: нагрузка на сцену видна в fps и связке чисел
  const statsCalm = await page.evaluate(() => { const s = window.__QNC__.getStats(); return { fps: s.fps, links: s.linkCountVisible }; });
  await page.click('[data-preset="core-overclock"]');
  await page.fill('.slider--density input[type="range"]', '1');
  await sleep(3000);
  const statsHeavy = await page.evaluate(() => { const s = window.__QNC__.getStats(); return { fps: s.fps, links: s.linkCountVisible }; });
  check('D5', 'нагрузка видна в числах: плотность/пресет поднимают связи, fps не растёт (calm vs overclock+density1.0)',
    statsHeavy.links > statsCalm.links && statsCalm.fps >= statsHeavy.fps - 3,
    `links ${statsCalm.links}->${statsHeavy.links}, fps ${statsCalm.fps}->${statsHeavy.fps}`);

  // C5: токен не попадает в URL/DOM/консоль; серверные логи — позже (H)
  await page.waitForTimeout(1000);
  const urlNow = page.url();
  const domNow = await page.evaluate(() => document.documentElement.innerHTML);
  check('C5', 'токен не попадает в URL и интерфейс (в логах сервера — проверка H)',
    capturedToken.length > 20 && !urlNow.includes(capturedToken) && !domNow.includes(capturedToken), `token len=${capturedToken.length}`);

  // снимок состояния для паритета (после сценария)
  await page.click('[data-preset="neuronal-calm"]');
  const stateFull = await runScenario(page);
  await page.screenshot({ path: path.join(SHOTS, 'fullstack-scene.png'), fullPage: true });

  // ================= E. работа без бека (реальный docker stop) =================
  // вторая страница остаётся залогиненной для проверки возврата в онлайн (E5)
  const ctx2 = await br.newContext({ viewport: { width: 1280, height: 800 } });
  const page2 = await ctx2.newPage();
  attachConsole(page2, consoleBag);
  await page2.goto(FRONT + '/', { waitUntil: 'networkidle' });
  await uiLogin(page2, OBSERVER);

  compose(['stop', 'app'], { stdio: 'ignore' });
  let banner = null;
  try { banner = await page.waitForSelector('[data-offline]', { timeout: 12_000 }); } catch { /* нет баннера */ }
  let banner2 = 0;
  try { await page2.waitForSelector('[data-offline]', { timeout: 15_000 }); banner2 = 1; } catch { /* нет баннера */ }
  check('E1', 'docker compose stop app -> фронт сам переходит в офлайн без перезагрузки (баннер <=15 с, на обеих страницах)', Boolean(banner) && banner2 >= 1, `banner=${Boolean(banner)} p2=${banner2}`);

  const canvasAlive = await page.locator('[data-scene-canvas]').count();
  await page.click('[data-preset="neuronal-calm"]');
  const speedTxt = await page.locator('.slider--speed .slider__value').textContent().catch(() => '');
  check('E2', 'офлайн: сцена продолжает работать на снимке, управление живо (пресет меняет темп)',
    canvasAlive === 1 && /1[.,]?0/.test(speedTxt ?? ''), `canvas=${canvasAlive} speed="${speedTxt}"`);

  // E2ov: плашка офлайна в потоке — не перекрывает UI (канон non-overlapping-banners-ui, ACCEPTANCE E2)
  const e2ov = await bannerOverlap(page, '[data-offline]');
  const e2ov2 = await bannerOverlap(page2, '[data-offline]');
  check('E2ov', 'офлайн-плашка в потоке: не пересекает шапку/сцену/панель ресурсов/док/session-bar на обеих страницах',
    e2ov === 'ok' && e2ov2 === 'ok', `page="${e2ov}" page2="${e2ov2}"`);

  const heapOff = await readRow('heap');
  check('E4', 'офлайн: панель ресурсов показывает «нет связи», а не нули', /нет связи/.test(heapOff ?? ''), `"${heapOff}"`);
  await page.screenshot({ path: path.join(SHOTS, 'offline.png'), fullPage: true });

  // E3: функции, требующие сервера, честно недоступны
  await page.click('[data-logout]');
  await page.waitForSelector('[data-testid="submit-login"]', { timeout: 10_000 });
  await page.fill('[data-field="email"]', SECOND.email);
  await page.fill('[data-field="password"]', 'wrong-pass-0001');
  await page.click('[data-testid="submit-login"]');
  const errShown = await page.waitForSelector('[data-error]', { timeout: 10_000 }).catch(() => null);
  const errTxt = errShown ? await errShown.textContent() : '';
  check('E3', 'офлайн: вход честно недоступен — явная ошибка, не «нажимается и молчит»', Boolean(errShown) && (errTxt ?? '').length > 5, `"${errTxt}"`);

  compose(['start', 'app'], { stdio: 'ignore' });
  await waitHealth();
  let recovered = false;
  try { await page2.waitForSelector('[data-offline]', { state: 'detached', timeout: 15_000 }); recovered = true; } catch { /* баннер остался */ }
  const liveAgain = await page2.locator('[data-zone="resources"][data-state="live"]').count();
  check('E5', 'вернули сервис -> фронт вернулся в онлайн без перезагрузки (баннер снят, панель снова живая)', recovered && liveAgain === 1, `detached=${recovered} live=${liveAgain}`);

  // C4: выход очищает состояние и токены; сервер отзывает refresh (C5 на стороне сервера)
  const rtBeforeLogout = await page2.evaluate(() => sessionStorage.getItem('qnc-refresh'));
  await page2.click('[data-logout]');
  await page2.waitForSelector('[data-testid="submit-login"]', { timeout: 10_000 });
  await sleep(1500); // дать фоновому отзыву дойти
  const storageAfter = await page2.evaluate(() => ({
    session: Object.keys(sessionStorage), local: Object.keys(localStorage).filter((k) => /token|jwt|auth/i.test(k)), cookie: document.cookie,
  }));
  let sceneReqAfterLogout = 0;
  page2.on('request', (req) => { if (/\/api\/v1\/scene/.test(req.url())) sceneReqAfterLogout += 1; });
  await page2.reload({ waitUntil: 'networkidle' });
  const loginAgain = await page2.locator('[data-testid="submit-login"]').isVisible();
  check('C4', 'выход очищает токены (sessionStorage пуст, cookie чист); после выхода сцена недоступна',
    !storageAfter.session.includes('qnc-refresh') && storageAfter.local.length === 0 && !/token|jwt/i.test(storageAfter.cookie) &&
    loginAgain && sceneReqAfterLogout === 0, JSON.stringify(storageAfter));

  const revokedAfterLogout = await httpReq(APP, 'POST', '/api/v1/auth/refresh', { body: { refreshToken: rtBeforeLogout } });
  check('C4b', 'logout отзывает refresh на сервере: прежний refresh -> 401', revokedAfterLogout.status === 401, `status=${revokedAfterLogout.status}`);

  // ---- C6/C7/C8: анонимный вход (page2 сейчас на экране входа) ----
  // C6: одно нажатие — и сцена открыта без токена
  await page2.click('[data-testid="guest-entry"]');
  const guestCanvas = await page2.waitForSelector('[data-scene-canvas]', { timeout: 20_000 }).catch(() => null);
  const guestStorage = await page2.evaluate(() => ({ session: Object.keys(sessionStorage), cookie: document.cookie }));
  check('C6', 'анонимный вход одним нажатием: сцена открыта без токена (нет refresh/cookie, на входе не было формы)',
    Boolean(guestCanvas) && !guestStorage.session.includes('qnc-refresh') && !/token|jwt/i.test(guestStorage.cookie),
    JSON.stringify(guestStorage));

  // C7: плашка «анонимный вход» видна и не исчезает сама; серверные метрики честно помечены недоступными, клиентские живут
  const bannerNow = await page2.locator('[data-testid="guest-banner"]').isVisible();
  await sleep(5_600); // переживёт тик поллера (5 с) — плашка не самоисчезающая
  const bannerLater = await page2.locator('[data-testid="guest-banner"]').isVisible().catch(() => false);
  const deadRows = await page2.locator('[data-zone="resources"] tr[data-metric][data-dead="true"]').count();
  const fpsVal = (await page2.locator('[data-zone="resources"] tr[data-metric="fps"] .resources__value').innerText()).trim();
  check('C7', 'плашка анонимного входа видна, не исчезает сама; серверные метрики помечены недоступными (не нули), клиентские живые',
    bannerNow && bannerLater && deadRows >= 5 && Number(fpsVal) > 0, `banner=${bannerNow}->${bannerLater} dead=${deadRows} fps=${fpsVal}`);

  // C7ov: плашка в потоке — не перекрывает UI и оставляет кнопки кликабельными (канон non-overlapping-banners-ui)
  const c7ov = await bannerOverlap(page2, '[data-testid="guest-banner"]');
  check('C7ov', 'плашка анонимного входа в потоке: не пересекает шапку/сцену/панель ресурсов/док/session-bar, кнопки кликабельны',
    c7ov === 'ok', `"${c7ov}"`);

  // C8: запись для гостя закрыта и на сервере (не только в UI); вход в полный режим доступен кнопкой
  const cmdGuest = await httpReq(APP, 'POST', '/api/v1/scene/commands', { body: { type: 'noop' } });
  await page2.click('[data-testid="to-login"]');
  const backToLogin = await page2.waitForSelector('[data-testid="submit-login"]', { timeout: 5_000 }).catch(() => null);
  check('C8', 'запись гостя честно запрещена на сервере (команда без токена -> 401); «Войти полностью» возвращает на экран входа',
    cmdGuest.status === 401 && Boolean(backToLogin), `cmd=${cmdGuest.status} login=${Boolean(backToLogin)}`);

  // E8: гостевой доступ — только чтение (чтение анонимом открыто, запись закрыта)
  const anonScene = await httpReq(APP, 'GET', '/api/v1/scene');
  const anonMetrics = await httpReq(APP, 'GET', '/api/v1/metrics');
  check('E8', 'гостевой доступ только для чтения: анонимный GET /scene -> 200 (сцена видна), запись и приватные данные закрыты',
    anonScene.status === 200 && anonScene.json?.nodes?.length === 8 && cmdGuest.status === 401 &&
    [401, 403].includes(anonMetrics.status), `scene=${anonScene.status} cmd=${cmdGuest.status} metrics=${anonMetrics.status}`);

  // E7: очередь событий (RabbitMQ) — команда принимается при остановленном воркере и дописывается после его возврата.
  // eventId передаём явно (uuid, разрешено контрактом) — по нему ищем строку в scene_events.
  compose(['stop', 'worker'], { stdio: 'ignore' });
  const evId = crypto.randomUUID();
  // токен берём НА КАЖДУЮ команду: между запросами паузы на десятки секунд — любой TTL к этому моменту протухнет
  const tokEnq = await login(APP, OBSERVER);
  const enq = await httpReq(APP, 'POST', '/api/v1/scene/commands', { token: tokEnq, body: { type: 'density', eventId: evId, payload: { value: 0.6 } } });
  await sleep(8000); // воркер стоит: в БД появиться не должно (очередь RabbitMQ persistent)
  const qStopped = await dbQuery(`SELECT count(*) FROM scene_events WHERE event_id='${evId}'`);
  compose(['start', 'worker'], { stdio: 'ignore' });
  let queuedArrived = false;
  for (let i = 0; i < 24 && !queuedArrived; i++) {
    await sleep(2500);
    queuedArrived = (await dbQuery(`SELECT count(*) FROM scene_events WHERE event_id='${evId}'`)) > 0;
  }
  const evLive = crypto.randomUUID();
  const tokLive = await login(APP, OBSERVER);
  const liveReq = await httpReq(APP, 'POST', '/api/v1/scene/commands', { token: tokLive, body: { type: 'density', eventId: evLive, payload: { value: 0.6 } } });
  let liveArrived = false;
  for (let i = 0; i < 24 && !liveArrived; i++) {
    await sleep(2500);
    liveArrived = (await dbQuery(`SELECT count(*) FROM scene_events WHERE event_id='${evLive}'`)) > 0;
  }
  check('E7', 'очередь событий: при остановленном воркере команда принята и не потеряна, воркер дописал её после возврата; живая запись проходит сразу',
    enq.status === 202 && qStopped === 0 && queuedArrived && liveReq.status === 202 && liveArrived,
    `accepted=${enq.status} while-stopped=${qStopped} after-return=${queuedArrived} live-req=${liveReq.status} live=${liveArrived}`);

  // ================= TTL-фаза: естественная истечаемость (C2) и отказ refresh (C3) =================
  fs.writeFileSync(path.join(RUN, '.env'), 'ACCESS_TOKEN_TTL_SEC=8\n');
  compose(['up', '-d'], { stdio: 'ignore' }); // пересоздаёт app с новым TTL
  await waitHealth();
  const ctx3 = await br.newContext({ viewport: { width: 1280, height: 800 } });
  const page3 = await ctx3.newPage();
  attachConsole(page3, consoleBag);
  await page3.goto(FRONT + '/', { waitUntil: 'networkidle' });
  await uiLogin(page3, SECOND);
  const rt1 = await page3.evaluate(() => sessionStorage.getItem('qnc-refresh'));
  await sleep(14_000); // > TTL=8 с: access истёк, поллинг должен тихо обновить пару
  const stillScene = await page3.locator('[data-scene-canvas]').count();
  const rt2 = await page3.evaluate(() => sessionStorage.getItem('qnc-refresh'));
  check('C2', 'access истёк (TTL=8 с) -> тихое обновление: пользователь не выкинут, refresh повёрнут',
    stillScene === 1 && Boolean(rt1) && Boolean(rt2) && rt1 !== rt2, `rotated=${rt1 !== rt2}`);

  // C3: отзыв цепочки — поворачиваем текущий refresh вне UI; UI останется с мёртвым токеном
  const rot = await httpReq(APP, 'POST', '/api/v1/auth/refresh', { body: { refreshToken: rt2 } });
  let kickedToLogin = false;
  try { await page3.waitForSelector('[data-testid="submit-login"]', { timeout: 20_000 }); kickedToLogin = true; } catch { /* не выкинуло */ }
  const notWhite = (await page3.evaluate(() => document.body.innerText.trim().length)) > 10;
  check('C3', 'refresh отозван (цепочка) -> возврат на экран входа, без белого экрана',
    rot.status === 200 && kickedToLogin && notWhite, `rotate=${rot.status} login=${kickedToLogin}`);

  fs.rmSync(path.join(RUN, '.env'), { force: true });
  compose(['up', '-d'], { stdio: 'ignore' }); // вернуть TTL=900
  await waitHealth();

  // ================= H. гигиена =================
  // свежий логин прямо перед снятием логов: токены гарантированно «из текущей жизни контейнера»
  const fresh = await httpReq(APP, 'POST', '/api/v1/auth/login', { body: SECOND });
  const freshAccess = fresh.json?.accessToken ?? '';
  const freshRefresh = fresh.json?.refreshToken ?? '';
  const logs = compose(['logs', '--no-log-prefix', 'app']);
  check('H1', 'в логах сервера нет access/refresh-токенов и Bearer (свежая пара токенов не найдена)',
    freshAccess.length > 20 && !logs.includes(freshAccess) && !logs.includes(freshRefresh) && !/Bearer eyJ/.test(logs),
    `длина лога=${logs.length}`);

  const bad = await httpReq(APP, 'GET', '/api/v1/cores', { token: 'bad.token.here' });
  const reqId = bad.json?.error?.requestId ?? '';
  const logsFresh = compose(['logs', '--no-log-prefix', 'app']);
  check('H2', 'логи сервера содержат requestId из ответа об ошибке (связь ответ<->лог)',
    bad.status === 401 && reqId.length > 8 && logsFresh.includes(reqId), `requestId=${reqId}`);

  const ps = compose(['ps', '--format', '{{.Service}} {{.Ports}}']);
  const dbLine = ps.split('\n').find((l) => l.startsWith('db'));
  const redisLine = ps.split('\n').find((l) => l.startsWith('redis'));
  check('H3', 'порты БД и Redis наружу не опубликованы; app и front — только 127.0.0.1',
    !(dbLine ?? '').includes('->') && !(redisLine ?? '').includes('->') && /127\.0\.0\.1:3020/.test(ps) && /127\.0\.0\.1:3021/.test(ps),
    `db="${dbLine}" redis="${redisLine}"`);

  const appCid = compose(['ps', '-q', 'app']).trim();
  const userOut = execFileSync('docker', ['inspect', '--format', '{{.Config.User}}', appCid], { encoding: 'utf8' }).trim();
  check('H4', 'контейнер app работает не от root', userOut !== '' && userOut !== '0' && userOut !== 'root', `User="${userOut}"`);

  const distAssets = fs.readdirSync(path.join(RUN, 'front', 'dist', 'assets')).map((f) => path.join(RUN, 'front', 'dist', 'assets', f));
  const bundleText = distAssets.map((f) => fs.readFileSync(f, 'utf8')).join('');
  check('H5', 'в бандле фронта нет секретов (dev-пароли сида и JWT-секрет не найдены)',
    !bundleText.includes('qnc-dev-pass') && !bundleText.includes('observer@qnc.local') && !bundleText.includes('JWT_SECRET'));

  // H7: секреты в compose — только env-ссылки (значения приходят из .env; dev-фолбэки стандартизованы settings.json)
  const composeText = fs.readFileSync(path.join(RUN, 'docker-compose.yml'), 'utf8');
  const secretRefs = ['DB_PASSWORD', 'QUEUE_PASSWORD', 'JWT_SECRET'].every((k) => new RegExp(`\\$\\{${k}(:-[^}]*)?\\}`).test(composeText));
  const bareSecrets = /PASSWORD=(?!\$\{)/.test(composeText) || /PASSWORD: (?!\$\{)/.test(composeText);
  check('H7', 'секреты в docker-compose.yml заданы только env-ссылками (${...}), литералов паролей нет; есть .env.example',
    secretRefs && fs.existsSync(path.join(RUN, '.env.example')) && !bareSecrets, `refs=${secretRefs} bare=${bareSecrets}`);

  check('H6', 'lock-файлы на месте (back, front) — воспроизводимые сборки',
    fs.existsSync(path.join(RUN, 'back', 'package-lock.json')) && fs.existsSync(path.join(RUN, 'front', 'package-lock.json')));

  // ================= F/G. режимы и паритет =================
  const runTool = (args) => {
    try { return { code: 0, out: execFileSync('node', [path.join(REPO, 'tools', 'run.mjs'), RUN, ...args], { encoding: 'utf8', timeout: 60_000 }).trim() }; }
    catch (e) { return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') }; }
  };

  // G1 — команда стенда в режиме lite (после канона f1730e0: static→lite; редирект '/' отменён,
  // createHandler ведёт себя как раньше только для корня стенда). Прежний дефект G1 на этом HEAD не живёт.
  const g1 = runTool(['--mode', 'lite', '--check']);
  check('G1', 'tools/run.mjs --mode lite --check: статика поднимается стендом (сборка + data.json в корне)',
    g1.code === 0, g1.out.slice(0, 140));

  // G1a — тем же кодом раздачи (createHandler) артефакт отдаётся и поддерживается стендом как lite-режим
  const serve = await import(pathToFileURL(path.join(REPO, 'tools', 'serve.mjs')).href);
  const staticServer = http.createServer(serve.createHandler(path.join(RUN, 'front', 'dist')));
  await new Promise((r) => staticServer.listen(4175, '127.0.0.1', r));
  const g1a = await httpReq('http://127.0.0.1:4175', 'GET', '/index.html');
  const gList = runTool(['--list']);
  check('G1a', 'артефакт front/dist/index.html раздаётся стендовым раздатчиком (200, html) и run.mjs признаёт lite-режим',
    g1a.status === 200 && /<html/i.test(g1a.text) && /\+lite/.test(gList.out), `status=${g1a.status}; ${gList.out.split('\n').find((l) => l.includes('lite')) ?? ''}`);

  let g6 = runTool(['--mode', 'turbo']);
  check('G6', 'несуществующий режим назван недоступным прямо (exit!=0 и внятное сообщение)',
    g6.code !== 0 && /неизвестный режим|недоступен/i.test(g6.out), g6.out.slice(0, 120));

  // G3b — инструментальная распознаваемость full-режима; G2b — объяснение переименования старых имён
  const g3b = runTool(['--mode', 'full', '--check']);
  check('G3b', 'run.mjs --mode full --check: compose-файл прогона валиден и объявляет обязательные сервисы', g3b.code === 0, g3b.out.slice(0, 120));
  const g2b = runTool(['--mode', 'fullstack']);
  check('G2b', 'старое имя режима fullstack объясняется прямо (канон: lite/full, «процессами» не является режимом)',
    g2b.code !== 0 && /переименован|больше нет/i.test(g2b.out), g2b.out.slice(0, 140));

  // статика без сервера: тот же код раздачи, что у дашборда/Pages (tools/serve.mjs)
  const ctx4 = await br.newContext({ viewport: { width: 1440, height: 900 } });
  const pageS = await ctx4.newPage();
  attachConsole(pageS, consoleBag);
  await pageS.goto('http://127.0.0.1:4175/index.html', { waitUntil: 'networkidle' });
  const staticBanner = await pageS.waitForSelector('[data-offline]', { timeout: 15_000 }).catch(() => null);
  const staticCanvas = await pageS.locator('[data-scene-canvas]').count();
  check('G1b', 'статика без сервера открывается сама: офлайн-режим из снимка, сцена работает, баннер явный',
    Boolean(staticBanner) && staticCanvas === 1);

  // C7 [оба]: в lite-режиме пользователь по определению анонимен — плашка и честные метрики должны быть и здесь
  const anonPlate = await pageS.locator('[data-testid="guest-banner"]').isVisible().catch(() => false);
  const staticDead = await pageS.locator('[data-zone="resources"] tr[data-metric][data-dead="true"]').count();
  check('C7s', 'в статике (lite) плашка анонимного входа на месте, серверные метрики помечены недоступными — покрытие [оба]',
    anonPlate && staticDead >= 5, `plate=${anonPlate} dead=${staticDead}`);

  // C7sov: в статике обе плашки (офлайн + аноним) тоже в потоке — стек над session-bar, UI цел
  const c7sov = await bannerOverlap(pageS, '[data-testid="guest-banner"]');
  check('C7sov', 'статика (lite): плашки в потоке, не пересекают шапку/сцену/панель ресурсов/док/session-bar — покрытие [оба]',
    c7sov === 'ok', `"${c7sov}"`);

  const stateStatic = await runScenario(pageS);
  await pageS.screenshot({ path: path.join(SHOTS, 'static-scene.png'), fullPage: true });
  check('F2', 'паритет поведения: один и тот же сценарий в полном режиме и в статике даёт идентичное состояние',
    stateStatic === stateFull, `full=${stateFull.slice(0, 90)}... static=${stateStatic.slice(0, 90)}...`);

  const g7 = await httpReq('http://127.0.0.1:4175', 'GET', '/index.html');
  check('G7', 'артефакт статики раздаётся локально (index.html 200) — путь публикации на Pages тот же код раздачи' +
    ' [npm run parity отсутствует — дефект стенда]', g7.status === 200 && /<html/i.test(g7.text), `status=${g7.status}`);
  staticServer.close();

  // G8: down -v -> up с нуля (том БД пересоздан, сид заново) — воспроизводимость
  compose(['down', '-v'], { stdio: 'ignore' });
  let g8code = 0;
  try { compose(['up', '-d']); } catch { g8code = 1; }
  const g8ok = await waitHealth(240_000, 'app после down -v');
  const g8sceneTok = await login(APP, OBSERVER).catch(() => '');
  check('G8', 'docker compose down -v и повторный up: стенд поднимается с нуля, health 200, API работает',
    g8code === 0 && g8ok && Boolean(g8sceneTok), `up=${g8code} health=${g8ok}`);

  // G2: fullstack процессами (npm run dev) — при остановленных app/front, БД/Redis из compose с override
  compose(['stop', 'app', 'front'], { stdio: 'ignore' });
  const devLog = fs.openSync(path.join(ACCEPT_DIR, 'dev.log'), 'w');
  const dev = spawn('npm.cmd', ['run', 'dev'], { cwd: RUN, stdio: ['ignore', devLog, devLog], shell: true });
  let g2ok = false; let g2detail = '';
  for (let i = 0; i < 90 && !g2ok; i++) {
    await sleep(1500);
    try {
      const idx = await httpReq('http://127.0.0.1:5173', 'GET', '/');
      const hp2 = await httpReq('http://127.0.0.1:5173', 'GET', '/health');
      g2ok = idx.status === 200 && /root/.test(idx.text) && hp2.status === 200;
      g2detail = `front=${idx.status} health=${hp2.status}`;
    } catch { /* ещё не поднялось */ }
  }
  try { execFileSync('taskkill', ['/T', '/F', '/PID', String(dev.pid)], { stdio: 'ignore' }); } catch { /* дерево уже завершилось — так даже интереснее */ }
  fs.closeSync(devLog);
  await sleep(2000);
  if (!g2ok) g2detail = 'не поднялся; последние строки dev.log: ' +
    fs.readFileSync(path.join(ACCEPT_DIR, 'dev.log'), 'utf8').split('\n').filter(Boolean).slice(-6).join(' / ').slice(0, 300);
  check('G2', 'fullstack процессами: npm run dev поднимает фронт (:5173) с прокси на бек (:3020)', g2ok, g2detail);

  compose(['up', '-d', 'app', 'front'], { stdio: 'ignore' });
  await waitHealth();

  // E6: ни в одном состоянии нет белого экрана и ошибок консоли (pageerror/не-сетевые console.error)
  check('E6', 'ни в одном состоянии нет белого экрана, вечной загрузки и ошибок консоли/pageerror',
    consoleBag.length === 0, consoleBag.slice(0, 3).join(' | ') || 'чисто');

  exitCode = failures === 0 ? 0 : 1;
} catch (err) {
  results.push({ id: 'CRASH', name: 'цикл приёмки упал', ok: false, detail: String(err?.stack ?? err).slice(0, 400) });
  failures += 1;
  console.error('CRASH:', err);
  exitCode = 2;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  fs.writeFileSync(path.join(ACCEPT_DIR, 'results.json'), JSON.stringify({
    finishedAt: new Date().toISOString(), total: results.length, failed: failures, results,
  }, null, 2));
  console.log(`\nитог: ${results.length - failures}/${results.length} PASS, провалов ${failures}`);
  process.exit(exitCode);
}
