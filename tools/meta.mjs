#!/usr/bin/env node
// Метаинфа прогона: кто вёл, чем, когда, какие скиллы и устройство. Пишет <прогон>/meta.json.
// Запуск (по пути; в корне команд не плодим):
//   node tools/meta.mjs --list                          # у кого мета заполнена, а у кого нет
//   node tools/meta.mjs <папка прогона> --show          # что уже записано
//   node tools/meta.mjs <папка прогона> --author "…" --skill a --skill b --modes lite,full --setup "…" --note "…"
//   node tools/meta.mjs <папка прогона> --revised true --revisions 3   # доработки после сдачи: флаг и число запросов человека
//   node tools/meta.mjs <папка прогона> --revision "поправь заголовок" --revision "добавь экспорт"  # и сами просьбы (текстом)
//   node tools/meta.mjs <папка прогона> --note-file заметка.md    # свободная заметка из файла (многострочно)
//   node tools/meta.mjs <папка прогона>                 # спросит по очереди (Enter — оставить как есть)
//
// Незаполненное остаётся placeholder в отчёте и в дашборде помечено «нет» — выдумывать не нужно.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { MetaFile, check } from '../schema/reports.mjs';
import { scanRuns, detectTest } from './scan.mjs';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flags = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const k = argv[i].slice(2);
  const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  if (k === 'skill' || k === 'setup' || k === 'revision') (flags[k] = flags[k] || []).push(v);
  else flags[k] = v;
}
const runs = scanRuns(path.join(ROOT, 'runs'));
const readMeta = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) } catch { return {} } };
/**
 * Личность из git — законный источник автора: это тот, кто сидит за этой машиной.
 * Догадкой считается другое: «автор — тот, чей последний коммит» — коммит и прогон делают разные люди.
 */
function gitIdentity() {
  const g = (k) => {
    const r = spawnSync('git', ['config', k], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
    return r.status === 0 ? String(r.stdout || '').trim() : '';
  };
  const name = g('user.name'), mail = g('user.email');
  if (!name && !mail) return null;
  return mail ? `${name} <${mail}>` : name;
}

const filled = (m) => ['author', 'driver', 'model', 'startedAt', 'finishedAt'].filter((k) => m[k]).length + (m.skills || []).length + (m.setup || []).length + (m.modes || []).length;
// Профиль, который ЗАКАЗАЛ пользователь: обязательные режимы задаёт ТЗ, а не модель.
const MODES = ['lite', 'full'];
const MANDATORY = { demo: ['lite'], backend: [], fullstack: ['lite', 'full'] };

if (flags.list) {
  console.log('метаинфа прогонов:');
  for (const r of runs) {
    const m = readMeta(r.dir);
    const n = filled(m);
    console.log(`  ${n ? 'ok  ' : 'НЕТ '} ${r.rel} — заполнено полей: ${n}${m.author ? `, автор: ${m.author}` : ''}`);
  }
  const missing = runs.filter((r) => !filled(readMeta(r.dir))).length;
  console.log(missing ? `\nбез меты: ${missing} — заполнить: node tools/meta.mjs <папка прогона>` : '\nмета есть у всех прогонов');
  process.exit(0);
}

const rel = argv.find((a) => !a.startsWith('--'));
const run = runs.find((r) => r.rel === rel || r.rel.endsWith(rel || '\u0000') || r.dir === path.resolve(rel || '\u0000'));
if (!run) {
  console.error('не нашла прогон. Кандидаты:');
  for (const r of runs) console.error('  ' + r.rel);
  process.exit(2);
}

const current = readMeta(run.dir);
if (flags.show) {
  console.log(`${run.rel}:`);
  console.log(JSON.stringify(current, null, 2));
  process.exit(0);
}

const next = { ...current };
const setIf = (k, v) => { if (v !== undefined && v !== true && v !== '') next[k] = v; };
setIf('author', flags.author); setIf('driver', flags.driver); setIf('model', flags.model);
setIf('startedAt', flags.startedAt); setIf('finishedAt', flags.finishedAt);
// Свободная заметка: строкой в --note либо из файла через --note-file (когда строк несколько).
if (flags['note-file']) {
  // Нормализуем переводы строк: файл на Windows приезжает с CRLF, а в дашборде это лишние символы.
  try { setIf('note', fs.readFileSync(String(flags['note-file']), 'utf8').replace(/\r\n?/g, '\n').trim()); }
  catch (e) { console.error('не читается файл заметки: ' + e.message); process.exit(2); }
} else setIf('note', typeof flags.note === 'string' ? flags.note.replace(/\r\n?/g, '\n') : flags.note);
setIf('provider', flags.provider);
// Доработки после сдачи: флаг + число ЗАПРОСОВ человека (не правок и не сообщений).
if (flags.revisions !== undefined) {
  const n = Number.parseInt(String(flags.revisions), 10);
  if (Number.isNaN(n) || n < 0) { console.error('--revisions: нужно целое число ≥ 0'); process.exit(2); }
  next.revisions = n;
  next.revised = n > 0;
}
// Сами просьбы человека: пишем текст, а не только счётчик. Время — момент записи (другого у нас нет).
if (flags.revision !== undefined) {
  const texts = (Array.isArray(flags.revision) ? flags.revision : [flags.revision])
    .filter((t) => typeof t === 'string' && t.trim());
  if (texts.length) {
    const log = Array.isArray(next.revisionLog) ? next.revisionLog.slice() : [];
    for (const t of texts) log.push({ at: new Date().toISOString(), text: t.trim() });
    next.revisionLog = log;
    next.revisions = log.length;      // лог — источник: счётчик выводим из него
    next.revised = true;
  }
}
if (flags.revised !== undefined) {
  const v = String(flags.revised).toLowerCase();
  if (!['true', 'false', '1', '0', 'yes', 'no'].includes(v)) { console.error('--revised: true|false'); process.exit(2); }
  next.revised = ['true', '1', 'yes'].includes(v);
  if (!next.revised && next.revisions === undefined) next.revisions = 0;
}
if (flags.skill) next.skills = [...new Set([...(current.skills || []), ...flags.skill])];
if (flags.modes) next.modes = String(flags.modes).split(/[\s,;]+/).filter((x) => MODES.includes(x));
if (flags.setup) next.setup = [...(current.setup || []), ...flags.setup];

// если флагов не дали — спрашиваем (Enter = оставить)
// Автор — из git или из вопроса. Если ни того, ни другого, честно говорим: догадок в мету не пишем.
if (!next.author && !current.author) {
  const id = gitIdentity();
  console.log(id
    ? `  ! автор не указан — возьми из git (${id}) или спроси у пользователя: --author "…"`
    : '  ! автор не указан, а git-личность не настроена — спроси у пользователя: --author "…"');
}

const asked = !flags.author && !flags.driver && !flags.model && !flags.skill && !flags.setup && !flags.note
  && !flags['note-file'] && !flags.startedAt && !flags.finishedAt && !flags.modes
  && !flags.revised && !flags.revisions && !flags.revision;
if (asked) {
  if (!process.stdin.isTTY) { console.error('нет TTY для вопросов — задай значения флагами (--author, --skill, --modes, --setup, --note)'); process.exit(2); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (k, hint, fallback = null) => {
    const cur = current[k]
      ? ` [${Array.isArray(current[k]) ? current[k].join(', ') : current[k]}]`
      : (fallback ? ` [${fallback}]` : '');
    const a = (await rl.question(`${hint}${cur}: `)).trim();
    if (a) next[k] = k === 'skills' || k === 'setup' ? a.split(/\s*;\s*/).filter(Boolean) : a;
    else if (!current[k] && fallback) next[k] = fallback;   // Enter — взять предложенное (для автора это git)
  };
  await ask('author', 'кто вёл прогон (автор; Enter — из git)', gitIdentity());
  await ask('driver', 'чем вели (hermes/opencode/cursor/человек)');
  await ask('model', 'какая модель исполняла');
  await ask('provider', 'через какого провайдера шла модель (openrouter / cursor-acp / локально)');
  await ask('startedAt', 'начало (ISO или как удобно)');
  await ask('finishedAt', 'финиш');
  await ask('skills', 'применимые скиллы (через ;)');
  const test = detectTest(run.dir, run.name);
  const cur = current.modes ? ` [${current.modes.join(', ')}]` : '';
  const must = MANDATORY[test] || [];
  const mustTxt = must.length ? must.join('+') : 'пустой список — full сдаёт связка';
  const a = (await rl.question(`профиль: какие режимы заказал пользователь (через ;), для теста «${test}» обязательны ${mustTxt}${cur}: `)).trim();
  if (a) next.modes = a.split(/[\s,;]+/).filter((x) => MODES.includes(x));
  await ask('setup', 'устройство: окружение, версии, параметры (через ;)');
  // Доработки: считаем ЗАПРОСЫ человека на правку после сдачи; разговор без просьбы — не считается.
  {
    const cur = current.revisions !== undefined ? ` [${current.revisions}]` : '';
    const a = (await rl.question(`доработки: сколько раз человек ПРОСИЛ доработать после сдачи${cur} (Enter — не трогать, 0 — не просил): `)).trim();
    if (a !== '') {
      const n = Number.parseInt(a, 10);
      if (!Number.isNaN(n) && n >= 0) { next.revisions = n; next.revised = n > 0; }
    }
    const txt = (await rl.question('тексты просьб (через ;), пусто — не записывать: ')).trim();
    if (txt) {
      const log = Array.isArray(next.revisionLog) ? next.revisionLog.slice() : [];
      for (const t of txt.split(';').map((x) => x.trim()).filter(Boolean)) log.push({ at: new Date().toISOString(), text: t });
      next.revisionLog = log; next.revisions = log.length; next.revised = true;
    }
  }
  // Заметка — свободный текст: читаем построчно, пустая строка заканчивает ввод.
  {
    const first = current.note ? current.note.split('\n')[0] : '';
    const cur = current.note ? ` [${first}${current.note.includes('\n') ? ' …' : ''}]` : '';
    console.log(`заметка${cur} — свободный текст, можно несколько строк; пустая строка заканчивает:`);
    const lines = [];
    await new Promise((res) => {
      const onLine = (l) => {
        if (!l.trim()) { rl.removeListener('line', onLine); res(); return; }
        lines.push(l);
      };
      rl.on('line', onLine);
    });
    const a = lines.join('\n').replace(/\r\n?/g, '\n').trim();
    if (a) next.note = a;            // пусто — оставляем как есть
  }
  rl.close();
}

// Заказ сверяем с обязательными режимами теста: серверный тест без full — невыполненное ТЗ, а не
// упрощение. Это предупреждение (жёстко ловит отчёт), но сказать прямо обязаны здесь.
{
  const test = detectTest(run.dir, run.name);
  const need = MANDATORY[test] || [];
  const got = next.modes || [];
  const missing = need.filter((m) => !got.includes(m));
  if (need.length && missing.length) {
    console.error(`! профиль неполный: для теста «${test}» обязательны ${need.join('+')}, а заказано ${got.join('+') || 'ничего'} — не хватает: ${missing.join('+')}`);
  }
  if (test === 'backend' && got.some((m) => m === 'lite' || m === 'full')) {
    console.error('! серверный тест не заказывает lite/full: full — весь продукт со фронтом, его сдаёт связка. В мету пишется пустой список.');
  }
}
const v = check(MetaFile, next, 'meta.json');
if (!v.ok) { console.error('не записано — не проходит схему:'); for (const i of v.issues) console.error('  - ' + i); process.exit(1); }
fs.writeFileSync(path.join(run.dir, 'meta.json'), JSON.stringify(next, null, 2) + '\n', 'utf8');
console.log(`${run.rel}: мета записана (полей: ${filled(next)})`);
console.log('пересобрать отчёты: npm run reports');
