import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const PORT = 5215;
const URL = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = spawn('npm', ['run', 'lite', '--', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.cwd(), stdio: 'ignore', shell: process.platform === 'win32',
});
for (let i = 0; i < 120; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(250); }
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => !!window.__qnc?.engine?.debugParticles, null, { timeout: 20000 }).catch(() => {});
await page.evaluate(() => { window.__qnc.engine.debugPick = true; window.__qnc.store.speed = 0; });
await sleep(600);
await page.evaluate(() => { window.__qnc.engine.update = () => {}; });
await sleep(400);
const t1 = await page.evaluate(() => [window.__qnc.engine.time, performance.now()]);
await sleep(700);
const t2 = await page.evaluate(() => [window.__qnc.engine.time, performance.now()]);
console.log('time', t1, t2, 'frozen=', t1[0] === t2[0]);
const info = await page.evaluate(() => {
  const e = window.__qnc.engine;
  const p = e.debugParticles.find((q) => q.node === 2) || e.debugParticles[0];
  const c = document.querySelectorAll('canvas')[0];
  const ctx = c.getContext('2d');
  const dpr = c.width / c.clientWidth;
  const d = ctx.getImageData(Math.round(p.x * dpr), Math.round(p.y * dpr), 1, 1).data;
  return { p, dpr, canvas: [c.width, c.height, c.clientWidth, c.clientHeight], px: [d[0], d[1], d[2]], rect: c.getBoundingClientRect().toJSON() };
});
console.log('particle', JSON.stringify(info.p), 'canvasPx', info.px, 'dpr', info.dpr, 'canvas', info.canvas, 'rect', JSON.stringify(info.rect));
const buf = await page.locator('canvas').first().screenshot();
fs.writeFileSync('.dbg-scene.png', buf);
const shot = await page.evaluate(async (b64) => {
  const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
  return { w: c.width, h: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) };
}, buf.toString('base64'));
const at = (x, y) => { const i = (Math.round(y) * shot.w + Math.round(x)) * 4; return [shot.data[i], shot.data[i + 1], shot.data[i + 2]]; };
console.log('shotSize', shot.w, shot.h, 'shotPx', at(info.p.x, info.p.y));
//ascii around particle
for (let y = Math.round(info.p.y) - 4; y <= Math.round(info.p.y) + 4; y++) {
  let s = '';
  for (let x = Math.round(info.p.x) - 8; x <= Math.round(info.p.x) + 8; x++) {
    const c = at(x, y); const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    s += l < 14 ? '.' : l < 30 ? '+' : l < 70 ? '#' : '@';
  }
  console.log(s);
}
await browser.close();
server.kill('SIGTERM');
if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/f'], { stdio: 'ignore' });
