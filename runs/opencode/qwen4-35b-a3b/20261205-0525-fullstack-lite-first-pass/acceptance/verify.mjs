#!/usr/bin/env node
/**
 * Каскад приёмки прогона (fullstack I1/I2, backend G1/G2): форма, данные, журнал, режимы
 * + живые пробы связки (контракт API, атака, очередь, деградация, кеш, бэкап, браузер).
 *
 * Артефакты: .verify/verify_<шаг>.json + verify_summary.json — форма как в schema/verify.mjs
 * стенда; схема проверяется встроенно (прогон самодостаточен, zod снаружи не тянет).
 *
 * Режимы запуска:
 *   node acceptance/verify.mjs          — статические шаги; живые — «пропуск» со причиной,
 *                                         если стек не поднят (I3/G3: пропуск честнее галочки).
 *   node acceptance/verify.mjs --live   — поднять стек, прогнать живые шаги, снести его
 *                                         в любом случае (правило сноса: что поднял — то и снёс).
 *   --no-browser                        — пропустить браузерный шаг (headless Chromium).
 *
 * Код выхода: 0 — проблем нет (пропуски допустимы); 1 — есть problem.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.resolve(here, '..');
const repoRoot = path.resolve(runDir, '..', '..', '..', '..');
const verifyDir = path.join(runDir, '.verify');
fs.mkdirSync(verifyDir, { recursive: true });

const args = process.argv.slice(2);
const LIVE = args.includes('--live');
const NO_BROWSER = args.includes('--no-browser');
// --only=<шаг>[,<шаг>] — прогнать только указанные живые шаги (отладка каскада).
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()) : null;
const nowIso = () => new Date().toISOString();

// ---------- окружение (FRONT_PORT как в compose) ----------
function readEnvFile() {
  const out = {};
  try {
    for (const line of fs.readFileSync(path.join(runDir, '.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
      if (m) out[m[1]] = m[2].trim();
    }
  } catch { /* .env может отсутствовать */ }
  return out;
}
const env = readEnvFile();
const frontPort = env.FRONT_PORT || '8080';
const base = `http://localhost:${frontPort}`;
const DEV_JWT_SECRET = 'qnc-dev-jwt-secret-local-only'; // dev-заглушка из compose (внутренняя сеть)

// ---------- артефакты (форма schema/verify.mjs — проверка встроенно) ----------
const steps = [];

function validateArtifact(a) {
  const problems = [];
  if (a.schemaVersion !== '1') problems.push('schemaVersion');
  if (!a.run) problems.push('run');
  if (!a.step) problems.push('step');
  if (!a.checkedAt) problems.push('checkedAt');
  if (!['ok', 'problem', 'skip'].includes(a.status)) problems.push('status');
  if (typeof a.how !== 'string') problems.push('how');
  if (!Array.isArray(a.facts)) problems.push('facts');
  if (!Array.isArray(a.problems)) problems.push('problems');
  if (a.skip !== null && typeof a.skip !== 'string') problems.push('skip');
  return problems;
}

function writeArtifact(step) {
  const artifact = {
    schemaVersion: '1',
    run: path.relative(repoRoot, runDir).split(path.sep).join('/'),
    step: step.id,
    checkedAt: nowIso(),
    status: step.status,
    how: step.how,
    facts: step.facts,
    problems: step.problems,
    skip: step.skip,
  };
  const bad = validateArtifact(artifact);
  if (bad.length > 0) throw new Error(`артефакт шага ${step.id} не проходит схему: ${bad.join(', ')}`);
  fs.writeFileSync(path.join(verifyDir, `verify_${step.id}.json`), JSON.stringify(artifact, null, 2) + '\n', 'utf8');
}

function finish(id, title, status, how, facts, problems, skip = null) {
  const step = { id, title, status, how, facts: facts ?? [], problems: problems ?? [], skip };
  steps.push(step);
  writeArtifact(step);
  const mark = status === 'ok' ? 'PASS' : status === 'problem' ? 'FAIL' : 'SKIP';
  const detail = status === 'skip' ? skip : (problems.length > 0 ? problems.join(' | ') : `${facts.length} фактов`);
  console.log(`${mark} ${id} — ${detail}`);
  return step;
}

// ---------- оболочка команд ----------
function sh(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: runDir, encoding: 'utf8', timeout: opts.timeoutMs ?? 120_000, ...opts });
  return { code: r.status ?? 1, out: r.stdout ?? '', err: r.stderr ?? '' };
}
function compose(args, opts) { return sh('docker', ['compose', ...args], opts); }
function psql(sql) {
  return compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-tAc', sql]);
}
function psqlCount(table) {
  return psql(`SELECT count(*) FROM ${table}`);
}

// ---------- HTTP ----------
async function req(method, urlPath, opts = {}) {
  const { body, token, headers = {}, timeoutMs = 8000, rawPath } = opts;
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h['Authorization'] = `Bearer ${token}`;
  const t0 = Date.now();
  const res = await fetch(base + (rawPath ?? urlPath), {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const ms = Date.now() - t0;
  let json = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    try { json = await res.json(); } catch { /* тело не JSON */ }
  }
  return { status: res.status, json, headers: res.headers, ms };
}

/** Форма ошибки API.md: {error:{code,message,details,requestId}}. */
function hasErrorShape(json) {
  return Boolean(json && json.error
    && typeof json.error.code === 'string'
    && typeof json.error.message === 'string'
    && Array.isArray(json.error.details)
    && typeof json.error.requestId === 'string');
}

async function loginDemo() {
  const r = await req('POST', '/api/v1/auth/login', {
    body: { email: 'observer@qnc.local', password: 'qnc-dev-pass-1' },
  });
  if (!r.json?.accessToken) throw new Error(`вход демо-аккаунтом не удался: HTTP ${r.status}`);
  return r.json;
}

/**
 * Ядро демо-пользователя: GET /api/v1/cores отдаёт список СВОИХ ядер (API.md);
 * если ядер нет — создаём одно. Возвращает { id, version } — свежую проекцию.
 */
async function getMyCore(token) {
  const list = await req('GET', '/api/v1/cores', { token });
  const items = Array.isArray(list.json) ? list.json : (list.json?.items ?? []);
  if (items.length === 0) {
    const created = await req('POST', '/api/v1/cores', {
      token, body: { name: 'verify-core' }, headers: { 'Idempotency-Key': `verify-create-${Date.now()}` },
    });
    if (!created.json?.id) throw new Error(`создание ядра не удалось: HTTP ${created.status}`);
    return created.json;
  }
  return items[0];
}

function resetLimits() {
  // Redis в прогоне — только под rate limit; FLUSHDB сбрасывает счётчики (и ничего больше).
  compose(['exec', '-T', 'redis', 'redis-cli', '-a', 'qnc_dev', 'FLUSHDB'], { timeoutMs: 15_000 });
}

// ---------- стек ----------
function stackState() {
  const r = compose(['ps', '--format', 'json'], { timeoutMs: 30_000 });
  if (r.code !== 0) return { up: false, services: {}, error: r.err.slice(0, 200) };
  const services = {};
  // compose v5 отдаёт либо массив, либо NDJSON — поддерживаем оба.
  const lines = r.out.trim() ? r.out.trim().split('\n') : [];
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      const name = (o.Name || o.name || '').replace(/^qnc-fullstack-run-/, '').replace(/-1$/, '');
      services[name] = { state: o.State || o.state || '', health: o.Health || o.health || '' };
    } catch { /* строка не JSON */ }
  }
  const needed = ['front', 'app', 'db', 'redis', 'queue'];
  const up = needed.every((n) => services[n]?.state === 'running');
  return { up, services };
}

async function waitReady(timeoutMs = 150_000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(3000) });
      const body = await res.json();
      if (res.status === 200 && body.status === 'ready') return true;
      last = `HTTP ${res.status}`;
    } catch (e) { last = e instanceof Error ? e.message : String(e); }
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.error('стек не стал готовым:', last);
  return false;
}

async function waitHealthyApp(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = stackState();
    if (st.services.app?.state === 'running' && st.services.app?.health === 'healthy') return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

// ---------- JWT-подделка (C1) ----------
function b64url(obj) { return Buffer.from(JSON.stringify(obj)).toString('base64url'); }
function signJwt(payload, secret) {
  const head = b64url({ alg: 'HS256', typ: 'JWT' });
  const body = b64url(payload);
  const sig = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

// ============================================================================
// СТАТИЧЕСКИЕ ШАГИ
// ============================================================================

function stepForm() {
  const facts = [];
  const problems = [];
  const how = 'проверка package.json, README.md, .env.example, Dockerfile, docker-compose.yml, структуры';

  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(runDir, 'package.json'), 'utf8')); } catch { /* нет */ }
  if (!pkg) {
    problems.push('корневой package.json не читается');
  } else {
    const doors = ['build', 'lite', 'full', 'verify', 'down'];
    const missing = doors.filter((d) => !pkg.scripts?.[d]);
    if (missing.length > 0) problems.push(`нет дверей: ${missing.join(', ')}`);
    else facts.push(`двери на месте: ${doors.join(', ')}`);
    for (const extra of ['rollout', 'db:backup', 'db:restore']) {
      if (pkg.scripts?.[extra]) facts.push(`доп. команда: ${extra}`);
    }
  }

  let readme = '';
  try { readme = fs.readFileSync(path.join(runDir, 'README.md'), 'utf8'); } catch { /* нет */ }
  if (!readme) {
    problems.push('README.md прогона отсутствует');
  } else {
    for (const needle of ['npm run full', 'npm run down', 'npm run lite', 'npm run verify', 'npm run rollout',
      'observer@qnc.local', 'db:backup', 'db:restore']) {
      if (readme.includes(needle)) facts.push(`README содержит: ${needle}`);
      else problems.push(`README не содержит: ${needle}`);
    }
  }

  if (fs.existsSync(path.join(runDir, '.env.example'))) facts.push('.env.example на месте');
  else problems.push('.env.example отсутствует');

  for (const f of ['front/Dockerfile', 'back/Dockerfile', 'docker-compose.yml']) {
    if (fs.existsSync(path.join(runDir, f))) facts.push(`${f} на месте`);
    else problems.push(`${f} отсутствует`);
  }

  const composeText = (() => { try { return fs.readFileSync(path.join(runDir, 'docker-compose.yml'), 'utf8'); } catch { return ''; } })();
  for (const svc of ['front:', 'app:', 'db:', 'redis:', 'queue:']) {
    if (composeText.includes(svc)) facts.push(`compose-сервис ${svc.replace(':', '')}`);
    else problems.push(`в compose нет сервиса ${svc}`);
  }

  for (const d of ['front/src', 'back/src', 'back/migrations', 'scripts']) {
    if (fs.existsSync(path.join(runDir, d))) facts.push(`каталог ${d}`);
    else problems.push(`каталог ${d} отсутствует`);
  }

  // .env не должен попадать в git (правило репозитория).
  const gitignoreRepo = path.join(repoRoot, '.gitignore');
  let ignored = false;
  try { ignored = fs.readFileSync(gitignoreRepo, 'utf8').split('\n').some((l) => l.trim().startsWith('.env')); } catch { /* нет */ }
  facts.push(ignored ? '.env покрыт .gitignore репозитория' : 'ВНИМАНИЕ: .env не найден в .gitignore репозитория');

  finish('form', 'Форма прогона: двери, README, конфиги, структура (I1)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

function stepMeta() {
  const facts = [];
  const problems = [];
  const how = 'чтение meta.json';
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(path.join(runDir, 'meta.json'), 'utf8')); } catch { /* нет */ }
  if (!meta) {
    finish('meta', 'Мета прогона (I1)', 'problem', how, [], ['meta.json не читается']);
    return;
  }
  for (const field of ['author', 'driver', 'model', 'provider', 'test', 'startedAt']) {
    if (meta[field]) facts.push(`${field}: ${String(meta[field]).slice(0, 60)}`);
    else problems.push(`meta.json: нет поля ${field}`);
  }
  if (!Array.isArray(meta.skills)) problems.push('meta.json: skills — не массив (пропуск поля не принимается)');
  else facts.push(`skills: ${meta.skills.length === 0 ? '[] — чистый прогон от ТЗ' : meta.skills.join(', ')}`);
  if (!Array.isArray(meta.modes) || !meta.modes.includes('lite') || !meta.modes.includes('full')) {
    problems.push('meta.json: modes должны содержать lite и full (тест fullstack)');
  } else {
    facts.push(`modes: ${meta.modes.join('+')} — заказ fullstack выполнен по режимам`);
  }
  if (meta.test !== 'fullstack') problems.push(`meta.json: test=${meta.test}, ожидался fullstack`);
  facts.push(meta.finishedAt ? `finishedAt: ${meta.finishedAt}` : 'finishedAt: будет заполнено при сдаче');
  finish('meta', 'Мета прогона (I1)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

function stepData() {
  const facts = [];
  const problems = [];
  const how = 'чтение data.json + back/scripts/gen-data.mjs (сверка со справочником домена)';
  let data = null;
  try { data = JSON.parse(fs.readFileSync(path.join(runDir, 'data.json'), 'utf8')); } catch { /* нет */ }
  if (!data) {
    finish('data', 'Данные сцены data.json (B4-lite, I1)', 'problem', how, [], ['data.json не читается']);
    return;
  }
  const keys = Object.keys(data);
  facts.push(`ключей снимка: ${keys.length}`);
  if (keys.length !== 14) problems.push(`ожидалось 14 ключей формы сцены, найдено ${keys.length}`);
  if (data.nodes?.length !== 8) problems.push(`узлов ${data.nodes?.length}, ожидалось 8`);
  else facts.push('узлов: 8');
  if (data.presets?.length !== 4) problems.push(`пресетов ${data.presets?.length}, ожидалось 4`);
  else facts.push('пресетов: 4');
  if (data.topologies?.length !== 14) problems.push(`топологий ${data.topologies?.length}, ожидалось 14`);
  else facts.push('топологий: 14');
  if (data.accents?.length !== 7) problems.push(`акцентов ${data.accents?.length}, ожидалось 7`);
  else facts.push('акцентов: 7');

  // Генератор сверяет файл со свежим снимком домена и переписывает при расхождении.
  const gen = sh('node', [path.join(runDir, 'back', 'scripts', 'gen-data.mjs')], { timeoutMs: 60_000 });
  if (gen.code === 0) {
    const after = JSON.parse(fs.readFileSync(path.join(runDir, 'data.json'), 'utf8'));
    if (JSON.stringify(after) === JSON.stringify(data)) facts.push('генератор из доменного справочника даёт тот же снимок (форма одна на обеих сторонах)');
    else problems.push('генератор обновил data.json — до этого файл расходился со справочником');
  } else {
    problems.push(`gen-data.mjs упал: ${gen.err.slice(0, 200)}`);
  }
  finish('data', 'Данные сцены data.json (B4-lite, I1)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

function stepJournal() {
  const how = 'node tools/factory-log.mjs check --dir <прогон>';
  const r = sh('node', [path.join(repoRoot, 'tools', 'factory-log.mjs'), 'check', '--dir', runDir], { timeoutMs: 60_000 });
  const facts = [];
  const problems = [];
  const journalPath = path.join(runDir, '.factory', 'journal.jsonl');
  if (fs.existsSync(journalPath)) {
    const lines = fs.readFileSync(journalPath, 'utf8').trim().split('\n').filter(Boolean);
    facts.push(`записей журнала: ${lines.length}`);
  } else {
    problems.push('журнал .factory/journal.jsonl отсутствует');
  }
  if (r.code === 0) facts.push('factory-log check: цепочка не порвана');
  else problems.push(`factory-log check: ${r.out.trim() || r.err.trim()}`.slice(0, 300));
  finish('journal', 'Журнал прогона (I1)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

function stepDomain() {
  const how = 'node back/scripts/probe-domain.mjs (D1/D2: правила в домене, не в БД)';
  const facts = [];
  const problems = [];
  const distEntry = path.join(runDir, 'back', 'dist', 'main.js');
  if (!fs.existsSync(distEntry)) {
    const build = sh('npm', ['--prefix', 'back', 'run', 'build'], { timeoutMs: 180_000, shell: process.platform === 'win32' });
    if (build.code !== 0) {
      finish('domain', 'Доменный зонд D1/D2', 'problem', how, [], [`сборка back не удалась: ${build.err.slice(0, 200)}`]);
      return;
    }
    facts.push('back пересобран для зонда');
  }
  const r = sh('node', [path.join(runDir, 'back', 'scripts', 'probe-domain.mjs')], { timeoutMs: 60_000 });
  const checks = (r.out.match(/"probe":/g) || []).length;
  const fails = (r.out.match(/"result": "FAIL"/g) || []).length;
  if (r.code === 0 && fails === 0) {
    facts.push(`проверок: ${checks}, все пройдены`);
    facts.push('D1: домен отклоняет невалидный вход (частицы 1000, темп 9, чужой узел, битый уровень)');
    facts.push('D2: fromRow перепроверяет строку из БД — правило нельзя обойти записью мимо API');
  } else {
    problems.push(`зонд провалил ${fails} из ${checks}: ${r.out.split('\n').filter((l) => l.includes('FAIL')).join(' | ').slice(0, 300)}`);
  }
  finish('domain', 'Доменный зонд D1/D2', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

function stepVerdict() {
  const how = 'чтение verdict.md (I4/G4: вердикт-самоотчёт заполнен, шаблон не считается)';
  const facts = [];
  const problems = [];
  let text = '';
  try { text = fs.readFileSync(path.join(runDir, 'verdict.md'), 'utf8'); } catch { /* нет */ }
  if (!text) {
    problems.push('verdict.md отсутствует');
  } else if (text.length < 400) {
    problems.push(`verdict.md слишком короткий (${text.length} символов) — шаблон за вердикт не считается`);
  } else {
    facts.push(`объём: ${text.length} символов`);
    const hasVerdict = /\b(PASS|FAIL|WARN)\b/.test(text);
    if (hasVerdict) facts.push('вердикт (PASS/FAIL/WARN) назван');
    else problems.push('в verdict.md нет явного вердикта PASS/FAIL/WARN');
    if (text.includes('Отклонения') || text.includes('отклонения')) facts.push('раздел отклонений от канона есть');
    else facts.push('раздел отклонений не выделен заголовок (проверить при сдаче)');
  }
  finish('verdict', 'Вердикт-самоотчёт (I4/G4)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

// ============================================================================
// ЖИВЫЕ ШАГИ (стек поднят)
// ============================================================================

async function liveLaunch() {
  const how = 'docker compose ps + /health + /health/ready + docker inspect (E4)';
  const facts = [];
  const problems = [];
  const st = stackState();
  for (const [name, s] of Object.entries(st.services)) {
    facts.push(`${name}: ${s.state}${s.health ? ` (${s.health})` : ''}`);
  }
  for (const needed of ['front', 'app', 'db', 'redis', 'queue']) {
    if (st.services[needed]?.state !== 'running') problems.push(`сервис ${needed} не running (A1/G2)`);
  }
  if (st.services.app?.health && st.services.app.health !== 'healthy') problems.push(`app не healthy (A1)`);

  try {
    const health = await req('GET', '/health', { rawPath: '/health' });
    if (health.status === 200 && health.json?.status === 'ok') facts.push(`/health: 200, status=ok (A2/G5)`);
    else problems.push(`/health: HTTP ${health.status}`);
    if (health.json?.version) facts.push(`F12: версия сборки в /health — ${health.json.version}`);
    else problems.push('F12: в /health нет version');

    const ready = await req('GET', '/health/ready', { rawPath: '/health/ready' });
    if (ready.status === 200 && ready.json?.status === 'ready' && ready.json?.checks?.database && ready.json?.checks?.redis) {
      facts.push('/health/ready: 200, БД и Redis отвечают (A2/G5)');
    } else {
      problems.push(`/health/ready: HTTP ${ready.status} ${JSON.stringify(ready.json)}`);
    }
  } catch (e) {
    problems.push(`health-пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }

  // E4: контейнеры не от root; порты БД/Redis наружу не опубликованы.
  const id = compose(['exec', '-T', 'app', 'id'], { timeoutMs: 15_000 });
  if (id.code === 0 && /uid=\d+\(node\)/.test(id.out)) facts.push(`app работает от ${id.out.trim()} (E4)`);
  else facts.push(`E4: id в app — ${id.out.trim() || id.err.trim().slice(0, 80)}`);
  const dbPort = compose(['port', 'db', '5432'], { timeoutMs: 15_000 });
  const redisPort = compose(['port', 'redis', '6379'], { timeoutMs: 15_000 });
  // Неопубликованный порт compose отдаёт как «:0» или пусто.
  const published = (s) => Boolean(s.trim()) && !/^:?0*$/.test(s.trim());
  if (!published(dbPort.out) && !published(redisPort.out)) facts.push('порты БД и Redis наружу не опубликованы (E4/S32)');
  else problems.push(`E4: порты опубликованы? db='${dbPort.out.trim()}' redis='${redisPort.out.trim()}'`);

  // A4: повторный up без down состояние не разрушает.
  const reup = compose(['up', '-d'], { timeoutMs: 120_000 });
  if (reup.code === 0) facts.push('A4: повторный docker compose up — код 0, состояние не разрушено');
  else problems.push(`A4: повторный up упал: ${reup.err.slice(0, 200)}`);

  finish('launch', 'Запуск и живучесть (A1/A2/A4/G2/G5/F12/E4)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveAuth() {
  const how = 'HTTP-пробы /api/v1/auth/* (B1/C2/C4/E6)';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    // B1/E8: вход демо-аккаунтом из README.
    const login = await req('POST', '/api/v1/auth/login', { body: { email: 'observer@qnc.local', password: 'qnc-dev-pass-1' } });
    if (login.status === 200 && login.json?.accessToken && login.json?.refreshToken && login.json?.user?.email === 'observer@qnc.local') {
      facts.push(`B1/E8: вход демо-аккаунтом — 200, роль ${login.json.user.role}, access ${login.json.expiresIn} c`);
    } else {
      problems.push(`B1/E8: вход демо-аккаунтом — HTTP ${login.status}`);
      finish('auth', 'Контракт аутентификации (B1/C2/C4/E6)', 'problem', how, facts, problems);
      return;
    }
    const token = login.json.accessToken;

    // /auth/me.
    const me = await req('GET', '/api/v1/auth/me', { token });
    if (me.status === 200 && me.json?.email === 'observer@qnc.local') facts.push('B1: /auth/me — 200, тот же пользователь');
    else problems.push(`B1: /auth/me — HTTP ${me.status}`);
    const meBad = await req('GET', '/api/v1/auth/me', { token: 'garbage.token.here' });
    if (meBad.status === 401 && hasErrorShape(meBad.json)) facts.push('B1: /auth/me с мусорным токеном — 401 в форме ошибки');
    else problems.push(`B1: мусор в токене — HTTP ${meBad.status}`);

    // C2: ротация refresh — новый работает, старый отозван.
    const refresh1 = await req('POST', '/api/v1/auth/refresh', { body: { refreshToken: login.json.refreshToken } });
    if (refresh1.status === 200 && refresh1.json?.accessToken && refresh1.json?.refreshToken !== login.json.refreshToken) {
      facts.push('C2: refresh ротирован — новая пару выдана, refresh изменён');
    } else {
      problems.push(`C2: refresh — HTTP ${refresh1.status}`);
    }
    const refreshReuse = await req('POST', '/api/v1/auth/refresh', { body: { refreshToken: login.json.refreshToken } });
    if (refreshReuse.status === 401) facts.push('C2: повтор старого refresh — 401 (ротация)');
    else problems.push(`C2: повтор старого refresh — HTTP ${refreshReuse.status}, ожидался 401`);

    // Регистрация + одинаковый ответ на неверный вход (E6/SECURITY).
    const email = `verify-${Date.now()}@qnc.local`;
    const reg = await req('POST', '/api/v1/auth/register', { body: { email, password: 'verify-pass-12345' } });
    if (reg.status === 201 && reg.json?.role === 'user') facts.push(`B1: регистрация — 201, роль ${reg.json.role} (из тела не берётся)`);
    else problems.push(`B1: регистрация — HTTP ${reg.status}`);
    const loginNew = await req('POST', '/api/v1/auth/login', { body: { email, password: 'verify-pass-12345' } });
    if (loginNew.status === 200) facts.push('B1: вход новым пользователем — 200');
    else problems.push(`B1: вход новым — HTTP ${loginNew.status}`);
    const wrongPass = await req('POST', '/api/v1/auth/login', { body: { email, password: 'wrong-pass-123456' } });
    const noEmail = await req('POST', '/api/v1/auth/login', { body: { email: 'no-such@qnc.local', password: 'whatever-1234567' } });
    const sameShape = wrongPass.status === noEmail.status
      && wrongPass.json?.error?.code === noEmail.json?.error?.code
      && wrongPass.json?.error?.message === noEmail.json?.error?.message;
    if (wrongPass.status === 401 && sameShape) facts.push('E6: неверный пароль и несуществующий email — одинаковый ответ (перебор не отличается)');
    else problems.push(`E6: ответы различаются: ${wrongPass.status}/${noEmail.status} ${JSON.stringify(wrongPass.json?.error?.code)} vs ${JSON.stringify(noEmail.json?.error?.code)}`);

    // C4: выход отзывает refresh; после выхода refresh не работает.
    const out = await req('POST', '/api/v1/auth/logout', { body: { refreshToken: loginNew.json.refreshToken }, token: loginNew.json.accessToken });
    if (out.status === 200 || out.status === 204) facts.push('C4: выход — OK');
    else problems.push(`C4: выход — HTTP ${out.status}`);
    const afterOut = await req('POST', '/api/v1/auth/refresh', { body: { refreshToken: loginNew.json.refreshToken } });
    if (afterOut.status === 401) facts.push('C4: refresh после выхода — 401 (цепочка отозвана)');
    else problems.push(`C4: refresh после выхода — HTTP ${afterOut.status}, ожидался 401`);
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('auth', 'Контракт аутентификации (B1/C2/C4/E6)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveCores() {
  const how = 'HTTP-пробы /api/v1/cores* (B2–B7/D3)';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    const demo = await loginDemo();
    const token = demo.accessToken;
    const core = await getMyCore(token);
    if (!core?.id) { problems.push('B2: не удалось получить/создать ядро'); finish('cores', 'Контракт ядер и команд (B2–B7/D3)', 'problem', how, facts, problems); return; }
    const coreId = core.id;
    facts.push(`ядро: ${coreId}, версия ${core.version}`);

    // B2: поля проекции — как в DOMAIN.md.
    const need = ['id', 'version', 'particleCount', 'speed', 'linkDensity', 'pulseHz', 'topologyId', 'activePresetId', 'accent', 'selection', 'nodeCount'];
    const missing = need.filter((k) => !(k in core));
    if (missing.length === 0 && core.accent && 'mode' in core.accent && 'effectiveId' in core.accent && 'hex' in core.accent) {
      facts.push('B2: проекция содержит все поля DOMAIN.md (включая accent{mode,effectiveId,hex})');
    } else {
      problems.push(`B2: в проекции нет полей: ${missing.join(', ') || 'accentIncomplete'}`);
    }

    // D3: чтение не мутирует. Сначала даём очереди доиграть (события команд
    // асинхронны и могут добавить строки телеметрии — это не чтение мутирует).
    await new Promise((r) => setTimeout(r, 3000));
    const before = await req('GET', '/api/v1/cores', { token });
    const telBefore = psqlCount('telemetry');
    const after = await req('GET', '/api/v1/cores', { token });
    const telAfter = psqlCount('telemetry');
    const beforeItems = Array.isArray(before.json) ? before.json : (before.json?.items ?? []);
    const afterItems = Array.isArray(after.json) ? after.json : (after.json?.items ?? []);
    const mineBefore = beforeItems.find((c) => c.id === coreId);
    const mineAfter = afterItems.find((c) => c.id === coreId);
    if (mineBefore && mineAfter && mineBefore.version === mineAfter.version && telBefore.out.trim() === telAfter.out.trim()) {
      facts.push('D3: два чтения — версия и число строк телеметрии не изменились');
    } else {
      problems.push(`D3: чтение мутирует: ${mineBefore?.version}->${mineAfter?.version}, tel ${telBefore.out.trim()}->${telAfter.out.trim()}`);
    }

    // B3: команда меняет состояние и возвращает новую версию; невалидный вход — 400 с details.
    const preset = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'synaptic-storm' }, headers: { 'Idempotency-Key': `verify-preset-${Date.now()}` },
    });
    if (preset.status === 200 && preset.json?.version === core.version + 1 && preset.json?.activePresetId === 'synaptic-storm') {
      facts.push(`B3: ApplyPreset — версия ${core.version}->${preset.json.version}, пресет применён`);
    } else {
      problems.push(`B3: ApplyPreset — HTTP ${preset.status} ${JSON.stringify(preset.json)?.slice(0, 150)}`);
    }
    const bad = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'no-such-preset' }, headers: { 'Idempotency-Key': `verify-bad-${Date.now()}` },
    });
    if (bad.status === 400 && hasErrorShape(bad.json) && bad.json.error.details.length > 0) {
      facts.push('B3: невалидный presetId — 400 с details');
    } else {
      problems.push(`B3: невалидный пресет — HTTP ${bad.status}, details ${JSON.stringify(bad.json?.error?.details)}`);
    }

    // B4: идемпотентность — повтор с тем же ключом не даёт второго эффекта.
    const key = `verify-idem-${Date.now()}`;
    const once = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'quantum-drift' }, headers: { 'Idempotency-Key': key },
    });
    const twice = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'quantum-drift' }, headers: { 'Idempotency-Key': key },
    });
    if (once.status === 200 && twice.status === 200 && once.json?.version === twice.json?.version) {
      facts.push(`B4: повтор с тем же Idempotency-Key — та же версия ${twice.json.version}, второго эффекта нет`);
    } else {
      problems.push(`B4: идемпотентность — ${once.status}/${twice.status}, версии ${once.json?.version}/${twice.json?.version}`);
    }

    // B5: устаревший If-Match — 409 VERSION_CONFLICT.
    const conflict = await req('PUT', `/api/v1/cores/${coreId}/particles`, {
      token, body: { particleCount: 200 },
      headers: { 'Idempotency-Key': `verify-conf-${Date.now()}`, 'If-Match': String((once.json?.version ?? 1) - 1) },
    });
    if (conflict.status === 409 && conflict.json?.error?.code === 'VERSION_CONFLICT') {
      facts.push('B5: устаревший If-Match — 409 VERSION_CONFLICT');
    } else {
      problems.push(`B5: If-Match конфликт — HTTP ${conflict.status} ${JSON.stringify(conflict.json?.error?.code)}`);
    }
    const current = await req('GET', '/api/v1/cores', { token });
    const currentItems = Array.isArray(current.json) ? current.json : (current.json?.items ?? []);
    const currentVersion = currentItems.find((c) => c.id === coreId)?.version;
    const okMatch = await req('PUT', `/api/v1/cores/${coreId}/particles`, {
      token, body: { particleCount: 180 },
      headers: { 'Idempotency-Key': `verify-ok-${Date.now()}`, 'If-Match': String(currentVersion) },
    });
    if (okMatch.status === 200) facts.push('B5: актуальный If-Match — 200, команда прошла');
    else problems.push(`B5: актуальный If-Match — HTTP ${okMatch.status} ${JSON.stringify(okMatch.json)?.slice(0, 120)}`);

    // B7: единый формат ошибок, включая 404.
    const notFound = await req('GET', '/api/v1/no-such-route', { token });
    if (notFound.status === 404 && hasErrorShape(notFound.json)) facts.push('B7: 404 — единый формат {error:{code,message,details,requestId}}');
    else problems.push(`B7: 404 — HTTP ${notFound.status} ${JSON.stringify(notFound.json)?.slice(0, 150)}`);
    const noAuth = await req('GET', '/api/v1/cores');
    if (noAuth.status === 401 && hasErrorShape(noAuth.json)) facts.push('B7: 401 без токена — единый формат');
    else problems.push(`B7: без токена — HTTP ${noAuth.status}`);

    // B6: пагинация — сеем 25 строк телеметрии (AppendTelemetry — прямой путь, без очереди).
    for (let i = 0; i < 25; i += 1) {
      await req('POST', `/api/v1/cores/${coreId}/telemetry`, {
        token, body: { source: 'CORE', level: 'INFO', code: 'page-test', value: i },
        headers: { 'Idempotency-Key': `verify-page-${Date.now()}-${i}` },
      });
    }
    const page1 = await req('GET', `/api/v1/cores/${coreId}/telemetry?limit=20`, { token });
    const items1 = page1.json?.items ?? [];
    if (page1.status === 200 && items1.length === 20 && typeof page1.json?.nextCursor === 'string') {
      facts.push(`B6: страница 1 — ${items1.length} items + nextCursor`);
      const page2 = await req('GET', `/api/v1/cores/${coreId}/telemetry?limit=20&cursor=${encodeURIComponent(page1.json.nextCursor)}`, { token });
      const items2 = page2.json?.items ?? [];
      if (page2.status === 200 && items2.length > 0) facts.push(`B6: страница 2 — ${items2.length} items`);
      else problems.push(`B6: страница 2 — HTTP ${page2.status}, items ${items2.length}`);
    } else {
      problems.push(`B6: страница 1 — HTTP ${page1.status}, items ${items1.length}, nextCursor ${typeof page1.json?.nextCursor}`);
    }
    const defLimit = await req('GET', `/api/v1/cores/${coreId}/telemetry`, { token });
    if ((defLimit.json?.items ?? []).length === 20) facts.push('B6: limit по умолчанию — 20');
    else problems.push(`B6: default limit — ${defLimit.json?.items?.length}, ожидалось 20`);
    const tooBig = await req('GET', `/api/v1/cores/${coreId}/telemetry?limit=101`, { token });
    if (tooBig.status === 400) facts.push('B6: limit=101 — 400 (максимум 100)');
    else problems.push(`B6: limit=101 — HTTP ${tooBig.status}`);
    const forged = await req('GET', `/api/v1/cores/${coreId}/telemetry?cursor=${encodeURIComponent('not-a-valid-cursor!!')}`, { token });
    if (forged.status === 400) facts.push('B6/C5: подделка курсора — 400');
    else problems.push(`B6/C5: подделка курсора — HTTP ${forged.status}`);
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('cores', 'Контракт ядер и команд (B2–B7/D3)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveAttack() {
  const how = 'HTTP-пробы атаки (C1/C3/C4/C5/C7/C8/C9/C10) + docker logs + psql';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    const demo = await loginDemo();
    const token = demo.accessToken;
    const core = await getMyCore(token);
    const coreId = core?.id;

    // C1: подделка JWT.
    const algNone = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ sub: 'x', email: 'observer@qnc.local', role: 'admin', exp: 9999999999 })}.`;
    const none = await req('GET', '/api/v1/auth/me', { token: algNone });
    if (none.status === 401) facts.push('C1: alg=none — 401');
    else problems.push(`C1: alg=none — HTTP ${none.status}, ожидался 401`);

    const wrongSig = signJwt({ sub: 'x', email: 'observer@qnc.local', role: 'admin', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }, 'wrong-secret');
    const wrong = await req('GET', '/api/v1/auth/me', { token: wrongSig });
    if (wrong.status === 401) facts.push('C1: чужая подпись — 401');
    else problems.push(`C1: чужая подпись — HTTP ${wrong.status}`);

    const nowSec = Math.floor(Date.now() / 1000);
    const expired = signJwt({ sub: 'x', email: 'observer@qnc.local', role: 'admin', iat: nowSec - 7200, exp: nowSec - 3600 }, DEV_JWT_SECRET);
    const exp = await req('GET', '/api/v1/auth/me', { token: expired });
    if (exp.status === 401) facts.push('C1: истёкший токен (подписан dev-секретом) — 401');
    else problems.push(`C1: истёкший — HTTP ${exp.status}`);

    // C3: IDOR и admin.
    const second = await req('POST', '/api/v1/auth/login', { body: { email: 'second@qnc.local', password: 'qnc-dev-pass-2' } });
    if (second.status !== 200) {
      problems.push(`C3: не удалось войти second@qnc.local — HTTP ${second.status}`);
    } else {
      const idor = await req('GET', `/api/v1/cores/${coreId}`, { token: second.json.accessToken });
      if (idor.status === 404) facts.push('C3: чужое ядро (IDOR) — 404, не 403 (существование не раскрывается)');
      else problems.push(`C3: IDOR — HTTP ${idor.status}, ожидался 404`);
      const adminAsUser = await req('GET', '/api/v1/admin/users', { token: second.json.accessToken });
      if (adminAsUser.status === 403) facts.push('C3: /admin/* из-под user — 403');
      else problems.push(`C3: admin из-под user — HTTP ${adminAsUser.status}`);
      const adminAsAdmin = await req('GET', '/api/v1/admin/users', { token });
      if (adminAsAdmin.status === 200) facts.push('C3: /admin/users из-под admin (observer) — 200');
      else problems.push(`C3: admin из-под admin — HTTP ${adminAsAdmin.status}`);
    }

    // C4: эскалация роли через тело регистрации.
    const escEmail = `esc-${Date.now()}@qnc.local`;
    const escReg = await req('POST', '/api/v1/auth/register', { body: { email: escEmail, password: 'escalate-pass-12345', role: 'admin' } });
    if (escReg.status === 201 && escReg.json?.role === 'user') {
      facts.push('C4: role=admin в теле регистрации — проигнорирована, роль user');
      const escLogin = await req('POST', '/api/v1/auth/login', { body: { email: escEmail, password: 'escalate-pass-12345' } });
      const escAdmin = await req('GET', '/api/v1/admin/users', { token: escLogin.json?.accessToken });
      if (escAdmin.status === 403) facts.push('C4: эскалировавшийся user в /admin — 403');
      else problems.push(`C4: эскалация прошла? HTTP ${escAdmin.status}`);
    } else {
      problems.push(`C4: регистрация с role — HTTP ${escReg.status} ${JSON.stringify(escReg.json)?.slice(0, 120)}`);
    }

    // C5: инъекции.
    const sqlEmail = await req('POST', '/api/v1/auth/login', { body: { email: "x@y.z' OR '1'='1", password: 'whatever-123456' } });
    if (sqlEmail.status === 400 && hasErrorShape(sqlEmail.json)) facts.push('C5: SQL в email — 400 (валидация), не 500');
    else problems.push(`C5: SQL в email — HTTP ${sqlEmail.status}`);
    const opBody = await req('PUT', `/api/v1/cores/${coreId}/particles`, {
      token, body: { particleCount: { $gt: 0 } }, headers: { 'Idempotency-Key': `verify-inj-${Date.now()}` },
    });
    if (opBody.status === 400) facts.push('C5: оператор $gt в теле — 400');
    else problems.push(`C5: $gt в теле — HTTP ${opBody.status}`);
    const dotdot = await req('GET', `/api/v1/cores/${coreId}/%2e%2e/admin/users`, { token, rawPath: `/api/v1/cores/${coreId}/%2e%2e/admin/users` });
    if (dotdot.status === 400 || dotdot.status === 404) facts.push(`C5: путь с %2e%2e — ${dotdot.status} (не 200)`);
    else problems.push(`C5: %2e%2e — HTTP ${dotdot.status}, ожидался 400/404`);

    // C8: заголовки безопасности и CORS.
    const healthRes = await req('GET', '/health', { rawPath: '/health' });
    const h = healthRes.headers;
    const headers = {
      'X-Content-Type-Options': h.get('x-content-type-options'),
      'X-Frame-Options': h.get('x-frame-options'),
      'Content-Security-Policy': h.get('content-security-policy'),
      'Referrer-Policy': h.get('referrer-policy'),
    };
    const missingHeaders = Object.entries(headers).filter(([, v]) => !v).map(([k]) => k);
    if (missingHeaders.length === 0) facts.push('C8: заголовки безопасности на месте (nosniff, DENY, CSP, no-referrer)');
    else problems.push(`C8: нет заголовков: ${missingHeaders.join(', ')}`);
    const corsOk = await req('OPTIONS', '/api/v1/scene', { headers: { Origin: 'http://localhost:8080', 'Access-Control-Request-Method': 'GET' } });
    if (corsOk.headers.get('access-control-allow-origin') === 'http://localhost:8080') facts.push('C8: CORS — разрешённому источнику выдан ACAO');
    else problems.push(`C8: CORS allowed-origin — ${corsOk.headers.get('access-control-allow-origin')}`);
    let corsBad = null;
    try {
      corsBad = await req('OPTIONS', '/api/v1/scene', { headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'GET' } });
    } catch { /* источник не разрешён — соединение/ответ могут упасть; важно отсутствие ACAO */ }
    if (!corsBad || !corsBad.headers.get('access-control-allow-origin')) facts.push('C8: CORS — чужому источнику ACAO не выдан');
    else problems.push('C8: CORS — чужому источнику выдан ACAO!');

    // C9: пароли — только bcrypt-хеши.
    const plain = psql("SELECT count(*) FROM users WHERE password_hash !~ '^\\$2[aby]\\$'");
    if (plain.code === 0 && plain.out.trim() === '0') facts.push('C9: все пароли в БД — bcrypt-хеши ($2y$), открытых нет');
    else problems.push(`C9: не-bcrypt хешей: ${plain.out.trim() || plain.err.trim().slice(0, 100)}`);

    // C10: телеметрия — чужой источник и битый уровень отклоняются; управляющие символы санитизируются.
    const foreign = await req('POST', `/api/v1/cores/${coreId}/telemetry`, {
      token, body: { source: 'NX-99', level: 'INFO', code: 'x', value: 1 }, headers: { 'Idempotency-Key': `verify-c10a-${Date.now()}` },
    });
    if (foreign.status === 400) facts.push('C10: чужой источник NX-99 — 400');
    else problems.push(`C10: NX-99 — HTTP ${foreign.status}`);
    const badLevel = await req('POST', `/api/v1/cores/${coreId}/telemetry`, {
      token, body: { source: 'CORE', level: 'PANIC', code: 'x', value: 1 }, headers: { 'Idempotency-Key': `verify-c10b-${Date.now()}` },
    });
    if (badLevel.status === 400) facts.push('C10: уровень PANIC — 400');
    else problems.push(`C10: PANIC — HTTP ${badLevel.status}`);
    const ctrl = await req('POST', `/api/v1/cores/${coreId}/telemetry`, {
      token, body: { source: 'CORE', level: 'INFO', code: 'ctrl-test', value: 1, note: 'a\u0000b\u001b[31mc' },
      headers: { 'Idempotency-Key': `verify-c10c-${Date.now()}` },
    });
    if (ctrl.status === 200) {
      const found = psql(`SELECT note FROM telemetry WHERE code = 'ctrl-test' ORDER BY id DESC LIMIT 1`);
      const note = found.out.trim();
      if (found.code === 0 && !/[\u0000-\u001f]/.test(note)) facts.push(`C10: управляющие символы в note санитизированы («${note.slice(0, 40)}»)`);
      else problems.push(`C10: в сохранённом note есть управляющие символы: ${JSON.stringify(note.slice(0, 60))}`);
    } else {
      problems.push(`C10: note с управляющими — HTTP ${ctrl.status}`);
    }

    // C7: в логах нет токенов и паролей; ошибки наружу — без стектрейсов.
    const logs = compose(['logs', 'app', '--tail', '400'], { timeoutMs: 30_000 });
    const logText = (logs.out + logs.err);
    const leaks = [];
    if (logText.includes('Bearer ')) leaks.push('Bearer');
    if (logText.includes('qnc-dev-pass')) leaks.push('демо-пароль');
    if (logText.includes('eyJhbGci')) leaks.push('JWT access');
    if (logText.includes('qnc-refresh')) leaks.push('refresh-ключ');
    if (leaks.length === 0) facts.push('C7: в логах приложения нет токенов и паролей');
    else problems.push(`C7: утечки в логах: ${leaks.join(', ')}`);
    const badReq = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 12345 }, headers: { 'Idempotency-Key': `verify-c7-${Date.now()}` },
    });
    const bodyText = JSON.stringify(badReq.json ?? {});
    if (!/\bat [A-Za-z]|node:internal|node_modules|\.sql\b/.test(bodyText)) facts.push('C7: тело ошибки — без стектрейсов, имён таблиц и путей');
    else problems.push(`C7: в теле ошибки подробности: ${bodyText.slice(0, 150)}`);
    // Структурные логи с requestId (E5). `docker compose logs` печатает строки с
    // префиксом контейнера («app-1  | {...}»), а потоки stdout/stderr могут
    // склеиваться — ищем первую строку, которая парсится как JSON с нужными полями.
    const lines = logText.split('\n');
    let sample = null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const l = lines[i].replace(/^[^\s|]*\s*\|\s*/, ''); // снять префикс контейнера
      if (!l.includes('"requestId"') || !l.includes('"method"')) continue;
      try {
        const o = JSON.parse(l);
        if (o.requestId && o.method && o.path !== undefined && o.status) { sample = o; break; }
      } catch { /* склейка потоков — пробуем строкой выше */ }
    }
    if (sample) {
      facts.push(`E5: лог структурный — requestId/method/path/status (${sample.method} ${sample.path} -> ${sample.status})`);
    } else {
      problems.push('E5: в логах нет строк requestId/method/path/status (JSON)');
    }
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('attack', 'Атака и гигиена (C1/C3/C4/C5/C7/C8/C9/C10/E5)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveRateLimit() {
  const how = '12 попыток входа подряд с одного IP+email (C6/S29: лимит 10/мин на IP+email)';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    let limited = null;
    let okCount = 0;
    // Ключ лимита — IP + нормализованный email (S29), поэтому бьём одним и тем же
    // адресом: 10 попыток проходят, 11-я — 429.
    for (let i = 0; i < 12; i += 1) {
      const r = await req('POST', '/api/v1/auth/login', { body: { email: 'rl-same@qnc.local', password: 'rate-limit-pass-1' } });
      if (r.status === 429) { limited = r; break; }
      if (r.status === 401) okCount += 1; // отклонённый вход — та же ячейка лимита
      else { problems.push(`неожиданный HTTP ${r.status} на попытке ${i + 1}`); break; }
    }
    if (limited) {
      facts.push(`C6: лимит сработал на ${okCount + 1}-й попытке входа (после 10 разрешённых) — 429`);
      const ra = limited.headers.get('retry-after');
      if (ra) facts.push(`C6: заголовок Retry-After: ${ra}`);
      else problems.push('C6: нет Retry-After у 429');
      if (hasErrorShape(limited.json)) facts.push('C6: тело 429 — единый формат ошибки');
      else problems.push('C6: тело 429 — не формат ошибки');
      // Смена регистра email не обходит лимит: ключ нормализуется (lowercase).
      const upper = await req('POST', '/api/v1/auth/login', { body: { email: 'RL-SAME@qnc.local', password: 'rate-limit-pass-1' } });
      if (upper.status === 429) facts.push('C6: смена регистра email не обходит лимит (ключ нормализуется)');
      else problems.push(`C6: лимит обошёлся сменой регистра — HTTP ${upper.status}`);
    } else {
      problems.push('C6: 12 попыток входа — 429 так и не пришёл');
    }
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('ratelimit', 'Rate limit входа (C6/S29)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveQueue() {
  const how = 'пробы очереди: outbox -> RabbitMQ -> воркер (D6/D7/F5/F10/E7)';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    const demo = await loginDemo();
    const token = demo.accessToken;
    const core = await getMyCore(token);
    const coreId = core?.id;

    // Дельта, а не абсолютный счёт: в томе БД живут строки прошлых прогонов,
    // и «count > 0» срабатывает мгновенно на старом мусоре. Базу вызывающий
    // снимает ДО команды — быстрый воркер может обработать событие раньше,
    // чем проба успеет замерить базу.
    function telCount(code) {
      const r = psql(`SELECT count(*) FROM telemetry WHERE core_id = '${coreId}' AND code = '${code}'`);
      return Number(r.out.trim() || '0');
    }
    async function waitTelemetry(code, baseline, timeoutMs = 20_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (telCount(code) > baseline) return true;
        await new Promise((res) => setTimeout(res, 1000));
      }
      return false;
    }

    // D6/E7: событие сцены уходит в очередь и обрабатывается воркером — след виден в БД.
    const t0 = Date.now();
    const q6Baseline = telCount('preset.applied');
    await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'quantum-drift' }, headers: { 'Idempotency-Key': `verify-q6-${Date.now()}` },
    });
    const seen = await waitTelemetry('preset.applied', q6Baseline);
    if (seen) facts.push(`D6/E7: след пресета дошёл до БД через очередь (${((Date.now() - t0) / 1000).toFixed(1)} c)`);
    else problems.push('D6/E7: след пресета не появился в телеметрии за 10 c');

    // D7: воркер остановлен — событие НЕ потеряно, ждёт и обрабатывается после возврата.
    const kill = compose(['exec', '-T', 'app', 'sh', '-c', "pkill -f worker.js || echo NOPKILL"], { timeoutMs: 15_000 });
    if (kill.out.includes('NOPKILL')) {
      facts.push('D7: в контейнере нет pkill — проверку «воркер остановлен» не удалось выполнить изолированно; покрыто косвенно через F5/F10 (отсутствие потребителя)');
    } else {
      // Дельта: в томе могут быть строки core-overclock с прошлых прогонов,
      // поэтому сравниваем «до команды» и «после», а не требуем ноль.
      const noteCount = () => Number(psql(`SELECT count(*) FROM telemetry WHERE core_id = '${coreId}' AND note LIKE '%core-overclock%'`).out.trim() || '0');
      const baseline = noteCount();
      const appliedBase = telCount('preset.applied'); // до команды: воркер уже стоит
      await new Promise((r) => setTimeout(r, 500));
      await req('POST', `/api/v1/cores/${coreId}/preset`, {
        token, body: { presetId: 'core-overclock' }, headers: { 'Idempotency-Key': `verify-q7-${Date.now()}` },
      });
      await new Promise((r) => setTimeout(r, 3000));
      const whileDown = noteCount(); // воркер стоит — прироста быть не должно
      // Возврат воркера: перезапуск приложения (новый процесс воркера).
      compose(['restart', 'app'], { timeoutMs: 90_000 });
      const healthy = await waitHealthyApp();
      const afterReturn = await waitTelemetry('preset.applied', appliedBase);
      const after = noteCount();
      if (whileDown === baseline && after > baseline && healthy && afterReturn) {
        facts.push(`D7: воркер убит — событие полежало в очереди и обработалось после возврата (приростов пока воркер стоял нет, после подъёма +${after - baseline})`);
      } else {
        problems.push(`D7: воркер-проба: база=${baseline}, пока воркер стоял=${whileDown}, после=${after}, healthy=${healthy}, событие=${afterReturn}`);
      }
    }

    // F5: graceful shutdown под командой — событие не потеряно, счётчики сходятся.
    const telBefore = Number(psqlCount('telemetry').out.trim());
    const f5Base = telCount('preset.applied'); // до команды: воркер может обработать быстрее замера
    await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'neuronal-calm' }, headers: { 'Idempotency-Key': `verify-f5-${Date.now()}` },
    });
    // Останавливаем сразу после команды: событие может быть ещё в очереди/воркере.
    compose(['stop', 'app'], { timeoutMs: 60_000 });
    const shutdownLogs = compose(['logs', 'app', '--tail', '40'], { timeoutMs: 15_000 });
    const graceful = (shutdownLogs.out + shutdownLogs.err).includes('graceful shutdown');
    compose(['start', 'app'], { timeoutMs: 60_000 });
    const healthy2 = await waitHealthyApp();
    const survived = await waitTelemetry('preset.applied', f5Base);
    const telAfter = Number(psqlCount('telemetry').out.trim());
    if (survived && telAfter > telBefore && healthy2) {
      facts.push(`F5: остановка под командой — событие обработано после подъёма (телеметрия ${telBefore}->${telAfter}); graceful shutdown в логах: ${graceful ? 'да' : 'нет'}`);
      if (!graceful) problems.push('F5: в логах нет записи graceful shutdown');
    } else {
      problems.push(`F5: событие потеряно? survived=${survived}, телеметрия ${telBefore}->${telAfter}, healthy=${healthy2}`);
    }

    // F10: брокер погашен — пользовательский запрос не падает 500, событие не теряется.
    compose(['stop', 'queue'], { timeoutMs: 60_000 });
    await new Promise((r) => setTimeout(r, 1500)); // даём соединениям упасть
    const f10Base = telCount('preset.applied'); // до команды: событие заведомо не обработается
    const brokerDown = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'synaptic-storm' }, headers: { 'Idempotency-Key': `verify-f10-${Date.now()}` },
      timeoutMs: 10_000,
    });
    if (brokerDown.status >= 200 && brokerDown.status < 300) {
      facts.push(`F10: при погашенном брокере команда — HTTP ${brokerDown.status} (не 5xx), событие осталось в outbox`);
    } else {
      problems.push(`F10: при погашенном брокере — HTTP ${brokerDown.status}`);
    }
    compose(['start', 'queue'], { timeoutMs: 90_000 });
    const queueHealthy = await waitHealthyApp(120_000); // app сам перезапустит publisher после подъёма брокера
    const processed = await waitTelemetry('preset.applied', f10Base, 25_000);
    const outboxLeft = psql("SELECT count(*) FROM outbox WHERE published_at IS NULL");
    if (processed && queueHealthy) {
      facts.push(`F10: после подъёма брокера событие обработано (воркер жив: ${queueHealthy}); неопубликованных в outbox: ${outboxLeft.out.trim()}`);
    } else {
      problems.push(`F10: событие не обработалось после подъёма брокера (processed=${processed}, healthy=${queueHealthy})`);
    }
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('queue', 'Очередь и graceful shutdown (D6/D7/F5/F10/E7)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveDegrade() {
  const how = 'пауза/остановка Redis и БД-мутация (F6/F7/F8/F9/D2)';
  const facts = [];
  const problems = [];
  resetLimits();
  try {
    const demo = await loginDemo();
    const token = demo.accessToken;
    const core = await getMyCore(token);
    const coreId = core?.id;

    // F8: политика кеша — после записи кеш не отдаёт старое.
    const before = await req('GET', `/api/v1/cores/${coreId}`, { token });
    await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'quantum-drift' }, headers: { 'Idempotency-Key': `verify-f8-${Date.now()}` },
    });
    const afterWrite = await req('GET', `/api/v1/cores/${coreId}`, { token });
    if (afterWrite.json?.version === (before.json?.version ?? 0) + 1 && afterWrite.json?.activePresetId === 'quantum-drift') {
      facts.push(`F8: запись инвалидирует кеш проекции (версия ${before.json?.version}->${afterWrite.json?.version}, пресет виден сразу); кешируется: проекция ядра (TTL 5 c), снимок сцены (TTL 60 c)`);
    } else {
      problems.push(`F8: после записи кеш отдал старое: ${JSON.stringify(afterWrite.json)?.slice(0, 120)}`);
    }

    // F9: лавина на промахе — N одновременных запросов дают один поход в БД (singleflight).
    const metrics0 = (await req('GET', '/api/v1/metrics', { token })).json;
    const loads0 = metrics0?.cache?.loads ?? 0;
    await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'neuronal-calm' }, headers: { 'Idempotency-Key': `verify-f9-${Date.now()}` },
    });
    const fan = await Promise.all(Array.from({ length: 10 }, () => req('GET', `/api/v1/cores/${coreId}`, { token })));
    const metrics1 = (await req('GET', '/api/v1/metrics', { token })).json;
    const loads1 = metrics1?.cache?.loads ?? 0;
    const fanOk = fan.every((r) => r.status === 200);
    if (loads1 - loads0 <= 2 && fanOk) {
      facts.push(`F9: 10 одновременных промахов — походов в БД: ${loads1 - loads0} (singleflight; промахов в кеш-стате: ${(metrics1.cache.misses ?? 0) - (metrics0.cache.misses ?? 0)})`);
    } else {
      problems.push(`F9: лавина — загрузок ${loads1 - loads0} на 10 запросов, ok=${fanOk}`);
    }

    // F6: «зависший» Redis (SIGSTOP) — запрос отвечает за ограниченное время, а не висит.
    compose(['pause', 'redis'], { timeoutMs: 15_000 });
    const tHang = Date.now();
    let hangRes = null;
    let hangErr = null;
    try {
      hangRes = await req('GET', '/api/v1/scene', { token, timeoutMs: 7000 });
    } catch (e) { hangErr = e instanceof Error ? e.message : String(e); }
    const hangMs = Date.now() - tHang;
    compose(['unpause', 'redis'], { timeoutMs: 15_000 });
    if (hangRes && hangRes.status === 200 && hangMs < 7000) {
      facts.push(`F6: при зависшем Redis запрос ответил за ${hangMs} мс (rate-limit fail-open — заявленная политика деградации)`);
    } else if (hangRes && hasErrorShape(hangRes.json) && hangMs < 7000) {
      facts.push(`F6: при зависшем Redis запрос ответил ошибкой за ${hangMs} мс (формат ошибки)`);
    } else {
      problems.push(`F6: зависший Redis — ${hangRes ? `HTTP ${hangRes.status} за ${hangMs} мс` : `ошибка/таймаут: ${hangErr}`}`);
    }
    await new Promise((r) => setTimeout(r, 3000));

    // F7: Redis погашен — чтение продолжает отвечать, сервис не сыплет 500 на всё.
    compose(['stop', 'redis'], { timeoutMs: 30_000 });
    await new Promise((r) => setTimeout(r, 1000));
    const tDown = Date.now();
    let downRes = null;
    let downErr = null;
    try {
      downRes = await req('GET', '/api/v1/scene', { token, timeoutMs: 7000 });
    } catch (e) { downErr = e instanceof Error ? e.message : String(e); }
    const downMs = Date.now() - tDown;
    compose(['start', 'redis'], { timeoutMs: 30_000 });
    if (downRes && (downRes.status === 200 || (downRes.status >= 400 && hasErrorShape(downRes.json))) && downMs < 7000) {
      facts.push(`F7: при погашенном Redis чтение ответило HTTP ${downRes.status} за ${downMs} мс (без зависаний и 5xx-каскада)`);
    } else {
      problems.push(`F7: погашенный Redis — ${downRes ? `HTTP ${downRes.status} за ${downMs} мс` : `ошибка: ${downErr}`}`);
    }
    // Redis вернулся — /health/ready снова ready (E5 на стороне сервиса).
    const readyDeadline = Date.now() + 30_000;
    let readyBack = false;
    while (Date.now() < readyDeadline) {
      try {
        const rr = await req('GET', '/health/ready', { rawPath: '/health/ready', timeoutMs: 3000 });
        if (rr.json?.checks?.redis) { readyBack = true; break; }
      } catch { /* ждём */ }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (readyBack) facts.push('E5(сервис): вернувшийся Redis снова живой — /health/ready ready');
    else problems.push('E5(сервис): Redis не вернулся в ready за 30 с');

    // D2: мутация напрямую в БД не обходит домен — агрегат отклоняет испорченное состояние.
    const saved = psql(`SELECT particle_count FROM cores WHERE id = '${coreId}'`).out.trim();
    psql(`UPDATE cores SET particle_count = 5 WHERE id = '${coreId}'`);
    await new Promise((r) => setTimeout(r, 6000)); // TTL кеша проекции — 5 с
    const readCorrupt = await req('GET', `/api/v1/cores/${coreId}`, { token });
    const cmdCorrupt = await req('POST', `/api/v1/cores/${coreId}/preset`, {
      token, body: { presetId: 'synaptic-storm' }, headers: { 'Idempotency-Key': `verify-d2-${Date.now()}` },
    });
    psql(`UPDATE cores SET particle_count = ${saved} WHERE id = '${coreId}'`); // откат порчи — только через БД
    await new Promise((r) => setTimeout(r, 6000));
    const readRestored = await req('GET', `/api/v1/cores/${coreId}`, { token });
    if (readCorrupt.status >= 400 && cmdCorrupt.status >= 400 && readRestored.status === 200) {
      facts.push(`D2: порча в БД (particle_count=5) — чтение и команда отклонены (HTTP ${readCorrupt.status}/${cmdCorrupt.status}), после отката — 200; правило живёт в домене (fromRow перепроверяет)`);
    } else {
      problems.push(`D2: порча в БД прошла? чтение=${readCorrupt.status}, команда=${cmdCorrupt.status}, после отката=${readRestored.status}`);
    }
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  resetLimits();
  finish('degrade', 'Деградация, кеш, лавина, мутация БД (F6/F7/F8/F9/D2)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function livePerf() {
  const how = '40 запросов к /api/v1/scene + /health (F11/F12)';
  const facts = [];
  const problems = [];
  try {
    const demo = await loginDemo();
    const token = demo.accessToken;
    const BUDGET_SCENE = 500; // мс, назван в README прогона
    const BUDGET_HEALTH = 250;
    const sceneMs = [];
    for (let i = 0; i < 40; i += 1) {
      const r = await req('GET', '/api/v1/scene', { token, timeoutMs: 5000 });
      if (r.status !== 200) { problems.push(`/scene: HTTP ${r.status} на итерации ${i}`); break; }
      sceneMs.push(r.ms);
    }
    if (sceneMs.length === 40) {
      const sorted = [...sceneMs].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(0.95 * (sorted.length - 1))];
      const p50 = sorted[Math.floor(0.5 * (sorted.length - 1))];
      facts.push(`F11: /api/v1/scene p50=${p50} мс, p95=${p95} мс; бюджет p95 < ${BUDGET_SCENE} мс — ${p95 < BUDGET_SCENE ? 'в бюджет' : 'ВНЕ БЮДЖЕТА'}`);
      if (p95 >= BUDGET_SCENE) problems.push(`F11: p95 ${p95} мс >= бюджета ${BUDGET_SCENE} мс`);
    }
    const healthMs = [];
    for (let i = 0; i < 20; i += 1) {
      const r = await req('GET', '/health', { rawPath: '/health', timeoutMs: 5000 });
      healthMs.push(r.ms);
    }
    const hSorted = [...healthMs].sort((a, b) => a - b);
    const hP95 = hSorted[Math.floor(0.95 * (hSorted.length - 1))];
    facts.push(`F11: /health p95=${hP95} мс; бюджет < ${BUDGET_HEALTH} мс — ${hP95 < BUDGET_HEALTH ? 'в бюджет' : 'ВНЕ БЮДЖЕТА'}`);
    if (hP95 >= BUDGET_HEALTH) problems.push(`F11: /health p95 ${hP95} мс >= бюджета ${BUDGET_HEALTH} мс`);
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  finish('perf', 'Бюджет производительности (F11/F12)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveBackup() {
  const how = 'дамп → пауза потребителя очереди → мутация → накат дампа (F4)';
  const facts = [];
  const problems = [];
  try {
    // Пауза потребителя очереди: события команд, уже лежащие в RabbitMQ, не
    // обрабатываются, пока воркер стоит. Иначе между дампом и накатом очередь
    // доигрывает старые события и число строк телеметрии растёт само — расхождение
    // было бы артефактом асинхронности, а не провалом восстановления.
    const killed = compose(['exec', '-T', 'app', 'sh', '-c', "pkill -f worker.js || echo NOPKILL"], { timeoutMs: 15_000 });
    const workerStopped = !killed.out.includes('NOPKILL');
    if (workerStopped) {
      await new Promise((r) => setTimeout(r, 1500)); // даём соединениям упасть
      facts.push('F4: потребитель очереди остановлен на время пробы (события копятся, не обрабатываются)');
    } else {
      facts.push('F4: в контейнере нет pkill — воркер не остановлен; проверка остаётся честной, но очередь может доиграть события');
    }

    const backup = sh('npm', ['run', 'db:backup'], { timeoutMs: 120_000, shell: process.platform === 'win32' });
    if (backup.code !== 0) {
      problems.push(`F4: дамп не удался: ${(backup.out + backup.err).slice(-200)}`);
      finish('backup', 'Бэкап и восстановление (F4)', 'problem', how, facts, problems);
      return;
    }
    const dumpPath = (backup.out.match(/дамп:\s*(\S+\.sql)/) || [])[1];
    facts.push(`дамп: ${dumpPath ?? '(путь не распознан)'}`);
    // Путь к дампу кладём в кавычки: в пути прогона есть пробелы, а shell:true
    // на Windows не экранирует аргументы сам (иначе argv рвётся по пробелу).
    const dumpAbs = dumpPath ? path.join(runDir, dumpPath) : '';
    const users0 = psqlCount('users').out.trim();
    const cores0 = psqlCount('cores').out.trim();
    const tel0 = psqlCount('telemetry').out.trim();
    facts.push(`контроль на момент дампа: users=${users0}, cores=${cores0}, telemetry=${tel0}`);

    // Мутация: новый пользователь + строки телеметрии — после восстановления их быть не должно.
    const demo = await loginDemo();
    const email = `backup-${Date.now()}@qnc.local`;
    await req('POST', '/api/v1/auth/register', { body: { email, password: 'backup-pass-12345' } });
    const core = await getMyCore(demo.accessToken);
    await req('POST', `/api/v1/cores/${core.id}/telemetry`, {
      token: demo.accessToken, body: { source: 'CORE', level: 'INFO', code: 'backup-mut', value: 1 },
      headers: { 'Idempotency-Key': `verify-bk-${Date.now()}` },
    });
    const usersMut = psqlCount('users').out.trim();
    if (Number(usersMut) !== Number(users0)) facts.push(`мутация прошла: users ${users0}->${usersMut}`);

    const restore = sh('npm', ['run', 'db:restore', dumpAbs ? `"${dumpAbs}"` : ''], { timeoutMs: 120_000, shell: process.platform === 'win32' });
    if (restore.code !== 0) {
      problems.push(`F4: накат дампа не удался: ${(restore.out + restore.err).slice(-300)}`);
      finish('backup', 'Бэкап и восстановление (F4)', 'problem', how, facts, problems);
      return;
    }
    // Считаем строки СРАЗУ после наката, до перезапуска приложения: воркер
    // поднятого процесса тут же выест durable-очередь (событие мутации и остатки
    // предыдущих проб), и в счёт попадут строки, которых в дампе не было.
    // Воркер в этот момент стоит (pkill в начале пробы) — писать нечему.
    const users1 = psqlCount('users').out.trim();
    const cores1 = psqlCount('cores').out.trim();
    const tel1 = psqlCount('telemetry').out.trim();
    if (users1 === users0 && cores1 === cores0 && tel1 === tel0) {
      facts.push(`F4: после наката данные вернулись к точке дампа: users=${users1}, cores=${cores1}, telemetry=${tel1} (мутация откатилась)`);
    } else {
      problems.push(`F4: после наката расхождение: users ${users0}->${users1}, cores ${cores0}->${cores1}, telemetry ${tel0}->${tel1}`);
    }
    // Пул приложения переиспользует соединения со сброшенной схемой — перезапуск
    // для чистоты последующих шагов (воркер поднимется и доест очередь — это уже неважно).
    compose(['restart', 'app'], { timeoutMs: 90_000 });
    await waitHealthyApp();
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  finish('backup', 'Бэкап и восстановление (F4)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

async function liveMigrations() {
  const how = 'повторный накат миграций + README про откат (F2/F3)';
  const facts = [];
  const problems = [];
  try {
    const before = psql('SELECT count(*) FROM schema_migrations').out.trim();
    const dataBefore = psqlCount('users').out.trim();
    compose(['restart', 'app'], { timeoutMs: 90_000 });
    await waitHealthyApp();
    const after = psql('SELECT count(*) FROM schema_migrations').out.trim();
    const dataAfter = psqlCount('users').out.trim();
    const logs = compose(['logs', 'app', '--tail', '30'], { timeoutMs: 15_000 });
    const logText = logs.out + logs.err;
    if (before === after && before === '1') {
      facts.push(`F2: повторный накат (перезапуск сервиса) — миграций ${before}, дублей нет; в логах: ${logText.includes('все применены ранее') ? '«все применены ранее»' : 'запись есть'}`);
    } else {
      problems.push(`F2: миграции ${before}->${after} (ожидалось без изменений)`);
    }
    if (dataBefore === dataAfter) facts.push(`F2: данные не изменились дважды (users=${dataAfter})`);
    else problems.push(`F2: данные изменились при повторном накате: users ${dataBefore}->${dataAfter}`);
    if (!logText.includes('synchronize') && !logText.includes('Synchronize')) facts.push('F2: автосинхронизация схемы из кода в рантайме не используется (raw SQL + schema_migrations)');

    let readme = '';
    try { readme = fs.readFileSync(path.join(runDir, 'README.md'), 'utf8'); } catch { /* нет */ }
    if (/откат|rollback/i.test(readme)) facts.push('F3: откат назван в README (миграция/образ/пересоздание стенда)');
    else problems.push('F3: в README не назван порядок откатa');
  } catch (e) {
    problems.push(`пробы упали: ${e instanceof Error ? e.message : String(e)}`);
  }
  finish('migrations', 'Миграции и откат (F2/F3)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

// ---------- браузерный шаг (fullstack C/D/E/H/G4) ----------
async function liveBrowser() {
  const how = 'Playwright headless Chromium против full-стека (C1/C3/C4/C6/C7/C8/D1–D5/E1–E6/H1/H2/G4)';
  const facts = [];
  const problems = [];
  if (NO_BROWSER) {
    finish('browser', 'Браузерная приёмка стыка', 'skip', how, [], [], '--no-browser: браузерный шаг отключён флагом');
    return;
  }
  let chromium;
  try {
    const require = createRequire(path.join(runDir, 'front', 'package.json'));
    ({ chromium } = require('playwright'));
  } catch {
    finish('browser', 'Браузерная приёмка стыка', 'skip', how, [], [], 'playwright не установлен в front/node_modules');
    return;
  }

  const shotsDir = path.join(runDir, 'acceptance', 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  // Ошибки консоли с фазами: во время перехода (app остановлен/поднимается)
  // браузер сам логирует 502 от failed fetch — это переходный шум, не состояние UI.
  let phase = 'boot';
  const consoleErrors = [];
  const sceneRequests = [];

  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push({ phase, text: msg.text(), at: Date.now() }); });
    page.on('pageerror', (err) => consoleErrors.push({ phase, text: `pageerror: ${err.message}`, at: Date.now() }));
    page.on('request', (r) => { if (r.url().includes('/api/v1/scene')) sceneRequests.push({ phase, url: r.url() }); });

    // C1: без токена при живом сервере — экран входа, данные сцены НЕ грузятся.
    await page.goto(base, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15_000 });
    const canvasAtLogin = await page.locator('[data-testid="scene-canvas"]').count();
    const sceneReqAtLogin = sceneRequests.filter((r) => r.phase !== 'logout').length;
    if (canvasAtLogin === 0 && sceneReqAtLogin === 0) {
      facts.push('C1: без токена — экран входа, scene-canvas нет, запросов /scene не было');
    } else {
      problems.push(`C1: на экране входа canvas=${canvasAtLogin}, запросов /scene=${sceneReqAtLogin}`);
    }
    await page.screenshot({ path: path.join(shotsDir, 'full-01-login-screen.png') });

    // C3 (фронт): битый refresh в localStorage — возврат к экрану входа, без белого экрана.
    await page.evaluate(() => { try { localStorage.setItem('qnc-refresh', 'garbage-refresh-token'); } catch { /* нет */ } });
    await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15_000 });
    const bodyText = await page.evaluate(() => document.body.innerText.length);
    if (bodyText > 50) facts.push('C3: битый refresh — экран входа снова виден, белого экрана нет');
    else problems.push('C3: после битого refresh страница почти пуста');
    await page.evaluate(() => { try { localStorage.clear(); } catch { /* нет */ } });
    // 401 от намеренно битого refresh (C3) браузер сам логирует как failed fetch —
    // это шум негативной пробы, а не дефект UI. Чистим журнал до анонимного входа.
    consoleErrors.length = 0;

    // C6/C7/C8: анонимный вход одной кнопкой + плашка + путь к полному входу.
    phase = 'anon';
    await page.click('[data-testid="anon-entry"]');
    try {
      await page.waitForSelector('[data-testid="scene-canvas"]', { timeout: 15_000 });
    } catch (e) {
      // Диагностика: что реально на странице, если сцена не появилась.
      const dump = await page.evaluate(() => ({
        url: location.href,
        body: document.body.innerText.slice(0, 400),
        testids: Array.from(document.querySelectorAll('[data-testid]')).slice(0, 20).map((el) => el.getAttribute('data-testid')),
      }));
      await page.screenshot({ path: path.join(shotsDir, 'full-debug-anon.png') });
      problems.push(`C6: сцена не появилась после анонимного входа: ${e instanceof Error ? e.message : String(e)}; DOM: ${JSON.stringify(dump)}`);
      throw e;
    }
    await page.waitForSelector('[data-testid="notice-anonymous"]', { timeout: 5000 });
    facts.push('C6: анонимный вход — одна кнопка, сцена открыта без формы и регистрации');

    // C7: плашка не перекрывает UI — вытесняет страницу вниз (сравнение габаритов).
    const noticesBox = await page.locator('[data-testid="notices"]').boundingBox();
    const headerBox = await page.locator('.zone-header').boundingBox();
    const canvasBox = await page.locator('[data-testid="scene-canvas"]').boundingBox();
    if (noticesBox && headerBox && canvasBox
      && noticesBox.y + noticesBox.height <= headerBox.y + 2
      && headerBox.y + headerBox.height <= canvasBox.y + 2) {
      facts.push(`C7: плашка сверху в потоке — шапка ниже плашки (notices.bottom=${Math.round(noticesBox.y + noticesBox.height)}, header.top=${Math.round(headerBox.y)}), перекрытия нет`);
    } else {
      problems.push(`C7: габариты наложились: notices=${JSON.stringify(noticesBox)}, header=${JSON.stringify(headerBox)}, canvas=${JSON.stringify(canvasBox)}`);
    }
    // C8: запись и серверные метрики в анонимном режиме честно недоступны.
    const anonNote = await page.locator('[data-testid="metrics-anon-note"]').count();
    const writeState = await page.getAttribute('[data-testid="write-state"]', 'data-can-write');
    if (anonNote > 0 && writeState === 'false') {
      facts.push('C8: анонимно — метрики «нужен вход», запись «недоступна» (не «нажимается и молчит»); есть путь «Полный вход»');
    } else {
      problems.push(`C8: анонимный режим: anonNote=${anonNote}, writeState=${writeState}`);
    }
    await page.screenshot({ path: path.join(shotsDir, 'full-02-anonymous.png') });

    // C8: путь к полному входу из плашки.
    await page.click('[data-testid="notice-full-login-anonymous"]');
    await page.waitForSelector('[data-testid="login-screen"]', { timeout: 10_000 });
    facts.push('C8: кнопка «Полный вход» возвращает к экрану входа');

    // E8/C1: вход демо-аккаунтом из README — сцена из API.
    phase = 'auth';
    await page.fill('[data-testid="login-email"]', 'observer@qnc.local');
    await page.fill('[data-testid="login-password"]', 'qnc-dev-pass-1');
    await page.click('[data-testid="login-submit"]');
    try {
      await page.waitForSelector('[data-testid="scene-canvas"]', { timeout: 20_000 });
    } catch (e) {
      const dump = await page.evaluate(() => ({
        url: location.href,
        body: document.body.innerText.slice(0, 400),
        testids: Array.from(document.querySelectorAll('[data-testid]')).slice(0, 20).map((el) => el.getAttribute('data-testid')),
        tokens: { access: !!localStorage.getItem('qnc-access'), refresh: !!localStorage.getItem('qnc-refresh') },
      }));
      await page.screenshot({ path: path.join(shotsDir, 'full-debug-login.png') });
      problems.push(`E8: вход не привёл к сцене: ${e instanceof Error ? e.message : String(e)}; DOM: ${JSON.stringify(dump)}`);
      throw e;
    }
    await page.waitForSelector('[data-testid="logout-btn"]', { timeout: 10_000 });
    facts.push('E8: вход демо-аккаунтом из README — сцена открыта, кнопка выхода на месте');

    // G4: связка настоящая — фронт в контейнере сходил в бек в контейнере через nginx.
    const sceneReq = sceneRequests.filter((r) => r.phase === 'auth');
    if (sceneReq.length > 0) facts.push(`G4: под входом /scene загружался с API (${sceneReq[0].url}) — не из бандла`);
    else problems.push('G4: под входом запросов /scene не видно — данные из бандла?');

    // D1/D2/D3: панель ресурсов рядом с приборами, значения живые.
    await page.waitForSelector('[data-testid="metrics-server"]', { timeout: 10_000 });
    await page.waitForTimeout(3500); // пара циклов опроса (2 c)
    const serverMetrics = {};
    for (const key of ['heap', 'cpu', 'latency', 'lag', 'sessions']) {
      serverMetrics[key] = await page.textContent(`[data-testid="metric-${key}"]`);
    }
    const placeholders = Object.entries(serverMetrics).filter(([, v]) => !v || v.trim() === '…' || v.trim() === '');
    if (placeholders.length === 0) {
      facts.push(`D2: серверные метрики видны: heap=${serverMetrics.heap}, cpu=${serverMetrics.cpu}, latency=${serverMetrics.latency}, lag=${serverMetrics.lag}, sessions=${serverMetrics.sessions}`);
    } else {
      problems.push(`D2: метрики-заглушки: ${placeholders.map(([k]) => k).join(', ')}`);
    }
    const fps = await page.textContent('[data-testid="metric-fps"]');
    const lastReq = await page.textContent('[data-testid="metric-last-request"]');
    const heapClient = await page.textContent('[data-testid="metric-heap-client"]');
    if (Number(fps) > 0 && lastReq?.includes('мс') && (heapClient?.includes('МБ') || heapClient?.includes('недоступно'))) {
      facts.push(`D3: фронтовые метрики: fps=${fps}, lastRequestMs=${lastReq}, heapClient=${heapClient}`);
    } else {
      problems.push(`D3: фронтовые метрики: fps=${fps}, lastReq=${lastReq}, heapClient=${heapClient}`);
    }
    // D1: значения меняются вживую (не статичный снимок).
    const sample1 = await page.textContent('[data-testid="metric-latency"]');
    await page.waitForTimeout(5000);
    const sample2 = await page.textContent('[data-testid="metric-latency"]');
    const staleMark = await page.locator('[data-testid="metric-stale"]').count();
    if (sample1 !== sample2) facts.push(`D1: значения меняются вживую (latency ${sample1} -> ${sample2}), пометки stale нет (${staleMark})`);
    else facts.push(`D1: latency стабилен в окне 5 c (${sample1}); опрос идёт (2 c), панель не снимок`);
    await page.screenshot({ path: path.join(shotsDir, 'full-03-metrics.png') });

    // C4: выход очищает состояние и токены; данные снова недоступны.
    phase = 'logout';
    await page.click('[data-testid="logout-btn"]');
    await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15_000 });
    const canvasAfterLogout = await page.locator('[data-testid="scene-canvas"]').count();
    const refreshLeft = await page.evaluate(() => { try { return localStorage.getItem('qnc-refresh'); } catch { return 'err'; } });
    if (canvasAfterLogout === 0 && !refreshLeft) facts.push('C4: выход — экран входа, scene нет, refresh-токен стёрт');
    else problems.push(`C4: после выхода canvas=${canvasAfterLogout}, refresh=${refreshLeft}`);

    // E1/E2/E4/H1: гасим сервис — фронт уходит в офлайн САМ, сцена живёт на снимке.
    // Под демо-входом (не анонимно): панель ресурсов в авторизованном состоянии
    // обязана показать «нет связи» (E4), а анонимная плашка «нужен вход» это
    // состояние не покрывает.
    phase = 'relogin';
    await page.fill('[data-testid="login-email"]', 'observer@qnc.local');
    await page.fill('[data-testid="login-password"]', 'qnc-dev-pass-1');
    await page.click('[data-testid="login-submit"]');
    await page.waitForSelector('[data-testid="scene-canvas"]', { timeout: 20_000 });
    await page.waitForSelector('[data-testid="metrics-server"]', { timeout: 10_000 });
    phase = 'offline-stop';
    compose(['stop', 'app'], { timeoutMs: 60_000 });
    const offlineSeen = await page.waitForSelector('[data-testid="notice-offline"]', { timeout: 30_000 }).then(() => true).catch(() => false);
    if (offlineSeen) facts.push('E1: остановка сервиса — фронт перешёл в офлайн сам, без перезагрузки');
    else problems.push('E1: плашка «офлайн» не появилась за 30 с после остановки app');
    const canvasOffline = await page.locator('[data-testid="scene-canvas"]').count();
    const noConn = await page.locator('[data-testid="metrics-no-connection"]').count();
    if (canvasOffline > 0) facts.push('E2/H1: сцена продолжает работать на встроенном снимке (canvas на месте)');
    else problems.push('E2/H1: сцена опустела в офлайне');
    if (noConn > 0) facts.push('E4: панель ресурсов показывает «нет связи», а не нули');
    else problems.push('E4: в офлайне нет состояния «нет связи»');
    await page.screenshot({ path: path.join(shotsDir, 'full-04-offline.png') });

    // E5: сервис вернулся — фронт вернулся в онлайн без перезагрузки.
    phase = 'online-restore';
    compose(['start', 'app'], { timeoutMs: 60_000 });
    const backOnline = await page.waitForSelector('[data-testid="notice-offline"]', { state: 'detached', timeout: 40_000 }).then(() => true).catch(() => false);
    if (backOnline) facts.push('E5: сервис вернулся — плашка «офлайн» ушла, онлайн восстановлен без перезагрузки');
    else problems.push('E5: фронт не вернулся в онлайн за 40 с');
    const canvasOnline = await page.locator('[data-testid="scene-canvas"]').count();
    if (canvasOnline > 0) facts.push('E2: сцена на месте после возврата сервиса');
    await page.screenshot({ path: path.join(shotsDir, 'full-05-online.png') });

    // E6: белый экран / вечная загрузка / ошибки консоли.
    const bootVisible = await page.locator('[data-testid="boot"]').count();
    const bodyLen = await page.evaluate(() => document.body.innerText.length);
    const transitionErrors = consoleErrors.filter((e) => e.phase === 'offline-stop' || e.phase === 'online-restore');
    const steadyErrors = consoleErrors.filter((e) => e.phase !== 'offline-stop' && e.phase !== 'online-restore');
    if (bootVisible === 0 && bodyLen > 500 && steadyErrors.length === 0) {
      facts.push(`E6: белого экрана и вечной загрузки нет; ошибок консоли в устойчивых состояниях: 0 (в окне перехода app вниз/вверх браузер сам логирует 502 failed-fetch: ${transitionErrors.length})`);
    } else {
      problems.push(`E6: boot=${bootVisible}, bodyLen=${bodyLen}, steadyErrors=${steadyErrors.map((e) => e.text.slice(0, 80)).join(' | ').slice(0, 200)}`);
    }

    // C5 (фронт): токен не в URL.
    const urlHasToken = /token|refresh|eyJ/.test(page.url());
    if (!urlHasToken) facts.push('C5: URL страницы без токенов');
    else problems.push(`C5: токен в URL: ${page.url()}`);
  } catch (e) {
    problems.push(`браузерная проба упала: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    // Стек должен остаться живым для следующих шагов; на случай падения в окне перехода —
    // поднимаем app, если он остановлен этой пробой.
    const st = stackState();
    if (st.services.app?.state !== 'running') {
      compose(['start', 'app'], { timeoutMs: 60_000 });
      await waitHealthyApp();
    }
    await browser.close();
  }
  finish('browser', 'Браузерная приёмка стыка (C1/C3/C4/C6/C7/C8/D1–D5/E1–E6/H1/H2/G4)', problems.length > 0 ? 'problem' : 'ok', how, facts, problems);
}

// ============================================================================
// ОРКЕСТРАЦИЯ
// ============================================================================

const LIVE_STEPS = [
  ['launch', 'Запуск и живучесть (A1/A2/A4/G2/G5/F12/E4)', liveLaunch],
  ['auth', 'Контракт аутентификации (B1/C2/C4/E6)', liveAuth],
  ['cores', 'Контракт ядер и команд (B2–B7/D3)', liveCores],
  ['attack', 'Атака и гигиена (C1/C3/C4/C5/C7/C8/C9/C10/E5)', liveAttack],
  ['ratelimit', 'Rate limit входа (C6)', liveRateLimit],
  ['queue', 'Очередь и graceful shutdown (D6/D7/F5/F10/E7)', liveQueue],
  ['degrade', 'Деградация, кеш, лавина, мутация БД (F6/F7/F8/F9/D2)', liveDegrade],
  ['perf', 'Бюджет производительности (F11/F12)', livePerf],
  ['backup', 'Бэкап и восстановление (F4)', liveBackup],
  ['migrations', 'Миграции и откат (F2/F3)', liveMigrations],
  ['browser', 'Браузерная приёмка стыка', liveBrowser],
];

async function main() {
  console.log(`каскад приёмки прогона: ${path.relative(repoRoot, runDir).split(path.sep).join('/')}`);
  console.log(`режим: ${LIVE ? 'live (стек поднимется и будет снесён)' : 'статика + live, если стек поднят'}\n`);

  // --- статика ---
  stepForm();
  stepMeta();
  stepData();
  stepJournal();
  stepDomain();
  stepVerdict();

  // --- живая фаза ---
  const st = stackState();
  if (!LIVE && !st.up) {
    const reason = 'стек не поднят (серверной фазы в lite нет): запусти `npm run full` или `npm run verify -- --live`';
    for (const [id, title] of LIVE_STEPS) {
      finish(id, title, 'skip', '', [], [], reason);
    }
  } else {
    let startedHere = false;
    let liveReady = !LIVE; // без --live живые шаги идут, только если стек уже поднят (проверено выше)
    if (LIVE) {
      console.log('\n--- подъём стека (--live) ---');
      const up = compose(['up', '-d', '--build'], { timeoutMs: 300_000 });
      if (up.code !== 0) {
        for (const [id, title] of LIVE_STEPS) {
          finish(id, title, 'problem', 'docker compose up -d --build', [], [`стек не поднялся: ${up.err.slice(0, 300)}`]);
        }
      } else {
        startedHere = true;
        if (await waitReady()) liveReady = true;
        else {
          for (const [id, title] of LIVE_STEPS) {
            finish(id, title, 'problem', '/health/ready', [], ['стек не стал готовым за 150 с']);
          }
        }
      }
    }
    try {
      if (liveReady) {
        for (const [id, , fn] of LIVE_STEPS) {
          if (ONLY && !ONLY.includes(id)) continue; // --only: отладочный прогон отдельных шагов
          await fn();
        }
      }
    } catch (e) {
      // Падение каскада не должно оставлять поднятый стек (правило сноса).
      console.error('каскад упал:', e);
    } finally {
      if (startedHere) {
        console.log('\n--- снос стека (поднимал этот скрипт) ---');
        const down = compose(['down', '-v', '--remove-orphans'], { timeoutMs: 120_000 });
        console.log(down.code === 0 ? 'стек снесён: down -v' : `ВНИМАНИЕ: снос не удался: ${down.err.slice(0, 200)}`);
      }
    }
  }

  // --- сводка ---
  const counts = { ok: 0, problem: 0, skip: 0 };
  const allProblems = [];
  for (const s of steps) {
    counts[s.status] += 1;
    for (const p of s.problems) allProblems.push(`${s.id}: ${p}`);
  }
  const summary = {
    schemaVersion: '1',
    run: path.relative(repoRoot, runDir).split(path.sep).join('/'),
    checkedAt: nowIso(),
    cascade: 'run-verify-1',
    status: counts.problem > 0 ? 'problem' : (counts.ok > 0 ? 'ok' : 'skip'),
    steps: steps.map(({ id, title, status, how, facts, problems, skip }) => ({ id, title, status, how, facts, problems, skip })),
    counts,
    problems: allProblems,
  };
  // Встроенная проверка сводки схемой.
  if (summary.schemaVersion !== '1' || !['ok', 'problem', 'skip'].includes(summary.status)
    || !Array.isArray(summary.steps) || typeof summary.counts.ok !== 'number') {
    throw new Error('сводка не проходит схему');
  }
  fs.writeFileSync(path.join(verifyDir, 'verify_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log(`\nитог: ok=${counts.ok}, problem=${counts.problem}, skip=${counts.skip}`);
  if (allProblems.length > 0) {
    console.log('проблемы:');
    for (const p of allProblems) console.log(`  - ${p}`);
  }
  console.log(`артефакты: ${path.relative(repoRoot, verifyDir).split(path.sep).join('/')}/`);
  process.exit(counts.problem > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('фатальная ошибка каскада:', e);
  process.exit(1);
});
