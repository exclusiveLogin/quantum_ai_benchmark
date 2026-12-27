// Проверка двух фиксов: бренд в шапке (обе темы) + подписи приборов без наезда на графики.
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
    // Контраст текста бренда с фоном шапки (WCAG-подобная оценка по относительной яркости).
    const parse = (c) => c.match(/\d+(\.\d+)?/g)?.map(Number) ?? [0, 0, 0];
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const [bg, fg] = [parse(hs.backgroundColor), parse(cs.color)];
    const cr = (Math.max(lum(bg), lum(fg)) + 0.05) / (Math.min(lum(bg), lum(fg)) + 0.05);
    // Подписи приборов: не наезжают ли на канвасы.
    const widgets = ['qnc-equalizer', 'qnc-locus'].map(cls => {
      const w = document.querySelector(`.${cls}`);
      const cv = w.querySelector('canvas');
      const cap = w.querySelector('.qnc-widget-caption');
      const cr1 = cv.getBoundingClientRect(), cr2 = cap.getBoundingClientRect();
      return { widget: cls, canvasBottom: Math.round(cr1.bottom), captionTop: Math.round(cr2.top),
               overlapPx: Math.round(cr1.bottom - cr2.top), captionH: Math.round(cr2.height), canvasH: Math.round(cr1.height) };
    });
    return {
      brand: cs.color, headerBg: hs.backgroundColor, contrast: cr.toFixed(2),
      uptime: getComputedStyle(document.querySelector('.qnc-uptime')).color,
      widgets,
    };
  });
  console.log(tag, JSON.stringify(info));
  await page.locator('.qnc-header').screenshot({ path: path.join(runRoot, '.verify', `header-${tag}.png`) });
  await page.locator('.qnc-equalizer').screenshot({ path: path.join(runRoot, '.verify', `eq-${tag}.png`) });
  await page.locator('.qnc-locus').screenshot({ path: path.join(runRoot, '.verify', `locus-${tag}.png`) });
};

await dump('dark');
await page.click('.qnc-theme-btn');
await sleep(700);
await dump('light');

await browser.close();
if (win) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']);
process.exit(0);
