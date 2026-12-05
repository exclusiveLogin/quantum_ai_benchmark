#!/usr/bin/env node
// Скрытая приёмка — визуал. Порядок обязателен:
//   1) детерминированно: кадры при фиксированном вьюпорте + метрики палитры,
//      типографики и плотности, снятые из DOM (воспроизводимо, без «на глаз»);
//   2) субъективно: VLM-судья по ФИКСИРОВАННОЙ рубрике; сравнение — pairwise с
//      перестановкой мест (гасит position bias). Абсолютные баллы — только диагностика.
//
// Запуск:
//   node probes/visual.mjs --dir <сборка> --out <каталог кадров> [--modules ..] [--exe ..]
//   node probes/visual.mjs --pair a.png b.png --vlm-url http://127.0.0.1:1234 --vlm-model <id>

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
// Флаги --exe/--modules падают на переменные окружения (см. behavior.mjs).
const ENV_FALLBACK = { exe: ['CHROME_PATH', 'PW_EXE'], modules: ['PW_MODULES'] };
const arg = (n, d = null) => {
  const i = process.argv.indexOf('--' + n);
  if (i > 0 && process.argv[i + 1]) return process.argv[i + 1];
  for (const e of ENV_FALLBACK[n] || []) if (process.env[e]) return process.env[e];
  return d;
};

const RUBRIC = `Оцени скриншот интерфейса как строгий дизайн-ревьюер. Отвечай ТОЛЬКО JSON:
{"hierarchy":1-5,"alignment":1-5,"density":1-5,"palette":1-5,"typography":1-5,"looks_designed":1-5,"worst":"<что хуже всего>","note":"<до 200 знаков>"}
5 — сделано дизайнером; 3 — аккуратно, но безлико; 1 — дефолтная тема/сломанная вёрстка.
Не хвали за наличие элементов: оценивай соразмерность, воздух, выравнивание, ритм, иерархию.`;

function serve(dir) {
  const s = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    let f = path.join(dir, u === '/' ? 'index.html' : u);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) {
      if (path.extname(u)) { res.writeHead(404); res.end(); return; }
      f = path.join(dir, 'index.html');
    }
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s, port: s.address().port })));
}

function loadPlaywright(modulesDir) {
  const tryReq = (req) => {
    try { return req('playwright'); } catch { return req('playwright-core'); }
  };
  if (modulesDir) return tryReq(createRequire(path.join(path.resolve(modulesDir), 'package.json')));
  return tryReq(createRequire(import.meta.url));
}

async function capture() {
  const dir = path.resolve(arg('dir', '.'));
  const outDir = path.resolve(arg('out', path.join(dir, '..', '_hidden-shots')));
  fs.mkdirSync(outDir, { recursive: true });
  const playwright = loadPlaywright(arg('modules'));
  const exe = arg('exe');
  const { server, port } = await serve(dir);
  const browser = await playwright.chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1,
    reducedMotion: 'reduce', colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 20000 });
  await page.waitForTimeout(900);

  const shots = [];
  const metrics = [];
  const take = async (name) => {
    const p = path.join(outDir, `${name}.png`);
    await page.screenshot({ path: p, animations: 'disabled' });
    const dom = await page.evaluate(() => {
      const counts = {};
      for (const el of document.querySelectorAll('body *')) {
        const st = getComputedStyle(el);
        counts[st.color] = (counts[st.color] || 0) + 1;
        const fs2 = Math.round(parseFloat(st.fontSize) || 0);
        counts['f' + fs2] = (counts['f' + fs2] || 0) + 1;
      }
      const palette = [...document.querySelectorAll('body *')].map(e => getComputedStyle(e).backgroundColor)
        .filter(c => c && c !== 'rgba(0, 0, 0, 0)');
      return { fonts: counts, palette: [...new Set(palette)].slice(0, 12),
        nodes: document.querySelectorAll('body *').length,
        textNodes: [...document.querySelectorAll('body *')].filter(e => !e.children.length && (e.textContent || '').trim()).length };
    });
    shots.push(p);
    metrics.push({ name, ...dom });
  };

  await take('main');
  // темы: клик по селектору темы, если он есть
  const themeSel = arg('theme-selector');
  if (themeSel) {
    const el = await page.$(themeSel);
    if (el) { await el.click(); await page.waitForTimeout(700); await take('theme-alt'); }
    else metrics.push({ name: 'theme-alt', note: 'селектор темы не найден: ' + themeSel });
  }
  await browser.close(); server.close();
  return { dir, outDir, shots, metrics };
}

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function vlmJudge(url, model, imagePath, extra = '') {
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const body = {
    model, temperature: 0, max_tokens: 1200,
    messages: [{ role: 'user', content: [
      { type: 'text', text: RUBRIC + (extra ? '\n' + extra : '') },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + b64 } },
    ] }],
  };
  const r = await fetch(url.replace(/\/$/, '') + '/v1/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`VLM ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  const msg = d.choices[0].message;
  // часть моделей (inkling) отдаёт ответ в reasoning_content, а content оставляет пустым
  const text = (msg.content && msg.content.trim()) || msg.reasoning_content || '';
  const parsed = parseJson(text);
  if (!parsed) throw new Error('VLM не дал JSON: ' + String(text).slice(0, 200));
  return parsed;
}

async function pairwise(url, model, a, b) {
  const ab = await vlmJudge(url, model, a, `Сейчас тебе покажут ТОЛЬКО кадр A. Оцени его по рубрике.`);
  const ba = await vlmJudge(url, model, b, `Сейчас тебе покажут ТОЛЬКО кадр B. Оцени его по рубрике.`);
  // перестановка: судим «кто лучше» в обе стороны
  const ask = async (first, second, labelFirst, labelSecond) => {
    const b64a = fs.readFileSync(first).toString('base64'), b64b = fs.readFileSync(second).toString('base64');
    const body = { model, temperature: 0, max_tokens: 200, messages: [{ role: 'user', content: [
      { type: 'text', text: `Два кадра одного интерфейса. Ответь ТОЛЬКО JSON {"better":"first"|"second"|"tie","why":"<до 120 знаков>"}. Суди по соразмерности, воздуху, выравниванию, ритму и иерархии, а не по количеству элементов.` },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + b64a } },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + b64b } },
    ] }] };
    const r = await fetch(url.replace(/\/$/, '') + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    const v = parseJson(d.choices[0].message.content) || {};
    return { pick: v.better, why: v.why, mapped: v.better === 'first' ? labelFirst : v.better === 'second' ? labelSecond : 'tie' };
  };
  const fwd = await ask(a, b, 'A', 'B');
  const rev = await ask(b, a, 'B', 'A');
  return { scores: { A: ab, B: ba }, forward: fwd, reversed: rev,
    consistent: fwd.mapped === rev.mapped, winner: fwd.mapped === rev.mapped ? fwd.mapped : 'inconsistent' };
}

const pairA = arg('pair-a'), pairB = arg('pair-b');
if (pairA && pairB) {
  const url = arg('vlm-url'), model = arg('vlm-model');
  if (!url || !model) { console.error('нужны --vlm-url и --vlm-model'); process.exit(2); }
  const res = await pairwise(url, model, path.resolve(pairA), path.resolve(pairB));
  console.log(JSON.stringify(res, null, 2));
  process.exit(0);
}

const res = await capture();
console.log(`visual: кадров ${res.shots.length} -> ${res.outDir}`);
for (const m of res.metrics) {
  const fontSizes = Object.entries(m.fonts || {}).filter(([k]) => k.startsWith('f')).map(([k, v]) => `${k.slice(1)}px×${v}`);
  console.log(`  ${m.name}: узлов ${m.nodes}, текстовых ${m.textNodes}, палитра ${(m.palette || []).length} цветов, шрифты ${fontSizes.slice(0, 6).join(' ')}`);
}
const out = arg('json');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(res, null, 2) + '\n', 'utf8');
if (arg('vlm-url') && arg('vlm-model')) {
  for (const s of res.shots) {
    try {
      const sc = await vlmJudge(arg('vlm-url'), arg('vlm-model'), s);
      console.log(`  VLM ${path.basename(s)}: ${JSON.stringify(sc)}`);
    } catch (e) { console.log(`  VLM ${path.basename(s)}: ОШИБКА ${e.message}`); }
  }
}
