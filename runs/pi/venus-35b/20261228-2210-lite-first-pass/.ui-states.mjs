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
await page.waitForTimeout(900);

const out = await page.evaluate(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const grab = (sel) => {
    const c = document.querySelector(sel);
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, off.width, off.height).data;
    const r = c.getBoundingClientRect();
    return { d, w: off.width, h: off.height, rect: { w: r.width, h: r.height } };
  };
  const L = (d, i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  const eqMeasure = () => {
    const eq = grab('.equalizer canvas');
    const bg = L(eq.d, 0);
    // строка baseline идёт через всю ширину: исключаем «структурные» строки,
    // чтобы они не склеивали соседние столбики в один бегунок.
    const struct = new Uint8Array(eq.h);
    for (let y = 0; y < eq.h; y++) {
      let ink = 0;
      for (let x = 0; x < eq.w; x++) if (Math.abs(L(eq.d, (y * eq.w + x) * 4) - bg) > 0.12) ink++;
      struct[y] = ink / eq.w > 0.9 ? 1 : 0;
    }
    const cols = [];
    for (let x = 0; x < eq.w; x++) {
      let top = -1;
      for (let y = 0; y < eq.h; y++) {
        if (struct[y]) continue;
        if (Math.abs(L(eq.d, (y * eq.w + x) * 4) - bg) > 0.12) { top = y; break; }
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
    return {
      px: [eq.w, eq.h], css: [+eq.rect.w.toFixed(1), +eq.rect.h.toFixed(1)],
      runs: runs.length, widths: [...new Set(runs.map((r) => r.x1 - r.x0 + 1))],
      minH: Math.min(...runs.map((r) => eq.h - 2 - r.top)),
      maxH: Math.max(...runs.map((r) => eq.h - 2 - r.top)),
      x0: runs[0]?.x0, x1: runs[runs.length - 1]?.x1,
      detail: runs.map((r) => [r.x1 - r.x0 + 1, eq.h - 2 - r.top]),
    };
  };
  const locusMeasure = () => {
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
    return { px: [lo.w, lo.h], css: [+lo.rect.w.toFixed(1), +lo.rect.h.toFixed(1)], comps: comps.length, boxes: comps.map((c) => c[1]), caption: document.querySelector('.locus-caption').textContent };
  };
  const dockMeasure = () => {
    const dock = document.querySelector('.dock').getBoundingClientRect();
    const items = [...document.querySelectorAll('.dock .slider-label, .dock .slider-value, .dock input[type=range], .dock .preset, .dock .sound')]
      .map((el) => { const r = el.getBoundingClientRect(); return { t: (el.textContent || el.className.baseVal || el.className).trim().slice(0, 18), b: [r.x, r.y, r.width, r.height] }; });
    let overlaps = 0; const bad = [];
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i].b, b = items[j].b;
      const ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
      const oy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      if (ox > 0.5 && oy > 0.5) { overlaps++; bad.push(`${items[i].t} × ${items[j].t} ${ox.toFixed(1)}x${oy.toFixed(1)}`); }
    }
    const outside = items.filter((it) => it.b[0] < dock.x - 0.5 || it.b[0] + it.b[2] > dock.x + dock.w + 0.5 || it.b[1] + it.b[3] > dock.y + dock.h + 0.5).map((i) => i.t);
    const clipped = items.filter((i) => i.b[2] < 4).map((i) => i.t);
    const tiny = items.filter((i) => i.b[2] < 8).map((i) => i.t);
    return { n: items.length, overlaps, bad: bad.slice(0, 3), outside, clipped, tiny, box: [+dock.x.toFixed(1), +dock.y.toFixed(1), +dock.width.toFixed(1), +dock.height.toFixed(1)] };
  };
  const layoutCheck = () => {
    const eq = grab('.equalizer canvas');
    const bg = L(eq.d, 0);
    const at = (x, y) => Math.abs(L(eq.d, (y * eq.w + x) * 4) - bg);
    const atWin = (x, y) => { let m = 0; for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= eq.h) continue; m = Math.max(m, at(x, yy)); } return m; };
    const pad = 4; const groupGap = 5; const barGap = 1;
    const gw = Math.max(12, Math.floor((eq.w - pad * 2 - groupGap * 7) / 8));
    const bw = Math.max(1, Math.floor((gw - barGap * 5) / 6));
    const step = bw + barGap; const groupStep = gw + groupGap;
    const base = eq.h - 2; const top = 2;
    let bars = 0; const badBars = []; let gaps = 0; const badGaps = [];
    let peaks = 0; const badPeaks = [];
    const e = window.__qnc.engine;
    for (let g = 0; g < 8; g++) for (let b = 0; b < 6; b++) {
      const idx = g * 6 + b;
      const v = Math.max(0.02, e.eqPeaks[idx]);
      const bh = Math.max(1, v * (base - top - 6));
      const x = pad + g * groupStep + b * step;
      const cx = x + Math.floor(bw / 2);
      if (at(cx, base - 1) > 0.05) bars++; else badBars.push([g, b]);
      // верх столбика и линия peak-hold над ним
      const yTop = Math.floor(base - bh);
      if (atWin(cx, yTop) > 0.05) peaks++; else badPeaks.push([g, b, 'top', yTop, Math.round(atWin(cx, yTop) * 100) / 100]);
      const yPeak = Math.max(top, Math.floor(base - bh - 2));
      if (atWin(cx, yPeak) > 0.05) peaks++; else badPeaks.push([g, b, 'peak', yPeak, Math.round(atWin(cx, yPeak) * 100) / 100]);
      if (b < 5 && at(x + bw, base - 2) < 0.05) gaps++;
      else if (b < 5) badGaps.push([g, b]);
    }
    return { bars, badBars, gaps, badGaps, peakLines: peaks, badPeaks: badPeaks.slice(0, 6), bw, gw, layout: { pad, groupGap, barGap, step, groupStep, base, top } };
  };
  const peakCheck = () => {
    const e = window.__qnc.engine;
    let above = 0; let zeroBars = 0; let maxPeak = 0; let minPeak = 1;
    for (let g = 0; g < 8; g++) {
      let groupMax = 0;
      for (let b = 0; b < 6; b++) {
        const v = e.eqBars[g * 6 + b]; const p = e.eqPeaks[g * 6 + b];
        if (v > 0) { if (p >= v - 1e-6) above++; } else zeroBars++;
        maxPeak = Math.max(maxPeak, p); minPeak = Math.min(minPeak, p);
        groupMax = Math.max(groupMax, p);
      }
    }
    return { above, zeroBars, maxPeak: +maxPeak.toFixed(2), minPeak: +minPeak.toFixed(2) };
  };

  const apply = (a) => { const st = window.__qnc.store; if (a.preset) st.applyPreset(a.preset); if (a.topology) st.setTopology(a.topology); if (a.theme) st.setTheme(a.theme); };
  const states = [
    ['preset p000', { preset: 'p000' }],
    ['preset p001', { preset: 'p001' }],
    ['preset p002', { preset: 'p002' }],
    ['preset p003', { preset: 'p003' }],
    ['light p001', { preset: 'p001', theme: 'light' }],
    ['light p003', { preset: 'p003', theme: 'light' }],
    ['torus', { topology: 'torus', theme: 'dark' }],
    ['lattice-cube', { topology: 'lattice-cube', theme: 'dark' }],
    ['helix', { topology: 'helix', theme: 'dark' }],
    ['disc', { topology: 'disc', theme: 'dark' }],
    ['fractal-tree', { topology: 'fractal-tree', theme: 'dark' }],
    ['vortex', { topology: 'vortex', theme: 'dark' }],
    ['light torus', { topology: 'torus', theme: 'light' }],
  ];
  const rows = [];
  for (const [name, act] of states) {
    apply(act);
    await sleep(650);
    rows.push({
      name, eq: eqMeasure(), locus: locusMeasure(), dock: dockMeasure(), peaks: peakCheck(), layout: layoutCheck(),
      eqText: document.querySelector('.eq-caption')?.textContent,
    });
  }
  apply({ preset: 'p002', theme: 'dark' });
  await sleep(700);
  return { rows, particles: window.__qnc.engine.count };
});

const summary = out.rows.map((r) => ({
  state: r.name,
  eq: `${r.eq.runs}x${r.eq.widths.join('/')}px h${r.eq.minH}-${r.eq.maxH} px=${r.eq.px.join('x')}`,
  locus: `${r.locus.comps} ellipses, caption=${r.locus.caption}`,
  dock: `${r.dock.n} items overlaps=${r.dock.overlaps} out=${r.dock.outside.length} clip=${r.dock.clipped.length} tiny=${r.dock.tiny.length}`,
  peaks: r.peaks,
  layout: `${r.layout.bars}/48 bars, gaps ${r.layout.gaps}/40, peakLines ${r.layout.peakLines}/96, badBars=${r.layout.badBars.length} badGaps=${r.layout.badGaps.length} badPeaks=${r.layout.badPeaks.length}`,
}));
for (const s of summary) console.log(JSON.stringify(s));
console.log('DOCK_BOX', JSON.stringify(out.rows[0].dock.box));
console.log('LOCI_CAPTIONS', JSON.stringify(out.rows.map((r) => r.locus.caption)));
console.log('EQ_CAPTIONS', JSON.stringify([...new Set(out.rows.map((r) => r.eqText))]));
for (const r of out.rows.filter((x) => x.name.startsWith('light'))) console.log('LIGHT_DETAIL', r.name, JSON.stringify(r.eq.detail));
console.log('ERRORS', errors.length, errors.slice(0, 5).join(' | '));
fs.writeFileSync('.ui-states-out.json', JSON.stringify({ rows: out, errors }, null, 1));
await browser.close();
srv.close();
console.log('EXIT=0');
