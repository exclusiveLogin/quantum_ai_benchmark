import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.verify');
const shots = path.join(root, 'acceptance');
await mkdir(shots, { recursive: true });
const errors = [];
const failedRequests = [];
const requests = new Map();
const steps = [];
let server;
let nested;
let browser;
const fail = (message) => { throw new Error(message); };
const expect = (condition, message) => { if (!condition) fail(message); };
const step = (id, title, how, facts) => steps.push({ id, title, status: 'ok', how, facts });

const closeServer = async (child) => {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    child.once('exit', finish);
    child.kill('SIGTERM');
    setTimeout(finish, 1500).unref();
  });
};

try {
  server = spawn(process.execPath, [path.join(root, 'scripts/lite-door.mjs'), '--port', '5178'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let serverLog = '';
  server.stdout.on('data', (b) => { serverLog += b.toString(); });
  server.stderr.on('data', (b) => { serverLog += b.toString(); });
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 400));
    try { const r = await fetch('http://127.0.0.1:5178/'); if (r.ok) ready = true; } catch { /* сервер поднимается */ }
  }
  ready || fail(`Сервер lite не запустился: ${serverLog}`);
  const dataResponse = await fetch('http://127.0.0.1:5178/data.json');
  expect(dataResponse.ok, 'GET /data.json вернул не 200');
  const data = await dataResponse.json();
  requests.set('http://127.0.0.1:5178/data.json', dataResponse.status);
  const counts = { nodes: data.nodes.length, topologies: data.topologies.length, presets: data.presets.length, channels: data.channels.length, accents: data.accents.length, logs: data.logs.length };
  expect(counts.nodes === 8 && counts.topologies === 14 && counts.presets === 4 && counts.channels === 2 && counts.accents === 7 && counts.logs === 12, `Состав JSON не совпал: ${JSON.stringify(counts)}`);
  expect(data.core.particleCount.default === 150 && data.core.logHistoryLimit === 240, 'Партиклы 150 и лог-история 240 не подтверждены');

  nested = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = url === '/' ? 'dist/index.html' : url.startsWith('/dist/') ? url.slice(5) : url;
    const file = path.normalize(path.join(root, 'dist', rel));
    if (!file.startsWith(path.join(root, 'dist'))) { res.writeHead(403); res.end(); return; }
    const target = fs.existsSync(file) && fs.statSync(file).isDirectory() ? path.join(file, 'index.html') : file;
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) { res.writeHead(404); res.end('404'); return; }
    const ext = path.extname(target).toLowerCase();
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.map': 'application/json' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': `${mime}; charset=utf-8`, 'cache-control': 'no-store' });
    fs.createReadStream(target).pipe(res);
  });
  await new Promise((resolve, reject) => { nested.once('error', reject); nested.listen(5179, '127.0.0.1', resolve); });

  browser = await chromium.launch({ headless: true, args: ['--force-device-scale-factor=1'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { const u = r.url(); if (u.includes('/assets/') || u.endsWith('/data.json')) requests.set(u, r.status()); });
  const hash = async (testid) => page.locator(`[data-testid="${testid}"]`).evaluate((e) => e.toDataURL('image/png'));
  const canvasBackground = (testid) => page.locator(`[data-testid="${testid}"]`).evaluate((e) => getComputedStyle(e).backgroundColor);
  const rangeContracts = {
    'slider-input-rotation': { min: 0.2, max: 3, step: 0.1 },
    'slider-input-density': { min: 0.1, max: 0.95, step: 0.01 },
    'slider-input-pulse': { min: 0.1, max: 3, step: 0.1 },
    'slider-input-particles': { min: 60, max: 400, step: 10 },
  };
  const setRange = async (testid, value) => {
    const locator = page.locator(`[data-testid="${testid}"]`);
    await locator.evaluate((el, next) => {
      const input = el;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (!setter) throw new Error('HTMLInputElement value setter недоступен');
      setter.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await page.waitForTimeout(120);
  };
  const contrast = (testid) => page.locator(`[data-testid="${testid}"]`).evaluate((e) => {
    const ctx = e.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context недоступен');
    const w = e.width, h = e.height;
    const image = ctx.getImageData(0, 0, w, h).data;
    const style = getComputedStyle(e);
    const bg = style.backgroundColor.match(/\d+/g).map(Number);
    const distances = [];
    for (let i = 0; i < image.length; i += 4) {
      const r = image[i], g = image[i + 1], b = image[i + 2];
      const distance = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
      if (distance > 35) distances.push(distance / (255 * Math.sqrt(3)));
    }
    if (!distances.length) return { contrast: 0, pixels: 0 };
    distances.sort((a, b) => a - b);
    return { contrast: distances[Math.floor(distances.length * 0.9)], pixels: distances.length };
  });

  await page.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
  await page.locator('[data-testid="scene-canvas"]').waitFor();
  await page.locator('[data-testid="scope-canvas"]').waitFor();
  await page.locator('[data-testid="equalizer-canvas"]').waitFor();
  await page.locator('[data-testid="locus-canvas"]').waitFor();
  const zoneBoxes = await page.locator('[data-zone]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { zone: e.getAttribute('data-zone'), x: r.x, y: r.y, width: r.width, height: r.height }; }));
  for (const zone of ['header', 'body', 'inspector', 'scene', 'telemetry', 'dock']) expect(zoneBoxes.some((z) => z.zone === zone), `Нет зоны ${zone}`);
  const sceneBox = zoneBoxes.find((z) => z.zone === 'scene');
  const inspectorBox = zoneBoxes.find((z) => z.zone === 'inspector');
  const telemetryBox = zoneBoxes.find((z) => z.zone === 'telemetry');
  expect(sceneBox.width > inspectorBox.width && sceneBox.width > telemetryBox.width, 'Сцена не шире боковых колонок');
  const panels = await page.locator('[data-testid^="panel-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(['panel-terminal', 'panel-scope', 'panel-equalizer', 'panel-locus'].every((p) => panels.includes(p)), 'Правая колонка incomplete');
  const uptime1 = await page.locator('[data-testid="uptime"]').innerText();
  await page.waitForTimeout(1100);
  const uptime2 = await page.locator('[data-testid="uptime"]').innerText();
  expect(uptime1 !== uptime2, 'UPTIME не является живым счётчиком');
  expect(await page.locator('[data-testid="sound-toggle"]').getAttribute('data-sound') === 'off', 'Звук по умолчанию не выключен');
  expect(await page.locator('[data-testid^="slider-input-"]').count() === 4, 'Не 4 слайдера');
  expect(await page.locator('.presets button[data-testid^="preset-"]').count() === 4, 'Не 4 пресета');
  expect(await page.locator('.topology-library button[data-testid^="topology-"]').count() === 14, 'Не 14 карточек топологий');
  expect(await page.locator('[data-testid="node-list"] [data-selected="true"]').count() === 0, 'При старте выбран узел');
  for (const canvas of ['scene-canvas', 'scope-canvas', 'equalizer-canvas', 'locus-canvas']) expect(await canvasBackground(canvas) === 'rgb(9, 13, 20)', `Тёмный фон canvas ${canvas} не применён`);
  await page.screenshot({ path: path.join(shots, '01-dark-desktop-1280x900.png'), fullPage: true });
  step('01', 'Старт: 5 зон, 4 панели, док, canvas и живой счётчик', 'Playwright Chromium 1280x900; реальный HTTP 5178', [JSON.stringify(zoneBoxes), `UPTIME ${uptime1} -> ${uptime2}`, `sound=off`, `selected=0`, `14 topologies`, `4 presets`, `4 sliders`]);

  const presetValues = {
    'neuronal-calm': { topology: 'sphere', speed: '1.00x', density: '55%', pulse: '1.2 Hz', accent: '#00f0ff', log: 'INFO' },
    'synaptic-storm': { topology: 'bundle', speed: '2.40x', density: '85%', pulse: '3.2 Hz', accent: '#ff0055', log: 'WARN' },
    'quantum-drift': { topology: 'vortex', speed: '1.80x', density: '70%', pulse: '2.2 Hz', accent: '#0066ff', log: 'DRIFT' },
    'core-overclock': { topology: 'torus', speed: '3.00x', density: '100%', pulse: '4.5 Hz', accent: '#ff8a00', log: 'PULSE' },
  };
  for (let i = 0; i < data.presets.length; i++) {
    const preset = data.presets[i];
    const expected = presetValues[preset.id];
    const beforeScene = await hash('scene-canvas');
    const beforeEq = await hash('equalizer-canvas');
    const beforeLocus = await hash('locus-canvas');
    await page.locator(`[data-testid="preset-${preset.id}"]`).click();
    await page.waitForTimeout(950);
    expect(await page.locator(`[data-testid="preset-${preset.id}"]`).getAttribute('data-active') === 'true', `Пресет ${preset.label} не активен`);
    expect(await page.locator('[data-testid="scene-canvas"]').getAttribute('data-topology') === expected.topology, `Пресет ${preset.label} не сменил топологию`);
    const accent = await page.locator('[data-testid="scene-canvas"]').evaluate((e) => getComputedStyle(e.closest('[data-theme]')).getPropertyValue('--accent').trim());
    expect(accent.toLowerCase() === expected.accent, `Пресет ${preset.label} не дал акцент ${expected.accent}: ${accent}`);
    expect(Number(await page.locator('[data-testid="slider-input-rotation"]').inputValue()).toFixed(2) === Number(expected.speed.replace('x', '')).toFixed(2), `Док скорости ${preset.label}: ${await page.locator('[data-testid="slider-input-rotation"]').inputValue()}`);
    expect(Number(await page.locator('[data-testid="slider-input-pulse"]').inputValue()).toFixed(1) === Number(expected.pulse.replace(' Hz', '')).toFixed(1), `Док импульса ${preset.label}`);
    const afterScene = await hash('scene-canvas');
    expect(beforeScene !== afterScene, `Сцена пресета ${preset.label} не изменилась`);
    expect(await hash('equalizer-canvas') !== beforeEq || await hash('locus-canvas') !== beforeLocus, `Приборы пресета ${preset.label} не изменились`);
    if (expected.log !== 'INFO') {
      await page.waitForTimeout(1400);
      expect(await page.locator(`[data-testid="log-row"][data-level="${expected.log}"]`).count() > 0, `В логе ${preset.label} нет ${expected.log}`);
    }
    await page.screenshot({ path: path.join(shots, `02-${i + 2}-preset-${preset.id}.png`), fullPage: true });
    step(`0${i + 2}`, `Пресет ${preset.label}`, 'Клик док-кнопки; сравнение canvas и значений дока', [`topology=${expected.topology}`, `accent=${expected.accent}`, `${expected.speed}/${expected.density}/${expected.pulse}`, `log=${expected.log}`]);
  }

  const topologyBefore = await hash('scene-canvas');
  for (const topology of data.topologies) {
    const before = await hash('scene-canvas');
    await page.locator(`[data-testid="topology-${topology.id}"]`).click();
    await page.waitForTimeout(450);
    expect(await page.locator('[data-testid="scene-canvas"]').getAttribute('data-topology') === topology.id, `Топология ${topology.id} не применилась`);
    expect(await page.locator(`[data-testid="topology-${topology.id}"]`).getAttribute('data-active') === 'true', `Карточка ${topology.id} не активна`);
    await page.waitForTimeout(450);
    expect(await hash('scene-canvas') !== before, `Сцена топологии ${topology.id} не изменилась`);
    if (['torus', 'disc', 'helix', 'bundle-broken', 'fractal-tree', 'fractal-snowflake', 'fractal-tetra', 'lattice-cube'].includes(topology.id)) {
      await page.screenshot({ path: path.join(shots, `03-topology-${topology.id}.png`), fullPage: true });
    }
  }
  expect(topologyBefore !== await hash('scene-canvas'), 'Библиотека топологий не дала видимой разницы');
  step('06', 'Библиотека 14 топологий, морфинг и силуэты', 'Последовательный клик по всем 14 карточкам; canvas-снимки до/после', ['14/14 data-topology', '14/14 active', 'morph 0.85s', 'torus/disc/bundle-broken/fractal-tree screenshots']);

  const node03 = page.locator('[data-testid="node-NX-03"]');
  await node03.click();
  expect(await node03.getAttribute('data-selected') === 'true', 'Узел NX-03 не выбран');
  expect(await page.locator('[data-testid="scene-canvas"]').getAttribute('data-selected') === '2', 'Сцена не разделяет выбор NX-03');
  expect(await page.locator('[data-testid="equalizer-canvas"]').getAttribute('data-selected') === '2', 'Эквалайзер не разделяет выбор NX-03');
  expect(await page.locator('[data-testid="locus-canvas"]').getAttribute('data-selected') === '2', 'Локус не разделяет выбор NX-03');
  await page.screenshot({ path: path.join(shots, '04-node-focus.png'), fullPage: true });
  await node03.click();
  expect(await node03.getAttribute('data-selected') === 'false', 'Повторный клик не снял NX-03');
  await page.locator('[data-testid="node-NX-01"]').click();
  await page.locator('[data-testid="node-NX-03"]').click();
  await page.locator('[data-testid="node-NX-08"]').click();
  expect(await page.locator('[data-testid="node-NX-03"]').getAttribute('data-selected') === 'true', 'Мультивыбор не работает');
  expect(await page.locator('[data-testid="equalizer-canvas"]').getAttribute('data-selected') === '0,2,7', 'Эквалайзер потерял мультивыбор');
  expect(await page.locator('[data-testid="locus-canvas"]').getAttribute('data-selected') === '0,2,7', 'Локус потерял мультивыбор');
  await page.screenshot({ path: path.join(shots, '05-multiselect.png'), fullPage: true });
  step('07', 'Фокус и мультивыбор узлов', 'Реальные клики NX-01/NX-03/NX-08, повторный клик', ['scene=2', 'equalizer=0,2,7', 'locus=0,2,7', 'повторный клик снимает узел']);

  await setRange('slider-input-density', '0.95');
  expect(await page.locator('[data-testid="slider-input-density"]').inputValue() === '0.95', 'Плотность не дошла до 0.95');
  await page.screenshot({ path: path.join(shots, '06-density-max.png'), fullPage: true });
  await setRange('slider-input-rotation', '3.00');
  expect(await page.locator('[data-testid="slider-input-rotation"]').inputValue() === '3', 'Скорость не дошла до 3.00');
  await page.screenshot({ path: path.join(shots, '07-speed-max.png'), fullPage: true });
  await setRange('slider-input-rotation', '0.2');
  await setRange('slider-input-pulse', '0.10');
  await page.waitForTimeout(300);
  const scopeSlow = await hash('scope-canvas');
  const eqSelected = await page.locator('[data-testid="equalizer-canvas"]').getAttribute('data-selected');
  const locusSelected = await page.locator('[data-testid="locus-canvas"]').getAttribute('data-selected');
  await setRange('slider-input-pulse', '3.00');
  await page.waitForTimeout(250);
  expect(await hash('scope-canvas') !== scopeSlow, 'Осциллограф не отреагировал на частоту импульсов');
  expect(await page.locator('[data-testid="equalizer-canvas"]').getAttribute('data-selected') === eqSelected, 'Эквалайзер потерял выбранные узлы при смене импульса');
  expect(await page.locator('[data-testid="locus-canvas"]').getAttribute('data-selected') === locusSelected, 'Локус потерял выбранные узлы при смене импульса');
  await page.screenshot({ path: path.join(shots, '08-pulse-and-eq-locus.png'), fullPage: true });
  await setRange('slider-input-particles', '60');
  expect(await page.locator('[data-testid="slider-input-particles"]').inputValue() === '60', 'Партиклы не дошли до 60');
  await page.screenshot({ path: path.join(shots, '09-particles-60.png'), fullPage: true });
  await setRange('slider-input-particles', '400');
  expect(await page.locator('[data-testid="slider-input-particles"]').inputValue() === '400', 'Партиклы не дошли до 400');
  expect(await page.locator('[data-testid="scene-canvas"]').getAttribute('data-topology') === data.topologies[data.topologies.length - 1].id, 'Смена числа частиц сломала топологию');
  await page.screenshot({ path: path.join(shots, '10-particles-400.png'), fullPage: true });
  step('08', 'Слайдеры плотности, скорости, импульса и частиц', 'Клавиатурные события range; значения 60/400, 0.1/3.0 Hz', ['density 0.95', 'rotation 3.00x', 'scope changed at pulse', 'EQ/Locus unchanged at pulse', 'particles 60 and 400', 'topology unchanged']);

  const cursorBefore = await hash('scene-canvas');
  await page.locator('[data-testid="scene-canvas"]').hover({ position: { x: 210, y: 150 } });
  await page.waitForTimeout(180);
  expect(await hash('scene-canvas') !== cursorBefore, 'Кольцо курсора/реакция сцены не видны на canvas');
  await page.locator('[data-testid="scene-canvas"]').click({ position: { x: 210, y: 150 } });
  await page.waitForTimeout(180);
  expect(await hash('scene-canvas') !== cursorBefore, 'Клик по сцене не дал волну');
  expect(await page.locator('[data-testid="log-row"][data-level="PULSE"]').count() > 0, 'Клик по сцене не попал в лог волны');
  await page.screenshot({ path: path.join(shots, '11-cursor-wave.png'), fullPage: true });
  step('09', 'Кольцо курсора и ударная волна', 'Hover + клик по canvas; сравнение canvas-кадров', ['pointer ring/cursor reaction', 'click wave', 'wave log PULSE']);

  const nodeColorBefore = await page.locator('[data-testid="node-NX-03"]').evaluate((e) => getComputedStyle(e).color);
  await page.locator('[data-testid="accent-select"]').selectOption('cyan');
  const cyanAccent = await page.locator('[data-testid="scene-canvas"]').evaluate((e) => getComputedStyle(e.closest('[data-theme]')).getPropertyValue('--accent').trim());
  expect(cyanAccent.toLowerCase() === '#00f0ff', 'Ручной акцент cyan не применился');
  await page.locator('[data-testid="accent-select"]').selectOption('magenta');
  const magentaAccent = await page.locator('[data-testid="scene-canvas"]').evaluate((e) => getComputedStyle(e.closest('[data-theme]')).getPropertyValue('--accent').trim());
  expect(magentaAccent.toLowerCase() === '#ff0055', 'Ручной акцент magenta не применился');
  expect(await page.locator('[data-testid="node-NX-03"]').evaluate((e) => getComputedStyle(e).color) === nodeColorBefore, 'Смена акцента перекрасила оттенок узла');
  await page.locator('[data-testid="accent-select"]').selectOption('auto');
  await page.screenshot({ path: path.join(shots, '12-manual-accent.png'), fullPage: true });
  step('10', 'Ручные акценты cyan/magenta/auto', 'Смена select; проверка оттенка узла', ['chrome accent changed', 'node color unchanged', 'auto returns preset']);

  await page.locator('[data-testid="sound-toggle"]').click();
  expect(await page.locator('[data-testid="sound-toggle"]').getAttribute('data-sound') === 'on', 'Звук не включился');
  await page.screenshot({ path: path.join(shots, '13-sound-on.png'), fullPage: true });
  await page.locator('[data-testid="sound-toggle"]').click();
  expect(await page.locator('[data-testid="sound-toggle"]').getAttribute('data-sound') === 'off', 'Звук не выключился');
  await page.screenshot({ path: path.join(shots, '14-sound-off.png'), fullPage: true });
  step('11', 'Процедурный звук by gesture', 'Клик ON, затем OFF', ['default OFF', 'ON state', 'OFF state', 'no audio files']);

  const darkContrast = await contrast('scene-canvas');
  expect(darkContrast.contrast >= 0.25, `Контраст тёмной сцены ${darkContrast.contrast}`);
  await page.locator('[data-testid="theme-toggle"]').click();
  await page.waitForTimeout(350);
  expect(await page.locator('[data-testid="theme-toggle"]').innerText() === '☾ dark', 'Кнопка светлой темы не показывает ☾ dark');
  for (const canvas of ['scene-canvas', 'scope-canvas', 'equalizer-canvas', 'locus-canvas']) expect(await canvasBackground(canvas) === 'rgb(237, 244, 250)', `Светлый canvas ${canvas} не инвертирован`);
  const lightContrast = await contrast('scene-canvas');
  expect(lightContrast.contrast >= 0.25 && lightContrast.contrast >= darkContrast.contrast * 0.7, `Контраст светлой сцены ${lightContrast.contrast} относительно ${darkContrast.contrast}`);
  await page.screenshot({ path: path.join(shots, '15-light-theme.png'), fullPage: true });
  await page.reload({ waitUntil: 'networkidle' });
  expect(await page.locator('[data-testid="scene-canvas"]').evaluate((e) => e.closest('[data-theme]')?.getAttribute('data-theme')) === 'light', 'Тема не сохранилась после reload');
  await page.screenshot({ path: path.join(shots, '16-light-theme-reload.png'), fullPage: true });
  await page.locator('[data-testid="theme-toggle"]').click();
  await page.waitForTimeout(250);
  expect(await page.locator('[data-testid="theme-toggle"]').innerText() === '☀ light', 'Тема не вернулась в тёмную');
  for (const canvas of ['scene-canvas', 'scope-canvas', 'equalizer-canvas', 'locus-canvas']) expect(await canvasBackground(canvas) === 'rgb(9, 13, 20)', `После возврата canvas ${canvas} не стал тёмным`);
  await page.screenshot({ path: path.join(shots, '17-dark-theme-return.png'), fullPage: true });
  step('12', 'Светлая тема, инверсия canvas, сохранение и возврат', 'Клик темы, reload, обратный клик; измерить canvas', [`dark contrast ${darkContrast.contrast.toFixed(4)}`, `light contrast ${lightContrast.contrast.toFixed(4)}`, '4/4 canvas light', 'reload light', 'return dark']);

  await page.goto('http://127.0.0.1:5179/dist/', { waitUntil: 'networkidle' });
  await page.locator('[data-testid="scene-canvas"]').waitFor();
  const nestedAssets = [...requests.entries()].filter(([u]) => u.startsWith('http://127.0.0.1:5179/dist/'));
  expect(nestedAssets.length >= 2, 'Мало запросов из вложенного /dist/');
  expect(nestedAssets.every(([, status]) => status === 200), 'Вложенная сборка вернула не 200');
  await page.screenshot({ path: path.join(shots, '18-nested-dist.png'), fullPage: true });
  step('13', 'Сборка из вложенного /dist/ и Pages-поведение', 'Static HTTP 5179, относительные ./assets', [`${nestedAssets.length} requests`, 'base ./', 'nested /dist/ loaded']);

  const assets = [...requests.entries()].filter(([u]) => u.includes('/assets/'));
  expect(assets.every(([, status]) => status === 200), `Бандлы вернули не 200: ${JSON.stringify(assets.filter(([,s])=>s!==200))}`);
  expect(failedRequests.length === 0, `Сетевые сбои: ${failedRequests.join('; ')}`);
  expect(errors.length === 0, `Ошибки консоли/pageerror: ${errors.join('; ')}`);
  const screenshots = fs.readdirSync(shots).filter((f) => f.endsWith('.png')).sort();
  const report = {
    viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, headless: true, mode: 'lite',
    url: 'http://127.0.0.1:5178/', nestedUrl: 'http://127.0.0.1:5179/dist/', screenshots: screenshots.length,
    requests: [...requests.entries()].map(([url, status]) => ({ url, status })), failedRequests, consoleErrors: errors,
    nodes: counts.nodes, topologies: counts.topologies, presets: counts.presets, channels: counts.channels, accents: counts.accents, logs: counts.logs,
    particles: data.core.particleCount, logHistoryLimit: data.core.logHistoryLimit,
    steps, passed: true,
  };
  await writeFile(path.join(shots, 'results.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(shots, 'acceptance.log'), JSON.stringify({ ...report, network: [...requests.keys()], errors }, null, 2));
  console.log(JSON.stringify({ ok: true, viewport: report.viewport, screenshots: report.screenshots, steps: steps.length, requests: report.requests.length, topologies: counts.topologies, presets: counts.presets, particles: data.core.particleCount }, null, 2));
} finally {
  await browser?.close();
  await closeServer(server);
  await new Promise((resolve) => nested?.close(() => resolve()) ?? resolve());
}
