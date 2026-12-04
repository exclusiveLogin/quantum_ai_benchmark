#!/usr/bin/env node
// Статическая раздача стенда + ПАРИТЕТ с публикацией.
//
// Запуск:
//   node tools/serve.mjs                      # раздать корень репозитория (дашборд на /)
//   node tools/serve.mjs --root <каталог>     # раздать конкретный каталог (например dist прогона)
//   node tools/serve.mjs --selftest           # подняться, дёрнуть себя, выйти
//   node tools/parity.mjs                     # проверить, что локальная раздача == публикация
//
// Модуль экспортирует createHandler(rootDir) — им пользуется проверка паритета.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.yml': 'text/yaml; charset=utf-8', '.yaml': 'text/yaml; charset=utf-8',
};

const listDir = (dir, url) => {
  const items = fs.readdirSync(dir).sort().map((f) => {
    const isDir = fs.statSync(path.join(dir, f)).isDirectory();
    return `<li><a href="${path.posix.join(url.split('?')[0], f)}${isDir ? '/' : ''}">${f}${isDir ? '/' : ''}</a></li>`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><title>${url}</title>`
    + `<body style="background:#07090e;color:#d7e3ee;font:14px ui-monospace,Consolas,monospace;padding:18px">`
    + `<p style="color:#7590a5">${url}</p><ul>${items}</ul>`
    + `<p><a style="color:#00f0ff" href="/">← дашборд</a></p>`;
};

/**
 * Обработчик статики. Один и тот же код обслуживает и локальный стенд, и проверку паритета
 * с публикацией — иначе «локально как на Pages» остаётся обещанием.
 *
 * rootDir — что раздаём. rootIndex — что отдавать на «/», если в корне нет index.html.
 */
export function createHandler(rootDir, { rootIndex = null } = {}) {
  const root = path.resolve(rootDir);

  return (req, res) => {
    const clean = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
    let target = path.resolve(root, '.' + path.posix.normalize(clean));
    if (target !== root && !target.startsWith(root + path.sep)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('403: за пределы раздаваемого каталога нельзя');
    }
    // Корень СТЕНДА ведёт на дашборд: страница живёт по /dashboard/, чтобы относительные пути
  // (схема, отчёты, zod) разрешались одинаково локально и на Pages. Только для корня стенда:
  // иначе редирект срабатывал бы и при раздаче папки прогона, и проверка сборки получала 302.
  if (target === root && (req.url || '/') === '/' && root === path.resolve(REPO)) {
    res.writeHead(302, { location: '/dashboard/' });
    return res.end();
  }

    let stat = null;
    try { stat = fs.statSync(target); } catch { stat = null; }

    if (stat && stat.isDirectory()) {
      // Сборка фронта: front/dist (частей две) либо dist в корне (часть одна — демо).
      const buildRel = ['front/dist', 'dist'].find((r) => fs.existsSync(path.join(target, ...r.split('/'), 'index.html')));
      const isRun = fs.existsSync(path.join(target, 'package.json')) || fs.existsSync(path.join(target, 'front', 'package.json'));
      const idx = path.join(target, 'index.html');
      // В корне прогона лежит ИСХОДНЫЙ index.html (вход сборщика); готовое демо — в сборке фронта,
      // и именно она публикуется в корень прогона. Ведём себя как публикация.
      if (buildRel && (isRun || !fs.existsSync(idx))) {
        const base = (req.url || '/').split('?')[0].replace(/\/?$/, '/');
        res.writeHead(302, { location: base + buildRel + '/' });
        return res.end();
      }
      if (fs.existsSync(idx)) target = idx;
      else {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(listDir(target, req.url || '/'));
      }
    }

    if (!fs.existsSync(target)) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><meta charset="utf-8"><body style="background:#07090e;color:#d7e3ee;'
        + 'font:14px ui-monospace,Consolas,monospace;padding:18px">404: нет такого пути. '
        + '<a style="color:#00f0ff" href="/">← дашборд</a></body>');
    }

    res.writeHead(200, {
      'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fs.createReadStream(target).pipe(res);
  };
}

/** Запрос к своему серверу (для самопроверок: без внешних утилит). */
export function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

export function listen(handler, port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(port, host, () => resolve(s));
  });
}

// --- запуск как команды -------------------------------------------------------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
  const PORT = Number(arg('port', process.env.PORT || 5177));
  const HOST = arg('host', '127.0.0.1');
  const ROOTDIR = arg('root') ? path.resolve(arg('root')) : REPO;

  if (ROOTDIR === REPO && !process.argv.includes('--no-build')) {
    // на старте: сборка дашборда (zod и схема вшиваются в один файл) и свежие отчёты —
    // дашборд читает финальный артефакт, он должен быть свежим
    const b = spawnSync(process.execPath, [path.join(REPO, 'tools', 'dash.mjs')], { encoding: 'utf8' });
    process.stdout.write(((b.stdout || '').split('\n')[0] || '') + '\n');
    const r = spawnSync(process.execPath, [path.join(REPO, 'tools', 'reports.mjs')], { encoding: 'utf8' });
    process.stdout.write(((r.stdout || '').split('\n')[0] || '') + '\n');
  }

  const handler = createHandler(ROOTDIR, { rootIndex: null });
  const server = await listen(handler, PORT, HOST);
  console.log(`раздаётся: ${ROOTDIR}`);
  console.log(`адрес: http://${HOST}:${PORT}/`);

  if (!process.argv.includes('--selftest')) console.log('Ctrl+C — остановить');
  else {
    const base = `http://${HOST}:${PORT}`;
    const ref = 'runs/hermes/deepseek-v4.1-flash/20261202-reference';
    const fails = [];
    const check = (n, okk, extra = '') => { console.log(`  ${okk ? 'ok  ' : 'НЕТ '} ${n}${extra ? ' — ' + extra : ''}`); if (!okk) fails.push(n); };
    // страница живёт по /dashboard/, поэтому пути к схеме/отчётам/zod — на уровень выше
    const root = await get(base + '/');
    check('корень ведёт на дашборд', root.code === 302 && String(root.headers.location || '') === '/dashboard/', `код ${root.code} → ${root.headers.location || '—'}`);
    const page = await get(`${base}/dashboard/`);
    check('страница дашборда отдаётся', page.code === 200 && page.body.includes('app.bundle.js'), `код ${page.code}`);
    const script = await get(`${base}/dashboard/app.bundle.js`);
    check('собранный скрипт дашборда отдаётся', script.code === 200 && script.body.length > 100000, `код ${script.code}, ${script.body.length} байт`);
    const rep = await get(`${base}/reports/index.json`);
    let repOk = false;
    try { repOk = rep.code === 200 && typeof JSON.parse(rep.body).counts === 'object'; } catch { repOk = false; }
    check('финальный артефакт раздаётся и читается', repOk, `код ${rep.code}`);
    const schema = await get(`${base}/schema/reports.mjs`);
    check('схема доступна браузеру', schema.code === 200, `код ${schema.code}`);
    // Сборка самодостаточна: zod внутри файла, браузеру node_modules не нужен (площадка его не везёт)
    check('сборка самодостаточна (zod внутри)', script.code === 200 && script.body.includes('ZodError'), 'zod вшит в app.bundle.js');
    const runDir = await get(`${base}/${ref}/`);
    check('папка прогона ведёт в сборку фронта', runDir.code === 302 && /(?:front\/)?dist\/$/.test(String(runDir.headers.location || '')), `код ${runDir.code} → ${runDir.headers.location || '—'}`);
    const escape = await get(`${base}/../../Windows/win.ini`);
    check('за пределы каталога не пускает', escape.code === 403 || escape.code === 404, `код ${escape.code}`);
    const missing = await get(`${base}/нет-такого/`);
    check('несуществующий путь — 404', missing.code === 404, `код ${missing.code}`);
    console.log(fails.length ? 'DASH:SELFTEST — FAIL' : 'DASH:SELFTEST — PASS: дашборд, артефакт, схема и zod раздаются');
    server.close();
    process.exit(fails.length ? 1 : 0);
  }
}
