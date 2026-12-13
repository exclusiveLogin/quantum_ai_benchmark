// shots.mjs — быстрые кадры сцены для разбора глазами: тёмная/светлая тема и фокус узла.

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve('dist');
const OUT = path.resolve('acceptance/shots');
const PORT = 4331;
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
await page.waitForTimeout(900);

const scene = page.locator('[data-testid="scene"]');
await scene.screenshot({ path: path.join(OUT, 'dark-sphere.png') });

await page.locator('.ghost-button').click();
await page.waitForTimeout(700);
await scene.screenshot({ path: path.join(OUT, 'light-sphere.png') });
await page.locator('.ghost-button').click();
await page.waitForTimeout(500);

await page.locator('[data-node-id="NX-05"]').click();
await page.locator('[data-node-id="NX-07"]').click();
await page.waitForTimeout(700);
await page.screenshot({ path: path.join(OUT, 'focus-two-nodes.png') });
await scene.screenshot({ path: path.join(OUT, 'focus-scene.png') });

await browser.close();
server.close();
console.log('shots ok');
