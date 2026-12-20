// Смоук датчиков от узлов (T6): эквалайзер и локус живут от геометрии сцены —
// полосы едут при вращении, скачок при морфинге топологии. Статика из dist/,
// всё поднимается и сносится в одном процессе.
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
  await page.waitForTimeout(3000);

  /** Снимок канваса датчика → число отличий от предыдущего снимка. */
  const grabDiff = (idx) =>
    page.evaluate((idx) => {
      const canvas = document.querySelectorAll('.sensor-canvas')[idx];
      if (!canvas) return -1;
      const off = document.createElement('canvas');
      off.width = canvas.width;
      off.height = canvas.height;
      const c = off.getContext('2d', { willReadFrequently: true });
      c.drawImage(canvas, 0, 0);
      const img = c.getImageData(0, 0, off.width, off.height).data;
      let diff = 0;
      window.__snaps ??= [];
      const prev = window.__snaps[idx];
      if (prev) {
        for (let i = 0; i < img.length; i += 4) {
          if (
            Math.abs(img[i] - prev[i]) > 24 ||
            Math.abs(img[i + 1] - prev[i + 1]) > 24 ||
            Math.abs(img[i + 2] - prev[i + 2]) > 24
          )
            diff++;
        }
      }
      window.__snaps[idx] = img;
      return diff;
    }, idx);

  // База: первый снимок возвращает 0.
  await grabDiff(0);
  await grabDiff(1);
  await page.waitForTimeout(800);
  // Живой дрейф от вращения/наклона камеры — без кликов.
  const eqLive = await grabDiff(0);
  const locusLive = await grabDiff(1);

  // Морфинг: Storm перестраивает фигуру радикально — полосы и эллипсы скачком.
  await page.getByRole('button', { name: 'Synaptic Storm' }).click();
  await page.waitForTimeout(1600); // морфинг 850мс из данных + оседание
  const eqMorph = await grabDiff(0);
  const locusMorph = await grabDiff(1);

  await page.screenshot({ path: path.join(outDir, 'smoke-t6-sensors.png') });

  console.log(
    'проба датчиков (отличающихся пикселей):',
    JSON.stringify({ eqLive, locusLive, eqMorph, locusMorph }),
  );
  console.log('ошибки консоли:', errors.length ? errors.slice(0, 3) : 'нет');
} finally {
  await browser.close();
  server.close();
}
