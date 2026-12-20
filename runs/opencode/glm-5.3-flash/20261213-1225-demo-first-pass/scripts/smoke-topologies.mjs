// Смоук-проверка библиотеки топологий (T7): статика из dist/, кадр 1280×900,
// проклик >=4 карточек. Числовая проверка силуэтов — инвариантная к повороту
// камеры: усреднение по 6 кадрам вычитает мерцание и пульсацию, затем считаются
// радиальный и вертикальный профили энергии (12+12 корзин). Поворот вокруг
// вертикали не меняет ни высоту точки, ни её удаление от центра, поэтому база
// «та же форма» схлопывается, а разные формы расходятся в разы. Плюс: морфинг
// двигает кадр, активная карточка подсвечена, плотность P=400 через ползунок
// док-панели, ошибки консоли. Поднимается и сносится в одном процессе.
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

/** Полутоновый кадр канваса в половинном разрешении + светящиеся пиксели. */
const capture = (page, key) =>
  page.evaluate((k) => {
    const canvas = document.querySelector('.scene-canvas');
    if (!canvas) return null;
    const off = document.createElement('canvas');
    off.width = canvas.width;
    off.height = canvas.height;
    const c = off.getContext('2d', { willReadFrequently: true });
    c.drawImage(canvas, 0, 0);
    const img = c.getImageData(0, 0, off.width, off.height).data;
    let lit = 0;
    const hw = Math.floor(off.width / 2);
    const hh = Math.floor(off.height / 2);
    const gray = new Uint8Array(hw * hh);
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < hw; x++) {
        const i = (y * 2 * off.width + x * 2) * 4;
        gray[y * hw + x] = (img[i] + img[i + 1] + img[i + 2]) / 3;
        if (img[i + 3] > 8) lit++;
      }
    }
    window.__t7 = window.__t7 || {};
    window.__t7[k] = gray;
    window.__t7.hw = hw;
    window.__t7.hh = hh;
    return { lit };
  }, key);

/** Усреднение серии кадров: мерцание и пульсация вычитаются, силуэт остаётся. */
const averageInto = (page, keys, dest) =>
  page.evaluate(
    ([ks, d]) => {
      const store = window.__t7;
      const len = store[ks[0]].length;
      const out = new Float32Array(len);
      for (const k of ks) for (let i = 0; i < len; i++) out[i] += store[k][i];
      for (let i = 0; i < len; i++) out[i] /= ks.length;
      store[d] = out;
    },
    [keys, dest],
  );

/** Радиальный и вертикальный профили энергии усреднённого кадра (12+12 корзин,
 * нормировка суммой) — сигнатура формы, инвариантная к повороту камеры. */
const profileOf = (page, key) =>
  page.evaluate((k) => {
    const store = window.__t7;
    const g = store[k];
    const hw = store.hw;
    const hh = store.hh;
    const cx = hw / 2;
    const cy = hh / 2;
    const Rmax = Math.hypot(hw, hh) / 2;
    const rad = new Float64Array(12);
    const ver = new Float64Array(12);
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < hw; x++) {
        const w = g[y * hw + x];
        if (w <= 12) continue;
        rad[Math.min(11, Math.floor((Math.hypot(x - cx, y - cy) / Rmax) * 12))] += w;
        ver[Math.min(11, Math.floor((y / hh) * 12))] += w;
      }
    }
    const norm = (a) => {
      const s = a.reduce((p, v) => p + v, 0) || 1;
      return Array.from(a, (v) => v / s);
    };
    store['p:' + k] = [...norm(rad), ...norm(ver)];
  }, key);

/** L1-расстояние профилей (0..2): одинаковые формы — около нуля. */
const profileDist = (page, a, b) =>
  page.evaluate(
    ([A, B]) => {
      const pa = window.__t7?.['p:' + A];
      const pb = window.__t7?.['p:' + B];
      if (!pa || !pb) return -1;
      let d = 0;
      for (let i = 0; i < pa.length; i++) d += Math.abs(pa[i] - pb[i]);
      return d / 2;
    },
    [a, b],
  );

/** Серия кадров с усреднением: 6 кадров через 350мс (~2с — период мерцания). */
const captureAverage = async (page, dest) => {
  const keys = [];
  for (let i = 0; i < 6; i++) {
    const key = `${dest}-${i}`;
    keys.push(key);
    await capture(page, key);
    if (i < 5) await page.waitForTimeout(350);
  }
  await averageInto(page, keys, dest);
  await profileOf(page, dest);
};

const { chromium } = await import('playwright');
const browser = await chromium.launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  // Данные грузятся лениво, движок и карточки монтируются после — даём разогнаться.
  await page.waitForTimeout(4000);

  const cards = await page.locator('.topo-card').count();
  if (cards !== 14) {
    console.log(`ПРОВАЛ: карточек ${cards}, ожидалось 14`);
    failed = true;
  }

  // Медленный спин: дрейф разворота между усреднениями мал, а профили к нему
  // инвариантны в любом случае.
  await page.evaluate(() => window.__sceneBridge?.setSpeed(0.05));

  // Стартовая сфера — база библиотеки.
  await captureAverage(page, 'sphere');

  // Морфинг живой: сразу после клика кадр ещё заметно меняется.
  await page.click('[data-topo="torus"]');
  await page.waitForTimeout(250);
  const midMorph = await capture(page, 'mid');
  await page.waitForTimeout(1250); // морфинг 850мс + доворот камеры
  const torusLit = await capture(page, 'torus-lit');
  await page.screenshot({ path: path.join(outDir, 'smoke-t7-torus.png') });
  const morphMoves = Math.abs(midMorph.lit - torusLit.lit) / Math.max(1, torusLit.lit);
  if (morphMoves < 0.05) {
    console.log(`ПРОВАЛ: морфинг не двигает кадр (доля ${morphMoves.toFixed(3)})`);
    failed = true;
  }
  await captureAverage(page, 'torus');

  // Проклик ещё трёх форм с усреднёнными сигнатурами и кадрами.
  for (const id of ['fractal-tree', 'lattice-cube', 'bundle-broken']) {
    await page.click(`[data-topo="${id}"]`);
    await page.waitForTimeout(1400);
    await captureAverage(page, id);
    await page.screenshot({ path: path.join(outDir, `smoke-t7-${id}.png`) });
  }

  // База «та же форма»: повторное усреднение активного пучка через паузу.
  await page.waitForTimeout(1200);
  await captureAverage(page, 'bundle-same');
  const baseline = await profileDist(page, 'bundle-broken', 'bundle-same');

  // Сигнатуры всех пяти форм обязаны попарно расходиться в разы от базы.
  const names = ['sphere', 'torus', 'fractal-tree', 'lattice-cube', 'bundle-broken'];
  const dists = {};
  let minDiff = 1;
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const d = await profileDist(page, names[i], names[j]);
      dists[`${names[i]}~${names[j]}`] = +d.toFixed(3);
      if (d >= 0 && d < minDiff) minDiff = d;
    }
  }
  const bar = Math.max(baseline * 3, 0.08);
  if (!(minDiff > bar)) {
    console.log(
      `ПРОВАЛ: сигнатуры слишком близки (мин ${minDiff.toFixed(3)} при базе ${baseline.toFixed(3)}, барьер ${bar.toFixed(3)})`,
    );
    failed = true;
  }

  // Активная карточка подсвечена; ручной выбор отразился в состоянии.
  const activeProbe = await page.evaluate(() => ({
    id: document.querySelector('.topo-card.active')?.getAttribute('data-topo') ?? null,
    total: document.querySelectorAll('.topo-card').length,
  }));
  if (activeProbe.id !== 'bundle-broken' || activeProbe.total !== 14) {
    console.log(`ПРОВАЛ: активная карточка ${JSON.stringify(activeProbe)}`);
    failed = true;
  }

  // Кластеры узлов остаются блоками при любом P: число частиц через ползунок
  // док-панели — путь реального пользователя, как в smoke-dock.
  const slider = page.locator('.dock-slider input[type=range]').nth(3);
  await slider.fill('400');
  await page.waitForTimeout(900);
  const value = await slider.inputValue();
  if (value !== '400') {
    console.log(`ПРОВАЛ: ползунок частиц не принял 400 (${value})`);
    failed = true;
  }
  const dense = await capture(page, 'dense');
  await page.screenshot({ path: path.join(outDir, 'smoke-t7-bundle-400.png') });
  if (!dense || dense.lit < 1000) {
    console.log(`ПРОВАЛ: при P=400 кадр пуст (${JSON.stringify(dense)})`);
    failed = true;
  }

  console.log(
    'смоук T7:',
    JSON.stringify({
      cards,
      morphMoves: +morphMoves.toFixed(3),
      baselineSameShape: +baseline.toFixed(3),
      profileDists: dists,
      bar: +bar.toFixed(3),
      activeCard: activeProbe.id,
      denseLit: dense.lit,
      errors: errors.length ? errors.slice(0, 5) : 'нет',
    }),
  );
} finally {
  await browser.close();
  server.close();
}
if (failed) process.exit(1);
