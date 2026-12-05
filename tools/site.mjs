#!/usr/bin/env node
/**
 * Сборка площадки для публикации (Pages).
 *
 * Запуск: node tools/site.mjs [--out _site]
 *
 * Правила публикации живут здесь, а не в YAML: workflow только вызывает этот скрипт. Что именно едет
 * статикой — берём из манифеста подготовки (`reports/site.json`), а не из второго списка в конфиге.
 *
 * Анти-кеш: страница и бандл публикуются по неизменяемым адресам, а браузер и CDN держат их в кеше —
 * после деплоя человек видит старую раскладку и думает, что ничего не поменялось. Поэтому ссылки в
 * опубликованном `index.html` получают `?v=<хеш содержимого>`: поменялся файл — поменялся адрес.
 *
 * Копирование — своё, рекурсивное: `fs.cpSync` на Windows с кириллическим путём (OneDrive) молча
 * убивает процесс, а падать сборка обязана внятно.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
// --out принимает и относительный путь (от корня), и абсолютный: иначе площадка уезжает в мусор.
const OUT = outArg >= 0 ? path.resolve(ROOT, args[outArg + 1]) : path.join(ROOT, '_site');
const log = (s) => console.log('  ' + s);

/** Рекурсивная уборка без fs.rmSync: на OneDrive он молча ничего не удаляет, и в сборку едет старое. */
function removeTree(dir) {
  let st;
  try { st = fs.statSync(dir) } catch { return }
  if (!st.isDirectory()) { try { fs.unlinkSync(dir) } catch { /* уже нет */ } return; }
  for (const name of fs.readdirSync(dir)) removeTree(path.join(dir, name));
  try { fs.rmdirSync(dir) } catch { /* занято — оставим как есть */ }
}

/** Рекурсивная копия без fs.cpSync: на OneDrive он валит процесс молча. */
function copyTree(from, to) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

const hash = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 12);

// 1) чистая площадка
removeTree(OUT);
fs.mkdirSync(OUT, { recursive: true });

// 2) что дашборд читает в рантайме: страница (собранная), схема и отчёты. node_modules не едет —
//    zod вшит в dashboard/app.bundle.js сборкой (npm run prep).
for (const d of ['dashboard', 'schema', 'reports']) {
  const from = path.join(ROOT, d);
  if (!fs.existsSync(from)) { log('! нет папки ' + d + ' — площадка будет неполной'); continue; }
  copyTree(from, path.join(OUT, d));
  log('взято: ' + d);
}

// 3) демо-прогоны — ровно те, что перечислены в манифесте подготовки
const manifest = path.join(ROOT, 'reports', 'site.json');
let publish = [];
try { publish = JSON.parse(fs.readFileSync(manifest, 'utf8')).publish || []; }
catch (e) { log('! манифест не читается (' + e.message + ') — демо не публикуются'); }
for (const entry of publish) {
  const rel = typeof entry === 'string' ? entry : entry.rel;
  const build = typeof entry === 'string' ? 'dist' : entry.build;
  const from = path.join(ROOT, rel, build);
  if (!fs.existsSync(from)) { log('! нет сборки ' + rel + build + ' — пропуск'); continue; }
  copyTree(from, path.join(OUT, rel));
  log('опубликовано: ' + rel + ' (из ' + build + ')');
}
if (!publish.length) log('демо для публикации нет');

// 4) анти-кеш: версия у ссылок на страницу и бандл — по хешу содержимого
const dashIndex = path.join(OUT, 'dashboard', 'index.html');
if (fs.existsSync(dashIndex)) {
  let html = fs.readFileSync(dashIndex, 'utf8');
  for (const name of ['styles.css', 'app.bundle.js']) {
    const file = path.join(OUT, 'dashboard', name);
    if (!fs.existsSync(file)) continue;
    const v = hash(file);
    html = html.split('./' + name + '"').join('./' + name + '?v=' + v + '"');
    log('версия: ' + name + '?v=' + v);
  }
  fs.writeFileSync(dashIndex, html, 'utf8');
} else log('! нет dashboard/index.html — страница не публикуется');

// 5) корень ведёт на дашборд (как локально) и .nojekyll — страховка от Jekyll
fs.writeFileSync(path.join(OUT, 'index.html'),
  '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./dashboard/">' +
  '<title>Quantum AI Benchmark</title><a href="./dashboard/">дашборд</a>\n', 'utf8');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '', 'utf8');

log('площадка собрана: ' + path.relative(ROOT, OUT) + ' (демо: ' + publish.length + ')');
