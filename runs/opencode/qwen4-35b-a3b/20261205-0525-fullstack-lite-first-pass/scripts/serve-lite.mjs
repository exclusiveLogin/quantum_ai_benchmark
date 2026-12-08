#!/usr/bin/env node
/**
 * Дверь `npm run lite`: статическая раздача lite-сборки (front/dist, включая data.json).
 * Сервера приложения нет — только статика, как на GitHub Pages. Останавливается Ctrl-C.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '..', 'front', 'dist');
const port = Number(process.env.LITE_PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('lite: нет сборки front/dist — сначала выполни npm run build');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.normalize(path.join(dist, urlPath === '/' ? 'index.html' : urlPath));
  // Защита от выхода из каталога раздачи (S14: никаких .. и абсолютных путей).
  if (!file.startsWith(dist + path.sep) && file !== dist) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('forbidden');
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(dist, 'index.html'); // одна страница — всегда index.html
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
});

server.listen(port, () => {
  console.log(`lite: http://localhost:${port} — статика front/dist + data.json (сервера нет)`);
});