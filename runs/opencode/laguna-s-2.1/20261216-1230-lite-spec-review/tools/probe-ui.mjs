/**
 * probe-ui.mjs — численная проба UI после фиксов (не каноническая приёмка).
 * Проверяет: ошибки страницы, связи при 55%, клик-волну, отталкивание курсором,
 * пресеты (значения слайдеров + смена силуэта), морфинг, тему и акцент.
 * Запуск: node tools/probe-ui.mjs (артефакты — .verify/probe-*.png, сводка в stdout).
 */
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PORT = 5210;
const BASE = `http://127.0.0.1:${PORT}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const win = process.platform === 'win32';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function waitForServer(timeout = 15000) {
  return new Promise(resolve => {
    const start = Date.now();
    const check = () => {
      const req = http.get(BASE, () => { console.log(`[probe] сервер отвечает за ${Date.now() - start} мс`); req.destroy(); resolve(true); });
      req.on('error', (e) => {
        const el = Date.now() - start;
        if (el > timeout) resolve(false);
        else {
          if (el > 4000 && Math.round(el / 500) % 4 === 0) console.error(`[probe] жду сервер… ${e.code || e.message} @${el}мс`);
          setTimeout(check, 500);
        }
      });
      req.setTimeout(2000, () => req.destroy());
    };
    check();
  });
}

let serverProc = null;
if (existsSync(path.join(runRoot, 'dist', 'index.html'))) {
  serverProc = spawn('node', ['scripts/lite-door.mjs', '--port', String(PORT)], {
    stdio: 'pipe', shell: win, cwd: runRoot,
  });
  serverProc.on('error', e => console.error('probe: spawn error:', e.message));
  serverProc.on('exit', (c, s) => console.error(`[probe] door exit code=${c} sig=${s}`));
  serverProc.stderr?.on('data', d => console.error('[door]', String(d).trim()));
  console.error(`[probe] spawn pid=${serverProc.pid} cwd=${runRoot} dist=OK`);
}

const out = { pageErrors: [], consoleErrors: [] };

try {
  const ready = await waitForServer();
  if (!ready) { console.error('probe: сервер не стартовал'); process.exit(1); }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', err => out.pageErrors.push(String(err.message)));
  page.on('console', msg => { if (msg.type() === 'error') out.consoleErrors.push(msg.text()); });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await sleep(2500);

  /* ── Хелперы: маска «горящих» пикселей канваса сцены ── */
  const litCountIn = async (region) => page.evaluate(({ region: r }) => {
    const c = document.querySelector('.qnc-canvas-2d');
    const ctx2 = c.getContext('2d');
    const img = ctx2.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const [x0, y0, x1, y1] = r || [0, 0, W, H];
    const bg = img[0] > 128 ? 200 : 26; // порог «не фон» (тёмная/светлая тема)
    let lit = 0;
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
        const i = (y * W + x) * 4;
        const lum = img[i] * 0.3 + img[i + 1] * 0.5 + img[i + 2] * 0.2;
        if (lum > bg) lit++;
      }
    }
    return lit;
  }, { region });

  const canvasBox = await page.locator('.qnc-canvas-2d').boundingBox();
  const cx = canvasBox.x + canvasBox.width / 2;
  const cy = canvasBox.y + canvasBox.height / 2;

  /* ── 1. Связи при 55%: плотность 0.55 → 0 → 0.55, разница «горящих» пикселей ── */
  const lit55a = await litCountIn(null);
  const setSlider = (idx, val) => page.evaluate(({ idx: i, val: v }) => {
    const el = document.querySelectorAll('.qnc-slider-input')[i];
    const proto = Object.getPrototypeOf(el);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, { idx, val });
  await setSlider(1, '0');
  await sleep(400);
  const lit0 = await litCountIn(null);
  await setSlider(1, '0.55');
  await sleep(600);
  const lit55b = await litCountIn(null);
  out.links = { lit55a, lit0, lit55b, linkPixels: lit55a - lit0, visible: (lit55a - lit0) > 800 };

  /* ── 2. Клик-волна: синтетический click в центре, новые «горящие» пиксели в кольце 10..70px ── */
  const before = await page.evaluate(() => {
    const c = document.querySelector('.qnc-canvas-2d');
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const dpr = c.width / (c.getBoundingClientRect().width || 1);
    return { img, dpr };
  });
  await page.evaluate(({ cx: x, cy: y }) => {
    const c = document.querySelector('.qnc-canvas-2d');
    c.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true, clientX: x }));
  }, { cx, cy });
  await sleep(90);
  const wave = await page.evaluate(({ before: b, cx: x, cy: y }) => {
    const c = document.querySelector('.qnc-canvas-2d');
    const rect = c.getBoundingClientRect();
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const W = c.width, dpr = c.width / rect.width;
    const lcx = (x - rect.left) * dpr, lcy = (y - rect.top) * dpr;
    let diff = 0;
    const R0 = 8 * dpr, R1 = 75 * dpr;
    for (let y2 = 0; y2 < c.height; y2++) {
      for (let x2 = 0; x2 < W; x2++) {
        const dx = x2 - lcx, dy = y2 - lcy;
        const dd = Math.hypot(dx, dy);
        if (dd < R0 || dd > R1) continue;
        const i4 = (y2 * W + x2) * 4;
        const lum = img[i4] * 0.3 + img[i4 + 1] * 0.5 + img[i4 + 2] * 0.2;
        const lumB = b.img[i4] * 0.3 + b.img[i4 + 1] * 0.5 + b.img[i4 + 2] * 0.2;
        if (lum > 40 && lumB <= 40) diff++;
      }
    }
    return diff;
  }, { before, cx, cy });
  out.wave = { newLitPixels: wave, visible: wave > 15 };
  await page.screenshot({ path: path.join(runRoot, '.verify', 'probe-wave.png') });

  /* ── 3. Отталкивание курсором: мышь в центр на 1.2с → «дыра» в радиусе 70px (до/после в том же радиусе) ── */
  const litInRadius = () => page.evaluate(({ cx: x, cy: y }) => {
    const c = document.querySelector('.qnc-canvas-2d');
    const rect = c.getBoundingClientRect();
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const W = c.width, dpr = c.width / rect.width;
    const lcx = (x - rect.left) * dpr, lcy = (y - rect.top) * dpr;
    let lit = 0;
    for (let y2 = 0; y2 < c.height; y2++) {
      for (let x2 = 0; x2 < W; x2++) {
        if (Math.hypot(x2 - lcx, y2 - lcy) > 70 * dpr) continue;
        const i4 = (y2 * W + x2) * 4;
        const lum = img[i4] * 0.3 + img[i4 + 1] * 0.5 + img[i4 + 2] * 0.2;
        if (lum > 26) lit++;
      }
    }
    return lit;
  }, { cx, cy });
  const holeBefore = await litInRadius();
  await sleep(1200); // контроль: дрейф без курсора
  const holeDrift = await litInRadius();
  await page.mouse.move(cx, cy);
  await sleep(1200);
  const holeAfter = await litInRadius();
  out.cursor = { holeBefore, holeDrift, holeAfter, repels: holeAfter < holeDrift * 0.9 };

  /* ── 4. Пресет Synaptic Storm: значения слайдеров + смена силуэта (габариты маски) ── */
  const bboxOfLit = () => page.evaluate(() => {
    const c = document.querySelector('.qnc-canvas-2d');
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    let minX = W, minY = H, maxX = 0, maxY = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i4 = (y * W + x) * 4;
        const lum = img[i4] * 0.3 + img[i4 + 1] * 0.5 + img[i4 + 2] * 0.2;
        if (lum > 30) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      }
    }
    return { w: maxX - minX, h: maxY - minY, aspect: (maxY - minY) / Math.max(1, maxX - minX) };
  });
  const bboxPre = await bboxOfLit();
  const presetBtns = await page.$$('.qnc-presets .qnc-preset-btn');
  if (presetBtns.length >= 2) await presetBtns[1].click();
  await sleep(1400);
  const sliders = await page.evaluate(() => {
    const els = document.querySelectorAll('.qnc-slider-input');
    return Array.from(els).map(e => e.value);
  });
  const bboxPost = await bboxOfLit();
  out.preset = {
    sliders: sliders,
    speedOk: Math.abs(parseFloat(sliders[0]) - 2.4) < 0.01,
    densityOk: Math.abs(parseFloat(sliders[1]) - 0.85) < 0.01,
    pulseOk: Math.abs(parseFloat(sliders[2]) - 3.2) < 0.01,
    bboxBefore: bboxPre, bboxAfter: bboxPost,
    topologyChanged: Math.abs(bboxPost.aspect - bboxPre.aspect) > 0.15 || Math.abs(bboxPost.h - bboxPre.h) > 30,
  };

  /* ── 5. Морфинг по карточке топологии: mid-кадр ≠ финал ── */
  const cards = await page.$$('.qnc-topology-card');
  if (cards.length >= 1) await cards[0].click(); // → sphere
  await sleep(250);
  const litMid = await litCountIn(null);
  await sleep(1000);
  const litFinal = await litCountIn(null);
  out.morph = { litMid, litFinal, inFlight: litMid !== litFinal };

  /* ── 6. Тема + акцент: фон канваса; акцент меряем в светлой теме (до/после) ── */
  const rGreaterCount = () => page.evaluate(() => {
    const c = document.querySelector('.qnc-canvas-2d');
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < img.length; i += 4) if (img[i] > img[i + 2] + 20) n++;
    return n;
  });
  await page.click('.qnc-theme-btn');
  await sleep(600);
  const corner = await page.evaluate(() => {
    const c = document.querySelector('.qnc-canvas-2d');
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return [img[0], img[1], img[2]];
  });
  const rGreaterBefore = await rGreaterCount();
  await page.selectOption('.qnc-accent-select', '#ff0055');
  await sleep(600);
  const rGreaterAfter = await rGreaterCount();
  out.themeAccent = { corner, lightBgOk: corner[0] > 200 && corner[1] > 200, redShiftBefore: rGreaterBefore, redShiftAfter: rGreaterAfter, accentRepaints: rGreaterAfter > rGreaterBefore * 3 };
  await page.screenshot({ path: path.join(runRoot, '.verify', 'probe-light-accent.png') });

  await browser.close();
} finally {
  if (serverProc) {
    if (win) spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F']);
    else serverProc.kill();
  }
}

console.log(JSON.stringify(out, null, 2));
const ok = out.pageErrors.length === 0 && out.links?.visible && out.wave?.visible && out.preset?.speedOk && out.preset?.densityOk && out.preset?.pulseOk;
console.log(`\nprobe-ui: ${ok ? 'PASS' : 'CHECK'} (pageErrors=${out.pageErrors.length}, consoleErrors=${out.consoleErrors.length})`);
process.exit(ok ? 0 : 2);
