#!/usr/bin/env node
/**
 * Приёмка lite-прогона: 18 прокликиваний из spec/ACCEPTANCE.md + кадры в acceptance/.
 *
 * Запуск: npm run acceptance (или node scripts/acceptance.mjs)
 * Своя команда поднимает `npm run lite` на свободном порту, гоняет headless-браузер
 * 1280×900 и пишет acceptance/results.json + PNG-кадры.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const runRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(runRoot, 'acceptance');
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.png') || f.endsWith('.json')) fs.rmSync(path.join(outDir, f));

const PORT = 5190 + Math.floor(Math.random() * 40);
const URL = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const consoleIssues = [];
let browser, server;

function log(...a) { console.log('[acceptance]', ...a); }

async function startLite() {
  server = spawn('npm', ['run', 'lite', '--', '--port', String(PORT), '--host', '127.0.0.1'], {
    cwd: runRoot, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32',
  });
  server.on('error', (e) => log('spawn-ошибка: ' + e.message));
  let out = '';
  server.stdout.on('data', (d) => { out += d; });
  server.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 100; i++) {
    if (/lite: http:/i.test(out)) return true;
    try {
      const r = await fetch(URL, { method: 'HEAD' });
      if (r.ok) return true;
    } catch { /* ещё стартует */ }
    await sleep(200);
  }
  throw new Error('lite-дверь не поднялась: ' + out.slice(-600));
}

async function stopLite() {
  if (!server) return;
  const pid = server.pid;
  server.kill('SIGTERM');
  if (process.platform === 'win32' && pid) {
    // shell:true → npm-обёртка живёт дальше; гасим всё дерево
    spawn('taskkill', ['/pid', String(pid), '/T', '/f'], { stdio: 'ignore', shell: false });
  }
  await sleep(400);
  server = null;
}

let page;
const ev = (fn, arg) => page.evaluate(fn, arg);
async function shot(name) {
  const file = `${String(results.length + 1).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: path.join(outDir, file) });
  if (results.length) results[results.length - 1].shots.push(file);
  return file;
}

async function step(num, title, fn) {
  const rec = { id: num, title, status: 'ok', facts: [], problems: [], shots: [] };
  try {
    const out = await fn(rec);
    if (out && out.facts) rec.facts.push(...out.facts);
    if (out && out.problems) rec.problems.push(...out.problems);
  } catch (e) {
    rec.status = 'problem';
    rec.problems.push('исключение: ' + (e && e.message ? e.message : String(e)));
  }
  if (!rec.problems.length && !rec.facts.length) { rec.status = 'problem'; rec.problems.push('нет фактов'); }
  if (rec.problems.length) rec.status = 'problem';
  results.push(rec);
  log(`${rec.status === 'ok' ? 'ok  ' : 'FAIL'} ${num}) ${title}`);
  if (rec.facts.length) log('     ' + rec.facts.join(' · '));
  if (rec.problems.length) log('     ПРОБЛЕМЫ: ' + rec.problems.join(' · '));
  return rec;
}

/** Метрики сцены: координаты, связи, акцент, выбранное. */
const sceneState = () => ev(() => {
  const e = window.__qnc.engine;
  const c = document.querySelector('.scene-panel canvas');
  const r = c.getBoundingClientRect();
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, h = 0;
  for (let i = 0; i < e.count; i++) {
    const x = e.sx[i], y = e.sy[i];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    h = (h * 31 + Math.round(x) * 7 + Math.round(y) * 13) | 0;
  }
  return {
    topology: e.topology,
    count: e.count,
    links: e.linkCount,
    drawn: e.drawnLinks,
    spin: e.spin,
    hash: h,
    bounds: [Math.round(minX), Math.round(maxX), Math.round(minY), Math.round(maxY)],
    canvas: [Math.round(r.width), Math.round(r.height)],
    selected: [...window.__qnc.store.selected],
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    speed: window.__qnc.store.speed,
    density: window.__qnc.store.linkDensity,
    pulseHz: window.__qnc.store.pulseHz,
    morphMs: e.cfg.morphMs,
  };
});

/** Пиксели канваса: фон, чернила, контраст (без readback-предупреждения). */
const canvasPixels = (sel) => ev((s) => {
  const c = document.querySelector(s);
  const off = document.createElement('canvas');
  off.width = c.width; off.height = c.height;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(c, 0, 0);
  const d = ctx.getImageData(0, 0, off.width, off.height).data;
  const L = [];
  let bg = null, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    L.push(l);
    if (i === 4 * 3) { bg = l; }
    n++;
  }
  const sorted = [...L].sort((a, b) => a - b);
  const q = (f) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(f * (sorted.length - 1))))];
  const corner = [d[0], d[1], d[2]];
  return {
    w: off.width, h: off.height,
    corner,
    bg: +bg.toFixed(4),
    p001: +q(0.001).toFixed(4), p005: +q(0.005).toFixed(4), p02: +q(0.02).toFixed(4), p50: +q(0.5).toFixed(4), p98: +q(0.98).toFixed(4), p999: +q(0.999).toFixed(4),
    ratio: +(((Math.max(bg, q(0.98)) + 0.05) / (Math.min(bg, q(0.005)) + 0.05))).toFixed(3),
  };
}, sel);

async function setSlider(kind, value) {
  await ev(({ k, v }) => {
    const labels = [...document.querySelectorAll('.slider')];
    const lab = labels.find((l) => l.querySelector('.slider-label') && l.querySelector(`input`));
    const all = labels.map((l) => ({ label: l.querySelector('.slider-label').textContent, input: l.querySelector('input') }));
    const map = { speed: 'СКОРОСТЬ', linkDensity: 'ПЛОТНОСТЬ СВЯЗЕЙ', pulseHz: 'ЧАСТОТА ИМПУЛЬСОВ', particleCount: 'ЧАСТИЦЫ' };
    const found = all.find((x) => x.label === map[k]);
    const input = found.input;
    // React-контрол: без нативного сеттераonChange не сработает
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    void lab;
  }, { k: kind, v: value });
  await sleep(250);
}

async function sliderValue(kind) {
  return ev((k) => {
    const map = { speed: 'СКОРОСТЬ', linkDensity: 'ПЛОТНОСТЬ СВЯЗЕЙ', pulseHz: 'ЧАСТОТА ИМПУЛЬСОВ', particleCount: 'ЧАСТИЦЫ' };
    const found = [...document.querySelectorAll('.slider')].find((l) => l.querySelector('.slider-label').textContent === map[k]);
    return { text: found.querySelector('.slider-value').textContent, raw: Number(found.querySelector('input').value) };
  }, kind);
}

async function waitLogLevel(level, timeout = 9000) {
  const t0 = Date.now();
  for (;;) {
    const hit = await ev((lv) => window.__qnc.store.logs.some((l) => l.level === lv), level);
    if (hit) return true;
    if (Date.now() - t0 > timeout) return false;
    await sleep(250);
  }
}

async function logRate(seconds) {
  const before = await ev(() => window.__qnc.store.logSeq || window.__qnc.store.logs.length);
  const t0 = Date.now();
  await sleep(seconds * 1000);
  const after = await ev(() => window.__qnc.store.logSeq || window.__qnc.store.logs.length);
  return (after - before) / ((Date.now() - t0) / 1000);
}

async function main() {
  await startLite();
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  page.on('pageerror', (e) => consoleIssues.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleIssues.push(`${m.type()}: ${m.text()}`);
  });
  page.on('response', (r) => { if (r.status() >= 400) consoleIssues.push(`http ${r.status()}: ${r.url()}`); });
  page.on('requestfailed', (r) => consoleIssues.push('requestfailed: ' + r.url()));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__qnc && !!window.__qnc.engine);
  await sleep(2500);

  // 1 — старт, zones, dock, живые приборы
  await step(1, 'Старт: 5 зон, 4 панели, док, живая сцена', async (rec) => {
    await shot('start');
    const s = await ev(() => {
      const zones = [...document.querySelectorAll('.panel')].map((p) => {
        const r = p.getBoundingClientRect();
        return { cls: p.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      });
      let overlaps = 0;
      for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) {
        const A = zones[i], B = zones[j];
        const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
        const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
        if (ox > 1 && oy > 1) overlaps++;
      }
      return {
        zones,
        overlaps,
        sliders: document.querySelectorAll('.dock input[type=range]').length,
        presets: document.querySelectorAll('.dock .preset').length,
        sound: !!document.querySelector('.dock .sound'),
        order: [...document.querySelectorAll('.telemetry > .panel')].map((p) => p.className.replace('panel ', '').split(' ')[0]),
        doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        vp: [innerWidth, innerHeight],
        count: window.__qnc.engine.count,
        links: window.__qnc.engine.linkCount,
        drawn: window.__qnc.engine.drawnLinks,
        morphMs: window.__qnc.engine.cfg.morphMs,
        eqBars: window.__qnc.engine.eqBars.length,
        locus: window.__qnc.engine.locus.length,
        logs: window.__qnc.store.logs.length,
        scopeCh: [window.__qnc.engine.getScope(0).buf.length, window.__qnc.engine.getScope(1).buf.length],
      };
    });
    rec.facts.push(`зон=${s.zones.length}`, `пересечений=${s.overlaps}`, `порядок панелей=${s.order.join(',')}`,
      `слайдеров=${s.sliders}`, `пресетов=${s.presets}`, `звук=${s.sound}`,
      `докум=${s.doc.join('x')}, вьюпор=${s.vp.join('x')}, прокрутки${s.doc[0] <= s.vp[0] && s.doc[1] <= s.vp[1] ? 'нет' : 'ЕСТЬ'}`,
      `частиц=${s.count}`, `связей=${s.links} (нарисовано ${s.drawn})`, `морфинг=${s.morphMs}мс`, `полос=${s.eqBars}`, `узлов локуса=${s.locus}`,
      `буфер осцилла=${s.scopeCh.join('+')}`, `строк лога=${s.logs}`);
    const u1 = await ev(() => document.querySelector('.uptime b').textContent);
    await sleep(2200);
    const u2 = await ev(() => document.querySelector('.uptime b').textContent);
    rec.facts.push(`UPTIME ${u1} → ${u2}`);
    const grew = await ev(() => window.__qnc.store.logs.length);
    rec.facts.push(`лог через 2.2с = ${grew} строк`);
    const px = await canvasPixels('.scene-panel canvas');
    rec.facts.push(`фон сцены L=${px.p50}`, `контраст ${px.ratio}`);
    if (s.overlaps > 0 || s.sliders !== 4 || s.presets !== 4 || !s.sound || s.order.join(',') !== 'terminal,scope,equalizer,locus') {
      rec.problems.push('раскладка/док/порядок панелей не совпали: ' + JSON.stringify({ o: s.overlaps, sl: s.sliders, pr: s.presets, so: s.sound, ord: s.order }));
    }
    if (u1 === u2) rec.problems.push('UPTIME не идёт');
    if (grew <= s.logs) rec.problems.push('лог не растёт');
  });

  // 2 — Neuronal Calm
  await step(2, 'Пресет Neuronal Calm', async (rec) => {
    await page.click('.preset[data-preset="neuronal-calm"]');
    await sleep(1600);
    await shot('preset-calm');
    const s = await sceneState();
    const sv = {
      speed: await sliderValue('speed'), density: await sliderValue('linkDensity'), pulse: await sliderValue('pulseHz'),
    };
    const active = await ev(() => document.querySelector('.preset.active')?.dataset.preset);
    const px = await canvasPixels('.scene-panel canvas');
    rec.facts.push(`акцент=${s.accent}`, `топология=${s.topology}`, `док=${sv.speed.text}/${sv.density.text}/${sv.pulse.text}`,
      `активная кнопка=${active}`, `связей=${s.links}`, `контраст сцены=${px.ratio}`);
    if (active !== 'neuronal-calm') rec.problems.push('кнопка пресета не подсвечена');
    if (s.accent.toLowerCase() !== '#00f0ff') rec.problems.push('акцент не циан: ' + s.accent);
    if (sv.speed.raw !== 1 || sv.density.raw !== 0.55 || Math.abs(sv.pulse.raw - 1.2) > 1e-6) rec.problems.push('док-значения не 1.00x/55%/1.2 Hz');
    if (s.topology !== 'sphere') rec.problems.push('топология не sphere');
  });

  // 3 — Synaptic Storm
  await step(3, 'Пресет Synaptic Storm: плотный пучок, WARN', async (rec) => {
    const before = await sceneState();
    await shot('before-storm');
    await page.click('.preset[data-preset="synaptic-storm"]');
    await sleep(1800);
    const s = await sceneState();
    await shot('preset-storm');
    const warn = await waitLogLevel('WARN', 9000);
    const sv = { speed: await sliderValue('speed'), density: await sliderValue('linkDensity'), pulse: await sliderValue('pulseHz') };
    const sel = s.selected.length;
    rec.facts.push(`акцент=${s.accent}`, `топология=${s.topology}`, `док=${sv.speed.text}/${sv.density.text}/${sv.pulse.text}`,
      `связей ${before.links} → ${s.links}`, `нарисовано ${before.drawn} → ${s.drawn}`, `WARN в логе=${warn}`, `выбрано узлов=${sel}`);
    if (s.accent.toLowerCase() !== '#ff0055') rec.problems.push('акцент не магенто: ' + s.accent);
    if (s.drawn <= before.drawn * 1.15) rec.problems.push(`связей не стало заметно больше (${before.drawn} → ${s.drawn})`);
    if (!warn) rec.problems.push('WARN в логе так и не появился');
    if (s.topology !== 'bundle') rec.problems.push('топология не bundle');
    if (sel !== 0) rec.problems.push('пресет выбрал узлы');
  });

  // 4 — Quantum Drift
  await step(4, 'Пресет Quantum Drift', async (rec) => {
    await page.click('.preset[data-preset="quantum-drift"]');
    await sleep(1800);
    await shot('preset-drift');
    const s = await sceneState();
    const sv = { speed: await sliderValue('speed'), density: await sliderValue('linkDensity'), pulse: await sliderValue('pulseHz') };
    rec.facts.push(`акцент=${s.accent}`, `топология=${s.topology}`, `док=${sv.speed.text}/${sv.density.text}/${sv.pulse.text}`, `связей=${s.links}`);
    if (s.accent.toLowerCase() !== '#0066ff') rec.problems.push('акцент не синий');
    if (s.topology !== 'vortex') rec.problems.push('топология не vortex');
  });

  // 5 — Core Overclock
  await step(5, 'Пресет Core Overclock: тор, PULSE', async (rec) => {
    await page.click('.preset[data-preset="core-overclock"]');
    await sleep(1800);
    const s = await sceneState();
    await shot('preset-overclock');
    const pulse = await waitLogLevel('PULSE', 9000);
    const sv = { speed: await sliderValue('speed'), density: await sliderValue('linkDensity'), pulse: await sliderValue('pulseHz') };
    rec.facts.push(`акцент=${s.accent}`, `топология=${s.topology}`, `док=${sv.speed.text}/${sv.density.text}/${sv.pulse.text}`, `PULSE в логе=${pulse}`);
    if (s.accent.toLowerCase() !== '#ff8a00') rec.problems.push('акцент не янтарный');
    if (s.topology !== 'torus') rec.problems.push('топология не torus');
    if (!pulse) rec.problems.push('PULSE в логе не появился');
  });

  // 6 — библиотека топологий
  await step(6, 'Топологии: 4 карточки, морфинг, fractures', async (rec) => {
    const ids = ['helix', 'bundle-broken', 'fractal-tree', 'lattice-cube'];
    const seen = [];
    for (const id of ids) {
      await page.click(`.topo-card[data-topo="${id}"]`);
      await sleep(180);
      const mid = await sceneState();
      await sleep(1200);
      const s = await sceneState();
      seen.push({ id, topo: s.topology, midHash: mid.hash, finalHash: s.hash, bounds: s.bounds });
      await shot('topo-' + id);
    }
    const active = await ev(() => document.querySelector('.topo-card.active')?.dataset.topo);
    rec.facts.push(...seen.map((x) => `${x.id}→${x.topo} hash ${x.midHash}→${x.finalHash} силуэт=${x.bounds.join(',')}`),
      `активная карточка=${active}`, `морфинг=${(await sceneState()).morphMs}мс`);
    for (const x of seen) {
      if (x.topo !== x.id) rec.problems.push(`${x.id}: topology не переключилась (${x.topo})`);
      if (x.midHash === x.finalHash) rec.problems.push(`${x.id}: промежуток морфинга совпал с конечным (рывок?)`);
    }
    if (new Set(seen.map((x) => x.finalHash)).size !== ids.length) rec.problems.push('силуэты топологий не различаются');
  });

  // 7 — NX-03
  await step(7, 'Строка NX-03: оттенок узла, акцент не меняется', async (rec) => {
    await page.click('.preset[data-preset="neuronal-calm"]');
    await sleep(1500);
    const before = await sceneState();
    await shot('node-before');
    await page.click('.node[data-node="NX-03"]');
    await sleep(600);
    const sel = await sceneState();
    await shot('node-selected');
    const eqSel = await ev(() => [...window.__qnc.store.selected]);
    const hue = await ev(() => getComputedStyle(document.querySelector('.node[data-node="NX-03"] .node-id')).color);
    const accentVar = await ev(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    rec.facts.push(`выбрано=${JSON.stringify(sel.selected)}`, `акцент шапки=${accentVar}`, `оттенок NX-03=${hue}`, `eq-выбор=${JSON.stringify(eqSel)}`);
    if (sel.selected.join(',') !== '2') rec.problems.push('NX-03 не выбран (индекс 2)');
    if (sel.accent.toLowerCase() !== before.accent.toLowerCase()) rec.problems.push('акцент при выборе узла изменился');
    if (sel.hash === before.hash) rec.problems.push('сцена не изменилась после выбора');
    await page.click('.node[data-node="NX-03"]');
    await sleep(500);
    const off = await sceneState();
    rec.facts.push(`повторный клик: выбрано=${off.selected.length}`, `hash ${sel.hash} → ${off.hash}`);
    if (off.selected.length !== 0) rec.problems.push('повторный клик не снял узел');
    if (off.hash === sel.hash) rec.problems.push('повторный клик не вернул сцену');
  });

  // 8 — плотность связей
  await step(8, 'Слайдер ПЛОТНОСТЬ СВЯЗЕЙ в максимум', async (rec) => {
    await setSlider('linkDensity', 0.1);
    const before = await sceneState();
    await shot('density-low');
    await setSlider('linkDensity', 1);
    const after = await sceneState();
    await shot('density-max');
    const sv = await sliderValue('linkDensity');
    rec.facts.push(`подпись=${sv.text}`, `связей ${before.links} → ${after.links}`, `нарисовано ${before.drawn} → ${after.drawn}`);
    if (after.drawn <= before.drawn * 1.5) rec.problems.push(`плотность не выросла (${before.drawn} → ${after.drawn})`);
    if (sv.text !== '100%') rec.problems.push('подпись не 100%');
  });

  // 9 — скорость
  await step(9, 'Слайдер СКОРОСТЬ: вращение ускорилось', async (rec) => {
    const rot = async () => {
      const a = await ev(() => window.__qnc.engine.spin);
      await sleep(400);
      const b = await ev(() => window.__qnc.engine.spin);
      return b - a;
    };
    await setSlider('speed', 0.3);
    const dSlow = await rot();
    await setSlider('speed', 3);
    const dFast = await rot();
    await shot('speed-max');
    const sv = await sliderValue('speed');
    rec.facts.push(`подпись=${sv.text}`, `нарабатывание spin за 0.4с: ${dSlow.toFixed(3)} → ${dFast.toFixed(3)} рад`);
    if (dFast <= dSlow * 2) rec.problems.push(`вращение не ускорилось (${dSlow.toFixed(3)} → ${dFast.toFixed(3)})`);
    if (sv.text !== '3.00x') rec.problems.push('подпись не 3.00x');
  });

  // 10 — частота импульсов
  await step(10, 'Слайдер ЧАСТОТА ИМПУЛЬСОВ: лог и осцилл.', async (rec) => {
    await setSlider('pulseHz', 0.4);
    const slow = await logRate(5);
    const scopeSlow = await ev(() => {
      const b = Array.from(window.__qnc.engine.getScope(0).buf);
      let peaks = 0;
      for (let i = 1; i < b.length; i++) if (b[i] > b[i - 1] && b[i] > 0.55) peaks++;
      return peaks;
    });
    await setSlider('pulseHz', 4.5);
    const fast = await logRate(5);
    const scopeFast = await ev(() => {
      const b = Array.from(window.__qnc.engine.getScope(0).buf);
      let peaks = 0;
      for (let i = 1; i < b.length; i++) if (b[i] > b[i - 1] && b[i] > 0.55) peaks++;
      return peaks;
    });
    const sv = await sliderValue('pulseHz');
    await shot('pulse-max');
    rec.facts.push(`подпись=${sv.text}`, `строк лога/с ${slow.toFixed(2)} → ${fast.toFixed(2)}`, `пиков CH1 ${scopeSlow} → ${scopeFast}`);
    if (fast <= slow * 1.4) rec.problems.push(`частота логов не выросла (${slow.toFixed(2)} → ${fast.toFixed(2)}/с)`);
    if (sv.text !== '4.5 Hz') rec.problems.push('подпись не 4.5 Hz');
  });

  // 11 — курсор
  await step(11, 'Курсор над сценой: частицы расступаются, кольцо', async (rec) => {
    const box = await ev(() => {
      const r = document.querySelector('.scene-panel canvas').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    // на 3x частицы проносят зону курсора слишком быстро: приводим вращение к 1x
    await setSlider('speed', 1);
    const before = await ev(() => Math.max(...Array.from(window.__qnc.engine.offX).map(Math.abs)));
    await page.mouse.move(box.x, box.y);
    await sleep(500);
    const after = await ev(async () => {
      const e = window.__qnc.engine;
      let max = 0;
      for (let k = 0; k < 90; k++) {
        await new Promise((r) => requestAnimationFrame(r));
        for (let i = 0; i < e.count; i++) max = Math.max(max, Math.hypot(e.offX[i], e.offY[i]));
      }
      return { max, ring: { x: e.cursor.x, y: e.cursor.y, inside: e.cursor.inside } };
    });
    await shot('cursor');
    rec.facts.push(`макс. смещение частиц ${before.toFixed(1)} → ${after.max.toFixed(1)} px (скорость 1.0x)`, `кольцо=${JSON.stringify(after.ring)}`);
    if (after.max < 8) rec.problems.push('частицы не расступаются под курсором');
  });

  // 12 — ударная волна
  await step(12, 'Клик по сцене: ударная волна', async (rec) => {
    const box = await ev(() => {
      const r = document.querySelector('.scene-panel canvas').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(box.x + 40, box.y + 30);
    await page.mouse.down();
    await page.mouse.up();
    const w = await ev(() => window.__qnc.engine.waves.map((x) => ({ r: x.r, t: x.t })));
    await shot('wave');
    await sleep(1500);
    const gone = await ev(() => window.__qnc.engine.waves.length);
    rec.facts.push(`волн=${JSON.stringify(w)}`, `через 1.5с волн=${gone}`);
    if (!w.length) rec.problems.push('волна не rodsилась');
    if (gone !== 0) rec.problems.push('волна не затухает');
  });

  // 13 — светлая тема
  await step(13, 'Кнопка темы: светлый UI и канвасы, контраст', async (rec) => {
    const dark = {
      scene: await canvasPixels('.scene-panel canvas'),
      scope: await canvasPixels('.scope canvas'),
      eq: await canvasPixels('.equalizer canvas'),
      locus: await canvasPixels('.locus canvas'),
    };
    await page.click('.theme-btn');
    await sleep(900);
    const light = {
      theme: await ev(() => document.documentElement.dataset.theme),
      btn: await ev(() => document.querySelector('.theme-btn').textContent.trim()),
      scene: await canvasPixels('.scene-panel canvas'),
      scope: await canvasPixels('.scope canvas'),
      eq: await canvasPixels('.equalizer canvas'),
      locus: await canvasPixels('.locus canvas'),
    };
    await shot('light-theme');
    const lightBg = await ev(() => getComputedStyle(document.querySelector('.scene-panel')).backgroundColor);
    rec.facts.push(`тема=${light.theme}`, `кнопка=${light.btn}`, `фон панели=${lightBg}`,
      `фоны канвасов light: scene L=${light.scene.p50}, scope=${light.scope.p50}, eq=${light.eq.p50}, locus=${light.locus.p50}`,
      `фоны канвасов dark: scene L=${dark.scene.p50}, scope=${dark.scope.p50}, eq=${dark.eq.p50}, locus=${dark.locus.p50}`,
      `контраст scene light=${light.scene.ratio} (p005=${light.scene.p005}, p98=${light.scene.p98})`,
      `контраст scene dark=${dark.scene.ratio}`);
    for (const k of ['scene', 'scope', 'eq', 'locus']) {
      const px = light[k];
      const spread = Math.max(Math.abs(px.p50 - px.p001), Math.abs(px.p999 - px.p50));
      if (spread < 0.25) rec.problems.push(`|чернила-фон| < 0.25 на ${k}: ${spread}`);
    }
    if (light.scene.p50 < 0.6) rec.problems.push('фон scene-канваса не светлый');
    if (light.scope.p50 < 0.6 || light.eq.p50 < 0.6 || light.locus.p50 < 0.6) rec.problems.push('один из канвасов остался тёмным');
    if (!light.btn.includes('dark')) rec.problems.push('кнопка не показывает ☾ dark');
    if (light.scene.ratio < dark.scene.ratio - 0.7) rec.problems.push(`светлая тема хуже тёмной больше 0.7 (${dark.scene.ratio} → ${light.scene.ratio})`);
    await page.click('.theme-btn');
    await sleep(700);
    rec.facts.push(`тема возвращена=${await ev(() => document.documentElement.dataset.theme)}`);
  });

  // 14 — звук
  await step(14, 'Кнопка Звук: вкл/выкл', async (rec) => {
    const btn = await ev(() => document.querySelector('.dock .sound').getAttribute('aria-pressed'));
    await page.click('.dock .sound');
    await sleep(800);
    const on = await ev(() => ({
      pressed: document.querySelector('.dock .sound').getAttribute('aria-pressed'),
      store: window.__qnc.store.sound,
      dataSound: document.querySelector('.dock .sound').dataset.sound,
    }));
    await shot('sound-on');
    await page.click('.dock .sound');
    await sleep(600);
    const off = await ev(() => document.querySelector('.dock .sound').getAttribute('aria-pressed'));
    rec.facts.push(`старое состояние=${btn}`, `включено=${JSON.stringify(on)}`, `выключено=${off}`);
    if (on.pressed !== 'true' || on.store !== true) rec.problems.push('звук не включился по клику');
    if (off !== 'false') rec.problems.push('звук не выключился повторным кликом');
  });

  // 15 — приборы
  await step(15, 'Приборы: реагируют на смену сцены, не реагируют на impulse', async (rec) => {
    const sig = () => ev(() => {
      const e = window.__qnc.engine;
      const bars = Array.from(e.eqBars);
      const sum = bars.reduce((a, b) => a + b, 0) / bars.length;
      const groups = [];
      for (let g = 0; g < 8; g++) groups.push(+(bars.slice(g * 6, g * 6 + 6).reduce((a, b) => a + b, 0) / 6).toFixed(3));
      const locus = e.locus.map((s) => [s.x, s.y, s.energy]);
      return { sum: +sum.toFixed(4), groups, locus, peaks: Array.from(e.eqPeaks) };
    });
    const a = await sig();
    await page.click('.preset[data-preset="synaptic-storm"]');
    await sleep(1800);
    const b = await sig();
    await shot('instruments-storm');
    await page.click('.preset[data-preset="neuronal-calm"]');
    await sleep(1800);
    const c = await sig();
    const beforePulse = await sig();
    await setSlider('pulseHz', 4.5);
    await sleep(1200);
    const afterPulse = await sig();
    const scope = await ev(async () => {
      const read = () => Array.from(window.__qnc.engine.getScope(0).buf);
      const s0 = read();
      await new Promise((r) => setTimeout(r, 300));
      const s1 = read();
      let diff = 0;
      for (let i = 0; i < s0.length; i++) if (Math.abs(s0[i] - s1[i]) > 1e-4) diff++;
      return diff;
    });
    rec.facts.push(`eq средн. ${a.sum} → ${b.sum} → ${c.sum}`, `осцилл CH1 изменился на ${scope} из 240 отсчётов за 0.3с`,
      `eq от частоты импульсов: ${beforePulse.sum} → ${afterPulse.sum}`, `locus от частоты: ${JSON.stringify(beforePulse.locus.map((x) => x[2].toFixed(2)))} → ${JSON.stringify(afterPulse.locus.map((x) => x[2].toFixed(2)))}`);
    const changed = Math.abs(a.sum - b.sum) / Math.max(1e-6, a.sum);
    const changedC = Math.abs(b.sum - c.sum) / Math.max(1e-6, b.sum);
    const drift = Math.abs(beforePulse.sum - afterPulse.sum) / Math.max(1e-6, beforePulse.sum);
    if (changed < 0.05 && changedC < 0.05) rec.problems.push('эквалайзер не реагирует на смену сцены');
    if (drift > 0.12) rec.problems.push(`эквалайзер едет от частоты импульсов (${beforePulse.sum} → ${afterPulse.sum})`);
    if (scope < 5) rec.problems.push('осциллограф не живёт от impulse-частоты');
  });

  // 16 — связи вблизи
  await step(16, 'Связи: короткие, градиент,focus-жирность', async (rec) => {
    const m = await ev(() => {
      const e = window.__qnc.engine;
      const c = document.querySelector('.scene-panel canvas');
      const diag = Math.hypot(c.clientWidth, c.clientHeight);
      const pairs = [];
      for (let l = 0; l < e.linkCount; l++) {
        const a = e.linkA[l], b = e.linkB[l];
        pairs.push(Math.hypot(e.sx[a] - e.sx[b], e.sy[a] - e.sy[b]));
      }
      pairs.sort((x, y) => x - y);
      return {
        pairs: pairs.length,
        max: pairs.length ? +pairs[pairs.length - 1].toFixed(1) : 0,
        median: pairs.length ? +pairs[Math.floor(pairs.length / 2)].toFixed(1) : 0,
        diag: +diag.toFixed(1),
        linkCount: e.linkCount,
        cfgCutoff: e.cfg.linkStyle.cutoffDefault,
      };
    });
    await shot('links-before-focus');
    await page.click('.node[data-node="NX-07"]');
    await sleep(600);
    const f = await ev(() => ({
      selected: [...window.__qnc.store.selected],
      linkCount: window.__qnc.engine.linkCount,
    }));
    await shot('links-focus');
    rec.facts.push(`длин связей=${m.pairs}`, `медиана=${m.median}px, максимум=${m.max}px при диагонали ${m.diag}`,
      `связей в движке=${m.linkCount}`, `cutoff=${m.cfgCutoff}`, `выбрано=${JSON.stringify(f.selected)}`);
    if (m.max > m.diag * 0.22) rec.problems.push(`связи-верёвки до ${m.max} px`);
    await page.click('.node[data-node="NX-07"]');
  });

  // 18 — число частиц (17 — консоль, в конце)
  await step(18, 'Слайдер ЧАСТИЦЫ: 60 и 400, приборы согласованы', async (rec) => {
    await page.click('.preset[data-preset="neuronal-calm"]');
    await sleep(1600);
    const base = await sceneState();
    await page.click('.node[data-node="NX-03"]');
    await sleep(300);
    await setSlider('particleCount', 60);
    await sleep(1200);
    const low = await sceneState();
    await shot('particles-60');
    const lowEq = await ev(() => ({
      bars: window.__qnc.engine.eqBars.length,
      locus: window.__qnc.engine.locus.length,
      bands: (() => { const s = new Set(); const b = window.__qnc.engine.eqBars; for (let g = 0; g < 8; g++) s.add(b.slice(g * 6, g * 6 + 6).map((v) => v.toFixed(2)).join(',')); return s.size; })(),
    }));
    await setSlider('particleCount', 400);
    await sleep(1200);
    const high = await sceneState();
    await shot('particles-400');
    const highEq = await ev(() => ({ bars: window.__qnc.engine.eqBars.length, locus: window.__qnc.engine.locus.length }));
    const sv = await sliderValue('particleCount');
    const aspect = (s) => { const [x0, x1, y0, y1] = s.bounds; return +((x1 - x0) / Math.max(1, y1 - y0)).toFixed(2); };
    rec.facts.push(`частиц ${low.count} / ${high.count}`, `подпись=${sv.text}`, `полос ${lowEq.bars}, узлов локуса ${lowEq.locus}, разных групп 6-полосных=${lowEq.bands}`,
      `при 400: полос=${highEq.bars}, узлов локуса=${highEq.locus}`, `выбрано ${JSON.stringify(low.selected)} → ${JSON.stringify(high.selected)}`,
      `топология ${low.topology} → ${high.topology}`, `пропорции силуэта ${aspect(low)} → ${aspect(high)}`, `связей ${low.links} → ${high.links}`);
    if (low.count !== 60 || high.count !== 400) rec.problems.push(`счётчики 60/400 не достигаются (${low.count}/${high.count})`);
    if (lowEq.bars !== 48 || lowEq.locus !== 8 || highEq.bars !== 48 || highEq.locus !== 8) rec.problems.push('число полос/узлов не稳定но');
    if (low.selected.join(',') !== high.selected.join(',')) rec.problems.push('счётчик частиц меняет выбран nodes');
    if (low.topology !== high.topology) rec.problems.push('топология не сохраняется');
    if (Math.abs(aspect(low) - aspect(high)) > 0.45) rec.problems.push(`силуэт вырождается: пропорции ${aspect(low)} → ${aspect(high)}`);
    await setSlider('particleCount', 150);
  });

  // 17 — консоль
  await step(17, 'Консоль: ноль ошибок', async (rec) => {
    const uniq = [...new Set(consoleIssues)];
    rec.facts.push(`собрано сообщений об ошибках/предупреждениях=${uniq.length}`);
    if (uniq.length) {
      rec.problems.push(...uniq.slice(0, 6));
    }
  });

  await browser.close();
  browser = null;
  await stopLite();

  const passed = results.filter((r) => r.status === 'ok').length;
  const summary = {
    run: 'runs/pi/venus-35b/20261228-2210-lite-first-pass',
    url: URL,
    startedAt: new Date().toISOString(),
    stepsTotal: results.length,
    stepsPassed: passed,
    steps: results,
    consoleIssues: [...new Set(consoleIssues)],
  };
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(summary, null, 2) + '\n');
  log(`итог ${passed}/${results.length}; acceptance/results.json`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch(async (e) => {
  log('ПАДЕЖ: ' + (e && e.stack ? e.stack : e));
  try { if (browser) await browser.close(); } catch { /* noop */ }
  await stopLite();
  process.exit(1);
});
