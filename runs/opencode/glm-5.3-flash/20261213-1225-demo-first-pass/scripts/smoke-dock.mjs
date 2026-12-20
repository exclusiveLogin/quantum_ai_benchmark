// Смоук дока (T5): пресет Storm меняет акцент/темп/лог, слайдеры дают
// немедленный эффект без пересоздания канваса. Статика из dist/, всё сносится
// в конце процесса.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outDir = path.join(root, 'acceptance');
await mkdir(outDir, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  try {
    const body = await readFile(path.join(dist, rel));
    res.writeHead(200, { 'content-type': MIME[path.extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    const body = await readFile(path.join(dist, 'index.html'));
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(body);
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

const { chromium } = await import('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);

  // Канвас живой и не пересоздаётся: метим узел и читаем после действий.
  const canvasStamp = await page.evaluate(() => {
    const c = document.querySelector('.scene-canvas');
    c.dataset.stamp = 'alive';
    return true;
  });

  // Пресет Storm: акцент, активная кнопка, лог WARN.
  await page.getByRole('button', { name: 'Synaptic Storm' }).click();
  await page.waitForTimeout(700);
  const stormAccent = await page.evaluate(
    () => document.documentElement.style.getPropertyValue('--accent').trim(),
  );
  const activeBtn = await page.evaluate(() =>
    document.querySelector('.preset-btn.active')?.textContent ?? 'none',
  );

  // Плотность связей в максимум: подпись 100%.
  const density = page.locator('.dock-slider input[type=range]').nth(1);
  await density.fill('1');
  await page.waitForTimeout(400);

  // Частицы в максимум: подпись 400, канвас плотнее.
  const particles = page.locator('.dock-slider input[type=range]').nth(3);
  await particles.fill('400');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, 'smoke-t5-storm.png') });

  // Частота импульсов в максимум: пульсовые строки учащаются.
  const pulseBefore = await page.locator('.log-line .lv-pulse').count();
  const hz = page.locator('.dock-slider input[type=range]').nth(2);
  await hz.fill('6');
  await page.waitForTimeout(3000);
  const pulseAfter = await page.locator('.log-line .lv-pulse').count();

  const values = await page.evaluate(() =>
    [...document.querySelectorAll('.slider-value')].map((el) => el.textContent),
  );
  const canvasSame = await page.evaluate(
    () => document.querySelector('.scene-canvas')?.dataset.stamp === 'alive',
  );

  console.log(
    JSON.stringify(
      {
        canvasStamp,
        canvasSame,
        stormAccent,
        activeBtn,
        values,
        pulseBefore,
        pulseAfter,
        errors: errors.length ? errors.slice(0, 3) : 'нет',
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  server.close();
}
