// Смоук мультивыбора узлов (T8): статика из dist/, кадр 1280×900.
// Проверяется цепочка «инспектор ↔ сцена ↔ приборы ↔ лог» по числам состояния:
// старт = выбор пресета Calm (2 строки), клик добавляет/снимает, можно снять
// все, акцент сцены перекрашивается под фокусный узел и возвращается,
// отметка фокуса в логе, выбор не меняется при смене числа частиц.
// Поднимается и сносится в одном процессе.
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

/** Снимок состояния выбора: DOM-отметки, стор и мост — одно число везде. */
const selectionProbe = (page) =>
  page.evaluate(() => ({
    marked: document.querySelectorAll('.node-row[data-selected="true"]').length,
    store: window.__appState?.get().selectedIds ?? null,
    bridge: window.__sceneBridge?.activeNodes() ?? null,
    accent: window.__sceneBridge?.accent() ?? null,
    counter: document.querySelector('.node-count')?.textContent ?? null,
  }));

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

  const rows = await page.locator('.node-row').count();
  if (rows !== 8) fail(`строк узлов ${rows}, ожидалось 8`);

  // Старт: выбор = activeNodes первого пресета (арбитр ACCEPTANCE: Calm — 2),
  // сцена и мост несут то же число.
  const start = await selectionProbe(page);
  if (start.marked !== 2 || start.store?.length !== 2 || start.bridge?.length !== 2) {
    fail(`стартовый выбор ${JSON.stringify(start)}`);
  }
  await page.screenshot({ path: path.join(outDir, 'smoke-t8-start.png') });

  // Клик по NX-03: строка отмечена, мост получил узел, акцент сцены
  // перекрасился под цвет узла (#5449e9), в логе отметка фокуса.
  const nx03 = page.locator('.node-row').filter({ hasText: 'NX-03' });
  await nx03.click();
  await page.waitForTimeout(400);
  const focused = await selectionProbe(page);
  if (focused.marked !== 3 || focused.store?.length !== 3 || focused.bridge?.length !== 3) {
    fail(`после клика ${JSON.stringify(focused)}`);
  }
  if (focused.accent !== '#5449e9') fail(`акцент сцены при фокусе ${focused.accent}`);
  const logText = await page.evaluate(() => document.body.innerText);
  if (!logText.includes('фокус')) fail('в логе нет отметки фокуса');
  await page.screenshot({ path: path.join(outDir, 'smoke-t8-nx03.png') });

  // Повторный клик снимает фокус и возвращает прежний вид (акцент пресета).
  await nx03.click();
  await page.waitForTimeout(400);
  const unfocused = await selectionProbe(page);
  if (unfocused.marked !== 2 || unfocused.bridge?.length !== 2) {
    fail(`после повторного клика ${JSON.stringify(unfocused)}`);
  }
  if (unfocused.accent !== '#00f0ff') fail(`акцент после снятия фокуса ${unfocused.accent}`);

  // Можно снять все: выбор пуст, в сцене никто не светится.
  await page.locator('.node-row').filter({ hasText: 'NX-01' }).click();
  await page.locator('.node-row').filter({ hasText: 'NX-08' }).click();
  await page.waitForTimeout(400);
  const cleared = await selectionProbe(page);
  if (cleared.marked !== 0 || cleared.store?.length !== 0 || cleared.bridge?.length !== 0) {
    fail(`после снятия всех ${JSON.stringify(cleared)}`);
  }
  await page.screenshot({ path: path.join(outDir, 'smoke-t8-cleared.png') });

  // Мультивыбор поверх пресета + согласованность при смене числа частиц:
  // выбор узлов не зависит от P (арбитр ACCEPTANCE п.18).
  await page.locator('.node-row').filter({ hasText: 'NX-03' }).click();
  await page.locator('.node-row').filter({ hasText: 'NX-05' }).click();
  await page.waitForTimeout(300);
  const slider = page.locator('.dock-slider input[type=range]').nth(3);
  await slider.fill('400');
  await page.waitForTimeout(900);
  const denseValue = await slider.inputValue();
  if (denseValue !== '400') fail(`ползунок частиц не принял 400 (${denseValue})`);
  const dense = await selectionProbe(page);
  if (dense.marked !== 2 || dense.store?.length !== 2 || dense.bridge?.length !== 2) {
    fail(`выбор при P=400 ${JSON.stringify(dense)}`);
  }
  await page.screenshot({ path: path.join(outDir, 'smoke-t8-dense-400.png') });

  console.log(
    'смоук T8:',
    JSON.stringify({
      rows,
      startMarked: start.marked,
      focusAccent: focused.accent,
      unfocusAccent: unfocused.accent,
      clearedMarked: cleared.marked,
      denseMarked: dense.marked,
      counterAtDense: dense.counter,
      errors: errors.length ? errors.slice(0, 5) : 'нет',
    }),
  );
} finally {
  await browser.close();
  server.close();
}
if (failed) process.exit(1);
