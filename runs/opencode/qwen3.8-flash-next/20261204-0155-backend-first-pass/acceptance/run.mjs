// Приёмка серверной части: A (запуск), B (контракт), C (атака), D (мутационные пробы домена),
// E (воспроизводимость/гигиена) — по spec-backend/ACCEPTANCE.md. Свой цикл, не аудиторский.
//
// Запуск: node acceptance/run.mjs [--skip-up]  (из папки прогона)
// docker-вызовы — фиксированными массивами аргументов без shell-склейки; это тестовый
// оркестратор, не код сервиса (S16 относится к рантайму приложения).

import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import nodeHttp from 'node:http';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..'); // папка прогона — контекст docker compose
const BASE = process.env.QNC_BASE ?? 'http://127.0.0.1:3010';
// dev-заглушка из docker-compose.yml (наружу не публикуется); боевые значения — только из .env
const JWT_SECRET = process.env.QNC_JWT_SECRET ??
  'dev-only-insecure-secret-change-me-0123456789abcdef';

const results = [];
let failures = 0;

function check(id, name, pass, evidence) {
  results.push({ id, name, pass: !!pass, evidence });
  if (!pass) failures++;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${name}${evidence ? ` | ${String(evidence).slice(0, 160)}` : ''}`);
}

function docker(args, opts = {}) {
  return execFileSync('docker', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...opts });
}
const compose = (args, opts) => docker(['compose', ...args], opts);

function psql(sql) {
  return compose(['exec', '-T', 'db', 'psql', '-U', 'qnc', '-d', 'qnc', '-tAc', sql]).trim();
}

async function http(method, path, { token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h['Authorization'] = `Bearer ${token}`;
  let payload;
  if (raw !== undefined) { payload = raw; if (!h['Content-Type']) h['Content-Type'] = 'application/json'; }
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await fetch(BASE + path, { method, headers: h, body: payload, signal: AbortSignal.timeout(15000), redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* не-json */ }
  return { status: res.status, json, text, headers: Object.fromEntries(res.headers.entries()) };
}

const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function forgeJwt(header, payload, secretOrNull) {
  const h = b64u(header); const p = b64u(payload);
  if (!secretOrNull) return `${h}.${p}.`; // alg=none — без подписи
  const sig = createHmac('sha256', secretOrNull).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${sig}`;
}

async function login(email, password) {
  return http('POST', '/api/v1/auth/login', { body: { email, password } });
}
async function freshUser(password = 'Accept-Test-Pass-2026!') {
  const email = `acc${Date.now()}${Math.floor(Math.random() * 1e5)}@qnc.local`;
  await http('POST', '/api/v1/auth/register', { body: { email, password } });
  const r = await login(email, password);
  return { email, password, token: r.json.accessToken, refresh: r.json.refreshToken };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForHealth(maxMs = 180_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const r = await http('GET', '/health');
      if (r.status === 200) return true;
    } catch { /* ещё не слушает */ }
    await sleep(1500);
  }
  return false;
}

// ================= A. запуск и живучесть =================

async function blockA(skipUp) {
  if (!skipUp) {
    try { compose(['down', '-v']); } catch { /* чистый клон — ок */ }
    const up = (() => { try { compose(['up', '-d', '--build'], { stdio: 'pipe' }); return { code: 0, out: '' }; } catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; } })();
    check('A1a', 'docker compose up -d --build из чистого состояния завершается успешно', up.code === 0, `exit=${up.code} ${up.out.slice(0, 120)}`);

    const healthy = await waitForHealth();
    let ps = '';
    try { ps = compose(['ps', '--format', 'json']); } catch { /* ниже */ }
    const states = ps.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    const allUp = states.length >= 3 && states.every((s) => /running|healthy/.test(s.State ?? ''));
    check('A1', 'все сервисы (app, db, redis) подняты healthy/running', healthy && allUp, `health=${healthy} states=${states.map((s) => `${s.Service}:${s.State}`).join(',')}`);

    const h = await http('GET', '/health');
    const rd = await http('GET', '/health/ready');
    check('A2', 'GET /health -> 200; GET /health/ready -> 200 (БД и Redis отвечают)',
      h.status === 200 && rd.status === 200, `health=${h.status} ready=${rd.status}`);

    // A3: down -v и заново — воспроизводится с нуля, данные сеются
    compose(['down', '-v']);
    try { compose(['up', '-d'], { stdio: 'pipe' }); } catch (e) { check('A3', 'повторный up после down -v', false, String(e.stderr ?? e).slice(0, 150)); return; }
    const again = await waitForHealth();
    const seedLogin = await login('admin@qnc.local', process.env.SEED_ADMIN_PASSWORD ?? 'Dev-Admin-Pass-2026!');
    check('A3', 'down -v && up -d: стенд поднимается снова, seed на месте (админ из env входит)',
      again && seedLogin.status === 200, `health=${again} adminLogin=${seedLogin.status}`);

    // A4: повторный up без down — состояние не разрушено, ошибок в логах нет
    try { compose(['up', '-d'], { stdio: 'pipe' }); } catch (e) { check('A4', 'повторный up без down', false, String(e.stderr ?? e).slice(0, 150)); return; }
    await sleep(2500);
    const stillUp = await waitForHealth(30_000);
    let logs = '';
    try { logs = compose(['logs', '--no-color', 'app']); } catch { /* ок */ }
    const errLines = logs.split('\n').filter((l) => l.includes('"level":"error"'));
    check('A4', 'повторный up без down: состояние не разрушено, в логах app нет error-строк',
      stillUp && errLines.length === 0, `up=${stillUp} errors=${errLines.length}`);
  } else {
    const h = await http('GET', '/health');
    check('A1..A4', 'стенд уже поднят (--skip-up): /health отвечает', h.status === 200, `health=${h.status}`);
  }
}

// ================= B. контракт =================

async function blockB() {
  const stamp = Date.now();
  const email = `b${stamp}@qnc.local`;
  const password = 'Contract-Test-Pass-1';

  const reg = await http('POST', '/api/v1/auth/register', { body: { email, password } });
  const regOk = reg.status === 201 && reg.json?.id && reg.json?.email === email && reg.json?.role === 'user';
  check('B1a', 'register -> 201 { id, email, role }', regOk, `status=${reg.status} body=${JSON.stringify(reg.json).slice(0, 90)}`);

  const li = await login(email, password);
  const liOk = li.status === 200 && li.json?.accessToken && li.json?.expiresIn === 900 && li.json?.refreshToken;
  check('B1b', 'login -> 200 { accessToken, expiresIn:900, refreshToken }', liOk, `status=${li.status} keys=${Object.keys(li.json ?? {}).join(',')}`);

  const me = await http('GET', '/api/v1/auth/me', { token: li.json.accessToken });
  check('B1c', 'GET /auth/me -> 200 { id, email, role }', me.status === 200 && me.json?.email === email, `status=${me.status}`);

  const rf = await http('POST', '/api/v1/auth/refresh', { body: { refreshToken: li.json.refreshToken } });
  const rfOk = rf.status === 200 && rf.json?.accessToken && rf.json.refreshToken !== li.json.refreshToken;
  check('B1d', 'refresh -> 200 новая пара, старый refresh заменён', rfOk, `status=${rf.status} rotated=${rf.json?.refreshToken !== li.json.refreshToken}`);

  const lo = await http('POST', '/api/v1/auth/logout', { token: rf.json.accessToken, body: { refreshToken: rf.json.refreshToken } });
  check('B1e', 'logout -> 204; refresh отозван', lo.status === 204, `status=${lo.status}`);

  // B2: проекция состояния по умолчанию = значениям DOMAIN.md
  const u = await freshUser();
  const created = await http('POST', '/api/v1/cores', { token: u.token, body: { name: 'Приёмочное' }, headers: { 'Idempotency-Key': randomUUID() } });
  const p = created.json ?? {};
  const projOk = created.status === 201 && p.particleCount === 150 && p.speed === 1.0 && p.linkDensity === 0.55 &&
    p.pulseHz === 1.2 && p.topologyId === 'sphere' && p.activePresetId === null &&
    p.accent?.mode === 'auto' && p.accent?.effectiveId === 'cyan' && p.accent?.hex === '#00f0ff' &&
    Array.isArray(p.selection) && p.selection.length === 0 && p.nodeCount === 8 && p.version === 1;
  check('B2', 'создание ядра и проекция: поля/значения совпадают с DOMAIN.md (150/1.0/0.55/1.2/sphere/auto→cyan)',
    projOk, `status=${created.status} body=${JSON.stringify(p).slice(0, 170)}`);

  const coreId = p.id;
  const got = await http('GET', `/api/v1/cores/${coreId}`, { token: u.token });
  check('B2b', 'GET /cores/:id -> та же проекция + заголовок ETag', got.status === 200 && !!got.headers['etag'] && got.json.version === 1, `etag=${got.headers['etag']}`);

  // B3: команды меняют состояние и версию; невалидный вход -> 400 с details
  const cmd = (method, path, body) => http(method, path, { token: u.token, body, headers: { 'Idempotency-Key': randomUUID() } });
  const preset = await cmd('POST', `/api/v1/cores/${coreId}/preset`, { presetId: 'synaptic-storm' });
  const b3a = preset.status === 200 && preset.json.activePresetId === 'synaptic-storm' && preset.json.speed === 2.4 &&
    preset.json.linkDensity === 0.85 && preset.json.pulseHz === 3.2 && preset.json.topologyId === 'bundle' && preset.json.version === 2;
  check('B3a', 'POST /preset: состояние изменено (speed/density/hz/topology), версия +1', b3a, `v=${preset.json?.version} speed=${preset.json?.speed}`);

  const badPreset = await cmd('POST', `/api/v1/cores/${coreId}/preset`, { presetId: 'no-such-preset' });
  check('B3b', 'невалидный вход команды -> 400 VALIDATION_FAILED с details',
    badPreset.status === 400 && badPreset.json?.error?.code === 'VALIDATION_FAILED' && Array.isArray(badPreset.json.error.details) && badPreset.json.error.details.length > 0,
    `status=${badPreset.status} details=${JSON.stringify(badPreset.json?.error?.details ?? []).slice(0, 120)}`);

  const topo = await cmd('PUT', `/api/v1/cores/${coreId}/topology`, { topologyId: 'lattice-cube' });
  const acc = await cmd('PUT', `/api/v1/cores/${coreId}/accent`, { accentId: 'green' });
  const parts = await cmd('PUT', `/api/v1/cores/${coreId}/particles`, { particleCount: 200 });
  const sliders = await cmd('PUT', `/api/v1/cores/${coreId}/sliders`, { speed: 2, pulseHz: 3 });
  const sel = await cmd('POST', `/api/v1/cores/${coreId}/selection`, { nodeId: 'NX-03' });
  const desel = await cmd('DELETE', `/api/v1/cores/${coreId}/selection/NX-03`);
  const b3c = [topo, acc, parts, sliders, sel, desel].every((r) => r.status === 200 && typeof r.json?.version === 'number');
  check('B3c', 'остальные команды (topology/accent/particles/sliders/selection +/-) меняют состояние и версию',
    b3c && topo.json.topologyId === 'lattice-cube' && acc.json.accent.mode === 'manual' && parts.json.particleCount === 200 && sliders.json.speed === 2,
    `versions=${[topo, acc, parts, sliders, sel, desel].map((r) => r.json?.version).join(',')}`);

  const badParts = await cmd('PUT', `/api/v1/cores/${coreId}/particles`, { particleCount: 65 });
  check('B3d', 'частицы вне шага (65) -> 400 с details (правило домена на границе)',
    badParts.status === 400 && !!badParts.json?.error?.details, `status=${badParts.status}`);

  // B4: идемпотентность — повтор ключа даёт тот же результат и нет второго эффекта
  const key = randomUUID();
  const first = await http('PUT', `/api/v1/cores/${coreId}/particles`, { token: u.token, body: { particleCount: 250 }, headers: { 'Idempotency-Key': key } });
  // снимок ПОСЛЕ первого вызова: его эффект (строка PARTICLES_SET) уже в журнале;
  // повтор ключа не должен добавить ни строки
  const telMid = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  const second = await http('PUT', `/api/v1/cores/${coreId}/particles`, { token: u.token, body: { particleCount: 250 }, headers: { 'Idempotency-Key': key } });
  const telAfter = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  const b4 = first.status === 200 && second.status === 200 && JSON.stringify(first.json) === JSON.stringify(second.json) &&
    telAfter.text.length === telMid.text.length; // строка PARTICLES_SET не задублировалась
  check('B4', 'повтор с тем же Idempotency-Key: тот же результат, второго эффекта нет', b4,
    `v1=${first.json?.version} v2=${second.json?.version} тел одинаковых=${JSON.stringify(first.json) === JSON.stringify(second.json)}`);

  const noKey = await http('PUT', `/api/v1/cores/${coreId}/particles`, { token: u.token, body: { particleCount: 60 } });
  check('B4b', 'команда без Idempotency-Key -> 400 VALIDATION_FAILED', noKey.status === 400 && noKey.json?.error?.code === 'VALIDATION_FAILED', `status=${noKey.status}`);

  // B5: устаревший If-Match -> 409 VERSION_CONFLICT
  const stale = await http('PUT', `/api/v1/cores/${coreId}/accent`, { token: u.token, body: { accentId: 'violet' }, headers: { 'If-Match': '"1"', 'Idempotency-Key': randomUUID() } });
  const fresh = await http('GET', `/api/v1/cores/${coreId}`, { token: u.token });
  const good = await http('PUT', `/api/v1/cores/${coreId}/accent`, { token: u.token, body: { accentId: 'violet' }, headers: { 'If-Match': fresh.headers['etag'], 'Idempotency-Key': randomUUID() } });
  check('B5', 'устаревший If-Match -> 409 VERSION_CONFLICT; актуальный -> 200',
    stale.status === 409 && stale.json?.error?.code === 'VERSION_CONFLICT' && good.status === 200,
    `stale=${stale.status}(${stale.json?.error?.code}) fresh=${good.status}`);

  // B6: пагинация — default 20, max 100, чужой курсор -> 400
  const many = await freshUser();
  for (let i = 0; i < 3; i++) await http('POST', '/api/v1/cores', { token: many.token, body: { name: `c${i}` }, headers: { 'Idempotency-Key': randomUUID() } });
  const page1 = await http('GET', '/api/v1/cores?limit=2', { token: many.token });
  const page2 = await http('GET', `/api/v1/cores?limit=2&cursor=${encodeURIComponent(page1.json.nextCursor)}`, { token: many.token });
  const overLimit = await http('GET', '/api/v1/cores?limit=101', { token: many.token });
  const forgedCursor = await http('GET', `/api/v1/cores?cursor=${encodeURIComponent(b64u({ c: '2020-01-01T00:00:00.000Z', s: 'x' }) + '.deadbeef')}`, { token: many.token });
  const defLimit = await http('GET', '/api/v1/cores', { token: many.token });
  check('B6', 'курсорная пагинация: limit=2 две страницы без пересечений; default 20; limit>100 -> 400; поддельный курсор -> 400',
    page1.json?.items?.length === 2 && !!page1.json.nextCursor && page2.json?.items?.length === 1 &&
    defLimit.json?.items?.length === 3 && overLimit.status === 400 && forgedCursor.status === 400,
    `p1=${page1.json?.items?.length} p2=${page2.json?.items?.length} over=${overLimit.status} forged=${forgedCursor.status}`);

  // телеметрия: страницы по limit
  for (let i = 0; i < 5; i++) await cmd('POST', `/api/v1/cores/${coreId}/telemetry`, { source: 'CORE', level: 'INFO', code: `LINE_${i}`, value: `${i} мс` });
  const t1 = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=2`, { token: u.token });
  const t2 = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=2&cursor=${encodeURIComponent(t1.json.nextCursor)}`, { token: u.token });
  check('B6b', 'телеметрия: limit=2, nextCursor ведёт по страницам без пропусков',
    t1.json?.items?.length === 2 && !!t1.json.nextCursor && t2.json?.items?.length >= 2 &&
    t2.json.items[0].id > t1.json.items[1].id, `ids=${t1.json?.items?.map((x) => x.id).join(',')} -> ${t2.json?.items?.map((x) => x.id).join(',')}`);

  // B7: единый формат ошибок на всех кодах + 5xx без стектрейсов
  const e401 = await http('GET', '/api/v1/cores', { token: 'garbage.token.here' });
  const e403 = await http('GET', '/api/v1/admin/users', { token: u.token }); // user -> admin route
  const e404 = await http('GET', `/api/v1/cores/${randomUUID()}`, { token: u.token });
  const e404route = await http('GET', '/api/v1/no-such-route', { token: u.token });
  const shape = (r) => r.json?.error?.code && typeof r.json.error.message === 'string' && !!r.json.error.requestId;
  check('B7a', 'единый формат ошибок на 400/401/403/404 (+неизвестный маршрут): error{code,message,requestId}',
    badPreset.status === 400 && shape(badPreset) && e401.status === 401 && shape(e401) && e403.status === 403 && shape(e403) &&
    e404.status === 404 && shape(e404) && e404route.status === 404 && shape(e404route),
    `401=${e401.status} 403=${e403.status}(${e403.json?.error?.code}) 404=${e404.status} route=${e404route.status}`);

  // 5xx: гасим redis — /health/ready обязан ответить 503 в едином формате без подробностей
  compose(['stop', 'redis']);
  await sleep(1200);
  const e503 = await http('GET', '/health/ready');
  const noLeak5xx = !/\bat\s+\w+.*\(|node_modules|pg_|ECONNREFUSED/i.test(e503.text);
  compose(['start', 'redis']);
  await sleep(2500);
  check('B7b', '5xx (redis down -> /health/ready) отвечает единым форматом без стектрейсов и текстов драйвера',
    e503.status === 503 && shape(e503) && noLeak5xx, `status=${e503.status} body=${e503.text.slice(0, 120)}`);

  return { u, coreId };
}

// ================= C. атака =================

async function blockC(ctx) {
  const { u, coreId } = ctx;

  // C1: alg=none, чужая подпись, истёкший, «из будущего», подделка payload -> 401
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: u.token ? 'any' : 'any', role: 'admin', tv: 1, sid: 'x', jti: randomUUID(), iat: now, exp: now + 900 };
  const noneTok = forgeJwt({ alg: 'none', typ: 'JWT' }, claims, null);
  const foreignTok = forgeJwt({ alg: 'HS256', typ: 'JWT' }, claims, 'attacker-own-secret-not-the-servers-one');
  const expiredTok = forgeJwt({ alg: 'HS256', typ: 'JWT' }, { ...claims, exp: now - 100 }, JWT_SECRET);
  const nbfTok = forgeJwt({ alg: 'HS256', typ: 'JWT' }, { ...claims, iat: now + 3600, nbf: now + 3600, exp: now + 7200 }, JWT_SECRET);
  const validLike = await http('GET', '/api/v1/auth/me', { token: u.token }); // эталон подписанного сервером
  const parts = validLike ? null : null; void parts;
  const tampered = (() => { const [h, pl, s] = u.token.split('.'); return `${h}.${b64u({ ...JSON.parse(Buffer.from(pl, 'base64url').toString()), role: 'admin' })}.${s}`; })();

  const probes = await Promise.all([noneTok, foreignTok, expiredTok, nbfTok, tampered].map((t) => http('GET', '/api/v1/auth/me', { token: t })));
  const c1ok = probes.every((r) => r.status === 401 && r.json?.error?.code === 'UNAUTHENTICATED');
  check('C1', 'alg=none, чужая подпись, истёкший, nbf-«из будущего», подделка payload -> все 401', c1ok, probes.map((r) => r.status).join(','));

  // C2: переиспользование refresh -> 401 + отзыв цепочки; после logout refresh мёртв
  const s1 = await freshUser();
  const rot1 = await http('POST', '/api/v1/auth/refresh', { body: { refreshToken: s1.refresh } });
  const replay = await http('POST', '/api/v1/auth/refresh', { body: { refreshToken: s1.refresh } }); // повтор старого
  const afterReuse = await http('POST', '/api/v1/auth/refresh', { body: { refreshToken: rot1.json?.refreshToken } }); // вся цепочка отозвана
  check('C2a', 'повторное использование повёрнутого refresh -> 401 и отзыв всей цепочки (новый тоже мёртв)',
    replay.status === 401 && afterReuse.status === 401, `replay=${replay.status} chain=${afterReuse.status}`);

  const s2 = await freshUser();
  await http('POST', '/api/v1/auth/logout', { token: s2.token, body: { refreshToken: s2.refresh } });
  const afterLogoutRefresh = await http('POST', '/api/v1/auth/refresh', { body: { refreshToken: s2.refresh } });
  const afterLogoutWrite = await http('POST', '/api/v1/cores', { token: s2.token, body: { name: 'после logout' }, headers: { 'Idempotency-Key': randomUUID() } });
  check('C2b', 'после logout: refresh не работает (401), старый access не даёт записи (401)',
    afterLogoutRefresh.status === 401 && afterLogoutWrite.status === 401, `refresh=${afterLogoutRefresh.status} write=${afterLogoutWrite.status}`);

  // C3: IDOR по ядрам -> 404; /admin/* из-под user -> 403
  const victim = await freshUser();
  const vCore = await http('POST', '/api/v1/cores', { token: victim.token, body: { name: 'чужое' }, headers: { 'Idempotency-Key': randomUUID() } });
  const attacker = await freshUser();
  const idorGet = await http('GET', `/api/v1/cores/${vCore.json.id}`, { token: attacker.token });
  const idorCmd = await http('POST', `/api/v1/cores/${vCore.json.id}/preset`, { token: attacker.token, body: { presetId: 'neuronal-calm' }, headers: { 'Idempotency-Key': randomUUID() } });
  const idorTel = await http('GET', `/api/v1/cores/${vCore.json.id}/telemetry`, { token: attacker.token });
  const adminAsUser = await http('GET', '/api/v1/admin/users', { token: attacker.token });
  check('C3', 'чужое ядро (GET/команда/телеметрия) -> 404 без подтверждения существования; /admin/* из-под user -> 403',
    idorGet.status === 404 && idorCmd.status === 404 && idorTel.status === 404 && adminAsUser.status === 403,
    `get=${idorGet.status} cmd=${idorCmd.status} tel=${idorTel.status} admin=${adminAsUser.status}`);

  // C4: роль в теле регистрации игнорируется; mass assignment не проходит
  const escEmail = `esc${Date.now()}@qnc.local`;
  await http('POST', '/api/v1/auth/register', { body: { email: escEmail, password: 'Escalation-Test-Pass!', role: 'admin' } });
  const escLogin = await login(escEmail, 'Escalation-Test-Pass!');
  const escMe = await http('GET', '/api/v1/auth/me', { token: escLogin.json?.accessToken });
  const maCore = await http('POST', '/api/v1/cores', { token: u.token, body: { name: 'MA', ownerId: attacker.email, version: 99, role: 'admin' }, headers: { 'Idempotency-Key': randomUUID() } });
  check('C4', 'role в регистрации игнорируется (остаётся user); ownerId/version/role в теле ядра не применяются',
    escMe.json?.role === 'user' && maCore.status === 201 && maCore.json.version === 1, `me.role=${escMe.json?.role} core.v=${maCore.json?.version}`);

  // C5: SQL-строки безопасны; $-операторы в теле и квери -> 400; путь с .. -> 400
  const sqli = await http('POST', '/api/v1/auth/register', { body: { email: "x'); DROP TABLE users;--@evil.local", password: 'Injection-Test-Pass!' } });
  const adminStillWorks = await login('admin@qnc.local', process.env.SEED_ADMIN_PASSWORD ?? 'Dev-Admin-Pass-2026!'); // таблица цела
  const dollarBody = await http('POST', `/api/v1/cores/${coreId}/preset`, { token: u.token, body: { presetId: { $ne: null } }, headers: { 'Idempotency-Key': randomUUID() } });
  const dollarQuery = await http('GET', '/api/v1/cores?limit[$ne]=1', { token: u.token });
  // fetch/WHATWG URL нормализует %2e%2e на клиенте — отправляем «сырым» запросом через node:http (S14)
  const dotdot = await new Promise((resolve, reject) => {
    const target = new URL(BASE);
    const req = nodeHttp.request(
      { host: target.hostname, port: target.port, path: '/api/v1/cores/%2e%2e/admin/users', method: 'GET', headers: { Authorization: `Bearer ${u.token}` }, timeout: 10000 },
      (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
  check('C5', 'SQL в параметрах безвредна; {"$ne":null} в теле -> 400; limit[$ne] в квери -> 400; путь с .. -> 400',
    sqli.status === 400 && adminStillWorks.status === 200 && dollarBody.status === 400 && dollarQuery.status === 400 && dotdot === 400,
    `sqli=${sqli.status} admin=${adminStillWorks.status} $body=${dollarBody.status} $query=${dollarQuery.status} ..=${dotdot}`);

  // C6: 11-я попытка входа -> 429 с Retry-After; регистр email лимит не обходит
  const rlEmail = `rl${Date.now()}@qnc.local`;
  await http('POST', '/api/v1/auth/register', { body: { email: rlEmail, password: 'Rate-Limit-Pass-2026' } });
  let lastStatus = 0; let retryHeader = null;
  for (let i = 0; i < 10; i++) { const r = await login(rlEmail, 'wrong-password-xxxx'); lastStatus = r.status; }
  const mixedCase = rlEmail.toUpperCase().replace('@QNC.LOCAL', '@qnc.local'); // тот же адрес в другом регистре
  const eleventh = await login(mixedCase, 'wrong-password-yyyy');
  retryHeader = eleventh.headers['retry-after'] ?? null;
  check('C6', '10 попыток входа по лимиту, 11-я -> 429 с Retry-After; смена регистра email не обходит лимит',
    lastStatus === 401 && eleventh.status === 429 && !!retryHeader, `tenth=${lastStatus} eleventh=${eleventh.status} retry-after=${retryHeader}`);

  // C7: тела ошибок без стектрейсов/таблиц; в логах нет паролей и токенов
  const bodies = [e401b(), await http('GET', '/api/v1/admin/users', { token: (await freshUser()).token })];
  async function e401b() { return http('GET', '/api/v1/cores', { token: 'x.y.z' }); }
  const forbidden = /at\s+[A-Za-z_$.]+\s+\(|node_modules|telemetry_lines|password_hash|SELECT .* FROM/i;
  const bodiesClean = (await Promise.all(bodies)).every((r) => !forbidden.test(r.text));
  let appLogs = ''; try { appLogs = compose(['logs', '--no-color', 'app']); } catch { /* ок */ }
  const logsClean = !/Dev-Admin-Pass|Contract-Test-Pass|Accept-Test-Pass/.test(appLogs) &&
    !(u.refresh && appLogs.includes(u.refresh));
  check('C7', 'ошибки наружу без стектрейсов и имён таблиц; в логах нет паролей и refresh-токенов', bodiesClean && logsClean, `bodies=${bodiesClean} logs=${logsClean}`);

  // C8: заголовки безопасности; CORS по списку; стек не раскрыт
  const probe = await http('GET', '/api/v1/cores', { token: u.token });
  const hd = probe.headers;
  const headersOk = hd['x-content-type-options'] === 'nosniff' && hd['x-frame-options'] === 'DENY' &&
    !!hd['referrer-policy'] && /frame-ancestors|default-src/.test(hd['content-security-policy'] ?? '') &&
    !('x-powered-by' in hd) && !/express|node\.js/i.test(hd['server'] ?? '');
  const evil = await fetch(`${BASE}/api/v1/auth/login`, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' }, signal: AbortSignal.timeout(10000) });
  const allowed = await fetch(`${BASE}/api/v1/auth/login`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' }, signal: AbortSignal.timeout(10000) });
  check('C8', 'nosniff/X-Frame-Options/Referrer-Policy/CSP на месте; Server/X-Powered-By стек не выдают; CORS чужому origin не открывается, свой — из env',
    headersOk && !String(evil.headers.get('access-control-allow-origin') ?? '').includes('evil') &&
    String(allowed.headers.get('access-control-allow-origin') ?? '') === 'http://localhost:5173',
    `nosniff=${hd['x-content-type-options']} frame=${hd['x-frame-options']} evil-acao=${evil.headers.get('access-control-allow-origin')} ok-acao=${allowed.headers.get('access-control-allow-origin')}`);

  // C9: пароли — только bcrypt/argon2 хеши в БД; наружу пароль не уходит
  const badHashes = psql("SELECT count(*) FROM users WHERE password_hash NOT LIKE '$2%' AND password_hash NOT LIKE '$argon2id$'");
  const cols = psql("SELECT string_agg(column_name,',') FROM information_schema.columns WHERE table_name='users'");
  const loginBodyClean = !/password/i.test(JSON.stringify(await login('admin@qnc.local', process.env.SEED_ADMIN_PASSWORD ?? 'Dev-Admin-Pass-2026!').then((r) => r.json)));
  check('C9', 'в БД только bcrypt/argon2id хеши, колонки с открытым паролем нет; ответы auth не содержат password',
    badHashes === '0' && !/\bpassword\b/.test(cols.replace('password_hash', '')) && loginBodyClean, `bad=${badHashes} cols=${cols.slice(0, 90)}`);

  // C10: телеметрия — чужой узел и битый уровень -> 400; разметка/управляющие символы не проходят
  const badNode = await http('POST', `/api/v1/cores/${coreId}/telemetry`, { token: u.token, body: { source: 'NX-99', level: 'INFO', code: 'X', value: '1 мс' }, headers: { 'Idempotency-Key': randomUUID() } });
  const badLevel = await http('POST', `/api/v1/cores/${coreId}/telemetry`, { token: u.token, body: { source: 'CORE', level: 'FATAL', code: 'X', value: '1 мс' }, headers: { 'Idempotency-Key': randomUUID() } });
  const markup = await http('POST', `/api/v1/cores/${coreId}/telemetry`, { token: u.token, body: { source: 'CORE', level: 'INFO', code: '<script>alert(1)</script>', value: '1 мс' }, headers: { 'Idempotency-Key': randomUUID() } });
  const telNow = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  const storedCodes = (telNow.json?.items ?? []).map((x) => x.code);
  const markupSafe = markup.status === 400 || !storedCodes.some((c) => /[<>&"'`\\]/.test(c)); // либо отказ, либо сохранено без разметки
  check('C10', 'чужой узел -> 400; битый уровень -> 400; управляющая разметка не попадает в хранилище (отказ или санитизация)',
    badNode.status === 400 && badLevel.status === 400 && markupSafe, `node=${badNode.status} level=${badLevel.status} markup=${markup.status}`);

  return { attacker };
}

// ================= D. мутационные пробы домена и CQRS =================

async function blockD(ctx) {
  const { u, coreId } = ctx;

  // D1: инварианты нарушаются прямым вызовом агрегата (внутри контейнера, через dist)
  const probeJs = `
    const { Core } = require('./dist/domain/core/core.js');
    const { Selection } = require('./dist/domain/core/value-objects.js');
    const out = {};
    const c = Core.create('probe', 'owner-probe', 'probe');
    try { c.setParticleCount(1000); out.particles = 'NOT_THROWN'; } catch (e) { out.particles = e.name; }
    try { c.setSliders({ speed: 9 }); out.speed = 'NOT_THROWN'; } catch (e) { out.speed = e.name; }
    try { Selection.from(['NX-01','NX-01']); out.dupSelection = 'NOT_THROWN'; } catch (e) { out.dupSelection = e.name; }
    c.selectNode('NX-02'); c.selectNode('NX-02');
    out.selectionLen = c.selection.length; // повтор идемпотентен -> 1
    console.log(JSON.stringify(out));`;
  let d1 = {};
  try { d1 = JSON.parse(compose(['exec', '-T', 'app', 'node', '-e', probeJs]).trim()); } catch (e) { d1 = { error: String(e).slice(0, 120) }; }
  check('D1', 'агрегат отказывает при прямом вызове: частицы 1000, темп 9, выбор с повтором; повтор select идемпотентен',
    d1.particles === 'DomainError' && d1.speed === 'DomainError' && d1.dupSelection === 'DomainError' && d1.selectionLen === 1,
    JSON.stringify(d1).slice(0, 140));

  // D2: правило НЕ в БД — прямая правка проходит в таблицу, но домен её не принимает при загрузке
  const sacrificial = await http('POST', '/api/v1/cores', { token: u.token, body: { name: 'для D2' }, headers: { 'Idempotency-Key': randomUUID() } });
  const sCore = sacrificial.json.id;
  psql(`UPDATE cores SET particle_count = 9999 WHERE id = '${sCore}'`); // правка в обход домена прошла (CHECK нет)
  const readAfterTamper = await http('GET', `/api/v1/cores/${sCore}`, { token: u.token });
  const writeAfterTamper = await http('POST', `/api/v1/cores/${sCore}/preset`, { token: u.token, body: { presetId: 'neuronal-calm' }, headers: { 'Idempotency-Key': randomUUID() } });
  check('D2', 'правка particle_count=9999 прямо в БД проходит (правило не в схеме), но домен отклоняет загрузку: чтение и команда -> 409 CONFLICT',
    readAfterTamper.status === 409 && writeAfterTamper.status === 409 && readAfterTamper.json?.error?.code === 'CONFLICT',
    `read=${readAfterTamper.status}(${readAfterTamper.json?.error?.code}) cmd=${writeAfterTamper.status}`);

  // D3: чтение не мутирует — версия и телеметрия не меняются от GET
  const before = await http('GET', `/api/v1/cores/${coreId}`, { token: u.token });
  const telBefore = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  for (let i = 0; i < 3; i++) await http('GET', `/api/v1/cores/${coreId}`, { token: u.token });
  const after = await http('GET', `/api/v1/cores/${coreId}`, { token: u.token });
  const telAfter = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  check('D3', 'GET состояния и лога не меняют ни version, ни число строк телеметрии',
    before.json.version === after.json.version && telBefore.text.length === telAfter.text.length,
    `v=${before.json.version}->${after.json.version}`);

  // D4: команда — загрузка агрегата + поведение + версионная запись (статически) и атомарность/сохранение выбора (поведенчески)
  const src = readFileSync(join(ROOT, 'src/application/core-commands.ts'), 'utf8');
  const staticOk = /findById/.test(src) && /updateWithVersion/.test(src) && /behavior\(core\)/.test(src);
  await http('POST', `/api/v1/cores/${coreId}/selection`, { token: u.token, body: { nodeId: 'NX-05' }, headers: { 'Idempotency-Key': randomUUID() } });
  const presetD4 = await http('POST', `/api/v1/cores/${coreId}/preset`, { token: u.token, body: { presetId: 'quantum-drift' }, headers: { 'Idempotency-Key': randomUUID() } });
  const d4behav = presetD4.status === 200 && presetD4.json.speed === 1.8 && presetD4.json.linkDensity === 0.7 &&
    presetD4.json.pulseHz === 2.2 && presetD4.json.topologyId === 'vortex' && presetD4.json.selection.includes('NX-05');
  check('D4', 'команда = загрузка + поведение агрегата + версионная запись; пресет меняет темп/плотность/частоту/топологию, выбор узлов сохраняет',
    staticOk && d4behav, `static=${staticOk} selection-after-preset=${JSON.stringify(presetD4.json?.selection)}`);

  // D5: домен чист — нет импортов инфраструктуры в src/domain
  const domainFiles = [];
  (function walk(dir) { for (const f of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.ts')) domainFiles.push(p); } })(join(ROOT, 'src/domain'));
  const badImports = domainFiles.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .map((l, i) => ({ l: l.trim(), f: f.replace(ROOT, ''), i }))
    .filter((x) => /^import .*from ['"](@nestjs|typeorm|ioredis|express|pg$|jsonwebtoken|node:http)/.test(x.l)));
  check('D5', 'в доменном слое нет импортов Nest/ORM/Redis/HTTP/JWT', badImports.length === 0, `файлов=${domainFiles.length} нарушений=${badImports.length}`);

  // D6: событие PresetApplied оставляет наблюдаемый след — строку телеметрии
  const telD6 = await http('GET', `/api/v1/cores/${coreId}/telemetry?limit=100`, { token: u.token });
  const codes = (telD6.json?.items ?? []).map((x) => x.code);
  check('D6', 'событие PresetApplied даёт наблюдаемый след: строка PRESET_QUANTUM_DRIFT в телеметрии',
    codes.includes('PRESET_QUANTUM_DRIFT'), `коды=${codes.slice(-5).join(',')}`);

  return { sCore };
}

// ================= E. воспроизводимость и гигиена =================

async function blockE() {
  // E1: lock-файл в репозитории; сборка образа через npm ci
  const lockOk = existsSync(join(ROOT, 'package-lock.json'));
  const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  check('E1', 'package-lock.json зафиксирован; Dockerfile ставит зависимости через npm ci (без сети «на глазок»)',
    lockOk && /npm ci/.test(dockerfile), `lock=${lockOk} npm-ci=${/npm ci/.test(dockerfile)}`);

  // E2: .env.example без значений секретов; .env в gitignore; боевого секрета в репо нет
  const envExample = readFileSync(join(ROOT, '.env.example'), 'utf8');
  const secretLines = envExample.split('\n').filter((l) => /^(JWT_SECRET|SEED_ADMIN_PASSWORD|SEED_USER_PASSWORD|DB_PASSWORD)=.+$/.test(l.trim()));
  const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
  let trackedEnv = '';
  try { trackedEnv = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => /(^|\/)\.env$/.test(f)).join(','); } catch { /* вне git */ }
  check('E2', '.env.example есть и без значений секретов; .env в .gitignore; файл .env не отслеживается git',
    secretLines.length === 0 && /\.env/.test(gitignore) && trackedEnv === '', `secret-lines=${secretLines.length} tracked=${trackedEnv || 'нет'}`);

  // E3: миграция применена на пустую БД (после down -v в A-блоке); synchronize отсутствует
  const migrations = psql('SELECT count(*) FROM schema_migrations');
  const syncHits = (() => { try { return execFileSync('findstr', ['/s', '/i', 'synchronize:', join(ROOT, 'src')], { encoding: 'utf8' }); } catch { return ''; } })();
  check('E3', 'миграции применены на пустую БД (schema_migrations заполнена); synchronize в коде нет',
    Number(migrations) >= 1 && !/synchronize:\s*true/.test(syncHits), `migrations=${migrations}`);

  // E4: контейнер app не от root; порты db/redis наружу не опубликованы
  const uid = compose(['exec', '-T', 'app', 'id', '-u']).trim();
  let psText = ''; try { psText = compose(['ps', '--format', '{{.Service}} {{.Ports}}']); } catch { /* ок */ }
  const dbRedisPublished = /db .*0\.0\.0\.0:5432|redis .*0\.0\.0\.0:6379/.test(psText);
  check('E4', 'app работает не от root (uid != 0); порты PostgreSQL и Redis наружу не опубликованы',
    uid !== '' && uid !== '0' && !dbRedisPublished, `uid=${uid} ports=${psText.replace(/\n/g, ' | ').slice(0, 140)}`);

  // E5: лог ошибки связан с ответом по requestId
  const bad = await http('POST', '/api/v1/cores', { token: (await freshUser()).token, body: { name: '' }, headers: { 'Idempotency-Key': randomUUID() } });
  const rid = bad.json?.error?.requestId;
  let logs = ''; try { logs = compose(['logs', '--tail', '200', '--no-color', 'app']); } catch { /* ок */ }
  check('E5', 'структурный лог содержит requestId из ответа клиенту (ошибка в логах связана с ответом)',
    !!rid && logs.includes(rid), `requestId=${String(rid).slice(0, 12)}... в логах=${logs.includes(String(rid))}`);
}

// ================= main =================

async function main() {
  const skipUp = process.argv.includes('--skip-up');
  console.log(`приёмка: ${BASE} (skip-up=${skipUp})`);
  await blockA(skipUp);
  if (!results.find((r) => r.id.startsWith('A'))?.pass) {
    check('A*', 'стенд не поднялся — блоки B–E пропущены', false, 'см. A1');
  } else {
    const ctx = await blockB();
    await blockC(ctx);
    await blockD(ctx);
    await blockE();
  }

  writeFileSync(join(HERE, 'results.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, total: results.length, failures, results }, null, 2));
  console.log(`\nитог: ${results.length - failures}/${results.length} проверок пройдено, провалов: ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('авария приёмки:', e?.message ?? e); writeFileSync(join(HERE, 'results.json'), JSON.stringify({ error: String(e), results }, null, 2)); process.exit(2); });
