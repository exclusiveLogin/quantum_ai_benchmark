import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
await page.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => !!window.__qnc);
await page.waitForTimeout(800);

// морфинг: промежуточные кадры отличаются и нет рывка
const morph = await page.evaluate(async () => {
  const e = window.__qnc.engine;
  e.setTopology('sphere');
  await new Promise((r) => setTimeout(r, 1400));
  const snap = () => Array.from({ length: 12 }, (_, i) => [e.sx[i * 7 | 0], e.sy[i * 7 | 0]]);
  const a = snap();
  e.setTopology('torus');
  await new Promise((r) => setTimeout(r, 180));
  const b = snap();
  let step = 0;
  for (let i = 0; i < a.length; i++) step = Math.max(step, Math.hypot(b[i][0] - a[i][0], b[i][1] - a[i][1]));
  await new Promise((r) => setTimeout(r, 1200));
  const c = snap();
  let span = 0;
  for (let i = 0; i < a.length; i++) span = Math.max(span, Math.hypot(c[i][0] - a[i][0], c[i][1] - a[i][1]));
  return { midDelta: step.toFixed(1), finalDelta: span.toFixed(1), morphMs: e.cfg.morphMs };
});

// звук
const sound = await page.evaluate(async () => {
  const btn = document.querySelector('.sound');
  btn.click();
  await new Promise((r) => setTimeout(r, 500));
  const on = { pressed: btn.getAttribute('aria-pressed'), cls: btn.className, store: window.__qnc.store.sound };
  const ctxs = [];
  // косвенно: AudioContext-инстансы не видны, проверяем состояние по nodata-атрибуту
  btn.click();
  await new Promise((r) => setTimeout(r, 400));
  return { on, off: { pressed: btn.getAttribute('aria-pressed'), store: window.__qnc.store.sound } };
});

// лэйаут 1280×900
const layout = await page.evaluate(() => {
  const ids = ['.header', '.inspector', '.scene-panel', '.telemetry', '.dock'];
  const rects = ids.map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { s, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  let overlap = 0;
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const A = rects[i], B = rects[j];
    const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
    const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
    if (ox > 1 && oy > 1) overlap++;
  }
  const panels = [...document.querySelectorAll('.panel')].length;
  const dockVis = [...document.querySelectorAll('.dock input[type=range], .dock .preset, .dock .sound')].every((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom <= innerHeight + 0.5; });
  return {
    doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    vp: [innerWidth, innerHeight],
    rects, overlap, panels, dockVis,
    canvas: (() => { const c = document.querySelector('.scene-panel canvas'); return [c.clientWidth, c.clientHeight]; })(),
  };
});

// контраст светлой сцены
const contrast = await page.evaluate(async () => {
  const read = () => {
    const c = document.querySelector('.scene-panel canvas');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const L = [];
    for (let i = 0; i < d.length; i += 4 * 37) {
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      L.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
    }
    L.sort((a, b) => a - b);
    const q = (f) => L[Math.floor(f * (L.length - 1))];
    return { p02: +q(0.02).toFixed(3), p50: +q(0.5).toFixed(3), p98: +q(0.98).toFixed(3) };
  };
  document.querySelector('.theme-btn').click();
  await new Promise((r) => setTimeout(r, 600));
  const light = read();
  document.querySelector('.theme-btn').click();
  await new Promise((r) => setTimeout(r, 600));
  const dark = read();
  return { light, dark };
});

// узкое окно
await page.setViewportSize({ width: 900, height: 700 });
await page.waitForTimeout(500);
const narrow = await page.evaluate(() => ({
  doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
  vp: [innerWidth, innerHeight],
  panels: [...document.querySelectorAll('.panel')].length,
  dockVis: [...document.querySelectorAll('.dock input[type=range]')].every((el) => el.getBoundingClientRect().width > 0),
}));
await page.screenshot({ path: '.probe/narrow.png' });
console.log(JSON.stringify({ morph, sound, layout, contrast, narrow, errs }, null, 1));
await browser.close();
