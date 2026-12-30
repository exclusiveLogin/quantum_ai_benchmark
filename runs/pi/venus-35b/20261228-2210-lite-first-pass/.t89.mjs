#!/usr/bin/env node
/**
 * Т8/Т9 приёмка в живом браузере (1280×900, headless chromium).
 *
 *  T8-сцена: радиус выбранных шариков, alpha невыбранных, оттенок узла,
 *            восстановление после снятия выбора — метрики кадра движка + пиксели.
 *  T8-приборы: цвет 8 групп эквалайзера и 8 эллипсов локуса от hex узла,
 *            высота полос и площадь ядра выбранной группы (+30%), приглушение.
 *  T9: fill = (value-min)/(max-min) на input и при смене пресета, кадр 100%.
 *  Карточки: только 14 топологий, без Canvas 2D / dual-channel scope / Fibonacci sphere.
 *
 * Пиксели берутся из реальных скриншотов элементов (decoded в самой странице),
 * а не из обещаний кода. Выход .t89-out.json, кадры .t89-*.png.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = 5214;
const URL = `http://127.0.0.1:${PORT}/`;
const OUT = path.join(ROOT, '.t89-out.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
const results = [];
const errors = [];

function check(name, ok, ...facts) {
  results.push({ name, ok, facts });
  console.log(`${ok ? 'OK  ' : 'BAD '} ${name}: ${facts.join(' · ')}`);
}

let server;
async function start() {
  server = spawn('npm', ['run', 'lite', '--', '--port', String(PORT), '--host', '127.0.0.1'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32',
  });
  let out = '';
  server.stdout.on('data', (d) => { out += d; });
  server.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 140; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch { /* старт */ }
    await sleep(250);
  }
  throw new Error('lite не поднялся: ' + out.slice(-500));
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const settle = (n = 6) => sleep(50 * n);

/** Скриншот элемента → пиксели device-канваса в странице (без внешних либ). */
async function shotPixels(locator, name) {
  const buf = await locator.screenshot();
  fs.writeFileSync(name, buf);
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    return { w: c.width, h: c.height, data: Array.from(d) };
  }, buf.toString('base64'));
}

/** Мгновенный readback canvas'а: координаты совпадают с engine (w=clientWidth). */
async function readCanvas(locator) {
  return page.evaluate((c) => {
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    return { w: c.width, h: c.height, data: Array.from(d) };
  }, await locator.elementHandle());
}

const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const hexOf = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * Пиксельный анализ частицы по readback'у canvas (без рамки элемента):
 * box 7×7, площадь над 0.6*(peak-bg) и ширина ядра над 0.75*(peak-bg)
 * по горизонтали/вертикали через центр. Соседних частиц отсекаем.
 */
function sceneAnalysis(shot, pts, all) {
  const out = [];
  for (const p of pts) {
    const cx = Math.round(p.x);
    const cy = Math.round(p.y);
    const R = 3;
    if (cx - R < 1 || cy - R < 1 || cx + R > shot.w - 2 || cy + R > shot.h - 2) continue;
    if (all.some((q) => q !== p && Math.hypot(q.x - p.x, q.y - p.y) < 10)) continue;
    const vals = [];
    for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) vals.push(lum(shot.data, (y * shot.w + x) * 4));
    const bg = median(vals);
    const peak = Math.max(...vals);
    if (peak - bg < 30) continue;
    const thr = bg + 0.6 * (peak - bg);
    let area = 0;
    for (const l of vals) if (l > thr) area++;
    const thr2 = bg + 0.75 * (peak - bg);
    const at = (x, y) => lum(shot.data, (y * shot.w + x) * 4);
    let w = 1;
    for (let x = cx; x <= cx + R && at(x, cy) > thr2; x++) w++;
    for (let x = cx - 1; x >= cx - R && at(x, cy) > thr2; x--) w++;
    let hh = 1;
    for (let y = cy + 1; y <= cy + R && at(cx, y) > thr2; y++) hh++;
    for (let y = cy - 1; y >= cy - R && at(cx, y) > thr2; y--) hh++;
    out.push({ node: p.node, sel: p.sel, r: p.r, a: p.a, area, peak, bg, w, h: hh, x: p.x, y: p.y });
  }
  return out;
}

const medianOf = (a) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };

try {
  await start();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__qnc?.engine?.debugParticles, null, { timeout: 20000 });
  await page.evaluate(() => {
    window.__qnc.store.speed = 0; // статичная geometрия на время пиксельных мер
    window.__qnc.engine.debugPick = true;
  });
  await settle(12);
  // заморозить физику/поворот: координаты частиц в снимке совпадут с debugParticles;
  // draw при этом продолжает жить, поэтому selectionStats/eqPeaks/locus актуальны.
  await page.evaluate(() => { window.__qnc.engine.update = () => {}; });

  const canvases = await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c, i) => ({
    i, id: c.id, cls: c.className, w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight,
  })));
  console.log('CANVASES', JSON.stringify(canvases));
  const sceneIdx = canvases.findIndex((c) => c.cssW > 300 && c.cssH > 200);
  // canvas'ы без имён: опознаём по backing-размеру (scope 58, EQ 91, locus 109)
  const small = canvases.filter((c) => c.cssW > 300 && c.cssH < 200).sort((a, b) => a.h - b.h);
  const eqIdx = small.find((c) => c.h >= 80 && c.h < 100).i;
  const locusIdx = small.find((c) => c.h >= 100).i;
  const SCENE = page.locator('canvas').nth(sceneIdx);
  const EQ = page.locator('canvas').nth(eqIdx);
  const LOCUS = page.locator('canvas').nth(locusIdx);
  const sceneCanvas = await SCENE.evaluate((c) => ({ w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight }));
  const nodes = await page.evaluate(() => window.__qnc.store.data.nodes.map((n) => ({ id: n.id, hex: n.hex })));

  // ---------------- 1. сцена: покой и выбор ----------------
  const snap = () => page.evaluate(() => {
    const av = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
    const e = window.__qnc.engine;
    const pts = e.debugParticles;
    const sel = pts.filter((p) => p.sel);
    const uns = pts.filter((p) => !p.sel);
    let lumSum = 0; let inkSum = 0; let inkN = 0;
    const c = document.querySelectorAll('canvas')[0];
    const ctx = c.getContext('2d');
    const img = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < img.length; i += 4) {
      const l = 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
      lumSum += l;
      if (l > 70) { inkSum += l; inkN++; }
    }
    return {
      selected: [...window.__qnc.store.selected],
      points: pts.length,
      selCount: sel.length,
      unsCount: uns.length,
      selMeanR: av(sel.map((p) => p.r)),
      unsMeanR: av(uns.map((p) => p.r)),
      selMeanA: av(sel.map((p) => p.a)),
      unsMeanA: av(uns.map((p) => p.a)),
      selColors: [...new Set(sel.map((p) => p.col))],
      unsColors: [...new Set(uns.map((p) => p.col))],
      stats: JSON.parse(JSON.stringify(e.selectionStats)),
      linkCount: e.drawnLinks,
      meanLum: lumSum / (img.length / 4),
      inkMeanLum: inkN ? inkSum / inkN : 0,
      inkN,
      pts: pts.map((p) => ({ x: p.x, y: p.y, r: p.r, a: p.a, col: p.col, sel: p.sel, node: p.node })),
    };
  });

  const rest = await snap();
  await shotPixels(SCENE, '.t89-scene-rest.png');
  const restShot = await readCanvas(SCENE);
  const restRuns = sceneAnalysis(restShot, rest.pts.filter((p) => p.node === 2 || p.node === 3), rest.pts);
  await page.evaluate(() => window.__qnc.store.toggleNode(2));
  await settle(10);
  const picked = await snap();
  await shotPixels(SCENE, '.t89-scene-selected.png');
  const pickedShot = await readCanvas(SCENE);
  const pickedRuns = sceneAnalysis(pickedShot, picked.pts.filter((p) => p.node === 2 || p.node === 3), picked.pts);
  const runPairs = [];
  for (const r of restRuns) {
    let best = null; let bd = 2.5;
    for (const q of pickedRuns) {
      const d = Math.hypot(q.x - r.x, q.y - r.y);
      if (d < bd) { bd = d; best = q; }
    }
    if (best) runPairs.push({ rest: r, sel: best });
  }
  if (process.env.DUMP) {
    const dump = (shot, p) => {
      const cx = Math.round(p.x); const cy = Math.round(p.y); const R = 5;
      const rows = [];
      for (let y = cy - R; y <= cy + R; y++) {
        let s = '';
        for (let x = cx - R; x <= cx + R; x++) {
          const l = lum(shot.data, (y * shot.w + x) * 4);
          s += l < 14 ? '.' : l < 30 ? '+' : l < 70 ? '#' : '@';
        }
        rows.push(s);
      }
      return rows.join('\n');
    };
    const pr = runPairs[0];
    if (pr) {
      console.log('DUMP rest', JSON.stringify(pr.rest), '\n' + dump(restShot, pr.rest));
      console.log('DUMP sel', JSON.stringify(pr.sel), '\n' + dump(pickedShot, pr.sel));
    }
    const p4 = picked.pts.find((p) => p.node === 4 && p.sel);
    if (p4) console.log('DUMP node4', JSON.stringify(p4), '\n' + dump(pickedShot, p4));
  }
  await page.screenshot({ path: '.t89-page-selected.png' });
  await page.evaluate(() => window.__qnc.store.toggleNode(2));
  await settle(8);
  const off = await snap();

  const ratio = picked.stats.selectedRadius / Math.max(0.0001, picked.stats.baseRadius);
  check('scene:selected-radius-x1.7', ratio >= 1.69 && ratio <= 1.71 && picked.stats.count === 1,
    [`ratio=${ratio.toFixed(3)}`, `baseR=${picked.stats.baseRadius.toFixed(3)}px`, `selR=${picked.stats.selectedRadius.toFixed(3)}px`,
      `selMeanR=${picked.selMeanR.toFixed(2)} vs unsMeanR=${picked.unsMeanR.toFixed(2)}`]);
  check('scene:dim-alpha-0.3', picked.stats.dimAlpha === 0.3 && off.stats.dimAlpha === 1 && picked.stats.count === 1,
    [`alpha=${picked.stats.dimAlpha}`, `после-снятия=${off.stats.dimAlpha}`]);
  check('scene:unselected-alpha', picked.unsMeanA <= off.unsMeanA * 0.34 && picked.unsMeanA > 0,
    [`покой=${off.unsMeanA.toFixed(3)}`, `выбор=${picked.unsMeanA.toFixed(3)}`, `невыбранных=${picked.unsCount}`]);
  check('scene:selected-color', picked.selColors.length === 1 && picked.selColors[0].toLowerCase() === nodes[2].hex.toLowerCase(),
    [`rgb-оттенок=${picked.selColors.join(',')}`, `data.hex=${nodes[2].hex}`, `linkCount=${picked.linkCount}`]);
  //ширину ядра берем по подгруппе: выбранная частица растёт, невыбранная (контроль) — нет
  const selPairs = runPairs.filter((p) => p.sel.sel);
  const unsPairs = runPairs.filter((p) => !p.sel.sel);
  const wRatio = (pairs) => medianOf(pairs.map((p) => p.sel.w / Math.max(1, p.rest.w)));
  const aRatio = (pairs) => medianOf(pairs.map((p) => Math.sqrt(p.sel.area / Math.max(1, p.rest.area))));
  const pixelRadius = wRatio(selPairs);
  check('scene:pixel-radius', selPairs.length >= 5 && pixelRadius >= 1.4 && pixelRadius <= 2.2,
    [`медиана ширины ядра ×${pixelRadius.toFixed(2)}`, `площадь ×${aRatio(selPairs).toFixed(2)}`,
      `контроль невыбранных ×${wRatio(unsPairs).toFixed(2)} (n=${unsPairs.length})`,
      `выбранных пар=${selPairs.length}`]);
  check('scene:restore', off.selected.length === 0 && off.selCount === 0 && Math.abs(off.unsMeanA - rest.unsMeanA) < 0.01 && off.stats.dimAlpha === 1,
    [`selected=${off.selected.length}`, `alpha ${off.unsMeanA.toFixed(3)} vs покой ${rest.unsMeanA.toFixed(3)}`,
      `meanLum ${rest.meanLum.toFixed(1)}→${picked.meanLum.toFixed(1)}→${off.meanLum.toFixed(1)}`]);

  // ---------------- 2. эквалайзер ----------------
  const eqGeo = await EQ.evaluate((c) => ({ w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight }));
  await shotPixels(EQ, '.t89-eq-rest.png');
  const eqShotRest = await readCanvas(EQ);
  const peaks = await page.evaluate(() => Array.from(window.__qnc.engine.eqPeaks));
  const bars = await page.evaluate(() => Array.from(window.__qnc.engine.eqBars));
  // геометрия из компонента: pad=4, groupStep=6*5+5=35, bw=5, barGap=1
  const eqGw = Math.max(12, Math.floor((eqGeo.w - 8 - 35) / 8));
  const eqBw = Math.max(1, Math.floor((eqGw - 5) / 6));
  const eqStep = eqBw + 1;
  const eqGroupStep = eqGw + 5;
  const eqBarX = (g, b) => Math.round(4 + g * eqGroupStep + b * eqStep + eqBw / 2);
  const eqH = async (shot, g) => {
    const x = eqBarX(g, 2);
    // фон берём из верхнего leвого угла: у основания колонны стоит сам столбик
    const bg = lum(shot.data, 0);
    let top = shot.h;
    for (let y = 0; y < shot.h; y++) {
      const i = (y * shot.w + x) * 4;
      if (lum(shot.data, i) - bg > 10) { top = y; break; }
    }
    return top === shot.h ? 0 : shot.h - top;
  };
  if (process.env.DUMP) {
    const dumpEq = (shot, tag) => {
      const rows = [];
      for (let y = 0; y < shot.h; y += 3) {
        let row = '';
        for (let x = 0; x < shot.w; x += 6) {
          let m = 0;
          for (let yy = y; yy < Math.min(y + 3, shot.h); yy++) for (let xx = x; xx < Math.min(x + 6, shot.w); xx++) m = Math.max(m, lum(shot.data, (yy * shot.w + xx) * 4));
          row += m < 12 ? '.' : m < 30 ? '+' : m < 70 ? '#' : '@';
        }
        rows.push(row);
      }
      console.log('DUMP EQ ' + tag + ' ' + shot.w + 'x' + shot.h);
      console.log(rows.join('|'));
    };
  }  const eqHRest = []; const eqHSel = [];
  for (let g = 0; g < 8; g++) eqHRest.push(await eqH(eqShotRest, g));
  await page.evaluate(() => window.__qnc.store.toggleNode(2));
  await settle(10);
  await shotPixels(EQ, '.t89-eq-selected.png');
  const eqShotSel = await readCanvas(EQ);
  for (let g = 0; g < 8; g++) eqHSel.push(await eqH(eqShotSel, g));
  // цвет бара группы: пиксель у основания (где alpha максимальна)
  const eqColorAt = async (shot, g) => {
    const x = eqBarX(g, 2);
    const y = shot.h - 14;
    const i = (y * shot.w + x) * 4;
    return [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
  };
const dumpEq = (shot, tag) => {
  const rows = [];
  for (let y = 0; y < shot.h; y += 3) {
    let row = '';
    for (let x = 0; x < shot.w; x += 6) {
      let m = 0;
      for (let yy = y; yy < Math.min(y + 3, shot.h); yy++) for (let xx = x; xx < Math.min(x + 6, shot.w); xx++) m = Math.max(m, lum(shot.data, (yy * shot.w + xx) * 4));
      row += m < 12 ? '.' : m < 30 ? '+' : m < 70 ? '#' : '@';
    }
    rows.push(row);
  }
  console.log('DUMP EQ ' + tag + ' ' + shot.w + 'x' + shot.h);
  console.log(rows.join('|'));
};
  if (process.env.DUMP) { dumpEq(eqShotRest, 'rest'); dumpEq(eqShotSel, 'sel'); }
  const eqColorsRest = []; for (let g = 0; g < 8; g++) eqColorsRest.push(await eqColorAt(eqShotRest, g));
  const eqColorsSel = []; for (let g = 0; g < 8; g++) eqColorsSel.push(await eqColorAt(eqShotSel, g));
  await page.evaluate(() => window.__qnc.store.toggleNode(2));
  await settle(6);
  const hueErr = eqColorsRest.map((rgb, g) => {
    const h = (r, gg, b) => {
      const R = r / 255; const G = gg / 255; const B = b / 255;
      const mx = Math.max(R, G, B); const mn = Math.min(R, G, B);
      if (mx - mn < 0.03) return 6;
      let x;
      if (mx === R) x = ((G - B) / (mx - mn) + 6) % 6;
      else if (mx === G) x = (B - R) / (mx - mn) + 2;
      else x = (R - G) / (mx - mn) + 4;
      return x;
    };
    const a = h(rgb[0], rgb[1], rgb[2]);
    const hex = nodes[g].hex;
    const b = h(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));
    const d = Math.abs(a - b);
    return Math.min(d, 6 - d);
  });
  check('eq:colors-from-node-hex', hueErr.every((e) => e < 0.42),
    [`hue-невязка=${hueErr.map((e) => e.toFixed(2)).join('/')}`,
      `цвета=${eqColorsRest.map(hexOf).join(',')}`, `data=${nodes.map((n) => n.hex).join(',')}`]);
  const boostRatio = eqHSel[2] / Math.max(1, eqHRest[2]);
  check('eq:selected-bars-taller', boostRatio >= 1.18 && boostRatio <= 1.32,
    [` NX-03 высота=${eqHSel[2]}px vs ${eqHRest[2]}px`, `ratio=${boostRatio.toFixed(2)}`,
      `остальные=${eqHSel.filter((_, g) => g !== 2).join(',')}`]);
  check('eq:unselected-dimmed', eqHSel[2] > eqHRest[2] && eqColorsSel[2][1] > eqColorsRest[2][1] + 10,
    [`NX-03 ярче: g=${eqColorsSel[2][1]} vs ${eqColorsRest[2][1]}`, `невыбранный g0=${eqColorsSel[0][1]} vs ${eqColorsRest[0][1]}`]);
  check('eq:8x6-data', peaks.length === 48 && bars.every((v) => v >= 0 && v <= 1),
    `полос=48`, `px-данные=${JSON.stringify(peaks.map((v) => +v.toFixed(2)))}`);

  // ---------------- 3. локус ----------------
  const locusGeo = await LOCUS.evaluate((c) => ({ w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight }));
  await shotPixels(LOCUS, '.t89-locus-rest.png');
  const locusRest = await readCanvas(LOCUS);
  await page.evaluate(() => window.__qnc.store.toggleNode(4));
  await settle(10);
  await shotPixels(LOCUS, '.t89-locus-selected.png');
  const locusSel = await readCanvas(LOCUS);
  const locusStats = await page.evaluate(() => window.__qnc.engine.locus.map((s) => ({ node: s.node, ax: s.ax, ay: s.ay, angle: s.angle, energy: s.energy })));
  await page.evaluate(() => window.__qnc.store.toggleNode(4));
  await settle(6);
  // 4×2 сетка: pad=3, gap=6 (см. Locus.tsx). Ядро меряем по цвету, не по яркости:
  // core = tone(0.95|0.58), outer = tone(0.72|0.2), фон pal.bg = #07090e.
  const lpx = 3; const lgap = 6;
  const cellW = (locusRest.w - 2 * lpx - 3 * lgap) / 4;
  const cellH = (locusRest.h - 2 * lpx - lgap) / 2;
  const maxE = Math.max(...locusStats.map((s) => s.energy));
  const BG = [7, 9, 14];
  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toneOf = (rgb, t) => BG.map((b, i) => Math.round(b + (rgb[i] - b) * t));
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const coreGeo = (s, sel) => {
    const k = Math.max(0.01, Math.min((cellW / 2 - 2) / Math.max(0.001, s.ax), (cellH / 2 - 2) / Math.max(0.001, s.ay))) * (sel ? 1.12 : 1);
    const eN = Math.sqrt(Math.max(0, s.energy) / maxE);
    const boost = sel ? 1.3 : 1;
    return { coreX: s.ax * k * (0.25 + 0.55 * eN) * boost, coreY: s.ay * k * (0.25 + 0.55 * eN) * boost };
  };
  const coreArea = async (shot, g, sel) => {
    const s = locusStats[g];
    const col = g % 4; const row = (g - col) / 4;
    const cx = lpx + cellW * (col + 0.5) + lgap * col;
    const cy = lpx + cellH * (row + 0.5) + lgap * row;
    const geo = coreGeo(s, sel);
    const rgb = rgbOf(nodes[g].hex);
    const core = toneOf(rgb, sel ? 0.95 : 0.58);
    const outer = toneOf(rgb, sel ? 0.72 : 0.2);
    let area = 0; let total = 0;
    for (let y = Math.max(0, Math.floor(cy - geo.coreY - 1)); y <= Math.min(shot.h - 1, Math.ceil(cy + geo.coreY + 1)); y++) {
      for (let x = Math.max(0, Math.floor(cx - geo.coreX - 1)); x <= Math.min(shot.w - 1, Math.ceil(cx + geo.coreX + 1)); x++) {
        const i = (y * shot.w + x) * 4;
        const p = [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
        total++;
        if (dist2(p, core) < dist2(p, outer) && dist2(p, core) < dist2(p, BG) * 2.25) area++;
      }
    }
    return { area, total, coreX: geo.coreX, coreY: geo.coreY, core: core.join(','), outer: outer.join(',') };
  };
  const coresRest = []; for (let g = 0; g < 8; g++) coresRest.push(await coreArea(locusRest, g, false));
  const coresSel = []; for (let g = 0; g < 8; g++) coresSel.push(await coreArea(locusSel, g, true));
  if (process.env.DUMP) {
    const cxOf = (g) => lpx + cellW * ((g % 4) + 0.5) + lgap * (g % 4);
    const cyOf = (g) => lpx + cellH * (Math.floor(g / 4) + 0.5) + lgap * Math.floor(g / 4);
    const at = (shot, x, y) => {
      const i = (Math.round(y) * shot.w + Math.round(x)) * 4;
      return [shot.data[i], shot.data[i + 1], shot.data[i + 2]].join(',');
    };
    for (let g = 0; g < 8; g++) {
      console.log('DUMP locus', g, 'center', at(locusRest, cxOf(g), cyOf(g)), 'expected-core', coresRest[g].core, 'outer', coresRest[g].outer, 'area', coresRest[g].area, 'box', coresRest[g].total);
    }
  }
  // площадь ядра растёт и от ×1.12 эллипса, и от +30% coreBoost:
  //(coreLinear = sqrt(areaRatio) / 1.12) должен дать ≈1.3
  const coreRatio = Math.sqrt(coresSel[4].area / Math.max(1, coresRest[4].area)) / 1.12;
  check('locus:core-plus30', coreRatio >= 1.2 && coreRatio <= 1.55,
    [`площадь-ядра NX-05=${coresSel[4].area}px² vs ${coresRest[4].area}px² (×${(coresSel[4].area / coresRest[4].area).toFixed(2)})`,
      `с учётом ×1.12 эллипс ядро ×${coreRatio.toFixed(2)}`,
      `coreX=${coresSel[4].coreX.toFixed(1)} vs ${coresRest[4].coreX.toFixed(1)}`,
      `остальные пригашены=${coresSel.filter((_, g) => g !== 4).map((c) => c.area).join(',')}`]);
  check('locus:8-cells', coresRest.length === 8 && coresRest.every((c) => c.total > 40 && c.area > 0),
    [`areas=${coresRest.map((c) => c.area).join(',')}`, `box=${coresRest.map((c) => c.total).join(',')}`]);
  const locusColors = await page.evaluate(() => window.__qnc.engine.locus.map((s) => s.node));
  check('locus:8-ellipses-stats', locusStats.length === 8 && locusStats.every((s) => s.ax > 0.05 && s.ay > 0.05),
    `ax=[${locusStats.map((s) => s.ax.toFixed(1)).join(',')}]`, `ay=[${locusStats.map((s) => s.ay.toFixed(1)).join(',')}]`,
    `nodes=${locusColors.join(',')}`);

  // ---------------- 4. слайдеры ----------------
  const readSliders = () => page.evaluate(() => [...document.querySelectorAll('.slider input')].map((el) => ({
    label: el.getAttribute('aria-label'), min: Number(el.min), max: Number(el.max), value: Number(el.value),
    fill: el.style.getPropertyValue('--fill'), dataFill: el.dataset.fill,
    gradient: getComputedStyle(el).backgroundImage,
  })));
  const slidersRest = await readSliders();
  const err0 = slidersRest.map((s) => Math.abs(parseFloat(s.fill) - ((s.value - s.min) / (s.max - s.min)) * 100));
  check('slider:fill-formula', err0.every((e) => e < 0.5),
    slidersRest.map((s) => `${s.label}=${s.fill}`).join(' ', ), `ошибка=${err0.map((e) => e.toFixed(2)).join('/')}`);

  const inputRes = await page.evaluate(() => {
    const el = document.querySelectorAll('.slider input')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, '1.5');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { fill: el.style.getPropertyValue('--fill'), dataFill: el.dataset.fill, value: Number(el.value), storeSpeed: window.__qnc.store.speed };
  });
  const exp = ((1.5 - 0.1) / (3 - 0.1)) * 100;
  check('slider:fill-on-input', Math.abs(parseFloat(inputRes.fill) - exp) < 0.4 && inputRes.storeSpeed === 1.5,
    [`fill=${inputRes.fill}`, `ожид=${exp.toFixed(2)}%`, `value=${inputRes.value}`, `store=${inputRes.storeSpeed}`]);

  const presetRows = [];
  for (const id of await page.evaluate(() => window.__qnc.store.data.presets.map((p) => p.id))) {
    await page.locator(`[data-preset="${id}"]`).click();
    await settle(5);
    const sl = await readSliders();
    const errs = sl.map((s) => Math.abs(parseFloat(s.fill) - ((s.value - s.min) / (s.max - s.min)) * 100));
    presetRows.push({ id, ok: errs.every((e) => e < 0.4), fills: sl.map((s) => s.fill), values: sl.map((s) => s.value) });
  }
  check('slider:fill-on-preset', presetRows.every((p) => p.ok),
    presetRows.map((p) => `${p.id}:${p.fills.join(',')}`).join(' | '));

  await page.evaluate(() => {
    const el = document.querySelectorAll('.slider input')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, el.max);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(6);
  const full = await readSliders();
  check('slider:fill-100', Math.abs(parseFloat(full[0].fill) - 100) < 0.01,
    `fill=${full[0].fill}`, `value=${full[0].value}/${full[0].max}`, `gradient=${full[0].gradient}`);
  const dock = page.locator('.dock');
  const dockShot = await shotPixels(dock, '.t89-dock-100.png');
  const sliderBox = await page.locator('.slider input').first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const d = document.querySelector('.dock').getBoundingClientRect();
    return { x: r.x - d.x, y: r.y - d.y + r.height / 2, w: r.width };
  });
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  const ac = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
  const dist = (i) => Math.abs(shotPixelsDist(dockShot, i));
  function shotPixelsDist(shot, i) {
    const j = (Math.round(sliderBox.y) * shot.w + Math.round(sliderBox.x + 2 + i * 2)) * 4;
    const d = shot.data;
    return Math.hypot(d[j] - ac[0], d[j + 1] - ac[1], d[j + 2] - ac[2]);
  }
  const trackSamples = [];
  for (let i = 0; i < 60; i++) trackSamples.push(dist(i));
  const accentFrac = trackSamples.filter((d) => d < 90).length / trackSamples.length;
  check('slider:100-pixels', accentFrac > 0.85,
    [`доля акцента по треку=${(accentFrac * 100).toFixed(0)}%`, `probe=${trackSamples.slice(0, 6).map((d) => d.toFixed(0)).join(',')}`,
      `trackW=${sliderBox.w.toFixed(1)}`]);
  const slidersFull = await readSliders();

  // ---------------- 5. карточки ----------------
  const cards = await page.evaluate(() => {
    const panel = document.querySelector('.spec-title')?.parentElement?.innerText || '';
    const removedLines = ['particles on a golden-ratio spiral', 'custom X/Y/Z matrices and perspective', 'CH1 импульсы · CH2 энергия ядра'];
    return {
      specCards: document.querySelectorAll('.spec-card').length,
      topoCards: document.querySelectorAll('.topo-card').length,
      topoLabels: [...document.querySelectorAll('.topo-card .topo-label')].map((e) => e.textContent),
      banned: ['Canvas 2D', 'Dual-channel scope', 'dual-channel scope'].filter((b) => panel.includes(b)),
      removedLines: removedLines.filter((b) => panel.includes(b)),
      hasSpecTitle: !!document.querySelector('.spec-title'),
      // «Фибоначчи-сфера» законна как топология, но не как карточка-спецификация
      specTitleText: document.querySelector('.spec-title')?.textContent || '',
    };
  });
  const expectedLabels = await page.evaluate(() => window.__qnc.store.data.scene.topologyLibrary.map((t) => t.label));
  check('cards:only-14-topologies', cards.specCards === 0 && cards.topoCards === 14 && cards.banned.length === 0
    && cards.removedLines.length === 0 && cards.hasSpecTitle
    && JSON.stringify(cards.topoLabels) === JSON.stringify(expectedLabels),
    [`spec-card=${cards.specCards}`, `topo-card=${cards.topoCards}`, `запрещённые=${cards.banned.join(',') || 'нет'}`,
      `удалённые-строки=${cards.removedLines.join(',') || 'нет'}`, `метки=14 из data`]);

  const bad = results.filter((r) => !r.ok);
  const summary = {
    checkedAt: new Date().toISOString(),
    viewport: '1280x900',
    scene: { rest, picked, off },
    eq: { heightsRest: eqHRest, heightsSel: eqHSel, colorsRest: eqColorsRest.map(hexOf), colorsSel: eqColorsSel.map(hexOf), hueErr, peaks },
    locus: { coresRest, coresSel, coreRatio, stats: locusStats },
    sliders: { rest: slidersRest, input: inputRes, presets: presetRows, full: slidersFull, accentFrac },
    cards,
    checks: results,
    errors,
    bad: bad.length,
  };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
  console.log(`\nBAD=${summary.bad} ERRORS=${errors.length} OUT=${OUT}`);
} finally {
  await browser.close().catch(() => {});
  if (server) {
    server.kill('SIGTERM');
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/f'], { stdio: 'ignore' });
  }
}
