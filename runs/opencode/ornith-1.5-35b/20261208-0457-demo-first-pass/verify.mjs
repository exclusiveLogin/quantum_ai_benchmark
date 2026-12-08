#!/usr/bin/env node
/**
 * Самодостаточный каскад приёмки прогона — `npm run verify`.
 *
 * Повторяет контракт стенда (tools/verify.mjs), но без его инструментов: всё читается из папки
 * прогона и её node_modules. Области, как у стенда — только ФАКТЫ (есть/нет/совпадает/не читается),
 * без оценок: оценки дело аудитора и судьи. Каждый шаг оставляет артефакт `verify_<шаг>.json` в
 * `.verify/`, плюс сводку `verify_summary.json`. Форма артефактов — по схеме `schema/verify.mjs`.
 *
 * Запуск: node verify.mjs  (из корня прогона)
 *
 * Шаги:
 *   meta   — meta.json читается, схема, обязательные поля (skills, modes, model) заполнены;
 *   form   — двери build/lite в package.json, README называет команды, структура, .gitignore,
 *            verdict.md заполнен (не шаблон), пути сборки относительные (base: "./");
 *   data   — data.json в корне читается как JSON, ключи не пустые;
 *   journal— .factory/journal.jsonl есть, хеш-цепочка сходится (повтор factory-log check);
 *   modes  — lite по факту: сборка раздаётся и отвечает 200, assets без 404 из вложенного пути.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));               // корень прогона (папка со скриптом)
const SCHEMA_VERSION = '1';
const CASCADE = '1';
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
const read = (p) => fs.readFileSync(p, 'utf8');
const now = () => new Date().toISOString();

/** run-путь от корня репозитория — runs/< песочница>/<модель>/<прогон> (как требует схема). */
function runRelPath() {
  const parts = [];
  let d = ROOT;
  while (true) {
    const parent = path.dirname(d);
    parts.unshift(path.basename(d));
    if (path.basename(parent) === 'runs' || parent === d) break;
    d = parent;
  }
  return path.join('runs', ...parts);
}

/** Статус шага: проверено / провал / пропуск с причиной. */
const step = (id, title, how, facts = [], problems = [], skip = null) => ({
  id, title, how,
  status: problems.length ? 'problem' : (skip ? 'skip' : 'ok'),
  facts, problems, skip,
});

/** Канонический JSON: стабильный порядок ключей — иначе хеш «плывёт» (повтор factory-log.mjs). */
function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}
/** Хеш события: sha256 по {seq,ts,type,actor,data,prev} (повтор factory-log.mjs). */
function hashEvent(e) {
  return crypto.createHash('sha256').update(canon({ seq: e.seq, ts: e.ts, type: e.type, actor: e.actor, data: e.data, prev: e.prev })).digest('hex');
}

/** 1. Мета: читается, обязательные поля заполнены (иначе чистый прогон не отличить от подсказок). */
function checkMeta() {
  const facts = [], problems = [];
  const file = path.join(ROOT, 'meta.json');
  if (!isFile(file)) { problems.push('нет meta.json — метаинфа прогона обязательна'); return step('meta', 'мета прогона', 'meta.json', facts, problems); }
  let m;
  try { m = JSON.parse(read(file)); } catch (e) { problems.push('meta.json не читается как JSON: ' + e.message); return step('meta', 'мета прогона', 'meta.json', facts, problems); }
  if (!Array.isArray(m.skills)) problems.push('мета без списка скиллов: чистый прогон не отличить от прогона с подсказками');
  if (!Array.isArray(m.modes) || !m.modes.length) problems.push('в мете нет modes — не сказано, какие режимы заказаны');
  else facts.push('режимы заказаны: ' + m.modes.join(', '));
  if (!m.model) problems.push(' в мете не названа модель');
  else facts.push('модель: ' + m.model);
  if (m.driver) facts.push('вели: ' + m.driver);
  if (m.author) facts.push('автор: ' + m.author);
  facts.push('поля заполнены: ' + Object.keys(m).join(', '));
  return step('meta', 'мета прогона', 'meta.json', facts, problems);
}

/** 2. Форма: двери, README, структура, вердикт, относительные пути сборки. */
function checkForm() {
  const facts = [], problems = [];
  const need = ['build', 'lite'];
  const pkgFile = path.join(ROOT, 'package.json');
  if (!isFile(pkgFile)) problems.push('нет корневого package.json — двери прогона негде объявить');
  else {
    let scripts = {};
    try { scripts = JSON.parse(read(pkgFile)).scripts || {}; } catch (e) { problems.push('package.json не читается: ' + e.message); }
    const missing = need.filter((d) => !scripts[d]);
    if (missing.length) problems.push(`нет дверей прогона: ${missing.join(', ')} (нужны: ${need.join(', ')})`);
    else facts.push('двери объявлены: ' + need.join(', '));
    if (scripts.verify) facts.push('приёмка объявлена: npm run verify');
  }
  const readme = path.join(ROOT, 'README.md');
  if (!isFile(readme)) problems.push('нет README.md прогона — команды запуска негде прочитать');
  else {
    const t = read(readme);
    const missingCmd = need.filter((d) => !t.includes('npm run ' + d));
    if (missingCmd.length) problems.push(`README не называет команды запуска: ${missingCmd.join(', ')}`);
    else facts.push('README называет команды: ' + need.join(', '));
  }
  if (!isFile(path.join(ROOT, '.gitignore'))) facts.push('.gitignore прогона нет (репозиторный закрывает node_modules и dist)');
  else facts.push('.gitignore прогона есть');
  const distHtml = path.join(ROOT, 'dist', 'index.html');
  if (!isFile(distHtml)) problems.push('нет dist/index.html — сборки фронта нет');
  else {
    const html = read(distHtml);
    if (/(?:src|href)="\//.test(html)) problems.push('сборка ссылается на ресурсы от корня (нужен base: "./")');
    else facts.push('пути сборки относительные (base: "./")');
  }
  const vd = path.join(ROOT, 'verdict.md');
  if (!isFile(vd)) problems.push('нет verdict.md — самоотчёт прогона обязателен');
  else {
    const t = read(vd);
    if (/<PASS\|FAIL>|^#\s*Вердикт\s*$/m.test(t) && t.length < 400) problems.push('verdict.md — шаблон с заголовком, а не заполненный вердикт');
    else facts.push('verdict.md заполнен (' + t.length + ' симв.)');
  }
  return step('form', 'форма прогона', 'package.json, README, dist/index.html, verdict.md', facts, problems);
}

/** 3. Данные: data.json в корне читается, ключи не пустые. */
function checkData() {
  const facts = [], problems = [];
  const file = path.join(ROOT, 'data.json');
  if (!isFile(file)) { problems.push('нет data.json — данные сцены обязательны в корне прогона (офлайн-режим)'); return step('data', 'данные сцены', 'data.json', facts, problems); }
  try {
    const d = JSON.parse(read(file));
    const keys = d && typeof d === 'object' ? Object.keys(d) : [];
    if (!keys.length) problems.push('data.json пустой');
    else facts.push('ключи: ' + keys.join(', '));
  } catch (e) { problems.push('data.json не читается как JSON: ' + e.message); }
  return step('data', 'данные сцены', 'data.json', facts, problems);
}

/** 4. Журнал: есть, цепочка сходится (повтор factory-log check — хеш и prev). */
function checkJournal() {
  const facts = [], problems = [];
  const file = path.join(ROOT, '.factory', 'journal.jsonl');
  if (!isFile(file)) { problems.push('нет журнала .factory/journal.jsonl — прогон не засчитан'); return step('journal', 'журнал прогона', 'factory-log check', facts, problems); }
  const lines = read(file).split('\n').filter(Boolean);
  const types = new Set();
  let prevExpected = 'genesis';
  for (let i = 0; i < lines.length; i++) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { problems.push(`журнал битый: строка ${i + 1} не JSON`); continue; }
    types.add(e.type);
    if (e.seq !== i + 1) problems.push(`seq неверен: строка ${i + 1} имеет seq ${e.seq}`);
    if (e.prev !== prevExpected) problems.push(`seq ${e.seq}: prev не сходится с хешем предыдущего события`);
    if (hashEvent(e) !== e.hash) problems.push(`seq ${e.seq}: хеш пересчитывается иначе — цепочка порвана`);
    prevExpected = e.hash;
  }
  facts.push(`событий: ${lines.length}`, 'типы: ' + [...types].join(', '));
  if (!problems.length) facts.push('хеш-цепочка сходится');
  return step('journal', 'журнал прогона', 'factory-log check (повтор в verify.mjs)', facts, problems);
}

/** Минимальный статический сервер для проверки lite по факту. */
function serveStatic(dir, port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  return http.createServer((req, res) => {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.join(dir, urlPath);
    if (!filePath.startsWith(dir) || !isFile(filePath)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
}

/** 5. Режимы: lite по факту — сборка отвечает, assets без 404 из вложенного пути (base: "./"). */
async function checkModes() {
  const facts = [], problems = [];
  const dist = path.join(ROOT, 'dist');
  if (!isDir(dist)) return step('modes', 'режимы по факту', 'статический сервер над dist/', facts, problems, 'нет dist — проверять нечего');
  const server = serveStatic(dist, 5401);
  await new Promise((r) => server.listen(5401, '127.0.0.1', r));
  const base = 'http://127.0.0.1:5401';
  try {
    const root = await fetch(base + '/');
    const body = await root.text();
    if (root.status !== 200 || !/<html/i.test(body)) problems.push(`страница не открылась: код ${root.status}, <html> нет`);
    else facts.push(`страница отвечает: код 200, ${body.length} байт`);
    if (!isFile(path.join(ROOT, 'data.json'))) problems.push('нет data.json в корне — данные сцены обязательны');
    else facts.push('data.json на месте в корне прогона');
    // assets из index.html: каждый должен отдаваться без 404 (иначе base не "./" -> 404 на Pages)
    const resolveUrl = (u) => new URL(u, base + '/').href;
    const refs = [...body.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('http') && !u.startsWith('#') && !u.startsWith('data:'));
    let okAssets = 0, bad = [];
    for (const u of refs) {
      const r = await fetch(resolveUrl(u));
      if (r.status === 200) okAssets++; else bad.push(`${u} -> ${r.status}`);
    }
    facts.push(`assets без 404: ${okAssets}/${refs.length}`);
    if (bad.length) problems.push(`404 на ресурсы из вложенного пути: ${bad.join(', ')}`);
    else facts.push('пути относительные — assets открываются из вложенного пути (паритет с Pages)');
  } catch (e) { problems.push('проверка lite упала: ' + e.message); }
  finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  return step('modes', 'режимы по факту', 'статический сервер над dist/', facts, problems);
}

/** Каскад: артефакты в .verify/, сводка, статус. */
async function main() {
  const steps = [checkMeta(), checkForm(), checkData(), checkJournal(), await checkModes()];
  const problems = steps.flatMap((s) => s.problems.map((p) => `[${s.id}] ${p}`));
  const counts = { ok: steps.filter((s) => s.status === 'ok').length, problem: steps.filter((s) => s.status === 'problem').length, skip: steps.filter((s) => s.status === 'skip').length };
  const status = counts.problem ? 'problem' : (counts.ok ? 'ok' : 'skip');
  const outDir = path.join(ROOT, '.verify');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = now();
  const written = [];
  for (const s of steps) {
    const art = { schemaVersion: SCHEMA_VERSION, run: runRelPath(), step: s.id, checkedAt: stamp, status: s.status, how: s.how, facts: s.facts, problems: s.problems, skip: s.skip };
    const f = path.join(outDir, `verify_${s.id}.json`);
    fs.writeFileSync(f, JSON.stringify(art, null, 2) + '\n', 'utf8');
    written.push(path.relative(ROOT, f).split(path.sep).join('/'));
  }
  const summary = { schemaVersion: SCHEMA_VERSION, run: runRelPath(), checkedAt: stamp, cascade: CASCADE, status, steps, counts, problems };
  const sf = path.join(outDir, 'verify_summary.json');
  fs.writeFileSync(sf, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  written.push('verify_summary.json');

  console.log(`\n${runRelPath()}  →  ${status === 'ok' ? 'ok' : status === 'problem' ? 'ПРОБЛЕМЫ' : 'пропуски'}`);
  for (const s of steps) {
    const mark = s.status === 'ok' ? 'ok  ' : s.status === 'problem' ? 'НЕТ ' : 'пропуск';
    console.log(`   ${mark} ${s.id.padEnd(8)} ${s.title}${s.skip ? ' — ' + s.skip : ''}`);
    for (const f of s.facts) console.log(`          · ${f}`);
    for (const p of s.problems) console.log(`          ! ${p}`);
  }
  console.log(`\nартефакты: ${written.length} в .verify/`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => { console.error('verify упал: ' + e.message); process.exitCode = 1; });
