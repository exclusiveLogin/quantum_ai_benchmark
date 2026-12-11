// cursor-wave.mjs — кадры реакций: влияние курсора на частицы и ударная волна от клика.
// Нужен, чтобы проверять силу отталкивания глазами: фигура должна оставаться читаемой.

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve('dist');
const OUT = path.resolve('acceptance/shots');
const PORT = 4333;
fs.mkdirSync(OUT, { recursive: true });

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

const scene = page.locator('[data-testid="scene"]');
const box = await scene.boundingBox();

/** «Чернила» в круге радиуса r вокруг точки сцены (в CSS-пикселях) и по всему кадру. */
async function inkAround(cssX, cssY, radius) {
  return page.evaluate(
    ([x, y, r]) => {
      const canvas = document.querySelector('[data-testid="scene"]');
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      const off = document.createElement('canvas');
      off.width = canvas.width;
      off.height = canvas.height;
      const ctx = off.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const histogram = new Uint32Array(256);
      const lum = new Float32Array(canvas.width * canvas.height);
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        lum[p] = value;
        histogram[Math.round(value)] += 1;
      }
      let bg = 0;
      for (let i = 1; i < 256; i++) if (histogram[i] > histogram[bg]) bg = i;
      let maxLum = 0;
      for (let p = 0; p < lum.length; p++) if (lum[p] > maxLum) maxLum = lum[p];
      const threshold = Math.max(bg + 30, bg + 0.32 * (maxLum - bg));
      const cx = x * scale;
      const cy = y * scale;
      const rr = r * scale;
      let inside = 0;
      let inner = 0;
      let total = 0;
      const innerR = 14 * scale;
      for (let py = 0; py < canvas.height; py++) {
        for (let px = 0; px < canvas.width; px++) {
          if (lum[py * canvas.width + px] <= threshold) continue;
          total += 1;
          const d2 = (px - cx) ** 2 + (py - cy) ** 2;
          if (d2 <= rr * rr) inside += 1;
          if (d2 <= innerR * innerR) inner += 1;
        }
      }
      return { inside, inner, total, bg, threshold };
    },
    [cssX, cssY, radius],
  );
}
await scene.screenshot({ path: path.join(OUT, 'cursor-0-before.png') });
const centerX = box.x + box.width / 2 - box.x;
const centerY = box.y + box.height / 2 - box.y;
const before = await inkAround(centerX, centerY, 70);

// Курсор в центр сцены и держим: фигура должна остаться узнаваемой, а не «сдуться».
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(1200);
await scene.screenshot({ path: path.join(OUT, 'cursor-1-hold.png') });
const after = await inkAround(centerX, centerY, 70);
console.log(
  `курсор: r=70px ${before.inside} -> ${after.inside}; сердцевина r=14px ${before.inner} -> ${after.inner}; `
    + `всего ${before.total} -> ${after.total} (порог ${before.threshold})`,
);

// Клик: ударная волна.
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
for (const delay of [120, 300, 600]) {
  await page.waitForTimeout(delay === 120 ? 120 : delay - 120);
  await scene.screenshot({ path: path.join(OUT, `wave-${delay}.png`) });
}

// Убираем курсор и смотрим, вернулась ли форма.
await page.mouse.move(5, 500);
await page.waitForTimeout(1500);
await scene.screenshot({ path: path.join(OUT, 'cursor-2-return.png') });

await browser.close();
server.close();
console.log('кадры: acceptance/shots/cursor-*.png, wave-*.png');
