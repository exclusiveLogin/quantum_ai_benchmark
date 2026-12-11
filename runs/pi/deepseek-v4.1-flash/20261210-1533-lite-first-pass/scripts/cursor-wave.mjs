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
await scene.screenshot({ path: path.join(OUT, 'cursor-0-before.png') });

// Курсор в центр сцены и держим: фигура должна остаться узнаваемой, а не «сдуться».
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(1200);
await scene.screenshot({ path: path.join(OUT, 'cursor-1-hold.png') });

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
