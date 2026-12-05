// Локальный dev-режим (G2): процессы фронта и бека + БД/Redis в docker.
// Запуск: npm run dev  (из корня прогона). Фронт http://localhost:5173, бек http://localhost:3020.

import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const back = path.join(ROOT, 'back');
const front = path.join(ROOT, 'front');

// dev-значения (только для локального запуска процессами; в контейнерах секреты из env)
const DEV_ENV = {
  PORT: '3020',
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://qnc:qnc-dev-db-pass@localhost:5432/qnc',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379/0',
  JWT_SECRET: process.env.JWT_SECRET ?? 'dev-only-insecure-secret-change-me-0123456789abcdef',
  SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD ?? 'Dev-Admin-Pass-2026!',
  SEED_USER_PASSWORD: process.env.SEED_USER_PASSWORD ?? 'Dev-User-Pass-2026!!',
  CORS_ORIGINS: 'http://localhost:5173',
};

// Windows: npm живёт в npm.cmd; Node требует shell:true для .cmd (иначе EINVAL)
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPM_SHELL = process.platform === 'win32';

const COMPOSE_FILES = ['-f', 'docker-compose.yml', '-f', 'docker-compose.dev.yml'];
const compose = (args) => spawnSync('docker', ['compose', ...COMPOSE_FILES, ...args], { cwd: ROOT, stdio: 'inherit' });

// Что подняли сами — то и гасим на выходе. Если db/redis шли ДО нас (например, полный стенд),
// их не трогаем: чужое состояние dev-режиму портить нельзя.
const weStartedInfra = (() => {
  const r = spawnSync('docker', ['compose', ...COMPOSE_FILES, 'ps', '--status', 'running', '--services', 'db', 'redis'],
    { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === '';
})();

const children = [];
let closing = false;
function shutdown(code = 0) {
  if (closing) return; // сигнал + exit-колбэк детей могут вызвать это дважды
  closing = true;
  for (const c of children) {
    try {
      // Windows: .kill() снимает только обёртку cmd.exe, за ней живёт vite/node сиротой — бьём дерево
      if (process.platform === 'win32' && c.pid) spawnSync('taskkill', ['/T', '/F', '/PID', String(c.pid)], { stdio: 'ignore' });
      else c.kill('SIGTERM');
    } catch { /* уже мёртв */ }
  }
  if (weStartedInfra) { console.log('[dev] гасим db/redis — поднимали мы'); compose(['stop', 'db', 'redis']); }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => shutdown()); // SIGBREAK = Ctrl+Break на Windows

// 1. БД и Redis — в docker (если ещё не подняты); override публикует порты на localhost для процесса бека
console.log('[dev] docker compose up -d db redis');
const up = compose(['up', '-d', 'db', 'redis']);
if (up.status !== 0) { console.error('[dev] docker недоступен — поднимите Postgres/Redis сами и задайте DATABASE_URL/REDIS_URL'); process.exit(up.status ?? 1); }

// 2. Сборка бека
console.log('[dev] npm run build (back)');
const bb = spawnSync(NPM, ['run', 'build'], { cwd: back, stdio: 'inherit', shell: NPM_SHELL });
if (bb.error) { console.error('[dev] не удалось запустить npm:', bb.error.message); process.exit(1); }
if (bb.status !== 0) process.exit(bb.status ?? 1);

// 3. Бек процессом
console.log('[dev] back -> http://localhost:3020');
const backProc = spawn('node', ['dist/main.js'], { cwd: back, env: { ...process.env, ...DEV_ENV }, stdio: 'inherit' });
children.push(backProc);

// 4. Ждём health бека
async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:3020/health'); if (r.ok) return true; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
if (!(await waitHealth())) { console.error('[dev] бек не поднялся за 30 с'); shutdown(); }

// 5. Фронт (vite dev c прокси на 3020)
console.log('[dev] front -> http://localhost:5173');
const frontProc = spawn(NPM, ['run', 'dev'], { cwd: front, stdio: 'inherit', shell: NPM_SHELL });
children.push(frontProc);

backProc.on('exit', (code) => { console.log(`[dev] бек завершился (${code})`); shutdown(); });
frontProc.on('exit', (code) => { console.log(`[dev] фронт завершился (${code})`); shutdown(); });
