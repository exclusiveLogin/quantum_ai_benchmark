import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x').pathname;
  const f = path.join(root, 'dist', u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  const ct = f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.json') ? 'application/json' : 'text/html';
  res.writeHead(200, { 'content-type': ct });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => !!window.__qnc && !!window.__qnc.store.data);

const measure = async () => page.evaluate(() => {
  const L = (d, i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  const grab = (sel) => {
    const c = document.querySelector(sel);
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    return { d: ctx.getImageData(0, 0, off.width, off.height).data, w: off.width, h: off.height, css: c.getBoundingClientRect() };
  };
  const dock = document.querySelector('.dock').getBoundingClientRect();
  const items = [...document.querySelectorAll('.dock .slider-label, .dock .slider-value, .dock input[type=range], .dock .preset, .dock .sound')]
    .map((el) => {
      const r = el.getBoundingClientRect();
      return {
        t: (el.textContent || el.className.baseVal || el.className).trim().slice(0, 20),
        b: [+r.x.toFixed(1), +r.y.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)],
        overflow: el.scrollWidth > el.clientWidth + 1,
        text: el.scrollWidth, client: el.clientWidth,
      };
    });
  let overlaps = 0; const bad = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i].b, b = items[j].b;
    const ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    const oy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    if (ox > 0.5 && oy > 0.5) { overlaps++; bad.push(`${items[i].t} × ${items[j].t} ${ox.toFixed(1)}x${oy.toFixed(1)}`); }
  }
  const outside = items.filter((it) => it.b[0] < dock.x - 0.5 || it.b[0] + it.b[2] > dock.x + dock.w + 0.5 || it.b[1] + it.b[3] > dock.y + dock.h + 0.5).map((i) => i.t);
  const clipped = items.filter((i) => i.b[2] < 4).map((i) => i.t);
  const overflow = items.filter((i) => i.overflow).map((i) => `${i.t} ${i.text}>${i.client}`);
  const lo = grab('.locus canvas');
  const mask = new Uint8Array(lo.w * lo.h);
  for (let i = 0; i < lo.w * lo.h; i++) {
    const j = i * 4;
    mask[i] = (Math.abs(lo.d[j] - lo.d[0]) + Math.abs(lo.d[j + 1] - lo.d[1]) + Math.abs(lo.d[j + 2] - lo.d[2]) > 24) ? 1 : 0;
  }
  const seen = new Uint8Array(lo.w * lo.h);
  const comps = [];
  for (let i = 0; i < lo.w * lo.h; i++) {
    if (!mask[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1; let n = 0;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    while (stack.length) {
      const p = stack.pop(); n++;
      const px = p % lo.w, py = (p / lo.w) | 0;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      for (const [qx, qy] of [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]]) {
        if (qx < 0 || qy < 0 || qx >= lo.w || qy >= lo.h) continue;
        const q = qy * lo.w + qx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (n >= 8) comps.push([n, [x0, y0, x1 - x0 + 1, y1 - y0 + 1]]);
  }
  const eq = grab('.equalizer canvas');
  const bg = L(eq.d, 0);
  const at = (x, y) => Math.abs(L(eq.d, (y * eq.w + x) * 4) - bg);
  const pad = 4, groupGap = 5, barGap = 1;
  const gw = Math.max(12, Math.floor((eq.w - pad * 2 - groupGap * 7) / 8));
  const bw = Math.max(1, Math.floor((gw - barGap * 5) / 6));
  let bars = 0;
  for (let g = 0; g < 8; g++) for (let b = 0; b < 6; b++) {
    const x = pad + g * (gw + groupGap) + b * (bw + barGap);
    if (at(x + Math.floor(bw / 2), eq.h - 3) > 0.05) bars++;
  }
  return {
    eq: { canvas: [eq.w, eq.h], css: [+eq.css.width.toFixed(1), +eq.css.height.toFixed(1)], bars, bw, gw },
    locus: { canvas: [lo.w, lo.h], css: [+lo.css.width.toFixed(1), +lo.css.height.toFixed(1)], comps: comps.length, boxes: comps.map((c) => c[1]) },
    dock: {
      n: items.length, overlaps, bad: bad.slice(0, 3), outside, clipped, overflow,
      box: [+dock.x.toFixed(1), +dock.y.toFixed(1), +dock.width.toFixed(1), +dock.height.toFixed(1)],
      minValue: Math.min(...[...document.querySelectorAll('.dock .slider-value')].map((e) => e.getBoundingClientRect().width)).toFixed(1),
    },
  };
});

const rows = [];
for (const vp of [{ width: 1280, height: 900 }, { width: 1440, height: 900 }, { width: 1600, height: 1000 }, { width: 1024, height: 768 }]) {
  await page.setViewportSize(vp);
  await page.evaluate(() => window.__qnc.store.applyPreset('p001'));
  await page.waitForTimeout(700);
  const m = await measure();
  rows.push({ vp: `${vp.width}x${vp.height}`, ...m });
}
for (const r of rows) console.log(JSON.stringify(r));
console.log('ERRORS', errors.length, errors.slice(0, 4).join(' | '));
fs.writeFileSync('.ui-viewports-out.json', JSON.stringify(rows, null, 1));
await browser.close();
srv.close();
console.log('EXIT=0');
