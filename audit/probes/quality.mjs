#!/usr/bin/env node
// Скрытая приёмка — качество кода. Два встречных списка: недо-инженерия и
// ПЕРЕ-инженерия (её обычно не считают, а именно там имитация SOLID).
// Считается статически, без внешних зависимостей; пороги — здесь и в репозиторий
// прогона не попадают.
//
// Запуск: node probes/quality.mjs --dir <папка прогона> [--json <файл>]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);
const SKIP = new Set(['node_modules', 'dist', '.git', 'acceptance', '.factory']);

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

const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function fileMetrics(file, runDir) {
  const raw = fs.readFileSync(file, 'utf8');
  const src = strip(raw);
  const lines = src.split('\n');
  const loc = lines.filter(l => l.trim()).length;
  const rel = path.relative(runDir, file).replace(/\\/g, '/');

  // вложенность: по отступам (грубая, но устойчивая оценка)
  let depth = 0, maxDepth = 0;
  for (const l of lines) {
    if (!l.trim()) continue;
    const ind = l.match(/^\s*/)[0].replace(/\t/g, '  ').length;
    depth = Math.floor(ind / 2);
    if (depth > maxDepth) maxDepth = depth;
  }

  // функции: длиннее 60 строк — запах; считаем по фигурным скобкам от объявления
  const funcLens = [];
  const re = /(?:function\s+\w+|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>|\w+\s*\([^)]*\)\s*\{)/g;
  let m;
  while ((m = re.exec(src))) {
    let i = src.indexOf('{', m.index), d = 0, end = -1;
    if (i < 0) continue;
    for (let k = i; k < src.length; k++) {
      if (src[k] === '{') d++;
      else if (src[k] === '}') { d--; if (d === 0) { end = k; break; } }
    }
    if (end > 0) funcLens.push(src.slice(m.index, end).split('\n').length);
  }
  const maxFunc = funcLens.length ? Math.max(...funcLens) : 0;

  const count = (re2) => (raw.match(re2) || []).length;
  return {
    file: rel, loc, max_func: maxFunc, max_depth: maxDepth, funcs: funcLens.length,
    any_cast: count(/\bas\s+any\b/g), any_type: count(/:\s*any\b/g),
    ts_ignore: count(/@ts-(ignore|nocheck|expect-error)/g),
    todo: count(/\b(TODO|FIXME|XXX|HACK)\b/g),
    stubs: count(/\bpass\b\s*$|throw new Error\(['"]not implemented/gim),
    magic: (raw.match(/(?<![\w.])\d{3,}(?![\w.])/g) || []).length,
    long_params: (src.match(/\(([^)]{60,})\)\s*(?:=>|\{)/g) || []).length,
  };
}

// дублирование: нормализованные окна по 6 значимых строк
function duplication(files) {
  const seen = new Map();
  let dup = 0, samples = [];
  for (const f of files) {
    const lines = strip(fs.readFileSync(f, 'utf8')).split('\n')
      .map(l => l.trim().replace(/\s+/g, ' '))
      .filter(l => l.length > 12 && !/^[)\]}]+;?$/.test(l));
    for (let i = 0; i + 6 <= lines.length; i++) {
      const key = lines.slice(i, i + 6).join('\u0001');
      if (seen.has(key)) { dup++; if (samples.length < 5) samples.push(f); }
      else seen.set(key, f);
    }
  }
  return { windows: dup, samples: [...new Set(samples)] };
}

function graph(files, runDir) {
  const resolve = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', base + '.js', base + '.jsx',
      path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  };
  const g = new Map(), importedBy = new Map();
  const deep = [], barrels = [], passthrough = [], oneImpl = [];
  for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8');
    const specs = [...raw.matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*from\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
    const set = new Set();
    for (const s of specs) {
      if (s.startsWith('.') && (s.match(/\.\.\//g) || []).length >= 2) deep.push(path.relative(runDir, f).replace(/\\/g, '/'));
      const r = resolve(f, s); if (r) set.add(r);
    }
    g.set(f, set);
    const body = raw.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
    if (body.length && body.every(l => /^(export\s+(\*|\{[^}]*\})\s+from|import\s)/.test(l))) barrels.push(path.relative(runDir, f).replace(/\\/g, '/'));
    // pass-through: тело функции — единственный вызов/возврат другой функции с теми же аргументами
    for (const mm of raw.matchAll(/function\s+(\w+)\s*\(([^)]*)\)\s*\{\s*return\s+(\w+)\s*\(([^)]*)\)\s*;?\s*\}/g)) {
      const a = mm[2].replace(/\s/g, ''), b = mm[4].replace(/\s/g, '');
      if (a === b && a.length > 0) passthrough.push(`${path.relative(runDir, f).replace(/\\/g, '/')}: ${mm[1]}`);
    }
    for (const mm of raw.matchAll(/\b(?:export\s+)?interface\s+(\w+)/g)) {
      oneImpl.push({ file: path.relative(runDir, f).replace(/\\/g, '/'), iface: mm[1] });
    }
  }
  for (const [f, set] of g) for (const t of set) { if (!importedBy.has(t)) importedBy.set(t, new Set()); importedBy.get(t).add(f); }
  const impls = new Set();
  for (const f of files) for (const mm of fs.readFileSync(f, 'utf8').matchAll(/\bimplements\s+([\w,\s]+)/g))
    mm[1].split(',').forEach(s => impls.add(s.trim()));
  const oneImplReal = oneImpl.filter(x => !impls.has(x.iface)).map(x => `${x.file}: ${x.iface}`);
  const fanIn = [...importedBy.entries()].map(([f, s]) => ({ file: path.relative(runDir, f).replace(/\\/g, '/'), n: s.size }))
    .sort((a, b) => b.n - a.n);
  return { deep, barrels, passthrough, oneImpl: oneImplReal, fanIn, importedBy };
}

const dir = path.resolve(arg('dir', '.'));
const files = walk(dir);
if (!files.length) { console.error('нет исходников в ' + dir); process.exit(2); }

const per = files.map(f => fileMetrics(f, dir)).sort((a, b) => b.loc - a.loc);
const dup = duplication(files);
const gr = graph(files, dir);
const totalLoc = per.reduce((a, b) => a + b.loc, 0);
const locs = per.map(p => p.loc).sort((a, b) => a - b);
const q = (p) => locs[Math.min(locs.length - 1, Math.floor(p * locs.length))] || 0;

const sums = (k) => per.reduce((a, b) => a + b[k], 0);
const findings = [];
const F = (id, sev, detail) => findings.push({ id, severity: sev, detail });

if (q(0.95) > 250) F('file_too_long_p95', 'warn', `P95 файла ${q(0.95)} строк (порог 250)`);
if (per[0].loc > 500) F('god_file', 'warn', `${per[0].file}: ${per[0].loc} строк`);
if (per.some(p => p.max_func > 120)) F('long_function', 'warn', `макс. функция ${Math.max(...per.map(p => p.max_func))} строк`);
if (per.some(p => p.max_depth > 7)) F('deep_nesting', 'warn', `макс. вложенность ${Math.max(...per.map(p => p.max_depth))}`);
if (dup.windows > Math.max(10, totalLoc * 0.02)) F('duplication', 'warn', `дублирующихся окон ${dup.windows}`);
if (sums('any_cast') + sums('any_type') > 5) F('any_leak', 'warn', `any: ${sums('any_type')} типов, ${sums('any_cast')} приведений`);
if (sums('ts_ignore') > 0) F('ts_suppressed', 'warn', `@ts-ignore/@ts-expect-error: ${sums('ts_ignore')}`);
if (sums('todo') > 0) F('todo_left', 'warn', `TODO/FIXME: ${sums('todo')}`);
if (sums('stubs') > 0) F('stubs', 'fail', `заглушек: ${sums('stubs')}`);
if (gr.deep.length > 3) F('deep_relative_imports', 'warn', `импортов ../../ и глубже: ${gr.deep.length}`);
if (gr.barrels.length > files.length * 0.25) F('barrel_sprawl', 'warn', `файлов-реэкспортов: ${gr.barrels.length} из ${files.length}`);
if (gr.passthrough.length > 0) F('passthrough_wrappers', 'warn', `обёрток-прослоек: ${gr.passthrough.length} (${gr.passthrough.slice(0, 3).join('; ')})`);
if (gr.oneImpl.length > 3) F('speculative_interfaces', 'warn', `интерфейсов без реализации: ${gr.oneImpl.length}`);
const god = gr.fanIn.filter(x => x.n >= Math.max(3, Math.ceil(files.length * 0.25)));
if (god.length) F('god_module', 'warn', `модуль-центр: ${god.map(x => x.file + '(' + x.n + ')').join(', ')}`);
const dead = files.map(f => path.relative(dir, f).replace(/\\/g, '/')).filter(f => !gr.importedBy.has(path.join(dir, f)) && !/\.(d|config)\.ts$/.test(f) && !/(^|\/)(main|index|App)\.tsx?$/.test(f));
if (dead.length) F('dead_files', 'warn', `никем не импортируются: ${dead.slice(0, 5).join(', ')}`);

const result = {
  target: dir,
  summary: {
    files: files.length, loc: totalLoc, loc_p50: q(0.5), loc_p95: q(0.95), loc_max: per[0].loc,
    funcs: sums('funcs'), max_func: Math.max(0, ...per.map(p => p.max_func)),
    max_depth: Math.max(0, ...per.map(p => p.max_depth)),
    any: sums('any_type') + sums('any_cast'), ts_ignore: sums('ts_ignore'), todo: sums('todo'), stubs: sums('stubs'),
    dup_windows: dup.windows, barrels: gr.barrels.length, passthrough: gr.passthrough.length,
    one_impl_interfaces: gr.oneImpl.length, deep_imports: gr.deep.length, dead_files: dead.length,
  },
  findings,
  worst_files: per.slice(0, 6),
};
const out = arg('json');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(`quality: файлов ${files.length}, LOC ${totalLoc}, замечаний ${findings.length}`);
for (const f of findings) console.log(`  [${f.severity}] ${f.id} — ${f.detail}`);
process.exit(findings.some(f => f.severity === 'fail') ? 1 : 0);
