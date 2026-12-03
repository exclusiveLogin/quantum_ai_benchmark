#!/usr/bin/env node
// Скрытая приёмка — задел под масштабируемость. Смотреть на папки бесполезно,
// поэтому мерим ДВЕ вещи:
//   1) связность понятий: сколько файлов приходится трогать, чтобы поменять одно
//      понятие (топология, канал, тема). Больше точек — меньше задел.
//   2) цену расширения: применяем патч поверх КОПИИ прогона и считаем, сколько
//      файлов и строк он задел. Копия — чтобы не трогать папку прогона.
//
// Запуск:
//   node probes/extension.mjs --dir <прогон> --concept топология --concept тема
//   node probes/extension.mjs --dir <прогон> --patch <изменение.diff> [--json out]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.css', '.html']);
const SKIP = new Set(['node_modules', 'dist', '.git', '.factory', 'acceptance']);

const argAll = (n) => { const out = []; process.argv.forEach((a, i) => { if (a === '--' + n) out.push(process.argv[i + 1]); }); return out; };
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };

function walk(dir, out = []) {
  let es = [];
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p, out); }
    else if (EXT.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

function coupling(dir, concepts) {
  const files = walk(dir);
  const out = [];
  for (const c of concepts) {
    const re = new RegExp(c, 'gi');
    let filesHit = 0, hits = 0, where = [];
    for (const f of files) {
      const n = (fs.readFileSync(f, 'utf8').match(re) || []).length;
      if (n) { filesHit++; hits += n; if (where.length < 6) where.push(path.relative(dir, f).replace(/\\/g, '/') + '(' + n + ')'); }
    }
    out.push({ concept: c, files: filesHit, hits, spread: files.length ? +(filesHit / files.length).toFixed(3) : 0, where });
  }
  return out;
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

function applyPatch(runDir, patchFile) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-probe-'));
  copyTree(runDir, tmp);
  // git apply без репозитория: инициализируем пустой, чтобы получить diff-статистику
  spawnSync('git', ['init', '-q'], { cwd: tmp });
  const before = new Set(walk(tmp).map(f => path.relative(tmp, f)));
  const r = spawnSync('git', ['apply', '--unsafe-paths', '--directory=.', '--stat', patchFile], { cwd: tmp, encoding: 'utf8' });
  const applied = spawnSync('git', ['apply', '--unsafe-paths', patchFile], { cwd: tmp, encoding: 'utf8' });
  const after = new Set(walk(tmp).map(f => path.relative(tmp, f)));
  const touched = [...new Set([...before, ...after])].filter(f => {
    if (!before.has(f) || !after.has(f)) return true;
    const a = fs.existsSync(path.join(runDir, f)) ? fs.readFileSync(path.join(runDir, f)) : null;
    const b = fs.readFileSync(path.join(tmp, f));
    return a && !a.equals(b);
  });
  return {
    patch: path.basename(patchFile),
    applied: applied.status === 0,
    stat: (r.stdout || '').trim().split('\n').slice(-1)[0] || '',
    touched_files: touched.length,
    touched: touched.slice(0, 12),
    error: applied.status === 0 ? null : (applied.stderr || '').trim().slice(0, 200),
    tmp,
  };
}

const dir = path.resolve(arg('dir', '.'));
const concepts = argAll('concept');
const patch = arg('patch');

const result = { target: dir, coupling: concepts.length ? coupling(dir, concepts) : [], extension: null };
if (patch) result.extension = applyPatch(dir, path.resolve(patch));

const out = arg('json');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');

console.log(`extension: ${dir}`);
for (const c of result.coupling) console.log(`  понятие «${c.concept}»: файлов ${c.files} (${c.spread} от всех), вхождений ${c.hits} — ${c.where.join(', ')}`);
if (result.extension) {
  const e = result.extension;
  console.log(`  патч ${e.patch}: применён=${e.applied}, тронуто файлов ${e.touched_files}${e.stat ? ', ' + e.stat : ''}`);
  if (!e.applied) console.log('   ! ' + e.error);
}
if (!concepts.length && !patch) console.log('  (ни --concept, ни --patch не заданы — нечего мерить)');
