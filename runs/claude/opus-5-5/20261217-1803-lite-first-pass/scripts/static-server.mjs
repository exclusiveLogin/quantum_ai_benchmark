/**
 * Минимальная статическая раздача на node:http — без зависимостей, чтобы режим lite и приёмка
 * поднимались без сети. Раздаёт каталог `root` под префиксом `mount` (например `/<путь прогона>/dist/`),
 * так проверяется открытие сборки из вложенного пути, а не от корня сайта.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

/** MIME по расширению: браузер отказывается исполнять модуль с неверным типом. */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * Поднимает раздачу.
 * @param {{root: string, mount?: string, port?: number, host?: string}} opts каталог, префикс URL, порт (0 — любой свободный)
 * @returns {Promise<{url: string, close: () => Promise<void>, misses: string[]}>} адрес входа, закрытие и список 404
 */
export async function serveStatic({ root, mount = '/', port = 0, host = '127.0.0.1' }) {
  const prefix = mount.endsWith('/') ? mount : mount + '/';
  const misses = [];
  const server = createServer(async (req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === prefix.slice(0, -1)) {
      res.writeHead(301, { Location: prefix });
      res.end();
      return;
    }
    if (!url.startsWith(prefix)) {
      misses.push(url);
      res.writeHead(404);
      res.end('not found');
      return;
    }
    let rel = url.slice(prefix.length) || 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(root, rel));
    if (!file.startsWith(normalize(root + sep)) && file !== normalize(root)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const st = await stat(file);
      if (!st.isFile()) throw new Error('not a file');
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      misses.push(url);
      res.writeHead(404);
      res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://${host}:${actualPort}${prefix}`,
    misses,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
