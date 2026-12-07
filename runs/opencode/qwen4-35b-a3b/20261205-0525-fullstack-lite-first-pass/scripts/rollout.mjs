#!/usr/bin/env node
/**
 * F1 — раскатка процессом: сборка → миграции → запуск → готовность → smoke.
 * Порядок задокументирован в README.md прогона и выполняется этим скриптом.
 *
 *   1. сборка      — npm run build (front + back, exit 0);
 *   2. миграции    — накатываются самим сервисом при старте (идемпотентный
 *                    раннер, таблица schema_migrations; повторный запуск
 *                    не меняет данные дважды — F2);
 *   3. запуск      — docker compose up -d --build (фронт, приложение, БД, Redis, очередь);
 *   4. готовность  — опрос /health/ready через фронт до 200 (БД и Redis отвечают);
 *   5. smoke       — вход демо-аккаунтом, GET /scene, версия в /health.
 *
 * Повторный запуск не ломает состояние (миграции идемпотентны, up — без down).
 * Парный снос стенда: `npm run down` (docker compose down -v --remove-orphans).
 *
 * Коды выхода: 0 — стенд поднят и smoke зелёный; 1 — провален шаг (какой — в выводе).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.resolve(here, '..');

// Хост-порт фронта: как в compose — FRONT_PORT из .env (по умолчанию 8080).
function frontPort() {
  try {
    const env = fs.readFileSync(path.join(runDir, '.env'), 'utf8');
    const m = env.match(/^\s*FRONT_PORT\s*=\s*(\d+)/m);
    if (m) return m[1];
  } catch { /* .env может отсутствовать — значение по умолчанию */ }
  return '8080';
}
const base = `http://localhost:${frontPort()}`;

function step(name) {
  console.log(`\n=== раскатка: ${name} ===`);
}

function fail(stepName, detail) {
  console.error(`\nРАСКАТКА ПРОВАЛЕНА на шаге «${stepName}»: ${detail}`);
  console.error('диагностика: docker compose logs <сервис>; снос стенда: npm run down');
  process.exit(1);
}

// --- 1. Сборка ---------------------------------------------------------------
step('сборка (front + back)');
const build = spawnSync('npm', ['run', 'build'], { cwd: runDir, stdio: 'inherit', shell: process.platform === 'win32' });
if (build.status !== 0) fail('сборка', `npm run build — код ${build.status}`);

// --- 2–3. Запуск (миграции — внутри сервиса при старте) ----------------------
step('запуск (docker compose up -d --build; миграции накатятся сами)');
const up = spawnSync('docker', ['compose', 'up', '-d', '--build'], { cwd: runDir, stdio: 'inherit' });
if (up.status !== 0) fail('запуск', `docker compose up — код ${up.status}`);

// --- 4. Готовность -----------------------------------------------------------
step('готовность (/health/ready через фронт)');
const deadline = Date.now() + 150_000;
let ready = false;
let lastErr = '';
while (Date.now() < deadline) {
  try {
    const res = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(3000) });
    const body = await res.json();
    if (res.status === 200 && body.status === 'ready') { ready = true; break; }
    lastErr = `HTTP ${res.status} ${JSON.stringify(body)}`;
  } catch (e) {
    lastErr = e instanceof Error ? e.message : String(e);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
if (!ready) fail('готовность', `/health/ready не ответил ready за 150 c (${lastErr})`);
console.log('готовность: /health/ready -> ready');

// --- 5. Smoke -----------------------------------------------------------------
step('smoke (вход демо-аккаунтом, /scene, /health)');
try {
  const health = await (await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) })).json();
  if (health.status !== 'ok' || !health.version) fail('smoke', `/health без статуса/версии: ${JSON.stringify(health)}`);
  console.log(`smoke: /health version=${health.version}`);

  const loginRes = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'observer@qnc.local', password: 'qnc-dev-pass-1' }),
    signal: AbortSignal.timeout(5000),
  });
  const login = await loginRes.json();
  if (!loginRes.ok || !login.accessToken) fail('smoke', `вход демо-аккаунтом: HTTP ${loginRes.status} ${JSON.stringify(login)}`);
  console.log(`smoke: вход ${login.user.email} (роль ${login.user.role})`);

  const sceneRes = await fetch(`${base}/api/v1/scene`, {
    headers: { Authorization: `Bearer ${login.accessToken}` },
    signal: AbortSignal.timeout(5000),
  });
  const scene = await sceneRes.json();
  if (!sceneRes.ok || !Array.isArray(scene.nodes) || scene.nodes.length !== 8) {
    fail('smoke', `/scene: HTTP ${sceneRes.status}, узлов ${scene.nodes?.length ?? '?'}`);
  }
  console.log(`smoke: /scene — узлов ${scene.nodes.length}, пресетов ${scene.presets.length}`);
} catch (e) {
  fail('smoke', e instanceof Error ? e.message : String(e));
}

console.log('\nРАСКАТКА ЗЕЛЁНАЯ: стенд поднят, smoke пройден.');
console.log('парный снос: npm run down (docker compose down -v --remove-orphans)');
