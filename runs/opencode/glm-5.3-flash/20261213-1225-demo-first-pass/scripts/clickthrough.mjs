// Приёмка прокликиванием (T10): 20 пунктов ACCEPTANCE по очереди, кадры до/после
// в acceptance/, детектор обводок с самопроверкой на синтетике, консоль без ошибок.
// Статика поднимается из dist/ и сносится в одном процессе; окно ~1280×900.
// Каждая точка даёт машинный факт (проба состояния, числа кадра, пиксельная
// статистика) — «видно на скриншоте» подкрепляется числом.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outDir = path.join(root, 'acceptance');
await mkdir(outDir, { recursive: true });

// Префикс Pages (п.20): тот же dist, доступный из вложенного пути.
const PAGES_PREFIX = '/runs/opencode/glm-5.3-flash/20261213-1225-demo-first-pass/dist';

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
  if (rel.startsWith(PAGES_PREFIX.replace(/^\/+/, ''))) {
    rel = rel.slice(PAGES_PREFIX.length).replace(/^\/+/, '');
  }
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

/** Относительная яркость sRGB — та же формула, что в src/lib/ink.ts. */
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
const fails = []; // все провалы списком — уходят в отчёт и в конец stdout
const fail = (msg) => {
  console.log(`ПРОВАЛ: ${msg}`);
  fails.push(msg);
  failed = true;
};
const R = {}; // факты по точкам — в отчёт acceptance/ct-report.json

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  const shot = (name) => page.screenshot({ path: path.join(outDir, `ct-${name}.png`) });

  // --- пробы -----------------------------------------------------------------
  // Пиксельная статистика сцены: число горящих пикселей, чек-сумма сетки,
  // габарит облака (для «силуэт сохраняется»).
  const scenePix = () =>
    page.evaluate(() => {
      const c = document.querySelector('.zone-scene canvas');
      if (!c) return null;
      const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      let sum = 0;
      let minX = 1e9;
      let maxX = -1;
      let minY = 1e9;
      let maxY = -1;
      const w = c.width;
      for (let i = 0; i < x.length; i += 8) {
        if (x[i + 3] > 8) {
          lit++;
          const px = (i >> 2) % w;
          const py = Math.floor(i / 4 / w);
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        sum += x[i] + x[i + 1] + x[i + 2];
      }
      return { lit, sum, w: c.width, h: c.height, minX, maxX, minY, maxY };
    });
  // Медиана по трём кадрам с шагом 250мс: одиночный кадр ловит фазу мерцания
  // связей и ударную волну (калибровка П.8 качала lit на десятки процентов).
  const pix3 = async () => {
    const xs = [];
    for (let i = 0; i < 3; i++) {
      xs.push(await scenePix());
      if (i < 2) await wait(250);
    }
    xs.sort((a, b) => a.lit - b.lit);
    return { ...xs[1], litMin: xs[0].lit, litMax: xs[2].lit };
  };
  // Чек-сумма одного холста (виджеты): анимация и структурные смены.
  const canvasSum = (sel) =>
    page.evaluate(
      ([sel]) => {
        const c = document.querySelector(sel);
        if (!c) return null;
        const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let s = 0;
        for (let i = 0; i < x.length; i += 16) s += x[i] + x[i + 1] + x[i + 2];
        return s;
      },
      [sel],
    );
  const dockValues = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.slider-value')].map((el) => el.textContent.trim()),
    );
  const bridge = () =>
    page.evaluate(() => {
      const b = window.__sceneBridge;
      const st = b?.frameStats();
      return {
        accent: b?.accent() ?? null,
        activeNodes: b?.activeNodes() ?? null,
        offsetMax: st ? Math.round(st.offsetMax * 10) / 10 : null,
        yaw: st?.yaw ?? null,
        morphT: st?.morphT ?? null,
        depthBinsLen: st?.depthBins?.length ?? null,
        centroidsLen: st?.centroids?.length ?? null,
        probe: b?.probe ? b.probe() : null,
      };
    });
  // Сырая проба телеметрии кадра: спин и прогресс морфинга для честных замеров.
  const st = () =>
    page.evaluate(() => {
      const s = window.__sceneBridge?.frameStats();
      return s
        ? {
            yaw: s.yaw,
            morphT: s.morphT,
            offsetMax: s.offsetMax,
            links: s.links,
            focusLinks: s.focusLinks,
          }
        : null;
    });
  const logCounts = () =>
    page.evaluate(() => ({
      warn: document.querySelectorAll('.log-line .lv-warn').length,
      pulse: document.querySelectorAll('.log-line .lv-pulse').length,
      info: document.querySelectorAll('.log-line .lv-info').length,
      lines: document.querySelectorAll('.log-line').length,
    }));
  const uiVars = () =>
    page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        theme: document.documentElement.dataset.theme,
        bg: cs.getPropertyValue('--bg').trim(),
        ink: cs.getPropertyValue('--ink').trim(),
      };
    });
  const wait = (ms) => page.waitForTimeout(ms);
  // Ожидание морфинга по факту движка, а не по стенным часам: под скриншотами
  // rAF тормозит, и 850 мс morphMs растягиваются на секунды реального времени.
  const waitMorph = async (label) => {
    await wait(400); // клик успевает примениться и запустить морфинг
    for (let i = 0; i < 30; i++) {
      const s = await st();
      if (s && s.morphT >= 1) return true;
      await wait(200);
    }
    fail(`морфинг не завершился за ~6с (${label})`);
    return false;
  };

  // ===========================================================================
  // П.1 Старт: зоны, живая сцена, живой лог, анимация виджетов, UPTIME.
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await wait(4000); // разгон данных и монтирование
  R.zones = await page.evaluate(
    () =>
      document.querySelectorAll(
        '.zone-header,.zone-dock,.zone-inspector,.zone-scene,.zone-telemetry',
      ).length,
  );
  if (R.zones !== 5) fail(`зон на старте ${R.zones}, ожидалось 5`);
  const p0 = await scenePix();
  if (!p0 || p0.lit < 500) fail(`сцена на старте почти пуста: lit=${p0?.lit}`);
  R.startLit = p0.lit;
  // Лог живёт: состав строк меняется.
  const logA = await page.evaluate(() =>
    [...document.querySelectorAll('.log-line .t-stamp')].map((e) => e.textContent).join('|'),
  );
  await wait(2500);
  const logB = await page.evaluate(() =>
    [...document.querySelectorAll('.log-line .t-stamp')].map((e) => e.textContent).join('|'),
  );
  if (logA === logB) fail('лог не живёт: состав строк не меняется');
  // Виджеты анимируются, UPTIME идёт.
  const telCanvases = await page.evaluate(() =>
    [...document.querySelectorAll('.zone-telemetry canvas')].map((c) => '.' + c.className),
  );
  R.telCanvasCount = telCanvases.length;
  if (telCanvases.length < 2) fail(`виджетов-холстов в телеметрии ${telCanvases.length}`);
  const sumsA = [];
  for (const sel of telCanvases) sumsA.push(await canvasSum(sel));
  await wait(600);
  const sumsB = [];
  for (const sel of telCanvases) sumsB.push(await canvasSum(sel));
  R.widgetMotion = sumsA.map((a, i) => Math.abs(a - sumsB[i]));
  if (R.widgetMotion.some((d) => d === 0)) fail('виджет не анимируется: чек-сумма стоит');
  const headA = await page.evaluate(() => document.querySelector('.app-header').innerText);
  await wait(1300);
  const headB = await page.evaluate(() => document.querySelector('.app-header').innerText);
  if (headA === headB) fail('UPTIME не идёт: шапка не меняется');
  R.uptimeTicks = true;
  await shot('01-start');

  // ===========================================================================
  // П.2 Neuronal Calm: док 1.00x/55%/1.2 Hz, кнопка подсвечена, акцент циан.
  const calmBtn = page.locator('.preset-btn').filter({ hasText: 'Neuronal Calm' });
  await calmBtn.click();
  await wait(700);
  let dock = await dockValues();
  R.calmDock = dock;
  if (dock[0] !== '1.00x' || dock[1] !== '55%' || dock[2] !== '1.2 Hz') {
    fail(`док Calm ${JSON.stringify(dock)}`);
  }
  const calmActive = await calmBtn.evaluate((el) => el.classList.contains('active'));
  if (!calmActive) fail('кнопка Calm не подсвечена');
  let br = await bridge();
  if (br.accent !== '#00f0ff') fail(`акцент Calm ${br.accent}`);
  R.calmAccent = br.accent;
  // Базовое число сегментов связей сферы при 55% — точка сравнения для Storm.
  R.calmLinks = (await st())?.links ?? null;
  await shot('02-calm');

  // ===========================================================================
  // П.3 Synaptic Storm: магента, плотнее, WARN в логе; эталонный кадр.
  const stormBtn = page.locator('.preset-btn').filter({ hasText: 'Synaptic Storm' });
  await stormBtn.click();
  // Настроение лога «warn» даёт предупреждениям вес 0.55 в случайном потоке
  // (интервал 0.7–1.9с), а терминал — кольцевой буфер: пульс 3.2 Гц вымывает
  // строки, поэтому ловим первую WARN поллингом в окне, а не одним снимком.
  let warnMax = (await logCounts()).warn;
  for (let i = 0; i < 24 && warnMax < 1; i++) {
    await wait(300);
    warnMax = Math.max(warnMax, (await logCounts()).warn);
  }
  R.stormWarn = warnMax;
  if (warnMax < 1) fail('в логе нет WARN после Storm');
  await waitMorph('storm');
  dock = await dockValues();
  R.stormDock = dock;
  if (dock[0] !== '2.40x' || dock[1] !== '85%' || dock[2] !== '3.2 Hz') {
    fail(`док Storm ${JSON.stringify(dock)}`);
  }
  br = await bridge();
  if (br.accent !== '#ff0055') fail(`акцент Storm ${br.accent}`);
  const pStorm = await pix3();
  R.stormLit = pStorm.lit;
  // Пучок плотнее: сегментов связей в кадре строго больше, чем у сферы Calm.
  // Пиксельный lit насыщается свечением и разницу плотности не показывает
  // (калибровка: +1.9% lit — шум волн), счётчик сегментов — структурная мера.
  R.stormLinks = (await st())?.links ?? null;
  if (!R.calmLinks || !R.stormLinks || R.stormLinks <= R.calmLinks * 1.15) {
    fail(`Storm не плотнее Calm: связей ${R.stormLinks} против ${R.calmLinks}`);
  }
  await shot('03-storm');

  // ===========================================================================
  // П.4 Quantum Drift: синий тон, средний темп, силуэт сменился.
  const driftBtn = page.locator('.preset-btn').filter({ hasText: 'Quantum Drift' });
  await driftBtn.click();
  await waitMorph('drift');
  dock = await dockValues();
  R.driftDock = dock;
  if (dock[0] !== '1.80x' || dock[1] !== '70%' || dock[2] !== '2.2 Hz') {
    fail(`док Drift ${JSON.stringify(dock)}`);
  }
  br = await bridge();
  if (br.accent !== '#0066ff') fail(`акцент Drift ${br.accent}`);
  const pDrift = await pix3();
  R.driftSum = pDrift.sum;
  R.stormSum = pStorm.sum;
  // Силуэт заметно другой: чек-сумма кадра ушла от Storm (калибровка ~10%).
  if (Math.abs(pDrift.sum - pStorm.sum) < 0.03 * Math.abs(pStorm.sum)) {
    fail('силуэт Drift не отличается от Storm');
  }
  await shot('04-drift');

  // ===========================================================================
  // П.5 Core Overclock: янтарный, 3.00x/100%/4.5 Hz, лог в PULSE.
  const overBtn = page.locator('.preset-btn').filter({ hasText: 'Core Overclock' });
  await overBtn.click();
  await wait(1400);
  dock = await dockValues();
  R.overDock = dock;
  if (dock[0] !== '3.00x' || dock[1] !== '100%' || dock[2] !== '4.5 Hz') {
    fail(`док Overclock ${JSON.stringify(dock)}`);
  }
  br = await bridge();
  if (br.accent !== '#ff8a00') fail(`акцент Overclock ${br.accent}`);
  const pulseA = (await logCounts()).pulse;
  await wait(3500);
  const pulseB = (await logCounts()).pulse;
  R.pulseGrowth = pulseB - pulseA;
  if (R.pulseGrowth < 3) fail(`PULSE-строки не участились: +${R.pulseGrowth} за окно`);
  await shot('05-overclock');

  // ===========================================================================
  // П.6 Библиотека топологий: ≥4 карточки, фрактал и ломаный пук,
  // морфинг ~0.85 с, силуэт заметно другой, карточка подсвечена.
  const cards = await page.locator('.topo-card').count();
  R.cards = cards;
  if (cards !== 14) fail(`карточек топологий ${cards}, ожидалось 14`);
  const clickTopo = async (id) => {
    const card = page.locator(`.topo-card[data-topo="${id}"]`);
    await card.click();
    await waitMorph(id); // морфинг по факту движка + доворот камеры
    const active = await card.evaluate((el) => el.classList.contains('active'));
    if (!active) fail(`карточка ${id} не подсвечена`);
    return scenePix();
  };
  let prev = await scenePix();
  // «гладкое → ломанное»: сфера → bundle-broken.
  let after = await clickTopo('bundle-broken');
  R.diffBundleBroken = Math.abs(after.sum - prev.sum) / Math.max(1, prev.sum);
  if (R.diffBundleBroken < 0.02) fail('силуэт bundle-broken не отличается от сферы');
  await shot('06-bundle-broken');
  prev = after;
  // «обычное → фрактальное»: пучок → fractal-tree.
  after = await clickTopo('fractal-tree');
  R.diffFractal = Math.abs(after.sum - prev.sum) / Math.max(1, prev.sum);
  if (R.diffFractal < 0.02) fail('силуэт fractal-tree не отличается от пучка');
  await shot('06-fractal-tree');
  // Морфинг завершается и не перезапускается: телеметрия морфа стоит на 1.
  // Пиксельная сумма тут не доказательство — камера крутится спином и кадр
  // честно меняется всё время (калибровка: дрейф суммы при спине ~50%).
  const morphA = (await st())?.morphT;
  await wait(1200);
  const morphB = (await st())?.morphT;
  R.morphSettle = { a: morphA, b: morphB };
  if (morphA !== 1 || morphB !== 1) {
    fail('морфинг не завершился: телеметрия морфа не стоит на 1');
  }
  // Ещё две карточки для минимума четырёх.
  after = await clickTopo('lattice-cube');
  await shot('06-lattice-cube');
  prev = after;
  after = await clickTopo('torus');
  if (Math.abs(after.sum - prev.sum) / Math.max(1, prev.sum) < 0.02) {
    fail('силуэт torus не отличается от lattice-cube');
  }
  R.toposClicked = ['bundle-broken', 'fractal-tree', 'lattice-cube', 'torus'];
  await shot('06-torus');

  // ===========================================================================
  // П.7 Строка узла NX-03: кластер цветом узла, акцент сменился, повтор — назад.
  const nx03 = page.locator('.node-row').filter({ hasText: 'NX-03' });
  await nx03.click();
  await wait(500);
  br = await bridge();
  R.focusAccent = br.accent;
  if (br.activeNodes?.length !== 1 || br.activeNodes[0] !== 'NX-03') {
    fail(`выбор после клика NX-03: ${JSON.stringify(br.activeNodes)}`);
  }
  if (br.accent !== '#5449e9') fail(`акцент при фокусе NX-03 ${br.accent}`);
  await shot('07-focus');
  await nx03.click();
  await wait(500);
  br = await bridge();
  if (br.activeNodes?.length !== 0) fail(`повторный клик не снял выбор: ${JSON.stringify(br.activeNodes)}`);
  if (br.accent !== '#ff8a00') fail(`акцент после снятия фокуса ${br.accent}`);
  R.unfocusAccent = br.accent;
  await shot('07-unfocused');

  // ===========================================================================
  // П.8 Плотность связей в максимум: сеть плотнее на глазах.
  const densitySlider = page.locator('.dock-slider input[type=range]').nth(1);
  await densitySlider.fill('0.3');
  await wait(600);
  const pSparse = await scenePix();
  R.linksSparse = (await st())?.links ?? null;
  await shot('08-density-before');
  await densitySlider.fill('1');
  await wait(900);
  dock = await dockValues();
  if (dock[1] !== '100%') fail(`подпись плотности ${dock[1]}, ожидалась 100%`);
  const pDense = await scenePix();
  R.densityLitGain = pDense.lit / Math.max(1, pSparse.lit);
  // Плотность прореживает связи по стабильному хешу: число сегментов в кадре
  // растёт детерминированно. Пиксельный lit — факт рядом: он насыщается
  // свечением и зависит от фазы мерцания (калибровка давала ×0.69…×1.94).
  R.linksDense = (await st())?.links ?? null;
  if (!R.linksSparse || !R.linksDense || R.linksDense <= R.linksSparse * 1.15) {
    fail(`сеть не стала плотнее: связей ${R.linksDense} против ${R.linksSparse}`);
  }
  await shot('08-density-after');

  // ===========================================================================
  // П.9 Скорость вращения: ускорилась, подпись обновилась.
  const speedSlider = page.locator('.dock-slider input[type=range]').nth(0);
  await speedSlider.fill('1');
  await wait(400);
  dock = await dockValues();
  R.speedLowLabel = dock[0];
  await shot('09-speed-before');
  // Вращение меряем углом спина из телеметрии кадра: дельта yaw за окно.
  const yawDelta = async () => {
    const a = (await st())?.yaw ?? 0;
    await wait(500);
    const b = (await st())?.yaw ?? 0;
    return Math.abs(b - a);
  };
  R.speedYawLow = await yawDelta();
  await speedSlider.fill('4');
  await wait(400);
  dock = await dockValues();
  R.speedHighLabel = dock[0];
  if (R.speedHighLabel === R.speedLowLabel) fail('подпись скорости не обновилась');
  R.speedYawHigh = await yawDelta();
  // Калибровка: 0.63 рад против 0.18 рад за то же окно (~3.5×).
  if (R.speedYawHigh < R.speedYawLow * 2) {
    fail(
      `вращение не ускорилось: дельта yaw ${R.speedYawHigh.toFixed(3)} против ${R.speedYawLow.toFixed(3)}`,
    );
  }
  await shot('09-speed-after');

  // ===========================================================================
  // П.10 Частота импульсов: пульсация и всплески в логе участились.
  const pulseSlider = page.locator('.dock-slider input[type=range]').nth(2);
  // Доля PULSE в накопленной истории не годится: к этому моменту там лежат
  // сотни строк от прежних настроек. Меряем новые строки окна — снимок ключей,
  // окно, второй снимок; пульсовые отличаем классом-потомком .lv-pulse.
  const logSnapshot = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.log-line')].map(
        (e) => e.textContent + (e.querySelector('.lv-pulse') ? '¶' : ''),
      ),
    );
  const freshInWindow = async (windowMs) => {
    const a = new Set(await logSnapshot());
    await wait(windowMs);
    const b = await logSnapshot();
    let all = 0;
    let pulse = 0;
    for (const t of b) {
      if (a.has(t)) continue;
      all++;
      if (t.endsWith('¶')) pulse++;
    }
    return { all, pulse };
  };
  await pulseSlider.fill('1');
  await wait(2600); // выход на установившийся темп лога
  R.pulseWindowLow = await freshInWindow(3000);
  await shot('10-pulse-low');
  await pulseSlider.fill('4.5');
  await wait(2600);
  R.pulseWindowHigh = await freshInWindow(3000);
  // Калибровка: ~3 новых PULSE при 1 Гц против ~13 при 4.5 Гц за то же окно.
  if (R.pulseWindowHigh.pulse < Math.max(2, R.pulseWindowLow.pulse * 1.3)) {
    fail(
      `PULSE не участились: новых ${R.pulseWindowHigh.pulse} против ${R.pulseWindowLow.pulse}`,
    );
  }
  await shot('10-pulse-high');

  // ===========================================================================
  // П.11 Мышь над сценой: частицы расступаются, кольцо-подсказка видно.
  const sceneBox = await page.locator('.zone-scene').boundingBox();
  const cx = sceneBox.x + sceneBox.width / 2;
  const cy = sceneBox.y + sceneBox.height / 2;
  // Уводим курсор с холста: смещение обязано упасть.
  await page.mouse.move(8, 8);
  await wait(500);
  br = await bridge();
  R.offsetIdle = br.offsetMax;
  if (br.offsetMax > 5) fail(`смещение без курсора не падает: ${br.offsetMax} px`);
  await page.mouse.move(cx, cy);
  await wait(400);
  br = await bridge();
  R.offsetHover = br.offsetMax;
  if (br.offsetMax < 30) {
    fail(`частицы не расступаются: смещение ${br.offsetMax} px (< 30)`);
  }
  await shot('11-hover');

  // ===========================================================================
  // П.12 Клик по сцене: ударная волна расходится.
  // Пружина возврата недодемпфирована (калибровка: хвост от hover живёт ~2с),
  // поэтому ждём полного затухания, прежде чем мерять фон.
  await page.mouse.move(8, 8);
  await wait(2400);
  const idle = (await bridge()).offsetMax;
  if (idle > 12) fail(`фон смещения не затух: ${idle} px`);
  await page.mouse.click(cx, cy);
  await wait(120);
  const w1 = (await bridge()).offsetMax;
  await wait(130);
  const w2 = (await bridge()).offsetMax;
  R.waveOffset = Math.max(w1, w2);
  if (R.waveOffset < Math.max(30, idle * 2)) {
    fail(`волновой всплеск не виден: ${R.waveOffset} px против фона ${idle} px`);
  }
  await shot('12-wave');

  // ===========================================================================
  // П.13 Кнопка темы: светлый UI + замер контраста сцены; возврат.
  await page.locator('button[title="Переключить тему"]').click();
  await wait(500);
  const lightVars = await uiVars();
  br = await bridge();
  R.lightProbe = br.probe;
  if (lightVars.theme !== 'light') fail(`тема после клика ${lightVars.theme}`);
  const yBgD = luma('#07090e');
  const yInkD = luma('#c9d4e3');
  const dDark = Math.abs(yInkD - yBgD);
  if (br.probe) {
    const dLightScene = Math.abs(br.probe.inkLuma - br.probe.bgLuma);
    R.contrastDark = Math.round(dDark * 1000) / 1000;
    R.contrastLightScene = Math.round(dLightScene * 1000) / 1000;
    if (dLightScene < 0.25) fail(`контраст сцены в светлой теме ${dLightScene.toFixed(3)} < 0.25`);
    if (dLightScene < 0.7 * dDark) {
      fail(`светлая тема хуже 0.7 от тёмной: ${dLightScene.toFixed(3)} против ${(0.7 * dDark).toFixed(3)}`);
    }
  } else {
    fail('проба сцены недоступна для замера контраста');
  }
  await shot('13-light');
  await page.locator('button[title="Переключить тему"]').click();
  await wait(400);
  const backVars = await uiVars();
  if (backVars.theme !== 'dark') fail(`возврат в тёмную не состоялся: ${backVars.theme}`);

  // ===========================================================================
  // П.14 Кнопка «♪ Звук»: включилось, повторный клик выключил.
  const soundBtn = page.locator('button[data-sound]');
  await soundBtn.click();
  await wait(300);
  let snd = await page.evaluate(() => ({
    on: window.__audio.enabled(),
    ctx: window.__audio.contextCreated(),
    attr: document.querySelector('button[data-sound]').getAttribute('data-sound'),
    toggles: window.__audio.stats().toggles,
  }));
  if (!snd.on || !snd.ctx || snd.attr !== 'on') fail(`звук не включился: ${JSON.stringify(snd)}`);
  await shot('14-sound-on');
  await soundBtn.click();
  await wait(300);
  snd = await page.evaluate(() => ({
    on: window.__audio.enabled(),
    attr: document.querySelector('button[data-sound]').getAttribute('data-sound'),
    toggles: window.__audio.stats().toggles,
  }));
  if (snd.on || snd.attr !== 'off') fail(`повторный клик не выключил: ${JSON.stringify(snd)}`);
  R.soundToggles = snd.toggles;
  await shot('14-sound-off');

  // ===========================================================================
  // П.15 Виджеты отвечают на пресет и на частоту импульсов.
  const eqSel = '.zone-telemetry canvas';
  const widgetSums = async () => {
    const sels = await page.evaluate(() =>
      [...document.querySelectorAll('.zone-telemetry canvas')].map((c) => '.' + c.className),
    );
    return sels;
  };
  // Структурный ответ на пресет: Calm против Storm.
  await calmBtn.click();
  await waitMorph('widgets-calm');
  const sels = await widgetSums();
  const calmSums = [];
  for (const sel of sels) calmSums.push(await canvasSum(sel));
  await shot('15-widgets-calm');
  await stormBtn.click();
  await waitMorph('widgets-storm');
  const stormSums = [];
  for (const sel of sels) stormSums.push(await canvasSum(sel));
  R.widgetPresetDelta = calmSums.map((a, i) => Math.abs(a - stormSums[i]));
  if (R.widgetPresetDelta.some((d) => d < 50)) {
    fail(`виджет не заметно сменился при пресете: ${JSON.stringify(R.widgetPresetDelta)}`);
  }
  await shot('15-widgets-storm');
  // Частота импульсов: виджеты оживают быстрее (дрейф за окно больше).
  const motionAt = async () => {
    const a = [];
    for (const sel of sels) a.push(await canvasSum(sel));
    await wait(700);
    const b = [];
    for (const sel of sels) b.push(await canvasSum(sel));
    return a.map((x, i) => Math.abs(x - b[i]));
  };
  await pulseSlider.fill('1');
  await wait(1200);
  const mLow = await motionAt();
  await pulseSlider.fill('4.5');
  await wait(1200);
  const mHigh = await motionAt();
  R.widgetMotionLow = mLow;
  R.widgetMotionHigh = mHigh;
  if (mHigh.reduce((s, x) => s + x, 0) < mLow.reduce((s, x) => s + x, 0)) {
    fail(`виджеты не оживают с частотой: ${JSON.stringify({ low: mLow, high: mHigh })}`);
  }

  // ===========================================================================
  // П.16 Связи вблизи: мерцают (дрейф кадра), при фокусе — толще со свечением.
  await overBtn.click(); // Overclock: плотная сеть для наблюдения связей
  await wait(1200);
  const flick = [];
  for (let i = 0; i < 3; i++) {
    flick.push((await scenePix()).sum);
    await wait(220);
  }
  R.linkFlickerDelta = Math.max(...flick) - Math.min(...flick);
  if (R.linkFlickerDelta === 0) fail('связи не мерцают: кадр стоит');
  // Фокус узла: связи кластера получают бегущий пунктир со свечением.
  // Целый кадр мерить lit нельзя — акцент сцены темнеет под hue узла и волны
  // гуляют по кадру (калибровка: ×0.75 на единственном замере). Структурная
  // мера — счётчик фокусных связей в телеметрии кадра.
  R.focusLinksBefore = (await st())?.focusLinks ?? null;
  if (R.focusLinksBefore !== 0) {
    fail(`до клика уже есть подсветка связей: ${R.focusLinksBefore}`);
  }
  await nx03.click();
  await wait(500);
  R.focusLinksAfter = (await st())?.focusLinks ?? null;
  if (!R.focusLinksAfter || R.focusLinksAfter < 5) {
    fail(`связи фокуса не подсветились: focusLinks ${R.focusLinksAfter}`);
  }
  await shot('16-links-focus');
  await nx03.click();
  await wait(400);

  // ===========================================================================
  // П.18 Число частиц 60 и 400: силуэт сохраняется, приборы согласованы.
  const partSlider = page.locator('.dock-slider input[type=range]').nth(3);
  await calmBtn.click(); // сфера как эталон формы
  await waitMorph('p18-calm');
  const base = await pix3();
  br = await bridge();
  R.binsAtBase = { depthBins: br.depthBinsLen, centroids: br.centroidsLen };
  if (br.depthBinsLen !== 48 || br.centroidsLen !== 16) {
    fail(`приборы не согласованы: bins ${br.depthBinsLen}, centroids ${br.centroidsLen}`);
  }
  await partSlider.fill('60');
  await wait(1000);
  const p60 = await pix3();
  br = await bridge();
  R.selAtP60 = br.activeNodes?.length ?? null;
  // Прореживание видимо, но не линейно по P: глоу и связи держат кадр
  // (калибровка: ~0.76 от базового lit). Требуем падения даже в самом
  // ярком из трёх кадров — фаза мерцания одиночный кадр качала сильнее.
  if (p60.litMax >= base.lit * 0.95) {
    fail(`при P=60 сцена не поредела: litMax ${p60.litMax} против ${base.lit}`);
  }
  // Силуэт: габарит облака держится в пределах ~15% кадра.
  const driftX = Math.abs(p60.minX - base.minX) + Math.abs(p60.maxX - base.maxX);
  const driftY = Math.abs(p60.minY - base.minY) + Math.abs(p60.maxY - base.maxY);
  R.silhouetteDriftP60 = { x: driftX, y: driftY };
  if (driftX > base.w * 0.15 || driftY > base.h * 0.15) {
    fail(`силуэт при P=60 расползся: ${JSON.stringify(R.silhouetteDriftP60)}`);
  }
  await shot('18-p60');
  await partSlider.fill('400');
  await wait(1200);
  const p400 = await pix3();
  br = await bridge();
  R.selAtP400 = br.activeNodes?.length ?? null;
  // Уплотнение требуем даже в самом тусклом из трёх кадров.
  if (p400.litMin <= base.lit) fail(`при P=400 сцена не уплотнилась: litMin ${p400.litMin}`);
  if (R.selAtP60 !== R.selAtP400) {
    fail(`выбор узлов поплыл при смене P: ${R.selAtP60} → ${R.selAtP400}`);
  }
  const driftX4 = Math.abs(p400.minX - base.minX) + Math.abs(p400.maxX - base.maxX);
  const driftY4 = Math.abs(p400.minY - base.minY) + Math.abs(p400.maxY - base.maxY);
  R.silhouetteDriftP400 = { x: driftX4, y: driftY4 };
  if (driftX4 > base.w * 0.15 || driftY4 > base.h * 0.15) {
    fail(`силуэт при P=400 расползся: ${JSON.stringify(R.silhouetteDriftP400)}`);
  }
  await shot('18-p400');

  // ===========================================================================
  // Детектор обводок (ACCEPTANCE «обводок-колец нет»): самопроверка на
  // синтетике — кольцо ловится, точки молчат; на живой сцене колец нет.
  const ringScan = () =>
    page.evaluate(() => {
      // Ищем тонкие замкнутые обводки: пиксель акцентного штриха, внутри
      // компоненты которых есть «дыра» (пустой центр).
      const c = document.querySelector('.zone-scene canvas');
      if (!c) return { rings: 0 };
      const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const w = c.width;
      const h = c.height;
      const stroke = (i) => x[i * 4 + 3] > 8 && Math.abs(x[i * 4] - x[i * 4 + 1]) > 60;
      const seen = new Uint8Array(w * h);
      let rings = 0;
      for (let i = 0; i < w * h; i++) {
        if (!stroke(i) || seen[i]) continue;
        // BFS по компоненте с ограничением размера.
        const q = [i];
        seen[i] = 1;
        let minx = 1e9;
        let maxx = -1;
        let miny = 1e9;
        let maxy = -1;
        let n = 0;
        while (q.length && n < 20000) {
          const cur = q.pop();
          n++;
          const px = cur % w;
          const py = (cur / w) | 0;
          if (px < minx) minx = px;
          if (px > maxx) maxx = px;
          if (py < miny) miny = py;
          if (py > maxy) maxy = py;
          for (const d of [-1, 1, -w, w]) {
            const nb = cur + d;
            if (nb >= 0 && nb < w * h && !seen[nb] && stroke(nb)) {
              seen[nb] = 1;
              q.push(nb);
            }
          }
        }
        // Компонента похожа на кольцо: широкая, но не сплошная — в bbox есть
        // незакрашенный центр при заметной ширине.
        const bw = maxx - minx + 1;
        const bh = maxy - miny + 1;
        if (bw > 12 && bh > 12 && bw <= 40 && bh <= 40) {
          const cxi = ((minx + maxx) / 2) | 0;
          const cyi = ((miny + maxy) / 2) | 0;
          let hole = true;
          for (let r = 1; r < Math.min(bw, bh) / 3; r++) {
            if (stroke((cyi * w + cxi) - r) || stroke((cyi * w + cxi) + r)) {
              hole = false;
              break;
            }
          }
          if (hole) rings++;
        }
      }
      return { rings };
    });
  // Самопроверка на синтетике: отдельная страница с чистым холстом. Функцию
  // через evaluate не передать — режим рисования идёт строкой.
  const synth = await browser.newPage({ viewport: { width: 400, height: 300 } });
  await synth.setContent('<canvas id="c" width="400" height="300"></canvas>');
  const selfCheck = async (mode) =>
    synth.evaluate(
      (mode) => {
        const c = document.getElementById('c');
        const ctx = c.getContext('2d');
        // Каждый режим рисуют на чистом холсте: иначе кольцо из предыдущего
        // режима остаётся в кадре и точкам «мешает» молчать.
        ctx.clearRect(0, 0, c.width, c.height);
        if (mode === 'ring') {
          ctx.strokeStyle = '#00f0ff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          // Обводка вокруг частицы — мелкая: эталонный контур того же порядка,
          // что и точки из второй ветки (иначе петли сетки связей, крупные
          // кольца волн и курсорная подсказка попадают в один счёт).
          ctx.arc(200, 150, 12, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.fillStyle = '#00f0ff';
          for (const [x, y] of [
            [100, 80],
            [220, 190],
            [300, 90],
          ]) {
            ctx.beginPath();
            ctx.arc(x, y, 7, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        // Тот же алгоритм, что в ringScan — копия.
        const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const w = c.width;
        const h = c.height;
        const stroke = (i) => x[i * 4 + 3] > 8 && Math.abs(x[i * 4] - x[i * 4 + 1]) > 60;
        const seen = new Uint8Array(w * h);
        let rings = 0;
        for (let i = 0; i < w * h; i++) {
          if (!stroke(i) || seen[i]) continue;
          const q = [i];
          seen[i] = 1;
          let minx = 1e9;
          let maxx = -1;
          let miny = 1e9;
          let maxy = -1;
          while (q.length) {
            const cur = q.pop();
            const px = cur % w;
            const py = (cur / w) | 0;
            if (px < minx) minx = px;
            if (px > maxx) maxx = px;
            if (py < miny) miny = py;
            if (py > maxy) maxy = py;
            for (const d of [-1, 1, -w, w]) {
              const nb = cur + d;
              if (nb >= 0 && nb < w * h && !seen[nb] && stroke(nb)) {
                seen[nb] = 1;
                q.push(nb);
              }
            }
          }
          const bw = maxx - minx + 1;
          const bh = maxy - miny + 1;
          if (bw > 12 && bh > 12 && bw <= 40 && bh <= 40) {
            const cxi = ((minx + maxx) / 2) | 0;
            const cyi = ((miny + maxy) / 2) | 0;
            let hole = true;
            for (let r = 1; r < Math.min(bw, bh) / 3; r++) {
              if (stroke((cyi * w + cxi) - r) || stroke((cyi * w + cxi) + r)) {
                hole = false;
                break;
              }
            }
            if (hole) rings++;
          }
        }
        return { rings };
      },
      mode,
    );
  const ringOnSynthetic = await selfCheck('ring');
  const dotsOnSynthetic = await selfCheck('dots');
  R.ringSelfCheck = { ring: ringOnSynthetic.rings, dots: dotsOnSynthetic.rings };
  if (ringOnSynthetic.rings < 1) fail('детектор обводок не ловит кольцо на синтетике');
  if (dotsOnSynthetic.rings !== 0) fail('детектор обводок даёт ложное срабатывание на точках');
  await synth.close();
  // Живая сцена: волны и курсорное кольцо — не обводки, но детектор формы
  // видит в них «бублики». Глушим пульс до минимума, ждём полного затухания
  // смещений (жизнь волны ~1с) и сканируем в тихом окне между импульсами;
  // курсор в этот момент над доком, подсказка скрыта.
  const pulseMin = await pulseSlider.evaluate((e) => String(e.min));
  await pulseSlider.fill(pulseMin);
  let quiet = false;
  for (let i = 0; i < 24 && !quiet; i++) {
    const off = (await st())?.offsetMax ?? 0;
    if (off < 4) quiet = true;
    else await wait(400);
  }
  if (!quiet) fail('не дождались тихого окна без волн для скана обводок');
  const liveRings = await ringScan();
  R.liveRings = liveRings.rings;
  if (liveRings.rings > 0) fail(`на живой сцене найдены обводки-кольца: ${liveRings.rings}`);

  // ===========================================================================
  // П.19 Сборка открывается из своей папки: относительные пути, ноль 404.
  const indexHtml = await readFile(path.join(dist, 'index.html'), 'utf8');
  const refs = [...indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  R.assetRefs = refs;
  if (refs.some((r) => r.startsWith('/') || /^https?:/.test(r))) {
    fail(`абсолютные пути к ресурсам: ${JSON.stringify(refs)}`);
  }
  const assetFiles = refs
    .filter((r) => r.includes('assets/'))
    .map((r) => r.replace(/^\.?\//, ''));
  R.assetChecks = [];
  for (const f of assetFiles) {
    const st = await page.evaluate(async ([f]) => {
      const res = await fetch(f);
      return res.status;
    }, [f]);
    R.assetChecks.push({ file: f, status: st });
    if (st !== 200) fail(`ресурс не отдаётся из вложенного пути: ${f} → ${st}`);
  }
  if (!assetFiles.length) fail('в index.html нет ссылок на assets/*');

  // ===========================================================================
  // П.20 Pages-паритет: та же сборка по префиксу /runs/.../dist/ живёт так же.
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors2 = [];
  page2.on('console', (m) => m.type() === 'error' && errors2.push(m.text()));
  page2.on('pageerror', (e) => errors2.push(String(e)));
  await page2.goto(`http://127.0.0.1:${port}${PAGES_PREFIX}/`, { waitUntil: 'load' });
  await wait(4000);
  const zones2 = await page2.evaluate(
    () =>
      document.querySelectorAll(
        '.zone-header,.zone-dock,.zone-inspector,.zone-scene,.zone-telemetry',
      ).length,
  );
  if (zones2 !== 5) fail(`Pages-вариант: зон ${zones2}`);
  const lit2 = await page2.evaluate(() => {
    const c = document.querySelector('.zone-scene canvas');
    if (!c) return 0;
    const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 3; i < x.length; i += 4) if (x[i] > 8) lit++;
    return lit;
  });
  R.pagesLit = lit2;
  if (lit2 < 500) fail(`Pages-вариант: сцена пуста (${lit2})`);
  await page2.screenshot({ path: path.join(outDir, 'ct-20-pages.png') });
  await page2.close();
  if (errors2.length) fail(`ошибки консоли на Pages-варианте: ${errors2.slice(0, 3).join('; ')}`);

  // ===========================================================================
  // П.17 Консоль браузера: ноль ошибок на всём пути прокликивания.
  R.consoleErrors = errors;
  if (errors.length) fail(`ошибки консоли: ${errors.slice(0, 5).join('; ')}`);

  R.fails = fails;
  console.log('clickthrough:', JSON.stringify(R));
  // Провалы повторно в конце stdout: каскад сохраняет лишь хвост вывода,
  // и строка среди живого лога доходит до отчёта вердикта в обрезанном виде.
  if (fails.length) console.log('ПРОВАЛЫ:', JSON.stringify(fails));
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(outDir, 'ct-report.json'), JSON.stringify(R, null, 2), 'utf8');
if (failed) process.exit(1);
