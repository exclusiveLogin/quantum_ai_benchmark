#!/usr/bin/env node
/**
 * @fileoverview Изолированный стенд испытаний движка Armory на учебном домене `fixtures/armory-hello`.
 *
 * Прогоняет все сценарии из `fixtures/armory-hello/dataset.json`, сценарий прогрева
 * `warm-investigate-hitl` (вопросы/ответы и подробный slice plan до hot) и проверку
 * git-подпапки (`--show-prefix` / `--relative`). Вся работа идёт во временных каталогах
 * с гарантированной уборкой в `finally`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { writeFeature } from './armory-core.mjs';
import { computeDelta, markIndexedAtHead, refreshIndex } from './armory-index.mjs';
import { gitTouched } from './armory-drift.mjs';
import { dirtyPaths } from './armory-honesty.mjs';
import { restoreSnapshot, readSnapshot } from './armory-protect.mjs';
import { listProjectFiles } from './armory-overrides.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = path.join(ROOT, 'fixtures', 'armory-hello');
const DATASET_FILE = path.join(FIXTURE_DIR, 'dataset.json');
const ARMORY = path.join(ROOT, 'tools', 'armory.mjs');

/** Сессия харнесса, в котором запущены испытания, не должна протекать в их временные скоупы. */
const CLEAN_ENV = {
  ARMORY_SCOPE: '', ARMORY_ROOT: '', ARMORY_SESSION_ID: '', CURSOR_SESSION_ID: '', CURSOR_CONVERSATION_ID: '',
};

function runArmory(argv, { cwd, env = {} } = {}) {
  return spawnSync(process.execPath, [ARMORY, ...argv], {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...CLEAN_ENV, ...env },
  });
}

function runHook(event, payload, { cwd, env = {} } = {}) {
  return spawnSync(process.execPath, [path.join(ROOT, 'tools', 'armory-hook.mjs'), event, '--harness', 'cursor'], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...CLEAN_ENV, ...env },
  });
}

function runGit(cwd, argv) {
  return spawnSync('git', ['-C', cwd, ...argv], { encoding: 'utf8', timeout: 60000 });
}

/**
 * Код домена до живого прогона: модуль печатает слово при запуске. Живой прогон
 * (`fixtures/armory-hello/LIVE-RUN.md`) меняет `src/` фикстуры, а холодные сценарии
 * проверяют движок на исходном домене, поэтому код берётся отсюда, а не из фикстуры.
 */
const SEED_SRC = {
  'src/hello.mjs': "/** Учебный модуль. Печатает одно слово. */\nexport function hello() {\n  return 'hello';\n}\n\nconsole.log(hello());\n",
};

/**
 * Копирует фикстуру по списку git: локальный мусор (`.armory/`, незакоммиченные цели процесса)
 * в испытания не попадает.
 *
 * Холодная копия (`cold`) — домен до скоупа и до живого прогона: из фикстуры только
 * описание домена (`canon.md`, `dataset.json`, `armory_spec/.gitkeep`), код — из `SEED_SRC`.
 * Тёплая — закоммиченный скоуп целиком.
 *
 * @param {string} dest
 * @param {{ cold?: boolean }} [opts]
 */
function copyFixture(dest, { cold = true } = {}) {
  // Источник — HEAD, а не рабочая копия: живой прогон в фикстуре не должен менять trials.
  const ls = spawnSync('git', ['-C', FIXTURE_DIR, 'ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', '.'], { encoding: 'utf8' });
  assert.equal(ls.status, 0, ls.stderr);
  const coldKeep = new Set(['canon.md', 'dataset.json', 'armory_spec/.gitkeep']);
  const files = ls.stdout.split('\0').filter(Boolean).filter((rel) => !cold || coldKeep.has(rel));
  for (const rel of files) {
    const blob = spawnSync('git', ['-C', FIXTURE_DIR, 'show', `HEAD:./${rel}`], { maxBuffer: 64 * 1024 * 1024 });
    assert.equal(blob.status, 0, String(blob.stderr));
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), blob.stdout);
  }
  if (!cold) return;
  for (const [rel, text] of Object.entries(SEED_SRC)) {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), text, 'utf8');
  }
}

function makeHelloRepo(prefix = 'armory-hello-trial-', { cold = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  copyFixture(tmp, { cold });
  const init = runGit(tmp, ['init']);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(runGit(tmp, ['config', 'user.name', 'Armory Trial']).status, 0);
  assert.equal(runGit(tmp, ['config', 'user.email', 'trial@example.com']).status, 0);
  assert.equal(runGit(tmp, ['add', '-A']).status, 0);
  assert.equal(runGit(tmp, ['commit', '-m', 'base hello']).status, 0);
  return tmp;
}

function writeHelloProbe(repo, taskId, fileName, expectedWord) {
  const probeRel = `armory_spec/tasks/${taskId}/probes/${fileName}`;
  const probeAbs = path.join(repo, probeRel);
  fs.mkdirSync(path.dirname(probeAbs), { recursive: true });
  fs.writeFileSync(probeAbs, [
    "import { spawnSync } from 'node:child_process';",
    "import fs from 'node:fs';",
    "const src = fs.readFileSync('src/hello.mjs', 'utf8');",
    "if (!src.includes('hello')) { console.error('FAIL: missing hello symbol'); process.exit(1); }",
    "const out = spawnSync(process.execPath, ['src/hello.mjs'], { encoding: 'utf8' });",
    `if (out.status !== 0 || out.stdout.trim() !== '${expectedWord}') {`,
    `  console.error('FAIL: expected ${expectedWord}, got ' + JSON.stringify(out.stdout.trim()));`,
    '  process.exit(1);',
    '}',
    'process.exit(0);',
    '',
  ].join('\n'), 'utf8');
  return probeRel;
}

function commitAll(repo, msg) {
  assert.equal(runGit(repo, ['add', '-A']).status, 0);
  const res = runGit(repo, ['commit', '-m', msg]);
  assert.equal(res.status, 0, res.stderr + res.stdout);
}

const dataset = JSON.parse(fs.readFileSync(DATASET_FILE, 'utf8'));
const results = [];

function pass(id, detail) {
  results.push({ id, detail });
  console.log(`PASS ${id}: ${detail}`);
}

// 1-2. discover-full & discover-delta + проверка git-подпапки
{
  const repo = makeHelloRepo('armory-hello-disc-');
  try {
    assert.equal(runArmory(['init'], { cwd: repo }).status, 0);
    const cfgPath = path.join(repo, 'armory_spec', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.docs = { include: ['canon.md', 'doc/**/*.md'], exclude: [] };
    fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
    const disc1 = runArmory(['discover'], { cwd: repo });
    assert.equal(disc1.status, 0, disc1.stderr + disc1.stdout);
    assert.match(disc1.stdout, /voids_orphan_files\(\d+\):.*src\/hello\.mjs/, 'src/hello.mjs должен быть виден как orphan в ландшафте домена');
    assert.match(disc1.stdout, /docs\(1\): DOC:canon\.md/, 'canon.md должен быть виден как DOC:-узел домена');
    assert.doesNotMatch(disc1.stdout, /spec\/PROMPT\.md|tools\/armory\.mjs/, 'файлы QNC не должны попадать в домен');
    pass('discover-full', 'src/hello.mjs и DOC:canon.md в ландшафте домена, QNC вне карты');

    commitAll(repo, 'after initial discover');
    markIndexedAtHead(repo);
    fs.appendFileSync(path.join(repo, 'src', 'hello.mjs'), '\n// edit delta\n', 'utf8');
    const delta = computeDelta(repo);
    assert.equal(delta.ok, true);
    assert.deepEqual(delta.entries.map((e) => e.path), ['src/hello.mjs']);
    const disc2 = runArmory(['discover'], { cwd: repo });
    assert.equal(disc2.status, 0, disc2.stderr + disc2.stdout);
    pass('discover-delta', `дельта содержит только src/hello.mjs (${delta.entries.map((e) => `${e.type}:${e.path}`).join(', ')})`);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// Проверка подпапки внутри родительского git-репозитория (--show-prefix / --relative)
{
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-hello-sub-'));
  try {
    const sub = path.join(parent, 'fixtures', 'armory-hello');
    fs.mkdirSync(sub, { recursive: true });
    copyFixture(sub);
    fs.writeFileSync(path.join(parent, 'outside.txt'), 'root\n', 'utf8');
    assert.equal(runGit(parent, ['init']).status, 0);
    assert.equal(runGit(parent, ['config', 'user.name', 'Armory Trial']).status, 0);
    assert.equal(runGit(parent, ['config', 'user.email', 'trial@example.com']).status, 0);
    assert.equal(runGit(parent, ['add', '-A']).status, 0);
    assert.equal(runGit(parent, ['commit', '-m', 'mono base']).status, 0);

    refreshIndex(sub);
    fs.appendFileSync(path.join(parent, 'outside.txt'), 'dirty outside\n', 'utf8');
    fs.appendFileSync(path.join(sub, 'src', 'hello.mjs'), '\n// sub dirty\n', 'utf8');

    assert.deepEqual(dirtyPaths(sub), ['src/hello.mjs']);
    assert.deepEqual(gitTouched(sub, null), ['src/hello.mjs']);
    const delta = computeDelta(sub);
    assert.deepEqual(delta.entries.map((e) => e.path), ['src/hello.mjs']);
    pass('git-subdir-prefix', 'поддиректория видит только src/hello.mjs и игнорирует outside.txt');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

// 3-4. task-lifecycle & gate-dirty
{
  const repo = makeHelloRepo('armory-hello-life-');
  try {
    assert.equal(runArmory(['init'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'start', '--role', 'coordinator', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['feature', 'add', '--id', 'F-hello', '--title', 'Печать hello', '--file', 'src/hello.mjs', '--doc', 'canon.md'], { cwd: repo }).status, 0);
    commitAll(repo, 'init feature F-hello');

    assert.equal(runArmory(['new', 'T-LIFE', '--title', 'Проверить печать hello', '--scope', 'src/hello.mjs', '--feature', 'F-hello', '--session', 's-life'], { cwd: repo }).status, 0);
    const probeRel = writeHelloProbe(repo, 'T-LIFE', 'hello.mjs', 'hello');
    assert.equal(runArmory(['propose', '--task', 'T-LIFE', '--dod', `DOD-H1|F-hello|Модуль печатает ровно hello|full|src/hello.mjs|${probeRel}`, '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', '--task', 'T-LIFE', '--slice', 'S1|Проверить hello|src/hello.mjs|DOD-H1|parallel|'], { cwd: repo }).status, 0);
    assert.equal(runArmory([
      'slice', 'plan', '--task', 'T-LIFE', '--slice', 'S1',
      '--goal', 'Проверить контракт вывода hello и прогнать диффузию',
      '--anchor', 'src/hello.mjs#hello',
      '--contract', 'console.log(hello()) выводит ровно hello',
      '--step', `src/hello.mjs|Подтвердить вывод hello без посторонних символов|node ${probeRel}`,
      '--session', 's-life',
    ], { cwd: repo }).status, 0);

    const warmDrift = runArmory(['coherence', '--task', 'T-LIFE', '--phase', 'warm'], { cwd: repo });
    assert.equal(warmDrift.status, 0, warmDrift.stderr + warmDrift.stdout);
    assert.match(warmDrift.stdout, /T-LIFE.*overlay|probe.*expected/);
    assert.doesNotMatch(warmDrift.stdout, /F-hello code src\/hello\.mjs/);

    // gate-dirty: грязный hello.mjs должен останавливать ready именно гейтом git status
    fs.appendFileSync(path.join(repo, 'src', 'hello.mjs'), '\n// dirty\n', 'utf8');
    const dirtyReady = runArmory(['ready', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo });
    assert.notEqual(dirtyReady.status, 0);
    assert.match(dirtyReady.stderr, /src\/hello\.mjs/);
    assert.match(dirtyReady.stderr, /дельта задачи смешается/);
    const metaDirty = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-LIFE', 'meta.json'), 'utf8'));
    assert.equal(metaDirty.readiness, 'warm');
    pass('gate-dirty', 'ready остановлен гейтом git status с указанием src/hello.mjs');

    // Убираем грязь, фиксируем точку и завершаем task-lifecycle до archive
    assert.equal(runGit(repo, ['checkout', '--', 'src/hello.mjs']).status, 0);
    commitAll(repo, 'warm overlay T-LIFE');
    assert.equal(runArmory(['ready', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'role', '--to', 'dev', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'status', '--task', 'T-LIFE', '--slice', 'S1', '--status', 'doing', '--session', 's-life'], { cwd: repo }).status, 0);
    // Правка задачи остаётся незакоммиченной до archive и уходит в гит уже после него.
    fs.appendFileSync(path.join(repo, 'src', 'hello.mjs'), '// T-LIFE\n', 'utf8');
    assert.equal(runArmory(['run', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo }).status, 0);
    const implDrift = runArmory(['coherence', '--task', 'T-LIFE', '--phase', 'implement'], { cwd: repo });
    assert.doesNotMatch(implDrift.stdout, /overlay armory_spec\/tasks\/T-LIFE\/\S+ git=yes seal=\w+ outside/, 'overlay своей задачи на implement пишет движок: это expected');
    assert.equal(runArmory(['slice', 'status', '--task', 'T-LIFE', '--slice', 'S1', '--status', 'review', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'role', '--to', 'diffuser', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['diffuse', '--task', 'T-LIFE', '--confirm-review', '--session', 's-life'], { cwd: repo }).status, 0);
    const disc = runArmory(['discover'], { cwd: repo });
    assert.equal(disc.status, 0, disc.stderr + disc.stdout);
    assert.equal(runArmory(['archive', '--task', 'T-LIFE', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.ok(fs.existsSync(path.join(repo, 'armory_spec', 'goals', 'T-LIFE.md')));
    const featAfter = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-hello.json'), 'utf8'));
    assert.deepEqual(featAfter.codeRefs.map((c) => c.file), ['src/hello.mjs'], 'archive вешает на фичу только дельту скоупа задачи');
    assert.ok(featAfter.dodIds.includes('DOD-H1'), 'archive дописывает DoD в dodIds фичи');
    const sealed = fs.readFileSync(path.join(repo, 'armory_spec', 'graph', 'sources.jsonl'), 'utf8');
    assert.doesNotMatch(sealed, /"path":"(armory_spec|\.factory)\//, 'печать источников после archive не включает служебные файлы');
    commitAll(repo, 'T-LIFE archived');

    // Следующая задача другой фичи покрывает hello.mjs скоупом, но не меняет его.
    assert.equal(runArmory(['feature', 'add', '--id', 'F-next', '--title', 'Вторая точка входа', '--file', 'src/next.mjs'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['new', 'T-NEXT', '--title', 'Вторая точка входа', '--scope', 'src/hello.mjs,src/next.mjs', '--feature', 'F-next', '--session', 's-life'], { cwd: repo }).status, 0);
    const probeNext = writeHelloProbe(repo, 'T-NEXT', 'next.mjs', 'hello');
    assert.equal(runArmory(['propose', '--task', 'T-NEXT', '--dod', `DOD-N1|F-next|hello не сломан|full|src/next.mjs|${probeNext}`, '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', '--task', 'T-NEXT', '--slice', 'S1|Вторая точка|src/next.mjs|DOD-N1|parallel|'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'plan', '--task', 'T-NEXT', '--slice', 'S1', '--goal', 'Добавить src/next.mjs', '--anchor', 'canon.md', '--step', `src/next.mjs|Создать файл|node ${probeNext}`, '--session', 's-life'], { cwd: repo }).status, 0);
    commitAll(repo, 'T-NEXT warm');
    assert.equal(runArmory(['ready', '--task', 'T-NEXT', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'role', '--to', 'dev', '--task', 'T-NEXT', '--session', 's-life'], { cwd: repo }).status, 0);
    fs.writeFileSync(path.join(repo, 'src', 'next.mjs'), "console.log('next');\n", 'utf8');
    assert.equal(runArmory(['run', '--task', 'T-NEXT', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'status', '--task', 'T-NEXT', '--slice', 'S1', '--status', 'review', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'role', '--to', 'diffuser', '--task', 'T-NEXT', '--session', 's-life'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['diffuse', '--task', 'T-NEXT', '--confirm-review', '--session', 's-life'], { cwd: repo }).status, 0);
    const metaNext = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-NEXT', 'meta.json'), 'utf8'));
    assert.deepEqual(metaNext.scope, ['src/hello.mjs', 'src/next.mjs'], 'new --scope a,b делит список по запятой');
    const { indexedAt } = JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'cache', 'index', 'state.json'), 'utf8'));
    assert.match(runGit(repo, ['diff', '--name-only', indexedAt, 'HEAD']).stdout, /^src\/hello\.mjs$/m, 'предусловие: правка T-LIFE в git-дельте T-NEXT');
    assert.equal(runArmory(['archive', '--task', 'T-NEXT', '--session', 's-life'], { cwd: repo }).status, 0);
    const featNext = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-next.json'), 'utf8'));
    assert.deepEqual(featNext.codeRefs.map((c) => c.file), ['src/next.mjs'], 'неизменённый с прошлого снимка файл скоупа не уходит к чужой фиче');
    pass('task-lifecycle', 'warm -> ready -> run -> diffuse -> archive пройден; overlay на warm и implement expected, фича без служебной дельты и без чужих неизменённых файлов');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// 5, 9, 10. gate-canon, mutate-in-scope, shadow-foreign
{
  const repo = makeHelloRepo('armory-hello-drift-');
  try {
    assert.equal(runArmory(['init'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['feature', 'add', '--id', 'F-CANON-HELLO', '--title', 'Канон hello', '--doc', 'canon.md'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['feature', 'add', '--id', 'F-hello', '--title', 'Печать hello', '--file', 'src/hello.mjs'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['feature', 'add', '--id', 'F-FOREIGN', '--title', 'Чужая фича', '--file', 'dataset.json'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['new', 'T-DRIFT', '--title', 'Правка hello', '--scope', 'src/hello.mjs', '--feature', 'F-hello'], { cwd: repo }).status, 0);
    commitAll(repo, 'baseline seals');

    // gate-canon: правка canon.md во время implement
    fs.appendFileSync(path.join(repo, 'canon.md'), '\n- Дополнение канона.\n', 'utf8');
    const dCanon = runArmory(['coherence', '--task', 'T-DRIFT', '--phase', 'implement'], { cwd: repo });
    assert.equal(dCanon.status, 0, 'мутация canon.md не должна ронять coherence');
    assert.match(dCanon.stdout, /F-CANON-HELLO doc canon\.md git=yes seal=yes/);
    pass('gate-canon', 'правка canon.md подсвечена как звено doc фичи канона без падения');

    // mutate-in-scope: имплементация меняет src/hello.mjs внутри скоупа
    fs.writeFileSync(path.join(repo, 'src', 'hello.mjs'), "export function hello() { return 'hello'; }\nconsole.log(hello());\n", 'utf8');
    const dScope = runArmory(['coherence', '--task', 'T-DRIFT', '--phase', 'implement'], { cwd: repo });
    assert.equal(dScope.status, 0);
    assert.match(dScope.stdout, /F-hello code src\/hello\.mjs git=yes seal=yes expected/);
    pass('mutate-in-scope', 'F-hello code src/hello.mjs отмечена как expected');

    // shadow-foreign: прогрев переписывает запись чужой фичи F-FOREIGN
    const foreignPath = path.join(repo, 'armory_spec', 'features', 'F-FOREIGN.json');
    const foreign = JSON.parse(fs.readFileSync(foreignPath, 'utf8'));
    writeFeature(repo, { ...foreign, title: 'Переписано прогревом' });
    const dForeign = runArmory(['coherence', '--task', 'T-DRIFT', '--phase', 'warm'], { cwd: repo });
    assert.equal(dForeign.status, 0, dForeign.stderr + dForeign.stdout);
    assert.match(dForeign.stdout, /F-FOREIGN triad armory_spec\/features\/F-FOREIGN\.json git=yes seal=no outside/);
    pass('shadow-foreign', 'перезапись F-FOREIGN подсвечена как triad outside');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// 6, 7, 8. feature-fits, feature-conflicts-canon, feature-conflicts-baseline
{
  const repo = makeHelloRepo('armory-hello-feat-');
  try {
    assert.equal(runArmory(['init'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['config', 'set', '--require-dev-plan', 'always'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'start', '--role', 'architect', '--session', 's-arch'], { cwd: repo }).status, 0);
    assert.equal(runArmory([
      'canon', 'add', '--id', 'CANON-HELLO', '--title', 'Программа печатает ровно hello',
      '--statement', 'Программа печатает ровно hello; новая фраза — отдельная фича',
      '--scope', 'src/hello.mjs', '--doc', 'canon.md', '--session', 's-arch',
    ], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'end', '--session', 's-arch'], { cwd: repo }).status, 0);

    assert.equal(runArmory(['feature', 'add', '--id', 'F-hello', '--title', 'Печать hello', '--canon', 'CANON-HELLO', '--file', 'src/hello.mjs', '--doc', 'canon.md'], { cwd: repo }).status, 0);
    fs.mkdirSync(path.join(repo, 'probes'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'probes', 'base-hello.mjs'), [
      "import { spawnSync } from 'node:child_process';",
      "const out = spawnSync(process.execPath, ['src/hello.mjs'], { encoding: 'utf8' });",
      "if (out.status !== 0 || out.stdout.trim() !== 'hello') { console.error('FAIL: baseline expects hello'); process.exit(1); }",
      'process.exit(0);',
      '',
    ].join('\n'), 'utf8');
    assert.equal(runArmory(['ground', '--dod', 'DOD-BASE-HELLO', '--feature', 'F-hello', '--file', 'src/hello.mjs', '--probe', 'probes/base-hello.mjs', '--statement', 'Baseline требует ровно hello'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'start', '--role', 'coordinator', '--session', 's-feat'], { cwd: repo }).status, 0);
    commitAll(repo, 'canon and baseline hello');

    // 6. feature-fits: задача в том же скоупе согласована с Baseline
    assert.equal(runArmory(['new', 'T-FITS', '--title', 'Проверить экспорт функции hello', '--scope', 'src/hello.mjs', '--feature', 'F-hello', '--session', 's-feat'], { cwd: repo }).status, 0);
    const pFits = writeHelloProbe(repo, 'T-FITS', 'fits.mjs', 'hello');
    assert.equal(runArmory(['propose', '--task', 'T-FITS', '--dod', `DOD-FITS|F-hello|Функция hello() возвращает hello|full|src/hello.mjs|${pFits}`, '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', '--task', 'T-FITS', '--slice', 'S1|Проверить совместимость|src/hello.mjs|DOD-FITS|parallel|', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'plan', '--task', 'T-FITS', '--slice', 'S1', '--goal', 'Совместимая проверка hello', '--anchor', 'src/hello.mjs#hello', '--step', `src/hello.mjs|Запустить пробу|node ${pFits}`, '--session', 's-feat'], { cwd: repo }).status, 0);
    commitAll(repo, 'T-FITS warm');
    assert.equal(runArmory(['ready', '--task', 'T-FITS', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['run', '--task', 'T-FITS', '--all', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'status', '--task', 'T-FITS', '--slice', 'S1', '--status', 'review', '--session', 's-feat'], { cwd: repo }).status, 0);
    const diffFits = runArmory(['diffuse', '--task', 'T-FITS', '--confirm-review', '--session', 's-feat'], { cwd: repo });
    assert.equal(diffFits.status, 0, diffFits.stderr + diffFits.stdout);
    assert.equal(runArmory(['archive', '--task', 'T-FITS', '--session', 's-feat'], { cwd: repo }).status, 0);
    pass('feature-fits', 'цепочка F-hello -> DOD-FITS -> проба -> src/hello.mjs сошлась с Baseline');

    // 7. feature-conflicts-canon: фича F-bye при каноне hello
    assert.equal(runArmory(['feature', 'add', '--id', 'F-bye', '--title', 'Печать bye', '--file', 'src/hello.mjs'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['new', 'T-BYE', '--title', 'Печатать bye вместо hello', '--scope', 'src/hello.mjs', '--feature', 'F-bye', '--session', 's-feat'], { cwd: repo }).status, 0);
    const pBye = writeHelloProbe(repo, 'T-BYE', 'bye.mjs', 'bye');
    assert.equal(runArmory(['propose', '--task', 'T-BYE', '--dod', `DOD-BYE|F-bye|Печать bye|full|src/hello.mjs|${pBye}`, '--impact', '--session', 's-feat'], { cwd: repo }).status, 0);
    const impBye = runArmory(['impact', '--task', 'T-BYE'], { cwd: repo });
    assert.match(impBye.stdout, /CANON-HELLO/);
    assert.equal(runArmory(['slice', '--task', 'T-BYE', '--slice', 'S1|Попытка bye|src/hello.mjs|DOD-BYE|parallel|', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'plan', '--task', 'T-BYE', '--slice', 'S1', '--goal', 'Проверка конфликта с каноном hello', '--anchor', 'canon.md', '--step', 'src/hello.mjs|Проверить расхождение|node armory_spec/tasks/T-BYE/probes/bye.mjs', '--session', 's-feat'], { cwd: repo }).status, 0);
    commitAll(repo, 'T-BYE warm');
    assert.equal(runArmory(['ready', '--task', 'T-BYE', '--session', 's-feat'], { cwd: repo }).status, 0);
    const runBye = runArmory(['run', '--task', 'T-BYE', '--all', '--session', 's-feat'], { cwd: repo });
    assert.notEqual(runBye.status, 0, 'T-BYE vs канон/код hello должен падать на проверке');
    assert.match(runBye.stderr + runBye.stdout, /expected bye/);
    assert.equal(runArmory(['drop', 'T-BYE', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(fs.existsSync(path.join(repo, 'armory_spec', 'tasks', 'T-BYE')), false, 'drop уносит T-BYE в archive');
    assert.doesNotMatch(runArmory(['board'], { cwd: repo }).stdout, /T-BYE/);
    pass('feature-conflicts-canon', 'impact выявил CANON-HELLO, проба зафиксировала расхождение bye vs hello');

    // 8. feature-conflicts-baseline: новая задача меняет принятый критерий Baseline hello
    assert.equal(runArmory(['new', 'T-OVR', '--title', 'Смена критерия на hello-2', '--scope', 'src/hello.mjs', '--feature', 'F-bye', '--session', 's-feat'], { cwd: repo }).status, 0);
    const pOvr = writeHelloProbe(repo, 'T-OVR', 'ovr.mjs', 'hello-2');
    assert.equal(runArmory(['propose', '--task', 'T-OVR', '--dod', `DOD-OVR|F-bye|Печатать hello-2|full|src/hello.mjs|${pOvr}`, '--impact', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', '--task', 'T-OVR', '--slice', 'S1|Перевод на hello-2|src/hello.mjs|DOD-OVR|parallel|', '--session', 's-feat'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', 'plan', '--task', 'T-OVR', '--slice', 'S1', '--goal', 'Изменить вывод на hello-2', '--anchor', 'src/hello.mjs#hello', '--step', 'src/hello.mjs|Заменить hello на hello-2|node armory_spec/tasks/T-OVR/probes/ovr.mjs', '--session', 's-feat'], { cwd: repo }).status, 0);
    commitAll(repo, 'T-OVR warm');
    assert.equal(runArmory(['ready', '--task', 'T-OVR', '--session', 's-feat'], { cwd: repo }).status, 0);
    // Меняем реализацию на hello-2 — падает именно Baseline DOD-BASE-HELLO
    fs.writeFileSync(path.join(repo, 'src', 'hello.mjs'), "export function hello() { return 'hello-2'; }\nconsole.log(hello());\n", 'utf8');
    const runOvr = runArmory(['run', '--task', 'T-OVR', '--all', '--session', 's-feat'], { cwd: repo });
    assert.notEqual(runOvr.status, 0);
    const painOvr = runArmory(['pain', '--task', 'T-OVR'], { cwd: repo });
    assert.match(painOvr.stdout, /DOD-BASE-HELLO/);
    // И при сдвиге файла baseline/index.json coherence подсвечивает звено baseline как outside
    const bIdxPath = path.join(repo, 'armory_spec', 'baseline', 'index.json');
    fs.appendFileSync(bIdxPath, '\n', 'utf8');
    const dBase = runArmory(['coherence', '--task', 'T-OVR', '--phase', 'warm'], { cwd: repo });
    assert.equal(dBase.status, 0, 'подсветка baseline не роняет coherence');
    assert.match(dBase.stdout, /baseline armory_spec\/baseline\/index\.json/);
    pass('feature-conflicts-baseline', 'слом Baseline пойман в pain (DOD-BASE-HELLO), звено baseline подсвечено без приговора хеша');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// 11. warm-investigate-hitl: проверка нового уточняющего шага на прогреве и запрета пустого slice plan в balanced
{
  const repo = makeHelloRepo('armory-hello-inv-');
  try {
    assert.equal(runArmory(['init'], { cwd: repo }).status, 0);
    const factoryInit = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'factory-log.mjs'), 'init', '--dir', repo, '--agent', 'cursor', '--model', 'test-model', '--test', 'hello'], { cwd: repo, encoding: 'utf8' });
    assert.equal(factoryInit.status, 0, factoryInit.stderr + factoryInit.stdout);
    assert.equal(runArmory(['config', 'set', '--profile', 'balanced', '--require-dev-plan', 'always'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['session', 'start', '--role', 'coordinator', '--session', 's-inv'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['new', 'T-INV', '--title', 'Уточнённая задача hello', '--scope', 'src/hello.mjs', '--feature', 'F-hello', '--session', 's-inv'], { cwd: repo }).status, 0);
    const pInv = writeHelloProbe(repo, 'T-INV', 'inv.mjs', 'hello');
    assert.equal(runArmory(['propose', '--task', 'T-INV', '--dod', `DOD-INV|F-hello|Вывод строго равен hello с переносом строки|full|src/hello.mjs|${pInv}`, '--session', 's-inv'], { cwd: repo }).status, 0);
    assert.equal(runArmory(['slice', '--task', 'T-INV', '--slice', 'S1|Уточнённый вывод|src/hello.mjs|DOD-INV|parallel|', '--session', 's-inv'], { cwd: repo }).status, 0);
    commitAll(repo, 'T-INV before plan');

    // Без slice plan при requireDevPlan=always даже balanced не пускает в hot
    const noPlanReady = runArmory(['ready', '--task', 'T-INV', '--session', 's-inv'], { cwd: repo });
    assert.notEqual(noPlanReady.status, 0, 'без slice plan задача не должна переходить в hot');

    // Расписываем slice plan, но открываем неоднозначность через investigate
    assert.equal(runArmory([
      'slice', 'plan', '--task', 'T-INV', '--slice', 'S1',
      '--goal', 'Проверить формат строки hello после уточнения у человека',
      '--anchor', 'canon.md', '--anchor', 'src/hello.mjs#hello',
      '--contract', 'вывод через console.log без лишних пробелов',
      '--step', `src/hello.mjs|Сверить возврат hello()|node ${pInv}`,
      '--session', 's-inv',
    ], { cwd: repo }).status, 0);
    const invOpen = runArmory([
      'investigate', '--task', 'T-INV',
      '--source', 'canon.md', '--source', 'src/hello.mjs',
      '--finding', 'canon.md требует слово hello, формат перевода строки в доке не уточнён',
      '--question', 'Q1|Сохранять стандартный перенос строки console.log или печатать raw без \\n?',
      '--session', 's-inv',
    ], { cwd: repo });
    assert.equal(invOpen.status, 0, invOpen.stderr + invOpen.stdout);
    commitAll(repo, 'T-INV open question');

    // При открытом Q1 ready должен блокировать переход в hot
    const blockedQ = runArmory(['ready', '--task', 'T-INV', '--session', 's-inv'], { cwd: repo });
    assert.notEqual(blockedQ.status, 0);
    assert.match(blockedQ.stderr, /Q1/);

    const boardQ = runArmory(['board', '--task', 'T-INV'], { cwd: repo });
    assert.match(boardQ.stdout, /investigate --task T-INV --answer/);

    // Закрываем вопрос ответом человека и переходим в hot
    const invAns = runArmory([
      'investigate', '--task', 'T-INV',
      '--answer', 'Q1|Оставить стандартный перенос строки console.log',
      '--session', 's-inv',
    ], { cwd: repo });
    assert.equal(invAns.status, 0, invAns.stderr + invAns.stdout);
    commitAll(repo, 'T-INV answered');

    const readyOk = runArmory(['ready', '--task', 'T-INV', '--session', 's-inv'], { cwd: repo });
    assert.equal(readyOk.status, 0, readyOk.stderr + readyOk.stdout);
    const brief = fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-INV', 'slices', 'S1.md'), 'utf8');
    assert.match(brief, /Закрытые уточнения \(HITL\)/);
    assert.match(brief, /Оставить стандартный перенос строки console\.log/);
    const doing = runArmory(['slice', 'status', '--task', 'T-INV', '--slice', 'S1', '--status', 'doing', '--session', 's-inv'], { cwd: repo });
    assert.equal(doing.status, 0, doing.stderr + doing.stdout);
    const briefDoing = fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-INV', 'slices', 'S1.md'), 'utf8');
    assert.match(briefDoing, /\*\*Статус:\*\* `doing`/, 'бриф слайса перепроецируется со статусом');

    // Решения человека копятся в meta.hitlDecisions: ответ на вопрос (агент записал) и push (оператор, хук промпта).
    const grant = runHook('prompt-submit', { session_id: 's-inv', cwd: repo, prompt: 'armory: разрешаю push feat/inv' }, { cwd: repo });
    assert.equal(grant.status, 0, grant.stderr + grant.stdout);
    const invMeta = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-INV', 'meta.json'), 'utf8'));
    assert.deepEqual(invMeta.hitlDecisions.map((d) => `${d.kind}:${d.target}:${d.source}`), ['question_answer:Q1:agent', 'push:feat/inv:operator']);
    const journal = fs.readFileSync(path.join(repo, '.factory', 'journal.jsonl'), 'utf8');
    assert.equal((journal.match(/"type":"armory\.hitl"/g) || []).length, 2, 'оба решения в журнале фабрики');
    pass('warm-investigate-hitl', 'openQuestions блокирует hot, ответ попадает в единый slices/S1.md; HITL-решения в мете и журнале');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// 13. nested-scope: родитель не видит дочерний скоуп, хуки и restoreSnapshot живут в своём префиксе
{
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-hello-nest-'));
  try {
    const child = path.join(parent, 'packages', 'hello');
    fs.mkdirSync(path.join(parent, 'src'), { recursive: true });
    fs.writeFileSync(path.join(parent, 'src', 'root.mjs'), 'export const root = 1;\n', 'utf8');
    fs.mkdirSync(child, { recursive: true });
    copyFixture(child);
    assert.equal(runGit(parent, ['init']).status, 0);
    assert.equal(runGit(parent, ['config', 'user.name', 'Armory Trial']).status, 0);
    assert.equal(runGit(parent, ['config', 'user.email', 'trial@example.com']).status, 0);
    assert.equal(runArmory(['init'], { cwd: parent }).status, 0);
    assert.equal(runArmory(['init', '--nested'], { cwd: child }).status, 0);
    commitAll(parent, 'nested scopes');

    const scopeParent = runArmory(['scope'], { cwd: parent });
    assert.equal(scopeParent.status, 0, scopeParent.stderr + scopeParent.stdout);
    assert.match(scopeParent.stdout, /packages\/hello/);
    const scopeChild = runArmory(['scope'], { cwd: child });
    assert.equal(scopeChild.status, 0, scopeChild.stderr + scopeChild.stdout);
    assert.match(scopeChild.stdout, /parentScope:/);
    assert.match(scopeChild.stdout, /gitPrefix: packages\/hello\//);

    const parentFiles = listProjectFiles(parent);
    assert.ok(parentFiles.includes('src/root.mjs'), 'родитель видит свой src/root.mjs');
    assert.ok(!parentFiles.includes('packages/hello/src/hello.mjs'), 'родитель не видит код дочернего скоупа');
    const childFiles = listProjectFiles(child);
    assert.ok(childFiles.includes('src/hello.mjs'), 'дочерний скоуп видит свой src/hello.mjs');

    const discParent = runArmory(['discover'], { cwd: parent });
    assert.equal(discParent.status, 0, discParent.stderr + discParent.stdout);
    assert.doesNotMatch(discParent.stdout, /packages\/hello\/src\/hello\.mjs/);
    const discChild = runArmory(['discover', '--dir', child], { cwd: parent });
    assert.equal(discChild.status, 0, discChild.stderr + discChild.stdout);
    assert.match(discChild.stdout, /src\/hello\.mjs/);
    commitAll(parent, 'after nested discover');

    fs.appendFileSync(path.join(child, 'src', 'hello.mjs'), '\n// child dirty\n', 'utf8');
    assert.ok(!dirtyPaths(parent).some((rel) => rel.startsWith('packages/hello/')), 'грязный файл дочернего скоупа не пачкает родителя');
    assert.deepEqual(dirtyPaths(child), ['src/hello.mjs']);
    assert.equal(runGit(parent, ['checkout', '--', 'packages/hello/src/hello.mjs']).status, 0);

    assert.equal(runArmory(['session', 'start', '--role', 'dev', '--session', 's-child'], { cwd: child }).status, 0);
    const denyCanon = runHook('before-edit', {
      file_path: path.join(child, 'armory_spec', 'canon', 'rules.json'),
      cwd: parent,
      workspace_roots: [parent],
    }, { cwd: parent });
    assert.notEqual(denyCanon.status, 0, 'правка Canon дочернего скоупа без architect должна быть deny');

    fs.rmSync(path.join(child, '.armory', 'state', 'protected.json'), { force: true });
    const restored = restoreSnapshot(child);
    assert.ok(restored, 'restoreSnapshot во вложенном скоупе должен найти .git выше');
    assert.ok(readSnapshot(child)?.entries, 'снимок дочернего скоупа записан');

    fs.mkdirSync(path.join(child, 'armory_spec', 'goals'), { recursive: true });
    fs.writeFileSync(path.join(child, 'armory_spec', 'goals', 'T-NEST.md'), 'goal\n', 'utf8');
    fs.mkdirSync(path.join(child, 'armory_spec', 'tasks', 'archive', 'T-NEST'), { recursive: true });
    fs.writeFileSync(path.join(child, 'armory_spec', 'tasks', 'archive', 'T-NEST', 'meta.json'), `${JSON.stringify({
      id: 'T-NEST', title: 'nest', phase: 'archived', readiness: 'hot', scope: ['src/hello.mjs'], slices: [],
    }, null, 2)}\n`, 'utf8');
    commitAll(parent, 'archive T-NEST');
    fs.appendFileSync(path.join(child, 'src', 'hello.mjs'), '\n// fix nested\n', 'utf8');
    commitAll(parent, 'fix: nested hello');
    const evolved = runArmory(['evolve'], { cwd: child });
    assert.equal(evolved.status, 0, evolved.stderr + evolved.stdout);
    assert.match(evolved.stdout, /кандидат miss/);
    pass('nested-scope', 'родитель исключает packages/hello, хук и restoreSnapshot/evolve живут в дочернем скоупе');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

// 14. committed-scope: закоммиченный скоуп фикстуры поднимается чистым, Baseline держит hello()
{
  const repo = makeHelloRepo('armory-hello-scope-', { cold: false });
  try {
    const coh = runArmory(['coherence'], { cwd: repo });
    assert.equal(coh.status, 0, coh.stderr + coh.stdout);
    assert.match(coh.stdout, /canon=\d+, features=\d+, baseline=\d+/);
    const baselineIds = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'baseline', 'index.json'), 'utf8')).criteria.map((c) => c.id);
    assert.ok(baselineIds.includes('DOD-BASE-HELLO'), 'Baseline скоупа держит DOD-BASE-HELLO');
    assert.match(coh.stdout, /sources=clean/);
    const disc = runArmory(['discover'], { cwd: repo });
    assert.equal(disc.status, 0, disc.stderr + disc.stdout);
    assert.match(disc.stdout, /voids_orphan_files\(0\)/, 'код и проба Baseline имеют владельца, описание испытаний вне оптики');
    assert.match(disc.stdout, /docs\(1\): DOC:canon\.md/);
    assert.doesNotMatch(disc.stdout, /zombie\(/, 'проба Baseline в корневом probes/ не зомби');
    const processDir = path.join(repo, 'armory_spec', 'process');
    const open = fs.existsSync(processDir)
      ? fs.readdirSync(processDir).filter((n) => n.endsWith('.json'))
        .map((n) => JSON.parse(fs.readFileSync(path.join(processDir, n), 'utf8'))).filter((d) => d.status === 'open')
      : [];
    assert.deepEqual(open.map((d) => `${d.kind}:${d.id}`), [], 'в закоммиченном скоупе нет открытых целей процесса');
    const probe = () => spawnSync(process.execPath, ['probes/base-hello.mjs'], { cwd: repo, encoding: 'utf8' });
    assert.equal(probe().status, 0, 'DOD-BASE-HELLO зелёный на чистом скоупе');
    const helloFile = path.join(repo, 'src', 'hello.mjs');
    fs.writeFileSync(helloFile, fs.readFileSync(helloFile, 'utf8').replace("return 'hello'", "return 'Hello'"), 'utf8');
    assert.notEqual(probe().status, 0, 'DOD-BASE-HELLO краснеет при смене фразы');
    pass('committed-scope', 'Canon/фича/Baseline из гита: coherence clean, discover без сирот и зомби, проба держит hello()');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// Сверка покрытия всех ID из fixtures/armory-hello/dataset.json
const passedIds = new Set(results.map((r) => r.id));
for (const sc of dataset.scenarios) {
  assert.ok(passedIds.has(sc.id), `сценарий из dataset.json не покрыт: ${sc.id}`);
}
console.log(`ARMORY:HELLO-TRIALS PASS (${results.length} проверок, все ${dataset.scenarios.length} сценариев dataset.json покрыты)`);
