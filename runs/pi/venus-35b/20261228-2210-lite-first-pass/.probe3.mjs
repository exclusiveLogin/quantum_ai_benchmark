import { chromium } from 'playwright-core';
const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
await p.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
await p.waitForFunction(() => !!window.__qnc);
await p.waitForTimeout(20000);

const log = await p.evaluate(() => {
  const lines = [...document.querySelectorAll('.log-line')];
  const el = document.querySelector('.log-view');
  return {
    count: lines.length,
    storeCount: window.__qnc.store.logs.length,
    fresh: lines.filter((l) => l.classList.contains('fresh')).length,
    sample: lines.slice(-2).map((l) => l.textContent),
    stick: el.scrollHeight - el.scrollTop - el.clientHeight < 12,
    overflowing: el.scrollHeight > el.clientHeight,
  };
});
// ручной скролл: прилипаемость отключается
await p.evaluate(() => { const el = document.querySelector('.log-view'); el.scrollTop = 10; el.dispatchEvent(new Event('scroll')); });
await p.waitForTimeout(1500);
const afterManual = await p.evaluate(() => {
  const el = document.querySelector('.log-view');
  return { scrollTop: el.scrollTop, storeCount: window.__qnc.store.logs.length };
});

const scope = await p.evaluate(async () => {
  const e = window.__qnc.engine;
  const s0 = Array.from(e.getScope(0).buf);
  const s1 = Array.from(e.getScope(1).buf);
  await new Promise((r) => setTimeout(r, 400));
  const e2 = window.__qnc.engine;
  const s0b = Array.from(e2.getScope(0).buf);
  let diff = 0;
  for (let i = 0; i < s0.length; i++) if (Math.abs(s0[i] - s0b[i]) > 1e-6) diff++;
  return {
    ch1: [Math.min(...s0).toFixed(3), Math.max(...s0).toFixed(3)],
    ch2: [Math.min(...s1).toFixed(3), Math.max(...s1).toFixed(3)],
    changed: diff,
  };
});

const eq = await p.evaluate(() => {
  const e = window.__qnc.engine;
  const bars = Array.from(e.eqBars);
  const peaks = Array.from(e.eqPeaks);
  const groups = [];
  for (let g = 0; g < 8; g++) groups.push(bars.slice(g * 6, g * 6 + 6).reduce((a, b) => a + b, 0).toFixed(2));
  return { bars: bars.length, distinct: new Set(bars.map((v) => v.toFixed(2))).size, groups, peaks: peaks.length };
});

const locus = await p.evaluate(async () => {
  const e = window.__qnc.engine;
  const a = e.locus.map((s) => [s.x.toFixed(1), s.y.toFixed(1), s.ax.toFixed(1), s.ay.toFixed(1), s.energy.toFixed(2)]);
  const c0 = e.locus.map((s) => s.x);
  await new Promise((r) => setTimeout(r, 700));
  const c1 = window.__qnc.engine.locus.map((s) => s.x);
  let move = 0;
  for (let i = 0; i < c0.length; i++) move = Math.max(move, Math.abs(c1[i] - c0[i]));
  return { count: a.length, sample: a.slice(0, 3), move: move.toFixed(2), energies: a.map((r) => +r[4]) };
});

// смена акцента и пресета
const theme = await p.evaluate(async () => {
  document.querySelector('.theme-btn').click();
  await new Promise((r) => setTimeout(r, 300));
  const light = { theme: document.documentElement.dataset.theme, panel: getComputedStyle(document.querySelector('.panel')).backgroundColor };
  document.querySelector('.theme-btn').click();
  await new Promise((r) => setTimeout(r, 200));
  const presets = [...document.querySelectorAll('.preset')];
  presets[3].click();
  await new Promise((r) => setTimeout(r, 1200));
  return {
    light,
    preset: window.__qnc.store.presetId,
    topo: window.__qnc.engine.topology,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    sliders: [...document.querySelectorAll('.slider-value')].map((s) => s.textContent),
  };
});
await p.screenshot({ path: '.probe/preset-overclock.png' });
console.log(JSON.stringify({ log, afterManual, scope, eq, locus, theme, errs }, null, 1));
await b.close();
