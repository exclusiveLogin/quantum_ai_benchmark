#!/usr/bin/env node
// Самопроверка приёмки: гоняем probes/behavior.mjs по двум ЗАМОРОЖЕННЫМ фикстурам.
// control (работающая страница) обязан пройти всё; broken (падает, canvas пустой,
// данные инлайнены, элементы налезают и вылезают) обязан провалить ровно свои пункты.
// Без этого нельзя доверять самой приёмке.
//
// Запуск: node selfcheck.mjs --modules <каталог с node_modules, где стоит playwright>

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// Путь может содержать кириллицу: берём его через fileURLToPath, а не из .pathname
// (тот приходит percent-encoded и ломает запуск).
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROBE = path.join(HERE, 'probes', 'behavior.mjs');

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const modules = arg('modules') || process.env.PW_MODULES || '';
const exe = arg('exe') || process.env.PW_EXE || '';

function run(fixture) {
  const out = path.join(os.tmpdir(), `hidden-${fixture}.json`);
  const args = [PROBE, '--dir', path.join(HERE, 'fixtures', fixture), '--json', out];
  if (modules) args.push('--modules', modules);
  if (exe) args.push('--exe', exe);
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const data = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', data };
}

const EXPECTED_BROKEN = ['page_errors', 'console_errors', 'canvas_drawn', 'no_overflow', 'no_overlap', 'contrast', 'data_reactive'];
const problems = [];

// --- протокол прокликивания: драйвер обязан различать живое и мёртвое приложение ---
function runClickthrough(fixture) {
  const dir = path.join(HERE, 'fixtures', fixture);
  const out = path.join(os.tmpdir(), `ct-${fixture}.json`);
  const args = [path.join(HERE, 'clickthrough.mjs'), '--dir', dir, '--steps', path.join(dir, 'steps.json'),
    '--out', path.join(os.tmpdir(), `ct-shots-${fixture}`), '--json', out];
  if (modules) args.push('--modules', modules);
  if (exe) args.push('--exe', exe);
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const data = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { code: r.status, data, stderr: (r.stderr || '').slice(0, 300) };
}

const ctOk = runClickthrough('protocol');
if (!ctOk.data) problems.push('clickthrough(protocol) не дал результата — ' + ctOk.stderr);
else {
  console.log(`clickthrough protocol:        шагов ${ctOk.data.steps} флагов ${ctOk.data.failed}`);
  if (ctOk.data.failed) problems.push('protocol: шаги с флагами — ' + ctOk.data.results.filter(r => r.flags.length).map(r => r.id + ':' + r.flags.join('+')).join(', '));
}

const ctBad = runClickthrough('protocol-broken');
if (!ctBad.data) problems.push('clickthrough(protocol-broken) не дал результата — ' + ctBad.stderr);
else {
  const flagged = ctBad.data.results.filter(r => r.flags.includes('no_visible_change')).map(r => r.id);
  console.log(`clickthrough protocol-broken: шагов ${ctBad.data.steps} без изменения ${flagged.length} [${flagged.join(', ')}]`);
  if (!flagged.length) problems.push('protocol-broken: мёртвые кнопки НЕ пойманы (no_visible_change нет)');
  if (ctBad.code === 0) problems.push('protocol-broken: драйвер вернул 0, хотя шаги мертвы');
}

const c = run('control');
if (!c.data) problems.push('control: приёмка не дала результата — ' + (c.stderr || c.stdout).slice(0, 300));
else {
  const failed = c.data.checks.filter(x => x.ok === false).map(x => x.id);
  if (failed.length) problems.push('control провалил пункты (не должен): ' + failed.join(', '));
  if (!c.data.ok) problems.push('control: ok=false');
  console.log(`control: ok=${c.data.ok} passed=${c.data.passed} failed=${c.data.failed} skipped=${c.data.skipped}`);
}

const b = run('broken');
if (!b.data) problems.push('broken: приёмка не дала результата — ' + (b.stderr || b.stdout).slice(0, 300));
else {
  const failed = b.data.checks.filter(x => x.ok === false).map(x => x.id);
  console.log(`broken:  ok=${b.data.ok} failed=[${failed.join(', ')}]`);
  if (b.data.ok) problems.push('broken прошёл приёмку (не должен)');
  for (const id of EXPECTED_BROKEN) {
    if (!failed.includes(id)) problems.push(`broken: ожидался провал «${id}», а его нет`);
  }
}

console.log('');
if (problems.length) { console.log('SELFCHECK: FAIL'); for (const p of problems) console.log('  ! ' + p); process.exit(1); }
console.log('SELFCHECK: PASS — приёмка различает работающее и сломанное');
