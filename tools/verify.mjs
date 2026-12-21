#!/usr/bin/env node
/**
 * Машинный каскад проверок стенда — `npm run verify`.
 *
 * Области:
 *   node tools/verify.mjs                  корень стенда: уровень стенда + по всем прогонам (агрегат)
 *   node tools/verify.mjs <папка прогона>  один прогон, самодостаточно (без стенда)
 *
 * Флаги:
 *   --deep      в области прогона дополнительно гонять собственную приёмку прогона (`npm run verify`)
 *   --fast      только статические шаги (без режимов и проб) — форма для CI
 *   --no-probes не гонять скрытые пробы (браузер/docker)
 *   --failures  вывести компактную выборку только сбоев (и записать в .armory/state/ если активен Armory)
 *   --quiet     печатать только проблемы и итог
 *
 * Что делает: только ФАКТЫ — есть/нет/совпадает/не читается. Оценок не ставит: это дело аудитора и судьи
 * (см. `doc/verify.md`). Каждый шаг оставляет свой артефакт `verify_<шаг>.json` в папке прогона `.verify/`,
 * плюс сводку `verify_summary.json`; в корне — агрегат `reports/verify.json`.
 *
 * Средозависимые шаги при отсутствии среды получают статус «пропуск» с причиной — зелёной галочки на них нет.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { MetaFile, check as schemaCheck } from '../schema/reports.mjs';
import { VERIFY_SCHEMA_VERSION, VerifySummary, VerifyStand, checkVerify } from '../schema/verify.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASCADE = '1';
const CACHE = [];                       // артефакты для агрегата
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
const read = (p) => fs.readFileSync(p, 'utf8');
/** Имена compose, которые стенд признаёт. Один список для формы и для режимов. */
const COMPOSE_NAMES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yaml'];
const composePath = (runDir) => COMPOSE_NAMES.map((f) => path.join(runDir, f)).find(isFile) || null;
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const now = () => new Date().toISOString();
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const value = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : null };
const target = args.find((a) => !a.startsWith('--'));
const QUIET = flag('quiet');

/** Шаг каскада: статус, факты, проблемы, причина пропуска. */
const step = (id, title, how, facts = [], problems = [], skip = null) => ({
  id, title, how,
  status: problems.length ? 'problem' : (skip ? 'skip' : 'ok'),
  facts, problems, skip,
});

/** Прогон: папка, песочница, модель, имя, тест. Тест берём из имени папки — как требует форма. */
function runInfo(runDir) {
  const parts = rel(runDir).split('/');
  const name = parts[parts.length - 1] || '';
  const test = ['demo', 'backend', 'fullstack'].find((t) => name.includes('-' + t + '-') || name.endsWith('-' + t)) || 'demo';
  return { run: rel(runDir), sandbox: parts[1] || '', model: parts[2] || '', name, test };
}

/** Требуемые двери по тесту. `build` обязателен всегда. `full` — только связка: это весь продукт. */
function requiredDoors(test) {
  if (test === 'fullstack') return ['build', 'lite', 'full'];
  if (test === 'backend') return ['build'];
  return ['build', 'lite'];
}

function hasBrowser() {
  const known = [
    process.env.CHROME_PATH, process.env.PW_EXE,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  ].filter(Boolean);
  return known.some((p) => { try { return fs.existsSync(p) } catch { return false } });
}

function hasDocker() {
  const r = spawnSync('docker', ['info'], { encoding: 'utf8', timeout: 20000 });
  return r.status === 0;
}

function hasPlaywright(runDir) {
  return isFile(path.join(runDir, 'node_modules', 'playwright-core', 'index.mjs'));
}

/** 1. Мета: читается, схема, обязательные поля, источник каждого значения. */
function checkMeta(runDir) {
  const info = runInfo(runDir);
  const file = path.join(runDir, 'meta.json');
  const facts = [], problems = [];
  if (!isFile(file)) {
    problems.push('нет meta.json — метаинфа прогона обязательна');
    return step('meta', 'мета прогона', 'meta.json + schema/reports.mjs', facts, problems);
  }
  let raw;
  try { raw = JSON.parse(read(file)); } catch (e) { problems.push('meta.json не читается как JSON: ' + e.message); return step('meta', 'мета прогона', 'meta.json', facts, problems); }
  const v = schemaCheck(MetaFile, raw, 'meta.json');
  if (!v.ok) problems.push(...v.issues);
  else {
    const m = v.data;
    if (!Array.isArray(m.skills)) problems.push('мета без списка скиллов: чистый прогон не отличить от прогона с подсказками');
    if (!Array.isArray(m.modes)) problems.push('в мете нет modes — не сказано, какие режимы заказаны');
    else if (info.test === 'backend') {
      // Старые прогоны писали ["full"] по прежнему канону. Мету не переписываем и проблемой это не считаем.
      facts.push(m.modes.length
        ? 'серверный тест: в мете ' + m.modes.join(', ') + ' (текущий канон — пустой список, full сдаёт связка)'
        : 'серверный тест: режимы lite/full не заказаны');
    } else if (!m.modes.length) problems.push('в мете нет modes — не сказано, какие режимы заказаны');
    if (!m.model) problems.push('в мете не названа модель');
    facts.push('поля заполнены: ' + Object.keys(m).join(', '));
    // Доработки: флаг и счётчик обязаны сходиться, иначе мета врёт (перенесено из генератора отчётов).
    const hasFlag = m.revised !== undefined, hasCount = m.revisions !== undefined;
    if (hasFlag !== hasCount) problems.push(`доработки заполнены наполовину: ${hasFlag ? 'есть revised, нет revisions' : 'есть revisions, нет revised'}`);
    else if (hasFlag) {
      if (m.revised !== (Number(m.revisions) > 0)) problems.push(`флаг доработок не сходится со счётчиком: revised=${m.revised}, revisions=${m.revisions}`);
      if (Array.isArray(m.revisionLog) && Number(m.revisions) !== m.revisionLog.length) problems.push(`счётчик доработок не сходится с записями просьб: revisions=${m.revisions}, в логе ${m.revisionLog.length}`);
      facts.push(`доработки: revised=${m.revised}, revisions=${m.revisions}`);
    }
  }
  return step('meta', 'мета прогона', 'meta.json + schema/reports.mjs', facts, problems);
}

/** 2. Форма: двери, README с командами, .env.example, структура по лицу, Dockerfile, compose, .gitignore. */
function checkForm(runDir) {
  const info = runInfo(runDir);
  const facts = [], problems = [];
  const pkgFile = path.join(runDir, 'package.json');
  const need = requiredDoors(info.test);
  if (!isFile(pkgFile)) problems.push('нет корневого package.json — двери прогона негде объявить');
  else {
    let scripts = {};
    try { scripts = JSON.parse(read(pkgFile)).scripts || {}; } catch (e) { problems.push('package.json не читается: ' + e.message); }
    const missing = need.filter((d) => !scripts[d]);
    if (missing.length) problems.push(`нет дверей прогона: ${missing.join(', ')} (нужны: ${need.join(', ')})`);
    else facts.push('двери объявлены: ' + need.join(', '));
    if (!scripts.verify) facts.push('двери verify нет — приёмка прогона не объявлена (необязательно)');
  }
  const readme = path.join(runDir, 'README.md');
  if (!isFile(readme)) problems.push('нет README.md прогона — команды запуска негде прочитать');
  else {
    const t = read(readme);
    const missingCmd = need.filter((d) => !t.includes('npm run ' + d));
    if (missingCmd.length) problems.push(`README не называет команды запуска: ${missingCmd.join(', ')}`);
    else facts.push('README называет команды: ' + need.join(', '));
  }
  const compose = composePath(runDir);
  if (need.includes('full') && !compose) problems.push('тест требует full, а docker-compose.yml в папке нет');
  if (info.test === 'backend' && !compose) problems.push('серверный тест без docker-compose.yml — стенд сервиса не поднять');
  if (compose) {
    facts.push('compose есть');
    if (read(compose).includes('.env.example') && !isFile(path.join(runDir, '.env.example'))) {
      problems.push('.env.example нет, хотя compose на него ссылается (проверь .gitignore прогона)');
    }
  }
  const hasFront = isDir(path.join(runDir, 'front')) || isFile(path.join(runDir, 'index.html'));
  const hasBack = isDir(path.join(runDir, 'back')) || isFile(path.join(runDir, 'Dockerfile')) || isDir(path.join(runDir, 'src'));
  if (info.test === 'fullstack') {
    if (!isDir(path.join(runDir, 'front')) || !isDir(path.join(runDir, 'back'))) {
      problems.push('связка обязана держать обе части: front/ и back/ (одна часть — только у демо и сервера)');
    } else facts.push('структура связки: front/ + back/');
  } else if (hasFront && hasBack && !isDir(path.join(runDir, 'front'))) {
    facts.push('структура: часть в корне прогона');
  }
  if ((need.includes('full') || info.test === 'backend') && !isFile(path.join(runDir, 'Dockerfile')) && !isDir(path.join(runDir, 'back'))) {
    problems.push('нет Dockerfile — образ сервиса не из чего собрать');
  }
  if (isFile(path.join(runDir, 'Dockerfile'))) facts.push('Dockerfile есть');
  if (!isFile(path.join(runDir, '.gitignore'))) facts.push('.gitignore прогона нет (репозиторный закрывает node_modules и dist)');
  else facts.push('.gitignore прогона есть');
  if (!isFile(path.join(runDir, '.env.example')) && compose) problems.push('нет .env.example — DEV-стандарт негде взять');
  // Сборка фронта обязана открываться из вложенного пути (base: "./"): ссылки от корня дают 404 на Pages.
  const distHtml = [path.join(runDir, 'dist', 'index.html'), path.join(runDir, 'front', 'dist', 'index.html')].find(isFile);
  if (distHtml) {
    if (/(?:src|href)="\//.test(read(distHtml))) problems.push('сборка ссылается на ресурсы от корня (нужен base: "./")');
    else facts.push('пути сборки относительные (base: "./")');
  }
  // Заявленное обязано быть доставлено: иначе режим существует только на словах (перенесено из генератора отчётов).
  let declared = null;
  try { declared = JSON.parse(read(path.join(runDir, 'meta.json'))).modes || null; } catch { /* мету проверит шаг meta */ }
  const hasDist = isDir(path.join(runDir, 'dist')) || isDir(path.join(runDir, 'front', 'dist'));
  if (declared) {
    if (declared.includes('full') && !compose) problems.push('full заказан, но compose в папке нет — заявленный режим не доставлен');
    const hasFront = isFile(path.join(runDir, 'index.html')) || isFile(path.join(runDir, 'front', 'index.html')) || hasDist;
    if (declared.includes('lite') && !hasFront) problems.push('lite заказан, но фронта нет — заявленный режим не доставлен');
    if (info.test === 'backend' && (declared.includes('lite') || declared.includes('full'))) facts.push('в мете серверного теста названы режимы доставки — текущий канон их не заказывает, мету старых прогонов не переписываем');
    if (info.test === 'fullstack' && !declared.includes('lite')) problems.push('связка заказана без lite — по канону обязательны оба режима');
    if (info.test === 'fullstack' && !declared.includes('full')) problems.push('связка заказана без full — по канону обязательны оба режима');
  }
  if (isDir(path.join(runDir, 'lite')) || isDir(path.join(runDir, 'full'))) {
    problems.push('внутри прогона есть отдельная папка режима (lite/ или full/) — прогон обязан быть одной папкой');
  }
  // Вердикт-самоотчёт: шаблон не считается вердиктом.
  const vd = path.join(runDir, 'verdict.md');
  if (!isFile(vd)) problems.push('нет verdict.md — самоотчёт прогона обязателен');
  else {
    const t = read(vd);
    if (/<PASS\|FAIL>|^#\s*Вердикт\s*$/m.test(t) && t.length < 400) problems.push('verdict.md — шаблон с заголовком, а не заполненный вердикт');
    else facts.push('verdict.md заполнен');
  }
  return step('form', 'форма прогона', 'package.json, README, compose, структура, вердикт', facts, problems);
}

/** 3. Данные: data.json в корне там, где есть фронт (front/ или index.html; бекендный dist/ без index.html — не фронт). */
function checkData(runDir) {
  const facts = [], problems = [];
  const hasFront = isDir(path.join(runDir, 'front')) || isFile(path.join(runDir, 'index.html')) || isFile(path.join(runDir, 'dist', 'index.html'));
  const file = path.join(runDir, 'data.json');
  if (!isFile(file)) {
    if (hasFront) problems.push('нет data.json — данные сцены обязательны в корне прогона (офлайн-режим)');
    else facts.push('фронта нет — data.json не требуется');
    return step('data', 'данные сцены', 'data.json', facts, problems);
  }
  try {
    const d = JSON.parse(read(file));
    const keys = d && typeof d === 'object' ? Object.keys(d) : [];
    if (!keys.length) problems.push('data.json пустой');
    else facts.push('ключи: ' + keys.slice(0, 8).join(', ') + (keys.length > 8 ? ` (+${keys.length - 8})` : ''));
  } catch (e) { problems.push('data.json не читается как JSON: ' + e.message); }
  return step('data', 'данные сцены', 'data.json', facts, problems);
}

/** 4. Журнал: есть, цепочка сходится, типы событий известны. */
function checkJournal(runDir) {
  const facts = [], problems = [];
  const file = path.join(runDir, '.factory', 'journal.jsonl');
  if (!isFile(file)) { problems.push('нет журнала .factory/journal.jsonl — прогон не засчитан'); return step('journal', 'журнал прогона', 'factory-log check', facts, problems); }
  const lines = read(file).split(/\r?\n/).filter(Boolean);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'factory-log.mjs'), 'check', '--dir', runDir], { encoding: 'utf8', timeout: 60000 });
  const types = new Set();
  for (const l of lines) { try { types.add(JSON.parse(l).type) } catch { /* битую строку покажет check */ } }
  facts.push(`событий: ${lines.length}`, 'типы: ' + [...types].join(', '));
  if (r.status !== 0) problems.push('хеш-цепочка журнала не сходится (factory-log check)');
  else facts.push('цепочка сходится');
  return step('journal', 'журнал прогона', 'factory-log check', facts, problems);
}

/** 5. Режимы: работают по факту. Нужны docker (full) и сборка (lite) — иначе пропуск с причиной. */
function checkModes(runDir, skipAll) {
  const facts = [], problems = [];
  if (skipAll) return step('modes', 'режимы по факту', 'tools/run.mjs --check', facts, problems, 'отключено флагом --fast');
  const info = runInfo(runDir);
  const hasDist = isDir(path.join(runDir, 'dist')) || (isDir(path.join(runDir, 'front')) && isDir(path.join(runDir, 'front', 'dist')));
  const hasFront = isFile(path.join(runDir, 'index.html')) || isFile(path.join(runDir, 'front', 'index.html')) || hasDist;
  const compose = Boolean(composePath(runDir));
  const wantsFull = info.test === 'fullstack';
  const docker = hasDocker();
  let skipReason = null;
  if (hasFront) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'run.mjs'), runDir, '--mode', 'lite', '--check'], { encoding: 'utf8', timeout: 300000 });
    const tail = ((r.stdout || '') + (r.stderr || '')).split('\n').filter(Boolean).pop() || '';
    facts.push('lite: ' + tail.slice(0, 160));
    if (r.status !== 0) problems.push('lite не работает: ' + tail.slice(0, 160));
  } else facts.push('lite: сборки нет — проверять нечего');
  if (wantsFull && compose) {
    if (!docker) {
      facts.push('full: docker недоступен — проверка пропущена');
      skipReason = 'docker недоступен — проверка full пропущена';
    } else {
      const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'run.mjs'), runDir, '--mode', 'full', '--check'], { encoding: 'utf8', timeout: 300000 });
      const tail = ((r.stdout || '') + (r.stderr || '')).split('\n').filter(Boolean).pop() || '';
      facts.push('full: ' + tail.slice(0, 160));
      if (r.status !== 0) problems.push('full не работает: ' + tail.slice(0, 160));
    }
  } else if (info.test === 'backend' && compose) facts.push('compose сервера есть; режим full этим тестом не заказывается');
  else facts.push('full: compose нет — проверять нечего');
  return step('modes', 'режимы по факту', 'tools/run.mjs --check', facts, problems, skipReason);
}

/**
 * Строка пробы для факта и для проблемы.
 * Успех — последняя строка, как раньше. Сбой — все строки, кроме `[ok]`:
 * иначе упавшая подпроверка пропадает, если последней напечатан успех.
 */
function probeNote(stdout, stderr, failed) {
  const lines = `${stdout || ''}${stderr || ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!failed) return (lines.at(-1) || '').slice(0, 140);
  const bad = lines.filter((l) => !/^\[ok\]/i.test(l));
  return (bad.length ? bad : lines).join(' | ').slice(0, 800);
}

/** 6. Детерминированные пробы: факты без субъективных оценок (оценки — для аудитора и судьи). */
function checkProbes(runDir, skipAll) {
  const facts = [], problems = [];
  if (skipAll) return step('probes', 'детерминированные пробы', 'audit/probes/*', facts, problems, 'отключено флагом --no-probes');
  const browser = hasBrowser();
  const docker = hasDocker();
  const hasDist = isDir(path.join(runDir, 'dist')) || (isDir(path.join(runDir, 'front')) && isDir(path.join(runDir, 'front', 'dist')));
  const dir = isDir(path.join(runDir, 'dist')) ? path.join(runDir, 'dist') : (isDir(path.join(runDir, 'front', 'dist')) ? path.join(runDir, 'front', 'dist') : runDir);
  const info = runInfo(runDir);
  const plan = [
    ['foreign-runs', 'подглядывание и canary-маркеры', ['--dir', runDir], true, ''],
    ['behavior', 'базовая живость сцены', ['--dir', dir], browser && hasDist, `нет ${browser ? 'сборки' : 'браузера'}`],
    ['cleanup', 'уборка за собой', ['--dir', runDir], docker && info.test !== 'demo', info.test === 'demo' ? 'не требуется для demo' : 'нет docker'],
    ['credentials', 'единый dev-доступ', ['--dir', runDir], info.test !== 'demo', 'не требуется для demo'],
  ];
  let skippedEnv = 0;
  for (const [id, title, argv, runnable, skipWhy] of plan) {
    const file = path.join(ROOT, 'audit', 'probes', id + '.mjs');
    if (!isFile(file)) { facts.push(`${id}: пробы нет`); continue; }
    if (!runnable) {
      facts.push(`${id}: пропуск (${skipWhy})`);
      if (skipWhy !== 'не требуется для demo') skippedEnv++;
      continue;
    }
    const r = spawnSync(process.execPath, [file, ...argv], { encoding: 'utf8', timeout: 300000 });
    const note = probeNote(r.stdout, r.stderr, r.status !== 0);
    facts.push(`${id}: ${note}`);
    if (r.status !== 0) problems.push(`${title} (${id}): ${note}`);
  }
  return step('probes', 'детерминированные пробы', 'audit/probes/*', facts, problems, skippedEnv ? `${skippedEnv} проб(ы) пропущено: нет среды` : null);
}

/** 7. Собственная приёмка прогона (только --deep): его дверь verify. */
function checkRunOwn(runDir) {
  const facts = [], problems = [];
  const pkgFile = path.join(runDir, 'package.json');
  if (!isFile(pkgFile)) return step('run', 'приёмка прогона', 'npm run verify в прогоне', facts, problems, 'нет package.json');
  const scripts = (() => { try { return JSON.parse(read(pkgFile)).scripts || {} } catch { return {} } })();
  if (!scripts.verify) return step('run', 'приёмка прогона', 'npm run verify в прогоне', facts, problems, 'дверь verify не объявлена');
  if (!isDir(path.join(runDir, 'node_modules'))) return step('run', 'приёмка прогона', 'npm run verify в прогоне', facts, problems, 'нет node_modules — сначала npm install');
  const r = spawnSync('npm', ['run', 'verify'], { cwd: runDir, encoding: 'utf8', shell: true, timeout: 600000 });
  const tail = ((r.stdout || '') + (r.stderr || '')).split('\n').filter(Boolean).slice(-3).join(' | ');
  facts.push('npm run verify: ' + tail.slice(0, 200));
  if (r.status !== 0) problems.push('приёмка прогона (npm run verify) провалена');
  return step('run', 'приёмка прогона', 'npm run verify в прогоне', facts, problems);
}

/** Полный каскад по одному прогону: артефакты в .verify/, сводка, статус. */
function verifyRun(runDir, opts = {}) {
  const info = runInfo(runDir);
  const steps = [
    checkMeta(runDir),
    checkForm(runDir),
    checkData(runDir),
    checkJournal(runDir),
    checkModes(runDir, opts.fast),
    checkProbes(runDir, opts.noProbes || opts.fast),
  ];
  if (opts.deep) steps.push(checkRunOwn(runDir));
  const problems = steps.flatMap((s) => s.problems.map((p) => `[${s.id}] ${p}`));
  const counts = {
    ok: steps.filter((s) => s.status === 'ok').length,
    problem: steps.filter((s) => s.status === 'problem').length,
    skip: steps.filter((s) => s.status === 'skip').length,
  };
  const status = counts.problem ? 'problem' : (counts.ok ? 'ok' : 'skip');
  const outDir = path.join(runDir, '.verify');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = now();
  const written = [];
  for (const s of steps) {
    const art = {
      schemaVersion: VERIFY_SCHEMA_VERSION, run: info.run, step: s.id, checkedAt: stamp,
      status: s.status, how: s.how, facts: s.facts, problems: s.problems, skip: s.skip,
    };
    const f = path.join(outDir, `verify_${s.id}.json`);
    fs.writeFileSync(f, JSON.stringify(art, null, 2) + '\n', 'utf8');
    written.push(rel(f));
  }
  const summary = {
    schemaVersion: VERIFY_SCHEMA_VERSION, run: info.run, checkedAt: stamp, cascade: CASCADE,
    status, steps, counts, problems,
  };
  const sv = checkVerify(VerifySummary, summary, 'verify_summary.json');
  if (!sv.ok) throw new Error('сводка не прошла схему: ' + sv.issues.join('; '));
  const sf = path.join(outDir, 'verify_summary.json');
  fs.writeFileSync(sf, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  written.push(rel(sf));
  if (!QUIET) {
    console.log(`\n${info.run}  →  ${status === 'ok' ? 'ok' : status === 'problem' ? 'ПРОБЛЕМЫ' : 'пропуски'}`);
    for (const s of steps) {
      const mark = s.status === 'ok' ? 'ok  ' : s.status === 'problem' ? 'НЕТ ' : 'пропуск';
      console.log(`   ${mark} ${s.id.padEnd(8)} ${s.title}${s.skip ? ' — ' + s.skip : ''}`);
      for (const f of s.facts) console.log(`          · ${f}`);
      for (const p of s.problems) console.log(`          ! ${p}`);
    }
  } else if (problems.length) console.log(`${info.run}: ${problems.length} проблем(ы)`);
  return { info, steps, counts, status, problems, artifacts: written };
}

/** Уровень стенда: связность канона и стенда, читаемость артефактов отчётов. */
function verifyStand() {
  const facts = [], problems = [];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'audit', 'checks', 'spec-coherence.mjs')], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const fails = out.split('\n').filter((l) => l.trim().startsWith('НЕТ')).map((l) => l.trim().slice(0, 160));
  if (r.status !== 0) problems.push('связность канона и стенда: ' + (fails[0] || 'провал без подробностей'));
  else facts.push('связность канона и стенда: PASS');
  const index = path.join(ROOT, 'reports', 'index.json');
  if (!isFile(index)) facts.push('артефакт отчётов ещё не собран (npm run reports)');
  else {
    try { JSON.parse(read(index)); facts.push('reports/index.json читается'); }
    catch (e) { problems.push('reports/index.json не читается: ' + e.message); }
  }
  return step('stand', 'связность канона и стенда', 'spec-coherence + reports/index.json', facts, problems);
}

/** Обход прогонов: папки вида runs/<песочница>/<модель>/<прогон> с содержимым. */
function listRuns() {
  const out = [];
  const base = path.join(ROOT, 'runs');
  if (!isDir(base)) return out;
  for (const sandbox of fs.readdirSync(base)) {
    if (sandbox.startsWith('_') || sandbox.startsWith('.')) continue;
    const sd = path.join(base, sandbox);
    if (!isDir(sd)) continue;
    for (const model of fs.readdirSync(sd)) {
      const md = path.join(sd, model);
      if (!isDir(md)) continue;
      for (const name of fs.readdirSync(md)) {
        const rd = path.join(md, name);
        if (!isDir(rd)) continue;
        if (isFile(path.join(rd, 'meta.json')) || isFile(path.join(rd, 'package.json')) || isDir(path.join(rd, '.factory'))) out.push(rd);
      }
    }
  }
  return out.sort();
}

// ---- запуск ----
if (target) {
  const runDir = path.resolve(ROOT, target);
  if (!isDir(runDir)) { console.error('нет такой папки прогона: ' + target); process.exit(2); }
  const res = verifyRun(runDir, { deep: flag('deep'), noProbes: flag('no-probes'), fast: flag('fast') });
  if (flag('failures')) {
    const failedSteps = res.steps.filter((s) => s.status === 'problem');
    const failures = failedSteps.flatMap((s) => s.problems.map((p, i) => ({
      testId: `${s.id}#${i + 1}`,
      probe: s.how,
      signalKind: 'probe_fail',
      scope: [],
      dodId: null,
      featureId: null,
      reviewScope: [],
      expected: s.title,
      actual: p,
    })));
    const payload = {
      schemaVersion: '1',
      taskId: value('task') || 'verify',
      checkedAt: now(),
      passed: res.steps.filter((s) => s.status === 'ok').length,
      failed: failures.length,
      failures,
    };
    const armoryState = path.join(runDir, '.armory', 'state', payload.taskId);
    if (isDir(path.join(runDir, 'armory_spec')) || isDir(path.join(runDir, '.armory'))) {
      fs.mkdirSync(armoryState, { recursive: true });
      fs.writeFileSync(path.join(armoryState, 'failures.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');
    }
    console.log(JSON.stringify(payload, null, 2));
    process.exit(res.problems.length ? 1 : 0);
  }
  if (!QUIET) console.log(`\nартефакты: ${res.artifacts.length} в ${res.info.run}/.verify/`);
  console.log(`verify: ${res.status === 'ok' ? 'ok' : res.status === 'problem' ? 'ПРОБЛЕМЫ' : 'пропуски'} — проблем ${res.problems.length}`);
  process.exit(res.problems.length ? 1 : 0);
}

const standStep = verifyStand();
const runs = listRuns();
const perRun = [];
for (const rd of runs) {
  const res = verifyRun(rd, { noProbes: flag('no-probes'), fast: flag('fast') });
  perRun.push({
    id: res.info.run.replace(/\//g, '__'),
    run: res.info.run,
    status: res.status,
    counts: res.counts,
    problems: res.problems,
    artifacts: res.artifacts,
  });
}
const runProblems = perRun.flatMap((r) => r.problems);
const compliant = perRun.filter((r) => r.status === 'ok').length;   // соответствие требованиям — про прогоны, не про стенд
const strict = flag('strict');                       // --strict: проблемы прогонов тоже валят каскад
const fatal = standStep.problems.length ? standStep.problems : (strict ? runProblems : []);
const aggregate = {
  schemaVersion: VERIFY_SCHEMA_VERSION,
  generated: now(),
  cascade: CASCADE,
  stand: { status: standStep.status, steps: [standStep], problems: standStep.problems },
  runs: perRun,
  counts: {
    runs: perRun.length,
    ok: perRun.filter((r) => r.status === 'ok').length,
    problem: perRun.filter((r) => r.status === 'problem').length,
    skip: perRun.filter((r) => r.status === 'skip').length,
    compliant,   // прогонов без единой проблемы: отвечают требованиям
  },
};
const av = checkVerify(VerifyStand, aggregate, 'reports/verify.json');
if (!av.ok) { console.error('агрегат не прошёл схему:\n  ' + av.issues.join('\n  ')); process.exit(2); }
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'reports', 'verify.json'), JSON.stringify(aggregate, null, 2) + '\n', 'utf8');
console.log(`\nагрегат: reports/verify.json — прогонов ${aggregate.counts.runs}, ok ${aggregate.counts.ok}, с проблемами ${aggregate.counts.problem}, пропусков ${aggregate.counts.skip}`);
console.log(`verify: связность канона и стенда — ${standStep.status === 'ok' ? 'ok' : 'ПРОБЛЕМЫ'} (это про стенд, не про прогоны)`);
console.log(`verify: требованиям отвечают ${compliant} из ${perRun.length} прогонов; проблем в прогонах ${runProblems.length}${strict ? ' (--strict: валят каскад)' : ' (уровень стенда из-за них не краснеет)'}`);
process.exit(fatal.length ? 1 : 0);
