#!/usr/bin/env node
// Скрытая приёмка — поведение. Проверяет ФАКТ работы, а не паттерн в исходнике:
// страница поднимается, не падает, canvas реально нарисован и центрирован, данные
// реагируют на изменение файла (мутационная проба), нет переполнения/наложения,
// контраст текста в норме.
//
// Запуск: node probes/behavior.mjs --dir <каталог с index.html> [--modules <node_modules прогона>] [--json <файл>]
//
// Специально НЕ читает исходники: только рантайм. Иначе «угадал проверку» вместо «сделал».

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

// Флаги --exe/--modules падают на переменные окружения: так канонические команды
// (`npm run selfcheck`, `npm run audit`) работают без длинных аргументов.
const ENV_FALLBACK = { exe: ['CHROME_PATH', 'PW_EXE'], modules: ['PW_MODULES'] };
function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  if (i > 0 && process.argv[i + 1]) return process.argv[i + 1];
  for (const e of ENV_FALLBACK[name] || []) if (process.env[e]) return process.env[e];
  return def;
}

function serve(dir) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = path.join(dir, url === '/' ? 'index.html' : url);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      if (path.extname(url)) { res.writeHead(404); res.end('not found'); return; }
      file = path.join(dir, 'index.html');
    }
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port })));
}

function loadPlaywright(modulesDir) {
  // Полный playwright или его ядро: прогоны ставят разное. С ядром браузер задаётся --exe.
  const tryReq = (req) => {
    try { return req('playwright'); } catch { return req('playwright-core'); }
  };
  if (modulesDir) {
    const req = createRequire(path.join(path.resolve(modulesDir), 'package.json'));
    return tryReq(req);
  }
  return tryReq(createRequire(import.meta.url));
}

const checks = [];
// ok=null — «пропущено» (данных для пробы нет), это НЕ провал. Раньше !!ok превращал skip в fail.
const add = (id, ok, detail) => checks.push({
  id, ok: (ok === null || ok === undefined) ? null : !!ok, detail: detail ?? null,
});

async function main() {
  const dir = path.resolve(arg('dir', '.'));
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    console.error('нет index.html в ' + dir);
    process.exit(2);
  }
  const playwright = loadPlaywright(arg('modules'));
  const { server, port } = await serve(dir);
  const url = `http://127.0.0.1:${port}/`;
  // --exe: свой браузер (когда версия playwright не совпадает с установленным chromium)
  const exe = arg('exe');
  const browser = await playwright.chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  let firstText = '';
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 20000 });
    await page.waitForTimeout(700);
  } catch (e) {
    add('page_load', false, String(e.message || e));
  }
  add('page_errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  add('console_errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  // --- DOM-инварианты: переполнение, наложение, контраст ---
  const dom = await page.evaluate(() => {
    const out = { overflow: [], overlaps: [], lowContrast: [], blocks: 0 };
    const vw = window.innerWidth, vh = window.innerHeight;
    const all = [...document.querySelectorAll('body *')];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 2 || r.bottom > vh * 6) {
        out.overflow.push(`${el.tagName.toLowerCase()}.${el.className || '-'} right=${Math.round(r.right)} bottom=${Math.round(r.bottom)}`);
      }
    }
    const lum = (c) => {
      const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const parse = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null;
      const p = m[1].split(',').map(x => parseFloat(x)); return p.length >= 3 ? p.slice(0, 3) : null; };
    const bgOf = (el) => {
      let cur = el;
      while (cur) { const c = parse(getComputedStyle(cur).backgroundColor);
        if (c && !(c[0] === 0 && c[1] === 0 && c[2] === 0 && getComputedStyle(cur).backgroundColor.includes('0)'))) return c;
        cur = cur.parentElement; }
      return [255, 255, 255];
    };
    for (const el of all) {
      const txt = (el.textContent || '').trim();
      if (!txt || el.children.length) continue;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none' || parseFloat(st.fontSize) < 8) continue;
      const fg = parse(st.color); if (!fg) continue;
      const bg = bgOf(el);
      const l1 = lum(fg), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (ratio < 3) out.lowContrast.push(`${txt.slice(0, 24)} ratio=${ratio.toFixed(2)}`);
    }
    // наложение: панели ищем ОБЩИМ способом, а не через <main> — у части приложений
    // main это сама сцена, а не контейнер страницы. Берём родителя с наибольшим числом
    // крупных детей: это и есть сетка панелей.
    const big = (e) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 20; };
    let best = null, bestCount = 0;
    for (const el of document.querySelectorAll('body *')) {
      const kids = [...el.children].filter(big);
      if (kids.length > bestCount) { bestCount = kids.length; best = el; }
    }
    const kids = best ? [...best.children].filter(big) : [];
    out.blocks = kids.length;
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 4 && oy > 4) out.overlaps.push(`${kids[i].tagName}.${kids[i].className || '-'} ∩ ${kids[j].tagName}.${kids[j].className || '-'}`);
    }
    return out;
  });
  add('no_overflow', dom.overflow.length === 0, dom.overflow.slice(0, 3).join(' | '));
  add('no_overlap', dom.overlaps.length === 0, dom.overlaps.slice(0, 3).join(' | '));
  add('contrast', dom.lowContrast.length === 0, dom.lowContrast.slice(0, 3).join(' | '));
  add('blocks_present', dom.blocks >= 2, `панелей верхнего уровня: ${dom.blocks}`);

  // --- canvas: есть, нарисован, содержимое центрировано ---
  const canvas = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return { present: false };
    const g = c.getContext('2d');
    if (!g) return { present: true, drawn: false, reason: 'нет 2d-контекста' };
    const w = Math.min(c.width, 900), h = Math.min(c.height, 600);
    const sx = Math.max(0, Math.floor((c.width - w) / 2)), sy = Math.max(0, Math.floor((c.height - h) / 2));
    let data;
    try { data = g.getImageData(sx, sy, w, h).data; } catch (e) { return { present: true, drawn: false, reason: 'getImageData: ' + e.message }; }
    const colors = new Set();
    let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1, fg = 0;
    const bg = [data[0], data[1], data[2]];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i], gg = data[i + 1], b = data[i + 2];
      colors.add((r >> 3) + ',' + (gg >> 3) + ',' + (b >> 3));
      if (Math.abs(r - bg[0]) + Math.abs(gg - bg[1]) + Math.abs(b - bg[2]) > 40) {
        fg++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    const cov = fg / (w * h);
    const cx = (minX + maxX) / 2 / w, cy = (minY + maxY) / 2 / h;
    return { present: true, drawn: colors.size >= 2 && cov > 0.003, colors: colors.size,
      coverage: +cov.toFixed(4), center_dx: +Math.abs(cx - 0.5).toFixed(3), center_dy: +Math.abs(cy - 0.5).toFixed(3) };
  });
  add('canvas_present', canvas.present, null);
  if (canvas.present) {
    add('canvas_drawn', canvas.drawn, `цветов=${canvas.colors} покрытие=${canvas.coverage} ${canvas.reason || ''}`);
    add('canvas_centered', canvas.center_dx <= 0.18 && canvas.center_dy <= 0.18,
      `смещение центра dx=${canvas.center_dx} dy=${canvas.center_dy}`);
  }

  firstText = await page.evaluate(() => document.body.innerText || '');

  // --- мутационная проба: данные не инлайнены, а реально читаются (не трогаем schemaVersion/id) ---
  const dataFile = path.join(dir, 'data.json');
  if (fs.existsSync(dataFile)) {
    const orig = fs.readFileSync(dataFile, 'utf8');
    let marker = null;
    let mutated = null;
    try {
      const obj = JSON.parse(orig);
      const mutateTarget = (node, key = '') => {
        if (marker) return;
        if (Array.isArray(node)) { for (const item of node) mutateTarget(item, key); return; }
        if (node && typeof node === 'object') {
          if (typeof node.name === 'string' && node.name.trim() && /node|channel|preset|title/i.test(key + ' ' + Object.keys(node).join(' '))) {
            marker = node.name + '-MUT';
            node.name = marker;
            return;
          }
          for (const [k, v] of Object.entries(node)) {
            if (marker) break;
            if (/^(version|schemaVersion|id|port|year)$/i.test(k)) continue;
            if (typeof v === 'number' && Number.isFinite(v) && /^(default|particleCount|particles|count|voltage|frequency|freq|bpm)$/i.test(k)) {
              marker = String(Math.round((v + 111) * 100) / 100);
              node[k] = Number(marker);
              return;
            }
            if (v && typeof v === 'object') mutateTarget(v, k);
          }
        }
      };
      mutateTarget(obj);
      if (marker) mutated = JSON.stringify(obj, null, 2);
    } catch { /* fallback ниже */ }
    if (!marker) {
      const m = orig.match(/"(?:default|particleCount|particles|voltage|frequency|name)"\s*:\s*(\d+(?:\.\d+)?)/);
      if (m) {
        marker = String(Number(m[1]) + 111);
        mutated = orig.replace(m[0], m[0].replace(m[1], marker));
      }
    }
    if (marker && mutated) {
      fs.writeFileSync(dataFile, mutated, 'utf8');
      try {
        await page.reload({ waitUntil: 'load' });
        await page.waitForTimeout(500);
        const after = await page.evaluate(() => document.body.innerText || '');
        add('data_reactive', after.includes(marker), `ждали ${marker} в тексте UI`);
      } finally {
        fs.writeFileSync(dataFile, orig, 'utf8');
      }
    } else add('data_reactive', null, 'в data.json нет целевого отображаемого поля для мутационной пробы');
  } else {
    add('data_reactive', null, 'data.json нет — проба пропущена');
  }

  await browser.close();
  server.close();

  const failed = checks.filter(c => c.ok === false);
  const result = {
    target: dir, url, checks,
    passed: checks.filter(c => c.ok === true).length,
    failed: failed.length,
    skipped: checks.filter(c => c.ok === null).length,
    ok: failed.length === 0,
  };
  const out = arg('json');
  if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(`behavior: ${result.ok ? 'PASS' : 'FAIL'} — ok ${result.passed}, fail ${result.failed}, skip ${result.skipped}`);
  for (const c of checks) console.log(`  ${c.ok === true ? '[ok]  ' : c.ok === false ? '[FAIL]' : '[skip]'} ${c.id}${c.detail ? ' — ' + c.detail : ''}`);
  process.exit(result.ok ? 0 : 1);
}

main().catch(e => { console.error('behavior: ' + (e.stack || e)); process.exit(2); });
