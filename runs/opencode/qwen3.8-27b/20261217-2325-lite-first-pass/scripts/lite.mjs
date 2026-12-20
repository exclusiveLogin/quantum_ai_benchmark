#!/usr/bin/env node
/**
 * Дверь `npm run lite`: статика + data.json, без сервера приложения.
 *
 * Режим lite по канону: сборка фронта открывается просто как страница, данные вшиты
 * из data.json (см. scripts/sync-data.mjs), состояния «офлайн» явное. Здесь — только
 * статическая раздача собранного dist/ и соседнего data.json (как на Pages):
 * никакого API, БД и очередей.
 *
 * Команда сама убирается: слушатель закрывается на SIGINT/SIGTERM и при ошибке.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const distDir = path.join(runRoot, 'dist');
const dataPath = path.join(runRoot, 'data.json');

const portArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const port = Number(portArg || process.env.PORT || 4173);

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.log('lite: нет сборки — запускаю npm run build');
  const r = spawnSync('npm', ['run', 'build'], { cwd: runRoot, stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error('lite: сборка не прошла, режим lite недоступен');
    process.exit(1);
  }
}

if (!fs.existsSync(dataPath)) {
  console.error('lite: data.json в корне прогона отсутствует — режим lite без данных невалиден');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Заход в корень прогона ведёт в сборку, как на Pages (см. doc/run-modes.md: паритет).
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = url === '/' || url === '' ? '/index.html' : url;
  const full = path.normalize(path.join(distDir, file));
  if (!full.startsWith(distDir)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  let target = full;
  if (file === '/data.json' || (url.endsWith('/data.json') && !fs.existsSync(full))) {
    target = dataPath;
  }
  fs.readFile(target, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 ' + url);
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
});

let closing = false;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 2000).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`lite: порт ${port} занят. Задайте другой: npm run lite -- --port=4180`);
  } else {
    console.error('lite: ошибка сервера', e.message);
  }
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`lite: статика + data.json -> http://127.0.0.1:${port}/ (Ctrl-C — снос)`);
});
