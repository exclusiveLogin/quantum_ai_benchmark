// Приёмка прогона: прокликивание собранного демо в реальном окне 1280×900 (Playwright, headless).
// Каждый шаг — со скриншотом до/после; числовые проверки — замерами из window.__QNC__ и canvas.
// Запуск: npm run build && npm run accept   (сам поднимает vite preview над dist/)

import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SHOTS = path.join(HERE, 'screens');
const DIST = path.join(ROOT, 'dist');
const PREVIEW_PORT = 4173;
const STATIC_PORT = 4188;

fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let failures = 0;
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failures += 1;
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: 'msedge' });
  }
}

function startPreview() {
  const child = spawn('npx', ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: ROOT, shell: true, stdio: 'ignore',
  });
  return child;
}

async function waitForHttp(url, timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 304) return;
    } catch { /* ещё не поднялся */ }
    await sleep(400);
  }
  throw new Error(`сервер ${url} не поднялся за ${timeoutMs} мс`);
}

function killTree(pid) {
  try { execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }); } catch { /* уже мёртв */ }
}

// мини-статика над dist/ без SPA-fallback: проверка «открывается из своей папки» (шаг 19)
function startStaticDist() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(DIST, p);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(STATIC_PORT, () => resolve(server)));
}

// ---------- внутристраничные измерители ----------

const PAGE_HELPERS = `(() => {
  const sceneCanvas = () => document.querySelector('[data-scene-canvas]');

  window.__probe = {
    contrast() {
      // |чернила − фон| симметрично по полярности: в тёмной теме чернила светлые,
      // в светлой — тёмные. Фон = медиана яркости (доминирует), чернила = хвосты гистограммы.
      const c = sceneCanvas();
      const ctx = c.getContext('2d');
      const img = ctx.getImageData(0, 0, c.width, c.height).data;
      const lumas = [];
      for (let i = 0; i < img.length; i += 4 * 7) {
        lumas.push((0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2]) / 255);
      }
      lumas.sort((a, b) => a - b);
      const mean = (arr) => arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length);
      const n = lumas.length;
      const bg = lumas[Math.floor(n * 0.5)];
      const inkDark = mean(lumas.slice(0, Math.max(1, Math.floor(n * 0.01))));
      const inkBright = mean(lumas.slice(Math.ceil(n * 0.99)));
      return { bg, inkDark, inkBright, contrast: Math.max(bg - inkDark, inkBright - bg) };
    },

    occupancy() {
      // сетка занятости кадра сцены: ячейка занята, если ЛЮБОЙ пиксель в ней ярче фона —
      // чувствительно и к 60, и к 400 частицам (среднее по ячейке размывало редкие точки)
      const c = sceneCanvas();
      const ctx = c.getContext('2d');
      const img = ctx.getImageData(0, 0, c.width, c.height).data;
      const GW = 48, GH = 36;
      let bgSum = 0, bgN = 0;
      for (let y = 0; y < c.height; y += 9) {
        for (const x of [2, c.width - 3]) {
          const i = (y * c.width + x) * 4;
          bgSum += (0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2]) / 255;
          bgN += 1;
        }
      }
      const bg = bgSum / Math.max(1, bgN);
      const lumaAt = (x, y) => {
        const i = (y * c.width + x) * 4;
        return (0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2]) / 255;
      };
      const grid = new Array(GW * GH).fill(0);
      for (let gy = 0; gy < GH; gy += 1) {
        for (let gx = 0; gx < GW; gx += 1) {
          let peak = 0;
          const x0 = Math.floor((gx / GW) * c.width), x1 = Math.floor(((gx + 1) / GW) * c.width);
          const y0 = Math.floor((gy / GH) * c.height), y1 = Math.floor(((gy + 1) / GH) * c.height);
          for (let y = y0; y < y1; y += 2) {
            for (let x = x0; x < x1; x += 2) {
              const v = lumaAt(x, y);
              if (v > peak) peak = v;
            }
          }
          grid[gy * GW + gx] = peak > bg + 0.12 ? 1 : 0;
        }
      }
      return grid;
    },

    // пики CH1 на осциллографе: серии колонок с cyan-отклонением от центра — «частота импульсов» видна числом пиков
    scopeSpikes() {
      const c = document.querySelector('[data-scope="true"]');
      const ctx = c.getContext('2d');
      const img = ctx.getImageData(0, 0, c.width, c.height).data;
      const w = c.width, h = c.height, midY = h / 2;
      const dev = new Array(w).fill(0);
      for (let x = 0; x < w; x += 1) {
        let best = 0;
        for (let y = 0; y < h; y += 1) {
          const i = (y * w + x) * 4;
          const r = img[i], g = img[i + 1], b = img[i + 2];
          if (b > 90 && g > 85 && r + 70 < b) { // cyan CH1 на тёмном фоне; серый сетки и magenta CH2 отсекаются
            const d = Math.abs(y - midY);
            if (d > best) best = d;
          }
        }
        dev[x] = best / h;
      }
      const x0 = Math.floor(w * 0.3); // слева — легенда CH1 и самый старый (гаснущий) шлейф
      let spikes = 0, inRun = false;
      for (let x = x0; x < w; x += 1) {
        if (!inRun && dev[x] > 0.14) { spikes += 1; inRun = true; }
        else if (dev[x] < 0.07) inRun = false;
      }
      return spikes;
    },

    canvasDiff(sel) {
      // доля изменившихся пикселей между двумя снимками canvas за 250 мс — «оживлённость»
      const c = document.querySelector(sel);
      const ctx = c.getContext('2d');
      const a = ctx.getImageData(0, 0, c.width, c.height).data;
      return new Promise((resolve) => setTimeout(() => {
        const b = ctx.getImageData(0, 0, c.width, c.height).data;
        let changed = 0, total = 0;
        for (let i = 0; i < a.length; i += 4 * 13) {
          total += 1;
          const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
          if (d > 24) changed += 1;
        }
        resolve(changed / Math.max(1, total));
      }, 250));
    },

    // детектор обводок-колец: ядро частицы → просвет ≥2px → снова краска по лучам.
    // Сначала самопроверка на синтетике (кольцо ловит, чистую точку — нет), потом кадр сцены.
    ringScan() {
      const analyze = (data, w, h) => {
        let bgSum = 0, bgN = 0;
        for (let x = 0; x < w; x += 5) {
          for (const y of [1, h - 2]) {
            const i = (y * w + x) * 4;
            bgSum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
            bgN += 1;
          }
        }
        const bg = bgSum / Math.max(1, bgN);
        const luma = (x, y) => {
          if (x < 0 || y < 0 || x >= w || y >= h) return bg;
          const i = (y * w + x) * 4;
          return (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        };

        // ядра — локальные максимумы яркости
        const cores = [];
        for (let y = 3; y < h - 3 && cores.length < 60; y += 3) {
          for (let x = 3; x < w - 3 && cores.length < 60; x += 3) {
            const v = luma(x, y);
            if (v < bg + 0.18) continue;
            let isMax = true;
            for (let dy = -2; dy <= 2 && isMax; dy += 1) {
              for (let dx = -2; dx <= 2; dx += 1) {
                if (luma(x + dx, y + dy) > v + 0.01) { isMax = false; break; }
              }
            }
            if (isMax) cores.push([x, y]);
          }
        }

        const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
        let candidates = 0;
        for (const [cx, cy] of cores) {
          let hits = 0;
          for (const [dx, dy] of dirs) {
            const len = Math.hypot(dx, dy);
            let state = 'paint', gap = 0, hit = false;
            for (let d = 1; d <= 14; d += 1) {
              const x = Math.round(cx + (dx / len) * d);
              const y = Math.round(cy + (dy / len) * d);
              if (luma(x, y) > bg + 0.06) {
                if (state === 'gap' && gap >= 2) { hit = true; break; }
                state = 'paint'; gap = 0;
              } else {
                if (state === 'paint') { state = 'gap'; gap = 1; } else gap += 1;
              }
            }
            if (hit) hits += 1;
          }
          if (hits >= 6) candidates += 1; // кольцо симметрично: минимум 6 лучей из 8
        }
        return { sampled: cores.length, candidates };
      };

      const synth = (draw) => {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 90;
        const x = cv.getContext('2d');
        x.fillStyle = '#101520'; x.fillRect(0, 0, 90, 90);
        draw(x);
        return analyze(x.getImageData(0, 0, 90, 90).data, 90, 90);
      };

      const withRing = synth((x) => {
        x.fillStyle = '#7fd4ff'; x.beginPath(); x.arc(45, 45, 3, 0, Math.PI * 2); x.fill();
        x.strokeStyle = '#7fd4ff'; x.lineWidth = 1.6;
        x.beginPath(); x.arc(45, 45, 8, 0, Math.PI * 2); x.stroke();
      });
      const solidDot = synth((x) => {
        x.fillStyle = '#7fd4ff'; x.beginPath(); x.arc(45, 45, 3.5, 0, Math.PI * 2); x.fill();
      });

      const c = sceneCanvas();
      const ctx = c.getContext('2d');
      const scene = analyze(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      return { withRing, solidDot, scene };
    },
  };
})()`;

// доля занятых ячеек сетки A, у которых есть занятой сосед в B в квадрате ±r
// (сетка occupancy — 48×36; r=3 ячейки ≈ допуск поворота сцены между замерами)
function containGrid(a, b, r) {
  const GW = 48, GH = a.length / GW;
  let tot = 0, hit = 0;
  for (let gy = 0; gy < GH; gy += 1) {
    for (let gx = 0; gx < GW; gx += 1) {
      if (!a[gy * GW + gx]) continue;
      tot += 1;
      let found = false;
      for (let dy = -r; dy <= r && !found; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          const yy = gy + dy, xx = gx + dx;
          if (yy >= 0 && yy < GH && xx >= 0 && xx < GW && b[yy * GW + xx]) { found = true; break; }
        }
      }
      if (found) hit += 1;
    }
  }
  return tot > 0 ? hit / tot : 0;
}

const countGrid = (g) => g.reduce((s, v) => s + v, 0);

// ---------- основная сцена ----------

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('Нет dist/ — сначала npm run build');
    process.exit(2);
  }

  const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  check('19a. index.html ссылается на ./assets (относительные пути)', /"\.\/assets\//.test(indexHtml) && !/src="\/assets/.test(indexHtml));

  const preview = startPreview();
  let browser;
  try {
    await waitForHttp(`http://localhost:${PREVIEW_PORT}/`);
    browser = await launchBrowser();
  } catch (e) {
    console.error('Старт окружения приёмки не удался:', e.message);
    killTree(preview.pid);
    process.exit(2);
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const badResponses = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location()?.url() ?? '';
    if (/favicon\.ico/.test(url)) return; // авто-запрос браузера, не часть приложения
    consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

  const stats = () => page.evaluate(() => window.__QNC__.getStats());
  const state = () => page.evaluate(() => window.__QNC__.getState());
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const probe = (fn, ...args) => page.evaluate(([src, a]) => eval(`(${src})`)(...a), [`window.__probe.${fn}`, args]);

  await page.goto(`http://localhost:${PREVIEW_PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-app="true"]', { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__QNC__), null, { timeout: 15000 });
  await page.evaluate(PAGE_HELPERS);
  await sleep(1200);

  // ---------- 1. старт ----------
  const zones = await page.evaluate(() => ['header', 'inspector', 'scene', 'telemetry', 'dock'].filter((z) => document.querySelector(`[data-zone="${z}"]`)));
  check('1a. пять зон на месте', zones.length === 5, zones.join(','));

  const s0 = await stats();
  check('1b. частиц по умолчанию 150', s0.particleCount === 150, `n=${s0.particleCount}`);
  check('1c. связи рисуются (не пусто)', s0.linkCountVisible > 0, `visible=${s0.linkCountVisible}/${s0.linkCountTotal}`);

  const scopeAnim = await probe('canvasDiff', '[data-scope="true"]');
  check('1d. осциллограф анимирован (2 канала рисуются)', scopeAnim > 0.02, `изменено ${Math.round(scopeAnim * 100)}% пикселей`);

  const sceneAnim = await probe('canvasDiff', '[data-scene-canvas]');
  check('1e. сцена живая (не замирает)', sceneAnim > 0.01, `изменено ${Math.round(sceneAnim * 100)}%`);

  const logA = (await stats()).logLines;
  await sleep(2500);
  const logB = (await stats()).logLines;
  check('1f. лог живёт (строки растут)', logB > logA, `${logA} -> ${logB}`);

  const up1 = await page.locator('.hdr__uptime b').textContent();
  await sleep(2100);
  const up2 = await page.locator('.hdr__uptime b').textContent();
  check('1g. UPTIME идёт', up1 !== up2, `${up1} -> ${up2}`);

  // обводки-кольца: детектор самопроверяется на синтетике, потом сканирует сцену
  const rings = await probe('ringScan');
  check('1h. детектор колец исправен (синтетика)', rings.withRing.candidates > 0 && rings.solidDot.candidates === 0, JSON.stringify(rings));
  check('1i. обводок-колец в сцене нет', rings.scene.sampled === 0 || rings.scene.candidates / rings.scene.sampled < 0.35, `candidates=${rings.scene.candidates}/${rings.scene.sampled}`);

  // лог прижат к низу + стабильность DOM-узлов
  const logStick = await page.evaluate(() => {
    const el = document.querySelector('[data-log-body]');
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  });
  check('1j. лог прижат к низу', logStick <= 24, `отступ ${Math.round(logStick)}px`);

  await shot('01-start');

  // ---------- 2–5. пресеты ----------
  const presets = [
    { id: 'neuronal-calm', accent: '#00f0ff', topology: 'sphere', speed: '1.00x', density: '55%', pulse: '1.2 Hz' },
    { id: 'synaptic-storm', accent: '#ff0055', topology: 'bundle', speed: '2.40x', density: '85%', pulse: '3.2 Hz' },
    { id: 'quantum-drift', accent: '#0066ff', topology: 'vortex', speed: '1.80x', density: '70%', pulse: '2.2 Hz' },
    { id: 'core-overclock', accent: '#ff8a00', topology: 'torus', speed: '3.00x', density: '100%', pulse: '4.5 Hz' },
  ];

  let shotIdx = 2;
  for (const p of presets) {
    await shot(`${String(shotIdx).padStart(2, '0')}-${p.id}-before`);
    await page.click(`[data-preset="${p.id}"]`);
    await sleep(1100); // морфинг 850мс + доворот камеры
    const st = await state();
    const sN = await stats();
    const dockSpeed = await page.locator('.slider--speed .slider__value').textContent();
    const dockDensity = await page.locator('.slider--density .slider__value').textContent();
    const dockPulse = await page.locator('.slider--pulse .slider__value').textContent();
    const pressed = await page.getAttribute(`[data-preset="${p.id}"]`, 'aria-pressed');

    check(`${shotIdx}. пресет ${p.id}: состояние`, st.activePresetId === p.id && sN.topology === p.topology, `topo=${sN.topology}`);
    check(`${shotIdx}a. пресет ${p.id}: док ${p.speed}/${p.density}/${p.pulse}`, dockSpeed.trim() === p.speed && dockDensity.trim() === p.density && dockPulse.trim() === p.pulse, `${dockSpeed}|${dockDensity}|${dockPulse}`);
    check(`${shotIdx}b. пресет ${p.id}: акцент ${p.accent}`, st.effectiveAccent.toLowerCase() === p.accent, `accent=${st.effectiveAccent}`);
    check(`${shotIdx}c. пресет ${p.id}: кнопка подсвечена`, pressed === 'true');

    if (p.id === 'synaptic-storm') {
      // WARN в логе — ждём до 12с
      let warnSeen = false;
      for (let i = 0; i < 40 && !warnSeen; i += 1) {
        warnSeen = await page.locator('[data-log-body] [data-level="WARN"]').count() > 0;
        if (!warnSeen) await sleep(300);
      }
      check('3d. Synaptic Storm: в логе появились WARN', warnSeen);

      // связей больше, чем у Calm: сверяемся с предыдущим эталоном (Calm уже прощупан ниже)
      const stormLinks = (await stats()).linkCountVisible;
      await page.click('[data-preset="neuronal-calm"]');
      await sleep(1000);
      const calmLinks = (await stats()).linkCountVisible;
      check('3e. Storm: связей заметно больше, чем у Calm', stormLinks > calmLinks * 1.2, `storm=${stormLinks} calm=${calmLinks}`);
    }
    if (p.id === 'core-overclock') {
      const sT = await stats();
      check('5a. Core Overclock: тор, наклон камеры над кольцом', Math.abs(sT.tiltXRad) > 0.6, `tilt=${sT.tiltXRad.toFixed(2)} рад`);

      // виджеты после смены пресета едут (шаг 15): сравним загрузку с Calm
      await page.click('[data-preset="neuronal-calm"]');
      await sleep(800);
      const calmLoad = (await stats()).loadGaugePercent;
      await page.click('[data-preset="core-overclock"]');
      await sleep(800);
      const ocLoad = (await stats()).loadGaugePercent;
      check('15a. НАГРУЗКА ЯДРА заметно переезжает между пресетами', Math.abs(ocLoad - calmLoad) >= 3, `calm=${calmLoad.toFixed(1)}% overclock=${ocLoad.toFixed(1)}%`);
    }

    await shot(`${String(shotIdx).padStart(2, '0')}-${p.id}-after`);
    shotIdx += 1;
  }

  // ---------- 6. библиотека топологий ----------
  const topoPicks = ['fractal-tree', 'bundle-broken', 'lattice-cube', 'vortex'];
  let prevOcc = await probe('occupancy');
  for (let i = 0; i < topoPicks.length; i += 1) {
    const id = topoPicks[i];
    const tag = `06-${i + 1}-${id}`;
    await shot(`${tag}-before`);

    await page.click(`[data-topology="${id}"]`);
    // морфинг: в первые ~400мс прогресс обязан быть <1, к 1.2с — завершён
    let minMorph = 1;
    for (let k = 0; k < 8; k += 1) {
      const m = (await stats()).morphProgress;
      if (m < minMorph) minMorph = m;
      await sleep(60);
    }
    check(`6.${i + 1}a. ${id}: частицы морфят плавно (есть прогресс <1)`, minMorph < 0.95, `minProgress=${minMorph.toFixed(2)}`);

    await sleep(700);
    const sT = await stats();
    check(`6.${i + 1}b. ${id}: топология применена и морфинг завершён`, sT.topology === id && sT.morphProgress === 1, `topo=${sT.topology} p=${sT.morphProgress}`);

    const activeCard = await page.getAttribute(`[data-topology="${id}"]`, 'class');
    check(`6.${i + 1}c. ${id}: карточка подсвечена`, /topo-card--active/.test(activeCard ?? ''));

    const occ = await probe('occupancy');
    const inter = occ.reduce((s, v, k) => s + (v && prevOcc[k] ? 1 : 0), 0);
    const union = occ.reduce((s, v, k) => s + (v || prevOcc[k] ? 1 : 0), 0);
    const iou = union > 0 ? inter / union : 0;
    check(`6.${i + 1}d. ${id}: силуэт сцены заметно другой`, iou < 0.75, `IoU=${iou.toFixed(2)}`);
    prevOcc = occ;

    await shot(`${tag}-after`);
  }

  // ---------- 7. узел NX-03 ----------
  await page.click('[data-preset="neuronal-calm"]');
  await sleep(900);
  const beforeSel = (await stats()).selectedNodes;
  check('7a. при старте/пресете узлы не выбраны', beforeSel.length === 0, `selected=${JSON.stringify(beforeSel)}`);

  await shot('07-node-before');
  await page.click('[data-node="2"]'); // NX-03
  await sleep(450);
  const sSel = await stats();
  const markedCount = await page.locator('.node[data-selected="true"]').count();
  check('7b. клик по узлу: кластер загорается', sSel.selectedNodes.includes(2) && sSel.litParticles > 0, `lit=${sSel.litParticles}`);
  check('7c. выбор отмечен в инспекторе', markedCount === 1);

  // мультивыбор + согласованность сцена/инспектор/приборы
  await page.click('[data-node="5"]');
  await sleep(300);
  const sSel2 = await stats();
  check('7d. мультивыбор: два узла, приборы показывают то же число', sSel2.selectedNodes.length === 2 && sSel2.eqSelectedNodes.length === 2 && (await page.locator('.node[data-selected="true"]').count()) === 2);

  await shot('07-node-after');
  await page.click('[data-node="2"]');
  await page.click('[data-node="5"]');
  await sleep(300);
  const sSel3 = await stats();
  check('7e. повторные клики снимают выбор до пустого', sSel3.selectedNodes.length === 0 && (await page.locator('.node[data-selected="true"]').count()) === 0);

  // ---------- 8–10. слайдеры ----------
  // базовые позиции: после пресетов ползунки в эталоне Calm — для «до/после» ставим явные низкие значения
  await page.fill('.slider--density input[type="range"]', '0.2');
  await sleep(450);

  await shot('08-density-before');
  const linksBefore = (await stats()).linkCountVisible;
  await page.fill('.slider--density input[type="range"]', '1');
  await sleep(450);
  const linksAfter = (await stats()).linkCountVisible;
  check('8. плотность в максимум: сеть гуще на глазах', linksAfter > linksBefore * 1.2, `${linksBefore} -> ${linksAfter}`);
  await shot('08-density-after');

  // скорость: подпись и фактическое ускорение вращения
  await page.fill('.slider--speed input[type="range"]', '0.5');
  await sleep(450);
  const rotSpeedLow = await page.evaluate(async () => {
    const a = window.__QNC__.getStats().rotationYRad;
    await new Promise((r) => setTimeout(r, 1000));
    return Math.abs(window.__QNC__.getStats().rotationYRad - a);
  });
  await page.fill('.slider--speed input[type="range"]', '3');
  await sleep(450);
  const rotSpeedHigh = await page.evaluate(async () => {
    const a = window.__QNC__.getStats().rotationYRad;
    await new Promise((r) => setTimeout(r, 1000));
    return Math.abs(window.__QNC__.getStats().rotationYRad - a);
  });
  const speedLabel = (await page.locator('.slider--speed .slider__value').textContent()).trim();
  check('9. скорость: подпись обновилась и вращение ускорилось', speedLabel === '3.00x' && rotSpeedHigh > rotSpeedLow * 1.5, `${rotSpeedLow.toFixed(2)} -> ${rotSpeedHigh.toFixed(2)} рад/с, label=${speedLabel}`);

  // частота импульсов: осциллограф оживает (пики CH1 чаще), эквалайзер СТОИТ
  await page.fill('.slider--speed input[type="range"]', '1');
  await sleep(400);
  await page.fill('.slider--pulse input[type="range"]', '0.5');
  // окно осциллографа 4.2 с: даём частым пикам уйти из яркой правой части шлейфа
  await sleep(2300);
  const spikesSlow = await probe('scopeSpikes');
  const eqSeriesA = [];
  for (let k = 0; k < 8; k += 1) { eqSeriesA.push((await stats()).eqMeanHeight); await sleep(250); }
  await page.fill('.slider--pulse input[type="range"]', '4.5');
  await sleep(1700); // новые частые пики успевают занять окно
  const spikesFast = await probe('scopeSpikes');
  const eqSeriesB = [];
  for (let k = 0; k < 8; k += 1) { eqSeriesB.push((await stats()).eqMeanHeight); await sleep(250); }

  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const eqDrift = Math.abs(mean(eqSeriesB) - mean(eqSeriesA));
  check('10a. частота импульсов гоняет осциллограф (пики CH1 в окне чаще)', spikesFast >= 3 && spikesFast >= spikesSlow * 2, `пики: slow=${spikesSlow} fast=${spikesFast}`);
  check('10b. частота импульсов НЕ управляет эквалайзером', eqDrift < 0.06, `сдвиг средней высоты полос ${eqDrift.toFixed(4)}`);

  // спектр частот оживает от частоты (шаг 15)
  await page.fill('.slider--pulse input[type="range"]', '0.5');
  await sleep(500);
  const specSlow = await probe('canvasDiff', '[data-widget="spectrum"] canvas');
  await page.fill('.slider--pulse input[type="range"]', '4.5');
  await sleep(500);
  const specFast = await probe('canvasDiff', '[data-widget="spectrum"] canvas');
  check('15b. СПЕКТР ЧАСТОТ оживляется от частоты импульсов', specFast > specSlow, `slow=${specSlow.toFixed(3)} fast=${specFast.toFixed(3)}`);

  // ---------- 11–12. курсор и клик по сцене ----------
  const sceneBox = await page.locator('[data-scene-canvas]').boundingBox();
  const cx = sceneBox.x + sceneBox.width / 2;
  const cy = sceneBox.y + sceneBox.height / 2;

  // базовая точка: курсор вне сцены, смещения частиц угасли
  await page.mouse.move(10, 890);
  await sleep(900);
  const repelBefore = (await stats()).repelledParticles;
  await page.mouse.move(cx, cy, { steps: 12 });
  await sleep(600);
  const sCur = await stats();
  check('11. курсор: частицы расступаются', sCur.cursorActive && sCur.repelledParticles > repelBefore && sCur.repelledParticles > 3, `repelled=${sCur.repelledParticles}`);
  await shot('11-cursor');

  await page.mouse.click(cx + 60, cy - 40);
  await sleep(120);
  const waveStats = (await stats()).activeWaves;
  check('12. клик по сцене: ударная волна', waveStats >= 1, `waves=${waveStats}`);
  await shot('12-wave');

  // ---------- 13. тема и контраст ----------
  const darkContrast = (await probe('contrast')).contrast;
  await page.click('.hdr__theme');
  await sleep(700);
  const themeNow = await page.evaluate(() => document.documentElement.dataset.theme);
  const lightProbe = await probe('contrast');
  check('13a. тема переключилась в светлую', themeNow === 'light');
  check('13b. контраст сцены в светлой теме ≥ 0.25', lightProbe.contrast >= 0.25, `L=${lightProbe.contrast.toFixed(3)}`);
  check('13c. контраст не хуже 0.7 от тёмной темы', lightProbe.contrast >= darkContrast * 0.7, `light=${lightProbe.contrast.toFixed(3)} dark=${darkContrast.toFixed(3)}`);
  await shot('13-light-theme');

  const persisted = await page.evaluate(() => window.localStorage.getItem('qnc-theme'));
  check('13d. выбор темы запоминается', persisted === 'light', `localStorage=${persisted}`);

  await page.click('.hdr__theme');
  await sleep(500);
  await shot('13-back-dark');

  // ---------- 14. звук ----------
  const audioOffPressed = await page.getAttribute('[data-audio]', 'aria-pressed');
  check('14a. звук по умолчанию выключен', audioOffPressed === 'false');
  await page.click('[data-audio]');
  await sleep(500);
  const sAudioOn = await stats();
  check('14b. клик включил звук', (await page.getAttribute('[data-audio]', 'aria-pressed')) === 'true' && sAudioOn.audioOn === true);
  await shot('14-audio-on');
  await page.click('[data-audio]');
  await sleep(300);
  check('14c. повторный клик выключил', (await stats()).audioOn === false);

  // ---------- 16. связи вблизи: короткие, без «верёвок» ----------
  const sLinks = await stats();
  check('16a. связи короткие (без прямых через сцену)', sLinks.maxLinkLengthPx <= 0.95 && sLinks.medianLinkLengthPx > 0, `max=${sLinks.maxLinkLengthPx.toFixed(2)} med=${sLinks.medianLinkLengthPx.toFixed(2)} (мир)`);

  // ---------- скроллбары (карта кликов §9) + акцент хрома (§6) ----------
  const sb = await page.evaluate(() => {
    const el = document.querySelector('[data-log-body]');
    return { computed: getComputedStyle(el).scrollbarColor, thumb: getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim() };
  });
  check('SB1. в Chromium работает ::-webkit-scrollbar (scrollbar-color=auto)', sb.computed === 'auto', `=${sb.computed}`);

  const borderBefore = await page.evaluate(() => getComputedStyle(document.querySelector('.dock')).borderColor);
  const thumbBefore = sb.thumb;
  await page.selectOption('.hdr__accent-select', 'green'); // #3ddc84 — заведомо не цвет активного пресета
  await sleep(500);

  const sb2 = await page.evaluate(() => ({
    thumb: getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
    border: getComputedStyle(document.querySelector('.dock')).borderColor,
    value: getComputedStyle(document.querySelector('.slider--speed .slider__value')).color,
    dot: getComputedStyle(document.querySelector('.hdr__accent-dot')).backgroundColor,
  }));
  check('SB2. --scroll-thumb перекрашивается акцентом', sb2.thumb !== thumbBefore && /61,\s*220/.test(sb2.thumb), `${thumbBefore} -> ${sb2.thumb}`);
  check('AC1. акцент красит рамку панели, значение слайдера и точку шапки',
    /61,\s*220/.test(sb2.border) && /61,\s*220/.test(sb2.value) && /61,\s*220/.test(sb2.dot),
    `border=${sb2.border} value=${sb2.value} dot=${sb2.dot}`);

  const sceneBeforeAccent = await probe('occupancy');
  await shot('AC-green-accent');
  await page.selectOption('.hdr__accent-select', 'auto');
  await sleep(500);
  const stAuto = (await state()).effectiveAccent;
  check('AC2. «Авто» возвращает акцент активного пресета', stAuto.toLowerCase() === '#00f0ff', `accent=${stAuto} (активен Neuronal Calm)`);
  void borderBefore; void sceneBeforeAccent;

  // ---------- 18. число частиц: оба конца диапазона ----------
  await page.click('[data-preset="neuronal-calm"]');
  await sleep(900);
  // замораживаем вращение (минимум слайдера) — силуэты на разных n сравниваются честно;
  // замер силыэта — БЕЗ выбора узла: выбор приглушает прочие кластеры и «разрывает» сетку занятости
  await page.fill('.slider--speed input[type="range"]', '0.2');
  await sleep(700);

  const occ150 = await probe('occupancy');
  await shot('18-particles-150-before');

  await page.fill('.slider--particles input[type="range"]', '60');
  await sleep(1300); // морфинг 850 мс + дотухание уходящих
  const s60 = await stats();
  check('18a. частиц стало 60', s60.particleCount === 60, `n=${s60.particleCount}`);
  check('18b. при 60: полос EQ = узлов×6 и точек локуса = узлов (приборы согласованы)',
    s60.eqBandCount === s60.nodeCount * s60.eqBarsPerNode && s60.locusNodeCount === s60.nodeCount,
    `bands=${s60.eqBandCount} locus=${s60.locusNodeCount}`);
  await shot('18-particles-60-after');

  const occ60 = await probe('occupancy');
  // «силуэт сохраняется» = весь контент разреженной сцены лежит внутри эталонного силуэта
  // (с допуском на поворот), а не «занимает столько же клеток»: при 60 частиц_links меньше — форма тоньше, но та же

  await shot('18-particles-60-before');
  await page.fill('.slider--particles input[type="range"]', '400');
  await sleep(1500);
  const s400 = await stats();
  check('18c. частиц стало 400', s400.particleCount === 400, `n=${s400.particleCount}`);
  check('18d. при 400: приборы по-прежнему согласованы',
    s400.eqBandCount === s400.nodeCount * s400.eqBarsPerNode && s400.locusNodeCount === s400.nodeCount,
    `bands=${s400.eqBandCount} locus=${s400.locusNodeCount}`);

  const occ400 = await probe('occupancy');
  const c60 = containGrid(occ60, occ150, 3);
  const c400 = containGrid(occ400, occ150, 3);
  check('18e. силуэт той же топологии сохраняется на обоих концах (не рассыпается и не вырождается)',
    c60 >= 0.85 && c400 >= 0.85 && countGrid(occ60) >= 0.2 * countGrid(occ150),
    `попадание в эталон: 60→${c60.toFixed(2)} 400→${c400.toFixed(2)}, клеток ${countGrid(occ60)}/${countGrid(occ150)}/${countGrid(occ400)}`);
  await shot('18-particles-400-after');

  // выбор узла обязан пережить смену числа частиц (согласованность приборов)
  await page.click('[data-node="4"]');
  await sleep(350);
  await page.fill('.slider--particles input[type="range"]', '90');
  await sleep(1200);
  const sSelN = await stats();
  check('18f. выбранный узел и согласованность приборов переживают смену числа частиц',
    JSON.stringify(sSelN.selectedNodes) === '[4]' && sSelN.eqBandCount === sSelN.nodeCount * sSelN.eqBarsPerNode && sSelN.locusNodeCount === sSelN.nodeCount,
    `sel=${JSON.stringify(sSelN.selectedNodes)} bands=${sSelN.eqBandCount} locus=${sSelN.locusNodeCount}`);
  await shot('18-selection-90');

  // стабильность DOM-узлов лога: помеченная строка переживает добавление новых
  const logStable = await page.evaluate(async () => {
    const body = document.querySelector('[data-log-body]');
    const target = body.children[Math.max(0, body.children.length - 5)];
    target.dataset.probeMark = 'keep';
    const before = body.children.length;
    await new Promise((r) => setTimeout(r, 2500));
    const stillThere = Boolean(body.querySelector('[data-probe-mark="keep"]'));
    return { grew: body.children.length > before, stillThere };
  });
  check('LG1. лог: старые DOM-узлы сохраняются (нет мерцания перемонтажа)', logStable.grew && logStable.stillThere);

  // ---------- 19. открытие из своей папки (свой статик-сервер без SPA-fallback) ----------
  await page.goto('about:blank');
  const staticServer = await startStaticDist();
  const badOnStatic = [];
  page.on('response', (r) => { if (r.status() >= 400) badOnStatic.push(`${r.status()} ${r.url()}`); });
  await page.goto(`http://127.0.0.1:${STATIC_PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__QNC__), null, { timeout: 15000 });
  const sStatic = await stats();
  check('19b. сборка открывается из своей папки (вложенный путь), ноль 404 на assets/*', badOnStatic.length === 0 && sStatic.particleCount > 0, `4xx: ${badOnStatic.join('; ') || 'нет'}`);
  staticServer.close();

  // ---------- 17. консоль ----------
  check('17. ноль ошибок консоли на всём пути', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
  const asset404 = badResponses.filter((r) => /assets\//.test(r));
  check('19c. за прокликивание — ноль 404 на assets/*', asset404.length === 0, asset404.join('; ') || 'нет');

  await context.close();
  await browser.close();
  killTree(preview.pid);

  fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify({ when: new Date().toISOString(), failures, results }, null, 2));

  const passed = results.length - failures;
  console.log(`\n=== Приёмка: ${passed}/${results.length} проверок пройдено, провалов: ${failures} ===`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('Приёмка упала:', e);
  process.exit(2);
});
