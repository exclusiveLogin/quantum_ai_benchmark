// Смоук звука и светлой темы (T9): статика из dist/, окно 1280×900.
// Звук: по умолчанию выключен и контекста нет; явный клик включает (контекст
// создаётся в жесте), повторный — выключает; клики наведения/нажатия считаются.
// Тема: чернила автозатемняются по luminance фона; контраст |чернила−фон|
// >= 0.25 в обеих темах и не хуже 0.7 от тёмной (UI и чернила частиц сцены);
// глоу ядра → тёмная тень, сетки берутся из --scope-grid; геометрия и данные
// не меняются (14 карточек топологий, 8 строк узлов). Поднимается и сносится
// в одном процессе.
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

/** Относительная яркость sRGB (Y 0..1) — та же формула, что в src/lib/ink.ts. */
function luma(hex) {
  const v = String(hex).replace('#', '').padEnd(6, '0');
  if (!/^[0-9a-f]{6}$/i.test(v)) return null;
  const ch = (i) => {
    const raw = parseInt(v.slice(i, i + 2), 16) / 255;
    return raw <= 0.03928 ? raw / 12.92 : Math.pow((raw + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}

const { chromium } = await import('playwright');
const browser = await chromium.launch();
let failed = false;
const fail = (msg) => {
  console.log(`ПРОВАЛ: ${msg}`);
  failed = true;
};
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  // Данные грузятся лениво, движок и строки монтируются после — даём разогнаться.
  await page.waitForTimeout(4000);

  // --- Звук: по умолчанию выключен, контекста нет -------------------------
  const audio = () => page.evaluate(() => window.__audio?.stats() ?? null);
  const soundState = () =>
    page.evaluate(() => ({
      enabled: window.__audio?.enabled() ?? null,
      ctx: window.__audio?.contextCreated() ?? null,
      btn: document.querySelector('button[data-sound]')?.getAttribute('data-sound') ?? null,
    }));
  let s = await soundState();
  if (s.enabled !== false || s.ctx !== false || s.btn !== 'off') {
    fail(`звук на старте должен быть выключен без контекста: ${JSON.stringify(s)}`);
  }

  // Явный жест включает: контекст создаётся в клике, лог отмечает включение.
  await page.locator('button[data-sound]').click();
  await page.waitForTimeout(300);
  s = await soundState();
  if (s.enabled !== true || s.ctx !== true || s.btn !== 'on') {
    fail(`звук не включился по клику: ${JSON.stringify(s)}`);
  }
  const bodyText = await page.evaluate(() => document.body.innerText);
  if (!bodyText.includes('звук включён')) fail('в логе нет отметки включения звука');

  // Мягкие клики наведения и нажатия считаются движком.
  const storm = page.locator('.preset-btn').filter({ hasText: 'Storm' });
  await storm.hover();
  await page.waitForTimeout(150);
  await storm.click();
  await page.waitForTimeout(300);
  let stats = await audio();
  if (stats.hovers < 1) fail(`наведения не считаются: ${JSON.stringify(stats)}`);
  if (stats.clicks < 1) fail(`нажатия не считаются: ${JSON.stringify(stats)}`);
  await page.screenshot({ path: path.join(outDir, 'smoke-t9-sound-on.png') });

  // Повторный клик выключает.
  await page.locator('button[data-sound]').click();
  await page.waitForTimeout(300);
  s = await soundState();
  if (s.enabled !== false || s.btn !== 'off') {
    fail(`повторный клик не выключил звук: ${JSON.stringify(s)}`);
  }
  stats = await audio();

  // --- Тема: тёмная база, затем светлая, затем возврат ---------------------
  const uiProbe = () =>
    page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        theme: document.documentElement.dataset.theme,
        bg: cs.getPropertyValue('--bg').trim(),
        ink: cs.getPropertyValue('--ink').trim(),
        grid: cs.getPropertyValue('--scope-grid').trim(),
      };
    });
  // Контраст |чернила − фон| по яркостям; требование T9: >= 0.25 в обеих
  // темах и не хуже 0.7 от тёмной.
  const checkContrast = (label, dark, light) => {
    const yDarkBg = luma(dark.bg);
    const yDarkInk = luma(dark.ink);
    const yLightBg = luma(light.bg);
    const yLightInk = luma(light.ink);
    if (yDarkBg === null || yDarkInk === null || yLightBg === null || yLightInk === null) {
      fail(`${label}: не разобрать цвета ${JSON.stringify({ dark, light })}`);
      return { dDark: 0, dLight: 0 };
    }
    const dDark = Math.abs(yDarkInk - yDarkBg);
    const dLight = Math.abs(yLightInk - yLightBg);
    if (dDark < 0.25) fail(`${label}: контраст тёмной темы ${dDark.toFixed(3)} < 0.25`);
    if (dLight < 0.25) fail(`${label}: контраст светлой темы ${dLight.toFixed(3)} < 0.25`);
    if (dLight < 0.7 * dDark) {
      fail(
        `${label}: светлая ${dLight.toFixed(3)} хуже 0.7 от тёмной ${(0.7 * dDark).toFixed(3)}`,
      );
    }
    return { dDark, dLight };
  };

  const darkUi = await uiProbe();
  if (darkUi.theme !== 'dark') fail(`стартовая тема ${darkUi.theme}, ожидалась dark`);
  // Проба сцены в тёмной теме: чернила частиц против фона.
  const darkScene = await page.evaluate(() => window.__sceneBridge?.probe() ?? null);
  if (!darkScene || darkScene.theme !== 'dark') {
    fail(`проба сцены в тёмной теме: ${JSON.stringify(darkScene)}`);
  }
  await page.screenshot({ path: path.join(outDir, 'smoke-t9-dark.png') });

  // Переключение в светлую: та же геометрия и данные.
  await page.locator('button[title="Переключить тему"]').click();
  await page.waitForTimeout(400);
  const lightUi = await uiProbe();
  if (lightUi.theme !== 'light') fail(`тема после клика ${lightUi.theme}, ожидалась light`);
  const cards = await page.locator('.topo-card').count();
  const rows = await page.locator('.node-row').count();
  if (cards !== 14) fail(`в светлой теме карточек топологий ${cards}, ожидалось 14`);
  if (rows !== 8) fail(`в светлой теме строк узлов ${rows}, ожидалось 8`);
  const gridAlpha = parseFloat((lightUi.grid.match(/,\s*([\d.]+)\s*\)$/) ?? [])[1] ?? 'NaN');
  if (!(Math.abs(gridAlpha - 0.34) < 0.02)) {
    fail(`сетка светлой темы из --scope-grid: «${lightUi.grid}», ожидалась альфа ~0.34`);
  }
  const lightScene = await page.evaluate(() => window.__sceneBridge?.probe() ?? null);
  if (!lightScene || lightScene.theme !== 'light') {
    fail(`проба сцены в светлой теме: ${JSON.stringify(lightScene)}`);
  } else {
    if (!(lightScene.inkDarken > 0.9)) {
      fail(`автозатемнение чернил сцены не дошло до единицы: ${lightScene.inkDarken}`);
    }
    if (lightScene.glowMode !== 'dark-shadow') {
      fail(`глоу ядра в светлой теме: ${lightScene.glowMode}, ожидалась тёмная тень`);
    }
    if (lightScene.linkAlphaBoost !== 2) {
      fail(`непрозрачность линий/ядер: x${lightScene.linkAlphaBoost}, ожидалось x2`);
    }
  }
  await page.screenshot({ path: path.join(outDir, 'smoke-t9-light.png') });

  // Числа контраста: UI и чернила частиц сцены.
  const ui = checkContrast('UI', darkUi, lightUi);
  if (darkScene && lightScene) {
    const dDark = Math.abs(darkScene.inkLuma - darkScene.bgLuma);
    const dLight = Math.abs(lightScene.inkLuma - lightScene.bgLuma);
    if (dDark < 0.25) fail(`сцена: контраст тёмной темы ${dDark.toFixed(3)} < 0.25`);
    if (dLight < 0.25) fail(`сцена: контраст светлой темы ${dLight.toFixed(3)} < 0.25`);
    if (dLight < 0.7 * dDark) {
      fail(
        `сцена: светлая ${dLight.toFixed(3)} хуже 0.7 от тёмной ${(0.7 * dDark).toFixed(3)}`,
      );
    }
  }

  // Возврат в тёмную: автозатемнение обратимо, чернила возвращаются к базе.
  await page.locator('button[title="Переключить тему"]').click();
  await page.waitForTimeout(400);
  const backUi = await uiProbe();
  if (backUi.theme !== 'dark') fail(`возврат в тёмную не состоялся: ${backUi.theme}`);
  const dBack = Math.abs(luma(backUi.ink) - luma(backUi.bg));
  if (Math.abs(dBack - ui.dDark) > 0.02) {
    fail(`чернила после возврата не совпадают с базой тёмной темы: ${dBack.toFixed(3)}`);
  }

  console.log(
    'смоук T9:',
    JSON.stringify({
      soundToggles: stats.toggles,
      hovers: stats.hovers,
      clicks: stats.clicks,
      uiContrastDark: ui.dDark.toFixed(3),
      uiContrastLight: ui.dLight.toFixed(3),
      sceneInkDarken: lightScene ? lightScene.inkDarken.toFixed(3) : null,
      cards,
      rows,
      errors: errors.length ? errors.slice(0, 5) : 'нет',
    }),
  );
} finally {
  await browser.close();
  server.close();
}
if (failed) process.exit(1);
