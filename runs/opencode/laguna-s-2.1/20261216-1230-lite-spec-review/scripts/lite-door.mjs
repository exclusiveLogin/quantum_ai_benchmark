#!/usr/bin/env node
/**
 * Каноническая дверь `npm run lite` для папки прогона.
 *
 * Одна команда: при необходимости ставит зависимости, собирает фронт и раздаёт
 * статику + `data.json`. Отдельный `npm install` / `npm run build` перед запуском
 * не нужен. Сервера приложения нет — это тот же режим, что уходит на Pages.
 *
 * Скрипт кладётся ВНУТРЬ прогона (`scripts/lite-door.mjs`), чтобы папка оставалась
 * самодостаточной и не ссылалась на стенд.
 *
 * Запуск из корня прогона:
 *   npm run lite
 *   npm run lite -- --port 5188
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const win = process.platform === 'win32';

const arg = (name, fallback) => {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const isFile = (p) => {
  try { return fs.statSync(p).isFile(); } catch { return false; }
};
const isDir = (p) => {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
};

/** Фронт: `front/` если частей две, иначе корень прогона. */
function frontDir() {
  if (isFile(path.join(runRoot, 'front', 'index.html'))) return path.join(runRoot, 'front');
  return runRoot;
}

/** Каталог готовой сборки. */
function distDir() {
  for (const dir of [path.join(runRoot, 'front', 'dist'), path.join(runRoot, 'dist')]) {
    if (isFile(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

function npm(args, cwd) {
  return spawnSync('npm', args, { cwd, stdio: 'inherit', shell: win, timeout: 600000 });
}

/** Ставит зависимости фронта, если `node_modules` ещё нет. */
function ensureInstall(dir) {
  if (isDir(path.join(dir, 'node_modules'))) return true;
  const lock = isFile(path.join(dir, 'package-lock.json'));
  console.log(`lite: ставлю зависимости (${lock ? 'npm ci' : 'npm install'}) в ${path.relative(runRoot, dir) || '.'}`);
  const r = npm([lock ? 'ci' : 'install', '--no-audit', '--no-fund'], dir);
  return r.status === 0;
}

/** Собирает фронт, если `dist/index.html` ещё нет. */
function ensureBuild(dir) {
  if (distDir()) return true;
  const pkgPath = path.join(dir, 'package.json');
  if (!isFile(pkgPath)) {
    console.error('lite: нет package.json фронта — собирать нечем');
    return false;
  }
  let scripts = {};
  try { scripts = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).scripts || {}; } catch { /* ниже скажем */ }
  if (!scripts.build) {
    console.error('lite: нет двери build — сборку не из чего получить');
    return false;
  }
  console.log('lite: сборки нет — запускаю npm run build');
  const r = npm(['run', 'build'], dir);
  if (r.status !== 0 || !distDir()) {
    console.error('lite: сборка не прошла, режим lite недоступен');
    return false;
  }
  return true;
}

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
  '.map': 'application/map+json; charset=utf-8',
};

const front = frontDir();
if (!ensureInstall(front) || !ensureBuild(front)) process.exit(1);

const dist = distDir();
const dataRoot = path.join(runRoot, 'data.json');
const port = Number(arg('port', process.env.PORT || process.env.LITE_PORT || 5178));
const host = arg('host', '127.0.0.1');

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  // data.json в корне прогона — источник lite; если сборка его не скопировала, отдаём корневой файл.
  if (url === '/data.json' || url.endsWith('/data.json')) {
    const inDist = path.join(dist, 'data.json');
    const file = isFile(inDist) ? inDist : dataRoot;
    if (!isFile(file)) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end('{"error":"data.json отсутствует"}');
      return;
    }
    res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
    return;
  }

  let file = path.normalize(path.join(dist, url === '/' ? 'index.html' : url));
  if (!file.startsWith(dist)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (isDir(file)) file = path.join(file, 'index.html');
  if (!isFile(file)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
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
    console.error(`lite: порт ${port} занят. Задайте другой: npm run lite -- --port 5188`);
  } else {
    console.error('lite: ошибка сервера', e.message);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`lite: http://${host}:${port}/  (статика + data.json, без сервера; Ctrl-C — стоп)`);
});