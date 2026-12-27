// Диагностика шапки: computed-стили бренда + элементные скриншоты в обеих темах.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';

const runRoot = path.resolve(import.meta.dirname, '..');
const PORT = 5214;
const URL = `http://127.0.0.1:${PORT}`;
const win = process.platform === 'win32';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['scripts/lite-door.mjs', '--port', String(PORT)], { stdio: 'inherit', shell: win });
const wait = () => new Promise(res => {
  const t0 = Date.now();
  const tick = () => http.get(URL, () => res(true)).on('error', () => Date.now() - t0 > 15000 ? res(false) : setTimeout(tick, 400));
  tick();
});
if (!await wait()) { console.error('no server'); process.exit(1); }

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(URL, { waitUntil: 'networkidle' });
await sleep(2000);

const dump = async (tag) => {
  const info = await page.evaluate(() => {
    const t = document.querySelector('.qnc-header__title');
    const h = document.querySelector('.qnc-header');
    const cs = t ? getComputedStyle(t) : null;
    const hs = h ? getComputedStyle(h) : null;
    return {
      titleColor: cs?.color, titleBg: cs?.backgroundColor, titleOpacity: cs?.opacity,
      headerBg: hs?.backgroundColor, headerBorder: hs?.borderBottomColor,
      appStyleInk: getComputedStyle(document.querySelector('.qnc-app')).getPropertyValue('--ink'),
      text: t?.textContent,
    };
  });
  console.log(tag, JSON.stringify(info));
  await page.locator('.qnc-header').screenshot({ path: path.join(runRoot, '.verify', `header-${tag}.png`) });
};

await dump('dark');
await page.click('.qnc-theme-btn');
await sleep(700);
await dump('light');

await browser.close();
if (win) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
process.exit(0);
