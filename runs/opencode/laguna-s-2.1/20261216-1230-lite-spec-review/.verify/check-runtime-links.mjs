// Runtime-чек связей: середина морфинга (связи идут вместе с точками?) и
// стабилизированный torus — метрики «прямой через отверстие»:
//   litCenter — засвеченные пиксели в центральном диске радиусом 0.25·R_проек;
//   centerRun — длиннейший непрерывный засвет по центральной строке bbox
//   (до фикса: сплошная прямая ≈ на всю ширину формы; после: разрывы на дырке).
// Кадры: .verify/check-torus-midmorph.png, .verify/check-torus-final.png.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import http from 'node:http';

const PORT = 5231;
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
await new Promise(r => server.listen(PORT, r));
for (let i = 0; i < 40; i++) {
  try { await new Promise((res, rej) => { const rq = http.get(`http://localhost:${PORT}/`, r => { res(); rq.destroy(); }); rq.on('error', rej); rq.setTimeout(400, () => rej(new Error('t'))); }); break; } catch { await sleep(400); }
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await sleep(2400);

const analyze = () => page.evaluate(() => {
  const cv = document.querySelector('.qnc-canvas-2d');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const img = ctx.getImageData(0, 0, W, H).data;
  const bg = [img[4], img[5], img[6]];
  let minX = W, maxX = -1, minY = H, maxY = -1;
  const lit = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (Math.abs(img[i] - bg[0]) + Math.abs(img[i + 1] - bg[1]) + Math.abs(img[i + 2] - bg[2]) > 90) {
      lit.push([x, y]);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const cx = (minX + maxX) / 2, cyy = (minY + maxY) / 2;
  const rProj = Math.max(maxX - minX, maxY - minY) / 2;
  const rTest = rProj * 0.25;
  let litCenter = 0;
  for (const [x, y] of lit) if (Math.hypot(x - cx, y - cyy) <= rTest) litCenter++;
  // длиннейший непрерывный засвет по центральной строке в пределах bbox
  const row = Math.round(cyy);
  let run = 0, best = 0;
  for (let x = minX; x <= maxX; x++) {
    const i = (row * W + x) * 4;
    const d = Math.abs(img[i] - bg[0]) + Math.abs(img[i + 1] - bg[1]) + Math.abs(img[i + 2] - bg[2]);
    if (d > 90) { run++; if (run > best) best = run; } else run = 0;
  }
  return { w: W, h: H, bbox: [maxX - minX, maxY - minY], rProj, litCenter, centerRun: best, litAll: lit.length };
});

const clickCard = (i) => page.evaluate(idx => document.querySelectorAll('.qnc-topology-card')[idx].click(), i);

// ── середина морфинга sphere→torus: связи должны идти вместе с точками ──
await clickCard(1);
await sleep(250);
const mid = await analyze();
await page.locator('.qnc-scene').screenshot({ path: '.verify/check-torus-midmorph.png' });
// ── стабилизированный torus: метрики «прямой через отверстие» ──
await sleep(2050 - 250);
const fin = await analyze();
await page.locator('.qnc-scene').screenshot({ path: '.verify/check-torus-final.png' });

console.log(`mid-morph (+250 мс): lit=${mid.litAll}, bbox=${mid.bbox}, R_проек=${mid.rProj.toFixed(0)} px`);
console.log(`torus итоговый:      lit=${fin.litAll}, bbox=${fin.bbox}, R_проек=${fin.rProj.toFixed(0)} px`);
console.log(`засвет в диске 0.25R: mid=${mid.litCenter}, final=${fin.litCenter} px`);
console.log(`длиннейший засвет центральной строки: mid=${mid.centerRun}, final=${fin.centerRun} px (R=${fin.rProj.toFixed(0)})`);
const holeOk = fin.litCenter < 40 && fin.centerRun < fin.rProj * 0.5;
console.log(holeOk ? 'runtime-links: OK (прямой через отверстие нет)' : 'runtime-links: FAIL (связи через центр остались)');

await browser.close();
server.close();
writeFileSync(path.join(ROOT, '.verify', 'check-runtime-links.json'), JSON.stringify({ mid, final: fin, holeOk }, null, 2));
process.exit(holeOk ? 0 : 1);
