import { chromium } from 'playwright-core';
import fs from 'node:fs';
fs.mkdirSync('.probe', { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => !!window.__qnc);
await page.waitForTimeout(1200);

const snap = () => page.evaluate(() => {
  const e = window.__qnc.engine;
  const n = e.count;
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, h = 0;
  for (let i = 0; i < n; i++) {
    const x = e.sx[i], y = e.sy[i];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    h = (h * 31 + Math.round(x) * 7 + Math.round(y) * 13) | 0;
  }
  return {
    topo: e.topology, n, links: e.linkCount, hash: h,
    bounds: [Math.round(minX), Math.round(maxX), Math.round(minY), Math.round(maxY)],
    off: Math.hypot(e.offX[0], e.offY[0]),
    waves: e.waves.length,
    eqsum: Array.from(e.eqBars).reduce((a, b) => a + b, 0),
    locus: e.locus.length,
  };
});

const rows = [];
const ids = await page.evaluate(() => window.__qnc.engine.cfg.topologyLibrary.map((t) => t.id));
for (const id of ids) {
  await page.evaluate((t) => window.__qnc.engine.setTopology(t), id);
  await page.waitForTimeout(1000);
  const s = await snap();
  rows.push(s);
  await page.screenshot({ path: `.probe/topo-${id}.png` });
}
const hashes = new Set(rows.map((r) => r.hash));

// вращение: координата частицы меняется без смены топологии
const p0 = await page.evaluate(() => [window.__qnc.engine.sx[0], window.__qnc.engine.sy[0]]);
await page.waitForTimeout(600);
const p1 = await page.evaluate(() => [window.__qnc.engine.sx[0], window.__qnc.engine.sy[0]]);

// курсор: смещение частиц в зоне
const cursor = await page.evaluate(async () => {
  const e = window.__qnc.engine;
  const c = document.querySelector('.scene-panel canvas');
  const r = c.getBoundingClientRect();
  const cx = r.width / 2, cy = r.height / 2;
  e.setCursor(cx, cy, true);
  let max = 0;
  for (let k = 0; k < 40; k++) {
    await new Promise((s) => setTimeout(s, 30));
    for (let i = 0; i < e.count; i++) max = Math.max(max, Math.hypot(e.offX[i], e.offY[i]));
  }
  e.setCursor(0, 0, false);
  return max;
});

// волна: клик рождаёт волну и сдвигает частицы
const wave = await page.evaluate(async () => {
  const e = window.__qnc.engine;
  const r = document.querySelector('.scene-panel canvas').getBoundingClientRect();
  e.pick(r.width * 0.5, r.height * 0.5);
  const w0 = e.waves.length;
  let max = 0;
  for (let k = 0; k < 30; k++) {
    await new Promise((s) => setTimeout(s, 30));
    for (let i = 0; i < e.count; i++) max = Math.max(max, Math.hypot(e.offX[i], e.offY[i]));
  }
  return { w0, w1: e.waves.length, max };
});

// мультивыбор: два узла
const sel = await page.evaluate(async () => {
  const btns = document.querySelectorAll('.node');
  btns[0].click(); btns[2].click();
  await new Promise((s) => setTimeout(s, 120));
  return { size: window.__qnc.store.selected.size, attr: btns[0].getAttribute('data-selected') };
});
await page.screenshot({ path: '.probe/selected.png' });

//fps
const fps = await page.evaluate(() => new Promise((res) => {
  let n = 0;
  const t0 = performance.now();
  const loop = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(loop); else res(n); };
  requestAnimationFrame(loop);
}));

console.log(JSON.stringify({
  topologies: rows.map((r) => ({ id: r.topo, links: r.links, bounds: r.bounds, eq: +r.eqsum.toFixed(1), locus: r.locus })),
  distinctHashes: hashes.size,
  rotationDelta: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]).toFixed(1),
  cursor, wave, sel, fps, errors,
}, null, 1));
await browser.close();
