#!/usr/bin/env node
/**
 * Каскад приёмки прогона: форма и данные + живая приёмка в браузере.
 *
 * Часть 1 (форма/данные): двери (lite/build/verify) есть в package.json,
 * data.json в корне валиден и совпадает с src/data/*.json, счётчики канона.
 *
 * Часть 2 (браузер): поднимает статику dist/ (+ data.json) на 127.0.0.1,
 * открывает сборку в headless Chromium 1280×900 (Playwright) и снимает кадры
 * в acceptance/: start, node-select, storm, overclock, bundle-broken,
 * light-theme, accent-menu, sound-on, particles-400. На пути проверяются
 * data-атрибуты контракта (docs/UI-CONTRACT.md §5), значения слайдеров,
 * контраст светлой темы, скроллбар за акцентом, ноль ошибок консоли и ноль
 * 404 на assets/*. Манифест кадров — acceptance/summary.json.
 *
 * Запуск: npm run verify. Код возврата 0 — всё сошлось, 1 — есть проблемы.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const accDir = path.join(runRoot, 'acceptance');

const problems = [];
const notes = [];
const check = (ok, message) => {
  if (ok) notes.push(`ok: ${message}`);
  else problems.push(message);
};

const readJson = (file, label) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    problems.push(`${label}: не читается как JSON (${err.message})`);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Часть 1. Форма прогона и данные (как раньше).
// ---------------------------------------------------------------------------

const pkgPath = path.join(runRoot, 'package.json');
const pkg = readJson(pkgPath, 'package.json');
if (pkg) {
  const scripts = pkg.scripts || {};
  check(typeof scripts.lite === 'string' && scripts.lite.length > 0, 'дверь lite есть');
  check(typeof scripts.build === 'string' && scripts.build.length > 0, 'дверь build есть');
  check(typeof scripts.verify === 'string' && scripts.verify.length > 0, 'дверь verify есть');
}

const dataFile = path.join(runRoot, 'data.json');
const bundle = fs.existsSync(dataFile) ? readJson(dataFile, 'data.json') : null;
check(bundle !== null, 'data.json лежит в корне прогона');

const srcData = path.join(runRoot, 'src', 'data');
const readSrc = (name) => {
  const file = path.join(srcData, name);
  if (!fs.existsSync(file)) {
    problems.push(`src/data/${name}: отсутствует`);
    return null;
  }
  return readJson(file, `src/data/${name}`);
};

const srcFiles = {
  nodes: readSrc('nodes.json'),
  presets: readSrc('presets.json'),
  accents: readSrc('accents.json'),
  topologies: readSrc('topologies.json'),
  channels: readSrc('channels.json'),
  specs: readSrc('specs.json'),
  logs: readSrc('logs.json'),
  core: readSrc('core.json'),
};

if (bundle && srcFiles.nodes && srcFiles.presets && srcFiles.accents && srcFiles.topologies && srcFiles.channels && srcFiles.specs && srcFiles.logs && srcFiles.core) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(same(bundle.nodes, srcFiles.nodes.nodes), 'data.json: nodes совпадает с src/data/nodes.json');
  check(same(bundle.presets, srcFiles.presets.presets), 'data.json: presets совпадает с src/data/presets.json');
  check(same(bundle.accents, srcFiles.accents.accents), 'data.json: accents совпадает с src/data/accents.json');
  check(same(bundle.topologies, srcFiles.topologies.topologies), 'data.json: topologies совпадает с src/data/topologies.json');
  check(same(bundle.channels, srcFiles.channels.channels), 'data.json: channels совпадает с src/data/channels.json');
  check(same(bundle.specs, srcFiles.specs.specs), 'data.json: specs совпадает с src/data/specs.json');
  check(same(bundle.logMessages, srcFiles.logs.logMessages), 'data.json: logMessages совпадает с src/data/logs.json');

  check(bundle.particleCountDefault === srcFiles.core.particleCountDefault, 'data.json: particleCountDefault совпадает');
  check(bundle.particleCountMin === srcFiles.core.particleCountMin, 'data.json: particleCountMin совпадает');
  check(bundle.particleCountMax === srcFiles.core.particleCountMax, 'data.json: particleCountMax совпадает');
  check(bundle.particleCountStep === srcFiles.core.particleCountStep, 'data.json: particleCountStep совпадает');

  // Канон: 8 узлов, 4 пресета, 7 акцентов (первый — auto), 14 топологий, 2 канала, 12 сообщений.
  check(bundle.nodes.length === 8, `nodes: ожидалось 8, пришло ${bundle.nodes.length}`);
  check(bundle.presets.length === 4, `presets: ожидалось 4, пришло ${bundle.presets.length}`);
  check(bundle.accents.length === 7, `accents: ожидалось 7, пришло ${bundle.accents.length}`);
  check(bundle.accents[0]?.id === 'auto', 'accents[0]: ожидался "auto"');
  check(bundle.topologies.length === 14, `topologies: ожидалось 14, пришло ${bundle.topologies.length}`);
  check(bundle.channels.length === 2, `channels: ожидалось 2, пришло ${bundle.channels.length}`);
  check(bundle.specs.length === 14, `specs: ожидалось 14, пришло ${bundle.specs.length}`);
  check(bundle.logMessages.length === 12, `logMessages: ожидалось 12, пришло ${bundle.logMessages.length}`);

  // Пресеты и карточки ссылаются на существующие топологии; акцент пресета есть в палитре.
  const topologyIds = new Set(bundle.topologies.map((t) => t.id));
  for (const preset of bundle.presets) {
    check(topologyIds.has(preset.topology), `presets.${preset.id}: topology "${preset.topology}" существует`);
    if (preset.topologyAlt !== undefined) check(topologyIds.has(preset.topologyAlt), `presets.${preset.id}: topologyAlt "${preset.topologyAlt}" существует`);
    check(bundle.accents.some((a) => a.hex === preset.accent), `presets.${preset.id}: accent "${preset.accent}" есть в палитре`);
  }
  for (const spec of bundle.specs) {
    check(topologyIds.has(spec.topology), `specs: topology "${spec.topology}" существует`);
  }
}

const srcCount = Object.keys(srcFiles).filter((k) => srcFiles[k] !== null).length;
check(srcCount >= 4, `src/data: минимум 4 JSON, пришло ${srcCount}`);

// ---------------------------------------------------------------------------
// Часть 2. Живая приёмка: статика + Playwright.
// ---------------------------------------------------------------------------

/** Раздаёт dist/ + data.json; /favicon.ico — 204 (без 404 в консоли). */
function serveStatic(distDir, dataFile) {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2',
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = path.normalize(path.join(rel === 'data.json' ? runRoot : distDir, rel === 'data.json' ? 'data.json' : rel));
    if (!file.startsWith(distDir) && rel !== 'data.json') {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(file, (err, body) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Относительная светимость sRGB 0..1. */
function relLum(hexColor) {
  const m = hexColor.trim().match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const lin = (c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(h.slice(0, 2)) + 0.7152 * lin(h.slice(2, 4)) + 0.0722 * lin(h.slice(4, 6));
}

async function runBrowser() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    problems.push('playwright: пакет не установлен (npm i -D playwright)');
    return;
  }

  const distDir = path.join(runRoot, 'dist');
  check(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html: сборка на месте (сначала npm run build)');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) return;

  fs.mkdirSync(accDir, { recursive: true });
  const server = await serveStatic(distDir, dataFile);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const asset404 = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 400 && new URL(res.url()).pathname.startsWith('/assets/')) {
      asset404.push(`${res.status()} ${res.url()}`);
    }
  });

  const shot = async (name, settleMs = 700) => {
    await page.waitForTimeout(settleMs);
    const file = path.join(accDir, `${name}.png`);
    await page.screenshot({ path: file });
    return file;
  };
  const testid = (id) => page.locator(`[data-testid="${id}"]`);
  const attrOf = async (locator, name) => (await locator.getAttribute(name)) ?? '';
  const token = (name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  // Число пикселей канваса сцены, близких к hex (±tol по каждому каналу).
  const scenePixelsNear = (hex, tol = 70) =>
    page.evaluate(
      ([h, t]) => {
        const src = document.querySelector('[data-testid="scene-canvas"]');
        if (!src || !src.width || !src.height) return -1;
        const off = document.createElement('canvas');
        off.width = src.width;
        off.height = src.height;
        const c = off.getContext('2d');
        c.drawImage(src, 0, 0);
        const img = c.getImageData(0, 0, off.width, off.height).data;
        const hr = parseInt(h.slice(1, 3), 16);
        const hg = parseInt(h.slice(3, 5), 16);
        const hb = parseInt(h.slice(5, 7), 16);
        let n = 0;
        for (let i = 0; i < img.length; i += 4) {
          if (Math.abs(img[i] - hr) < t && Math.abs(img[i + 1] - hg) < t && Math.abs(img[i + 2] - hb) < t) n++;
        }
        return n;
      },
      [hex, tol],
    );

  const frameFiles = [];
  const frame = async (name, file) => {
    const ok = fs.existsSync(file) && fs.statSync(file).size > 10240;
    check(ok, `кадр acceptance/${name}.png снят и не пуст`);
    if (fs.existsSync(file)) frameFiles.push({ name, file: path.basename(file), bytes: fs.statSync(file).size });
  };

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="app-root"][data-status="ready"]', { timeout: 20000 });

    // --- 1. start: 5 зон, тема dark, акцент авто→cyan, пресет neuronal-calm.
    const root = testid('app-root');
    check((await attrOf(root, 'data-theme')) === 'dark', 'start: data-theme="dark"');
    check((await attrOf(root, 'data-accent')) === 'cyan', 'start: data-accent="cyan" (auto → акцент пресета)');
    check((await attrOf(root, 'data-preset')) === 'neuronal-calm', 'start: data-preset="neuronal-calm"');
    const zones = ['header', 'inspector', 'scene-stage', 'telemetry', 'dock'];
    for (const z of zones) check((await testid(z).count()) === 1, `start: зона ${z} на месте`);
    const selectedCount = await page.locator('[data-testid^="node-row-"][data-selected="true"]').count();
    check(selectedCount === 0, 'start: data-selected="true" — 0 штук');
    const boxes = {};
    for (const z of zones) boxes[z] = await testid(z).boundingBox();
    check(
      boxes['scene-stage'] && boxes['inspector'] && boxes['telemetry']
        && boxes['scene-stage'].width > boxes['inspector'].width
        && boxes['scene-stage'].width > boxes['telemetry'].width,
      'start: сцена шире обеих боковых колонок',
    );
    const overlap = (a, b) => a && b
      && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    check(
      !overlap(boxes['header'], boxes['scene-stage']) && !overlap(boxes['header'], boxes['inspector'])
        && !overlap(boxes['scene-stage'], boxes['dock']) && !overlap(boxes['telemetry'], boxes['dock'])
        && !overlap(boxes['inspector'], boxes['scene-stage']) && !overlap(boxes['scene-stage'], boxes['telemetry']),
      'start: зоны не перекрываются',
    );
    const scrollThumbStart = await token('--scroll-thumb');
    await frame('start', await shot('start', 1100));

    // --- 2. node-select: клик по NX-03 → выбрана строка, приборы видят SEL,
    // кластер на сцене ушёл с акцента на оттенок узла (spec/DESIGN.md §4).
    await testid('node-row-NX-03').click();
    check((await attrOf(testid('node-row-NX-03'), 'data-selected')) === 'true', 'node-select: NX-03 data-selected="true"');
    const eqCaption = await testid('equalizer').locator('.panel__caption').textContent();
    check((eqCaption ?? '').includes('SEL 1'), 'node-select: эквалайзер показывает SEL 1');
    await page.waitForTimeout(350);
    const nx03 = bundle.nodes.find((n) => n.id === 'NX-03');
    const selPixels = await scenePixelsNear(nx03.hex);
    check(selPixels > 400, `node-select: кластер NX-03 на сцене оттенком узла ${nx03.hex} (${selPixels} px)`);
    await frame('node-select', await shot('node-select'));
    // Снятие выбора: кластер возвращается к акценту покоя.
    await testid('node-row-NX-03').click();
    await page.waitForTimeout(350);
    const unselPixels = await scenePixelsNear(nx03.hex);
    check(unselPixels < 200, `node-select: снятие выбора вернуло кластер к акценту (${unselPixels} px)`);
    await testid('node-row-NX-03').click();
    await page.waitForTimeout(350);
    const reselPixels = await scenePixelsNear(nx03.hex);
    check(reselPixels > 400, `node-select: повторный выбор снова красит кластер (${reselPixels} px)`);

    // --- 3. storm: пресет Synaptic Storm → акцент magenta, значения слайдеров.
    await testid('preset-synaptic-storm').click();
    check((await attrOf(root, 'data-preset')) === 'synaptic-storm', 'storm: data-preset="synaptic-storm"');
    check((await attrOf(root, 'data-accent')) === 'magenta', 'storm: авто-акцент сменился на magenta');
    check((await testid('slider-speed-value').textContent())?.trim() === '2.40x', 'storm: скорость 2.40x');
    check((await testid('slider-density-value').textContent())?.trim() === '85%', 'storm: плотность 85%');
    check((await testid('slider-pulse-value').textContent())?.trim() === '3.2 Hz', 'storm: частота 3.2 Hz');
    await frame('storm', await shot('storm', 1300));

    // --- 4. overclock: пресет Core Overclock → amber, torus, 3.00x/100%/4.5 Hz.
    await testid('preset-core-overclock').click();
    check((await attrOf(root, 'data-preset')) === 'core-overclock', 'overclock: data-preset="core-overclock"');
    check((await attrOf(root, 'data-accent')) === 'amber', 'overclock: авто-акцент amber');
    check((await testid('slider-speed-value').textContent())?.trim() === '3.00x', 'overclock: скорость 3.00x');
    check((await testid('slider-density-value').textContent())?.trim() === '100%', 'overclock: плотность 100%');
    check((await testid('slider-pulse-value').textContent())?.trim() === '4.5 Hz', 'overclock: частота 4.5 Hz');
    await frame('overclock', await shot('overclock', 1300));

    // --- 5. bundle-broken: карточка топологии → сцена несёт data-topology.
    await testid('topology-card-bundle-broken').click();
    check(
      (await attrOf(testid('scene-stage'), 'data-topology')) === 'bundle-broken',
      'bundle-broken: scene-stage data-topology="bundle-broken"',
    );
    await frame('bundle-broken', await shot('bundle-broken', 1300));

    // --- 6. light-theme: светлые канвасы, тёмные сочные чернила, кнопка ☾ dark.
    await testid('theme-toggle').click();
    check(
      (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light',
      'light-theme: html data-theme="light"',
    );
    check((await testid('theme-toggle').textContent())?.trim() === '☾ dark', 'light-theme: кнопка показывает "☾ dark"');
    const canvasInstrumentLight = await token('--canvas-instrument');
    check(
      canvasInstrumentLight === '#f7fafd',
      'light-theme: --canvas-instrument светлый (канвасы приборов инвертированы)',
    );
    const inkLight = relLum(await token('--ink'));
    const bgLight = relLum(canvasInstrumentLight);
    const inkDark = relLum('#e8f0ff');
    const bgDark = relLum('#0a0d13');
    const contrastLight = inkLight !== null && bgLight !== null ? Math.abs(inkLight - bgLight) : 0;
    const contrastDark = inkDark !== null && bgDark !== null ? Math.abs(inkDark - bgDark) : 0;
    check(contrastLight >= 0.25, `light-theme: контраст чернил ≥ 0.25 (${contrastLight.toFixed(3)})`);
    check(
      contrastDark > 0 && contrastLight >= 0.7 * contrastDark,
      `light-theme: контраст ≥ 0.7 от тёмной темы (${contrastLight.toFixed(3)} / ${contrastDark.toFixed(3)})`,
    );
    await frame('light-theme', await shot('light-theme', 900));

    // --- 7. accent-menu: назад в dark, ручной акцент Фиолет, скроллбар уехал.
    await testid('theme-toggle').click();
    check(
      (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
      'accent-menu: тема вернулась в dark',
    );
    const accentSelect = testid('accent-select');
    await accentSelect.selectOption('violet');
    check((await accentSelect.inputValue()) === 'violet', 'accent-menu: в списке выбран "Фиолет" (violet)');
    check((await attrOf(root, 'data-accent')) === 'violet', 'accent-menu: data-accent="violet"');
    const dotColor = await testid('accent-dot').evaluate((el) => getComputedStyle(el).backgroundColor);
    check(dotColor === 'rgb(160, 108, 255)', `accent-menu: точка акцента фиолет (${dotColor})`);
    const scrollThumbViolet = await token('--scroll-thumb');
    check(
      scrollThumbViolet !== '' && scrollThumbViolet !== scrollThumbStart,
      `accent-menu: --scroll-thumb сменился с акцентом ("${scrollThumbStart}" → "${scrollThumbViolet}")`,
    );
    await frame('accent-menu', await shot('accent-menu', 900));

    // --- 8. sound-on: кнопка звука включается (жест) и гаснет в атрибуте.
    await testid('sound-toggle').click();
    check((await attrOf(testid('sound-toggle'), 'data-sound')) === 'on', 'sound-on: data-sound="on"');
    check((await attrOf(testid('sound-toggle'), 'aria-pressed')) === 'true', 'sound-on: aria-pressed="true"');
    await frame('sound-on', await shot('sound-on'));

    // --- 9. particles-400: слайдер на максимум, подпись живая.
    // React отслеживает value через value-tracker: ставим через нативный сеттер.
    await testid('slider-particles').evaluate((el) => {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(el, '400');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    check((await testid('slider-particles-value').textContent())?.trim() === '400', 'particles-400: подпись "400"');
    await frame('particles-400', await shot('particles-400', 1100));

    // --- UPTIME живьём: формат ММ:СС и растёт между двумя замерами.
    const upValue = testid('uptime').locator('.header__uptime-value');
    const up1 = await upValue.textContent();
    await page.waitForTimeout(1400);
    const up2 = await upValue.textContent();
    const fmt = (s) => /^\d{2}:\d{2}$/.test((s ?? '').trim());
    check(fmt(up1) && fmt(up2), `uptime: формат ММ:СС (${(up1 ?? '').trim()})`);
    check(up1 !== up2, `uptime: счётчик растёт (${(up1 ?? '').trim()} → ${(up2 ?? '').trim()})`);
  } finally {
    await browser.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }

  check(consoleErrors.length === 0, `консоль: ноль ошибок (пришло ${consoleErrors.length}${consoleErrors.length ? ': ' + consoleErrors.slice(0, 3).join(' | ') : ''})`);
  check(asset404.length === 0, `assets/*: ноль 404 (пришло ${asset404.length})`);

  const summary = {
    generatedAt: new Date().toISOString(),
    viewport: { width: 1280, height: 900 },
    frames: frameFiles,
    consoleErrors,
    asset404,
  };
  fs.writeFileSync(path.join(accDir, 'summary.json'), JSON.stringify(summary, null, 2));
}

await runBrowser();

for (const line of notes) console.log(`verify: ${line}`);
if (problems.length > 0) {
  console.error('verify: проблемы:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`verify: OK (${notes.length} проверок)`);
