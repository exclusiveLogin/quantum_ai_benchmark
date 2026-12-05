#!/usr/bin/env node
// clickthrough — протокол прокликивания по spec/ACCEPTANCE.md.
//
// Что даёт на каждом шаге: пару кадров до/после, признак «состояние изменилось»,
// дельту ошибок консоли и замеры. Это ПОСТАВЩИК ДОКАЗАТЕЛЬСТВ для судьи и грубая
// машина отсева: клик, который ни на что не влияет, — провал по определению
// самого канона, и он ловится здесь, а не «на глаз».
//
// Изменение считается по ФИНГЕРПРИНТУ состояния (текст + структура + цвета панелей +
// пиксели canvas), а не по декодированию PNG: это устойчивее и не требует зависимостей.
// Кадры всё равно сохраняются — их читает судья.
//
// Запуск:
//   node audit/clickthrough.mjs --dir <собранное приложение> [--steps audit/steps.json]
//        [--out <каталог кадров>] [--modules <node_modules с playwright>] [--exe <браузер>]
//        [--only <id,id>] [--json <файл>]

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const HERE = path.dirname(fileURLToPath(import.meta.url));
// Флаги --exe/--modules падают на переменные окружения: так канонические команды
// (`npm run selfcheck`, `npm run audit`) работают без длинных аргументов.
const ENV_FALLBACK = { exe: ['CHROME_PATH', 'PW_EXE'], modules: ['PW_MODULES'] };
const arg = (n, d = null) => {
  const i = process.argv.indexOf('--' + n);
  if (i > 0 && process.argv[i + 1]) return process.argv[i + 1];
  for (const e of ENV_FALLBACK[n] || []) if (process.env[e]) return process.env[e];
  return d;
};

function serve(dir) {
  const s = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    let f = path.join(dir, u === '/' ? 'index.html' : u);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) {
      if (path.extname(u)) { res.writeHead(404); res.end(); return; }
      f = path.join(dir, 'index.html');
    }
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s, port: s.address().port })));
}

function loadPlaywright(modulesDir) {
  // Полный playwright или его ядро: прогоны ставят разное. С ядром браузер задаётся --exe.
  const tryReq = (req) => {
    try { return req('playwright'); } catch { return req('playwright-core'); }
  };
  if (modulesDir) return tryReq(createRequire(path.join(path.resolve(modulesDir), 'package.json')));
  return tryReq(createRequire(import.meta.url));
}

// Фингерпринт состояния страницы: текст, структура, цвета панелей, пиксели canvas.
async function fingerprint(page) {
  const raw = await page.evaluate(() => {
    const parts = [];
    parts.push('t:' + (document.body.innerText || '').replace(/\s+/g, ' ').trim().length);
    parts.push('n:' + document.querySelectorAll('body *').length);
    const html = document.body.innerHTML || '';
    parts.push('h:' + html.length);
    const bgs = [];
    for (const el of document.querySelectorAll('body > *, main > *')) {
      const st = getComputedStyle(el);
      bgs.push(st.backgroundColor + '|' + st.color);
    }
    parts.push('c:' + bgs.join(';'));
    for (const cv of document.querySelectorAll('canvas')) {
      try {
        const small = document.createElement('canvas');
        small.width = 32; small.height = 32;
        const g = small.getContext('2d');
        g.drawImage(cv, 0, 0, 32, 32);
        const d = g.getImageData(0, 0, 32, 32).data;
        let acc = 0;
        for (let i = 0; i < d.length; i += 4) acc = (acc * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) % 2147483647;
        parts.push('p:' + acc);
      } catch (e) { parts.push('p:err'); }
    }
    return parts.join('#');
  });
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

// Замер контраста сцены: |чернила − фон| по пикселям canvas.
async function measureContrast(page) {
  return page.evaluate(() => {
    const cv = document.querySelector('canvas');
    if (!cv) return null;
    const g = cv.getContext('2d');
    const w = Math.min(cv.width, 400), h = Math.min(cv.height, 300);
    const d = g.getImageData(0, 0, w, h).data;
    const lum = (r, gg, b) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b);
    };
    const hist = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4);
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    const sorted = [...hist.entries()].sort((a, b) => b[1] - a[1]);
    const parse = (k) => k.split(',').map(v => v * 17);
    const bg = parse(sorted[0][0]);
    let ink = null, best = 0;
    for (const [k] of sorted.slice(1, 40)) {
      const c = parse(k);
      const diff = Math.abs(lum(...c) - lum(...bg));
      if (diff > best) { best = diff; ink = c; }
    }
    return ink ? { ink_vs_bg: +best.toFixed(3), bg, ink } : null;
  });
}

async function resolveTarget(page, step) {
  if (step.action.selector) {
    const el = await page.$(step.action.selector);
    if (el) return el;
  }
  if (step.action.text) {
    const byText = page.getByText(step.action.text, { exact: false }).first();
    if (await byText.count().catch(() => 0)) return byText;
  }
  if (step.action.role) {
    const byRole = page.getByRole(step.action.role, { name: step.action.name }).first();
    if (await byRole.count().catch(() => 0)) return byRole;
  }
  return null;
}

async function main() {
  const appDir = path.resolve(arg('dir', '.'));
  const stepsFile = path.resolve(arg('steps', path.join(HERE, 'steps.json')));
  const spec = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
  const outDir = path.resolve(arg('out', path.join(appDir, '..', '_audit-shots')));
  fs.mkdirSync(outDir, { recursive: true });
  const only = arg('only') ? arg('only').split(',') : null;

  if (!fs.existsSync(path.join(appDir, 'index.html'))) { console.error('нет index.html в ' + appDir); process.exit(2); }

  const playwright = loadPlaywright(arg('modules'));
  const { server, port } = await serve(appDir);
  const exe = arg('exe');
  const browser = await playwright.chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({
    viewport: spec.viewport || { width: 1280, height: 900 }, deviceScaleFactor: 1,
    reducedMotion: 'reduce', colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + String(e && e.message || e)));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForTimeout(spec.waitMs || 900);

  const results = [];
  let errCount = consoleErrors.length;
  for (const step of spec.steps) {
    if (only && !only.includes(step.id)) continue;
    const before = path.join(outDir, `${step.id}.before.png`);
    const after = path.join(outDir, `${step.id}.after.png`);
    await page.screenshot({ path: before, animations: 'disabled' });
    const fpBefore = await fingerprint(page);
    const errBefore = consoleErrors.length;

    let actionError = null;
    try {
      const a = step.action || { type: 'none' };
      if (a.type === 'click' || a.type === 'hover') {
        const el = await resolveTarget(page, step);
        if (!el) throw new Error('не найден элемент: ' + JSON.stringify({ sel: a.selector, text: a.text, role: a.role }));
        if (a.type === 'click') await el.click({ timeout: 5000 }); else await el.hover({ timeout: 5000 });
      } else if (a.type === 'set') {
        const el = await resolveTarget(page, step);
        if (!el) throw new Error('не найден слайдер: ' + JSON.stringify({ sel: a.selector, text: a.text }));
        await el.fill(String(a.value));
        await el.dispatchEvent('input');
        await el.dispatchEvent('change');
      } else if (a.type === 'key') {
        await page.keyboard.press(a.key);
      } else if (a.type === 'wait') {
        await page.waitForTimeout(a.ms || 500);
      }
      await page.waitForTimeout(step.settleMs || spec.settleMs || 700);
    } catch (e) { actionError = String(e.message || e); }

    const fpAfter = await fingerprint(page);
    await page.screenshot({ path: after, animations: 'disabled' });
    const errAfter = consoleErrors.length;
    const changed = fpBefore !== fpAfter;
    const newErrors = consoleErrors.slice(errBefore);

    let measurement = null;
    if (step.measure === 'contrast') measurement = await measureContrast(page);

    const flags = [];
    if (actionError) flags.push('action_failed');
    if (step.action && step.action.type && step.action.type !== 'none' && !changed && !actionError) flags.push('no_visible_change');
    if (newErrors.length) flags.push('console_error');

    results.push({
      id: step.id, title: step.title, expect: step.expect || null,
      action: step.action, changed, fingerprint: { before: fpBefore, after: fpAfter },
      console_errors: newErrors, measurement, action_error: actionError,
      shots: { before: path.basename(before), after: path.basename(after) },
      flags,
    });
  }

  await browser.close(); server.close();

  const failed = results.filter(r => r.flags.length);
  const out = { app: appDir, steps_file: stepsFile, out_dir: outDir,
    steps: results.length, failed: failed.length,
    console_errors_total: consoleErrors.length, results };
  const jsonOut = arg('json');
  if (jsonOut) fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(out, null, 2) + '\n', 'utf8');

  console.log(`clickthrough: шагов ${results.length}, с флагами ${failed.length}, ошибок консоли всего ${consoleErrors.length}`);
  for (const r of results) {
    console.log(`  ${r.flags.length ? '[!]   ' : '[ok]  '} ${r.id} changed=${r.changed}` +
      (r.measurement ? ` contrast=${r.measurement.ink_vs_bg}` : '') +
      (r.flags.length ? ' — ' + r.flags.join(',') : '') +
      (r.action_error ? ' — ' + r.action_error : ''));
  }
  console.log(`кадры: ${outDir}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => { console.error('clickthrough: ' + (e.stack || e)); process.exit(2); });
