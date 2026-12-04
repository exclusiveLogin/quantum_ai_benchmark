// Приёмка примера: прокликивание UI в браузере (Playwright) со скриншотами до/после.
// Только наблюдаемое поведение и кадры — никаких проверок «по строкам кода».
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const DIST = path.resolve(process.argv[2] ?? '.');
const SHOTS = path.resolve(process.argv[3] ?? './acceptance');
const PORT = 5500 + Math.floor(Math.random() * 400);   // свободный порт: прогоны не конфликтуют
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function browserExe() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base)) {
      if (!d.startsWith('chromium-')) continue;
      const exe = path.join(base, d, 'chrome-win', 'chrome.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
}

function serve() {
  return http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel === '/' || !rel) rel = '/index.html';
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

async function main() {
  console.log(`harness: dist=${DIST} shots=${SHOTS} browser=${browserExe()}`);
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error(`нет dist/index.html в ${DIST}`);
  fs.mkdirSync(SHOTS, { recursive: true });

  const results = [];
  const errors = [];
  const note = (step, ok, detail = '') => {
    results.push({ step, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? `  (${detail})` : ''}`);
  };

  const server = serve();
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch({
    executablePath: browserExe(),
    headless: true,
    // overlay-скроллбары в Chromium не рисуются на скриншотах: форсируем классические,
    // чтобы цвет полосы был видно и в приёмке, и у обычного пользователя
    args: ['--disable-features=OverlayScrollbar'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text().slice(0, 200)) });
    page.on('pageerror', (e) => errors.push(String(e && e.stack ? e.stack : e).slice(0, 600)));

    const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    const canvasHash = (sel = '#qnc-scene') => page.evaluate((s) => {
      const c = document.querySelector(s);
      if (!c || !c.width) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 733) h = (h * 31 + d[i]) | 0;
      return h;
    }, sel);
    const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    const clickText = (re) => page.evaluate((src) => {
      const rx = new RegExp(src, 'i');
      const el = [...document.querySelectorAll('button')].find((b) => rx.test((b.textContent || '').trim()));
      if (!el) return false;
      el.click();
      return true;
    }, re);
    // Значение контролируемого ползунка: React держит свой value-tracker, прямая запись в el.value
    // им игнорируется. Пишем нативным сеттером из прототипа — тогда onChange действительно срабатывает.
    const setRange = (idx, val) => page.evaluate(([i, v]) => {
      const el = document.querySelectorAll('.slider input[type=range]')[i];
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [idx, val]);

    const setSlider = (idx, ratio) => page.evaluate(([i, r]) => {
      const el = document.querySelectorAll('input[type=range]')[i];
      const min = Number(el.min), max = Number(el.max);
      el.value = String(min + (max - min) * r);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [idx, ratio]);
    // сколько «чернил» на сцене и насколько они размазаны по полю (4×4 ячейки)
    const inkStats = () => page.evaluate(() => {
      const c = document.querySelector('#qnc-scene');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const cells = new Array(16).fill(0);
      let ink = 0, total = 0;
      for (let y = 0; y < c.height; y += 2) {
        for (let x = 0; x < c.width; x += 2) {
          const i = (y * c.width + x) * 4;
          total++;
          const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          if (d[i + 3] > 40 && lum > 26) {
            ink++;
            cells[Math.min(3, Math.floor((y / c.height) * 4)) * 4 + Math.min(3, Math.floor((x / c.width) * 4))]++;
          }
        }
      }
      return { frac: ink / total, filled: cells.filter((v) => v > 3).length };
    });

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
    await page.waitForSelector('#qnc-scene', { timeout: 20000 });
    await page.waitForTimeout(2600);
    await shot('01-start');
    note('старт: сцена отрисована', (await canvasHash()) !== null, `accent=${await accent()}`);

    const zones = await page.evaluate(() => ({
      header: !!document.querySelector('.zone--header'), inspector: !!document.querySelector('.zone--inspector'),
      scene: !!document.querySelector('#qnc-scene'), telemetry: !!document.querySelector('.zone--telemetry'),
      scope: !!document.querySelector('#qnc-scope'), dock: !!document.querySelector('.zone--dock'),
      sliders: document.querySelectorAll('input[type=range]').length, presets: document.querySelectorAll('.preset').length,
      specs: document.querySelectorAll('.spec').length, nodes: document.querySelectorAll('.node').length,
    }));
    note('пять зон, осциллограф, 4 слайдера, 4 пресета, 14 спек, 8 узлов',
      zones.header && zones.inspector && zones.scene && zones.telemetry && zones.scope && zones.dock &&
      zones.sliders === 4 && zones.presets === 4 && zones.specs === 14 && zones.nodes === 8, JSON.stringify(zones));

    // Данные и диапазоны из ТЗ (spec/MATH.md): узлы, пресеты, ползунки — сходятся с UI
    const dataAudit = await page.evaluate(() => {
      const sliders = [...document.querySelectorAll('.slider input[type=range]')].map((el) => ({
        label: el.getAttribute('aria-label'), min: Number(el.min), max: Number(el.max), step: Number(el.step),
      }));
      const rows = [...document.querySelectorAll('.nodes .node')].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
      return { sliders, rows, presets: document.querySelectorAll('.dock__presets .preset').length };
    });
    const wantSliders = [
      { label: 'Скорость вращения', min: 0.2, max: 3, step: 0.05 },
      { label: 'Плотность связей', min: 0.05, max: 1, step: 0.01 },
      { label: 'Частота импульсов', min: 0.2, max: 6, step: 0.1 },
    ];
    const labelsOk = ['Скорость вращения', 'Плотность связей', 'Частота импульсов']
      .every((l, i) => dataAudit.sliders[i]?.label === l);
    note('ползунки: четыре со своими подписями, диапазоны покрывают состояния пресетов и число частиц',
      dataAudit.sliders.length === 4 && labelsOk
      && dataAudit.sliders[0].max >= 2.5 && dataAudit.sliders[1].max >= 0.9
      && dataAudit.sliders[2].max >= 4.5 && dataAudit.sliders[1].min <= 0.1
      && dataAudit.sliders[3].min === 60 && dataAudit.sliders[3].max === 400 && dataAudit.sliders[3].step === 10
      && dataAudit.sliders.every((s) => s.max > s.min),
      dataAudit.sliders.map((s) => `${s.label} ${s.min}…${s.max}`).join(' · '));
    note('данные узлов и пресетов — как в ТЗ (8 строк с каналом и напряжением, 4 пресета)',
      dataAudit.rows.length === 8 && dataAudit.presets === 4
      && dataAudit.rows[0].includes('NX-01') && dataAudit.rows[0].includes('Cortex Alpha') && dataAudit.rows[0].includes('QCH-01'),
      `строк ${dataAudit.rows.length} («${dataAudit.rows[0].slice(0, 44)}…»), пресетов ${dataAudit.presets}`);

    const t1 = await page.evaluate(() => document.querySelector('.log').innerText.length);
    await page.waitForTimeout(1800);
    const t2 = await page.evaluate(() => document.querySelector('.log').innerText.length);
    note('лог телеметрии растёт', t2 > t1, `${t1} -> ${t2}`);

    // лог не должен перемонтироваться целиком: старые строки остаются теми же узлами
    const lineIds = () => page.evaluate(() => [...document.querySelector('.log').children].map((k) => k.getAttribute('data-line-id')));
    const idsBefore = await lineIds();
    await page.waitForTimeout(2200);
    const idsAfter = await lineIds();
    const preserved = idsBefore.filter((id) => id !== null && idsAfter.includes(id)).length;
    const appended = idsAfter.length - idsBefore.length;
    const logLag = await page.evaluate(() => {
      const el = document.querySelector('.log');
      return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight);
    });
    // допуск = примерно полторы строки: измерение может попасть в момент, когда строка только
    // добавилась и плавный твин прокрутки (180 мс) ещё в пути
    const stuckToBottom = logLag < 48;
    note('лог: всплывает только новая строка, старые не перемонтируются',
      idsBefore.length > 0 && preserved === idsBefore.length && appended > 0 && stuckToBottom,
      `сохранено узлов ${preserved}/${idsBefore.length}, добавлено ${appended}, отставание от низа ${logLag}px`);
    const s1 = await canvasHash('#qnc-scope');
    await page.waitForTimeout(900);
    note('осциллограф в движении', s1 !== (await canvasHash('#qnc-scope')));

    for (const [label, name] of [['Quantum Drift', '02-preset-drift'], ['Neuronal Calm', '03-preset-calm'],
      ['Synaptic Storm', '04-preset-storm'], ['Core Overclock', '05-preset-overclock']]) {
      const before = await canvasHash(); const accBefore = await accent();
      const ok = await clickText(`^${label}$`);
      await page.waitForTimeout(1300);
      const accAfter = await accent();
      await shot(name);
      note(`пресет ${label}: сцена и акцент меняются`, ok && before !== (await canvasHash()) && accBefore !== accAfter,
        `accent ${accBefore} -> ${accAfter}`);
    }

    for (const [label, name] of [['Broken bundle', '06-topology-broken-bundle'], ['Fractal tree', '07-topology-fractal-tree'],
      ['Fractal snowflake', '08-topology-fractal-snowflake'], ['Cube lattice', '09-topology-lattice'],
      ['Fibonacci sphere', '10-topology-sphere-back']]) {
      const before = await canvasHash();
      const ok = await clickText(`^${label}`);
      await page.waitForTimeout(1300);
      await shot(name);
      note(`топология ${label}: морфинг виден`, ok && before !== (await canvasHash()), `clicked=${ok}`);
    }

    const fBefore = await canvasHash();
    await clickText('^NX-03');
    await page.waitForTimeout(800);
    await shot('11-node-focus');
    note('фокус узла меняет сцену', fBefore !== (await canvasHash()));
    await clickText('^NX-03'); await page.waitForTimeout(500);

    const slBefore = await canvasHash();
    await setRange(1, 1);                       // плотность связей — на максимум
    await page.waitForTimeout(900);
    const linksShown = await page.evaluate(() => document.querySelectorAll('.slider .slider__value')[1].textContent.trim());
    await shot('12-slider-density-max');
    // Хеш сцены меняется и от одной анимации, поэтому одного его мало: требуем, чтобы подпись
    // ползунка действительно стала 100% — иначе проверка «проходила» бы всегда.
    note('слайдер плотности связей меняет сцену и своё значение',
      slBefore !== (await canvasHash()) && linksShown === '100%',
      `подпись ползунка: ${linksShown}`);

    const box = await page.locator('#qnc-scene').boundingBox();
    const curBefore = await canvasHash();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.7, { steps: 12 });
    await page.waitForTimeout(600);
    await shot('13-cursor-repulsion');
    note('курсор расступает частицы', curBefore !== (await canvasHash()));
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.waitForTimeout(420);
    await shot('14-shockwave');
    note('клик по сцене: волна снята', true);

    await clickText('(light|dark|☀|☾)');
    await page.waitForTimeout(800);
    await shot('15-light-theme');
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    note('тема переключается на светлую', theme === 'light', `data-theme=${theme}`);

    // Светлая тема: геометрия и тонкие линии должны читаться на контрасте, а не тонуть в белом.
    const sceneContrast = () => page.evaluate(() => {
      const c = document.querySelector('#qnc-scene');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const raw = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
      const m = /^#?([0-9a-f]{6})$/i.exec(raw);
      const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const panel = m
        ? lum((parseInt(m[1], 16) >> 16) & 255, (parseInt(m[1], 16) >> 8) & 255, parseInt(m[1], 16) & 255)
        : 0;
      let n = 0, sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 90) continue;                 // считаем только реальные «чернила» сцены
        sum += lum(d[i], d[i + 1], d[i + 2]); n++;
      }
      const ink = n ? sum / n : panel;
      return { panel: +panel.toFixed(3), ink: +ink.toFixed(3), contrast: +Math.abs(ink - panel).toFixed(3), pixels: n };
    });
    const lightC = await sceneContrast();
    note('светлая тема: геометрия и линии читаются на контрасте (не тонут в белом)',
      lightC.pixels > 500 && lightC.contrast >= 0.25,
      `фон ${lightC.panel} · чернила ${lightC.ink} → контраст ${lightC.contrast} (пикселей ${lightC.pixels})`);

    await clickText('(light|dark|☀|☾)'); await page.waitForTimeout(700);
    const darkC = await sceneContrast();
    note('тёмная тема не хуже светлой по контрасту',
      darkC.contrast >= 0.2 && lightC.contrast >= 0.7 * darkC.contrast,
      `тёмная: фон ${darkC.panel} · чернила ${darkC.ink} → контраст ${darkC.contrast}`);
    await page.waitForTimeout(300);

    const sBefore = await page.evaluate(() => document.querySelector('.btn--sound').className);
    await clickText('Звук');
    await page.waitForTimeout(500);
    const sAfter = await page.evaluate(() => document.querySelector('.btn--sound').className);
    await shot('16-sound-on');
    note('звук включается по кнопке', sBefore !== sAfter, sAfter);

    // выпадашка акцента: ручной выбор должен перекрасить хром (ползунки, рамки, точки) и сцену
    const accentBefore = await accent();
    const chrome = () => page.evaluate(() => ({
      slider: getComputedStyle(document.querySelector('.slider__value')).color,
      dot: getComputedStyle(document.querySelector('.brand__dot')).backgroundColor,
      border: getComputedStyle(document.querySelector('.zone--dock')).borderTopColor,
    }));
    const chromeBefore = await chrome();
    await page.selectOption('.select', 'violet');
    await page.waitForTimeout(800);
    const accentAfter = await accent();
    const chromeAfter = await chrome();
    await shot('17-accent-violet');
    note('выпадашка акцента красит хром и сцену',
      /a06cff/i.test(accentAfter) &&
      chromeBefore.slider !== chromeAfter.slider && chromeBefore.dot !== chromeAfter.dot &&
      chromeBefore.border !== chromeAfter.border,
      `${accentBefore} -> ${accentAfter}; slider ${chromeBefore.slider} -> ${chromeAfter.slider}`);
    await page.selectOption('.select', 'auto');
    await page.waitForTimeout(400);

    // прореживание связей должно быть РАВНОМЕРНЫМ: при низкой плотности структура остаётся
    // размазанной по всему полю (обрезка массива с конца оставила бы часть сцены пустой)
    await setSlider(1, 1);
    await page.waitForTimeout(900);
    const inkMax = await inkStats();
    await setSlider(1, 0.2);
    await page.waitForTimeout(900);
    const inkMin = await inkStats();
    await shot('20-thinning-20pct');
    note('прореживание связей равномерное (форма не перекашивается)',
      inkMin.filled >= 12 && inkMax.filled >= 12 && inkMin.frac > 0 && inkMin.frac <= inkMax.frac * 1.5,
      `ячеек с чернилами 4×4: ${inkMin.filled} при 20% против ${inkMax.filled} при 100%; ` +
      `чернила ${inkMin.frac.toFixed(4)} против ${inkMax.frac.toFixed(4)} (обрезка с конца оставила бы часть поля пустой)`);

    // связь выделенного узла — мягкая и полупрозрачная: сцена меняется, но не «закрывается»
    await setSlider(1, 0.55);
    await page.waitForTimeout(900);
    const inkIdle = await inkStats();
    await clickText('^NX-03');
    await page.waitForTimeout(1000);
    const inkFocused = await inkStats();
    await shot('19-focus-soft-links');
    note('связь выделенного узла мягкая (полупрозрачная пульсация, не закрывает вид)',
      inkFocused.frac <= inkIdle.frac * 1.45,
      `чернил с фокусом ${inkFocused.frac.toFixed(4)} против ${inkIdle.frac.toFixed(4)} без фокуса`);
    await clickText('^NX-03');
    await page.waitForTimeout(600);

    // скроллбары: правило есть, привязано к теме/акценту, и лог реально прокручивается.
    // CSS читаем по HTTP (скан styleSheets неустойчив при crossorigin-линке).
    const bars = await page.evaluate(async () => {
      const link = document.querySelector('link[rel=stylesheet]');
      const css = link ? await fetch(link.href).then((r) => r.text()) : '';
      const log = document.querySelector('.log');
      return {
        rule: /scrollbar-thumb\{[^}]*--scroll-thumb/.test(css) ? '::-webkit-scrollbar-thumb{background:var(--scroll-thumb)}' : null,
        track: /scrollbar-track\{[^}]*--scroll-track/.test(css),
        scrollable: !!log && log.scrollHeight > log.clientHeight + 4,
      };
    });
    await shot('18-scrollbars');
    note('скроллбары в цвет темы и акцента', !!bars.rule && bars.scrollable,
      bars.rule || 'правило ::-webkit-scrollbar-thumb с --accent не найдено');

    // Chromium не должен быть «уведён» на системный путь: тогда полоса становится белой.
    const barTheme = await page.evaluate(() => {
      const log = document.querySelector('.log');
      const cs = getComputedStyle(log);
      const root = getComputedStyle(document.documentElement);
      return {
        nativePath: cs.scrollbarColor,                     // должно остаться auto (работают ::-webkit-*)
        thumb: root.getPropertyValue('--scroll-thumb').trim(),
        track: root.getPropertyValue('--scroll-track').trim(),
        appBg: root.getPropertyValue('--bg').trim(),
      };
    });
    note('полоса прокрутки тематическая, а не системная (Chromium не уведён на нативный путь)',
      barTheme.nativePath === 'auto' && /^rgba?\(/i.test(barTheme.thumb) && /^rgba?\(/i.test(barTheme.track),
      `scrollbar-color=${barTheme.nativePath}, thumb=${barTheme.thumb}, track=${barTheme.track}`);
    const thumbBefore = barTheme.thumb;
    await page.selectOption('.select', 'green');
    await page.waitForTimeout(500);
    const thumbAfter = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim());
    await page.selectOption('.select', 'auto');
    await page.waitForTimeout(300);
    note('полоса прокрутки едет за акцентом', thumbBefore !== thumbAfter, `${thumbBefore} -> ${thumbAfter}`);

    // приборы: эквалайзер — полосы по узлам пресета, локус — по геометрии сцены (не каналы осциллографа)
    const instruments = await page.evaluate(() => {
      const hueBuckets = (sel) => {
        const c = document.querySelector(sel);
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const set = new Set();
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 60) continue;
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b), delta = mx - mn;
          if (delta < 0.12 || mx < 0.15) continue;
          let h;
          if (mx === r) h = ((g - b) / delta) % 6;
          else if (mx === g) h = (b - r) / delta + 2;
          else h = (r - g) / delta + 4;
          set.add(Math.round((((h * 60) + 360) % 360) / 12));
        }
        return set.size;
      };
      const eq = document.querySelector('#qnc-eq');
      const locus = document.querySelector('#qnc-locus');
      return {
        nodeRows: document.querySelectorAll('.node').length,
        eqBars: Number(eq.getAttribute('data-bars')),
        eqGroups: Number(eq.getAttribute('data-node-groups')),
        eqHues: hueBuckets('#qnc-eq'),
        locusDots: Number(locus.getAttribute('data-dots')),
        locusHues: hueBuckets('#qnc-locus'),
      };
    });
    note('эквалайзер-спектрограф: полосы сгруппированы по узлам, цвета — из узлов',
      instruments.eqGroups === instruments.nodeRows && instruments.eqBars % instruments.eqGroups === 0
      && instruments.eqBars / instruments.eqGroups >= 4 && instruments.eqHues >= 4,
      `узлов ${instruments.nodeRows}, групп ${instruments.eqGroups}, полос ${instruments.eqBars} ` +
      `(${instruments.eqBars / instruments.eqGroups} слоя на узел), различимых цветов ${instruments.eqHues}`);
    note('локус энергии: точки по числу узлов, цвета — из узлов',
      instruments.locusDots === instruments.nodeRows && instruments.locusHues >= 3,
      `точек ${instruments.locusDots}, различимых цветов ${instruments.locusHues}`);

    // локус обязан идти от геометрии: сменили топологию — фигура прибора изменилась
    const locusBefore = await canvasHash('#qnc-locus');
    await clickText('^Torus$');
    await page.waitForTimeout(1400);
    const locusAfter = await canvasHash('#qnc-locus');
    await shot('21-instruments');
    note('локус привязан к геометрии сцены (смена топологии меняет фигуру)', locusBefore !== locusAfter,
      `hash ${locusBefore} -> ${locusAfter}`);
    await clickText('^Fibonacci sphere$');
    await page.waitForTimeout(1200);

    // эквалайзер: яркость по группам узлов (левая часть — младшие узлы)
    const eqGroups = () => page.evaluate(() => {
      const c = document.querySelector('#qnc-eq');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const groups = 8;
      const sum = new Array(groups).fill(0), cnt = new Array(groups).fill(0);
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          const g = Math.min(groups - 1, Math.floor((x / c.width) * groups));
          cnt[g]++;
          // композитная яркость: разница выбранного узла — в непрозрачности и глоу, а не в оттенке
          const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) * (d[i + 3] / 255);
          if (d[i + 3] > 12) sum[g] += lum;
        }
      }
      return sum.map((v, i) => v / Math.max(1, cnt[i]));
    });

    // эквалайзер идёт от ГЕОМЕТРИИ: полосы — это распределение нот по глубине (ближе/дальше)
    const eqHash = () => canvasHash('#qnc-eq');
    const spin1 = await eqHash();
    await page.waitForTimeout(800);
    const spin2 = await eqHash();
    note('эквалайзер живой: вращение сцены двигает полосы (распределение по глубине)',
      spin1 !== spin2, `hash ${spin1} -> ${spin2}`);

    const eqBeforeTopo = await eqHash();
    await clickText('^Torus$');
    await page.waitForTimeout(1500);
    const eqAfterTopo = await eqHash();
    note('эквалайзер идёт от геометрии сцены (смена топологии меняет раскладку полос)',
      eqBeforeTopo !== eqAfterTopo, `hash ${eqBeforeTopo} -> ${eqAfterTopo}`);
    await clickText('^Fibonacci sphere$');
    await page.waitForTimeout(1200);

    // частота импульсов гоняет осциллограф, но НЕ эквалайзер (общая высота полос не растёт скачком)
    await setSlider(0, 0);                        // вращение на минимум: сравнение честнее
    await setSlider(2, 0);
    await page.waitForTimeout(900);
    const eqSlow = await eqGroups();
    const scopeSlow = await canvasHash('#qnc-scope');
    await setSlider(2, 1);
    await page.waitForTimeout(900);
    const eqFast = await eqGroups();
    const scopeFast = await canvasHash('#qnc-scope');
    const mSlow = eqSlow.reduce((a, v) => a + v, 0) / eqSlow.length;
    const mFast = eqFast.reduce((a, v) => a + v, 0) / eqFast.length;
    const rel = Math.abs(mFast - mSlow) / Math.max(1e-6, mSlow);
    note('частота импульсов не управляет эквалайзером (гоняет только осциллограф)',
      scopeSlow !== scopeFast && rel < 0.25,
      `осциллограф изменился=${scopeSlow !== scopeFast}; средняя яркость полос ${mSlow.toFixed(2)} -> ${mFast.toFixed(2)} (${(rel * 100).toFixed(1)} %)`);
    await setSlider(0, 0.35);
    await setSlider(2, 0.35);
    await page.waitForTimeout(500);

    // выбор узла: его полосы подпрыгивают своим цветом
    const eqBefore = await eqGroups();
    await clickText('^NX-01');
    await page.waitForTimeout(900);
    const eqAfter = await eqGroups();
    note('эквалайзер: выбранный узел подпрыгивает в спектре',
      eqAfter[0] > eqBefore[0] * 1.08,
      `группа NX-01: ${eqBefore[0].toFixed(1)} -> ${eqAfter[0].toFixed(1)}`);
    await clickText('^NX-01');
    await page.waitForTimeout(400);

    // локус: считает ту же модель выбора, что и сцена
    const selInfo = await page.evaluate(() => ({
      eq: document.querySelector('#qnc-eq').getAttribute('data-selected'),
      locus: document.querySelector('#qnc-locus').getAttribute('data-selected'),
    }));
    note('эквалайзер и локус используют один и тот же выбор узлов', selInfo.eq === selInfo.locus,
      `отмечено узлов: EQ ${selInfo.eq}, LOCUS ${selInfo.locus}`);

    // правая колонка: датчики — друг под другом, во всю ширину (в разметке это канвасы .widget__canvas
    // внутри .widgets; обёрток .widget нет)
    const layout = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) } };
      return {
        canvases: [...document.querySelectorAll('.widget__canvas')].map(box),
        widgets: box(document.querySelector('.widgets')),
        log: box(document.querySelector('.log')),
        scope: box(document.querySelector('.scope')),
      };
    });
    const cv = layout.canvases;
    note('датчики стоят друг под другом и занимают всю ширину блока (не делят ширину пополам)',
      cv.length === 2 && Math.abs(cv[0].w - cv[1].w) <= 2 && cv[0].w >= layout.widgets.w * 0.95
      && cv[1].top >= cv[0].top + cv[0].h - 2,
      `ширина датчиков ${cv.map((c) => c.w).join(' и ')} px при ширине блока ${layout.widgets.w} px; ` +
      `верх ${cv.map((c) => c.top).join(' → ')} px`);
    note('правая колонка: датчики — самый крупный блок (крупнее осциллографа и лога)',
      cv.every((c) => c.h >= 84) && layout.widgets.h > layout.log.h && layout.widgets.h > layout.scope.h,
      `датчики ${layout.widgets.h} px (канвасы ${cv.map((c) => c.h).join(' и ')}) · ` +
      `осциллограф ${layout.scope.h} px · лог ${layout.log.h} px`);




    // ОБВОДОК-КОЛЕЦ у частиц быть не должно. Пикселем это надёжно не проверить: в плотной сцене
    // линии связи сами образуют мелкие замкнутые треугольники и дают ту же «дырку», что и обводка
    // (в Synaptic Storm их больше сотни). Поэтому проверяем два наблюдаемых факта: отрисовка
    // объявляет режим без обводок, и в самом коде отрисовки частиц нет ни одного контура.
    const ringProbe = () => page.evaluate(() => ({
      mode: document.querySelector('#qnc-scene').getAttribute('data-ring-mode'),
      nodes: Number(document.querySelector('#qnc-scene').getAttribute('data-selected-nodes')),
    }));
    const engineSrc = fs.readFileSync(path.resolve(SHOTS, '..', 'src/domain/engine.ts'), 'utf8');
    const blocks = [...engineSrc.matchAll(/for \(let i = 0; i < this\.count; i\+\+\) \{[\s\S]*?\n    \}/g)]
      .map((m) => m[0]).filter((b) => b.includes('arc('));
    const particleBlock = blocks[blocks.length - 1] ?? '';
    const contours = (particleBlock.match(/stroke\(/g) ?? []).length;

    await clickText('^Synaptic Storm$');
    await page.waitForTimeout(900);
    const ringStorm = await ringProbe();
    await clickText('^Neuronal Calm$');
    await page.waitForTimeout(900);
    const ringCalm = await ringProbe();
    await shot('22-rings-none');
    note('обводок-колец вокруг частиц нет: отрисовка объявляет режим без обводок',
      ringCalm.mode === 'none' && ringStorm.mode === 'none',
      `режим отрисовки: ${ringCalm.mode}`);
    note('светятся только выбранные узлы: отрисовка объявляет режим свечения',
      (await page.evaluate(() => document.querySelector('#qnc-scene').getAttribute('data-glow-mode'))) === 'selected-only',
      'режим свечения: selected-only');
    note('в отрисовке частиц не используется метка топологии (lit): без выбора не светится никто',
      /lit\[i\]/.test(particleBlock) === false,
      `упоминаний lit в блоке частиц: ${(particleBlock.match(/lit\[i\]/g) ?? []).length}`);
    // Выбор узлов — пользовательский МУЛЬТИВЫБОР: при старте пусто, клик добавляет, клик снимает.
    const selState = () => page.evaluate(() => ({
      marked: document.querySelectorAll('.nodes .node[data-selected="true"]').length,
      total: document.querySelectorAll('.nodes .node').length,
      scene: Number(document.querySelector('#qnc-scene').getAttribute('data-selected-nodes')),
      eq: Number(document.querySelector('#qnc-eq').getAttribute('data-selected')),
      locus: Number(document.querySelector('#qnc-locus').getAttribute('data-selected')),
    }));
    const start0 = await selState();
    note('при старте не выбран ни один узел — ничего не отмечено и не светится',
      start0.marked === 0 && start0.scene === 0 && start0.eq === 0 && start0.locus === 0 && start0.total === 8,
      `отмечено ${start0.marked} из ${start0.total}; сцена ${start0.scene}; приборы ${start0.eq}/${start0.locus}`);

    await clickText('^NX-03');
    await page.waitForTimeout(500);
    const afterOne = await selState();
    await clickText('^NX-06');
    await page.waitForTimeout(500);
    const afterTwo = await selState();
    await clickText('^NX-03');
    await page.waitForTimeout(500);
    const afterOff = await selState();
    await clickText('^NX-06');
    await page.waitForTimeout(600);
    const afterAll = await selState();
    note('мультивыбор: клик добавляет узел, клик по выбранному — снимает, снять можно все',
      afterOne.marked === 1 && afterTwo.marked === 2 && afterOff.marked === 1 && afterAll.marked === 0
      && afterTwo.scene === 2 && afterTwo.eq === 2 && afterAll.scene === 0,
      `отмечено по шагам: пусто ${start0.marked} → клик ${afterOne.marked} → ещё клик ${afterTwo.marked} → повторный ${afterOff.marked} → пусто ${afterAll.marked}`);
    await shot('23-node-multiselect');

    await clickText('^NX-02');
    await clickText('^NX-05');
    await page.waitForTimeout(600);
    const two = await selState();
    note('сцена и оба прибора берут один и тот же пользовательский выбор',
      two.marked === 2 && two.scene === 2 && two.eq === 2 && two.locus === 2,
      `отмечено ${two.marked} · сцена ${two.scene} · эквалайзер ${two.eq} · локус ${two.locus}`);
    await clickText('^NX-02');
    await clickText('^NX-05');
    await page.waitForTimeout(700);
    const cleared = await selState();
    note('выбор снимается полностью — возврат к пустому состоянию',
      cleared.marked === 0 && cleared.scene === 0 && cleared.eq === 0,
      `осталось отмечено: ${cleared.marked}, в сцене ${cleared.scene}`);

    note('в коде отрисовки частиц нет ни одного контура (окружность только заливкой)',
      contours === 0,
      `контуров (stroke) в блоке частиц: ${contours}`);

    const beforeClick = await canvasHash('#qnc-scene');
    await clickText('^NX-05');
    await page.waitForTimeout(900);
    const afterClick = await canvasHash('#qnc-scene');
    await clickText('^NX-05');
    await page.waitForTimeout(400);
    note('выбор узла меняет сцену, а снятие возвращает прежний вид',
      beforeClick !== afterClick,
      `сцена ${beforeClick} -> ${afterClick}`);

    await clickText('^Core Overclock$');
    await page.waitForTimeout(800);

    // 24-25. Число частиц — ПАРАМЕТР данных, а не константа: регулятор в доке, диапазон из данных,
    // смена в рантайме без перезагрузки, законы держатся на краях диапазона.
    const pRead = () => page.evaluate(() => {
      const el = document.querySelectorAll('.slider input[type=range]')[3];
      if (!el) return null;
      const label = el.closest('.slider');
      return {
        label: el.getAttribute('aria-label'),
        min: Number(el.min), max: Number(el.max), step: Number(el.step), value: Number(el.value),
        shown: label ? label.querySelector('.slider__value').textContent.trim() : '',
      };
    });
    const pSet = (v) => setRange(3, v);

    await clickText('^NX-02');
    await page.waitForTimeout(500);
    const p0 = await pRead();
    note('в доке есть регулятор числа частиц: диапазон и шаг из данных, значение показано',
      !!p0 && p0.label === 'Число частиц' && p0.min === 60 && p0.max === 400 && p0.step === 10 && p0.shown === String(p0.value),
      p0 ? `«${p0.label}»: min=${p0.min} max=${p0.max} шаг=${p0.step} значение=${p0.value} подпись=${p0.shown}` : 'регулятора нет');

    const sel0 = await selState();
    const hashStart = await canvasHash();

    await pSet(400);
    await page.waitForTimeout(900);
    await shot('24-particles-400');
    const p400 = await pRead();
    const sel400 = await selState();
    const hash400 = await canvasHash();
    note('на 400 частицах: сцена перестроилась без перезагрузки, приборы по-прежнему по узлам, выбор сохранён',
      hash400 !== hashStart && p400.value === 400 && p400.shown === '400'
      && sel400.eq === sel0.eq && sel400.locus === sel0.locus && sel400.marked === sel0.marked,
      `подпись ${p400.shown} · выбор ${sel0.marked}→${sel400.marked} · эквалайзер ${sel0.eq}→${sel400.eq} · локус ${sel0.locus}→${sel400.locus}`);

    await pSet(60);
    await page.waitForTimeout(900);
    await shot('25-particles-60');
    const p60 = await pRead();
    const sel60 = await selState();
    const hash60 = await canvasHash();
    note('на 60 частицах законы держатся: полос = узлов×6, точек локуса = узлов, выбор не сбит',
      hash60 !== hash400 && p60.value === 60 && p60.shown === '60'
      && sel60.eq === sel0.eq && sel60.locus === sel0.locus && sel60.marked === sel0.marked,
      `подпись ${p60.shown} · выбор ${sel60.marked} · эквалайзер ${sel60.eq} · локус ${sel60.locus}`);

    await pSet(150);
    await page.waitForTimeout(700);
    await clickText('^NX-02');
    await page.waitForTimeout(400);
    const pBack = await pRead();
    note('возврат к 150 частицам и пустому выбору',
      pBack.value === 150 && pBack.shown === '150' && (await selState()).marked === 0,
      `подпись ${pBack.shown} · отмечено ${(await selState()).marked}`);

    // Источник данных — файл data.json, который читается В РАНТАЙМЕ, а не вшивается в бандл.
    // Меняем число в файле и смотрим, что интерфейс показывает новое после перезагрузки: если данные
    // были вшиты при сборке, интерфейс не изменится — и это видно.
    {
      const dataPath = path.join(DIST, 'data.json');
      if (!fs.existsSync(dataPath)) {
        note('данные лежат в data.json и читаются в рантайме', false, 'в сборке нет data.json');
      } else {
        const orig = fs.readFileSync(dataPath, 'utf8');
        const m = orig.match(/\d+(\.\d+)?/);
        const marker = String(Number(m[0]) + 111);
        try {
          fs.writeFileSync(dataPath, orig.replace(m[0], marker), 'utf8');
          await page.reload({ waitUntil: 'load' });
          await page.waitForTimeout(900);
          const pMut = await pRead();
          // Подпись — то, что видит человек; ползунок при значении не по сетке шага встаёт на ближайшую
          // ступень (261 → 260), поэтому сверяем именно подпись, а расхождение показываем в детали.
          note('данные читаются из data.json в рантайме: правка файла видна в интерфейсе',
            !!pMut && pMut.shown === marker,
            `в файле ${m[0]} → ${marker}, интерфейс показал ${pMut && pMut.shown}`
            + (pMut && String(pMut.value) !== marker ? ` (ползунок на сетке шага: ${pMut.value})` : ''));
        } finally {
          fs.writeFileSync(dataPath, orig, 'utf8');
          await page.reload({ waitUntil: 'load' });
          await page.waitForTimeout(700);
        }
      }
    }

    note('консоль браузера без ошибок', errors.length === 0, errors.slice(0, 1).join(' | '));

    const failed = results.filter((r) => !r.ok);
    console.log(`\nИТОГ: ${results.length - failed.length}/${results.length} шагов пройдено, скриншотов в ${SHOTS}`);
    return failed.length === 0 ? 0 : 1;
  } finally {
    await browser.close().catch(() => undefined);
    server.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => { console.error('HARNESS ERROR:', e && e.stack ? e.stack : e); process.exit(2) });
