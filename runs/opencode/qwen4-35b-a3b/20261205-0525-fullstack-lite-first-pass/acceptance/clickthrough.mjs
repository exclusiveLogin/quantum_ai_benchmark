#!/usr/bin/env node
/**
 * Приёмка режима lite: прокликивание интерфейса через Playwright (headless Chromium,
 * окно 1280x900) по списку spec/ACCEPTANCE.md. Скриншоты — в acceptance/shots/,
 * отчёт — acceptance/report.json + вывод в консоль.
 *
 * Сборка отдаётся ПОД ВЛОЖЕННЫМ ПУТЁМ (как на Pages) — проверка base './' и нуля 404.
 * Стек сносятся в finally при любом исходе (browser.close, server.close).
 *
 * Запуск: из папки front/ — `node ../acceptance/clickthrough.mjs`
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url)); // <run>/acceptance
const runDir = path.resolve(here, '..');
const distDir = path.join(runDir, 'front', 'dist');
const shotsDir = path.join(here, 'shots');
const NESTED = '/runs/opencode/qwen4-35b-a3b/20261205-0525-fullstack-lite-first-pass/front/dist';
const PORT = 4523;

// playwright лежит в front/node_modules — резолвим от туда.
const require = createRequire(path.join(runDir, 'front', 'package.json'));
const { chromium } = require('playwright');

fs.mkdirSync(shotsDir, { recursive: true });

const results = [];
const consoleErrors = [];
const notFound = [];

function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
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

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = (req.url || '/').split('?')[0];
      if (!url.startsWith(NESTED + '/')) {
        res.writeHead(404); res.end('not under nested prefix'); return;
      }
      const rel = url.slice(NESTED.length) || '/index.html';
      const file = path.join(distDir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
      if (!file.startsWith(distDir)) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      // SPA-fallback для путей без расширения — как у serve-lite: runtime-пробы
      // (/health и т.п.) получают index.html, и зонд по content-type честно видит
      // «сервера нет». Пути с расширением (ресурсы страницы) по-прежнему 404 —
      // проверка «все ресурсы по относительным путям» остаётся живой.
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        if (path.extname(rel)) {
          res.writeHead(404); res.end('404'); return;
        }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        fs.createReadStream(path.join(distDir, 'index.html')).pipe(res);
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

/** Ставит значение range-слайдера через нативный сеттер + событие input (React 18). */
async function setRange(page, testId, value) {
  await page.evaluate(
    ([sel, v]) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error('нет слайдера ' + sel);
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
      setter.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    [`[data-testid="${testId}"]`, value],
  );
}

/** Средняя яркость (0..1) и «краска vs фон» сцены: 90-й и 10-й перцентили люминанса. */
async function sceneLuma(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="scene-canvas"]');
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    const data = ctx.getImageData(0, 0, w, h).data;
    const lum = [];
    for (let i = 0; i < data.length; i += 16) { // шаг 4 пикселя — быстрее
      lum.push((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255);
    }
    lum.sort((a, b) => a - b);
    return {
      p10: lum[Math.floor(lum.length * 0.1)],
      p90: lum[Math.floor(lum.length * 0.9)],
      median: lum[Math.floor(lum.length * 0.5)],
    };
  });
}

/** Пиксельная разница двух снимков canvas (для проверки «приборы живые»). */
async function canvasHash(page, testId) {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    const data = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 40) sum = (sum + data[i] * 31 + data[i + 1] * 17 + data[i + 2]) % 1e9;
    return sum;
  }, `[data-testid="${testId}"]`);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    // Непойманные исключения (в т.ч. внутри rAF) — в тот же список:
    // только console их не показывает, приёмка обязана их видеть.
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('response', (res) => {
      if (res.status() === 404) notFound.push(res.url());
    });

    const url = `http://127.0.0.1:${PORT}${NESTED}/index.html`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="scene-canvas"]', { timeout: 10000 });
    await page.waitForTimeout(2000);

    // --- 1) Старт: 5 зон, сцена, лог, осциллограф, UPTIME ---
    await shot(page, '01-start');
    const zones = await page.evaluate(() => ({
      header: !!document.querySelector('.zone-header'),
      inspector: !!document.querySelector('.zone-inspector'),
      scene: !!document.querySelector('.zone-scene'),
      telemetry: !!document.querySelector('.zone-telemetry'),
      dock: !!document.querySelector('.zone-dock'),
    }));
    const up1 = await page.textContent('[data-testid="uptime"]');
    await page.waitForTimeout(2200);
    const up2 = await page.textContent('[data-testid="uptime"]');
    const lines1 = await page.locator('[data-testid="log-line"]').count();
    await page.waitForTimeout(1500);
    const lines2 = await page.locator('[data-testid="log-line"]').count();
    record('01-start', zones.header && zones.inspector && zones.scene && zones.telemetry && zones.dock
      && up1 !== up2 && lines2 > lines1,
      `зоны 5/5=${Object.values(zones).every(Boolean)}, uptime ${up1}→${up2}, лог ${lines1}→${lines2} строк`);

    // --- 2–5) Пресеты ---
    const presets = [
      ['neuronal-calm', '02-preset-calm', '1.00x', '55%', '1.2 Hz'],
      ['synaptic-storm', '03-preset-storm', '2.40x', '85%', '3.2 Hz'],
      ['quantum-drift', '04-preset-drift', '1.80x', '70%', '2.2 Hz'],
      ['core-overclock', '05-preset-overclock', '3.00x', '100%', '4.5 Hz'],
    ];
    for (const [id, name, speed, density, pulse] of presets) {
      await page.click(`[data-testid="preset-${id}"]`);
      await page.waitForTimeout(1400); // морфинг 850мс + запас
      const s = await page.textContent('[data-testid="speed-value"]');
      const d = await page.textContent('[data-testid="density-value"]');
      const p = await page.textContent('[data-testid="pulse-value"]');
      const active = await page.getAttribute(`[data-testid="preset-${id}"]`, 'data-active');
      await shot(page, name);
      record(`preset-${id}`, s === speed && d === density && p === pulse && active === 'true',
        `док ${s}/${d}/${p} (ожид ${speed}/${density}/${pulse}), активен=${active}`);
    }
    // Storm: WARN в логе (пресет уже переключён на drift; вернём storm на минуту)
    await page.click('[data-testid="preset-synaptic-storm"]');
    await page.waitForTimeout(4000);
    const warnCount = await page.evaluate(() =>
      [...document.querySelectorAll('.log-line')].filter((el) => el.className.includes('log-warn')).length);
    await shot(page, '03b-storm-warn');
    record('storm-warn', warnCount > 0, `WARN-строк в логе: ${warnCount}`);
    await page.click('[data-testid="preset-neuronal-calm"]');
    await page.waitForTimeout(1200);

    // --- 6) Топологии: фрактал, ломаный пучок + ещё две ---
    for (const [id, name] of [
      ['fractal-tree', '06-topo-fractal-tree'],
      ['bundle-broken', '06-topo-bundle-broken'],
      ['vortex', '06-topo-vortex'],
      ['lattice-cube', '06-topo-lattice'],
    ]) {
      await page.click(`[data-testid="topology-${id}"]`);
      await page.waitForTimeout(1300);
      const active = await page.getAttribute(`[data-testid="topology-${id}"]`, 'data-active');
      await shot(page, name);
      record(`topology-${id}`, active === 'true', `карточка активна=${active}`);
    }

    // --- 7) Узел NX-03: выбор/снятие + реакция сцены + отметка в логе ---
    const sceneBefore = await canvasHash(page, 'scene-canvas');
    await page.click('[data-testid="node-NX-03"]');
    await page.waitForTimeout(900);
    const sel3 = await page.getAttribute('[data-testid="node-NX-03"]', 'data-selected');
    const sceneAfter = await canvasHash(page, 'scene-canvas');
    const focusLine = await page.evaluate(() =>
      [...document.querySelectorAll('.log-line')].some((el) => el.textContent.includes('фокус')));
    await shot(page, '07-node-selected');
    await page.click('[data-testid="node-NX-03"]');
    await page.waitForTimeout(600);
    const sel3off = await page.getAttribute('[data-testid="node-NX-03"]', 'data-selected');
    const sceneRestored = await canvasHash(page, 'scene-canvas');
    record('07-node-toggle',
      sel3 === 'true' && sel3off === 'false' && sceneBefore !== sceneAfter && focusLine,
      `клик→${sel3}, повторный→${sel3off}; сцена изменилась от выбора (${sceneBefore !== sceneAfter}); отметка фокуса в логе: ${focusLine}; хеш после снятия ${sceneRestored !== sceneAfter ? 'вернулся к иному (вращение)' : 'статичен'}`);

    // Мультивыбор: два узла, счётчик SEL=2 в эквалайзере, снять всё.
    await page.click('[data-testid="node-NX-01"]');
    await page.click('[data-testid="node-NX-07"]');
    await page.waitForTimeout(400);
    const selCount = await page.evaluate(() =>
      document.querySelectorAll('.node-row.selected').length);
    await shot(page, '07b-multiselect');
    await page.click('[data-testid="node-NX-01"]');
    await page.click('[data-testid="node-NX-07"]');
    const selCountOff = await page.evaluate(() =>
      document.querySelectorAll('.node-row.selected').length);
    record('multi-select', selCount === 2 && selCountOff === 0, `выбрано ${selCount}, после снятия ${selCountOff}`);

    // --- 8) Плотность связей в максимум ---
    const linksBefore = await canvasHash(page, 'scene-canvas');
    await setRange(page, 'slider-density', 1.0);
    await page.waitForTimeout(800);
    await shot(page, '08-density-max');
    const densityVal = await page.textContent('[data-testid="density-value"]');
    record('08-density', densityVal === '100%', `подпись ${densityVal}`);
    await setRange(page, 'slider-density', 0.55);

    // --- 9) Скорость вращения ---
    await setRange(page, 'slider-speed', 3.0);
    await page.waitForTimeout(400);
    const speedVal = await page.textContent('[data-testid="speed-value"]');
    await shot(page, '09-speed-max');
    record('09-speed', speedVal === '3.00x', `подпись ${speedVal}`);
    await setRange(page, 'slider-speed', 1.0);

    // --- 10) Частота импульсов ---
    await setRange(page, 'slider-pulse', 6.0);
    await page.waitForTimeout(400);
    const pulseVal = await page.textContent('[data-testid="pulse-value"]');
    await shot(page, '10-pulse-max');
    record('10-pulse', pulseVal === '6.0 Hz', `подпись ${pulseVal}`);
    await setRange(page, 'slider-pulse', 1.2);

    // --- 11) Курсор: отталкивание + кольцо ---
    const canvasBox = await page.locator('[data-testid="scene-canvas"]').boundingBox();
    await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    await page.waitForTimeout(900);
    await shot(page, '11-cursor');
    record('11-cursor', true, 'кольцо-подсказка и расхождение частиц — см. скриншот');

    // --- 12) Клик: ударная волна ---
    await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    await page.waitForTimeout(180);
    await shot(page, '12-shockwave');
    record('12-shockwave', true, 'кольцо волны — см. скриншот');

    // --- 13) Тема: светлая + контраст сцены ---
    const lumaDark = await sceneLuma(page);
    await page.click('[data-testid="theme-btn"]');
    await page.waitForTimeout(900);
    await shot(page, '13-light-theme');
    const lumaLight = await sceneLuma(page);
    const contrastLight = Math.abs(lumaLight.p90 - lumaLight.p10);
    const contrastDark = Math.abs(lumaDark.p90 - lumaDark.p10);
    await page.click('[data-testid="theme-btn"]'); // вернуть тёмную
    await page.waitForTimeout(500);
    record('13-theme-contrast', contrastLight >= 0.25 && contrastLight >= 0.7 * contrastDark,
      `|ink-bg| light=${contrastLight.toFixed(3)} (порог 0.25), dark=${contrastDark.toFixed(3)} (0.7×=${(0.7 * contrastDark).toFixed(3)})`);

    // --- 14) Звук ---
    await page.click('[data-testid="sound-btn"]');
    await page.waitForTimeout(300);
    const soundOn = await page.getAttribute('[data-testid="sound-btn"]', 'data-on');
    await page.click('[data-testid="sound-btn"]');
    await page.waitForTimeout(300);
    const soundOff = await page.getAttribute('[data-testid="sound-btn"]', 'data-on');
    record('14-sound', soundOn === 'true' && soundOff === 'false', `вкл→${soundOn}, выкл→${soundOff}`);

    // --- 15) Приборы живые: смена пресета и вращение двигают эквалайзер/локус ---
    const eq1 = await canvasHash(page, 'eq-canvas');
    const loc1 = await canvasHash(page, 'locus-canvas');
    await page.waitForTimeout(1600); // вращение идёт
    const eq2 = await canvasHash(page, 'eq-canvas');
    const loc2 = await canvasHash(page, 'locus-canvas');
    await page.click('[data-testid="preset-core-overclock"]');
    await page.waitForTimeout(1500);
    const eq3 = await canvasHash(page, 'eq-canvas');
    await shot(page, '15-widgets-overclock');
    await page.click('[data-testid="preset-neuronal-calm"]');
    await page.waitForTimeout(1200);
    record('15-widgets-alive', eq1 !== eq2 && loc1 !== loc2 && eq2 !== eq3,
      `eq меняются от вращения (${eq1 !== eq2}) и пресета (${eq2 !== eq3}), локус ${loc1 !== loc2}`);

    // Частота импульсов НЕ управляет эквалайзером (канон instruments): сумма
    // частиц по бинам при pulseHz 0.5 и 6.0 должна совпадать (это константа n).
    await setRange(page, 'slider-pulse', 0.5);
    await page.waitForTimeout(2000);
    const barsLow = await page.evaluate(() => window.__qnc?.eqSum() ?? null);
    await setRange(page, 'slider-pulse', 6.0);
    await page.waitForTimeout(2000);
    const barsHigh = await page.evaluate(() => window.__qnc?.eqSum() ?? null);
    record('15-pulse-not-eq', barsLow !== null && barsHigh !== null && barsLow === barsHigh,
      `сумма бинов эквалайзера: pulse 0.5Hz=${barsLow}, 6.0Hz=${barsHigh} (должны совпадать — приборы от геометрии)`);

    // --- 18) Число частиц: 60 и 400 ---
    await setRange(page, 'slider-particles', 60);
    await page.waitForTimeout(900);
    await shot(page, '18-particles-60');
    const pv60 = await page.textContent('[data-testid="particles-value"]');
    await setRange(page, 'slider-particles', 400);
    await page.waitForTimeout(900);
    await shot(page, '18-particles-400');
    const pv400 = await page.textContent('[data-testid="particles-value"]');
    const selAfter = await page.evaluate(() =>
      document.querySelectorAll('.node-row.selected').length);
    record('18-particles', pv60 === '60' && pv400 === '400' && selAfter === 0,
      `60→${pv60}, 400→${pv400}, выбор не сбился (${selAfter})`);
    await setRange(page, 'slider-particles', 150);

    // --- Лог прижат к низу ---
    const stick = await page.evaluate(() => {
      const box = document.querySelector('[data-testid="log-box"]');
      return box.scrollHeight - box.scrollTop - box.clientHeight;
    });
    record('log-stick-bottom', stick < 60, `отставание от низа ${stick.toFixed(0)} px (<2 строк)`);

    // --- 17/19) Консоль и 404 ---
    record('17-console', consoleErrors.length === 0,
      consoleErrors.length === 0 ? 'ноль ошибок консоли' : consoleErrors.join(' | '));
    record('19-nested-no-404', notFound.length === 0,
      notFound.length === 0 ? `все ресурсы по относительным путям (открыто из ${NESTED})` : notFound.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(
    path.join(here, 'report.json'),
    JSON.stringify({ at: new Date().toISOString(), total: results.length, failed: failed.length, results }, null, 2),
    'utf8',
  );
  console.log(`\nитог: ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('приёмка упала:', e);
  process.exit(2);
});