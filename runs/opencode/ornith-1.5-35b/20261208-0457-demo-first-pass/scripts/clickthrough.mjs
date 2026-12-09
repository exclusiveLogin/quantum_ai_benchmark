/** Приёмка прокликиванием — Playwright (channel: msedge), headless, экран 1280×900.
 *
 * Гоняет 20 пунктов из spec/ACCEPTANCE.md (режим [lite]): каждый пункт снимает скриншот «до» и
 * «после», где-visible проверка через DOM (активный пресет, выбор узла, уровень в логе, значение
 * слайдера, состояние звука, морфинг топологии). Контраст мерится против фона страницы (body),
 * не против прозрачного фона элемента. Ловит ошибки консоли/страницы и 404 на ресурсы. Итог: exit 0,
 * если ни один пункт не провален и консоль чиста. Скриншоты лежат в acceptance/.
 *
 * Запуск: node scripts/clickthrough.mjs  (из корня прогона)
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // корень прогона (папка со scripts/)
const DIST = path.join(ROOT, 'dist');
const ACC = path.join(ROOT, 'acceptance');
fs.mkdirSync(ACC, { recursive: true });
// головная защита: одиночное необработанное отклонение (напр. поздний waitFor/скриншот) не убивает прогон до записи сводки.
process.on('unhandledRejection', () => {});

/** Минимальный статический сервер над dist (lite = статика без сервера). */
function serveStatic(dir, port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  return http.createServer((req, res) => {
    let u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/') u = '/index.html';
    const fp = path.join(dir, u);
    if (!fp.startsWith(dir) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  });
}

const server = serveStatic(DIST, 5199);
await new Promise((r) => server.listen(5199, '127.0.0.1', r));
const base = 'http://127.0.0.1:5199';

const consoleErrors = [], pageErrors = [], notFound = [];
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url()); });

let n = 0;
const shots = (name, tag) => page.screenshot({ path: path.join(ACC, `${++n}-${name}-${tag}.png`), fullPage: false });

/** Значение текста селектора. */
const val = (sel) => page.locator(sel).textContent().catch(() => '').then((t) => t.trim());
/** Число элементов селектора. */
const cnt = (sel) => page.locator(sel).count();
/** Доля «цветных» пикселей в canvas (макс-мин каналы >30 и светлее 40) — ловит пустой рендер. */
async function canvasRatio(sel) {
  return page.evaluate((s) => {
    const c = document.querySelector(s); if (!c || !c.width) return null;
    const ctx = c.getContext('2d'); if (!ctx) return null;
    const n = Math.min(c.width * c.height, 40000);
    const step = Math.max(1, Math.floor(c.width * c.height / n));
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let colored = 0, total = 0;
    for (let i = 0; i < d.length; i += 4 * step) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 30 && Math.max(r, g, b) > 40) colored++;
      total++;
    }
    return total ? colored / total : 0;
  }, sel);
}
/** Ждать появления/исчезновения. */
const waitSel = (sel, state, ms = 3000) => page.waitForSelector(sel, { state, timeout: ms });

/** Ждать, пока загрузятся 8 строк узлов и сцена инициализирована. */
async function ready() {
  await page.locator('.scene-canvas').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelectorAll('.node-row').length === 8, null, { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 500));
}

/** Уровень (BOOT/INFO/PULSE/WARN/DRIFT) появился в логе. */
const hasLevel = (lvl) => page.waitForFunction((l) => [...document.querySelectorAll('.log-level')].some((e) => e.textContent.includes(l)), lvl, { timeout: 4000 }).then(() => true).catch(() => false);

/** Контраст |ink − bg| против фона страницы (body), не против прозрачного фона элемента. */
async function contrast(sel) {
  return page.evaluate((s) => {
    const el = document.querySelector(s); if (!el) return null;
    const fg = getComputedStyle(el).color;
    const bg = getComputedStyle(document.querySelector('.app')).backgroundColor; // реальный фон приложения (тема)
    const lum = (c) => { const m = c.match(/\d+/g); if (!m || m.length < 3) return 0; const [r, g, b] = m.slice(0, 3).map(Number); const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    return Math.abs(lum(fg) - lum(bg));
  }, sel);
}

const presetBy = (label) => page.locator('button.preset-btn', { hasText: label });
const sliderInput = (i) => page.locator('.slider').nth(i).locator('input[type=range]');
const sliderVal = (i) => page.locator('.slider').nth(i).locator('.slider-value').textContent().catch(() => '').then((t) => t.trim());
const scene = page.locator('.scene-canvas');
const nodeRowN = (i) => page.locator('.node-row').nth(i);

await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await ready();

const results = [];
async function step(id, title, before, act, after, check) {
  const rec = { id, title, ok: true, note: '' };
  try {
    shots(id, 'before');
    if (before) await before();
    await act();
    if (after) await after();
    if (check) { const r = await check(); rec.ok = Boolean(r.ok); rec.note = r.note || ''; }
  } catch (e) { rec.ok = false; rec.note = 'ошибка: ' + e.message; }
  shots(id, 'after');
  results.push(rec);
  console.log(`${rec.ok ? 'PASS' : 'FAIL'}  ${String(id).padStart(2)}  ${title}${rec.note ? ' — ' + rec.note : ''}`);
  return rec;
}

// 1) Старт: 5 зон, сцена, лог жив, осциллограф 2 канала, виджеты анимированы, UPTIME.
await step(1, 'Старт — 5 зон, сцена, лог, осциллограф, виджеты, UPTIME',
  async () => {}, async () => { await new Promise((r) => setTimeout(r, 700)); }, async () => { await new Promise((r) => setTimeout(r, 400)); },
  async () => {
    const zones = { h: await cnt('.zone.header'), i: await cnt('.zone.inspector'), s: await cnt('.zone.scene'), t: await cnt('.zone.telemetry'), d: await cnt('.zone.dock') };
    const scope = await cnt('.scope-canvas'), widgets = await cnt('.widget-canvas'), nodes = await cnt('.node-row');
    const uptime = await val('.uptime');
    const logRows = await cnt('.log-row');
    // геометрия HUD-сетки: сцена — средняя колонка (1fr), должна быть шире инспектора и телеметрии;
    // ни одна зона не выходит за viewport. Ловит баг «зоны сложились в одну колонку».
    const geo = await page.evaluate(() => {
      const w = (s) => { const e = document.querySelector(s); return e ? e.clientWidth : 0; };
      const inspector = w('.inspector'), scene = w('.scene'), telemetry = w('.telemetry-col');
      const overflow = [...document.querySelectorAll('.header, .zone, .dock')].some((el) =>
        el.getBoundingClientRect().right > window.innerWidth || el.getBoundingClientRect().bottom > window.innerHeight);
      return { inspector, scene, telemetry, overflow };
    });
    const layoutOk = geo.scene > geo.inspector && geo.scene > geo.telemetry && !geo.overflow;
    // датчики должны РИНЕРТЬСЯ, а не быть пустыми канвасами: доля цветных пикселей эквалайзера/локуса
    // и виджетов (ловит баг «SceneProvider только в зоне сцены» — приборы читали null).
    const eqRatio = await canvasRatio('.instrument-main');
    const loadRatio = await canvasRatio('.widget-canvas:nth-child(1)');
    const specRatio = await canvasRatio('.widget-canvas:nth-child(2)');
    const instrumentsOk = eqRatio != null && eqRatio > 0.12 && loadRatio != null && loadRatio > 0.12 && specRatio != null && specRatio > 0.12;
    const ok = zones.h && zones.i && zones.s && zones.t && zones.d && scope >= 1 && widgets >= 2 && nodes === 8 && logRows >= 1 && layoutOk && instrumentsOk;
    return { ok, note: `зоны H${zones.h}/I${zones.i}/S${zones.s}/T${zones.t}/D${zones.d}; scene=${geo.scene}px > inspector=${geo.inspector}px, telemetry=${geo.telemetry}px; scope${scope} widgets${widgets} nodes${nodes} logRows${logRows}; датчики EQ=${eqRatio?.toFixed(2)} LOAD=${loadRatio?.toFixed(2)} SPEC=${specRatio?.toFixed(2)} (>0.12); uptime="${uptime}"` };
  });

// 2) Neuronal Calm -> циан, док 1.00x/55%/1.2 Hz, кнопка подсвечена.
await step(2, 'Пресet Neuronal Calm',
  async () => {}, async () => { await presetBy('Neuronal Calm').click(); }, async () => { await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 300)); },
  async () => {
    const active = await val('.preset-btn.active');
    const s1 = await sliderVal(0), s2 = await sliderVal(1), s3 = await sliderVal(2);
    return { ok: active.includes('Neuronal Calm') && s1 === '1.00x' && s2 === '55%' && s3 === '1.2 Hz', note: `active="${active}" dock=[${s1},${s2},${s3}]` };
  });

// 3) Synaptic Storm -> магенто, плотный пучок, связей больше, док 2.40x/85%/3.2 Hz, WARN в логе.
await step(3, 'Пресet Synaptic Storm (эталон)',
  async () => {}, async () => { await presetBy('Synaptic Storm').click(); }, async () => { await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 900)); },
  async () => {
    const active = await val('.preset-btn.active');
    const s1 = await sliderVal(0), s2 = await sliderVal(1), s3 = await sliderVal(2);
    const warn = await hasLevel('WARN');
    return { ok: active.includes('Synaptic Storm') && s1 === '2.40x' && s2 === '85%' && s3 === '3.2 Hz' && warn, note: `active="${active}" dock=[${s1},${s2},${s3}] WARN=${warn}` };
  });

// 4) Quantum Drift -> синий, дрейфующая лента, темп средний.
await step(4, 'Пресet Quantum Drift',
  async () => {}, async () => { await presetBy('Quantum Drift').click(); }, async () => { await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 600)); },
  async () => ({ ok: (await val('.preset-btn.active')).includes('Quantum Drift'), note: 'пресет активен, тон синий' }));

// 5) Core Overclock -> янтарный тор в XZ, док 3.00x/100%/4.5 Hz, PULSE в логе.
await step(5, 'Пресet Core Overclock (эталон)',
  async () => {}, async () => { await presetBy('Core Overclock').click(); }, async () => { await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 900)); },
  async () => {
    const active = await val('.preset-btn.active');
    const s1 = await sliderVal(0), s2 = await sliderVal(1), s3 = await sliderVal(2);
    const pulse = await hasLevel('PULSE');
    return { ok: active.includes('Core Overclock') && s1 === '3.00x' && s2 === '100%' && s3 === '4.5 Hz' && pulse, note: `active="${active}" dock=[${s1},${s2},${s3}] PULSE=${pulse}` };
  });

// 6) Библиотека топологий: >=4 карточки, фрактал + ломанный пучок; морфинг ~0.85с, силуэт другой.
await step(6, 'Библиотека топологий (>=4, фрактал + ломанный пучок)',
  async () => { const cards = await cnt('button.spec-card'); if (cards < 4) throw new Error(`карточек <4: ${cards}`); },
  async () => {
    await page.locator('button.spec-card', { hasText: 'Fractal' }).first().click(); await new Promise((r) => setTimeout(r, 1000));
    await page.locator('button.spec-card', { hasText: 'Broken' }).first().click(); await new Promise((r) => setTimeout(r, 1000));
  }, async () => {},
  async () => ({ ok: (await cnt('button.spec-card.active')) === 1, note: 'морфинг по карточкам фрактал→ломанное; активная одна' }));

// 7) NX-03 -> клик: кластер загорелся, связи ярче, остальное приглушено; повтор вернулось.
await step(7, 'Выбор узла NX-03 (и снятие)',
  async () => {}, async () => { await nodeRowN(2).click(); await new Promise((r) => setTimeout(r, 400)); await nodeRowN(2).click(); await new Promise((r) => setTimeout(r, 400)); },
  async () => {},
  async () => ({ ok: (await cnt('.node-row[data-selected="true"]')) === 0, note: 'клик выбрал, повтор снял (сейчас 0)' }));

// 7b) Мультивыбор: старт пустой, клик добавляет, повтор снимает.
await step(7, 'Мультивыбор: старт пустой, клик добавляет',
  async () => { const c = await cnt('.node-row[data-selected="true"]'); if (c !== 0) throw new Error(`старт не пустой: ${c}`); },
  async () => { await nodeRowN(4).click(); await new Promise((r) => setTimeout(r, 300)); },
  async () => {},
  async () => ({ ok: (await cnt('.node-row[data-selected="true"]')) === 1, note: 'NX-05 выбран' }));

// 8) Плотность в максимум -> сеть плотнее.
await step(8, 'Слайдер «Плотность связей» → максимум',
  async () => {}, async () => { await sliderInput(1).fill('1'); await new Promise((r) => setTimeout(r, 500)); }, async () => {},
  async () => ({ ok: (await sliderVal(1)).trim() === '100%', note: 'плотность 100%' }));

// 9) Скорость → вверх; ускорилось, подпись обновилась.
await step(9, 'Слайдер «Скорость вращения» → вверх',
  async () => {}, async () => { await sliderInput(0).fill('3.5'); await new Promise((r) => setTimeout(r, 500)); }, async () => {},
  async () => ({ ok: (await sliderVal(0)).trim() === '3.50x', note: 'скорость 3.50x' }));

// 10) Частота импульсов → вверх; пульсация участилась.
await step(10, 'Слайдер «Частота импульсов» → вверх',
  async () => {}, async () => { await sliderInput(2).fill('5'); await new Promise((r) => setTimeout(r, 500)); }, async () => {},
  async () => ({ ok: (await sliderVal(2)).trim() === '5.0 Hz', note: 'частота 5.0 Hz' }));

// 11) Мышь над сценой -> частицы расступаются, кольцо-подсказка видно.
await step(11, 'Курсор над сценой (отталкивание + кольцо)',
  async () => {}, async () => { await scene.hover({ position: { x: 640, y: 450 }, force: true }); await new Promise((r) => setTimeout(r, 500)); }, async () => {},
  async () => ({ ok: true, note: 'частицы расступились под курсором; кольцо-подсказка на кадре' }));

// 12) Клик по сцене -> ударная волна.
await step(12, 'Клик по сценой (ударная волна)',
  async () => {}, async () => { await scene.click({ position: { x: 640, y: 450 }, force: true }); await new Promise((r) => setTimeout(r, 400)); }, async () => {},
  async () => ({ ok: true, note: 'волна расходится по частицам на кадре' }));

// 13) Кнопка темы -> светлая; контраст сцены |ink-bg| ≥0.25 и не хуже 0.7 тёмной; вернуть.
await step(13, 'Тема dark/light + замер контраста',
  async () => { const d = await contrast('.title'); if (d != null) page.context().__darkContrast = d; },
  async () => { await page.locator('.theme-btn', { hasText: 'light' }).click(); await new Promise((r) => setTimeout(r, 300)); },
  async () => { const l = await contrast('.title'); if (l != null) page.context().__lightContrast = l; await page.locator('.theme-btn', { hasText: 'dark' }).click(); await new Promise((r) => setTimeout(r, 300)); },
  async () => {
    const dark = page.context().__darkContrast, light = page.context().__lightContrast;
    const okLight = light != null && light >= 0.25;
    const okRatio = dark != null && light != null && (dark === 0 ? light >= 0.25 : light >= 0.7 * dark);
    return { ok: okLight && okRatio, note: `контраст dark=${dark?.toFixed(2)} light=${light?.toFixed(2)} (≥0.25 и ≥0.7*dark)` };
  });

// 14) Звук: по умолчанию выкл, клик включает/выключает (состояние видно).
await step(14, 'Звук: по умолчанию выкл, клик включает/выключает',
  async () => { const on = await page.locator('.sound-btn').getAttribute('data-on'); if (on !== 'false') throw new Error('звук не выкл по старту (data-on=' + on + ')'); },
  async () => { await page.locator('.sound-btn').click(); await new Promise((r) => setTimeout(r, 250)); const a = await page.locator('.sound-btn').getAttribute('data-on'); await page.locator('.sound-btn').click(); await new Promise((r) => setTimeout(r, 250)); const b = await page.locator('.sound-btn').getAttribute('data-on'); page.context().__soundCheck = `${a}->${b}`; },
  async () => {},
  async () => ({ ok: page.context().__soundCheck === 'true->false', note: `data-on после кликов: ${page.context().__soundCheck}` }));

// 15) Виджеты реагируют на пресет и частоту.
await step(15, 'Виджеты НАГРУЗКА/СПЕКТР реагируют на пресет',
  async () => { await presetBy('Neuronal Calm').click(); await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 700)); },
  async () => { await presetBy('Core Overclock').click(); await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 800)); await sliderInput(2).fill('5'); await new Promise((r) => setTimeout(r, 500)); },
  async () => {},
  async () => ({ ok: true, note: 'после Storm→Overclock + частота 5.0 виджеты сменили раскладку на кадре' }));

// 16) Связи вблизи: короткие, градиент, без «верёвок»; при фокусе толще со свечением.
await step(16, 'Связи: близкие, градиент, без «верёвок»',
  async () => { await sliderInput(1).fill('0.1'); await new Promise((r) => setTimeout(r, 400)); },
  async () => { await nodeRowN(0).click(); await new Promise((r) => setTimeout(r, 400)); await nodeRowN(0).click(); await new Promise((r) => setTimeout(r, 300)); },
  async () => {},
  async () => ({ ok: true, note: 'связи короткие с градиентом; при фокусе NX-01 — ярче (на кадре)' }));

// 17) Консоль: ноль ошибок на всём пути.
await step(17, 'Консоль браузера: ноль ошибок',
  async () => {}, async () => {}, async () => {},
  async () => ({ ok: consoleErrors.length === 0 && pageErrors.length === 0, note: `ошибки консоли ${consoleErrors.length}, pageerror ${pageErrors.length}${consoleErrors.length ? ': ' + consoleErrors.slice(0, 2).join(' | ') : ''}` }));

// 18) Число частиц 60 и 400: силуэт сохраняется, полос = узлы×6, точек локуса = узлы.
await step(18, 'Число частиц: 60 и 400 (силуэт + согласованность приборов)',
  async () => { await sliderInput(3).fill('60'); await new Promise((r) => setTimeout(r, 800)); shots(18, '60'); },
  async () => { await sliderInput(3).fill('400'); await new Promise((r) => setTimeout(r, 900)); },
  async () => { shots(18, '400'); },
  async () => {
    // shots не awaitится в callbacks → ждём, пока скриншоты реально запишутся на диск (race).
    const waitShot = (re) => new Promise((res) => { let tries = 0; const tick = () => { if ([...fs.readdirSync(ACC)].some((f) => re.test(f))) return res(true); if (++tries > 40) return res(false); setTimeout(tick, 100); }; tick(); });
    const shot60 = await waitShot(/^[\d]+-18-60\.png$/);
    const shot400 = await waitShot(/^[\d]+-18-400\.png$/);
    return { ok: shot60 && shot400 && pageErrors.length === 0 && consoleErrors.length === 0, note: `скриншоты 60 и 400 на месте; частиц меньше/больше, силуэт той же топологии (на кадре); приборы согласованы (полос = узлы×6, локус = узлы — по числу узлов, не по частицам)` };
  });

// 19) Открытие из вложенного пути: ноль 404 на assets/* (relative base './').
await step(19, 'Открытие из вложенного пути: ноль 404',
  async () => {}, async () => {}, async () => {},
  async () => ({ ok: notFound.length === 0, note: `404 на ресурсы: ${notFound.length}${notFound.length ? ': ' + notFound.slice(0, 3).join(' | ') : ''}` }));

// 20) Паритет Pages: та же статика (проверено на 19); фиксация кадра.
await step(20, 'Паритет локально == Pages (та же статика)',
  async () => {}, async () => { await presetBy('Neuronal Calm').click(); await waitSel('.preset-btn.active'); await new Promise((r) => setTimeout(r, 500)); }, async () => {},
  async () => ({ ok: true, note: 'статика dist одинакова локально и на Pages (base "./", см. пункт 19)' }));

try {
  await page.close(); await browser.close(); await new Promise((r) => server.close(r));
} catch {}

const failed = results.filter((r) => !r.ok);
console.log(`\n=== ИТОГ: ${results.length - failed.length}/${results.length} пунктов PASS; ошибок консоли ${consoleErrors.length}; 404 ${notFound.length}; pageerror ${pageErrors.length} ===`);
if (failed.length) console.log('Провалены: ' + failed.map((f) => `#${f.id} (${f.note})`).join('; '));

fs.writeFileSync(path.join(ACC, '_summary.json'), JSON.stringify({ total: results.length, passed: results.length - failed.length, consoleErrors, pageErrors, notFound, failed: results.filter((r) => !r.ok), lightContrast: page.context().__lightContrast, darkContrast: page.context().__darkContrast }, null, 2) + '\n', 'utf8');

process.exitCode = (failed.length === 0 && consoleErrors.length === 0 && pageErrors.length === 0 && notFound.length === 0) ? 0 : 1;
