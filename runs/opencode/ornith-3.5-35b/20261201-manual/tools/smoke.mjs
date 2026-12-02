// Runtime smoke check: serve the built dist/ with a tiny static server, open it in a
// headless browser, and verify the app actually WORKS — renders without errors, has a
// canvas, and data from src/data/*.json really reached the UI.
//
//   node smoke.mjs <projectDir> [--port 5499]
//
// Serving dist/ ourselves (instead of `vite preview`) avoids Vite's per-project command
// lock, leftover preview processes, and version differences between projects.
// Prints one JSON object; exit 0 only if every runtime check passes.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const root = path.resolve(process.argv[2] || '.');
const portArg = process.argv.indexOf('--port');
const PORT = portArg > -1 ? Number(process.argv[portArg + 1]) : 5499;
const DIST = path.join(root, 'dist');

const out = {
  project: root, server_started: false, console_errors: [], page_errors: [],
  failed_requests: [], http_errors: [], canvas_count: 0, body_text_len: 0,
  data_candidates: [], data_matched: [], checks: {},
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json',
};

function findBrowser() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base)) {
      if (!d.startsWith('chromium-')) continue;
      const exe = path.join(base, d, 'chrome-win', 'chrome.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  for (const p of ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
                   'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function staticServer() {
  return http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel === '/' || !rel) rel = '/index.html';
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (!path.extname(rel)) file = path.join(DIST, 'index.html'); // SPA fallback
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('404'); }
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

function dataStrings() {
  const dir = path.join(root, 'src', 'data');
  const vals = [];
  if (!fs.existsSync(dir)) return vals;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const first = Array.isArray(j) ? j[0] : (j && typeof j === 'object' ? Object.values(j)[0] : null);
      const obj = Array.isArray(first) ? first[0] : first;
      if (obj && typeof obj === 'object') {
        for (const v of Object.values(obj)) {
          if (typeof v === 'string' && v.trim().length >= 5) { vals.push(v.trim()); break; }
        }
      }
    } catch { /* ignore malformed */ }
  }
  return vals.slice(0, 8);
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.log(JSON.stringify({ ...out, error: 'no dist/index.html (build first)' }));
  process.exit(2);
}
const exe = findBrowser();
if (!exe) { console.log(JSON.stringify({ ...out, error: 'no browser found' })); process.exit(2); }

const server = staticServer();
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
out.server_started = true;
const url = `http://127.0.0.1:${PORT}/`;

let browser = null;
try {
  browser = await chromium.launch({ executablePath: exe, headless: true });
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const loc = (m.location() && m.location().url) || '';
    if (/favicon/i.test(loc) || /favicon/i.test(m.text())) return;
    out.console_errors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => out.page_errors.push(String(e).slice(0, 300)));
  page.on('requestfailed', (r) => { if (!/favicon/i.test(r.url())) out.failed_requests.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText}`.slice(0, 300)); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/i.test(r.url())) out.http_errors.push(`${r.status()} ${r.url()}`.slice(0, 300)); });

  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForTimeout(2500);

  out.canvas_count = await page.locator('canvas').count();
  out.canvases = await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => {
    const r = c.getBoundingClientRect();
    let unique = null, centered = null, coverage = null;
    try {
      const ctx = c.getContext('2d');
      if (ctx && c.width > 0 && c.height > 0) {
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        const hist = new Map();
        const seen = new Set();
        const key = (i) => ((d[i + 3] >> 6) << 12) | ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        for (let i = 0; i < d.length; i += 4) hist.set(key(i), (hist.get(key(i)) || 0) + 1);
        let modal = 0, modalK = 0;
        for (const [k, n] of hist) if (n > modal) { modal = n; modalK = k; }
        let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1, inkPx = 0;
        const W = c.width, H = c.height;
        for (let i = 0, px = 0; i < d.length; i += 4, px++) {
          seen.add(((d[i + 3] >> 3) << 15) | ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
          if (key(i) === modalK) continue;
          inkPx++;
          const x = px % W, y = (px / W) | 0;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        unique = seen.size;
        coverage = inkPx / (W * H);
        if (inkPx > 0) {
          const cx = ((minX + maxX) / 2) / W, cy = ((minY + maxY) / 2) / H;
          centered = Math.abs(cx - 0.5) <= 0.18 && Math.abs(cy - 0.5) <= 0.18 && coverage >= 0.03;
        } else centered = false;
      }
    } catch (e) { unique = -1; }
    return { cssW: Math.round(r.width), cssH: Math.round(r.height), uniqueColors: unique, coverage:
      (coverage === null ? null : Math.round(coverage * 1000) / 10), contentCentered: centered };
  }));
  const text = await page.evaluate(() => document.body ? document.body.innerText : '');
  out.body_text_len = text.length;
  const cands = dataStrings();
  out.data_candidates = cands;
  const html = await page.content();
  out.data_matched = cands.filter((s) => html.includes(s) || text.includes(s));

  // Behavioural: moving a slider must change the scene canvas (not just exist in the DOM).
  const canvasHash = () => page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c || !c.width) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 971) h = (h * 31 + d[i]) | 0;
    return h;
  });
  const rangeCount = await page.locator('input[type=range]').count();
  out.slider_count = rangeCount;
  out.slider_canvas_changed = null;
  if (rangeCount > 0) {
    const before = await canvasHash();
    await page.evaluate(() => {
      const r = document.querySelector('input[type=range]');
      const next = Number(r.max) || Number(r.value) + 1 || 1;
      r.value = String(next);
      r.dispatchEvent(new Event('input', { bubbles: true }));
      r.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(700);
    out.slider_canvas_changed = before !== null && before !== (await canvasHash());
  }

  // Behavioural: the live particle system must hold exactly PARTICLE_COUNT (domain truth, not a grep).
  out.particle_count = await page.evaluate(() => {
    const q = window.__qnc;
    return q && Number.isFinite(q.particleCount) ? q.particleCount : null;
  });

  // Behavioural: телеметрия ЖИВАЯ — объём текста на странице растёт между двумя замерами.
  const textLen = () => page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').trim().length);
  out.telemetry_text_len_1 = await textLen();
  await page.waitForTimeout(1800);
  out.telemetry_text_len_2 = await textLen();
} catch (e) {
  out.checks['render'] = false;
  out.render_error = String(e).slice(0, 300);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

out.checks['server_started'] = out.server_started;
out.checks['render'] = out.checks['render'] !== false;
out.checks['no_console_errors'] = out.console_errors.length === 0;
out.checks['no_page_errors'] = out.page_errors.length === 0;
out.checks['no_failed_requests'] = out.failed_requests.length === 0 && out.http_errors.length === 0;
out.checks['canvas_present'] = out.canvas_count > 0;
const _cv = out.canvases || [];
out.checks['canvas_sane'] = _cv.length > 0 && _cv.every((c) => c.cssW > 0 && c.cssH > 0 && c.cssW <= 4000 && c.cssH <= 4000);
out.checks['canvas_drawn'] = _cv.some((c) => (c.uniqueColors || 0) >= 2);
out.checks['canvas_content_centered'] = _cv.some((c) => c.contentCentered === true);
out.checks['slider_affects_scene'] = out.slider_canvas_changed === true;
out.checks['telemetry_log_grows'] =
  typeof out.telemetry_text_len_1 === 'number' && typeof out.telemetry_text_len_2 === 'number' &&
  out.telemetry_text_len_2 > out.telemetry_text_len_1;
out.checks['particle_count_150'] = out.particle_count === 150;
out.checks['data_reached_ui'] = out.data_matched.length > 0;

const ok = Object.values(out.checks).every(Boolean);
console.log(JSON.stringify({ ...out, ok }, null, 2));
process.exit(ok ? 0 : 1);
