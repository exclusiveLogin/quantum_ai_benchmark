#!/usr/bin/env node
/**
 * Замер длин связей (диагностика «верёвок»): для каждой топологии — число связей
 * и максимум в мировом/экранном пространстве. Запуск: из front/ — `node ../acceptance/link-probe.mjs`.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.resolve(here, '..');
const distDir = path.join(runDir, 'front', 'dist');
const NESTED = '/dist';
const PORT = 4524;
const require = createRequire(path.join(runDir, 'front', 'package.json'));
const { chromium } = require('playwright');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const rel = (req.url || '/').split('?')[0].slice(NESTED.length) || '/index.html';
  const file = path.join(distDir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}${NESTED}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="scene-canvas"]');
  await page.waitForTimeout(1500);
  const topos = await page.evaluate(() =>
    [...document.querySelectorAll('.topo-card')].map((b) => b.getAttribute('data-testid').replace('topology-', '')));
  for (const t of topos) {
    await page.click(`[data-testid="topology-${t}"]`);
    await page.waitForTimeout(1300); // морфинг закончился
    const st = await page.evaluate(() => window.__qnc.linkStats());
    console.log(`${t.padEnd(18)} links=${String(st.count).padStart(5)}  maxWorld=${st.maxWorld.toFixed(3)}  maxScreen=${st.maxScreen.toFixed(0)}px`);
  }
} finally {
  await browser.close();
  server.close();
}