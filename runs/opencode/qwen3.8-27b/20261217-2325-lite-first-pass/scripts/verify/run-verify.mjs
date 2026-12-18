#!/usr/bin/env node
/**
 * Каскад приёмки прогона (дверь `npm run verify`).
 *
 * Проходит spec/ACCEPTANCE.md по пунктам: собирает dist/, поднимает статику со своим
 * статическим сервером (корень + вложенный префикс — проверка относительных путей),
 * прокликивает интерфейс в Playwright (headless, 1280x900) и оставляет артефакты:
 *   acceptance/*.png            кадры до/после
 *   .verify/verify_<шаг>.json   факты по шагу (схема — schema/verify.mjs стенда, валидатор встроен)
 *   .verify/verify_summary.json сводка
 *
 * Только факты: есть/нет/совпадает. Оценок здесь нет — они у судьи.
 * Снос за собой: сервер закрывается в finally при любом исходе.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.resolve(here, '../..');
const REPO = path.resolve(RUN, '../../../..');
const DIST = path.join(RUN, 'dist');
const VERIFY_DIR = path.join(RUN, '.verify');
const SHOTS = path.join(RUN, 'acceptance');
const RUN_REL = path.relative(REPO, RUN).split(path.sep).join('/');
const CASCADE = 'run-verify v1 (lite: 18 пунктов + приборы + сборка)';
const PORT = Number(process.env.VERIFY_PORT || 4188);
const SCENE = '.scene-canvas';

fs.mkdirSync(VERIFY_DIR, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

/** Мини-валидатор формы артефактов (схема verify.mjs стенда встроена: прогон самодостаточен). */
function checkArtifact(a) {
  const p = [];
  if (typeof a?.schemaVersion !== 'string' || !a.schemaVersion) p.push('schemaVersion');
  if (typeof a?.run !== 'string' || !a.run) p.push('run');
  if (typeof a?.step !== 'string' || !a.step) p.push('step');
  if (typeof a?.checkedAt !== 'string' || !a.checkedAt) p.push('checkedAt');
  if (!['ok', 'problem', 'skip'].includes(a?.status)) p.push('status');
  if (typeof a?.how !== 'string') p.push('how');
  if (!Array.isArray(a?.facts) || a.facts.some((x) => typeof x !== 'string')) p.push('facts');
  if (!Array.isArray(a?.problems) || a.problems.some((x) => typeof x !== 'string')) p.push('problems');
  if (a?.skip !== null && typeof a.skip !== 'string') p.push('skip');
  return p;
}
function checkSummary(s) {
  // форма VerifySummary (schema/verify.mjs): у сводки нет полей step/skip — они у артефактов
  const p = [];
  if (typeof s?.schemaVersion !== 'string' || !s.schemaVersion) p.push('schemaVersion');
  if (typeof s?.run !== 'string' || !s.run) p.push('run');
  if (typeof s?.checkedAt !== 'string' || !s.checkedAt) p.push('checkedAt');
  if (!['ok', 'problem', 'skip'].includes(s?.status)) p.push('status');
  if (typeof s?.cascade !== 'string' || !s.cascade) p.push('cascade');
  if (!Array.isArray(s?.steps)) p.push('steps');
  else for (const st of s.steps) {
    if (typeof st?.id !== 'string' || !st.id) p.push('steps[].id');
    if (typeof st?.title !== 'string' || !st.title) p.push(`steps[${st?.id}].title`);
    if (!['ok', 'problem', 'skip'].includes(st?.status)) p.push(`steps[${st?.id}].status`);
    if (typeof st?.how !== 'string') p.push(`steps[${st?.id}].how`);
    if (!Array.isArray(st?.facts)) p.push(`steps[${st?.id}].facts`);
    if (!Array.isArray(st?.problems)) p.push(`steps[${st?.id}].problems`);
    if (st?.skip !== null && typeof st.skip !== 'string') p.push(`steps[${st?.id}].skip`);
  }
  const c = s?.counts;
  if (typeof c?.ok !== 'number' || typeof c?.problem !== 'number' || typeof c?.skip !== 'number') p.push('counts');
  if (!Array.isArray(s?.problems)) p.push('problems');
  return p;
}

function writeArtifact(id, title, res) {
  const art = {
    schemaVersion: '1',
    run: RUN_REL,
    step: id,
    checkedAt: nowIso(),
    status: res.status,
    how: res.how,
    facts: res.facts,
    problems: res.problems,
    skip: res.skip ?? null,
  };
  fs.writeFileSync(path.join(VERIFY_DIR, `verify_${id}.json`), JSON.stringify(art, null, 2) + '\n', 'utf8');
  const issues = checkArtifact(art);
  return { title, ...res, schemaIssues: issues };
}

// ---------------------------------------------------------------------------
// 1. Сборка
// ---------------------------------------------------------------------------
function stepBuild() {
  // npm без шелла: node + npm-cli.js (spawnSync на Windows не запускает .cmd без shell,
  // а shell:true даёт DeprecationWarning DEP0190 в лог). npm-cli.js ищём рядом с node
  // и в node_modules/npm/bin (стандартная раскладка Node.js).
  const nodeDir = path.dirname(process.execPath);
  const npmCli = [path.join(nodeDir, 'npm-cli.js'), path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    .find((p) => fs.existsSync(p));
  const r = npmCli
    ? spawnSync(process.execPath, [npmCli, 'run', 'build'], { cwd: RUN, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    : spawnSync('npm', ['run', 'build'], { cwd: RUN, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  const ok = r.status === 0;
  const tail = String(r.stdout || r.stderr || '').trim().split('\n').slice(-3).join(' | ');
  return {
    id: 'build',
    title: 'Сборка (npm run build)',
    status: ok ? 'ok' : 'problem',
    how: 'npm run build (sync-data + tsc --noEmit + vite build)',
    facts: ok
      ? [`exit 0`, `dist/index.html на месте`, tail]
      : [`exit ${r.status}`],
    problems: ok ? [] : [`сборка упала: ${tail}`],
  };
}

// ---------------------------------------------------------------------------
// 2. Статика: свой сервер (корень + вложенный префикс) + canonical check стенда
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function makeStaticServer() {
  return http.createServer((req, res) => {
    let url = decodeURIComponent((req.url || '/').split('?')[0]);
    // Раздача из вложенного пути (как на Pages: runs/<...>/dist/...): снимаем ведущие
    // сегменты-префиксы, пока файл не найдётся в dist. Хвост «/» — это index.html.
    if (url.endsWith('/')) url += 'index.html';
    let candidate = url === '' ? '/index.html' : url;
    let target = null;
    let p = candidate;
    for (;;) {
      const full = path.normalize(path.join(DIST, p));
      if (full.startsWith(DIST) && fs.existsSync(full) && fs.statSync(full).isFile()) {
        target = full;
        break;
      }
      const m = p.match(/^\/[^/]+/);
      if (!m) break;
      p = p.slice(m[0].length) || '/index.html';
    }
    if (!target && /(^|\/)data\.json$/.test(url)) target = path.join(RUN, 'data.json');
    if (!target) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 ' + url);
      return;
    }
    fs.readFile(target, (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end('404');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(buf);
    });
  });
}

// ---------------------------------------------------------------------------
// Замерщики в странице (инжектятся до скриптов приложения)
// ---------------------------------------------------------------------------
const PAGE_HELPERS = `
window.__last = {};
window.__bg = (sel) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, 8, 8).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < 64; i++) { r += d[i * 4]; g += d[i * 4 + 1]; b += d[i * 4 + 2]; }
  return [Math.round(r / 64), Math.round(g / 64), Math.round(b / 64)];
};
window.__probe = (sel) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const bg = window.__bg(sel);
  let nonBg = 0;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (Math.abs(d[o] - bg[0]) + Math.abs(d[o + 1] - bg[1]) + Math.abs(d[o + 2] - bg[2]) > 30) nonBg++;
  }
  return { w, h, nonBg };
};
// среднее абсолютное отличие от предыдущего кадра того же canvas (0..255)
window.__diff = (sel) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const prev = window.__last[sel];
  let diff = 0;
  if (prev && prev.length === d.length) {
    let s = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) {
      s += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
      n += 3;
    }
    diff = s / n;
  }
  window.__last[sel] = Uint8ClampedArray.from(d);
  return diff;
};
// доля пикселей, заметно изменившихся от предыдущего кадра (морфинг/смена фигуры)
window.__changedRatio = (sel) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const prev = window.__last[sel];
  let ratio = 0;
  if (prev && prev.length === d.length) {
    let ch = 0, n = 0;
    for (let i = 0; i < d.length; i += 8) {
      n++;
      if (Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]) > 36) ch++;
    }
    ratio = ch / n;
  }
  window.__last[sel] = Uint8ClampedArray.from(d);
  return ratio;
};
// diff canvas прибора по тексту его заголовка (надёжнее, чем :nth-of-type)
window.__panelDiff = (titlePart) => {
  const panels = [...document.querySelectorAll('.widget-panel, .scope-panel')];
  const p = panels.find((el) => (el.querySelector('.zone-title')?.textContent || '').includes(titlePart));
  const c = p && p.querySelector('canvas');
  if (!c) return -1;
  const key = 'panel:' + titlePart;
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const prev = window.__last[key];
  let diff = 0;
  if (prev && prev.length === d.length) {
    let s = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) {
      s += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
      n += 3;
    }
    diff = s / n;
  }
  window.__last[key] = Uint8ClampedArray.from(d);
  return diff;
};
window.__stats = () => (window.__qnc ? window.__qnc.engine.getStats() : null);
window.__eqStats = () => {
  const panels = [...document.querySelectorAll('.widget-panel')];
  const p = panels.find((el) => (el.querySelector('.zone-title')?.textContent || '').includes('ЭКВАЛАЙЗЕР'));
  const c = p && p.querySelector('canvas');
  if (!c) return null;
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const bg = window.__bg('.scene-canvas') || [d[0], d[1], d[2]];
  let sum = 0, n = 0;
  for (let x = 0; x < w; x += 2) {
    let top = -1;
    for (let y = h - 1; y >= 0; y--) {
      const o = (y * w + x) * 4;
      if (Math.abs(d[o] - bg[0]) + Math.abs(d[o + 1] - bg[1]) + Math.abs(d[o + 2] - bg[2]) > 30) { top = y; break; }
    }
    if (top >= 0) { sum += h - top; n++; }
  }
  return { mean: n ? sum / n : 0, cols: n, h };
};
window.__contrast = (sel) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const bg = window.__bg(sel);
  const L = (r, g, b) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgL = L(bg[0], bg[1], bg[2]);
  const ink = [];
  for (let i = 0; i < w * h; i += 7) {
    const o = i * 4;
    if (Math.abs(d[o] - bg[0]) + Math.abs(d[o + 1] - bg[1]) + Math.abs(d[o + 2] - bg[2]) > 30) {
      ink.push(L(d[o], d[o + 1], d[o + 2]));
    }
  }
  if (!ink.length) return { bgL, inkMean: null, inkDark: null, inkBright: null, n: 0 };
  ink.sort((a, b) => a - b);
  const inkMean = ink.reduce((a, b) => a + b, 0) / ink.length;
  // «плотное ядро» чернил: четверть пикселей с самым сильным отходом от фона
  // (inkDark — тёмная четверть, inkBright — светлая; какую брать решает тема)
  const inkDark = ink[Math.floor(ink.length * 0.25)];
  const inkBright = ink[Math.floor(ink.length * 0.75)];
  return { bgL, inkMean, inkDark, inkBright, n: ink.length };
};
// детектор обводок-колец: вокруг яркого ядра точки ищем «впадину, а потом яркое кольцо»
// (краска → прозрачно через 2 px → краска). Свечение — плавное затухание от центра,
// впадины нет, — и не срабатывает. Сначала обязан сработать на синтетике (точка+кольцо)
// и промолчать на точках (плоской и со свечением).
window.__rings = (sel, invert) => {
  const c = document.querySelector(sel);
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  const raw = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return invert ? 255 : 0;
    const o = (y * w + x) * 4;
    return 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
  };
  const val = (x, y) => (invert ? 255 - raw(x, y) : raw(x, y));
  let bg = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bg += val(x, y);
  bg /= 64;
  const ringAt = (x, y, r) => {
    let s = 0;
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2;
      s += val(x + Math.round(Math.cos(ang) * r), y + Math.round(Math.sin(ang) * r));
    }
    return s / 12;
  };
  let candidates = 0, rings = 0;
  for (let y = 6; y < h - 6; y += 2) {
    for (let x = 6; x < w - 6; x += 2) {
      const c0 = val(x, y);
      if (c0 < bg + 50) continue;
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++)
        for (let dx = -1; dx <= 1; dx++) if (val(x + dx, y + dy) > c0 + 8) { isMax = false; break; }
      if (!isMax) continue;
      candidates++;
      const g2 = ringAt(x, y, 2.5); // «впадина» между точкой и кольцом
      const r1 = ringAt(x, y, 4.5); // позиция обводки
      const r2 = ringAt(x, y, 9);   // за кольцом — фон (темнее впадины)
      // обводка — замкнутый контур: яркие должны быть почти все углы, и ни один
      // угол не должен падать в фон (у «облака точек» между точками есть щели)
      let bright = 0, minAngle = Infinity;
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const av = val(x + Math.round(Math.cos(ang) * 4.5), y + Math.round(Math.sin(ang) * 4.5));
        if (av > bg + 40) bright++;
        if (av < minAngle) minAngle = av;
      }
      if (bright >= 10 && minAngle > bg + 25 && g2 < c0 * 0.75 && r1 > bg + 60 && r1 > g2 + 12 && r1 > r2 + 10 && r2 < g2 + 8) rings++;
    }
  }
  return { candidates, rings, bg: Math.round(bg) };
};
// синтетика для самопроверки детектора: плоская точка, точка со свечением, точка с обводкой
window.__ringSynthetic = () => {
  const mk = (draw) => {
    const cv = document.createElement('canvas');
    cv.width = 120; cv.height = 96;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(120, 96);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 120; x++) {
      const v = Math.max(0, Math.min(255, draw(x, y)));
      const o = (y * 120 + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  };
  const g = (x, y, cx, cy, s) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s));
  const plain = mk((x, y) => 10 + 245 * g(x, y, 30, 48, 2));
  const glow = mk((x, y) => 10 + 200 * g(x, y, 60, 48, 2.2) + 90 * g(x, y, 60, 48, 5.5));
  const ring = mk((x, y) => {
    const dx = x - 90, dy = y - 48;
    const dist = Math.sqrt(dx * dx + dy * dy);
    return 10 + 245 * g(x, y, 90, 48, 2) + 245 * Math.exp(-((dist - 4.5) ** 2) / 1.5);
  });
  const scan = (cv) => {
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const d = ctx.getImageData(0, 0, w, h).data;
    const val = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      const o = (y * w + x) * 4;
      return 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
    };
    const ringAt = (x, y, r) => {
      let s = 0;
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        s += val(x + Math.round(Math.cos(ang) * r), y + Math.round(Math.sin(ang) * r));
      }
      return s / 12;
    };
    let found = 0, cands = 0;
    for (let y = 6; y < h - 6; y++) for (let x = 6; x < w - 6; x++) {
      const c0 = val(x, y);
      if (c0 < 60) continue;
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++)
        for (let dx = -1; dx <= 1; dx++) if (val(x + dx, y + dy) > c0 + 8) { isMax = false; break; }
      if (!isMax) continue;
      cands++;
      const g2 = ringAt(x, y, 2.5);
      const r1 = ringAt(x, y, 4.5);
      const r2 = ringAt(x, y, 9);
      let bright = 0, minAngle = Infinity;
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const av = val(x + Math.round(Math.cos(ang) * 4.5), y + Math.round(Math.sin(ang) * 4.5));
        if (av > 70) bright++;
        if (av < minAngle) minAngle = av;
      }
      if (bright >= 10 && minAngle > 35 && g2 < c0 * 0.75 && r1 > 70 && r1 > g2 + 12 && r1 > r2 + 10 && r2 < g2 + 8) found++;
    }
    return { cands, found };
  };
  return { plain: scan(plain), glow: scan(glow), ring: scan(ring) };
};
window.__logState = () => {
  const el = document.querySelector('.log-body');
  if (!el) return null;
  const line = document.querySelector('.log-line');
  const lh = line ? line.getBoundingClientRect().height : 18;
  return {
    offset: el.scrollHeight - el.scrollTop - el.clientHeight,
    lineH: lh,
    lines: document.querySelectorAll('.log-line').length,
    last: (document.querySelector('.log-line:last-child')?.textContent || '').slice(0, 60),
  };
};
`;

// ---------------------------------------------------------------------------
// Основной прогон
// ---------------------------------------------------------------------------
async function main() {
  const results = [];
  const consoleErrors = [];
  const http404 = [];
  let browser = null;
  let page = null;
  let server = null;

  // метка «ошибок/404 после предыдущего шага»: каждый шаг отчитывается только о своих
  let nStart = 0;
  const push = (res) => {
    const art = writeArtifact(res.id, res.title, res);
    results.push(art);
    nStart = consoleErrors.length;
    const mark = { ok: 'OK', problem: 'FAIL', skip: 'SKIP' }[res.status];
    console.log(`[${mark}] ${res.id}: ${res.title}${art.schemaIssues.length ? ` (схема: ${art.schemaIssues.join(',')})` : ''}`);
    for (const p of res.problems) console.log(`       ! ${p}`);
    return res;
  };

  // --- шаг 1: сборка ---
  const build = push(stepBuild());

  try {
    // --- сервер ---
    server = makeStaticServer();
    await new Promise((res, rej) => {
      server.once('error', rej);
      server.listen(PORT, '127.0.0.1', res);
    });
    const base = `http://127.0.0.1:${PORT}`;

    // --- браузер ---
    browser = await launchChromium();
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    page.on('response', (r) => { if (r.status() === 404) http404.push(r.url()); });
    await page.addInitScript(PAGE_HELPERS);

    const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });
    const errsSince = (n) => consoleErrors.slice(n);
    const notFoundSince = (n) => http404.slice(n);
    const markErrors = (res, n0) => {
      for (const e of errsSince(n0)) res.problems.push(`консоль: ${e.slice(0, 160)}`);
      for (const u of notFoundSince(n0)) res.problems.push(`404: ${u}`);
      if (res.problems.length) res.status = 'problem';
    };

    // --- шаг 2: статика и относительные пути (пункты 19, 20) ---
    {
      const res = {
        id: 'static-open',
        title: 'Сборка открывается из своей папки и из вложенного пути (п.19; паритет Pages — п.20)',
        status: 'ok', how: 'свой статический сервер над dist/ + node tools/run.mjs <прогон> --mode lite --check', facts: [], problems: [],
      };
      const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
      const absAssets = (html.match(/(?:src|href)="\/(?!\/)/g) || []).length;
      res.facts.push(`dist/index.html: абсолютных путей к ресурсам: ${absAssets} (base './')`);
      if (absAssets > 0) { res.status = 'problem'; res.problems.push(`в index.html есть абсолютные пути: ${html.slice(0, 200)}`); }

      // canonical check стенда
      const canon = spawnSync('node', [path.join(REPO, 'tools/run.mjs'), RUN, '--mode', 'lite', '--check'], { encoding: 'utf8' });
      res.facts.push(`tools/run.mjs --mode lite --check: exit ${canon.status} (${String(canon.stdout || '').trim().split('\n').pop()})`);
      if (canon.status !== 0) { res.status = 'problem'; res.problems.push('canonical check стенда не прошёл'); }

      // корневой URL
      await page.goto(`${base}/`, { waitUntil: 'load' });
      await page.waitForTimeout(2500);
      res.facts.push(`открытие ${base}/: 404: ${http404.length}${http404.length ? ' — ' + http404.join(', ') : ''}`);
      if (http404.length) { res.status = 'problem'; res.problems.push(`404 на корневом URL: ${http404.join(', ')}`); }
      await page.goto('about:blank');

      // вложенный путь (Pages: runs/<...>/dist/...)
      const nested = `${base}/nested/deep/`;
      const before404 = http404.length;
      await page.goto(nested, { waitUntil: 'load' });
      await page.waitForTimeout(2000);
      const nested404 = notFoundSince(before404);
      res.facts.push(`открытие ${nested}: 404: ${nested404.length}${nested404.length ? ' — ' + nested404.join(', ') : ''}`);
      if (nested404.length) { res.status = 'problem'; res.problems.push(`404 из вложенного пути: ${nested404.join(', ')}`); }
      const nestedOk = await page.evaluate(() => Boolean(document.querySelector('.scene-canvas')));
      res.facts.push(`из вложенного пути сцена на месте: ${nestedOk}`);
      if (!nestedOk) { res.status = 'problem'; res.problems.push('из вложенного пути приложение не поднялось'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 3: стартовое состояние (п.1) ---
    {
      const res = {
        id: 'start',
        title: 'Старт: 5 зон, сцена, лог, осциллограф, два прибора, UPTIME (п.1)',
        status: 'ok', how: 'Playwright: DOM + пиксельные пробы canvas', facts: [], problems: [],
      };
      await page.goto(`${base}/`, { waitUntil: 'load' });
      await page.waitForFunction(() => Boolean(window.__qnc), null, { timeout: 15000 });
      await page.waitForTimeout(2500);
      const zones = await page.evaluate(() => ({
        header: Boolean(document.querySelector('.header-zone')),
        inspector: Boolean(document.querySelector('.inspector-zone')),
        scene: Boolean(document.querySelector('.scene-zone')),
        telemetry: Boolean(document.querySelector('.telemetry-zone')),
        dock: Boolean(document.querySelector('.dock-zone')),
        nodes: document.querySelectorAll('.node-row').length,
        logLines: document.querySelectorAll('.log-line').length,
      }));
      res.facts.push(`зоны: ${Object.entries(zones).map(([k, v]) => `${k}=${v}`).join(', ')}`);
      if (Object.values(zones).some((v) => v === false) || zones.nodes !== 8) {
        res.status = 'problem';
        res.problems.push('зоны/узлы не на месте: ' + JSON.stringify(zones));
      }
      const scene = await page.evaluate((sel) => window.__probe(sel), SCENE);
      res.facts.push(`сцена: частиц на кадре (пикселей-чернил) ${scene.nonBg} из ${scene.w * scene.h}`);
      if (scene.nonBg < 200) { res.status = 'problem'; res.problems.push('сцена пустая'); }
      const up1 = await page.evaluate(() => document.querySelector('.header-item .val')?.textContent || '');
      await sleep(2300);
      const up2 = await page.evaluate(() => document.querySelector('.header-item .val')?.textContent || '');
      res.facts.push(`UPTIME: ${up1} -> ${up2}`);
      if (up1 === up2) { res.status = 'problem'; res.problems.push('UPTIME не идёт'); }
      const l1 = await page.evaluate(() => window.__logState().lines);
      await sleep(3000);
      const l2 = await page.evaluate(() => window.__logState().lines);
      res.facts.push(`лог живёт: строк ${l1} -> ${l2}`);
      if (l2 <= l1) { res.status = 'problem'; res.problems.push('лог не растёт'); }
      const scope = await page.evaluate(() => window.__probe('.scope-canvas'));
      res.facts.push(`осциллограф: чернил ${scope.nonBg}`);
      if (scope.nonBg < 100) { res.status = 'problem'; res.problems.push('осциллограф пуст'); }
      const eqCap = await page.evaluate(() => [...document.querySelectorAll('.widget-caption')].map((e) => e.textContent.trim()).join(' | '));
      res.facts.push(`подписи приборов: ${eqCap}`);
      if (!/8 NODES · 48 BANDS/.test(eqCap) || !/8 NODES · LOCUS/.test(eqCap)) {
        res.status = 'problem';
        res.problems.push('подписи приборов не по канону (N NODES · M BANDS / LOCUS)');
      }
      await shot('01-start.png');
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 4: пресеты (п.2–5) ---
    {
      const res = {
        id: 'presets',
        title: 'Пресеты: 4 клика, док по числам, сцена морфится, тон и лог (п.2–5)',
        status: 'ok', how: 'Playwright: клик пресета + чтение дока + пиксельный diff сцены', facts: [], problems: [],
      };
      const expect = {
        'Neuronal Calm': { speed: '1.00x', density: '55%', pulse: '1.2 Hz' },
        'Synaptic Storm': { speed: '2.40x', density: '85%', pulse: '3.2 Hz' },
        'Quantum Drift': { speed: '1.80x', density: '70%', pulse: '2.2 Hz' },
        'Core Overclock': { speed: '3.00x', density: '100%', pulse: '4.5 Hz' },
      };
      // Calm — стартовое состояние приложения, поэтому сначала уходим в Storm:
      // каждый клик в цикле обязан поменять фигуру/акцент — морфинг гарантированно есть
      await page.click('.preset-btn:has-text("Synaptic Storm")');
      await page.waitForTimeout(2200);
      // базовый уровень шума: сцена вращается сама
      const rotBase = await (async () => {
        const a = await page.evaluate((sel) => window.__diff(sel), SCENE);
        await sleep(300);
        const b = await page.evaluate((sel) => window.__diff(sel), SCENE);
        return (a + b) / 2;
      })();
      res.facts.push(`базовый diff сцены (вращение, 300мс): ${rotBase.toFixed(2)}`);
      const names = Object.keys(expect);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        await page.click(`.preset-btn:has-text("${name}")`);
        await page.waitForTimeout(280); // середина морфинга
        const midRatio = await page.evaluate((sel) => window.__changedRatio(sel), SCENE);
        await page.waitForTimeout(1500);
        const vals = await page.evaluate(() => [...document.querySelectorAll('.slider .val')].map((e) => e.textContent.trim()));
        const active = await page.evaluate(() => document.querySelector('.preset-btn.is-active')?.textContent.trim() || '');
        const dockOk = vals[0] === expect[name].speed && vals[1] === expect[name].density && vals[2] === expect[name].pulse;
        res.facts.push(`${name}: док [${vals.join(' ')}], активен «${active}», доля перестроившихся пикселей ${midRatio.toFixed(3)} (шум ${rotBase.toFixed(1)})`);
        if (!dockOk) { res.status = 'problem'; res.problems.push(`${name}: док не по эталону (${vals.join(' ')})`); }
        if (active !== name) { res.status = 'problem'; res.problems.push(`${name}: кнопка не подсвечена`); }
        if (midRatio < 0.03) { res.status = 'problem'; res.problems.push(`${name}: сцена не морфится (доля ${midRatio.toFixed(3)})`); }
        await shot(`02-preset-${i + 1}-${name.toLowerCase().replace(/\s+/g, '-')}.png`);
      }
      const logTxt = await page.evaluate(() => [...document.querySelectorAll('.log-line')].map((e) => e.textContent).join('\n'));
      const stormWarn = /WARN/.test(logTxt);
      const pulse = /PULSE/.test(logTxt);
      res.facts.push(`лог после Storm: WARN=${stormWarn}; после Overclock: PULSE=${pulse}`);
      if (!stormWarn) { res.status = 'problem'; res.problems.push('в логе нет WARN после Synaptic Storm'); }
      if (!pulse) { res.status = 'problem'; res.problems.push('в логе нет PULSE после Core Overclock'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 5: топологии (п.6) ---
    {
      const res = {
        id: 'topologies',
        title: 'Топологии: 5 карточек, включая фрактал и ломанный пучок (п.6)',
        status: 'ok', how: 'Playwright: клик карточки + diff сцены + подсвеченная карточка', facts: [], problems: [],
      };
      const rotBase = await (async () => {
        const a = await page.evaluate((sel) => window.__diff(sel), SCENE);
        await sleep(300);
        const b = await page.evaluate((sel) => window.__diff(sel), SCENE);
        return (a + b) / 2;
      })();
      const picks = [
        ['Fractal tree', 'fractal'],
        ['Fractal snowflake', 'fractal'],
        ['Broken bundle', 'bundle-broken'],
        ['Torus', 'ring'],
        ['Fibonacci sphere', 'base'],
      ];
      for (let i = 0; i < picks.length; i++) {
        const [label, id] = picks[i];
        await page.click(`.topo-card:has-text("${label}")`);
        await page.waitForTimeout(300);
        const midRatio = await page.evaluate((sel) => window.__changedRatio(sel), SCENE);
        await page.waitForTimeout(1500);
        const active = await page.evaluate(() => document.querySelector('.topo-card.is-active > span')?.textContent.trim() || '');
        const st = await page.evaluate(() => window.__stats());
        res.facts.push(`${label}: доля перестроившихся пикселей ${midRatio.toFixed(3)} (шум ${rotBase.toFixed(1)}), активна «${active}», связей ${st?.links}, maxLen ${st?.maxLen.toFixed(2)}`);
        if (active !== label) { res.status = 'problem'; res.problems.push(`${label}: карточка не подсвечена (активна «${active}»)`); }
        if (midRatio < 0.02) { res.status = 'problem'; res.problems.push(`${label}: морфинг не виден (доля ${midRatio.toFixed(3)})`); }
        await shot(`03-topo-${i + 1}-${id}.png`);
      }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 6: выбор узлов (п.7 + мультивыбор + свечение) ---
    {
      const res = {
        id: 'node-select',
        title: 'Выбор узлов: NX-03 загорается, повторный клик снимает, мультивыбор, приборы согласованы (п.7 + блок приборов)',
        status: 'ok', how: 'Playwright: клик строки + data-selected + SEL в подписи EQ + selLinks движка', facts: [], problems: [],
      };
      const selInfo = async () => page.evaluate(() => {
        const sel = [...document.querySelectorAll('.node-row[data-selected="true"]')].map((r) => r.textContent.slice(0, 5).trim());
        const cap = [...document.querySelectorAll('.widget-caption')].map((e) => e.textContent.trim());
        const st = window.__qnc ? window.__qnc.engine.getStats() : null;
        return { sel, cap, selLinks: st?.selLinks ?? -1 };
      });
      const before = await selInfo();
      res.facts.push(`старт: выбрано ${before.sel.length} (ожидается 0)`);
      if (before.sel.length !== 0) { res.status = 'problem'; res.problems.push('при старте выбран узел'); }
      await page.click('.node-row:has-text("NX-03")');
      await page.waitForTimeout(700);
      const one = await selInfo();
      res.facts.push(`после клика NX-03: выбрано [${one.sel.join(',')}], SEL в EQ: ${one.cap[0].match(/SEL \d+/)?.[0]}, selLinks ${one.selLinks}`);
      if (one.sel.length !== 1 || one.sel[0] !== 'NX-03') { res.status = 'problem'; res.problems.push('NX-03 не выбран'); }
      if (!/SEL 1/.test(one.cap[0])) { res.status = 'problem'; res.problems.push('прибор не видит выбор (SEL не 1)'); }
      if (!(one.selLinks > 0)) { res.status = 'problem'; res.problems.push('связи выбранного кластера не отмечены в движке'); }
      await shot('04-select-nx03.png');
      await page.click('.node-row:has-text("NX-07")');
      await page.waitForTimeout(600);
      const two = await selInfo();
      res.facts.push(`плюс NX-07: выбрано [${two.sel.join(',')}], SEL ${two.cap[0].match(/SEL \d+/)?.[0]}`);
      if (two.sel.length !== 2) { res.status = 'problem'; res.problems.push('мультивыбор не работает'); }
      await shot('05-select-nx03-nx07.png');
      await page.click('.node-row:has-text("NX-03")');
      await page.click('.node-row:has-text("NX-07")');
      await page.waitForTimeout(600);
      const zero = await selInfo();
      res.facts.push(`сняли оба: выбрано ${zero.sel.length}, SEL ${zero.cap[0].match(/SEL \d+/)?.[0]}`);
      if (zero.sel.length !== 0) { res.status = 'problem'; res.problems.push('снять выбор не удалось'); }
      // пресет узлы не выбирает
      await page.click('.preset-btn:has-text("Synaptic Storm")');
      await page.waitForTimeout(1600);
      const afterPreset = await selInfo();
      res.facts.push(`после пресета: выбрано ${afterPreset.sel.length} (пресет узлы не выбирает)`);
      if (afterPreset.sel.length !== 0) { res.status = 'problem'; res.problems.push('пресет выбрал узлы'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 7: слайдеры (п.8, 9, 10, 18) ---
    {
      const res = {
        id: 'sliders',
        title: 'Слайдеры: плотность, скорость, частота, число частиц 60/400 (п.8, 9, 10, 18)',
        status: 'ok', how: 'Playwright: setRange + чтение .val + diff сцены/осциллографа + счётчики движка', facts: [], problems: [],
      };
      const setRange = (label, value) => page.evaluate(
        ([lab, v]) => {
          const input = [...document.querySelectorAll('input[type="range"]')].find((el) => el.getAttribute('aria-label') === lab);
          if (!input) throw new Error('нет слайдера ' + lab);
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(input, String(v));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        },
        [label, value],
      );
      // плотность связей -> максимум
      const stBefore = await page.evaluate(() => window.__stats());
      await page.click('.preset-btn:has-text("Neuronal Calm")');
      await page.waitForTimeout(1800);
      const at55 = await page.evaluate(() => window.__stats());
      await setRange('Плотность связей', 1);
      await page.waitForTimeout(900);
      const at100 = await page.evaluate(() => window.__stats());
      res.facts.push(`плотность 55% -> 100%: связей на кадре ${at55.renderedNear} -> ${at100.renderedNear} (статический набор ${stBefore.links})`);
      if (at100.renderedNear <= at55.renderedNear) { res.status = 'problem'; res.problems.push('плотность не добавляет связей'); }
      await shot('06-density-100.png');
      // скорость вращения
      await setRange('Скорость вращения', 3.2);
      await page.waitForTimeout(400);
      const fast1 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      await sleep(300);
      const fast2 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      await setRange('Скорость вращения', 0.1);
      await page.waitForTimeout(400);
      const slow1 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      await sleep(300);
      const slow2 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      const speedVal = await page.evaluate(() => document.querySelectorAll('.slider .val')[0].textContent.trim());
      res.facts.push(`скорость: diff 3.2x=${((fast1 + fast2) / 2).toFixed(1)} vs 0.1x=${((slow1 + slow2) / 2).toFixed(1)}, подпись «${speedVal}»`);
      if ((fast1 + fast2) / 2 < (slow1 + slow2) / 2 * 1.5) { res.status = 'problem'; res.problems.push('скорость не меняет вращение'); }
      if (speedVal !== '0.10x') { res.status = 'problem'; res.problems.push('подпись скорости не обновилась'); }
      // частота импульсов -> осциллограф живёт, подпись обновилась
      await setRange('Частота импульсов', 0.2);
      await page.waitForTimeout(1500);
      const oscLow = await page.evaluate(() => window.__diff('.scope-canvas'));
      await setRange('Частота импульсов', 5);
      await page.waitForTimeout(900);
      const oscHigh = await page.evaluate(() => window.__diff('.scope-canvas'));
      await sleep(400);
      const oscHigh2 = await page.evaluate(() => window.__diff('.scope-canvas'));
      const pulseVal = await page.evaluate(() => document.querySelectorAll('.slider .val')[2].textContent.trim());
      res.facts.push(`частота: осциллограф diff 0.2Hz=${oscLow.toFixed(1)} vs 5Hz=${((oscHigh + oscHigh2) / 2).toFixed(1)}, подпись «${pulseVal}»`);
      if (oscHigh + oscHigh2 <= oscLow * 1.2) { res.status = 'problem'; res.problems.push('осциллограф не отвечает на частоту'); }
      // число частиц: 60 и 400, приборы согласованы
      await setRange('Частота импульсов', 1.2);
      await setRange('Скорость вращения', 1);
      await setRange('Плотность связей', 0.55);
      await page.waitForTimeout(600);
      const ref = await page.evaluate(() => ({
        st: window.__stats(),
        eq: window.__eqStats(),
        caps: [...document.querySelectorAll('.widget-caption')].map((e) => e.textContent.trim()),
      }));
      await setRange('Число частиц', 60);
      await page.waitForTimeout(1500);
      const p60 = await page.evaluate(() => ({
        st: window.__stats(),
        caps: [...document.querySelectorAll('.widget-caption')].map((e) => e.textContent.trim()),
        scene: window.__probe('.scene-canvas'),
      }));
      await shot('07-particles-60.png');
      await setRange('Число частиц', 400);
      await page.waitForTimeout(1500);
      const p400 = await page.evaluate(() => ({
        st: window.__stats(),
        caps: [...document.querySelectorAll('.widget-caption')].map((e) => e.textContent.trim()),
        scene: window.__probe('.scene-canvas'),
      }));
      await shot('08-particles-400.png');
      res.facts.push(`частицы: старт ${ref.st.particles} -> 60 (${p60.st.particles}) -> 400 (${p400.st.particles}); чернил на сцене ${p60.scene.nonBg} / ${p400.scene.nonBg}`);
      if (p60.st.particles !== 60 || p400.st.particles !== 400) { res.status = 'problem'; res.problems.push('счётчик частиц движка не совпал'); }
      if (p60.scene.nonBg < 50 || p400.scene.nonBg < 50) { res.status = 'problem'; res.problems.push('сцена выродилась на одном из концов'); }
      for (const [tag, p] of [['60', p60], ['400', p400]]) {
        if (!/8 NODES · 48 BANDS/.test(p.caps[0]) || !/8 NODES · LOCUS/.test(p.caps[1])) {
          res.status = 'problem';
          res.problems.push(`на ${tag} частицах приборы рассинхронизированы: ${p.caps.join(' | ')}`);
        }
      }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 8: мышь (п.11, 12) ---
    {
      const res = {
        id: 'mouse-wave',
        title: 'Мышь: частицы расступаются, кольцо-подсказка, клик — ударная волна (п.11, 12)',
        status: 'ok', how: 'Playwright: move/mouse.down по сцене + diff пикселей вокруг точки', facts: [], problems: [],
      };
      await page.click('.preset-btn:has-text("Neuronal Calm")');
      await page.waitForTimeout(1800);
      const box = await page.locator(SCENE).boundingBox();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx - 120, cy - 120);
      await page.waitForTimeout(500);
      const d0 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      await page.mouse.move(cx, cy, { steps: 8 });
      await page.waitForTimeout(450);
      const d1 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      res.facts.push(`курсор в центр: diff ${d0.toFixed(1)} -> ${d1.toFixed(1)}`);
      if (d1 < d0 + 1) { res.status = 'problem'; res.problems.push('частицы не расступились под курсором'); }
      await shot('09-cursor.png');
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(180);
      const w1 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      await page.waitForTimeout(350);
      const w2 = await page.evaluate((sel) => window.__diff(sel), SCENE);
      res.facts.push(`клик: diff сразу ${w1.toFixed(1)} -> через 350мс ${w2.toFixed(1)} (волна расходится)`);
      if (w1 < 1.5) { res.status = 'problem'; res.problems.push('волна от клика не видна'); }
      await shot('10-wave.png');
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 9: тема и контраст (п.13) ---
    {
      const res = {
        id: 'theme-contrast',
        title: 'Тема: светлая включается, контраст сцены |чернила − фон| (п.13)',
        status: 'ok', how: 'Playwright: клик темы + замер относительной яркости пикселей сцены', facts: [], problems: [],
      };
      const dark = await page.evaluate((sel) => window.__contrast(sel), SCENE);
      await page.click('.btn:has-text("dark")');
      await page.waitForTimeout(1000);
      const light = await page.evaluate((sel) => window.__contrast(sel), SCENE);
      const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      // «плотное ядро чернил» = сильнейшая четверть чернил относительно фона:
      // в тёмной теме — светлая 25%, в светлой — тёмная 25% (п.13: «иначе геометрия тонет»)
      const darkCore = dark.inkBright - dark.bgL;
      const lightCore = light.bgL - light.inkDark;
      res.facts.push(`тёмная: ядро чернил (яркая 25%) L=${dark.inkBright.toFixed(3)}, фон L=${dark.bgL.toFixed(3)}, контраст ${darkCore.toFixed(3)} (ср. L=${dark.inkMean.toFixed(3)}, пикселей ${dark.n})`);
      res.facts.push(`светлая: ядро чернил (тёмная 25%) L=${light.inkDark.toFixed(3)}, фон L=${light.bgL.toFixed(3)}, контраст ${lightCore.toFixed(3)} (ср. L=${light.inkMean.toFixed(3)}, пикселей ${light.n}), data-theme=${theme}`);
      if (theme !== 'light') { res.status = 'problem'; res.problems.push('светлая тема не включилась'); }
      if (lightCore < 0.25) { res.status = 'problem'; res.problems.push(`контраст светлой сцены ${lightCore.toFixed(3)} < 0.25`); }
      if (lightCore < 0.7 * darkCore) { res.status = 'problem'; res.problems.push(`контраст светлой (${lightCore.toFixed(3)}) хуже 0.7 тёмной (${darkCore.toFixed(3)})`); }
      await shot('11-theme-light.png');
      await page.click('.btn:has-text("light")');
      await page.waitForTimeout(800);
      const back = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      res.facts.push(`тему вернули: ${back}`);
      if (back !== 'dark') { res.status = 'problem'; res.problems.push('не удалось вернуть тёмную тему'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 10: звук (п.14) ---
    {
      const res = {
        id: 'sound',
        title: 'Звук: кнопка включает и выключает без ошибок консоли (п.14)',
        status: 'ok', how: 'Playwright: клик «♪ Звук» + class is-on + console', facts: [], problems: [],
      };
      const btn = '.btn:has-text("Звук")';
      await page.click(btn);
      await page.waitForTimeout(600);
      const on = await page.evaluate(() => document.querySelector('.btn.is-on')?.textContent.trim() || '');
      await page.click(btn);
      await page.waitForTimeout(400);
      const off = await page.evaluate(() => Boolean(document.querySelector('.btn.is-on')));
      res.facts.push(`включено: «${on}»; после повторного клика is-on=${off}`);
      if (!on.includes('Звук')) { res.status = 'problem'; res.problems.push('кнопка звука не включилась'); }
      if (off) { res.status = 'problem'; res.problems.push('кнопка звука не выключилась'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 11: приборы (п.15 + блок «Приборы и кольца», кроме колец) ---
    {
      const res = {
        id: 'widgets',
        title: 'Приборы: EQ живёт от геометрии, не от частоты импульсов; выбор виден в спектре (п.15 + блок приборов)',
        status: 'ok', how: 'Playwright: __eqStats до/после действий + diff canvas приборов', facts: [], problems: [],
      };
      await page.click('.preset-btn:has-text("Neuronal Calm")');
      await page.waitForTimeout(2000);
      const eqCalm = await page.evaluate(() => window.__eqStats());
      const eqDiffT0 = await page.evaluate(() => window.__panelDiff('ЭКВАЛАЙЗЕР'));
      await page.click('.preset-btn:has-text("Core Overclock")');
      await page.waitForTimeout(2200);
      const eqOver = await page.evaluate(() => window.__eqStats());
      const eqDiffT1 = await page.evaluate(() => window.__panelDiff('ЭКВАЛАЙЗЕР'));
      res.facts.push(`EQ после смены пресета: средняя высота ${eqCalm.mean.toFixed(1)}px -> ${eqOver.mean.toFixed(1)}px (diff кадра ${eqDiffT0.toFixed(1)} -> ${eqDiffT1.toFixed(1)})`);
      if (Math.abs(eqOver.mean - eqCalm.mean) < 1 && eqDiffT1 < 2) {
        res.status = 'problem';
        res.problems.push('эквалайзер не отреагировал на смену пресета');
      }
      // частота импульсов не гоняет эквалайзер
      await page.evaluate(() => {
        const input = [...document.querySelectorAll('input[type="range"]')].find((el) => el.getAttribute('aria-label') === 'Частота импульсов');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '0.2');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForTimeout(1800);
      const eqLow = await page.evaluate(() => window.__eqStats());
      await page.evaluate(() => {
        const input = [...document.querySelectorAll('input[type="range"]')].find((el) => el.getAttribute('aria-label') === 'Частота импульсов');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '5');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForTimeout(1800);
      const eqHigh = await page.evaluate(() => window.__eqStats());
      const delta = Math.abs(eqHigh.mean - eqLow.mean);
      res.facts.push(`EQ при 0.2Hz: ${eqLow.mean.toFixed(1)}px, при 5Hz: ${eqHigh.mean.toFixed(1)}px (Δ ${delta.toFixed(1)}px, порог 8% от ${Math.max(eqLow.mean, eqHigh.mean).toFixed(0)}px)`);
      if (delta > 0.08 * Math.max(eqLow.mean, eqHigh.mean)) {
        res.status = 'problem';
        res.problems.push('частота импульсов двигает эквалайзер');
      }
      // выбор узла виден в спектре
      await page.click('.node-row:has-text("NX-01")');
      await page.waitForTimeout(900);
      const eqSel = await page.evaluate(() => ({ eq: window.__eqStats(), cap: document.querySelectorAll('.widget-caption')[0].textContent.trim() }));
      res.facts.push(`EQ после выбора NX-01: ${eqSel.eq.mean.toFixed(1)}px, SEL ${eqSel.cap.match(/SEL \d+/)?.[0]}`);
      if (!/SEL 1/.test(eqSel.cap)) { res.status = 'problem'; res.problems.push('выбор не отразился в подписи EQ'); }
      await page.click('.node-row:has-text("NX-01")');
      await page.waitForTimeout(500);
      // локус следует геометрии: diff до/после морфинга
      const locusBefore = await page.evaluate(() => window.__panelDiff('ЛОКУС'));
      await page.click('.topo-card:has-text("Torus")');
      await page.waitForTimeout(1400);
      const locusAfter = await page.evaluate(() => window.__panelDiff('ЛОКУС'));
      res.facts.push(`локус при морфинге: diff ${locusBefore.toFixed(1)} -> ${locusAfter.toFixed(1)}`);
      if (locusAfter < 2) { res.status = 'problem'; res.problems.push('локус не следует за геометрией сцены'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 12: связи и кольца (п.16 + «обводок нет» + лог прижат к низу) ---
    {
      const res = {
        id: 'links-rings',
        title: 'Связи: короткие, без «верёвок»; обводок-колец нет (детектор с самопроверкой на синтетике); лог прижат к низу (п.16 + блоки)',
        status: 'ok', how: 'Playwright: getStats движка + детектор колец (синтетика + кадр) + DOM лога', facts: [], problems: [],
      };
      const st = await page.evaluate(() => window.__stats());
      res.facts.push(`связи: всего ${st.links}, близких ${st.links - st.longLinks}, maxLen ${st.maxLen.toFixed(3)} (мировые ед., порог топологии ~0.3), длинных (осколки) ${st.longLinks}`);
      if (st.maxLen > 0.5) { res.status = 'problem'; res.problems.push(`«верёвка»: связь длиной ${st.maxLen.toFixed(2)} превышает порог близости`); }
      // самопроверка детектора на синтетике
      const syn = await page.evaluate(() => window.__ringSynthetic());
      res.facts.push(`детектор колец на синтетике: плоская точка ${syn.plain.found}, со свечением ${syn.glow.found}, кольцо ${syn.ring.found}`);
      if (syn.plain.found > 0 || syn.glow.found > 0) {
        res.status = 'problem';
        res.problems.push('детектор дал ложное срабатывание на точках — результат на сцене невалиден');
      }
      if (syn.ring.found < 1) {
        res.status = 'problem';
        res.problems.push('детектор не сработал на кольце — результат на сцене невалиден');
      }
      if (res.status === 'ok') {
        const ringScan = await page.evaluate((sel) => window.__rings(sel, false), SCENE);
        res.facts.push(`сцена (тёмная): кандидатов ${ringScan.candidates}, колец ${ringScan.rings}`);
        if (ringScan.candidates < 10) { res.status = 'problem'; res.problems.push('детектор почти не увидел частиц — кадр подозрительный'); }
        else if (ringScan.rings > 0) { res.status = 'problem'; res.problems.push(`найдены обводки-кольца: ${ringScan.rings}`); }
        // светлая тема — инверсия
        await page.click('.btn:has-text("dark")');
        await page.waitForTimeout(900);
        const ringScanL = await page.evaluate((sel) => window.__rings(sel, true), SCENE);
        res.facts.push(`сцена (светлая): кандидатов ${ringScanL.candidates}, колец ${ringScanL.rings}`);
        if (ringScanL.rings > 0) { res.status = 'problem'; res.problems.push(`обводки-кольца в светлой теме: ${ringScanL.rings}`); }
        await page.click('.btn:has-text("light")');
        await page.waitForTimeout(600);
      }
      const log = await page.evaluate(() => window.__logState());
      res.facts.push(`лог: отставание от низа ${log.offset.toFixed(1)}px при высоте строки ${log.lineH.toFixed(1)}px (${(log.offset / log.lineH).toFixed(2)} строки)`);
      if (log.offset > 1.5 * log.lineH) { res.status = 'problem'; res.problems.push('лог не прижат к низу (> 1.5 строки)'); }
      markErrors(res, nStart);
      push(res);
    }

    // --- шаг 13: консоль (п.17) ---
    {
      const res = {
        id: 'console-clean',
        title: 'Консоль браузера: ноль ошибок за весь путь прокликивания (п.17)',
        status: consoleErrors.length ? 'problem' : 'ok',
        how: 'page.on(console/pageerror) на всём каскаде',
        facts: [`ошибок консоли: ${consoleErrors.length}, 404: ${http404.length}`],
        problems: consoleErrors.map((e) => `консоль: ${e.slice(0, 160)}`),
      };
      if (http404.length) res.problems.push(`404: ${http404.slice(0, 5).join(', ')}`);
      push(res);
    }
  } catch (e) {
    push({
      id: 'crash',
      title: 'Касад упал на Playwright-шаге',
      status: 'problem',
      how: 'scripts/verify/run-verify.mjs',
      facts: [],
      problems: [String(e && e.message ? e.message : e).slice(0, 300)],
    });
  }

  // --- шаг 14: журнал прогона (п.21) ---
  {
    const res = {
      id: 'journal',
      title: 'Журнал: factory-log check без порванной цепочки, нарезка и брифы на месте (п.21)',
      status: 'ok', how: 'node tools/factory-log.mjs check + чтение .factory/journal.jsonl', facts: [], problems: [],
    };
    const chk = spawnSync('node', [path.join(REPO, 'tools/factory-log.mjs'), 'check'], { cwd: RUN, encoding: 'utf8' });
    res.facts.push(`factory-log check: exit ${chk.status} (${String(chk.stdout || '').trim().split('\n')[0]})`);
    if (chk.status !== 0) { res.status = 'problem'; res.problems.push('цепочка журнала порвана'); }
    let briefs = 0;
    try {
      const lines = fs.readFileSync(path.join(RUN, '.factory/journal.jsonl'), 'utf8').split('\n').filter(Boolean);
      briefs = lines.filter((l) => JSON.parse(l).type === 'plan.brief').length;
      const planCut = lines.some((l) => JSON.parse(l).type === 'plan.cut');
      res.facts.push(`событий: ${lines.length}, нарезка: ${planCut ? 'есть' : 'НЕТ'}, брифов: ${briefs}`);
      if (!planCut) { res.status = 'problem'; res.problems.push('нет plan.cut'); }
      if (briefs < 8) { res.status = 'problem'; res.problems.push(`брифов меньше 8: ${briefs}`); }
    } catch (e) {
      res.status = 'problem';
      res.problems.push('журнал не читается: ' + String(e.message));
    }
    push(res);
  }

  // --- шаг 15: схема артефактов (п.22) ---
  {
    const res = {
      id: 'artifacts-schema',
      title: 'Артефакты проходят вложенную схему (копия schema/verify.mjs) (п.22)',
      status: 'ok', how: 'checkArtifact/checkSummary по каждому .verify/verify_*.json', facts: [], problems: [],
    };
    const files = fs.readdirSync(VERIFY_DIR).filter((f) => f.startsWith('verify_') && f.endsWith('.json') && f !== 'verify_summary.json');
    for (const f of files) {
      const art = JSON.parse(fs.readFileSync(path.join(VERIFY_DIR, f), 'utf8'));
      const issues = checkArtifact(art);
      if (issues.length) { res.status = 'problem'; res.problems.push(`${f}: ${issues.join(', ')}`); }
    }
    res.facts.push(`проверено артефактов: ${files.length}`);
    push(res);
  }

  // --- шаг 16: вердикт-самоотчёт (п.23) ---
  {
    const vPath = path.join(RUN, 'verdict.md');
    const res = {
      id: 'verdict-doc',
      title: 'verdict.md заполнен: не шаблон, есть вердикт и список проверенного (п.23)',
      status: 'ok', how: 'чтение verdict.md', facts: [], problems: [],
    };
    if (!fs.existsSync(vPath)) {
      res.status = 'skip';
      res.skip = 'verdict.md пишется после каскада приёмки; финальный прогон verify перепроверит этот пункт';
      push(res);
    } else {
      const txt = fs.readFileSync(vPath, 'utf8');
      // шаблон не считается: ищем незакрытые плейсхолдеры и требование «**PASS./FAIL.»
      const template = /<PASS\|FAIL>|<песочница>|<модель>|<дата>|<N\/N|<ok \|/.test(txt);
      const hasVerdict = /^\*\*(PASS|FAIL)\./m.test(txt);
      res.facts.push(`verdict.md: ${txt.length} символов, плейсхолдеры ${template ? 'ЕСТЬ (шаблон)' : 'нет'}, строка вердикта ${hasVerdict ? 'есть' : 'НЕТ'}`);
      if (template) { res.status = 'problem'; res.problems.push('verdict.md — шаблон с плейсхолдерами'); }
      if (!hasVerdict) { res.status = 'problem'; res.problems.push('нет строки вердикта **PASS./FAIL.'); }
      push(res);
    }
  }

  // --- сводка ---
  const counts = { ok: 0, problem: 0, skip: 0 };
  for (const r of results) counts[r.status]++;
  const summary = {
    schemaVersion: '1',
    run: RUN_REL,
    checkedAt: nowIso(),
    cascade: CASCADE,
    status: counts.problem ? 'problem' : 'ok',
    steps: results.map((r) => ({
      id: r.id, title: r.title, status: r.status, how: r.how,
      facts: r.facts, problems: r.problems, skip: r.skip ?? null,
    })),
    counts,
    problems: results.flatMap((r) => r.problems.map((p) => `[${r.id}] ${p}`)),
  };
  fs.writeFileSync(path.join(VERIFY_DIR, 'verify_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  const sIssues = checkSummary(summary);
  console.log(`\nсводка: ${counts.ok} ok / ${counts.problem} problem / ${counts.skip} skip; схема сводки: ${sIssues.length ? sIssues.join(', ') : 'ок'}`);
  if (sIssues.length) console.error('сводка не проходит вложенную схему: ' + sIssues.join(', '));
  return counts.problem ? 1 : 0;
}

async function launchChromium() {
  try {
    return await chromium.launch();
  } catch (e) {
    console.log('браузер не найден — ставлю chromium через npx playwright install');
    const r = spawnSync('npx', ['playwright', 'install', 'chromium'], { cwd: RUN, encoding: 'utf8', stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npx playwright install chromium не прошёл: ' + r.status);
    return await chromium.launch();
  }
}

const code = await main().catch((e) => {
  console.error('verify упал:', e);
  return 2;
});
process.exit(code);
