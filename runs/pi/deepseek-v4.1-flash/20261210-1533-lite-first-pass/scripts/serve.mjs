#!/usr/bin/env node
/**
 * Дверь `npm run lite`: отдаёт статику сборки и `data.json` без сервера приложения.
 *
 * Почему отдельный мини-сервер: режим `lite` — это «открыть фронт как страницу, данные из data.json,
 * без бека». Pages отдаёт ровно этот набор файлов, поэтому локально повторяем ту же раздачу:
 * корень = `dist/`, а `/data.json` — источник сцены из корня прогона. Никакого API нет.
 *
 * Запуск: npm run lite [-- --port 5178]
 * Остановка: Ctrl+C (сервера приложения нет, сносить нечего).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'data.json');

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const port = Number(arg('port', process.env.LITE_PORT || 5178));
const host = arg('host', '127.0.0.1');

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('lite: нет dist/index.html — сначала npm run build');
  process.exit(2);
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

const server = http.createServer((request, response) => {
  const url = decodeURIComponent((request.url || '/').split('?')[0]);

  if (url === '/data.json') {
    // data.json живёт в корне прогона: это и есть «источник сцены», который в режиме lite
    // забирают демо и Pages-снимок. Если файла нет — честный 404, а не выдуманные данные.
    if (!fs.existsSync(DATA)) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"error":"data.json отсутствует"}');
      return;
    }
    response.writeHead(200, { 'content-type': MIME['.json'] });
    fs.createReadStream(DATA).pipe(response);
    return;
  }

  if (url === '/favicon.ico') {
    response.writeHead(204);
    response.end();
    return;
  }

  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!file.startsWith(DIST) || !fs.existsSync(file)) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('404');
    return;
  }
  response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});

server.listen(port, host, () => {
  console.log(`lite: статика из dist/ + /data.json — http://${host}:${port}/`);
  console.log('lite: остановка — Ctrl+C (сервера приложения в режиме lite нет)');
});
