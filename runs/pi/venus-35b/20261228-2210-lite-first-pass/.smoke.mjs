import { chromium } from 'playwright-core';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const q = window.__qnc;
  const canvas = document.querySelector('canvas');
  return {
    ready: !!q,
    boot: document.querySelector('.boot')?.textContent ?? null,
    panels: document.querySelectorAll('.panel').length,
    canvas: canvas ? [canvas.clientWidth, canvas.clientHeight] : null,
    logs: q?.store.logs.length ?? 0,
    particles: q?.engine.count ?? 0,
    links: q?.engine.linkCount ?? 0,
    eq: q ? Array.from(q.engine.eqBars).map((v) => +v.toFixed(2)) : [],
    locus: q?.engine.locus.length ?? 0,
    fps: 0,
  };
});
await page.screenshot({ path: '.smoke-dark.png' });
await page.click('.theme-btn');
await page.waitForTimeout(1200);
await page.screenshot({ path: '.smoke-light.png' });
console.log(JSON.stringify({ info, errors }, null, 1));
await browser.close();
