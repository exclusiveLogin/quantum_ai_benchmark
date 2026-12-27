// Диагностика акцента: select → state → канвас (светлая тема).
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const PORT = 5211;
const BASE = `http://127.0.0.1:${PORT}`;
const runRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['scripts/lite-door.mjs', '--port', String(PORT)], { stdio: 'ignore', shell: true, cwd: runRoot });
const wait = (t = 15000) => new Promise(res => {
  const s = Date.now();
  const poll = () => http.get(BASE, () => { res(1); }).on('error', () => Date.now() - s > t ? res(0) : setTimeout(poll, 400));
  poll();
});

try {
  if (!await wait()) { console.error('no server'); process.exit(1); }
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await sleep(2000);
  await page.click('.qnc-theme-btn');
  await sleep(500);

  // опции селекта
  const options = await page.evaluate(() => Array.from(document.querySelectorAll('.qnc-accent-select option')).map(o => ({ v: o.value, t: o.textContent })));
  console.log('OPTIONS:', JSON.stringify(options));

  await page.selectOption('.qnc-accent-select', '#ff0055');
  await sleep(700);

  const state = await page.evaluate(() => {
    const sel = document.querySelector('.qnc-accent-select');
    const dot = document.querySelector('.qnc-header__accent-dot');
    const c = document.querySelector('.qnc-canvas-2d');
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    // топ-цвета «чернил» (тёмные пиксели на светлом фоне)
    const seen = new Map();
    for (let i = 0; i < img.length; i += 4) {
      const lum = img[i] * 0.3 + img[i + 1] * 0.5 + img[i + 2] * 0.2;
      if (lum < 160 && img[i + 3] > 200) {
        const key = `${img[i] >> 4},${img[i + 1] >> 4},${img[i + 2] >> 4}`;
        seen.set(key, (seen.get(key) || 0) + 1);
      }
    }
    const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { selValue: sel.value, dotBg: dot?.style.background, topInk: top };
  });
  console.log('STATE:', JSON.stringify(state, null, 1));
  await browser.close();
} finally {
  spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
}
