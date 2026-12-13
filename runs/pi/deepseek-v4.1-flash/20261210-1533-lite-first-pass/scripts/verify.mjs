#!/usr/bin/env node
/**
 * Дверь `npm run verify`: каскад проверок прогона одной командой.
 *
 * Почему каскад, а не «поверил на слово»: готовность доказывается фактами — дверьми в package.json,
 * данными сцены, собранной статикой, целостностью журнала, работой режима lite и прокликиванием.
 * Каскад ничего не оценивает («хорошо/плохо»), он отвечает «есть/нет/совпадает/не читается» и
 * оставляет артефакты `.verify/verify_<шаг>.json` + сводку `verify_summary.json` по форме
 * `schema/verify.mjs` стенда (локальная копия формы — `scripts/schema.mjs`, чтобы работать без стенда).
 *
 * Запуск: npm run verify
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { VerifyArtifact, VerifySummary, VERIFY_SCHEMA_VERSION } from './schema.mjs';

const ROOT = process.cwd();
const VERIFY_DIR = path.join(ROOT, '.verify');
const CASCADE_VERSION = 'run-cascade/1';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

fs.mkdirSync(VERIFY_DIR, { recursive: true });

/** Путь прогона от корня стенда — так его ждут артефакты и дашборд. */
function runPathFromCwd() {
  const normalized = ROOT.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/runs/');
  return index >= 0 ? normalized.slice(index + 1) : path.basename(ROOT);
}

const RUN = runPathFromCwd();
const steps = [];

/**
 * Добавляет шаг каскада и пишет его артефакт.
 * @param {{id: string, title: string, status: 'ok'|'problem'|'skip', how?: string, facts?: string[], problems?: string[], skip?: string|null}} step
 */
function addStep(step) {
  const filled = {
    id: step.id,
    title: step.title,
    status: step.status,
    how: step.how || '',
    facts: step.facts || [],
    problems: step.problems || [],
    skip: step.skip ?? null,
  };
  steps.push(filled);
  const artifact = VerifyArtifact.parse({
    schemaVersion: VERIFY_SCHEMA_VERSION,
    run: RUN,
    step: filled.id,
    checkedAt: new Date().toISOString(),
    status: filled.status,
    how: filled.how,
    facts: filled.facts,
    problems: filled.problems,
    skip: filled.skip,
  });
  fs.writeFileSync(
    path.join(VERIFY_DIR, `verify_${filled.id}.json`),
    `${JSON.stringify(artifact, null, 2)}\n`,
    'utf8',
  );
  const mark = filled.status === 'ok' ? 'OK  ' : filled.status === 'skip' ? 'SKIP' : 'FAIL';
  console.log(`${mark} ${filled.id}: ${filled.problems[0] || filled.skip || filled.facts[0] || filled.title}`);
}

// ---------- 1. Форма: двери, README, обязательные файлы ----------

const formFacts = [];
const formProblems = [];
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
for (const door of ['build', 'lite', 'verify']) {
  if (pkg.scripts && pkg.scripts[door]) formFacts.push(`дверь npm run ${door}: есть`);
  else formProblems.push(`нет двери npm run ${door} в корневом package.json`);
}
const readme = fs.existsSync(path.join(ROOT, 'README.md'))
  ? fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  : '';
for (const door of ['npm run build', 'npm run lite', 'npm run verify']) {
  if (readme.includes(door)) formFacts.push(`README называет ${door}`);
  else formProblems.push(`README не называет ${door}`);
}
for (const required of ['data.json', 'verdict.md', 'meta.json', 'src', '.factory/journal.jsonl']) {
  if (fs.existsSync(path.join(ROOT, required))) formFacts.push(`${required}: есть`);
  else formProblems.push(`${required}: отсутствует`);
}
addStep({
  id: 'form',
  title: 'Форма прогона: двери, README, обязательные файлы',
  status: formProblems.length ? 'problem' : 'ok',
  how: 'package.json + README.md + список файлов',
  facts: formFacts,
  problems: formProblems,
});

// ---------- 2. Данные сцены ----------

const dataProblems = [];
const dataFacts = [];
let sceneData = null;
try {
  sceneData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
  const expected = {
    nodes: 8,
    presets: 4,
    topologies: 14,
    accents: 7,
    channels: 2,
  };
  for (const [key, count] of Object.entries(expected)) {
    const actual = Array.isArray(sceneData[key]) ? sceneData[key].length : 0;
    if (actual === count) dataFacts.push(`${key}: ${actual}`);
    else dataProblems.push(`${key}: ожидалось ${count}, найдено ${actual}`);
  }
  if (sceneData.logMessages?.length >= 12) dataFacts.push(`logMessages: ${sceneData.logMessages.length}`);
  else dataProblems.push('logMessages: меньше 12');
  const scene = sceneData.scene || {};
  if (scene.particleCount === 150 && scene.particleMin === 60 && scene.particleMax === 400) {
    dataFacts.push('частицы: default 150, диапазон 60…400');
  } else {
    dataProblems.push('частицы: ожидалось 150 по умолчанию и диапазон 60…400');
  }
} catch (error) {
  dataProblems.push(`data.json не читается: ${String(error)}`);
}
const dataDir = path.join(ROOT, 'src', 'data');
const dataFiles = fs.existsSync(dataDir)
  ? fs.readdirSync(dataDir).filter((file) => file.endsWith('.json'))
  : [];
if (dataFiles.length >= 4) dataFacts.push(`JSON в src/data: ${dataFiles.length}`);
else dataProblems.push(`JSON в src/data: ${dataFiles.length} (нужно ≥4)`);
addStep({
  id: 'data',
  title: 'Данные сцены: состав и отделение от кода',
  status: dataProblems.length ? 'problem' : 'ok',
  how: 'data.json + src/data/*.json',
  facts: dataFacts,
  problems: dataProblems,
});

// ---------- 3. Сборка ----------

// shell: true нужен на Windows: npm — это .cmd-шим, spawnSync без оболочки даёт exit null.
const build = spawnSync(NPM, ['run', 'build'], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 900_000,
  shell: process.platform === 'win32',
});
const buildOutput = `${build.stdout || ''}${build.stderr || ''}`.trim();
const buildTail = buildOutput.split('\n').filter(Boolean).slice(-3);
const buildOk = build.status === 0;
addStep({
  id: 'build',
  title: 'Сборка npm run build',
  status: buildOk ? 'ok' : 'problem',
  how: 'npm run build',
  facts: buildOk ? [`exit ${build.status}`, ...buildTail] : [],
  problems: buildOk
    ? []
    : [`exit ${build.status}${build.error ? ` (${build.error.message})` : ''}`, ...buildTail],
});

// ---------- 4. Журнал: цепочка хешей и движение задач ----------

const journalProblems = [];
const journalFacts = [];
const canon = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canon(value[key])}`).join(',')}}`;
};
try {
  const lines = fs
    .readFileSync(path.join(ROOT, '.factory', 'journal.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean);
  let previous = 'genesis';
  let expectedSeq = 1;
  const types = {};
  for (const [index, line] of lines.entries()) {
    const event = JSON.parse(line);
    if (event.seq !== expectedSeq) journalProblems.push(`seq ${event.seq} вместо ${expectedSeq}`);
    if (event.prev !== previous) journalProblems.push(`prev на строке ${index + 1} не сходится`);
    const hash = createHash('sha256')
      .update(canon({ seq: event.seq, ts: event.ts, type: event.type, actor: event.actor, data: event.data, prev: event.prev }))
      .digest('hex');
    if (hash !== event.hash) journalProblems.push(`хеш на строке ${index + 1} не сходится`);
    previous = event.hash;
    expectedSeq += 1;
    types[event.type] = (types[event.type] || 0) + 1;
  }
  journalFacts.push(`событий: ${lines.length}`, `типы: ${Object.keys(types).sort().join(', ')}`);
  if (!types['run.start']) journalProblems.push('нет run.start');
  if (!types['plan.cut']) journalProblems.push('нет plan.cut');
  if (!types['run.end']) journalProblems.push('нет run.end');
} catch (error) {
  journalProblems.push(`журнал не читается: ${String(error)}`);
}
addStep({
  id: 'journal',
  title: 'Журнал прогона: цепочка хешей и нарезка',
  status: journalProblems.length ? 'problem' : 'ok',
  how: '.factory/journal.jsonl',
  facts: journalFacts,
  problems: journalProblems,
});

// ---------- 5. Режим lite: статика + data.json ----------

const liteFacts = [];
const liteProblems = [];
const indexHtmlPath = path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(indexHtmlPath)) {
  liteProblems.push('нет dist/index.html после сборки');
} else {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const relative = /(?:src|href)="\.\/assets\//.test(html);
  const absolute = /(?:src|href)="\/assets\//.test(html);
  if (relative && !absolute) liteFacts.push('ассеты подключены относительно (./assets/)');
  else liteProblems.push('ассеты подключены от корня или не найдены');

  // Реальная раздача, как на Pages: поднимаем дверь lite и дергаем её по HTTP.
  const port = 5199;
  const child = spawn(process.execPath, ['scripts/serve.mjs', '--port', String(port)], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const waitForServer = async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const response = await fetch(`${base}/`);
        if (response.ok) return true;
      } catch {
        // сервер ещё поднимается
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return false;
  };
  try {
    const up = await waitForServer();
    if (!up) {
      liteProblems.push('дверь lite не поднялась на 127.0.0.1:' + port);
    } else {
      const pageResponse = await fetch(`${base}/`);
      liteFacts.push(`GET / -> ${pageResponse.status}`);
      const assets = [...html.matchAll(/\.\/assets\/([^"']+)/g)].map((match) => match[1]);
      let bad = 0;
      for (const asset of assets) {
        const response = await fetch(`${base}/assets/${asset}`);
        if (!response.ok) {
          bad += 1;
          liteProblems.push(`GET /assets/${asset} -> ${response.status}`);
        }
      }
      if (!assets.length) liteProblems.push('в index.html нет ссылок на ассеты');
      if (assets.length && !bad) liteFacts.push(`ассеты отдаются: ${assets.length}/${assets.length}`);
      const dataResponse = await fetch(`${base}/data.json`);
      if (dataResponse.ok) liteFacts.push(`GET /data.json -> ${dataResponse.status}`);
      else liteProblems.push(`GET /data.json -> ${dataResponse.status}`);
    }
  } finally {
    child.kill('SIGKILL');
  }
}
addStep({
  id: 'modes',
  title: 'Режим lite: раздача статики и data.json',
  status: liteProblems.length ? 'problem' : 'ok',
  how: 'npm run lite (scripts/serve.mjs) + HTTP-проверки',
  facts: liteFacts,
  problems: liteProblems,
});

// ---------- 6. Приёмка прокликиванием ----------

if (!fs.existsSync(CHROME)) {
  addStep({
    id: 'accept',
    title: 'Приёмка прокликиванием',
    status: 'skip',
    how: 'scripts/accept.mjs',
    skip: `нет браузера по пути ${CHROME} — среда без Chromium`,
  });
} else {
  const accept = spawnSync(process.execPath, ['scripts/accept.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 900_000,
  });
  const reportPath = path.join(ROOT, 'acceptance', 'report.json');
  const facts = [];
  const problems = [];
  if (fs.existsSync(reportPath)) {
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    facts.push(`проверок ${report.total}, пройдено ${report.passed}, провалов ${report.failed}`);
    facts.push(`кадров в acceptance/: ${report.screenshots.length}`);
    for (const item of report.checks.filter((entry) => !entry.ok)) {
      problems.push(`${item.name}: ${item.detail}`);
    }
  } else {
    problems.push('нет acceptance/report.json');
  }
  addStep({
    id: 'accept',
    title: 'Приёмка прокликиванием (Playwright)',
    status: accept.status === 0 && problems.length === 0 ? 'ok' : 'problem',
    how: 'node scripts/accept.mjs',
    facts,
    problems: accept.status === 0 ? problems : problems.concat([`exit ${accept.status}`]),
  });
}

// ---------- 7. Мета прогона ----------

const metaProblems = [];
const metaFacts = [];
try {
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta.json'), 'utf8'));
  for (const field of ['author', 'driver', 'model', 'provider', 'modes', 'skills']) {
    if (meta[field] === undefined || meta[field] === null) metaProblems.push(`meta.json: нет поля ${field}`);
    else metaFacts.push(`${field}: ${Array.isArray(meta[field]) ? JSON.stringify(meta[field]) : meta[field]}`);
  }
  if (Array.isArray(meta.modes) && meta.modes.length === 0) metaProblems.push('meta.json: modes пуст');
} catch (error) {
  metaProblems.push(`meta.json не читается: ${String(error)}`);
}
addStep({
  id: 'meta',
  title: 'Мета прогона',
  status: metaProblems.length ? 'problem' : 'ok',
  how: 'meta.json',
  facts: metaFacts,
  problems: metaProblems,
});

// ---------- Сводка ----------

const counts = {
  ok: steps.filter((step) => step.status === 'ok').length,
  problem: steps.filter((step) => step.status === 'problem').length,
  skip: steps.filter((step) => step.status === 'skip').length,
};
const summary = VerifySummary.parse({
  schemaVersion: VERIFY_SCHEMA_VERSION,
  run: RUN,
  checkedAt: new Date().toISOString(),
  cascade: CASCADE_VERSION,
  status: counts.problem ? 'problem' : 'ok',
  steps,
  counts,
  problems: steps.flatMap((step) => step.problems),
});
fs.writeFileSync(path.join(VERIFY_DIR, 'verify_summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

console.log(`\nverify: ${counts.ok} ok, ${counts.problem} problem, ${counts.skip} skip — ${summary.status}`);
console.log(`артефакты: .verify/verify_*.json, .verify/verify_summary.json`);
process.exit(counts.problem ? 1 : 0);
