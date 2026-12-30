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
await page.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => !!window.__qnc && !!window.__qnc.store.data);
await page.waitForTimeout(1200);

const out = await page.evaluate(() => {
  const grab = (sel) => {
    const c = document.querySelector(sel);
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, off.width, off.height).data;
    const r = c.getBoundingClientRect();
    return { c, off, ctx, d, w: off.width, h: off.height, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
  };
  const L = (d, i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;

  // ---- equalizer ----
  const eq = grab('.equalizer canvas');
  const bgEq = L(eq.d, 0);
  const struct = new Uint8Array(eq.h);
  for (let y = 0; y < eq.h; y++) {
    let ink = 0;
    for (let x = 0; x < eq.w; x++) if (Math.abs(L(eq.d, (y * eq.w + x) * 4) - bgEq) > 0.12) ink++;
    struct[y] = ink / eq.w > 0.9 ? 1 : 0;
  }
  const cols = [];
  for (let x = 0; x < eq.w; x++) {
    let top = -1;
    for (let y = 0; y < eq.h; y++) {
      if (struct[y]) continue;
      if (Math.abs(L(eq.d, (y * eq.w + x) * 4) - bgEq) > 0.12) { top = y; break; }
    }
    cols.push(top);
  }
  const runs = [];
  let cur = null;
  for (let x = 0; x < eq.w; x++) {
    if (cols[x] >= 0) { if (!cur) cur = { x0: x, x1: x, top: cols[x] }; else { cur.x1 = x; cur.top = Math.min(cur.top, cols[x]); } }
    else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  const eqInfo = {
    canvas: { px: [eq.w, eq.h], css: [eq.rect.w, eq.rect.h] },
    runs: runs.length,
    runWidths: [...new Set(runs.map((r) => r.x1 - r.x0 + 1))],
    gaps: runs.slice(1).map((r, i) => r.x1 + 1 - runs[i].x1),
    heights: runs.map((r) => eq.h - 2 - r.top),
    bbox: runs.length ? { x0: runs[0].x0, x1: runs[runs.length - 1].x1, top: Math.min(...runs.map((r) => r.top)) } : null,
    caption: document.querySelector('.eq-caption').textContent,
  };

  // ---- locus ----
  const lo = grab('.locus canvas');
  const bgR = lo.d[0], bgG = lo.d[1], bgB = lo.d[2];
  const mask = new Uint8Array(lo.w * lo.h);
  for (let i = 0; i < lo.w * lo.h; i++) {
    const j = i * 4;
    mask[i] = (Math.abs(lo.d[j] - bgR) + Math.abs(lo.d[j + 1] - bgG) + Math.abs(lo.d[j + 2] - bgB) > 60) ? 1 : 0;
  }
  const seen = new Uint8Array(lo.w * lo.h);
  const comps = [];
  for (let i = 0; i < lo.w * lo.h; i++) {
    if (!mask[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    const comp = [];
    while (stack.length) {
      const p = stack.pop(); comp.push(p);
      const px = p % lo.w, py = (p / lo.w) | 0;
      for (const [qx, qy] of [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]]) {
        if (qx < 0 || qy < 0 || qx >= lo.w || qy >= lo.h) continue;
        const q = qy * lo.w + qx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (comp.length >= 8) comps.push(comp);
  }
  const loInfo = {
    canvas: { px: [lo.w, lo.h], css: [lo.rect.w, lo.rect.h] },
    components: comps.length,
    comps: comps.map((c) => {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const p of c) { const px = p % lo.w, py = (p / lo.w) | 0; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
      return { px: c.length, box: [x0, y0, x1 - x0 + 1, y1 - y0 + 1] };
    }),
    caption: document.querySelector('.locus-caption').textContent,
    stats: window.__qnc.engine.locus.map((s) => ({ x: +s.x.toFixed(1), y: +s.y.toFixed(1), ax: +s.ax.toFixed(1), ay: +s.ay.toFixed(1), e: +s.energy.toFixed(2) })),
  };

  // ---- dock ----
  const dock = document.querySelector('.dock').getBoundingClientRect();
  const items = [...document.querySelectorAll('.dock .slider-label, .dock .slider-value, .dock input[type=range], .dock .preset, .dock .sound')]
    .map((el) => { const r = el.getBoundingClientRect(); return { cls: el.className.baseVal !== undefined ? String(el.className.baseVal) : String(el.className), text: el.textContent.trim().slice(0, 22), box: [+r.x.toFixed(1), +r.y.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)] }; });
  let overlaps = 0;
  const bad = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i].box, b = items[j].box;
      const ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
      const oy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      if (ox > 0.5 && oy > 0.5) { overlaps++; bad.push(`${items[i].text || items[i].cls} × ${items[j].text || items[j].cls} = ${ox.toFixed(1)}×${oy.toFixed(1)}`); }
    }
  }
  const outside = items.filter((it) => it.box[0] < dock.x - 0.5 || it.box[0] + it.box[2] > dock.x + dock.w + 0.5 || it.box[1] + it.box[3] > dock.y + dock.h + 0.5);
  const dockInfo = {
    dockBox: [+dock.x.toFixed(1), +dock.y.toFixed(1), +dock.width.toFixed(1), +dock.height.toFixed(1)],
    count: items.length, overlaps, bad, outside: outside.map((i) => i.text || i.cls),
    clipped: items.filter((i) => i.box[2] < 4).map((i) => i.text),
    items,
  };
  return { eq: eqInfo, locus: loInfo, dock: dockInfo, theme: document.documentElement.dataset.theme };
});

console.log(JSON.stringify(out, null, 1));
await page.screenshot({ path: '.ui-fix-full.png' });
const eqBox = await page.locator('.equalizer').boundingBox();
await page.screenshot({ path: '.ui-fix-eq.png', clip: eqBox });
const loBox = await page.locator('.locus').boundingBox();
await page.screenshot({ path: '.ui-fix-locus.png', clip: loBox });
const dkBox = await page.locator('.dock').boundingBox();
await page.screenshot({ path: '.ui-fix-dock.png', clip: dkBox });
await browser.close();
srv.close();
console.log('EXIT=0');
