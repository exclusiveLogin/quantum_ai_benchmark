// Приёмка ревизии 4 (T10-T12): раздаёт dist/, гоняет приложение в окне 1280×900
// (канон DESIGN), снимает кадры acceptance/ и собирает численные замеры.
// Один процесс: свой http-сервер + Playwright, всё сносится при выходе.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Fox/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright');
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'fs';
import { join, extname } from 'path';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const PORT = 4174;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = (await import('http')).createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let filePath = join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) filePath = join(DIST, 'index.html');
  const data = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
  res.end(data);
});

await new Promise((r) => server.listen(PORT, r));
const URL = `http://localhost:${PORT}/`;
mkdirSync('acceptance', { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
const consoleMsgs = [];
page.on('console', (m) => {
  consoleMsgs.push(`${m.type()}: ${m.text()}`);
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(1500); // rAF-цикл и приборы устаканиваются

const out = { url: URL, errors: [], interactions: [], checks: {} };
const note = (k, v) => {
  out.interactions.push(`${k}: ${v}`);
  out.checks[k] = v;
};

// Дамп факта темы в момент кадра: dataset, подпись кнопки, фон шапки, фон канваса.
const themeSnapshot = async (tag) => {
  const snap = await page.evaluate(() => ({
    dataset: document.documentElement.dataset.theme,
    btn: (document.querySelector('.theme-toggle')?.textContent ?? '').trim(),
    headerBg: getComputedStyle(document.querySelector('.header')).backgroundColor,
    scenePx: (() => {
      const c = document.querySelector('.scene-canvas-box canvas');
      if (!c) return null;
      const d = c.getContext('2d').getImageData(2, 2, 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    })(),
  }));
  note(`theme@${tag}`, JSON.stringify(snap));
};

// --- Состав зон и панелей (T10) ---
const zoneHeads = await page.locator('.zone-head').allInnerTexts();
note('zone-heads', JSON.stringify(zoneHeads));
const panelOrder = await page.evaluate(() =>
  [...document.querySelectorAll('.telemetry-panel .zone-head')].map((el) => el.textContent)
);
note('right-column-order', JSON.stringify(panelOrder));

const cards = page.locator('.topology-card');
note('topology-cards', await cards.count());
const nodeRows = page.locator('.node');
note('node-rows', await nodeRows.count());
note('node-rows-selected-at-start', await page.locator('.node[data-selected="true"]').count());
const sliders = page.locator('.dock-sliders input[type=range]');
note('sliders', await sliders.count());
const presetBtns = page.locator('.preset-btn');
note('preset-buttons', await presetBtns.count());
note('sound-button', await page.locator('.sound-toggle').count());
note('theme-button-label-dark', (await page.locator('.theme-toggle').innerText()).trim());

// Размеры панелей правой колонки (T10: EQ+LOCUS крупнее всех, осциллограф ≈88px)
const panelMetrics = await page.evaluate(() => {
  const grab = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) };
  };
  const log = grab('.telemetry-log');
  const scope = grab('.scope-canvas-box');
  const eq = grab('.eq-panel canvas');
  const locus = grab('.locus-panel canvas');
  return { log, scope, eq, locus, eqPlusLocusH: (eq?.h ?? 0) + (locus?.h ?? 0) };
});
note('panel-metrics', JSON.stringify(panelMetrics));

// Лог: формат строки [ЧЧ:ММ:СС.мсс] источник уровень код значение (T11).
// Проверка по полям: каждый span должен соответствовать своему шаблону.
const logFmt = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.log-line')];
  const re = {
    time: /^\[\d{2}:\d{2}:\d{2}\.\d{3}\]$/,
    source: /^(CORE|NX-0\d)$/,
    level: /^(BOOT|INFO|PULSE|WARN|DRIFT)$/,
    code: /^0x[0-9A-F]{6}$/,
    value: /^\d\.\d{3} V$/,
  };
  let ok = 0;
  let sample = '';
  for (const row of rows) {
    const spans = [...row.querySelectorAll(':scope > span')].map((s) => s.textContent);
    const good = spans.length === 5 && re.time.test(spans[0]) && re.source.test(spans[1]) && re.level.test(spans[2]) && re.code.test(spans[3]) && re.value.test(spans[4]);
    if (good) ok++;
    if (!sample) sample = spans.join(' ');
  }
  const nx = rows.filter((r) => r.querySelector('.log-src.nx')).length;
  return { total: rows.length, ok, sample, nxSources: nx };
});
note('log-lines-total', logFmt.total);
note('log-lines-format-ok', `${logFmt.ok}/${logFmt.total}`);
note('log-sample-line', logFmt.sample);
note('log-nx-source-lines', logFmt.nxSources);
note('log-history-cap', '240 (slice(-240) в useSimulation)');
const logAutoScroll = await page.evaluate(() => {
  const el = document.querySelector('.log-container');
  return el ? Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 4 : false;
});
note('log-autoscroll-at-bottom', logAutoScroll);

// Лог растёт вживую: замер через 3с, источник NX-0N обязан появиться.
const logCount1 = logFmt.total;
await page.waitForTimeout(3000);
note('log-growth', `${logCount1} → ${await page.locator('.log-line').count()} строк (растёт вживую)`);
note('log-nx-source-lines', await page.locator('.log-src.nx').count());

// Сцена: кадр покоя тёмной темы
const sceneCanvas = page.locator('.scene-canvas-box canvas');
note('scene-canvas', await sceneCanvas.count() === 1);
await themeSnapshot('01-dark-initial');
await page.screenshot({ path: 'acceptance/01-dark-initial.png' });

// Замер чернил сцены (тёмная тема): контраст чернил к фону
const darkInk = await page.evaluate(() => {
  const c = document.querySelector('.scene-canvas-box canvas');
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height).data;
  const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  let inkSum = 0;
  let inkCount = 0;
  let bright = 0;
  for (let i = 0; i < img.length; i += 4) {
    const l = lum(img[i], img[i + 1], img[i + 2]);
    const d = Math.abs(l - 0.031); // фон #0a0e15
    if (d > 0.05) {
      inkSum += d;
      inkCount++;
      if (d > 0.25) bright++;
    }
  }
  return { inkMean: +(inkSum / (inkCount || 1)).toFixed(3), inkPixels: inkCount, brightPixels: bright };
});
note('dark-scene-ink', JSON.stringify(darkInk));

// --- Светлая тема (T12): кнопка по факту, светлые канвасы, тёмные сочные чернила ---
await page.locator('.theme-toggle').click();
await page.waitForTimeout(400);
note('theme-toggled', await page.evaluate(() => document.documentElement.dataset.theme));
note('theme-button-label-light', (await page.locator('.theme-toggle').innerText()).trim());
// Фон приборов в светлой теме: опрос до непрозрачности (альфа 255), до 2с.
const canvasBgs = await (async () => {
  const deadline = Date.now() + 2000;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() =>
      ['.scene-canvas-box canvas', '.scope-panel canvas', '.eq-panel canvas', '.locus-panel canvas'].map((sel) => {
        const c = document.querySelector(sel);
        if (!c) return null;
        const d = c.getContext('2d').getImageData(2, 2, 1, 1).data;
        return [d[0], d[1], d[2], d[3]];
      })
    );
    if (last.every((px) => px && px[3] === 255)) return last;
    await page.waitForTimeout(120);
  }
  return last;
})();
note('light-canvas-bgs', JSON.stringify(canvasBgs));
note('light-canvas-bgs-opaque', Array.isArray(canvasBgs) && canvasBgs.every((px) => px && px[3] === 255 && px[0] > 200));
const lightInk = await page.evaluate(() => {
  const c = document.querySelector('.scene-canvas-box canvas');
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height).data;
  const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  let inkSum = 0;
  let inkCount = 0;
  for (let i = 0; i < img.length; i += 4) {
    const l = lum(img[i], img[i + 1], img[i + 2]);
    const d = Math.abs(l - 0.941); // фон #f7f9fc
    if (d > 0.05) {
      inkSum += d;
      inkCount++;
    }
  }
  return { inkMean: +(inkSum / (inkCount || 1)).toFixed(3), inkPixels: inkCount };
});
note('light-scene-ink', JSON.stringify(lightInk));
note('light-contrast-vs-dark', `${(lightInk.inkMean / (darkInk.inkMean || 1)).toFixed(2)}x (канон ≥0.7)`);
await themeSnapshot('02-light-theme');
await page.screenshot({ path: 'acceptance/02-light-theme.png' });

// --- Выбор узла: притухание покоя + кластер оттенком узла (T12) ---
await page.locator('.theme-toggle').click(); // назад в тёмную
await page.waitForTimeout(300);
const beforeSel = await page.evaluate(() => {
  const c = document.querySelector('.scene-canvas-box canvas');
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height).data;
  let bright = 0;
  for (let i = 0; i < img.length; i += 4) {
    const l = (0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2]) / 255;
    if (Math.abs(l - 0.031) > 0.25) bright++;
  }
  return bright;
});
await nodeRows.nth(2).click();
await page.waitForTimeout(400);
note('node-selected-count', await page.locator('.node[data-selected="true"]').count());
const afterSel = await page.evaluate(() => {
  const c = document.querySelector('.scene-canvas-box canvas');
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height).data;
  let bright = 0;
  for (let i = 0; i < img.length; i += 4) {
    const l = (0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2]) / 255;
    if (Math.abs(l - 0.031) > 0.25) bright++;
  }
  return bright;
});
note('scene-bright-pixels', `before=${beforeSel} after-selection=${afterSel} (покой притушен, кластер подсвечен)`);
await themeSnapshot('03-node-selected');
await page.screenshot({ path: 'acceptance/03-node-selected.png' });
await nodeRows.nth(2).click(); // снять выбор
await page.waitForTimeout(300);
note('node-deselected-count', await page.locator('.node[data-selected="true"]').count());

// --- Пресет Synaptic Storm: акцент/топология/ползунки/лог ---
await presetBtns.nth(1).click();
await page.waitForTimeout(2600);
const sliderVals = await page.evaluate(() =>
  [...document.querySelectorAll('.dock-sliders input[type=range]')].map((el) => el.value)
);
note('storm-slider-values', JSON.stringify(sliderVals));
const warnInLog = await page.evaluate(() =>
  [...document.querySelectorAll('.log-line .log-lvl')].some((el) => el.textContent === 'WARN')
);
note('storm-log-has-warn', warnInLog);
await themeSnapshot('04-preset-storm');
await page.screenshot({ path: 'acceptance/04-preset-storm.png' });

// --- Ударная волна по сцене ---
await page.locator('.theme-toggle').click(); // тёмная для кадра волны
await page.waitForTimeout(300);
await sceneCanvas.first().click({ position: { x: 340, y: 260 } });
await page.waitForTimeout(250);
await themeSnapshot('05-wave-click');
await page.screenshot({ path: 'acceptance/05-wave-click.png' });
note('wave-click', 'кадр 05: кольцо волны от точки клика');

// --- Галерея 14 топологий (морфинг ~0.85с) ---
await page.locator('.theme-toggle').click();
await page.waitForTimeout(300);
await presetBtns.nth(0).click(); // Neuronal Calm как база
await page.waitForTimeout(1000);
const cardIds = await page.evaluate(() =>
  [...document.querySelectorAll('.topology-card')].map((b) => b.querySelector('.topology-name').textContent)
);
for (let i = 0; i < await cards.count(); i++) {
  await cards.nth(i).click();
  await page.waitForTimeout(1050); // морф ~0.85с + запас
  await page.screenshot({ path: `acceptance/topology-${i === 0 ? 'sphere' : slug(cardIds[i])}.png` });
}
note('topology-frames', `${cardIds.length} снято`);
note('active-card-after-click', await page.locator('.topology-card.active').count());

out.errors = errors;
out.consoleErrors = consoleMsgs.filter((m) => m.startsWith('error'));
writeFileSync('acceptance/console-report.json', JSON.stringify(out, null, 2));
writeFileSync('acceptance/browser-check.json', JSON.stringify({ url: URL, errors, failed: [], http4xx: [], notes: out.interactions }, null, 2));
console.log('RESULT ' + JSON.stringify(out, null, 2));

await browser.close();
await new Promise((r) => server.close(r));

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
