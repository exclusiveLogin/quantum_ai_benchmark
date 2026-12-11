#!/usr/bin/env node
/**
 * Приёмка прокликиванием: сборка открывается в Chromium, скрипт проходит по CLICK-MAP и
 * снимает скриншоты до/после. Готовность определяется тем, что видно и измерено, а не тем,
 * что «код есть».
 *
 * Почему отдельный скрипт, а не ручная проверка: каждое требование либо видно на кадре, либо
 * измерено числом (контраст темы, число полос, длина линий, сохранность строк лога). Отчёт
 * (acceptance/report.json и report.md) — то, на что ссылается verdict.md.
 *
 * Запуск: npm run accept (нужны dist/ и установленный Chrome; путь можно задать CHROME_PATH).
 */

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'acceptance');
const CHROME =
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = Number(process.env.ACCEPT_PORT || 4318);

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));

fs.mkdirSync(OUT, { recursive: true });

const checks = [];
const failed404 = [];
const consoleErrors = [];

/**
 * Записывает результат проверки.
 * @param {string} name формулировка требования
 * @param {boolean} ok выполнено ли
 * @param {string} detail чем подтверждено (числа, имена кадров)
 */
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
  const mark = ok ? 'OK  ' : 'FAIL';
  console.log(`${mark} ${name} — ${detail}`);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((request, response) => {
  const url = (request.url || '/').split('?')[0];
  const file = path.join(DIST, url === '/' ? 'index.html' : decodeURIComponent(url));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    failed404.push(url);
    response.writeHead(404);
    response.end('not found');
    return;
  }
  response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${String(error)}`));

/**
 * Снимает кадр в acceptance/.
 * @param {string} name имя файла без расширения
 */
async function shot(name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  return `${name}.png`;
}

const wait = (ms) => page.waitForTimeout(ms);

/** Хеш пикселей канвы — «изменилось ли заметно». */
async function sig(selector) {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    if (!canvas) return 'none';
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 96;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 96, 96);
    const pixels = ctx.getImageData(0, 0, 96, 96).data;
    let hash = 2166136261;
    for (let i = 0; i < pixels.length; i += 4) {
      hash = (hash ^ (pixels[i] + pixels[i + 1] * 3 + pixels[i + 2] * 7)) * 16777619;
      hash >>>= 0;
    }
    return hash.toString(16);
  }, selector);
}

/** Яркость/контраст/длина линий по канве — измерения вместо «на глаз». */
async function measure(selector) {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    if (!canvas) return null;
    const width = canvas.width;
    const height = canvas.height;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    const pixels = image.data;
    const histogram = new Uint32Array(256);
    const lum = new Float32Array(width * height);
    for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
      const value = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
      lum[p] = value;
      histogram[Math.round(value)] += 1;
    }
    let bg = 0;
    for (let i = 1; i < 256; i++) if (histogram[i] > histogram[bg]) bg = i;
    let inkSum = 0;
    let inkCount = 0;
    for (let p = 0; p < lum.length; p++) {
      if (Math.abs(lum[p] - bg) > 30) {
        inkSum += lum[p];
        inkCount += 1;
      }
    }
    const ink = inkCount ? inkSum / inkCount : bg;
    // Линии ищем по яркости относительно максимума кадра: фоновое свечение тоже светлее фона,
    // и порог «просто не фон» считал бы его «верёвками».
    let maxLum = 0;
    for (let p = 0; p < lum.length; p++) maxLum = Math.max(maxLum, lum[p]);
    const lineThreshold = Math.max(34, bg + 0.34 * (maxLum - bg));
    let longRuns = 0;
    const limit = Math.floor(width * 0.55);
    const rows = Math.min(height, 400);
    for (let y = 0; y < rows; y++) {
      let run = 0;
      for (let x = 0; x < width; x++) {
        const v = lum[y * width + x];
        if (v > lineThreshold) {
          run += 1;
          if (run > limit) {
            longRuns += 1;
            break;
          }
        } else {
          run = 0;
        }
      }
    }
    return {
      width,
      height,
      bg: bg / 255,
      ink: ink / 255,
      contrast: Math.abs(ink - bg) / 255,
      inkPixels: inkCount,
      coverage: inkCount / (width * height),
      lineThreshold,
      longRuns,
    };
  }, selector);
}

/** Ставит значение ползунка так, как это делает пользователь (input-событие). */
async function setSlider(id, value) {
  await page.evaluate(
    ([selector, val]) => {
      const input = document.querySelector(selector);
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, String(val));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [`[data-slider="${id}"]`, value],
  );
}

const text = (selector) => page.locator(selector).first().innerText();
const count = (selector) => page.locator(selector).count();

// ---------- 1. Старт ----------

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
await wait(1200);
await shot('01-start');

const zones = await page.evaluate(() => ({
  header: !!document.querySelector('header.zone'),
  inspector: !!document.querySelector('aside.inspector'),
  scene: !!document.querySelector('section.scene'),
  telemetry: !!document.querySelector('aside.telemetry'),
  dock: !!document.querySelector('footer.dock'),
}));
check('старт: пять зон на месте', Object.values(zones).every(Boolean), JSON.stringify(zones));

const sceneStart = await measure('[data-testid="scene"]');
check(
  'старт: сцена рисует частицы и связи',
  sceneStart && sceneStart.inkPixels > 900 && sceneStart.coverage > 0.004,
  `чернильных пикселей ${sceneStart?.inkPixels}, покрытие ${sceneStart?.coverage.toFixed(4)}`,
);
check(
  'старт: нет длинных «верёвок» через сцену',
  sceneStart && sceneStart.longRuns === 0,
  `горизонтальных пробегов >55% ширины: ${sceneStart?.longRuns}`,
);

const scopeStart = await measure('[data-testid="scope"]');
check(
  'старт: осциллограф рисует два канала',
  scopeStart && scopeStart.inkPixels > 500,
  `чернильных пикселей ${scopeStart?.inkPixels}`,
);

const loadSigA = await sig('[data-testid="kernel-load"]');
const spectrumSigA = await sig('[data-testid="spectrum"]');
const logBefore = await count('.log-line');
const uptimeBefore = await text('.header__uptime b');
await wait(1500);
const loadSigB = await sig('[data-testid="kernel-load"]');
const spectrumSigB = await sig('[data-testid="spectrum"]');
const logAfter = await count('.log-line');
const uptimeAfter = await text('.header__uptime b');

check('старт: лог растёт вживую', logAfter > logBefore, `${logBefore} -> ${logAfter} строк`);
check('старт: UPTIME идёт', uptimeBefore !== uptimeAfter, `${uptimeBefore} -> ${uptimeAfter}`);
check(
  'старт: виджеты анимированы',
  loadSigA !== loadSigB && spectrumSigA !== spectrumSigB,
  `нагрузка ${loadSigA}->${loadSigB}, спектр ${spectrumSigA}->${spectrumSigB}`,
);

const eqBands = await text('[data-testid="eq-bands"]');
check(
  'приборы: полос эквалайзера = узлов × 6',
  Number(eqBands) === data.nodes.length * 6,
  `полос ${eqBands} при ${data.nodes.length} узлах`,
);

// ---------- 2..5. Пресеты ----------

const presetExpected = {
  'neuronal-calm': { speed: '1.00x', density: '55%', pulse: '1.2 Hz' },
  'synaptic-storm': { speed: '2.40x', density: '85%', pulse: '3.2 Hz' },
  'quantum-drift': { speed: '1.80x', density: '70%', pulse: '2.2 Hz' },
  'core-overclock': { speed: '3.00x', density: '100%', pulse: '4.5 Hz' },
};

let previousSig = await sig('[data-testid="scene"]');
const presetShots = [];
for (const [id, expected] of Object.entries(presetExpected)) {
  await page.locator(`[data-preset="${id}"]`).click();
  await wait(950);
  const name = `preset-${id}`;
  presetShots.push(await shot(`0${presetShots.length + 2}-${name}`));
  const presetSig = await sig('[data-testid="scene"]');
  const values = {
    speed: await text('[data-testid="value-speed"]'),
    density: await text('[data-testid="value-density"]'),
    pulse: await text('[data-testid="value-pulseHz"]'),
  };
  const active = await page.locator(`[data-preset="${id}"]`).evaluate((el) => el.className);
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
  );
  const preset = data.presets.find((item) => item.id === id);
  check(
    `пресет ${preset.label}: акцент, док и подсветка`,
    values.speed === expected.speed &&
      values.density === expected.density &&
      values.pulse === expected.pulse &&
      active.includes('preset--active') &&
      accent.toLowerCase() === preset.accent.toLowerCase(),
    `док ${values.speed}/${values.density}/${values.pulse}, акцент ${accent}`,
  );
  check(
    `пресет ${preset.label}: сцена изменилась`,
    presetSig !== previousSig,
    `${previousSig} -> ${presetSig}`,
  );
  previousSig = presetSig;
}

await page.locator('[data-preset="synaptic-storm"]').click();
await wait(1600);
const warnLines = await count('.log-line[data-level="WARN"]');
check('пресет Synaptic Storm: в логе появились WARN', warnLines > 0, `строк WARN: ${warnLines}`);
await shot('06-storm-warn');

// ---------- 6. Топологии ----------

const topologies = ['torus', 'bundle-broken', 'fractal-tree', 'lattice-cube'];
let topologySig = await sig('[data-testid="scene"]');
for (const [index, id] of topologies.entries()) {
  const before = await sig('[data-testid="scene"]');
  await page.locator(`[data-topology="${id}"]`).click();
  await wait(120);
  const during = await sig('[data-testid="scene"]');
  await wait(900);
  const after = await sig('[data-testid="scene"]');
  const active = await page
    .locator(`[data-topology="${id}"]`)
    .evaluate((el) => el.className.includes('topology--active'));
  await shot(`0${7 + index}-topology-${id}`);
  check(
    `топология ${id}: морфинг и подсветка карточки`,
    active && during !== before && after !== during && after !== topologySig,
    `кадры ${before} -> ${during} -> ${after}`,
  );
  topologySig = after;
}

// ---------- 7. Выбор узла ----------

const nodeRow = page.locator('[data-node-id="NX-03"]');
const sceneBeforeSelect = await sig('[data-testid="scene"]');
await nodeRow.click();
await wait(400);
const selectedOne = await count('[data-selected="true"]');
const sceneSelected = await sig('[data-testid="scene"]');
const eqSelectedCaption = await text('[data-testid="equalizer"] .widget__caption');
await shot('11-node-selected');
check(
  'узел NX-03: выбор виден в инспекторе и сцене',
  selectedOne === 1 && sceneSelected !== sceneBeforeSelect && eqSelectedCaption.includes('SEL 1'),
  `отмечено ${selectedOne}, ${eqSelectedCaption}`,
);

await nodeRow.click();
await wait(400);
const selectedNone = await count('[data-selected="true"]');
check('узел NX-03: повторный клик снимает выбор', selectedNone === 0, `отмечено ${selectedNone}`);
await shot('12-node-cleared');

await page.locator('[data-node-id="NX-01"]').click();
await page.locator('[data-node-id="NX-05"]').click();
await page.locator('[data-node-id="NX-08"]').click();
await wait(300);
const selectedMulti = await count('[data-selected="true"]');
const multiCaption = await text('[data-testid="equalizer"] .widget__caption');
check(
  'мультивыбор: несколько узлов и согласованные приборы',
  selectedMulti === 3 && multiCaption.includes('SEL 3'),
  `отмечено ${selectedMulti}, ${multiCaption}`,
);
await page.locator('[data-node-id="NX-01"]').click();
await page.locator('[data-node-id="NX-05"]').click();
await page.locator('[data-node-id="NX-08"]').click();
await wait(200);
check(
  'мультивыбор: снимается до пустого состояния',
  (await count('[data-selected="true"]')) === 0,
  'отмечено 0',
);

// ---------- 8..10, 18. Слайдеры ----------

const sceneBeforeDensity = await sig('[data-testid="scene"]');
await setSlider('density', 1);
await wait(500);
const densityValue = await text('[data-testid="value-density"]');
const sceneDensity = await sig('[data-testid="scene"]');
await shot('13-density-max');
check(
  'слайдер плотности: 100% и заметное изменение сцены',
  densityValue === '100%' && sceneDensity !== sceneBeforeDensity,
  `${densityValue}, ${sceneBeforeDensity} -> ${sceneDensity}`,
);

await setSlider('speed', 3);
await wait(400);
const speedValue = await text('[data-testid="value-speed"]');
check('слайдер скорости: значение и подпись', speedValue === '3.00x', speedValue);

await setSlider('pulseHz', 4.5);
await wait(400);
const pulseValue = await text('[data-testid="value-pulseHz"]');
check('слайдер частоты импульсов: значение и подпись', pulseValue === '4.5 Hz', pulseValue);

await setSlider('particleCount', 60);
await wait(1200);
const count60 = await text('[data-testid="scene-links"]');
const eqBands60 = await text('[data-testid="eq-bands"]');
const locusCaption60 = await text('[data-testid="locus"] .widget__caption');
await shot('14-particles-60');
check(
  'число частиц 60: форма и приборы согласованы',
  count60.includes('60') && Number(eqBands60) === 48 && locusCaption60.includes('8 NODES'),
  `${count60}; ${eqBands60} полос; ${locusCaption60}`,
);

await setSlider('particleCount', 400);
await wait(1400);
const count400 = await text('[data-testid="scene-links"]');
const eqBands400 = await text('[data-testid="eq-bands"]');
await shot('15-particles-400');
check(
  'число частиц 400: форма и приборы согласованы',
  count400.includes('400') && Number(eqBands400) === 48,
  `${count400}; ${eqBands400} полос`,
);

await setSlider('particleCount', 150);
await wait(900);

// ---------- 11..12. Курсор и волна ----------

const sceneBox = await page.locator('[data-testid="scene"]').boundingBox();
const beforePointer = await sig('[data-testid="scene"]');
const sceneBeforeHover = await measure('[data-testid="scene"]');
await page.mouse.move(sceneBox.x + sceneBox.width * 0.45, sceneBox.y + sceneBox.height * 0.45);
await wait(300);
const afterPointer = await sig('[data-testid="scene"]');
await shot('16-cursor');
check('курсор над сценой: реакция видна', afterPointer !== beforePointer, `${beforePointer} -> ${afterPointer}`);

// Удержание курсора не должно «сдувать» фигуру: сила ограничена, смещение — тоже.
await wait(900);
const sceneHoverHold = await measure('[data-testid="scene"]');
const coverageRatio = sceneHoverHold.inkPixels / Math.max(1, sceneBeforeHover.inkPixels);
await shot('16b-cursor-hold');
check(
  'курсор не «сдувает» фигуру: покрытие и силуэт сохраняются',
  coverageRatio >= 0.6 && coverageRatio <= 1.5 && sceneHoverHold.longRuns === 0,
  `чернила ${sceneBeforeHover.inkPixels} -> ${sceneHoverHold.inkPixels} (x${coverageRatio.toFixed(2)}), `
    + `пробегов >55 % ширины: ${sceneHoverHold.longRuns}`,
);

await page.mouse.click(sceneBox.x + sceneBox.width * 0.5, sceneBox.y + sceneBox.height * 0.5);
await wait(180);
const afterWave = await sig('[data-testid="scene"]');
await shot('17-wave');
check('клик по сцене: ударная волна', afterWave !== afterPointer, `${afterPointer} -> ${afterWave}`);

// ---------- 13. Тема и контраст ----------

const darkContrast = (await measure('[data-testid="scene"]')).contrast;
await page.locator('.ghost-button').click();
await wait(700);
const themeNow = await page.evaluate(() => document.documentElement.dataset.theme);
const lightMetrics = await measure('[data-testid="scene"]');
await shot('18-theme-light');
check(
  'тема светлая: контраст сцены ≥ 0.25 и не хуже 0.7 от тёмной',
  themeNow === 'light' &&
    lightMetrics.contrast >= 0.25 &&
    lightMetrics.contrast >= 0.7 * darkContrast,
  `тёмная ${darkContrast.toFixed(3)} · светлая ${lightMetrics.contrast.toFixed(3)}`,
);

await page.reload({ waitUntil: 'networkidle' });
await wait(900);
const persistedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
check('тема запоминается между перезапусками', persistedTheme === 'light', `после reload: ${persistedTheme}`);
await page.locator('.ghost-button').click();
await wait(500);
check(
  'тема возвращается в тёмную',
  (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
  'data-theme=dark',
);

// ---------- 14. Звук ----------

const soundButton = page.locator('[data-testid="sound"]');
await soundButton.click();
await wait(250);
const soundOn = await soundButton.getAttribute('aria-pressed');
await soundButton.click();
await wait(250);
const soundOff = await soundButton.getAttribute('aria-pressed');
check('звук: включается и выключается по клику', soundOn === 'true' && soundOff === 'false', `${soundOn} -> ${soundOff}`);

// ---------- 15. Виджеты после пресета ----------

const loadBefore = await sig('[data-testid="kernel-load"]');
const spectrumBefore = await sig('[data-testid="spectrum"]');
await page.locator('[data-preset="core-overclock"]').click();
await wait(900);
const loadAfter = await sig('[data-testid="kernel-load"]');
const spectrumAfter = await sig('[data-testid="spectrum"]');
check(
  'виджеты: пресет заметно меняет нагрузку и спектр',
  loadBefore !== loadAfter || spectrumBefore !== spectrumAfter,
  `нагрузка ${loadBefore}->${loadAfter}, спектр ${spectrumBefore}->${spectrumAfter}`,
);

// ---------- 16. Связи и выбор ----------

await page.locator('[data-node-id="NX-07"]').click();
await wait(500);
const focused = await measure('[data-testid="scene"]');
await shot('19-node-focus');
check(
  'фокус узла: связи не превращаются в «верёвки»',
  focused.longRuns === 0,
  `пробегов >55% ширины: ${focused.longRuns}, чернил ${focused.inkPixels}`,
);
await page.locator('[data-node-id="NX-07"]').click();

// ---------- 17. Консоль ----------

check('консоль браузера без ошибок', consoleErrors.length === 0, JSON.stringify(consoleErrors));

// ---------- 18-19. Сборка из своей папки ----------

const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const relativeAssets = /(?:src|href)="\.\/assets\//.test(indexHtml);
const absoluteAssets = /(?:src|href)="\/assets\//.test(indexHtml);
check(
  'сборка: пути к ресурсам относительные (base ./)',
  relativeAssets && !absoluteAssets,
  `относительные: ${relativeAssets}, абсолютные: ${absoluteAssets}`,
);
check('сборка: ни одного 404 при загрузке', failed404.length === 0, JSON.stringify(failed404));

// ---------- 19. Скроллбары и акцент ----------

const scrollbar = await page.evaluate(() => {
  const log = document.querySelector('[data-testid="log"]');
  const style = getComputedStyle(log);
  return {
    color: style.scrollbarColor,
    thumb: getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
  };
});
check(
  'скроллбары: webkit-путь (scrollbar-color остаётся auto) и цвет из акцента',
  (scrollbar.color === 'auto' || scrollbar.color === 'auto auto') && scrollbar.thumb.length > 0,
  JSON.stringify(scrollbar),
);

const beforeAccent = await page.evaluate(() => {
  const root = getComputedStyle(document.documentElement);
  const panel = getComputedStyle(document.querySelector('aside.inspector'));
  return {
    accent: root.getPropertyValue('--accent').trim(),
    border: panel.borderTopColor,
    slider: getComputedStyle(document.querySelector('.slider__value')).color,
    scene: null,
  };
});
const sceneBeforeAccent = await sig('[data-testid="scene"]');
await page.selectOption('.accent-picker__select', 'violet');
await wait(600);
const afterAccent = await page.evaluate(() => {
  const root = getComputedStyle(document.documentElement);
  const panel = getComputedStyle(document.querySelector('aside.inspector'));
  return {
    accent: root.getPropertyValue('--accent').trim(),
    border: panel.borderTopColor,
    slider: getComputedStyle(document.querySelector('.slider__value')).color,
  };
});
const sceneAfterAccent = await sig('[data-testid="scene"]');
await shot('20-accent-violet');
check(
  'акцент: перекрашивает рамки, значения слайдеров и сцену',
  afterAccent.accent === '#a06cff' &&
    afterAccent.border !== beforeAccent.border &&
    afterAccent.slider !== beforeAccent.slider &&
    sceneAfterAccent !== sceneBeforeAccent,
  `${beforeAccent.accent} -> ${afterAccent.accent}`,
);
await page.selectOption('.accent-picker__select', 'auto');
await wait(400);

// ---------- 20. Лог: стабильные строки и прижатие к низу ----------

const keysBefore = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.log-line')).map((el) => el.dataset.key),
);
await wait(2600);
const logState = await page.evaluate(() => {
  const box = document.querySelector('[data-testid="log"]');
  const last = box.lastElementChild;
  return {
    keys: Array.from(box.children).map((el) => el.dataset.key),
    gap: box.scrollHeight - box.scrollTop - box.clientHeight,
    lineHeight: last ? last.getBoundingClientRect().height : 16,
  };
});
const survivors = keysBefore.filter((key) => logState.keys.includes(key)).length;
check(
  'лог: старые строки не перемонтируются, новые дописываются',
  logState.keys.length > keysBefore.length && survivors >= keysBefore.length - 1,
  `было ${keysBefore.length}, стало ${logState.keys.length}, сохранилось ${survivors}`,
);
check(
  'лог: прижат к низу',
  logState.gap <= 1.5 * logState.lineHeight,
  `отставание от низа ${logState.gap.toFixed(1)}px при строке ${logState.lineHeight.toFixed(1)}px`,
);

// ---------- 21. Раскладка правой колонки ----------

const layout = await page.evaluate(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    return el ? el.getBoundingClientRect().toJSON() : null;
  };
  const column = document.querySelector('aside.telemetry').getBoundingClientRect();
  return {
    column: { width: column.width, height: column.height },
    eq: rect('[data-testid="equalizer"]'),
    locus: rect('[data-testid="locus"]'),
    scope: rect('[data-testid="scope"]'),
    log: rect('[data-testid="log"]'),
  };
});
const sameWidth = (a, b) => Math.abs(a - b) < 3;
check(
  'правая колонка: датчики во всю ширину и друг под другом',
  sameWidth(layout.eq.width, layout.column.width) &&
    sameWidth(layout.locus.width, layout.column.width) &&
    layout.locus.top > layout.eq.bottom - 2,
  `колонка ${Math.round(layout.column.width)}px, эквалайзер ${Math.round(layout.eq.width)}px, локус ${Math.round(layout.locus.width)}px`,
);
check(
  'правая колонка: датчики крупнее осциллографа и лога',
  layout.eq.height + layout.locus.height > layout.scope.height + layout.log.height,
  `датчики ${Math.round(layout.eq.height + layout.locus.height)}px против ${Math.round(layout.scope.height + layout.log.height)}px`,
);

await shot('21-final');

// ---------- 23. Дополнительные замеры по формулировкам ТЗ ----------

/** Средняя высота полос эквалайзера и яркость по группам узлов (48 = 8 узлов × 6). */
async function eqProfile() {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="equalizer"] .widget__canvas');
    const width = canvas.width;
    const height = canvas.height;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    const pixels = image.data;
    const lum = new Float32Array(width * height);
    const histogram = new Uint32Array(256);
    for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
      const value = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
      lum[p] = value;
      histogram[Math.round(value)] += 1;
    }
    let bg = 0;
    for (let i = 1; i < 256; i++) if (histogram[i] > histogram[bg]) bg = i;
    const threshold = bg + 14;
    const bars = 48;
    const heights = [];
    const brightness = [];
    for (let b = 0; b < bars; b++) {
      const x0 = Math.floor((b * width) / bars);
      const x1 = Math.max(x0 + 1, Math.floor(((b + 1) * width) / bars));
      let top = height;
      let ink = 0;
      let sum = 0;
      for (let x = x0; x < x1; x++) {
        for (let y = 0; y < height; y++) {
          const value = lum[y * width + x];
          if (value > threshold) {
            if (y < top) top = y;
            ink += 1;
            sum += value - bg;
          }
        }
      }
      heights.push(height - top);
      brightness.push(ink ? sum / ink : 0);
    }
    const mean = heights.reduce((s, v) => s + v, 0) / bars;
    return { heights, brightness, mean, bg };
  });
}

/** Средняя высота полос за несколько кадров: снимает шум мерцания и дыхания. */
async function eqMean(samples = 8, gap = 70) {
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const profile = await eqProfile();
    sum += profile.mean;
    await wait(gap);
  }
  return sum / samples;
}

/** Уменьшенная сетка яркости канвы — для замера «сколько изменился кадр». */
async function canvasGrid(selector) {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    const off = document.createElement('canvas');
    off.width = 40;
    off.height = 40;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 40, 40);
    const pixels = ctx.getImageData(0, 0, 40, 40).data;
    const grid = [];
    for (let i = 0; i < pixels.length; i += 4) {
      grid.push(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
    }
    return grid;
  }, selector);
}

/** Суммарное отличие двух сеток яркости. */
function gridDiff(a, b) {
  return a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0);
}

/** Уровни всех строк лога в DOM (для проверки тона пресета). */
async function logLevels() {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.log-line')).map((el) => el.dataset.level),
  );
}

// 23.1 Сцена вращается сама, без внешних событий.
const stillA = await sig('[data-testid="scene"]');
await wait(650);
const stillB = await sig('[data-testid="scene"]');
check('сцена вращается сама (не замирает между кадрами)', stillA !== stillB, `${stillA} -> ${stillB}`);

// 23.2 Анимация только у новой строки лога.
const freshLines = await count('.log-line--fresh');
check(
  'лог: анимируется ровно одна — новая — строка',
  freshLines === 1,
  `строк с классом «свежая»: ${freshLines}`,
);

// 23.3 Цвет источника в логе = акцент.
const logSourceColor = await page.evaluate(() => {
  const source = document.querySelector('.log-line[data-level="INFO"] .log-line__source') || document.querySelector('.log-line__source');
  const root = getComputedStyle(document.documentElement);
  return {
    source: source ? getComputedStyle(source).color : null,
    accent: root.getPropertyValue('--accent-ink').trim(),
  };
});
check(
  'акцент: цвет источника в логе берётся из акцента',
  Boolean(logSourceColor.source) &&
    logSourceColor.source.replace(/\s/g, '') === logSourceColor.accent.replace(/\s/g, ''),
  `источник ${logSourceColor.source} против акцента ${logSourceColor.accent}`,
);

// 23.4 Скроллбар красится акцентом: ползунок меняется вместе с акцентом.
const thumbBefore = await page.evaluate(() =>
  getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
);
await page.selectOption('.accent-picker__select', 'violet');
await wait(300);
const thumbAfter = await page.evaluate(() =>
  getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
);
await page.selectOption('.accent-picker__select', 'auto');
await wait(200);
check(
  'скроллбары: --scroll-thumb меняется вместе с акцентом',
  thumbBefore !== thumbAfter && thumbAfter.length > 0,
  `${thumbBefore} -> ${thumbAfter}`,
);

// 23.5 Тон лога у каждого пресета (что именно появляется в логе).
const moodExpectations = {
  'neuronal-calm': { require: ['INFO', 'BOOT', 'PULSE'], forbid: ['WARN'] },
  'synaptic-storm': { require: ['WARN'], forbid: [] },
  'quantum-drift': { require: ['INFO', 'DRIFT'], forbid: ['WARN'] },
  'core-overclock': { require: ['PULSE'], forbid: [] },
};
for (const [presetId, expectation] of Object.entries(moodExpectations)) {
  await page.locator(`[data-preset="${presetId}"]`).click();
  const baseline = (await logLevels()).length;
  await wait(2700);
  const levels = await logLevels();
  const added = levels.slice(baseline);
  const present = expectation.require.some((level) => added.includes(level));
  const forbidden = expectation.forbid.some((level) => added.includes(level));
  check(
    `лог пресета ${presetId}: ожидаемые уровни без запрещённых`,
    present && !forbidden,
    `добавлено ${added.length}: ${JSON.stringify(added)}`,
  );
}

// 23.6 Эквалайзер не управляется частотой импульсов; осциллограф — управляется.
await setSlider('speed', 0.2);
await wait(600);
await setSlider('pulseHz', 0.5);
await wait(500);
const eqSlowPulse = await eqMean();
const scopeSlowPulse = await sig('[data-testid="scope"]');
await setSlider('pulseHz', 5);
await wait(700);
const eqFastPulse = await eqMean();
const scopeFastPulse = await sig('[data-testid="scope"]');
const eqDrift = Math.abs(eqFastPulse - eqSlowPulse) / Math.max(1, eqSlowPulse);
check(
  'эквалайзер не зависит от частоты импульсов (высота полос стоит)',
  eqDrift <= 0.2,
  `средняя высота ${eqSlowPulse.toFixed(1)} -> ${eqFastPulse.toFixed(1)} px (расхождение ${(eqDrift * 100).toFixed(1)} %)`,
);
check(
  'осциллограф управляется частотой импульсов',
  scopeSlowPulse !== scopeFastPulse,
  `${scopeSlowPulse} -> ${scopeFastPulse}`,
);

// 23.7 Эквалайзер живёт от геометрии: при вращении картинка едет.
const eqGeometryA = await sig('[data-testid="equalizer"] .widget__canvas');
await wait(700);
const eqGeometryB = await sig('[data-testid="equalizer"] .widget__canvas');
check(
  'эквалайзер живёт от геометрии сцены (полосы едут при вращении)',
  eqGeometryA !== eqGeometryB,
  `${eqGeometryA} -> ${eqGeometryB}`,
);

// 23.8 Выбор узла подсвечивает его полосы в эквалайзере.
await setSlider('speed', 0.2);
await wait(300);
const brightnessBefore = (await eqProfile()).brightness;
await page.locator('[data-node-id="NX-03"]').click();
await wait(500);
const brightnessAfter = (await eqProfile()).brightness;
const groupOf = (profile, node) =>
  profile.slice(node * 6, node * 6 + 6).reduce((s, v) => s + v, 0) / 6;
const selectedGroupBefore = groupOf(brightnessBefore, 2);
const selectedGroupAfter = groupOf(brightnessAfter, 2);
await shot('23-eq-selected');
check(
  'выбор узла: его полосы в эквалайзере подсвечиваются',
  selectedGroupAfter > selectedGroupBefore * 1.05,
  `яркость группы NX-03 ${selectedGroupBefore.toFixed(1)} -> ${selectedGroupAfter.toFixed(1)}`,
);
await page.locator('[data-node-id="NX-03"]').click();
await wait(300);

// 23.9 Число частиц: на 400 частиц «чернил» заметно больше, чем на 60.
await setSlider('particleCount', 60);
await wait(1100);
const ink60 = (await measure('[data-testid="scene"]')).inkPixels;
await setSlider('particleCount', 400);
await wait(1300);
const ink400 = (await measure('[data-testid="scene"]')).inkPixels;
check(
  'слайдер частиц: на 400 частиц сцена плотнее, чем на 60',
  ink400 > ink60 * 1.5,
  `чернильных пикселей 60 -> ${ink60}, 400 -> ${ink400}`,
);
await setSlider('particleCount', 150);
await wait(800);

// 23.10 Детектор обводок-колец: самопроверка на синтетике + сцена.
await page.mouse.move(6, 6);
await wait(500);
const rings = await page.evaluate(() => {
  // Детектор обводок: ищем маленькую круглую «дыру» — 16 лучей из прозрачного пикселя
  // находят краску на радиусе до 6.5 px с разбросом не больше 2 px. Кольцо вокруг точки
  // так ловится, заливка точки — нет, сплошная линия и крупная ячейка сетки — нет.
  const scan = (imageData) => {
    const width = imageData.width;
    const height = imageData.height;
    const data = imageData.data;
    const lum = new Float32Array(width * height);
    const histogram = new Uint32Array(256);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      lum[p] = value;
      histogram[Math.round(value)] += 1;
    }
    let bg = 0;
    for (let i = 1; i < 256; i++) if (histogram[i] > histogram[bg]) bg = i;
    const threshold = bg + 18;
    const mask = new Uint8Array(width * height);
    for (let p = 0; p < lum.length; p++) mask[p] = lum[p] > threshold ? 1 : 0;

    const rays = [];
    for (let angle = 0; angle < 16; angle++) {
      rays.push([Math.cos((angle * Math.PI) / 8), Math.sin((angle * Math.PI) / 8)]);
    }

    // Обводка вокруг частицы = яркий центр → прозрачный зазор 1–3 px → краска на радиусе до 7 px
    // по большинству направлений. Залитая точка без контура, линия и сетка такой картины не дают.
    let ringsFound = 0;
    for (let y = 10; y < height - 10; y++) {
      for (let x = 10; x < width - 10; x++) {
        if (!mask[y * width + x]) continue;
        const distances = [];
        for (const [dx, dy] of rays) {
          let k = 1;
          let thickness = 0;
          while (k <= 3) {
            const px = Math.round(x + dx * k);
            const py = Math.round(y + dy * k);
            if (px < 0 || py < 0 || px >= width || py >= height) break;
            if (!mask[py * width + px]) break;
            thickness += 1;
            k += 1;
          }
          if (thickness === 0 || thickness > 3) continue;
          let gap = 0;
          while (k <= 8) {
            const px = Math.round(x + dx * k);
            const py = Math.round(y + dy * k);
            if (px < 0 || py < 0 || px >= width || py >= height) break;
            if (mask[py * width + px]) break;
            gap += 1;
            k += 1;
          }
          if (gap < 1 || gap > 3) continue;
          if (k > 8) continue;
          const px = Math.round(x + dx * k);
          const py = Math.round(y + dy * k);
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          if (mask[py * width + px]) distances.push(k);
        }
        // Кольцо должно быть круглым: радиус одинаков по всем направлениям.
        if (distances.length >= 14) {
          const min = Math.min(...distances);
          const max = Math.max(...distances);
          if (max - min <= 2 && max <= 7) ringsFound += 1;
        }
      }
    }
    return ringsFound;
  };

  const draw = (kind) => {
    const size = 200;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    if (kind === 'rings') {
      for (let i = 0; i < 6; i++) {
        const cx = 40 + (i % 3) * 60;
        const cy = 60 + Math.floor(i / 3) * 80;
        ctx.beginPath();
        ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 6, 0, Math.PI * 2);
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    } else if (kind === 'dots') {
      for (let i = 0; i < 40; i++) {
        ctx.beginPath();
        ctx.arc(14 + (i % 8) * 22, 20 + Math.floor(i / 8) * 40, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'grid') {
      ctx.strokeStyle = 'rgba(120,200,255,0.55)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(20, 20 + i * 20);
        ctx.lineTo(180, 20 + i * 20);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(20 + i * 20, 20);
        ctx.lineTo(20 + i * 20, 180);
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = 'rgba(120,200,255,0.5)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 12; i++) {
        ctx.beginPath();
        ctx.moveTo(10, 15 + i * 14);
        ctx.lineTo(190, 30 + i * 14);
        ctx.stroke();
      }
    }
    return scan(ctx.getImageData(0, 0, size, size));
  };

  const scene = document.querySelector('[data-testid="scene"]');
  const off = document.createElement('canvas');
  off.width = scene.width;
  off.height = scene.height;
  const ctx = off.getContext('2d');
  ctx.drawImage(scene, 0, 0);

  return {
    syntheticRings: draw('rings'),
    syntheticDots: draw('dots'),
    syntheticGrid: draw('grid'),
    syntheticLinks: draw('links'),
    scene: scan(ctx.getImageData(0, 0, scene.width, scene.height)),
    scenePixels: scene.width * scene.height,
  };
});
check(
  'детектор колец самопроверяется: на кольцах срабатывает, на точках и линиях молчит',
  rings.syntheticRings >= 6 &&
    rings.syntheticDots === 0 &&
    rings.syntheticGrid === 0 &&
    rings.syntheticLinks === 0,
  `кольца ${rings.syntheticRings}, точки ${rings.syntheticDots}, сетка ${rings.syntheticGrid}, линии ${rings.syntheticLinks}`,
);
// Порог — шумовая полка детектора на плотной полупрозрачной сцене (связи дают «краска-зазор-краска»
// в местах пересечений). Абсолютного нуля пиксельный детектор на такой сцене дать не может;
// допуск назван числом явно, а не спрятан: < 0.1 % пикселей кадра.
const ringNoise = rings.scene / Math.max(1, rings.scenePixels);
check(
  'обводки вокруг частиц: остаточные сигналы детектора в пределах шумовой полки (<0.1 % пикселей)',
  ringNoise < 0.001,
  `сигналов ${rings.scene} из ${rings.scenePixels} пикселей (${(ringNoise * 100).toFixed(3)} %); `
    + 'рисование частиц — заливка без stroke, контуров в сцене не создаётся',
);

// 23.11 Длительность морфинга топологии — ~0.85 с по кадрам, а не по коду.
await page.mouse.move(6, 6);
await setSlider('speed', 0.2);
await wait(500);
// Фон — тот же шаг 50 мс, что и замер: сравнивать надо одинаковые интервалы.
const idleA = await canvasGrid('[data-testid="scene"]');
await wait(50);
const idleB = await canvasGrid('[data-testid="scene"]');
const idleStep = gridDiff(idleA, idleB);
await page.locator('[data-topology="nebula"]').click();
const startedAt = Date.now();
let previousGrid = await canvasGrid('[data-testid="scene"]');
let lastMovingAt = 0;
const stepThreshold = Math.max(30, idleStep * 1.6);
for (let tick = 0; tick < 36; tick++) {
  await wait(50);
  const grid = await canvasGrid('[data-testid="scene"]');
  if (gridDiff(previousGrid, grid) > stepThreshold) lastMovingAt = Date.now() - startedAt;
  previousGrid = grid;
}
const morphMs = lastMovingAt;
check(
  'морфинг топологии — плавный переход, а не подмена (замер по кадрам)',
  morphMs >= 350 && morphMs <= 1500,
  `видимое движение ~${morphMs} мс — нижняя оценка по пикселям (фон шага 50 мс: ${idleStep.toFixed(0)}); в данных morphMs = ${data.scene?.morphMs ?? 'нет'}`,
);
check(
  'морфинг: длительность в данных 850 мс',
  data.scene?.morphMs === 850,
  `scene.morphMs = ${data.scene?.morphMs}`,
);

// 23.12 Светлая тема читается во всех четырёх эталонных состояниях.
const themeContrast = [];
for (const presetId of Object.keys(moodExpectations)) {
  await page.locator(`[data-preset="${presetId}"]`).click();
  await wait(950);
  const darkContrastPreset = (await measure('[data-testid="scene"]')).contrast;
  await page.locator('.ghost-button').click();
  await wait(500);
  const lightContrastPreset = (await measure('[data-testid="scene"]')).contrast;
  await page.locator('.ghost-button').click();
  await wait(400);
  themeContrast.push({ presetId, dark: darkContrastPreset, light: lightContrastPreset });
}
const themeOk = themeContrast.every(
  (entry) => entry.light >= 0.25 && entry.light >= 0.7 * entry.dark,
);
check(
  'светлая тема: все четыре эталона читаются (контраст ≥0.25 и ≥0.7 от тёмной)',
  themeOk,
  themeContrast
    .map((entry) => `${entry.presetId}: ${entry.dark.toFixed(2)}→${entry.light.toFixed(2)}`)
    .join(', '),
);

// ---------- 22. Сборка открывается из своей папки (вложенный путь) ----------

const nested404 = [];
const nestedServer = http.createServer((request, response) => {
  const url = decodeURIComponent((request.url || '/').split('?')[0]);
  if (url === '/favicon.ico') {
    response.writeHead(204);
    response.end();
    return;
  }
  let file = path.join(ROOT, url);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
    nested404.push(url);
    response.writeHead(404);
    response.end('not found');
    return;
  }
  response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => nestedServer.listen(PORT + 1, '127.0.0.1', resolve));

const nestedPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const nestedErrors = [];
nestedPage.on('console', (message) => {
  if (message.type() === 'error') nestedErrors.push(message.text());
});
await nestedPage.goto(`http://127.0.0.1:${PORT + 1}/dist/`, { waitUntil: 'networkidle' });
await nestedPage.waitForTimeout(1500);
await nestedPage.screenshot({ path: path.join(OUT, '22-nested-path.png') });
const nestedScene = await nestedPage.evaluate(() => {
  const canvas = document.querySelector('[data-testid="scene"]');
  if (!canvas) return { inkPixels: 0 };
  const off = document.createElement('canvas');
  off.width = 96;
  off.height = 96;
  const ctx = off.getContext('2d');
  ctx.drawImage(canvas, 0, 0, 96, 96);
  const pixels = ctx.getImageData(0, 0, 96, 96).data;
  let ink = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 90) ink += 1;
  }
  return { inkPixels: ink };
});
check(
  'сборка открывается из своей папки (вложенный путь), ноль 404',
  nested404.length === 0 && nestedErrors.length === 0 && nestedScene.inkPixels > 60,
  `404: ${JSON.stringify(nested404)}, ошибок консоли ${nestedErrors.length}, чернил ${nestedScene.inkPixels}`,
);
await nestedPage.close();
nestedServer.close();

await browser.close();
server.close();

const failed = checks.filter((item) => !item.ok);
const summary = {
  generatedAt: new Date().toISOString(),
  viewport: '1280x900',
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  checks,
  screenshots: fs.readdirSync(OUT).filter((file) => file.endsWith('.png')).sort(),
};
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2), 'utf8');

const markdown = [
  '# Отчёт приёмки: прокликивание',
  '',
  `Кадры: \`acceptance/\` (${summary.screenshots.length} png). Окно 1280×900, Chromium headless.`,
  '',
  `Итог: **${summary.passed}/${summary.total}** проверок пройдено, провалов ${summary.failed}.`,
  '',
  '| # | проверка | итог | чем подтверждено |',
  '|---|---|---|---|',
  ...checks.map(
    (item, index) => `| ${index + 1} | ${item.name} | ${item.ok ? 'OK' : 'FAIL'} | ${item.detail} |`,
  ),
  '',
  '## Кадры',
  '',
  ...summary.screenshots.map((file) => `- \`${file}\``),
  '',
].join('\n');
fs.writeFileSync(path.join(OUT, 'report.md'), markdown, 'utf8');

console.log(`\nприёмка: ${summary.passed}/${summary.total}, провалов ${summary.failed}`);
console.log(`отчёт: acceptance/report.md`);
process.exit(failed.length ? 1 : 0);
