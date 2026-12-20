// Смоук-проверка сцены без ручного браузера: статика из dist/, кадр 1280×900,
// доля непустых пикселей канваса и ошибки консоли. Всё поднимается и сносится
// в одном процессе — после проверки не остаётся ни сервера, ни вкладки.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outDir = path.join(root, 'acceptance');
await mkdir(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  try {
    const body = await readFile(path.join(dist, rel));
    res.writeHead(200, { 'content-type': MIME[path.extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    // SPA-навигация: всё неизвестное — index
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
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  // Данные грузятся лениво, движок и терминал монтируются после — даём разгониться.
  await page.waitForTimeout(4000);

  const probe = await page.evaluate(() => {
    const canvas = document.querySelector('.scene-canvas');
    if (!canvas) return { canvas: false };
    const off = document.createElement('canvas');
    off.width = canvas.width;
    off.height = canvas.height;
    const c = off.getContext('2d');
    c.drawImage(canvas, 0, 0);
    const img = c.getImageData(0, 0, off.width, off.height).data;
    let lit = 0;
    for (let i = 3; i < img.length; i += 4) if (img[i] > 8) lit++;
    return {
      canvas: true,
      litRatio: lit / (img.length / 4),
      zones: ['zone-scene', 'panel-header'].map((cls) =>
        Boolean(document.querySelector(`.${cls}`)),
      ),
    };
  });

  await page.screenshot({ path: path.join(outDir, 'smoke-t3-start.png') });
  console.log('смоук:', JSON.stringify(probe));
  console.log('ошибки консоли:', errors.length ? errors.slice(0, 5) : 'нет');

  // Интерактив с числовой пробой: кольцо-подсказка на hover меряем в локальной
  // области у точки курсора (в стороне от свечения ядра), волну от клика — по
  // всему кадру (волна накрывает канвас целиком). Курсор после клика уводим за
  // пределы канваса, чтобы кольцо не попадало в замер волны.
  const scene = await page.locator('.scene-canvas').boundingBox();
  if (scene) {
    /** Акцентные пиксели области канваса; rect — локальные CSS-пиксели,
     *  null — весь кадр. */
    const accentCount = (rect) =>
      page.evaluate((r) => {
        const canvas = document.querySelector('.scene-canvas');
        const rgb = getComputedStyle(document.documentElement)
          .getPropertyValue('--accent-rgb')
          .split(',')
          .map((v) => parseFloat(v.trim()));
        const off = document.createElement('canvas');
        off.width = canvas.width;
        off.height = canvas.height;
        const c = off.getContext('2d', { willReadFrequently: true });
        c.drawImage(canvas, 0, 0);
        const dpr = canvas.width / canvas.getBoundingClientRect().width;
        const x0 = r ? Math.round(r.lx * dpr) : 0;
        const y0 = r ? Math.round(r.ly * dpr) : 0;
        const w = r ? Math.round(r.w * dpr) : off.width;
        const h = r ? Math.round(r.h * dpr) : off.height;
        const img = c.getImageData(x0, y0, w, h).data;
        let hits = 0;
        for (let i = 0; i < img.length; i += 4) {
          if (
            Math.abs(img[i] - rgb[0]) < 60 &&
            Math.abs(img[i + 1] - rgb[1]) < 60 &&
            Math.abs(img[i + 2] - rgb[2]) < 60
          )
            hits++;
        }
        return hits;
      }, rect ?? null);

    /** Максимальное смещение частицы кадра — отклик на курсор числом. */
    const offsetMax = () =>
      page.evaluate(() => window.__sceneBridge?.frameStats()?.offsetMax ?? -1);

    // Точка курсора у внешнего радиуса сферы (частиц много, ядро далеко).
    const hx = scene.x + scene.width * 0.78;
    const hy = scene.y + scene.height * 0.3;
    const rect = {
      lx: scene.width * 0.78 - 100,
      ly: scene.height * 0.3 - 75,
      w: 200,
      h: 150,
    };

    // База без курсора над сценой.
    const frameBase = await accentCount(null);
    const ringBase = await accentCount(rect);
    const offBase = await offsetMax();

    // Курсор в поле частиц: кольцо-подсказка + отталкивание точек.
    await page.mouse.move(hx, hy);
    await page.waitForTimeout(700); // пружина успевает выйти на полку
    const ringHover = await accentCount(rect);
    const offHover = await offsetMax();
    await page.screenshot({ path: path.join(outDir, 'smoke-t3-hover.png') });

    // Клик — волна; курсор уводим за канвас, замер в середине жизни волны.
    await page.mouse.down();
    await page.waitForTimeout(120);
    await page.mouse.up();
    await page.mouse.move(scene.x - 20, scene.y - 20);
    await page.waitForTimeout(320);
    const waveMid = await accentCount(null);
    const offWave = await offsetMax();
    await page.screenshot({ path: path.join(outDir, 'smoke-t3-wave.png') });

    console.log(
      'проба отклика (акцентные пиксели + макс. смещение частицы, px):',
      JSON.stringify({ frameBase, ringBase, ringHover, offBase, offHover, waveMid, offWave }),
    );
  }
} finally {
  await browser.close();
  server.close();
}
