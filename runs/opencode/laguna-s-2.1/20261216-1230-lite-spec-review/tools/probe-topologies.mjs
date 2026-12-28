// Проба топологий: обходит все 14 карточек, меряет экранный bbox облака (центр,
// размер % зоны), затем кольцо курсора (следует за курсором?) и ударную волну
// (центр == точка клика?), затем сброс смещений при смене топологии.
// Отчёт: .verify/topologies-report.json; код возврата 1 при любом FAIL-гейте.
// Запуск: node tools/probe-topologies.mjs (из корня прогона; раздаёт dist/).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import http from 'node:http';

const PORT = 5216;
const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let p = decodeURIComponent(url.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.join(DIST, ...p.split('/').filter(Boolean));
    const data = await readFile(file).catch(() => readFile(path.join(DIST, 'index.html')));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});

async function waitServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      await new Promise((res, rej) => {
        const rq = http.get(url, r => { res(); rq.destroy(); });
        rq.on('error', rej); rq.setTimeout(500, () => { rq.destroy(); rej(new Error('timeout')); });
      });
      return true;
    } catch { await sleep(500); }
  }
  return false;
}

const TOPOLOGIES = ['sphere', 'torus', 'disc', 'helix', 'bundle', 'bundle-broken', 'fractal-tree', 'fractal-shell', 'fractal-snowflake', 'fractal-tetra', 'shard-field', 'vortex', 'lattice-cube', 'nebula'];

const report = { gates: {}, topologies: [], ring: {}, wave: {}, chain: {} };
let failed = false;
const gate = (name, ok, extra = {}) => { report.gates[name] = { ok, ...extra }; if (!ok) { failed = true; console.log(`FAIL ${name}`, JSON.stringify(extra)); } };

await new Promise(r => server.listen(PORT, r));
if (!(await waitServer(`http://localhost:${PORT}/`))) { console.error('server not up'); process.exit(1); }

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await sleep(2400); // стартовый build + первые кадры

const canvas = page.locator('.qnc-canvas-2d');
const box = await canvas.boundingBox();
if (!box) { console.error('no canvas'); process.exit(1); }

// Метрики экранного облака: bbox засвеченных пикселей канваса (отличие от фона >90 суммарно)
const measure = () => page.evaluate(() => {
  const cv = document.querySelector('.qnc-canvas-2d');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const img = ctx.getImageData(0, 0, W, H).data;
  const bg = [img[4], img[5], img[6]];
  let minX = W, maxX = -1, minY = H, maxY = -1, count = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const diff = Math.abs(img[i] - bg[0]) + Math.abs(img[i + 1] - bg[1]) + Math.abs(img[i + 2] - bg[2]);
      if (diff > 90) {
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return { w: W, h: H, minX, maxX, minY, maxY, count, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
});

const capture = () => page.evaluate(() => {
  const cv = document.querySelector('.qnc-canvas-2d');
  const ctx = cv.getContext('2d');
  return { W: cv.width, H: cv.height, d: Array.from(ctx.getImageData(0, 0, cv.width, cv.height).data) };
});

// Дифф двух кадров (device px). opts: { band:[r0,r1], cx, cy } — учитывать только кольцевую зону
const frameDiff = (A, B, opts = {}) => {
  const { W, H, d: a } = A, b = B.d;
  let minX = W, maxX = -1, minY = H, maxY = -1, count = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) {
      if (opts.band) {
        const [r0, r1] = opts.band;
        const rr = Math.hypot(x - opts.cx, y - opts.cy);
        if (rr < r0 || rr > r1) continue;
      }
      count++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, count, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
};

const clickCard = (i) => page.evaluate(idx => document.querySelectorAll('.qnc-topology-card')[idx].click(), i);

// ── 1) Обход 14 топологий: центрирование и масштаб ──
console.log('== обход топологий ==');
for (let i = 0; i < TOPOLOGIES.length; i++) {
  await clickCard(i);
  // Морфинг 850 мс, затем пауза ≥1200 мс до стабилизации наклона камеры:
  // кадр topo-*.png снимается итоговый (целевой ракурс топологии),
  // а не переходный/осевой, при котором формы читаются кольцами.
  await sleep(850 + 1200);
  const m = await measure();
  const zone = Math.min(m.w, m.h);
  const dims = Math.max(m.maxX - m.minX, m.maxY - m.minY);
  const pct = (dims / zone) * 100;
  const offX = (m.cx - m.w / 2) / zone * 100;
  const offY = (m.cy - m.h / 2) / zone * 100;
  const ok = Math.abs(offX) <= 7 && Math.abs(offY) <= 7 && pct >= 46 && pct <= 66;
  if (!ok) failed = true;
  report.topologies.push({ id: TOPOLOGIES[i], pctZone: +pct.toFixed(1), offXpct: +offX.toFixed(2), offYpct: +offY.toFixed(2), lit: m.count, ok });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${TOPOLOGIES[i].padEnd(18)} ${pct.toFixed(0).padStart(3)}% зоны, центр (${offX.toFixed(1)}, ${offY.toFixed(1)})% зоны от середины`);
  await page.locator('.qnc-scene').screenshot({ path: `.verify/topo-${String(i).padStart(2, '0')}-${TOPOLOGIES[i]}.png` });
}
report.gates['topologies-centered-scaled'] = { ok: !failed };

// ── 2) Кольцо курсора: появляется у курсора и следует за ним ──
console.log('== кольцо курсора ==');
await page.mouse.move(box.x - 100, box.y - 100); // вне канваса
await sleep(400);
const A = await capture();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); // центр канваса
await sleep(400);
const B = await capture();
await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60); // смещение +60/+60
await sleep(400);
const C = await capture();

const dpr = B.W / box.width; // device px на CSS px
const cursorDev = (cx, cy) => ({ x: (cx - box.x) * dpr, y: (cy - box.y) * dpr });
const p1 = cursorDev(box.x + box.width / 2, box.y + box.height / 2);
const p2 = cursorDev(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60);

// Кольцо (радиус ~120 css px) ищем диффом в кольцевой полосе 100..140 device px вокруг курсора
const ringBand = (A, B, center) => frameDiff(A, B, { band: [100, 140], cx: center.x, cy: center.y });
const r1 = ringBand(A, B, p1);
const r2 = ringBand(B, C, p2);
const ringErr1 = { x: +(r1.cx - p1.x).toFixed(1), y: +(r1.cy - p1.y).toFixed(1) };
const ringErr2 = { x: +(r2.cx - p2.x).toFixed(1), y: +(r2.cy - p2.y).toFixed(1) };
const ringOk = r1.count > 200 && r2.count > 200 && Math.abs(ringErr1.x) <= 12 && Math.abs(ringErr1.y) <= 12 && Math.abs(ringErr2.x) <= 12 && Math.abs(ringErr2.y) <= 12;
report.ring = { pixels1: r1.count, pixels2: r2.count, err1: ringErr1, err2: ringErr2, ok: ringOk };
gate('ring-follows-cursor', ringOk, report.ring);
console.log(`кольцо: пикселей ${r1.count}/${r2.count}, отклонение центра от курсора ${JSON.stringify(ringErr1)} / ${JSON.stringify(ringErr2)} device px`);

// ── 3) Ударная волна: центр == точка клика ──
console.log('== ударная волна ==');
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await sleep(500);
const W1 = await capture(); // до клика (кольцо курсора уже в кадре)
const clickX = box.x + box.width / 2, clickY = box.y + box.height / 2;
await page.mouse.click(clickX, clickY);
await sleep(130);
const W2 = await capture(); // волна в кадре (радиус ~30-45 css px от центра клика)
const clickDev = cursorDev(clickX, clickY);
// волна живёт в полосе 5..80 device px вокруг точки клика; пульсирующее кольцо (~120) не попадает
const wd = frameDiff(W1, W2, { band: [5, 80], cx: clickDev.x, cy: clickDev.y });
const waveErr = { x: +(wd.cx - clickDev.x).toFixed(1), y: +(wd.cy - clickDev.y).toFixed(1) };
const waveOk = wd.count > 40 && Math.abs(waveErr.x) <= 25 && Math.abs(waveErr.y) <= 25;
report.wave = { pixels: wd.count, err: waveErr, ok: waveOk };
gate('wave-at-click', waveOk, report.wave);
console.log(`волна: пикселей ${wd.count}, отклонение центра от точки клика ${JSON.stringify(waveErr)} device px`);

// ── 4) Сброс смещений при смене топологии (курсор стоит на облаке, отталкивание активно) ──
console.log('== сброс смещений ==');
await clickCard(0); // sphere как фон-«до»
await sleep(1700);
await page.mouse.move(box.x - 100, box.y - 100); // вне канваса: чистый bbox
await sleep(400);
const cleanSphere = await measure();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); // курсор в центр
await sleep(1500); // отталкивание накапливает смещения
const displacedSphere = await measure();
await clickCard(3); // helix при курсоре, СТОЯЩЕМ в центре (мышь не переносим)
await sleep(2600); // морфинг + стабилизация
const helixWithHistory = await measure();
await page.mouse.move(box.x - 100, box.y - 100);
await sleep(400);
const cleanHelix = await measure();
const zone = Math.min(cleanHelix.w, cleanHelix.h);
const dims = (m) => Math.max(m.maxX - m.minX, m.maxY - m.minY);
const dimRatio = dims(helixWithHistory) / dims(cleanHelix);
const centerErr = { x: +(helixWithHistory.cx - cleanHelix.cx).toFixed(1), y: +(helixWithHistory.cy - cleanHelix.cy).toFixed(1) };
const chainOk = dimRatio <= 1.2 && Math.abs(centerErr.x) <= zone * 0.08 && Math.abs(centerErr.y) <= zone * 0.08;
report.chain = {
  dimRatio: +dimRatio.toFixed(3), centerErr,
  cleanSpherePct: +(dims(cleanSphere) / zone * 100).toFixed(1),
  displacedSpherePct: +(dims(displacedSphere) / zone * 100).toFixed(1),
  ok: chainOk,
};
gate('offsets-reset-on-topology-change', chainOk, report.chain);
console.log(`сброс смещений: dims(со сменой при активном курсоре)/dims(чистый) = ${dimRatio.toFixed(2)}, сдвиг центра ${JSON.stringify(centerErr)} px`);

await browser.close();
server.close();
writeFileSync(path.join(ROOT, '.verify', 'topologies-report.json'), JSON.stringify(report, null, 2));
console.log(failed ? 'probe-topologies: FAIL' : 'probe-topologies: PASS');
process.exit(failed ? 1 : 0);
