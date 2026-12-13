// gallery.mjs — кадры всех топологий для разбора глазами: каждая форма должна читаться
// с одного кадра и отличаться от остальных. Результат: acceptance/topologies/<id>.png.

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve('dist');
const OUT = path.resolve('acceptance/topologies');
const PORT = 4329;
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((request, response) => {
  const url = (request.url || '/').split('?')[0];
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
await page.waitForTimeout(800);

const data = JSON.parse(fs.readFileSync('data.json', 'utf8'));
for (const topology of data.topologies) {
  await page.locator(`[data-topology="${topology.id}"]`).click();
  await page.waitForTimeout(1200);
  await page.locator('[data-testid="scene"]').screenshot({ path: path.join(OUT, `${topology.id}.png`) });
  console.log('shot', topology.id);
}
await browser.close();
server.close();
