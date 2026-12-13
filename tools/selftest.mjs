#!/usr/bin/env node
// Самопроверка стенда: одна команда отвечает «стенд в порядке?».
// Запуск: node tools/selftest.mjs
//
// Шаги: отчёты → связность канона → раздача (самопроверка) → дашборд в браузере.
// Браузер берётся из CHROME_PATH/PW_EXE или из известных мест; нет браузера — шаг помечается
// ПРОПУСК, и это честно: «в браузере не проверяли», а не зелёная галочка.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5691;
const results = [];
const step = (name, state, note = '') => { results.push({ name, state, note }); };

const node = (rel, extra = [], timeout = 300000) =>
  spawnSync(process.execPath, [path.join(ROOT, ...rel.split('/')), ...extra], { cwd: ROOT, encoding: 'utf8', timeout });

function findBrowser() {
  const env = [process.env.CHROME_PATH, process.env.PW_EXE].filter(Boolean);
  const known = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
    path.join(os.homedir(), 'AppData/Local/Google/Chrome/Application/chrome.exe'),
  ];
  for (const p of [...env, ...known]) { try { if (fs.existsSync(p)) return p } catch { /* ищем дальше */ } }
  return null;
}

async function fetchCode(url) {
  try { const r = await fetch(url); return r.status } catch { return 0 }
}

// 1. отчёты
{
  const r = node('tools/reports.mjs');
  const out = (r.stdout || '') + (r.stderr || '');
  step('отчёты', /REPORTS — PASS/.test(out) ? 'ok' : 'НЕТ', (out.match(/REPORTS —.*/) || [''])[0]);
}

// 2. связность канона
{
  const r = node('audit/checks/spec-coherence.mjs');
  const out = (r.stdout || '') + (r.stderr || '');
  step('канон и стенд', /VERIFY:SPEC — PASS/.test(out) ? 'ok' : 'НЕТ', (out.match(/VERIFY:SPEC —.*/) || [''])[0]);
}

// 3. раздача
{
  const r = node('tools/serve.mjs', ['--port', '5692', '--selftest']);
  const out = (r.stdout || '') + (r.stderr || '');
  step('раздача и артефакт', /DASH:SELFTEST — PASS/.test(out) ? 'ok' : 'НЕТ', (out.match(/DASH:SELFTEST —.*/) || [''])[0]);
}

// 3b. оверлей Armory Specs (strict-пилот и изоляция от чистого QNC)
{
  const r = node('tools/armory-selftest.mjs');
  const out = (r.stdout || '') + (r.stderr || '');
  step('оверлей Armory', /ARMORY:SELFTEST — PASS/.test(out) ? 'ok' : 'НЕТ', (out.match(/ARMORY:SELFTEST —.*/) || [out.slice(0, 140)])[0]);
}

// 3c. журнал прогона: plan + brief лида для исполнителя + doing guard + check
{
  const tmpRun = fs.mkdtempSync(path.join(os.tmpdir(), 'qnc-factory-brief-'));
  try {
    const runF = (extra) => node('tools/factory-log.mjs', [...extra, '--dir', tmpRun]);
    const rInit = runF(['init']);
    const rStart = runF(['start', '--agent', 'opencode', '--model', 'test-lead']);
    const rPlan = runF(['plan', '--task', 'T1|Число частиц|src/domain|регулятор 60..400', '--task', 'T2|Док|src/ui|слайдеры']);
    const rWarnDoing = runF(['task', '--id', 'T2', '--status', 'doing', '--role', 'developer']);
    const rBrief = runF([
      'brief', '--id', 'T1',
      '--goal', 'Реактивное обновление буфера без reset()',
      '--anchor', 'spec/MATH.md#законы',
      '--contract', 'Диапазон 60..400, шаг 10',
      '--pitfall', 'Не мутировать data.json',
      '--step', 'src/domain/engine.ts|Пересчитать буфер|npm run build',
      '--verify', 'npm run build',
    ]);
    const rCleanDoing = runF(['task', '--id', 'T1', '--status', 'doing', '--role', 'developer']);
    const rShow = runF(['brief', '--id', 'T1', '--show']);
    const rCheck = runF(['check']);
    const boardTxt = fs.existsSync(path.join(tmpRun, '.factory', 'board.md'))
      ? fs.readFileSync(path.join(tmpRun, '.factory', 'board.md'), 'utf8')
      : '';
    const okAll = [rInit, rStart, rPlan, rWarnDoing, rBrief, rCleanDoing, rShow, rCheck].every((x) => x.status === 0)
      && /ПРЕДУПРЕЖДЕНИЕ/.test(rWarnDoing.stderr || '')
      && !/ПРЕДУПРЕЖДЕНИЕ/.test(rCleanDoing.stderr || '')
      && /READY \(1 шагов\)/.test(rShow.stdout || '')
      && /Не мутировать data\.json/.test(rShow.stdout || '')
      && /READY \(1ш\)/.test(boardTxt);
    step('журнал и бриф dev', okAll ? 'ok' : 'НЕТ', okAll ? 'FACTORY:BRIEF — PASS (plan + brief + doing guard + card + check)' : 'сбой factory-log brief');
  } finally {
    fs.rmSync(tmpRun, { recursive: true, force: true });
  }
}

// 4. дашборд в браузере
const browserPath = findBrowser();
if (!browserPath) {
  step('дашборд в браузере', 'пропуск', 'браузер не найден: задай CHROME_PATH или PW_EXE');
} else {
  const pw = path.join(ROOT, 'node_modules', 'playwright-core', 'index.mjs');
  if (!fs.existsSync(pw)) step('дашборд в браузере', 'пропуск', 'нет playwright-core: npm install');
  else {
    const srv = spawn(process.execPath, [path.join(ROOT, 'tools', 'serve.mjs'), '--port', String(PORT), '--no-build'],
      { cwd: ROOT, stdio: 'ignore' });
    const probe = path.join(os.tmpdir(), `stand-selftest-${process.pid}.mjs`);
    try {
      for (let i = 0; i < 30; i++) { if (await fetchCode(`http://127.0.0.1:${PORT}/dashboard/`) === 200) break; await new Promise((s) => setTimeout(s, 500)) }
      const rep = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 'index.json'), 'utf8'));
      const models = [...new Set(rep.runs.map((r) => r.model))];
      fs.writeFileSync(probe, `
import { chromium } from ${JSON.stringify('file:///' + pw.replace(/\\/g, '/'))};
const browser = await chromium.launch({ executablePath: ${JSON.stringify(browserPath)}, headless: true });
const page = await browser.newPage();
const errors = [], bad = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()) });
await page.goto('http://127.0.0.1:${PORT}/dashboard/', { waitUntil: 'networkidle' });
const groups = await page.locator('.group').count();
const runsInGroups = await page.locator('.group .run').count();
const fatal = await page.locator('.fatal').count();
await page.locator('#q').fill(${JSON.stringify(models[0] || 'x')}.slice(0, 6));
await page.waitForTimeout(250);
const visible = await page.locator('.group:visible').count();
await page.locator('#q').fill('нет-такого-xyz');
await page.waitForTimeout(250);
const hidden = await page.locator('.group:visible').count();
await page.locator('#q').fill('');
await page.waitForTimeout(200);
await page.locator('#expand').click();
await page.waitForTimeout(250);
const opened = await page.locator('.group[open]').count();
await page.locator('#collapse').click();
await page.waitForTimeout(250);
const closed = await page.locator('.group[open]').count();
const styled = await page.evaluate(() => {
  const el = document.getElementById('expand');
  const s = getComputedStyle(el);
  return { bg: s.backgroundColor, radius: s.borderRadius };
});
// Раскладка: страница прогона центрируется, ширина контента фиксированная (не липнет влево).
await page.setViewportSize({ width: 1500, height: 950 });
await page.goto('http://127.0.0.1:${PORT}/dashboard/#/run/' + encodeURIComponent(${JSON.stringify(rep.runs[0].id)}), { waitUntil: 'networkidle' });
await page.waitForTimeout(300);
const layout = await page.evaluate(() => {
  const el = document.querySelector('.run--page');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const blocks = [...document.querySelectorAll('.run--page > .card')].map((e) => Math.round(e.getBoundingClientRect().width));
  return {
    left: Math.round(r.left), right: Math.round(window.innerWidth - r.right),
    width: Math.round(r.width), maxw: getComputedStyle(el).maxWidth,
    blockMax: blocks.length ? Math.max(...blocks) : 0,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  };
});
await page.goto('http://127.0.0.1:${PORT}/dashboard/', { waitUntil: 'networkidle' });
await page.waitForTimeout(250);
const cards = await page.evaluate(() => {
  const els = [...document.querySelectorAll('.runs > .run')];
  const w = els.map((e) => Math.round(e.getBoundingClientRect().width));
  // Ряды карточек: группируем по верхнему краю — высоты внутри ряда обязаны совпадать,
  // иначе низ рваный, а свечение при ховере обводит излом.
  const byTop = new Map();
  for (const e of els) {
    const r = e.getBoundingClientRect();
    const k = Math.round(r.top / 10);
    if (!byTop.has(k)) byTop.set(k, []);
    byTop.get(k).push(Math.round(r.height));
  }
  const runsEl = document.querySelector('.runs');
  return {
    max: w.length ? Math.max(...w) : 0, n: w.length,
    rows: [...byTop.values()].map((hs) => ({ heights: hs, ragged: Math.max(...hs) - Math.min(...hs) > 1 })),
    align: runsEl ? getComputedStyle(runsEl).alignItems : null,
  };
});
await page.goto('http://127.0.0.1:${PORT}/dashboard/#/run/' + encodeURIComponent(${JSON.stringify(rep.runs[0].id)}), { waitUntil: 'networkidle' });
await page.waitForTimeout(200);
await page.setViewportSize({ width: 380, height: 780 });
await page.waitForTimeout(250);
const narrow = await page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  width: Math.round((document.querySelector('.run--page') || document.body).getBoundingClientRect().width),
  win: window.innerWidth,
}));
await page.setViewportSize({ width: 1280, height: 900 });

// Страница проверок стенда (#/verify): каскад, его шаги и прогоны — по артефакту, без отдельного файла.
await page.goto('http://127.0.0.1:${PORT}/dashboard/#/verify', { waitUntil: 'networkidle' });
await page.waitForTimeout(350);
const vPage = {
  title: (await page.locator('h2').first().innerText()).includes('проверки стенда'),
  steps: await page.locator('.grid--journal .jrow').count(),
  runs: await page.locator('.run--page').count(),
};
await page.goto('http://127.0.0.1:${PORT}/dashboard/', { waitUntil: 'networkidle' });
console.log(JSON.stringify({ groups, runsInGroups, fatal, visible, hidden, opened, closed, styled, errors, bad, vPage, layout, narrow, cards }));
await browser.close();
`, 'utf8');
      const r = spawnSync(process.execPath, [probe], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
      const line = ((r.stdout || '') + (r.stderr || '')).split('\n').find((l) => l.startsWith('{'));
      if (!line) step('дашборд в браузере', 'НЕТ', ((r.stderr || '').split('\n').filter(Boolean).pop() || 'браузер не ответил').slice(0, 160));
      else {
        const d = JSON.parse(line);
        const problems = [];
        if (!d.layout) problems.push('страница прогона не отрисовалась для замера раскладки');
        else {
          if (Math.abs(d.layout.left - d.layout.right) > 2) problems.push(`страница прогона не центрирована: слева ${d.layout.left}, справа ${d.layout.right}`);
          if (d.layout.width < 900) problems.push(`контент шириной ${d.layout.width} — ширина не используется`);
          if (d.layout.maxw === 'none') problems.push('у контейнера нет фиксированной ширины (max-width: none)');
          if (d.layout.overflow) problems.push('на широком экране горизонтальная прокрутка');
          if (d.layout.blockMax > 1140) problems.push(`блок страницы прогона шириной ${d.layout.blockMax} — тянется резиной`);
        }
        if (d.cards && d.cards.n && d.cards.max > 420) problems.push(`карточка списка шириной ${d.cards.max} — тянется резиной`);
        // Карточки в ряду одной высоты: рваные низы ломают сетку, а свечение при ховере обводит излом.
        if (d.cards && d.cards.rows && d.cards.rows.some((r) => r.ragged)) problems.push(`карточки в ряду разной высоты: ${JSON.stringify(d.cards.rows.filter((r) => r.ragged))}`);
        if (d.cards && d.cards.align && d.cards.align !== 'stretch') problems.push(`у списка карточек align-items: ${d.cards.align}, нужен stretch`);
        if (d.narrow && d.narrow.overflow) problems.push('на узком экране (380px) горизонтальная прокрутка');
        if (!d.vPage || !d.vPage.title) problems.push('страница проверок стенда не открылась по #/verify');
        else if (d.vPage.steps < 2) problems.push(`на странице проверок всего ${d.vPage.steps} строк — похоже, каскад не показан`);
        if (d.groups !== models.length) problems.push(`групп ${d.groups} != моделей ${models.length}`);
        if (d.runsInGroups !== rep.runs.length) problems.push(`прогонов в группах ${d.runsInGroups} != ${rep.runs.length}`);
        if (d.fatal) problems.push('аварийный экран');
        if (models.length > 1 && d.visible >= d.groups) problems.push('фильтр не сузил список');
        if (d.hidden !== 0) problems.push('фильтр по мусору не спрятал прогоны');
        if (d.opened !== d.groups) problems.push(`«развернуть все» раскрыло ${d.opened} из ${d.groups}`);
        if (d.closed !== 0) problems.push(`«свернуть все» оставило раскрытых ${d.closed}`);
        // Кнопки панели управления — в теме прогона, а не браузерные по умолчанию.
        if (!d.styled || ['rgb(239, 239, 239)', 'buttonface', 'rgba(0, 0, 0, 0)'].includes(d.styled.bg)) {
          problems.push(`кнопки панели управления браузерные по умолчанию (фон ${d.styled && d.styled.bg})`);
        } else if (d.styled.radius !== '999px') {
          problems.push(`кнопки панели управления не в теме (радиус ${d.styled.radius})`);
        }
        if (d.errors.length || d.bad.length) problems.push('консоль/ответы: ' + (d.bad[0] || d.errors[0]).slice(0, 120));
        step('дашборд в браузере', problems.length ? 'НЕТ' : 'ok',
          problems.length ? problems.join('; ') : `раскладка ${d.layout ? d.layout.width + 'px (поля ' + d.layout.left + '/' + d.layout.right + ')' : '—'}, групп ${d.groups}, прогонов ${d.runsInGroups}, фильтр ${d.visible}→${d.hidden}, разворот ${d.opened}/${d.groups}→${d.closed}, кнопки в теме, консоль чистая`);
      }
    } finally {
      try { fs.unlinkSync(probe) } catch { /* уже нет */ }
      srv.kill();
      await new Promise((s) => setTimeout(s, 500));
    }
  }
}

// 5. опубликованная площадка (только с --live: нужна сеть и включённый Pages)
if (process.argv.includes('--live')) {
  const SITE = process.env.BENCH_SITE_URL || 'https://exclusivelogin.github.io/quantum_ai_benchmark';
  const probe = async (p) => { try { return (await fetch(SITE + p, { redirect: 'follow' })).status } catch { return 0 } };
  const dashboard = await probe('/dashboard/');
  const artifact = await probe('/reports/index.json');
  const schema = await probe('/schema/reports.mjs');
  const repoFile = await probe('/AGENTS.md');
  const bad = [];
  if (dashboard !== 200) bad.push(`дашборд не отвечает (${dashboard})`);
  if (artifact !== 200) bad.push(`артефакт отчётов не опубликован (${artifact})`);
  if (schema !== 200) bad.push(`схема не опубликована (${schema})`);
  // в артефакте нет AGENTS.md: если он отдаётся, Pages собирает ветку, а не наш артефакт
  if (repoFile === 200) bad.push('в корне сайта лежат файлы репозитория (AGENTS.md) — Pages собирается из ветки, а не из Actions');
  step('опубликованная площадка', bad.length ? 'НЕТ' : 'ok',
    bad.join('; ') || `дашборд, артефакт и схема на месте (${SITE})`);
}

console.log('самопроверка стенда:');
for (const { name, state, note } of results) {
  const mark = state === 'ok' ? 'ok  ' : state === 'пропуск' ? 'проп ' : 'НЕТ ';
  console.log(`  ${mark} ${name.padEnd(20)} ${note || ''}`);
}
const failed = results.filter((r) => r.state === 'НЕТ');
const skipped = results.filter((r) => r.state === 'пропуск');
console.log(failed.length
  ? `SELFTEST — FAIL: не прошло ${failed.length} из ${results.length}`
  : `SELFTEST — PASS: ${results.length - skipped.length} проверок${skipped.length ? `, ${skipped.length} пропущено (см. выше)` : ''}`);
process.exit(failed.length ? 1 : 0);
