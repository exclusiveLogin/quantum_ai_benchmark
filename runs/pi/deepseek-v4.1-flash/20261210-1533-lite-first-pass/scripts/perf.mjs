// perf.mjs — замер отрисовки: время кадра и худшие кадры при 150 и 400 частицах.
//
// Зачем: «оптимизировать» без числа — гадание. Скрипт открывает собранное демо, задаёт число
// частиц, снимает 3 секунды таймингов requestAnimationFrame (mean / p95 / worst) и печатает итог.

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve('dist');
const PORT = 4335;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((request, response) => {
  const url = (request.url || '/').split('?')[0];
  if (url === '/favicon.ico') {
    response.writeHead(204);
    response.end();
    return;
  }
  const file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);

async function setSlider(id, value) {
  await page.evaluate(
    ([selector, val]) => {
      const input = document.querySelector(selector);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, String(val));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [`[data-slider="${id}"]`, value],
  );
}

async function frameStats(ms = 3000) {
  return page.evaluate(async (duration) => {
    const times = [];
    await new Promise((resolve) => {
      let last = performance.now();
      const started = last;
      const tick = (now) => {
        times.push(now - last);
        last = now;
        if (now - started < duration) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const sorted = [...times].sort((a, b) => a - b);
    const mean = times.reduce((sum, v) => sum + v, 0) / times.length;
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const worst = sorted[sorted.length - 1];
    return { frames: times.length, mean, p95, worst, fps: 1000 / mean };
  }, ms);
}

for (const [particles, topologies] of [
  [150, ['sphere', 'torus']],
  [400, ['sphere', 'lattice-cube']],
]) {
  await setSlider('particleCount', particles);
  await page.waitForTimeout(1200);
  for (const topology of topologies) {
    await page.locator(`[data-topology="${topology}"]`).click();
    await page.waitForTimeout(1100);
    const stats = await frameStats();
    console.log(
      `${particles} частиц · ${topology}: ${stats.fps.toFixed(1)} fps, mean ${stats.mean.toFixed(2)} ms, `
        + `p95 ${stats.p95.toFixed(2)} ms, worst ${stats.worst.toFixed(2)} ms (${stats.frames} кадров)`,
    );
  }
}

await browser.close();
server.close();
