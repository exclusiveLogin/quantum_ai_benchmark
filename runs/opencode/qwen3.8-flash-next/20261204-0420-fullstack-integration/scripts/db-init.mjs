#!/usr/bin/env node
// Одна команда наката схемы и дампа (канон «самодостаточность», doc/target-run.md).
// С нуля: том БД удаляется, контейнеры пересобираются; при старте app миграции
// back/migrations/001_init.sql применяются штатным migrator'ом, затем сеется каталог и пользователи.
// Ручной «накат в psql» не требуется нигде. Запуск из корня папки прогона: npm run db:init
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEALTH = 'http://127.0.0.1:3020/health'; // app из docker-compose.yml

// node:http вместо fetch: keep-alive сокеты undici не дают процессу выйти чисто,
// а process.exit() на Windows с ними гоняет с libuv (ассерт uv_async_send).
const healthy = () => new Promise((resolve) => {
  const req = http.get(HEALTH, { agent: false, timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.on('error', () => resolve(false));
  req.setTimeout(2000, () => { req.destroy(); resolve(false); });
});

const run = (args) => spawnSync('docker', ['compose', ...args], { cwd: ROOT, stdio: 'inherit' });

async function main() {
  console.log('[db:init] docker compose down -v — том БД с нуля');
  let r = run(['down', '-v', '--remove-orphans']);
  if (r.status !== 0) return r.status ?? 1;

  console.log('[db:init] docker compose up -d --build — миграции и seed выполнит app при старте');
  r = run(['up', '-d', '--build']);
  if (r.status !== 0) return r.status ?? 1;

  // ждём, пока migrator отработает и app откроет health (макс. 3 минуты)
  for (let i = 0; i < 90; i++) {
    if (await healthy()) { console.log(`[db:init] готово: ${HEALTH} -> 200, схема и данные на месте`); return 0; }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  console.error('[db:init] app не стал healthy за 3 минуты — смотри docker compose logs app');
  return 1;
}

process.exitCode = await main(); // без process.exit(): пусть событийный цикл завершится сам
