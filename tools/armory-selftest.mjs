#!/usr/bin/env node
/**
 * @fileoverview Сквозной самотест и strict-пилот оверлея Armory Specs (`tools/armory-selftest.mjs`).
 *
 * Проверяет во временной изолированной папке (и гарантированно чистит в `finally`):
 *   1. Изоляция без Armory: хук не мешает чистым QNC-прогонам;
 *   2. Автозапуск по триггеру «используй армори», изоляция параллельных `ARMORY_SESSION_ID`;
 *   3. Жесткий fail-closed на `armory_spec/canon/**` для всех ролей кроме `architect`;
 *   4. `Canon (global + scope)`, `new -> propose -> slice -> ready -> impact`;
 *   5. `discover` (voids/debt), `ground`, `graph export --mermaid --obsidian`;
 *   6. RSI/codemode (`tool register`, защита от перезаписи чужой платформы, `tool promote`, `tool check`);
 *   7. Система боли (`run` -> `failures.json` только со сбоями, `pain`);
 *   8. Двухтактная `diffuse` (Такт 1 fail на конфликте, Такт 2 global+reviewScope, `--shadow` + `HITL` на `DoD vs DoD`);
 *   9. `archive` -> `baseline/` + `history/` + сжатие в `goals/<id>.md`, `coherence`, и QNC-мост `.factory/journal.jsonl`.
 *   Полный список — заголовки шагов `// 1.` … `// 28.` ниже; номер шага в документе трека ссылается на них.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ensureArmoryLayout, readSourcesIndex, REFUSALS, renderRefusal, sha256File, writeFeature, writeSession, writeTaskMeta } from './armory-core.mjs';
import { diffSnapshot, effectAfterTool, readSnapshot, tamperBlock, writeSnapshot } from './armory-protect.mjs';
import { syncSourcesSnapshot } from './armory-graph.mjs';
import {
  attachDeltaToFeature,
  computeDelta,
  fingerprintState,
  markIndexedAtHead,
  readIndex,
  refreshIndex,
} from './armory-index.mjs';
import {
  annotateCriterion,
  classifyProbeOutput,
  computeStrength,
  resolveRedGreen,
  runProbeFile,
  warnLegacyCoverage,
} from './armory-honesty.mjs';
import { buildDossier, featureKey, noteCacheMiss, selectLevel } from './armory-optics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARMORY = path.join(ROOT, 'tools', 'armory.mjs');
const HOOK = path.join(ROOT, 'tools', 'armory-hook.mjs');
const HOOK_FAST = path.join(ROOT, 'tools', 'armory-hook-fast.mjs');
const POLICY = path.join(ROOT, 'tools', 'armory-policy.mjs');
const FACTORY = path.join(ROOT, 'tools', 'factory-log.mjs');

function runNode(script, argv, { cwd, env = {}, stdin = null, warm = false } = {}) {
  // GitHub Actions ставит CI=true, и кеш вердиктов тогда холодный. Проверка попадания в кеш
  // снимает этот флаг только у своего дочернего процесса.
  // id чата Cursor из shell запускающего агента не должен протекать в сессии теста.
  const childEnv = { ...process.env, CURSOR_CONVERSATION_ID: '', ...env };
  if (warm) {
    delete childEnv.CI;
    delete childEnv.GITHUB_ACTIONS;
  }
  return spawnSync(process.execPath, [script, ...argv], {
    cwd,
    input: stdin !== null ? JSON.stringify(stdin) : undefined,
    encoding: 'utf8',
    timeout: 30000,
    env: childEnv,
  });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-selftest-'));

try {
  // Подготовим мини-проект + `.factory/` (для проверки QNC-моста).
  fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'app.mjs'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'src', 'orphan.mjs'), 'export const orphan = true;\n', 'utf8');

  // 1. Чистый прогон БЕЗ триггера: хук отвечает allow и НЕ создаёт .armory/.
  {
    const r = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      stdin: { prompt: 'Сделай Quantum Neural Core по spec/PROMPT.md', workspace_roots: [tmp] },
    });
    assert.equal(r.status, 0);
    assert.equal(fs.existsSync(path.join(tmp, '.armory')), false, 'без триггера .armory не должен создаваться');
  }

  // 2. Инициализируем .factory/ для теста QNC-моста.
  {
    const r = runNode(FACTORY, ['init', '--dir', tmp, '--agent', 'cursor', '--model', 'test-model', '--test', 'demo'], { cwd: tmp });
    assert.equal(r.status, 0, r.stderr);
  }

  // 3. Автозапуск по триггеру «используй армори» + параллельные сессии.
  {
    const r = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'используй армори для доработки модуля', workspace_roots: [tmp] },
    });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout.trim());
    assert.equal(out.continue, true);
    assert.match(out.additional_context, /<armory kind="bootstrap"/);
    assert.match(out.additional_context, /profile="normal"/);
    assert.ok(fs.existsSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json')));

    const sessBalanced = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessBalanced.profile, 'normal');
    assert.equal(sessBalanced.strict, false);
    assert.equal(sessBalanced.gates, 'auto');

    // В balanced-дефолте умная модель не получает deny при правке кода из coordinator — только мягкий warn,
    // причём идемпотентно (2-й вызов на тот же файл без изменений уже молчит).
    const warnBalanced = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(warnBalanced.status, 0, 'balanced не должен блокировать Edit');
    assert.match(JSON.parse(warnBalanced.stdout.trim()).additional_context, /decision="warn"/);

    const warnDedup = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(warnDedup.status, 0);
    assert.equal(JSON.parse(warnDedup.stdout.trim()).additional_context, undefined, 'повторный before-edit не должен спамить тем же warn');

    // Переключаем worker-A в strict для проверки жёсткого контура и защиты тестов.
    assert.equal(runNode(ARMORY, ['session', 'profile', '--to', 'strict', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    const s2 = runNode(ARMORY, ['session', 'start', '--role', 'dev', '--profile', 'strict', '--session', 'worker-B'], { cwd: tmp });
    assert.equal(s2.status, 0);
    // worker-A остался coordinator!
    const sessA = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessA.role, 'coordinator');
    assert.equal(sessA.profile, 'strict');
  }

  // 4. Жёсткий fail-closed на armory_spec/canon/** + гейт `architect` по другим `busy`-сессиям:
  {
    const denyHook = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/rules.json', workspace_roots: [tmp] },
    });
    assert.equal(denyHook.status, 2, 'coordinator не должен править canon');

    const denyShell = runNode(POLICY, ['--shell', 'echo x > armory_spec/canon/rules.json', '--session', 'worker-B'], { cwd: tmp });
    assert.equal(denyShell.status, 1, 'dev не должен писать в canon через shell');

    // Пока worker-B в статусе busy, нельзя молча надеть шапку architect!
    const busyDeny = runNode(ARMORY, ['session', 'role', '--to', 'architect', '--session', 'worker-A'], { cwd: tmp });
    assert.notEqual(busyDeny.status, 0, 'architect должен блокироваться, пока есть чужие busy-сессии');
    assert.match(busyDeny.stderr, /worker-B/);

    // Осознанный вход в architect с --lock-sessions ставит worker-B на паузу (`blocked`):
    const archLock = runNode(ARMORY, ['session', 'role', '--to', 'architect', '--lock-sessions', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(archLock.status, 0, archLock.stderr);
    const sessBBlocked = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-B.json'), 'utf8'));
    assert.equal(sessBBlocked.status, 'blocked');

    const bBlockedPrompt = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-B' },
      stdin: { prompt: 'продолжаю работу', workspace_roots: [tmp] },
    });
    assert.equal(bBlockedPrompt.status, 2, 'blocked-сессия должна стопориться на промпте');
    assert.match(JSON.parse(bBlockedPrompt.stdout.trim()).agent_message, /<armory kind="blocked"/);

    const bBlockedEdit = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-B' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(bBlockedEdit.status, 2, 'blocked-сессия не может править файлы');

    const allowHook = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/rules.json', workspace_roots: [tmp] },
    });
    assert.equal(allowHook.status, 0, 'architect должен иметь доступ к canon при заблокированных других сессиях');
  }

  // 5. Canon (global + scoped + доменный шард + каскадный Merkle-индекс), discovery, ground, impact, graph export.
  {
    assert.equal(runNode(ARMORY, ['canon', 'add', '--id', 'CANON-G1', '--title', 'No Mocks', '--statement', 'Не подменять реальную логику заглушками', '--scope', 'global'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['canon', 'add', '--id', 'CANON-S1', '--title', 'App Pure', '--statement', 'Модуль app без побочных эффектов', '--scope', 'src/app.mjs'], { cwd: tmp }).status, 0);

    // Многофайловый доменный канон (`canon/auth/SPEC.md` + `canon/auth/rules.json`) и каскадный хэш:
    fs.mkdirSync(path.join(tmp, 'armory_spec', 'canon', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'canon', 'auth', 'SPEC.md'), '# Auth Canon v1\n', 'utf8');
    assert.equal(runNode(ARMORY, [
      'canon', 'add',
      '--id', 'CANON-AUTH',
      '--title', 'Auth Wiki',
      '--statement', 'Токены проверяются только в auth-модуле',
      '--scope', 'src/auth/**',
      '--doc', 'armory_spec/canon/auth/SPEC.md',
      '--shard', 'armory_spec/canon/auth/rules.json',
    ], { cwd: tmp }).status, 0);
    const rootBeforeEdit = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'canon', 'rules.json'), 'utf8')).rootHash;
    assert.ok(rootBeforeEdit, 'rootHash канона должен сохраняться');

    // Изменение дочернего `.md` файла ловится в `coherence` и чинится через `coherence --heal` (или `after-edit`):
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'canon', 'auth', 'SPEC.md'), '# Auth Canon v2\n', 'utf8');
    const cohDrift = runNode(ARMORY, ['coherence'], { cwd: tmp });
    assert.notEqual(cohDrift.status, 0, 'coherence должен ловить дрейф хэша .md файла канона');
    assert.match(cohDrift.stdout, /CANON-AUTH/);
    assert.equal(runNode(ARMORY, ['coherence', '--heal'], { cwd: tmp }).status, 0);
    const rootAfterHeal = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'canon', 'rules.json'), 'utf8')).rootHash;
    assert.notEqual(rootAfterHeal, rootBeforeEdit, 'каскадный rootHash оглавления должен обновиться при правке .md');

    const disc = runNode(ARMORY, ['discover'], { cwd: tmp });
    assert.equal(disc.status, 0);
    assert.match(disc.stdout, /src\/orphan\.mjs/, 'discover должен найти orphan-файл');

    assert.equal(runNode(ARMORY, ['ground', '--dod', 'DOD-BASE-1', '--feature', 'F-CORE', '--file', 'src/orphan.mjs', '--statement', 'Базовый orphan модуль'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['graph', 'export', '--mermaid'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['graph', 'export', '--obsidian'], { cwd: tmp }).status, 0);
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'graph', 'triad.canvas')));
  }

  // 6. Цикл таски в strict: выход из architect с --unlock-sessions -> new -> propose (видит global!) -> slice -> ready -> scope guard.
  {
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'proposer', '--unlock-sessions', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    // worker-B разблокирован и при следующем prompt-submit видит canon_updated, затем штатно останавливается (`session stop`):
    const bWake = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-B' },
      stdin: { prompt: 'возобновляю после канона', workspace_roots: [tmp] },
    });
    assert.equal(bWake.status, 0);
    assert.match(JSON.parse(bWake.stdout.trim()).additional_context, /canon_updated/);
    assert.equal(runNode(ARMORY, ['session', 'stop', '--session', 'worker-B'], { cwd: tmp }).status, 0);

    assert.equal(runNode(ARMORY, ['new', 'T1', '--title', 'App logic', '--scope', 'src/app.mjs', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Проба таски: сначала упадёт (проверим pain), потом починим.
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T1', 'probes', 'p1.mjs'),
      "import fs from 'node:fs'; const t = fs.readFileSync('src/app.mjs','utf8'); if (!t.includes('x = 2')) { console.error('expected x = 2'); process.exit(1); }\n", 'utf8');

    const prop = runNode(ARMORY, ['propose', '--task', 'T1', '--dod', 'DOD-1|F-APP|x должен быть 2|partial|src/app.mjs|armory_spec/tasks/T1/probes/p1.mjs', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(prop.status, 0);
    assert.match(prop.stdout, /<armory kind="global"/, 'propose должен подтягивать global Canon');

    assert.equal(runNode(ARMORY, ['slice', '--task', 'T1', '--slice', 'S1|Поправить x|src/app.mjs|DOD-1|parallel|'], { cwd: tmp }).status, 0);
    const boardEmpty = runNode(ARMORY, ['board'], { cwd: tmp });
    assert.equal(boardEmpty.status, 0);
    assert.match(boardEmpty.stdout, /план: ПУСТО/, 'слайс без шагов лида должен помечаться ПУСТО');
    assert.match(boardEmpty.stdout, /субагент: НЕТ \(нет плана лида\)/, 'нельзя отдавать субагенту слайс без плана лида');

    // В режиме strict нельзя перевести в hot задачу и нельзя перевести слайс в doing, пока лид не расписал шаги для dev (`slice plan`)!
    assert.notEqual(runNode(ARMORY, ['ready', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0, 'strict должен требовать детальный план для dev до hot');
    assert.notEqual(runNode(ARMORY, ['slice', 'status', '--task', 'T1', '--slice', 'S1', '--status', 'doing', '--session', 'worker-A'], { cwd: tmp }).status, 0, 'strict должен блокировать slice status doing без slice plan');

    // В режиме gates=confirm без ready role=dev НЕ может править даже свой scope!
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'dev', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    const blockedGate = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(blockedGate.status, 2, 'dev должен быть заблокирован до ready (hot)');

    // Лид расписывает архитектурный контракт, якоря, pitfalls и пошаговые инструкции для fresh dev:
    const planRes = runNode(ARMORY, [
      'slice', 'plan',
      '--task', 'T1',
      '--slice', 'S1',
      '--goal', 'Обновить экспорт x=2 без побочных эффектов (чистый модуль)',
      '--anchor', 'src/app.mjs#x',
      '--contract', 'Экспорт const x должен быть числом 2 без side-effects при импорте',
      '--pitfall', 'Не добавлять I/O или глобальное состояние в src/app.mjs',
      '--step', 'src/app.mjs|Изменить export const x = 1 на export const x = 2|node armory_spec/tasks/T1/probes/p1.mjs',
      '--verify', 'node armory_spec/tasks/T1/probes/p1.mjs',
      '--session', 'worker-A',
    ], { cwd: tmp });
    assert.equal(planRes.status, 0, planRes.stderr + planRes.stdout);
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'T1', 'slices', 'S1.md')), 'должен создаться self-contained бриф слайса');

    const briefRes = runNode(ARMORY, ['slice', 'brief', '--task', 'T1', '--slice', 'S1', '--for-subagent', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(briefRes.status, 0, briefRes.stderr + briefRes.stdout);
    assert.match(briefRes.stdout, /<armory kind="slice_brief"/);
    assert.match(briefRes.stdout, /CANON-G1/);
    assert.match(briefRes.stdout, /Изменить export const x = 1 на export const x = 2/);

    assert.equal(runNode(ARMORY, ['ready', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    const allowedInScope = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(allowedInScope.status, 0, 'после ready файл в scope разрешён');

    const blockedOutScope = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/orphan.mjs', workspace_roots: [tmp] },
    });
    assert.equal(blockedOutScope.status, 2, 'в strict правка вне scope запрещена');

    const blockedProbeEdit = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/tasks/T1/probes/p1.mjs', workspace_roots: [tmp] },
    });
    assert.equal(blockedProbeEdit.status, 2, 'в strict dev не может подгонять пробы/тесты');
  }

  // 7. RSI/codemode + кроссплатформенная защита + система боли (failures.json) + pre-compact.
  {
    fs.writeFileSync(path.join(tmp, '.armory', 'rsi', 'check.win32.mjs'), 'console.log("ok");\n', 'utf8');
    assert.equal(runNode(ARMORY, ['tool', 'register', '--id', 'app-check', '--script', '.armory/rsi/check.win32.mjs', '--artifact', 'DOD-1', '--platform', 'win32'], { cwd: tmp }).status, 0);
    // Попытка перезаписать тем же путем под linux должна упасть.
    assert.notEqual(runNode(ARMORY, ['tool', 'register', '--id', 'app-check', '--script', '.armory/rsi/check.win32.mjs', '--artifact', 'DOD-1', '--platform', 'linux'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['tool', 'promote', '--id', 'app-check'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['tool', 'check'], { cwd: tmp }).status, 0);

    // run -> падает (pain), затем фиксим src/app.mjs -> PASS.
    const rFail = runNode(ARMORY, ['run', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(rFail.status, 1);
    const fJson = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'state', 'T1', 'failures.json'), 'utf8'));
    assert.equal(fJson.failed, 1);
    assert.equal(fJson.failures.length, 1);
    assert.ok(fs.existsSync(path.join(tmp, '.armory', 'state', 'T1', 'active-set.json')), 'active-set.json должен сохраняться рядом с failures.json');

    const pain = runNode(ARMORY, ['pain', '--task', 'T1'], { cwd: tmp });
    assert.match(pain.stdout, /expected x = 2/);

    const comp = runNode(HOOK, ['pre-compact', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { workspace_roots: [tmp] },
    });
    assert.equal(comp.status, 0);
    assert.match(JSON.parse(comp.stdout.trim()).additional_context, /<armory kind="recovery"/);

    // После pre-compact 1-й тик восстанавливает команды роли, а 2-й подряд — ПОЛНАЯ ТИШИНА без событий:
    const tickAfterComp = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'продолжаем', workspace_roots: [tmp] },
    });
    assert.equal(tickAfterComp.status, 0);
    const ctx1 = JSON.parse(tickAfterComp.stdout.trim()).additional_context;
    assert.match(ctx1, /cmds\(dev\):/);

    const tickQuiet = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'ещё шаг без смены роли', workspace_roots: [tmp] },
    });
    assert.equal(tickQuiet.status, 0);
    const ctx2 = JSON.parse(tickQuiet.stdout.trim()).additional_context;
    assert.equal(ctx2, undefined, 'штатный тик без событий должен молчать (никакого дежурного пульса)');

    // Коммуникация через .armory/bus/: 1-й тик после нового сообщения -> kind="comms", 2-й -> тишина:
    assert.equal(runNode(ARMORY, ['msg', '--to', 'dev', '--text', 'проверь контракт auth', '--session', 'worker-B'], { cwd: tmp }).status, 0);
    const tickBus = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'проверим чат', workspace_roots: [tmp] },
    });
    assert.equal(tickBus.status, 0);
    const ctxBus = JSON.parse(tickBus.stdout.trim()).additional_context;
    assert.match(ctxBus, /<armory kind="comms".*look="\.armory\/bus\/"/);
    assert.match(ctxBus, /проверь контракт auth/);

    const tickBusQuiet = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'после прочтения шины', workspace_roots: [tmp] },
    });
    assert.equal(JSON.parse(tickBusQuiet.stdout.trim()).additional_context, undefined, 'повторный тик не должен дублировать прочитанный bus');

    // После pre-compact before-edit на src/app.mjs 1 раз заново выдаст ссылку Canon, а на 2-й раз промолчит:
    const c1 = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.match(JSON.parse(c1.stdout.trim()).additional_context, /<armory kind="canon"/);
    const c2 = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(JSON.parse(c2.stdout.trim()).additional_context, undefined);

    // Имитация правки вики-файла канона архитектором (after-edit обновляет снимок, не цель tamper):
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'architect', '--lock-sessions', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'canon', 'auth', 'SPEC.md'), '# Auth Canon v3\n', 'utf8');
    const roleNow = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(roleNow.role, 'architect');
    const canonEdit = runNode(HOOK, ['after-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/auth/SPEC.md', workspace_roots: [tmp] },
    });
    assert.equal(canonEdit.status, 0, canonEdit.stderr);
    const earlyTamper = fs.existsSync(path.join(tmp, 'armory_spec', 'process'))
      ? fs.readdirSync(path.join(tmp, 'armory_spec', 'process')).filter((name) => name.endsWith('.json')).filter((name) => {
        const doc = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'process', name), 'utf8'));
        return doc.kind === 'tamper';
      })
      : [];
    assert.deepEqual(earlyTamper, [], 'правка Canon архитектором не должна открывать tamper');
    const tickCanon = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'после правки канона', workspace_roots: [tmp] },
    });
    assert.match(JSON.parse(tickCanon.stdout.trim()).additional_context, /canon_updated/);
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'dev', '--task', 'T1', '--unlock-sessions', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    fs.writeFileSync(path.join(tmp, 'src', 'app.mjs'), 'export const x = 2;\n', 'utf8');
    assert.equal(runNode(ARMORY, ['run', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Если код под пробой поправлен после зелёного run, after-edit сбрасывает отчёт (stale=true) и молчит (никаких «5 правок»!):
    const afterCodeEdit = runNode(HOOK, ['after-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(afterCodeEdit.status, 0);
    assert.equal(JSON.parse(afterCodeEdit.stdout.trim()).additional_context, undefined, 'after-edit не должен спамить в контекст');
    const staleRep = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'state', 'T1', 'failures.json'), 'utf8'));
    assert.equal(staleRep.stale, true, 'after-edit по коду должен сбрасывать актуальность отчёта');

    // Перепрогоняем пробы, чтобы снять stale перед этапом 8:
    assert.equal(runNode(ARMORY, ['run', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
  }

  // 8. Двухтактная diffuse + вычитка DoD + reject-петля + confirm-review + archive -> baseline + goals/ + coherence + .factory.
  {
    const b1 = runNode(ARMORY, ['board', '--task', 'T1'], { cwd: tmp });
    assert.equal(b1.status, 0);
    assert.match(b1.stdout, /субагент: ДА/, 'board должен показывать делегируемость субагенту');

    // dev переводит слайс в review и передаёт шапку diffuser
    assert.equal(runNode(ARMORY, ['slice', 'status', '--task', 'T1', '--slice', 'S1', '--status', 'review', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'diffuser', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    const diff = runNode(ARMORY, ['diffuse', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(diff.status, 0, diff.stderr + diff.stdout);
    assert.match(diff.stdout, /Такт 1 PASS/);
    assert.match(diff.stdout, /CANON-G1/);
    assert.match(diff.stdout, /DOD-1 \(full, medium\)/);
    assert.match(diff.stdout, /VERIFIED:probe/);

    // В strict без подтверждения partial DoD archive должен быть заблокирован!
    const archBlocked = runNode(ARMORY, ['archive', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp });
    assert.notEqual(archBlocked.status, 0, 'archive в strict должен блокироваться при неподтверждённых DoD');

    // В strict diffuser НЕ может править боевой src/ в обход dev — только через reject!
    const blockedDiffuserSrc = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(blockedDiffuserSrc.status, 2, 'в strict diffuser не правит src/ — только armory reject');

    // Отклоняем на вычитке -> S1 возвращается в doing, failures.json фиксирует отбивку, роль -> dev
    const rej = runNode(ARMORY, ['reject', '--task', 'T1', '--dod', 'DOD-1', '--reason', 'не хватает JSDoc', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(rej.status, 0, rej.stderr + rej.stdout);
    assert.match(rej.stdout, /<armory kind="pain"/);
    const sessDev = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessDev.role, 'dev', 'reject должен возвращать роль в dev');
    const metaAfterRej = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T1', 'meta.json'), 'utf8'));
    assert.equal(metaAfterRej.slices[0].status, 'doing');
    assert.notEqual(runNode(ARMORY, ['archive', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0, 'после reject archive заблокирован болью');

    // Дорабатываем, снова прогоняем пробы, переводим в review и подтверждаем на Такте 2:
    assert.equal(runNode(ARMORY, ['run', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['slice', 'status', '--task', 'T1', '--slice', 'S1', '--status', 'review', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'diffuser', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Ослепление с другой фичей без --hitl-approve должно дать HITL STOP (код 3).
    const hitlStop = runNode(ARMORY, ['diffuse', '--task', 'T1', '--shadow', 'DOD-BASE-1:DOD-1'], { cwd: tmp });
    assert.equal(hitlStop.status, 3, 'DoD vs DoD разных фич требует HITL');

    // С --hitl-approve и --confirm-review (закрывает partial DoD и переводит S1 -> done), затем archive:
    const diffOk = runNode(ARMORY, ['diffuse', '--task', 'T1', '--shadow', 'DOD-BASE-1:DOD-1', '--hitl-approve', '--reason', 'поглощено', '--confirm-review', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(diffOk.status, 0, diffOk.stderr + diffOk.stdout);
    assert.match(diffOk.stdout, /status="ready_to_archive"/);
    const t1Hitl = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T1', 'meta.json'), 'utf8')).hitlDecisions;
    assert.deepEqual(t1Hitl.map((d) => `${d.kind}:${d.target}:${d.source}`), ['shadow_approve:DOD-BASE-1:DOD-1:agent'], '--hitl-approve пишется в мету');
    const archived = runNode(ARMORY, ['archive', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(archived.status, 0, archived.stderr);
    const signals = fs.readFileSync(path.join(tmp, 'armory_spec', 'history', 'signals.jsonl'), 'utf8');
    const outcomes = fs.readFileSync(path.join(tmp, 'armory_spec', 'history', 'outcomes.jsonl'), 'utf8');
    assert.match(signals, /"taskId":"T1"/);
    assert.match(outcomes, /"outcome":"archived"/);
    for (const item of REFUSALS) {
      const text = renderRefusal(item);
      assert.match(text, /почему:/);
      assert.match(text, /зачем:/);
      assert.match(text, /продолжить:/);
      assert.match(text, /предложение:|инструкция:/);
    }
    const bare = runNode(ARMORY, ['archive'], { cwd: tmp });
    assert.notEqual(bare.status, 0);
    assert.match(bare.stderr, /почему:/);
    assert.match(bare.stderr, /продолжить:/);

    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'goals', 'T1.md')));
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'archive', 'T1', 'meta.json')));
    assert.equal(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'T1')), false);

    // Сессия сброшена обратно в coordinator.
    const sessAfter = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessAfter.role, 'coordinator');
    assert.equal(sessAfter.taskId, null);

    // Проверка когеренции и QNC-журнала!
    const cohAfterArch = runNode(ARMORY, ['coherence'], { cwd: tmp });
    assert.equal(cohAfterArch.status, 0, cohAfterArch.stdout + cohAfterArch.stderr);
    const fCheck = runNode(FACTORY, ['check', '--dir', tmp], { cwd: tmp });
    assert.equal(fCheck.status, 0, fCheck.stdout + fCheck.stderr);
    assert.match(fCheck.stdout, /проблем 0/);
    const armoryEvents = fs.readFileSync(path.join(tmp, '.factory', 'journal.jsonl'), 'utf8').trim().split('\n')
      .map((l) => JSON.parse(l)).filter((e) => String(e.type || '').startsWith('armory.'));
    assert.ok(armoryEvents.length > 0, 'мост пишет события armory.* в журнал');
    assert.ok(armoryEvents.some((e) => e.data?.task === 'T1'), 'события задачи несут её id, а не null');
  }

  // 9. Единый регламент в `balanced` + эвал-гейты на каждом шаге (0 слайсов, непокрытый DoD, прыжок todo->done, stop_check):
  {
    assert.equal(runNode(ARMORY, ['session', 'profile', '--to', 'balanced', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Гейт 1: stop_check при правках без привязанной задачи (taskId=null) громко предупреждает!
    assert.equal(runNode(HOOK, ['after-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/orphan.mjs', workspace_roots: [tmp] },
    }).status, 0);
    const stopNoTask = runNode(HOOK, ['stop', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { workspace_roots: [tmp] },
    });
    assert.equal(stopNoTask.status, 0);
    assert.match(JSON.parse(stopNoTask.stdout.trim()).additional_context, /без привязанной задачи/);

    // Гейт 2: нельзя перевести в hot без слайсов (0 слайсов = отбивка)!
    assert.notEqual(runNode(ARMORY, [
      'new', 'T_NOSLICE',
      '--title', 'No slice task',
      '--scope', 'src/orphan.mjs',
      '--dod', 'DOD-NS|F-CORE|test|partial|src/orphan.mjs|',
      '--ready',
      '--session', 'worker-A',
    ], { cwd: tmp }).status, 0, 'задача с 0 слайсов не должна проходить ready-гейт');
    // Гейт 3: нельзя перевести в hot с непокрытым слайсами DoD!
    assert.notEqual(runNode(ARMORY, [
      'propose', '--task', 'T_NOSLICE',
      '--dod', 'DOD-NS2|F-CORE|test2|partial|src/orphan.mjs|',
      '--slice', 'SN1|Только один|src/orphan.mjs|DOD-NS|parallel|',
      '--ready',
      '--session', 'worker-A',
    ], { cwd: tmp }).status, 0, 'непокрытый слайсами DoD не должен проходить ready-гейт');
    assert.equal(runNode(ARMORY, ['drop', 'T_NOSLICE', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.equal(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'T_NOSLICE')), false, 'drop уносит папку задачи в archive');
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'archive', 'T_NOSLICE', 'meta.json'), 'utf8')).dropped, true);

    // Пакетный старт в balanced (`new ... --dod ... --slice ... --impact --ready --go`):
    const batch = runNode(ARMORY, [
      'new', 'T_BATCH',
      '--title', 'Batch fast task',
      '--scope', 'src/orphan.mjs',
      '--dod', 'DOD-B1|F-CORE|orphan exported|partial|src/orphan.mjs|',
      '--slice', 'SB1|Проверить экспорт|src/orphan.mjs|DOD-B1|parallel|',
      '--impact', '--ready', '--go',
      '--session', 'worker-A',
    ], { cwd: tmp });
    assert.equal(batch.status, 0, batch.stderr + batch.stdout);
    assert.match(batch.stdout, /<armory kind="impact"/);
    assert.match(batch.stdout, /readiness=hot phase=implement dod=1 slices=1/);

    const sessAfterGo = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessAfterGo.role, 'dev', '--go должен сразу переключить в dev');

    // Гейт 4: даже в balanced diffuse --confirm-review НЕ закрывает слайсы из todo в done без движения через review!
    const jumpBlocked = runNode(ARMORY, ['diffuse', '--task', 'T_BATCH', '--confirm-review', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(jumpBlocked.status, 0);
    assert.match(jumpBlocked.stdout, /status="needs_review"/);
    assert.match(jumpBlocked.stdout, /Слайсы не переведены в review/);
    assert.notEqual(runNode(ARMORY, ['archive', '--task', 'T_BATCH', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Пакетный перевод слайсов через `--slice all` -> review + diffuse --confirm-review + archive:
    assert.equal(runNode(ARMORY, ['slice', 'status', '--task', 'T_BATCH', '--slice', 'all', '--status', 'review', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    const batchOk = runNode(ARMORY, ['diffuse', '--task', 'T_BATCH', '--confirm-review', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(batchOk.status, 0);
    assert.match(batchOk.stdout, /status="ready_to_archive"/);
    assert.equal(runNode(ARMORY, ['archive', '--task', 'T_BATCH', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'goals', 'T_BATCH.md')));
  }

  // 10. Штатный выход по триггеру (`armory-exit`) + детект ручного удаления сессии (coherence_warn):
  {
    const exitHook = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'выключи армори и работай как обычный агент', workspace_roots: [tmp] },
    });
    assert.equal(exitHook.status, 0);
    const exitOut = JSON.parse(exitHook.stdout.trim());
    assert.equal(exitOut.continue, true);
    assert.match(exitOut.additional_context, /<armory kind="exit" active="false"/);
    assert.equal(fs.existsSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json')), false);
    assert.equal(fs.existsSync(path.join(tmp, '.armory', 'tick', 'worker-A.armed')), false);

    // После штатного выхода обычный промпт не получает ни тиков, ни предупреждений:
    const cleanNext = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'просто поправь readme', workspace_roots: [tmp] },
    });
    assert.equal(cleanNext.status, 0);
    assert.equal(JSON.parse(cleanNext.stdout.trim()).additional_context, undefined);

    // Теперь имитируем ручное удаление файла сессии без `session end`:
    assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'coordinator', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    fs.unlinkSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'));

    const stOrphan = runNode(ARMORY, ['status', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(stOrphan.status, 0);
    assert.match(stOrphan.stdout, /coherence_warning="orphaned_session"/);

    const warnOrphan = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'обычный запрос после ручного удаления файла', workspace_roots: [tmp] },
    });
    assert.equal(warnOrphan.status, 0);
    assert.match(JSON.parse(warnOrphan.stdout.trim()).additional_context, /<armory kind="coherence_warn" active="false"/);
  }

  // 11. Проектный конфиг armory_spec/config.json: перебивает дефолт хука, уступает явной просьбе при override=false и жёстко блокирует при override=true:
  {
    // 11.1 Конфиг (strict, override=false) перебивает дефолтный balanced в автостарте хука.
    assert.equal(runNode(ARMORY, ['config', 'set', '--profile', 'strict', '--override', 'false'], { cwd: tmp }).status, 0);
    const bootCfg = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'включи армори и начни задачу', workspace_roots: [tmp] },
    });
    assert.equal(bootCfg.status, 0);
    assert.match(JSON.parse(bootCfg.stdout.trim()).additional_context, /profile="strict"/, 'config.json должен перебивать дефолт хука');

    // 11.2 При override=false явная просьба переключить профиль в чате работает.
    const swRelaxed = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'переключи режим на relaxed', workspace_roots: [tmp] },
    });
    assert.equal(swRelaxed.status, 0);
    assert.match(JSON.parse(swRelaxed.stdout.trim()).additional_context, /profile_switched: normal/);
    assert.match(JSON.parse(swRelaxed.stdout.trim()).additional_context, /читается как normal/);
    const sessCfg1 = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-CFG.json'), 'utf8'));
    assert.equal(sessCfg1.profile, 'normal');

    // Ложное срабатывание ("поставь strict: true в tsconfig") не должно переключать профиль!
    const noFalseSwitch = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'поставь strict: true в tsconfig', workspace_roots: [tmp] },
    });
    assert.equal(noFalseSwitch.status, 0);
    const sessCfgFalse = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-CFG.json'), 'utf8'));
    assert.equal(sessCfgFalse.profile, 'normal', 'упоминание strict в коде не должно переключать профиль');

    // 11.3 При override=false явный запрос при автостарте тоже перебивает config.json:
    assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);
    const bootExplicit = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'используй armory в relaxed режиме', workspace_roots: [tmp] },
    });
    assert.equal(bootExplicit.status, 0);
    assert.match(JSON.parse(bootExplicit.stdout.trim()).additional_context, /profile="normal"/);
    assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);

    // 11.4 При override=true (strict) блокируется и стартовая просьба relaxed, и переключение в чате, и CLI, и правка config.json!
    assert.equal(runNode(ARMORY, ['config', 'set', '--profile', 'strict', '--override', 'true'], { cwd: tmp }).status, 0);
    const bootLocked = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'включи армори в relaxed режиме', workspace_roots: [tmp] },
    });
    assert.equal(bootLocked.status, 0);
    const bootLockedCtx = JSON.parse(bootLocked.stdout.trim()).additional_context;
    assert.match(bootLockedCtx, /profile="strict"/, 'override=true должен блокировать стартовый запрос relaxed');
    assert.match(bootLockedCtx, /config_override:/);

    const swLocked = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { prompt: 'переключи режим на relaxed', workspace_roots: [tmp] },
    });
    assert.equal(swLocked.status, 0);
    assert.match(JSON.parse(swLocked.stdout.trim()).additional_context, /override=true/);
    const sessLocked = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-CFG.json'), 'utf8'));
    assert.equal(sessLocked.profile, 'strict');

    assert.notEqual(runNode(ARMORY, ['session', 'profile', '--to', 'relaxed', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);
    assert.notEqual(runNode(ARMORY, ['config', 'set', '--override', 'false', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);
    const editCfgBlocked = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-CFG' },
      stdin: { file_path: 'armory_spec/config.json', workspace_roots: [tmp] },
    });
    assert.equal(editCfgBlocked.status, 2, 'правка armory_spec/config.json из активной сессии при override=true должна блокироваться');
    assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);

    // 11.5 Проверка requireDevPlan=always даже в balanced:
    assert.equal(runNode(ARMORY, ['config', 'set', '--profile', 'balanced', '--override', 'false', '--require-dev-plan', 'always'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'coordinator', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);
    assert.notEqual(runNode(ARMORY, [
      'new', 'T_NOPLAN',
      '--title', 'Task without dev plan',
      '--scope', 'src/orphan.mjs',
      '--dod', 'DOD-NP|F-CORE|orphan ok|partial|src/orphan.mjs|',
      '--slice', 'SNP1|Голый заголовок|src/orphan.mjs|DOD-NP|parallel|',
      '--ready',
      '--session', 'worker-CFG',
    ], { cwd: tmp }).status, 0, 'при requireDevPlan=always даже balanced должен блокировать ready без slice plan');
    assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'worker-CFG'], { cwd: tmp }).status, 0);
    fs.rmSync(path.join(tmp, 'armory_spec', 'tasks', 'T_NOPLAN'), { recursive: true, force: true });
  }

  // 12. Каскадные якоря `idom entry`, доменные шарды `domains/<domain>.json`, дерево `heal` по S(u,v) и HITL STOP при неоднозначности:
  {
    fs.mkdirSync(path.join(tmp, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'auth', 'index.mjs'), [
      '// @scope auth',
      '// @feature F-AUTH',
      "export * from './oauth.mjs';",
      '',
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(tmp, 'src', 'auth', 'oauth.mjs'), [
      '// @feature F-AUTH-OAUTH',
      '// @extern billing',
      'export class OAuthProvider {',
      '  // @dod DOD-1',
      '  verifyOAuthToken(tok) {',
      '    return Boolean(tok);',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf8');

    assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: tmp }).status, 0);
    const authShardFile = path.join(tmp, 'armory_spec', 'graph', 'domains', 'auth.json');
    assert.ok(fs.existsSync(authShardFile), 'должен появиться доменный шард auth.json');
    const authShard = JSON.parse(fs.readFileSync(authShardFile, 'utf8'));
    const methodNode = authShard.nodes.find((n) => n.id === 'ANCHOR:src/auth/oauth.mjs#OAuthProvider.verifyOAuthToken');
    assert.ok(methodNode, 'метод verifyOAuthToken должен быть извлечён в шард домена');
    assert.equal(methodNode.anchor.scope, 'auth', 'метод должен наследовать @scope auth от index.mjs (idom entry)');
    assert.equal(methodNode.anchor.feature, 'F-AUTH-OAUTH', 'метод должен наследовать @feature класса без дублирования');
    assert.deepEqual(methodNode.anchor.dod, ['DOD-1']);
    assert.equal(methodNode.anchor.parentAnchor, 'ANCHOR:src/auth/oauth.mjs#OAuthProvider');

    // Переименовываем oauth.mjs -> oauth_v2.mjs: coherence ловит разрыв, а coherence --heal лечит через auto_reattach (S >= 0.80):
    fs.renameSync(path.join(tmp, 'src', 'auth', 'oauth.mjs'), path.join(tmp, 'src', 'auth', 'oauth_v2.mjs'));
    fs.writeFileSync(path.join(tmp, 'src', 'auth', 'index.mjs'), [
      '// @scope auth',
      '// @feature F-AUTH',
      "export * from './oauth_v2.mjs';",
      '',
    ].join('\n'), 'utf8');
    const cohDetached = runNode(ARMORY, ['coherence'], { cwd: tmp });
    assert.notEqual(cohDetached.status, 0, 'coherence должен ловить оторванный узел при переименовании файла');
    assert.match(cohDetached.stdout, /auto_reattach ready/);

    const cohHeal = runNode(ARMORY, ['coherence', '--heal'], { cwd: tmp });
    assert.equal(cohHeal.status, 0, cohHeal.stdout + cohHeal.stderr);
    assert.match(cohHeal.stdout, /heal\(auto_reattach/);

    // Имитируем неоднозначность (два близких кандидата без DoD-якоря) -> HITL STOP (exit 3)!
    fs.writeFileSync(path.join(tmp, 'src', 'auth', 'oauth_v2.mjs'), [
      '// @feature F-AUTH-OAUTH',
      '// @extern billing',
      'export class OAuthProvider {',
      '  verifyOAuthTokenPrimary(tok) { return Boolean(tok); }',
      '  verifyOAuthTokenBackup(tok) { return Boolean(tok); }',
      '}',
      '',
    ].join('\n'), 'utf8');
    const cohHitl = runNode(ARMORY, ['coherence', '--heal'], { cwd: tmp });
    assert.equal(cohHitl.status, 3, 'неоднозначная привязка при heal должна давать HITL STOP (код 3)');
    assert.match(cohHitl.stdout, /<armory kind="heal_hitl" status="ambiguous"/);

    // Возвращаем чистый метод с DoD-1 для следующего шага:
    fs.writeFileSync(path.join(tmp, 'src', 'auth', 'oauth_v2.mjs'), [
      '// @feature F-AUTH-OAUTH',
      '// @extern billing',
      'export class OAuthProvider {',
      '  // @dod DOD-1',
      '  verifyOAuthToken(tok) {',
      '    return Boolean(tok);',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf8');
    assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: tmp }).status, 0);
  }

  // 13. Поэтапное SLAM-усыновление Orphans (discover --investigate + ground --investigate/--wild + гейт Canon/@extern):
  {
    fs.mkdirSync(path.join(tmp, 'src', 'legacy'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'legacy', 'util.mjs'), [
      "import { OAuthProvider } from '../auth/oauth_v2.mjs';",
      'export function runLegacyAuth() { return new OAuthProvider().verifyOAuthToken("1"); }',
      '',
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(tmp, 'src', 'pure_orphan.mjs'), 'export const pure = 42;\n', 'utf8');

    const discInv = runNode(ARMORY, ['discover', '--file', 'src/legacy/util.mjs', '--investigate'], { cwd: tmp });
    assert.equal(discInv.status, 0);
    assert.match(discInv.stdout, /src\/auth\/oauth_v2\.mjs/);
    assert.match(discInv.stdout, /extern=\[billing\]/);

    // В strict wild-усыновление файла рядом с @extern без --hitl-approve блокируется:
    assert.equal(runNode(ARMORY, ['config', 'set', '--profile', 'strict', '--override', 'false'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'explorer', '--profile', 'strict', '--session', 'worker-SLAM'], { cwd: tmp }).status, 0);
    assert.notEqual(runNode(ARMORY, [
      'ground', '--file', 'src/legacy/util.mjs', '--dod', 'DOD-LEG-1', '--feature', 'F-LEG', '--wild', '--session', 'worker-SLAM',
    ], { cwd: tmp }).status, 0, 'strict должен блокировать --wild рядом с @extern без HITL');

    // Через --investigate (и для pure_orphan через --wild) проходит и пишет origin в baseline/index.json:
    assert.equal(runNode(ARMORY, [
      'ground', '--file', 'src/legacy/util.mjs', '--dod', 'DOD-LEG-1', '--feature', 'F-LEG', '--investigate', '--session', 'worker-SLAM',
    ], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, [
      'ground', '--file', 'src/pure_orphan.mjs', '--dod', 'DOD-PURE-1', '--feature', 'F-PURE', '--wild', '--session', 'worker-SLAM',
    ], { cwd: tmp }).status, 0);

    const baseDoc = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'baseline', 'index.json'), 'utf8'));
    assert.equal(baseDoc.criteria.find((c) => c.id === 'DOD-LEG-1')?.origin, 'investigated');
    assert.equal(baseDoc.criteria.find((c) => c.id === 'DOD-PURE-1')?.origin, 'wild');
    assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'worker-SLAM'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['coherence'], { cwd: tmp }).status, 0);
  }

  // 14. 3-уровневое усыновление: Role Merge, принудительный воркфлоу в bootstrap/exit, Merkle-фичи, JSONL-рёбра и SHA-256 маркер когеренции:
  {
    fs.mkdirSync(path.join(tmp, 'doc'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'doc', 'roles.md'), '# Проектные роли\n- lead / developer / tester\n- auditor (внешний)\n', 'utf8');
    fs.mkdirSync(path.join(tmp, '.factory'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.factory', 'journal.jsonl'), JSON.stringify({ event: 'task', id: 'T1' }) + '\n', 'utf8');

    assert.equal(runNode(ARMORY, ['roles', 'merge', '--doc', 'doc/roles.md', '--absorb', 'dev=developer,designer', '--rule', 'dev=Соблюдать токены проекта'], { cwd: tmp }).status, 0);
    const rolesDoc = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'roles.json'), 'utf8'));
    assert.equal(rolesDoc.workflowOwner, 'armory');
    assert.deepEqual(rolesDoc.externalRoles, ['auditor', 'judge']);
    assert.ok(rolesDoc.mergedRoles.dev.absorbedProjectRoles.includes('designer'));
    assert.ok(rolesDoc.mergedRoles.dev.injectedRules.includes('Соблюдать токены проекта'));

    assert.equal(runNode(ARMORY, [
      'feature', 'add', '--id', 'F-ADOPT-1', '--title', 'Модуль усыновления', '--domain', 'legacy',
      '--dod', 'DOD-LEG-1', '--doc', 'doc/roles.md', '--file', 'src/legacy/util.mjs',
    ], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['feature', 'link', '--from', 'F-ADOPT-1', '--to', 'F-PURE', '--kind', 'depends_on'], { cwd: tmp }).status, 0);

    const featFile = path.join(tmp, 'armory_spec', 'features', 'F-ADOPT-1.json');
    assert.ok(fs.existsSync(featFile), 'должен появиться Merkle-файл фичи F-ADOPT-1.json');
    const featData = JSON.parse(fs.readFileSync(featFile, 'utf8'));
    assert.ok(featData.hash && featData.codeRefs[0].fileHash, 'фича должна иметь Merkle-хеш и fileHash исходника');

    const edgesText = fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'edges.jsonl'), 'utf8');
    assert.match(edgesText, /"from":"F-ADOPT-1","to":"F-PURE","kind":"depends_on"/);

    assert.equal(runNode(ARMORY, ['adopt', '--level', 'all', '--rehash'], { cwd: tmp }).status, 0);
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'history', 'adopted-runs.jsonl')), 'L3 должен записать телеметрию в adopted-runs.jsonl');

    // Проверяем принудительный переключатель воркфлоу в prompt-submit bootstrap и возврат проектного воркфлоу при exit:
    const bootRes = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      stdin: { prompt: 'используй армори', session_id: 'adopt-s1', workspace_roots: [tmp] },
    });
    assert.equal(bootRes.status, 0);
    assert.match(bootRes.stdout, /ПРИНУДИТЕЛЬНЫЙ ВОРКФЛОУ.*roles\.json/);

    // Изменение размеченного исходника без обновления хешей вызывает дрейф маркера когеренции (`drifted`):
    fs.appendFileSync(path.join(tmp, 'src', 'legacy', 'util.mjs'), '// edit outside cycle\n', 'utf8');
    const driftCoh = runNode(ARMORY, ['coherence'], { cwd: tmp });
    assert.equal(driftCoh.status, 0, driftCoh.stderr + driftCoh.stdout);
    assert.match(driftCoh.stdout, /kind="drift"/);
    assert.match(driftCoh.stdout, /src\/legacy\/util\.mjs/);

    const srcIdxDrift = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'sources.json'), 'utf8'));
    assert.equal(srcIdxDrift.coherenceState, 'clean', 'подсветка мутации не переписывает печать');

    // init ставит дрейф в очередь; строка модели рядом prune не трогается:
    const designDrafts = () => fs.readFileSync(path.join(tmp, 'armory_spec', 'drafts', 'design.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.match(runNode(ARMORY, ['init'], { cwd: tmp }).stdout, /src\/legacy\/util\.mjs/);
    assert.equal(runNode(ARMORY, ['draft', 'add', '--slice', 'design', '--key', 'model-note', '--file', 'src/legacy/util.mjs'], { cwd: tmp }).status, 0);
    assert.equal(designDrafts().find((r) => r.key === 'src/legacy/util.mjs')?.status, 'pending');

    // Пересъём хешей восстанавливает маркер `clean`:
    assert.equal(runNode(ARMORY, ['coherence', '--rehash-sources'], { cwd: tmp }).status, 0);
    const srcIdxClean = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'sources.json'), 'utf8'));
    assert.equal(srcIdxClean.coherenceState, 'clean');

    // Повторный init закрывает ушедшее расхождение (prune), строку модели оставляет открытой:
    assert.match(runNode(ARMORY, ['init'], { cwd: tmp }).stdout, /pruned="1"/);
    const prunedRow = designDrafts().find((r) => r.key === 'src/legacy/util.mjs');
    assert.equal(prunedRow.status, 'done');
    assert.match(prunedRow.reason, /^prune:/);
    assert.equal(designDrafts().find((r) => r.key === 'model-note')?.status, 'pending');
    assert.match(runNode(ARMORY, ['init'], { cwd: tmp }).stdout, /pruned="0"/);

    const exitRes = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      stdin: { prompt: 'отключи армори', session_id: 'adopt-s1', workspace_roots: [tmp] },
    });
    assert.equal(exitRes.status, 0);
    assert.match(exitRes.stdout, /Возвращён штатный воркфлоу проекта/);

    // Проверка CLI-поиска `query` по файлу, ID фичи и домену:
    const qFile = runNode(ARMORY, ['query', '--file', 'src/legacy/util.mjs'], { cwd: tmp });
    assert.equal(qFile.status, 0);
    assert.match(qFile.stdout, /F-ADOPT-1/);
    assert.match(qFile.stdout, /DOD-LEG-1/);
    assert.match(qFile.stdout, /marker=clean/);

    const qId = runNode(ARMORY, ['query', '--id', 'F-ADOPT-1'], { cwd: tmp });
    assert.equal(qId.status, 0);
    assert.match(qId.stdout, /depends_on.*F-PURE/);

    const qDom = runNode(ARMORY, ['query', '--domain', 'legacy'], { cwd: tmp });
    assert.equal(qDom.status, 0);
    assert.match(qDom.stdout, /CODE:src\/legacy\/util\.mjs/);

    // Проверяем, что triad.json — лёгкий индекс без массивов nodes/edges, а контент лежит в nodes.jsonl и edges.jsonl:
    const triadRaw = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'triad.json'), 'utf8'));
    assert.equal(triadRaw.nodes, undefined, 'triad.json не должен дублировать массив nodes');
    assert.equal(triadRaw.edges, undefined, 'triad.json не должен дублировать массив edges');
    assert.ok(triadRaw.stats && triadRaw.stats.nodes > 0, 'triad.json должен хранить stats');
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'graph', 'nodes.jsonl')), 'должен существовать nodes.jsonl');
  }

  // 15. Полный цикл производства: FSM переходов, драфт -> cold, пауза -> warm, archive -> reopen, подсказка next на доске:
  {
    const S = ['--session', 'worker-FSM'];
    assert.equal(runNode(ARMORY, ['config', 'set', '--profile', 'balanced', '--override', 'false', '--require-dev-plan', 'off'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'coordinator', ...S], { cwd: tmp }).status, 0);

    const fsmTable = runNode(ARMORY, ['task', 'fsm'], { cwd: tmp });
    assert.equal(fsmTable.status, 0);
    assert.match(fsmTable.stdout, /\| reopen \| archived \|/);

    // Нелегальные переходы: archive и run из propose/cold.
    assert.equal(runNode(ARMORY, ['new', 'T_FSM', '--title', 'FSM cycle', '--scope', 'src/fsm.mjs', ...S], { cwd: tmp }).status, 0);
    const archCold = runNode(ARMORY, ['archive', '--task', 'T_FSM', ...S], { cwd: tmp });
    assert.notEqual(archCold.status, 0, 'archive из cold должен запрещаться FSM');
    assert.match(archCold.stderr, /FSM: переход archive из phase=propose запрещён/);
    const promoteCold = runNode(ARMORY, ['promote', '--task', 'T_FSM', ...S], { cwd: tmp });
    assert.notEqual(promoteCold.status, 0, 'promote — тот же archive и тот же FSM');
    assert.match(promoteCold.stderr, /FSM: переход archive из phase=propose запрещён/);
    const runCold = runNode(ARMORY, ['run', '--task', 'T_FSM', ...S], { cwd: tmp });
    assert.notEqual(runCold.status, 0, 'run из propose/cold должен запрещаться FSM');
    assert.match(runCold.stderr, /ворота ready/);

    // Драфт задачи -> new --from-draft: задача в cold, драфт закрыт, повтор не плодит дубль.
    assert.equal(runNode(ARMORY, ['draft', 'add', '--slice', 'tasks', '--key', 'T_DRAFT', '--file', 'src/drafted.mjs', '--title', 'Задача из описания'], { cwd: tmp }).status, 0);
    const fromDraft = runNode(ARMORY, ['new', '--from-draft', 'T_DRAFT', ...S], { cwd: tmp });
    assert.equal(fromDraft.status, 0, fromDraft.stderr + fromDraft.stdout);
    assert.match(fromDraft.stdout, /next: armory-task-warm/);
    const draftMeta = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T_DRAFT', 'meta.json'), 'utf8'));
    assert.equal(draftMeta.readiness, 'cold');
    assert.equal(draftMeta.sourceDraft, 'T_DRAFT');
    assert.equal(draftMeta.title, 'Задача из описания');
    assert.ok(draftMeta.scope.includes('src/drafted.mjs'));
    const draftRows = fs.readFileSync(path.join(tmp, 'armory_spec', 'drafts', 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(draftRows.filter((r) => r.key === 'T_DRAFT').length, 1);
    assert.equal(draftRows.find((r) => r.key === 'T_DRAFT').status, 'done');
    assert.notEqual(runNode(ARMORY, ['new', '--from-draft', 'T_DRAFT', ...S], { cwd: tmp }).status, 0, 'повторный from-draft не должен заводить дубль');

    // Пауза -> run запрещён -> warm снимает паузу и выдаёт бриф прогрева.
    assert.equal(runNode(ARMORY, ['pause', 'T_DRAFT', ...S], { cwd: tmp }).status, 0);
    assert.notEqual(runNode(ARMORY, ['diffuse', '--task', 'T_DRAFT', ...S], { cwd: tmp }).status, 0);
    const slicePaused = runNode(ARMORY, ['slice', 'status', '--task', 'T_DRAFT', '--slice', 'S1', '--status', 'doing', ...S], { cwd: tmp });
    assert.notEqual(slicePaused.status, 0, 'слайс задачи на паузе не уходит в работу');
    assert.match(slicePaused.stderr, /на паузе/);
    const warmRes = runNode(ARMORY, ['warm', 'T_DRAFT', ...S], { cwd: tmp });
    assert.equal(warmRes.status, 0, warmRes.stderr + warmRes.stdout);
    assert.match(warmRes.stdout, /<armory kind="warm"/);
    assert.match(warmRes.stdout, /next: armory-task-warm/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T_DRAFT', 'meta.json'), 'utf8')).paused, false);

    // Полный проход T_FSM до archive, доска показывает next.
    const goRes = runNode(ARMORY, [
      'propose', '--task', 'T_FSM',
      '--dod', 'DOD-F1|F-FSM|цикл пройден|partial|src/fsm.mjs|',
      '--slice', 'SF1|Шаг цикла|src/fsm.mjs|DOD-F1|parallel|',
      '--ready', '--go', ...S,
    ], { cwd: tmp });
    assert.equal(goRes.status, 0, goRes.stderr + goRes.stdout);
    const boardFsm = runNode(ARMORY, ['board'], { cwd: tmp });
    assert.match(boardFsm.stdout, /T_FSM[\s\S]*?next: armory-dev/);
    assert.equal(runNode(ARMORY, ['slice', 'status', '--task', 'T_FSM', '--slice', 'all', '--status', 'review', ...S], { cwd: tmp }).status, 0);
    const handoff = runNode(ARMORY, ['handoff', '--task', 'T_FSM', '--to', 'diffuser', '--done', 'SF1 в review', '--need', 'вычитка DOD-F1', '--question', 'хватит ли одной пробы?', ...S], { cwd: tmp });
    assert.equal(handoff.status, 0, handoff.stderr + handoff.stdout);
    assert.match(handoff.stdout, /handoff: T_FSM dev -> diffuser/);
    const handoffs = fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T_FSM', 'handoffs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(handoffs.at(-1).questions, ['хватит ли одной пробы?']);
    assert.equal(handoffs.at(-1).need, 'вычитка DOD-F1');
    assert.ok(fs.readFileSync(path.join(tmp, '.factory', 'journal.jsonl'), 'utf8').includes('dev->diffuser: SF1 в review'), 'handoff виден в журнале фабрики');
    const diffFsm = runNode(ARMORY, ['diffuse', '--task', 'T_FSM', '--confirm-review', ...S], { cwd: tmp });
    assert.equal(diffFsm.status, 0, diffFsm.stderr + diffFsm.stdout);
    assert.equal(runNode(ARMORY, ['archive', '--task', 'T_FSM', ...S], { cwd: tmp }).status, 0);

    // Архивная задача не греется, а переоткрывается новой итерацией .r2 с parentTask.
    const warmArchived = runNode(ARMORY, ['warm', 'T_FSM', ...S], { cwd: tmp });
    assert.notEqual(warmArchived.status, 0);
    assert.match(warmArchived.stderr, /reopen T_FSM/);
    assert.notEqual(runNode(ARMORY, ['reopen', 'T_DRAFT', ...S], { cwd: tmp }).status, 0, 'reopen активной задачи запрещён');
    const reopenRes = runNode(ARMORY, ['reopen', 'T_FSM', '--reason', 'нужна доработка', ...S], { cwd: tmp });
    assert.equal(reopenRes.status, 0, reopenRes.stderr + reopenRes.stdout);
    assert.match(reopenRes.stdout, /<armory kind="reopen" task="T_FSM\.r2"/);
    assert.match(reopenRes.stdout, /parent=T_FSM \(armory_spec\/goals\/T_FSM\.md\)/);
    const r2 = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T_FSM.r2', 'meta.json'), 'utf8'));
    assert.equal(r2.parentTask, 'T_FSM');
    assert.deepEqual(r2.scope, ['src/fsm.mjs'], 'без --scope итерация наследует скоуп родителя');
    assert.equal(r2.readiness, 'cold');
    assert.ok(r2.blastRadius.includes('DOD-F1'), 'принятые DoD родителя должны попасть в blastRadius');
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'archive', 'T_FSM', 'meta.json')), 'архив родителя не трогается');

    assert.equal(runNode(ARMORY, ['session', 'end', ...S], { cwd: tmp }).status, 0);
  }

  // 16. Оверрайды трасс, оптика траверса, детерминизм графа, prune и API визуализатора (отдельный проект):
  {
    const t16 = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-selftest16-'));
    const w = (rel, body) => {
      fs.mkdirSync(path.dirname(path.join(t16, rel)), { recursive: true });
      fs.writeFileSync(path.join(t16, rel), body, 'utf8');
    };
    const readLines = (rel) => {
      const abs = path.join(t16, rel);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    };
    const graphSnapshot = () => {
      const dir = path.join(t16, 'armory_spec', 'graph');
      const out = {};
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const abs = path.join(d, e.name);
          if (e.isDirectory()) walk(abs); else out[path.relative(dir, abs)] = fs.readFileSync(abs, 'utf8');
        }
      };
      walk(dir);
      return out;
    };
    try {
      w('src/app.mjs', 'export const app = 1;\n');
      w('src/old.mjs', 'export const old = 1;\n');
      w('src/gen/out.mjs', 'export const gen = 1;\n');
      w('.hidden/secret.mjs', 'export const hidden = 1;\n');
      w('node_modules/pkg/index.mjs', 'export default 1;\n');
      w('tools/armory-fake.mjs', 'export const engine = 1;\n');
      assert.equal(runNode(ARMORY, ['init'], { cwd: t16 }).status, 0);

      // Мерж: проект (workflow) -> роль -> трасса скилла; вставки встают рядом с locked-шагами.
      w('armory_spec/overrides/workflow.md', 'Каждый шаг пиши в журнал команды.\n');
      w('armory_spec/overrides/roles/dev.md', '---\nmode: merge\n---\n## after: probes\nОтправь метрику прогона в Prometheus pushgateway.\n');
      w('armory_spec/overrides/traces/armory-dev.md', '## before: review\nПриложи ссылку на дашборд.\n');
      const show = runNode(ARMORY, ['trace', 'show', 'armory-dev'], { cwd: t16 });
      assert.equal(show.status, 0, show.stderr + show.stdout);
      assert.match(show.stdout, /слои: project\/workflow -> project\/role:dev -> project\/trace:armory-dev/);
      assert.match(show.stdout, /Каждый шаг пиши в журнал команды/);
      assert.match(show.stdout, /- probes \[locked\]\r?\n- \+ probes:after .*Prometheus/);
      assert.match(show.stdout, /\+ review:before .*дашборд[\s\S]*- review \[locked\]/);
      assert.match(runNode(ARMORY, ['trace', 'list'], { cwd: t16 }).stdout, /armory_spec\/overrides\/roles\/dev\.md/);

      // Каскад задачи: replace на уровне задачи отбрасывает проектный слой той же роли.
      const S16 = ['--session', 'w16'];
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'coordinator', ...S16], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['new', 'T16', '--title', 'Каскад', '--scope', 'src/app.mjs', ...S16], { cwd: t16 }).status, 0);
      w('armory_spec/tasks/T16/overrides/roles/dev.md', '---\nmode: replace\n---\n## after: probes\nДля T16 метрики пишем в decisions.md.\n');
      const showTask = runNode(ARMORY, ['trace', 'show', 'armory-dev', '--task', 'T16'], { cwd: t16 });
      assert.equal(showTask.status, 0, showTask.stderr + showTask.stdout);
      assert.match(showTask.stdout, /task:T16\/role:dev/);
      assert.match(showTask.stdout, /decisions\.md/);
      assert.doesNotMatch(showTask.stdout, /Prometheus/, 'replace задачи должен отбросить проектный roles/dev.md');

      // Locked-шаг: remove запрещён и в trace check, и в coherence.
      w('armory_spec/overrides/traces/armory-diffuse.md', '## remove: archive\n');
      const badCheck = runNode(ARMORY, ['trace', 'check'], { cwd: t16 });
      assert.notEqual(badCheck.status, 0);
      assert.match(badCheck.stdout, /«archive» locked — remove запрещён/);
      const badCoh = runNode(ARMORY, ['coherence'], { cwd: t16 });
      assert.match(badCoh.stdout + badCoh.stderr, /overrides: .*locked/);
      fs.rmSync(path.join(t16, 'armory_spec', 'overrides', 'traces', 'armory-diffuse.md'));
      assert.equal(runNode(ARMORY, ['trace', 'check'], { cwd: t16 }).status, 0);

      // Хук: строка overrides в брифе, один overrides_updated после правки, дальше тишина.
      const tick = () => {
        const r = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
          cwd: t16,
          env: { ARMORY_SESSION_ID: 'w16' },
          stdin: { prompt: 'продолжай', workspace_roots: [t16] },
        });
        assert.equal(r.status, 0, r.stderr);
        return JSON.parse(r.stdout.trim()).additional_context || '';
      };
      assert.match(tick(), /overrides: .*журнал команды/);
      w('armory_spec/overrides/workflow.md', 'Каждый шаг пиши в журнал команды и в Loki.\n');
      assert.match(tick(), /overrides_updated: .*Loki/);
      assert.doesNotMatch(tick(), /overrides_updated/);

      // Политика: dev не правит оверрайды из сессии, architect — правит.
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'dev', '--session', 'd16'], { cwd: t16 }).status, 0);
      const devDeny = runNode(POLICY, ['--file', 'armory_spec/overrides/workflow.md', '--session', 'd16'], { cwd: t16 });
      assert.notEqual(devDeny.status, 0, 'dev не должен править оверрайды');
      assert.match(devDeny.stdout + devDeny.stderr, /оверрайд трасс/);
      assert.notEqual(runNode(POLICY, ['--file', 'armory_spec/tasks/T16/overrides/roles/dev.md', '--session', 'd16'], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['session', 'end', '--session', 'd16'], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'architect', ...S16], { cwd: t16 }).status, 0);
      assert.equal(runNode(POLICY, ['--file', 'armory_spec/overrides/workflow.md', ...S16], { cwd: t16 }).status, 0, 'architect правит оверрайды');
      assert.equal(runNode(ARMORY, ['session', 'end', ...S16], { cwd: t16 }).status, 0);

      // Оптика: встроенный дефолт + traversal.md (exclude прячет, include возвращает скрытое).
      w('armory_spec/overrides/traversal.md', '---\nexclude:\n  - src/gen/**\ninclude:\n  - .hidden/secret.mjs\n---\nДомен — смысловая область проекта.\n');
      assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: t16 }).status, 0);
      const codeIds = readLines('armory_spec/graph/nodes.jsonl').filter((n) => n.slice === 'code_scope').map((n) => n.id);
      assert.ok(codeIds.includes('CODE:src/app.mjs'));
      assert.ok(codeIds.includes('CODE:.hidden/secret.mjs'), 'include возвращает файл из скрытой папки');
      for (const gone of ['CODE:src/gen/out.mjs', 'CODE:node_modules/pkg/index.mjs', 'CODE:tools/armory-fake.mjs']) {
        assert.ok(!codeIds.includes(gone), `${gone} должен быть вне оптики`);
      }
      const engineAdd = runNode(ARMORY, ['feature', 'add', '--id', 'F-ENG', '--file', 'tools/armory-fake.mjs'], { cwd: t16 });
      assert.notEqual(engineAdd.status, 0, 'файл движка не размечается');
      assert.match(engineAdd.stderr, /вне оптики траверса/);
      w('armory_spec/overrides/traversal.md', '---\nexclude:\n  - src/gen/**\ninclude:\n  - .hidden/secret.mjs\n  - tools/armory-fake.mjs\n---\n');
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-ENG', '--file', 'tools/armory-fake.mjs'], { cwd: t16 }).status, 0, 'include возвращает файл движка осознанно');
      assert.equal(runNode(ARMORY, ['feature', 'remove', '--id', 'F-ENG'], { cwd: t16 }).status, 0);

      // Детерминизм: повторная пересборка не меняет ни байта, у triad-рёбер нет ts.
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-P', '--title', 'Prune', '--file', 'src/app.mjs', '--file', 'src/old.mjs'], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: t16 }).status, 0);
      const snap1 = graphSnapshot();
      assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['coherence', '--rehash-sources'], { cwd: t16 }).status, 0);
      assert.equal(runNode(ARMORY, ['graph', 'init'], { cwd: t16 }).status, 0);
      assert.deepEqual(graphSnapshot(), snap1, 'повторная пересборка графа должна давать нулевой diff');
      const triadEdges = readLines('armory_spec/graph/edges.jsonl').filter((e) => e.source === 'triad');
      assert.ok(triadEdges.length > 0 && triadEdges.every((e) => e.ts === undefined), 'у рёбер source=triad нет ts');
      const scopeImpl = triadEdges.filter((e) => e.from === 'F-P' && e.to === 'CODE:src/app.mjs');
      assert.deepEqual(scopeImpl.map((e) => e.kind), ['implements'], 'нет дубля scope + implements');

      // Prune: codeRef на файл вне оптики уходит (dry-run ничего не трогает), DoD без фичи встаёт драфтом.
      w('armory_spec/overrides/traversal.md', '---\nexclude:\n  - src/gen/**\n  - src/old.mjs\ninclude:\n  - .hidden/secret.mjs\n---\n');
      const dry = runNode(ARMORY, ['prune', '--dry-run'], { cwd: t16 });
      assert.equal(dry.status, 0, dry.stderr);
      assert.match(dry.stdout, /coderef_excluded: F-P -> src\/old\.mjs/);
      const featP = () => JSON.parse(fs.readFileSync(path.join(t16, 'armory_spec', 'features', 'F-P.json'), 'utf8'));
      assert.ok(featP().codeRefs.some((c) => c.file === 'src/old.mjs'), 'dry-run не меняет фичу');
      assert.equal(runNode(ARMORY, ['prune'], { cwd: t16 }).status, 0);
      assert.ok(!featP().codeRefs.some((c) => c.file === 'src/old.mjs'));
      assert.ok(readLines('armory_spec/history/prune.jsonl').some((r) => r.kind === 'coderef_excluded' && String(r.target).includes('src/old.mjs')), 'след prune в history/prune.jsonl');
      assert.equal(runNode(ARMORY, ['ground', '--dod', 'DOD-GHOST', '--feature', 'F-GHOST', '--file', 'src/app.mjs', '--investigate'], { cwd: t16 }).status, 0);
      const ghost = readLines('armory_spec/drafts/features.jsonl').find((r) => r.key === 'dod:DOD-GHOST');
      assert.ok(ghost && ghost.origin === 'prune' && ghost.status === 'pending', 'DoD без фичи — драфт origin=prune');

      // API визуализатора: граф, карточка, 404, read-only, SSE hello.
      const { createVizServer } = await import(new URL('./armory-viz.mjs', import.meta.url));
      const server = createVizServer(t16, { pollMs: 50 });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const g = await (await fetch(`${base}/api/graph`)).json();
        assert.ok(g.rootHash && g.nodes.some((n) => n.id === 'F-P'));
        const card = await (await fetch(`${base}/api/node/F-P`)).json();
        assert.ok(card.outgoing.some((e) => e.to === 'CODE:src/app.mjs' && e.kind === 'implements'));
        assert.equal(card.artifact.id, 'F-P');
        assert.equal((await fetch(`${base}/api/node/NOPE`)).status, 404);
        assert.equal((await fetch(`${base}/api/graph`, { method: 'POST' })).status, 405);
        assert.match(await (await fetch(`${base}/`)).text(), /cytoscape/);
        const ctrl = new AbortController();
        const sse = await fetch(`${base}/api/events`, { signal: ctrl.signal });
        const first = await sse.body.getReader().read();
        assert.match(Buffer.from(first.value).toString('utf8'), /event: hello/);
        ctrl.abort();
      } finally {
        await new Promise((r) => server.close(r));
      }

      // CLI-дверь `graph serve`: поднимается на свободном порту и гасится по SIGTERM без хвостов.
      const served = spawn(process.execPath, [ARMORY, 'graph', 'serve', '--port', '0'], { cwd: t16, stdio: ['ignore', 'pipe', 'pipe'] });
      try {
        const url = await new Promise((resolve, reject) => {
          let out = '';
          const timer = setTimeout(() => reject(new Error(`graph serve не поднялся: ${out}`)), 15000);
          served.stdout.on('data', (chunk) => {
            out += chunk;
            const m = out.match(/graph serve: (http:\/\/127\.0\.0\.1:\d+\/)/);
            if (m) { clearTimeout(timer); resolve(m[1]); }
          });
          served.once('exit', (code) => { clearTimeout(timer); reject(new Error(`graph serve вышел (${code}): ${out}`)); });
        });
        assert.ok((await (await fetch(`${url}api/graph`)).json()).nodes.length);
      } finally {
        const exited = new Promise((r) => served.once('exit', (code, signal) => r({ code, signal })));
        served.kill('SIGTERM');
        const { code } = await exited;
        assert.equal(code, 0, 'graph serve гасится по SIGTERM штатно');
      }
    } finally {
      fs.rmSync(t16, { recursive: true, force: true });
    }
  }

  // 17. N1: отпечаток, дельта, одно уведомление, переименование, rehash только дельты.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-n1-'));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Serenity',
      GIT_AUTHOR_EMAIL: 'alter4444@gmail.com',
      GIT_COMMITTER_NAME: 'Serenity',
      GIT_COMMITTER_EMAIL: 'alter4444@gmail.com',
    };
    const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv });
    try {
      assert.equal(git(['init']).status, 0);
      fs.writeFileSync(path.join(repo, 'kept.mjs'), 'export const kept = 1;\n', 'utf8');
      assert.equal(git(['add', 'kept.mjs']).status, 0);
      assert.equal(git(['commit', '-m', 'base']).status, 0, git(['commit', '-m', 'base']).stderr);
      ensureArmoryLayout(repo);
      writeFeature(repo, {
        id: 'F-N1', title: 'N1', domain: 'core', status: 'baseline', origin: 'planned',
        summary: '', canonRefs: [], docs: [], dodIds: [], codeRefs: [{ file: 'kept.mjs', anchorId: null, symbol: null, fileHash: 'stale-hash-not-recomputed' }], dependsOn: [], hash: null, updatedAt: new Date().toISOString(),
      });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'graph', 'sources.json'), JSON.stringify({
        schemaVersion: '1.0.0',
        updatedAt: new Date().toISOString(),
        coherenceState: 'clean',
        sourcesRootHash: 'seed',
        featuresRootHash: 'seed',
        edgesHash: 'seed',
        roleMergeHash: null,
        driftedFiles: [],
        files: { 'kept.mjs': { sha256: 'stale-hash-not-recomputed', kind: 'code', refs: ['F-N1'] } },
      }, null, 2));
      markIndexedAtHead(repo);

      fs.writeFileSync(path.join(repo, 'added.mjs'), 'export const added = 1;\n', 'utf8');
      const first = fingerprintState(repo);
      fs.writeFileSync(path.join(repo, 'added.mjs'), 'export const added = 2;\n', 'utf8');
      const second = fingerprintState(repo);
      assert.notEqual(second.fingerprint, first.fingerprint, 'повторная правка уже грязного файла меняет отпечаток');

      const tick = refreshIndex(repo);
      assert.match(tick.notice, /без владельца/);
      const again = refreshIndex(repo);
      assert.equal(again.changed, false, 'тот же отпечаток — одно уведомление, без повтора');

      assert.equal(git(['add', 'added.mjs']).status, 0);
      assert.equal(git(['commit', '-m', 'add']).status, 0);
      const delta = computeDelta(repo);
      assert.ok(delta.entries.some((entry) => entry.path === 'added.mjs'), 'новый файл есть в дельте');
      const snap = syncSourcesSnapshot(repo, { rehash: true, only: ['added.mjs'] });
      assert.ok(snap.hashedPaths.includes('added.mjs'));
      assert.ok(!snap.hashedPaths.includes('kept.mjs'), 'archive не перехеширует файл вне дельты');
      assert.equal(snap.files['kept.mjs'].sha256, 'stale-hash-not-recomputed');
      attachDeltaToFeature(repo, 'F-N1', ['added.mjs']);
      const feat = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-N1.json'), 'utf8'));
      assert.ok(feat.codeRefs.some((cr) => cr.file === 'added.mjs'), 'новый файл привязан к фиче');

      markIndexedAtHead(repo);
      const idx = readIndex(repo);
      idx.edges = [{ from: 'added.mjs', to: 'F-N1', kind: 'implements' }];
      fs.writeFileSync(path.join(repo, '.armory', 'cache', 'index', 'state.json'), JSON.stringify(idx));
      assert.equal(git(['mv', 'added.mjs', 'renamed.mjs']).status, 0);
      assert.equal(git(['commit', '-m', 'rename']).status, 0);
      const renamed = computeDelta(repo);
      assert.ok(renamed.entries.some((entry) => entry.type === 'R' && entry.path === 'renamed.mjs'), 'переименование видно как R');
      refreshIndex(repo);
      const after = readIndex(repo);
      assert.ok(after.edges.some((edge) => edge.from === 'renamed.mjs'), 'ребро переехало на новый путь');
      const feat2 = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-N1.json'), 'utf8'));
      assert.ok(feat2.codeRefs.some((cr) => cr.file === 'renamed.mjs'), 'codeRef переехал вместе с файлом');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 18. S2: shell-обход Canon из dev даёт цель tamper, archive ждёт, architect цель не плодит.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-s2-'));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Serenity',
      GIT_AUTHOR_EMAIL: 'alter4444@gmail.com',
      GIT_COMMITTER_NAME: 'Serenity',
      GIT_COMMITTER_EMAIL: 'alter4444@gmail.com',
    };
    const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv });
    try {
      assert.equal(git(['init']).status, 0);
      ensureArmoryLayout(repo);
      fs.mkdirSync(path.join(repo, 'armory_spec', 'canon'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'canon', 'rules.json'), '{"rules":[]}\n', 'utf8');
      assert.equal(git(['add', 'armory_spec']).status, 0);
      assert.equal(git(['commit', '-m', 'canon']).status, 0);
      writeSnapshot(repo);
      const now = new Date().toISOString();
      writeSession(repo, {
        schemaVersion: '1', sessionId: 'dev1', harness: 'cli', role: 'dev', status: 'busy', statusReason: '',
        blockedBy: null, taskId: 'T1', phase: 'diffuse', profile: 'normal', strict: false, gates: 'auto',
        activeSkill: 'armory-dev', seq: 1, injectedSeq: 1, canonHash: null, seenCanon: [], overridesHash: null,
        lastBusAt: null, tickCount: 1, editsSinceLastRun: 0, startedAt: now, lastCheckAt: null, lastJournalAt: null, lastCompactAt: null,
      });
      writeTaskMeta(repo, {
        schemaVersion: '1', id: 'T1', title: 'S2', phase: 'diffuse', readiness: 'hot', paused: false, dropped: false,
        featureRefs: [], dodIds: [], scope: [], canonRefs: [], blastRadius: [], slices: [], hitlDecisions: [],
        shadowedReport: [], parentTask: null, sourceDraft: null, updatedAt: now,
      });
      fs.appendFileSync(path.join(repo, 'armory_spec', 'canon', 'rules.json'), '\n');
      const hooked = runNode(HOOK, ['after-tool', '--harness', 'cursor'], {
        cwd: repo,
        env: { ARMORY_SESSION_ID: 'dev1' },
        stdin: { command: 'node -e "/* обход */"' },
      });
      assert.equal(hooked.status, 0);
      assert.match(hooked.stdout, /tamper/);
      assert.match(hooked.stdout, /почему:/);
      const goals = fs.readdirSync(path.join(repo, 'armory_spec', 'process')).filter((name) => name.endsWith('.json'));
      assert.equal(goals.length, 1);
      assert.deepEqual(diffSnapshot(repo).map((c) => c.path), ['armory_spec/canon/rules.json'], 'файл цели, записанный движком, не новая правка');
      runNode(HOOK, ['after-tool', '--harness', 'cursor'], { cwd: repo, env: { ARMORY_SESSION_ID: 'dev1' }, stdin: { command: 'node -v' } });
      assert.equal(fs.readdirSync(path.join(repo, 'armory_spec', 'process')).filter((name) => name.endsWith('.json')).length, 1, 'цель не порождает каскад целей');
      const blocked = runNode(ARMORY, ['archive', '--task', 'T1', '--session', 'dev1'], { cwd: repo });
      assert.notEqual(blocked.status, 0);
      assert.match(blocked.stderr, /tamper/);
      writeSession(repo, {
        schemaVersion: '1', sessionId: 'arch', harness: 'cli', role: 'architect', status: 'busy', statusReason: '',
        blockedBy: null, taskId: null, phase: null, profile: 'normal', strict: false, gates: 'auto',
        activeSkill: 'armory-architect', seq: 1, injectedSeq: 1, canonHash: null, seenCanon: [], overridesHash: null,
        lastBusAt: null, tickCount: 1, editsSinceLastRun: 0, startedAt: now, lastCheckAt: null, lastJournalAt: null, lastCompactAt: null,
      });
      fs.appendFileSync(path.join(repo, 'armory_spec', 'canon', 'rules.json'), '\n');
      runNode(HOOK, ['after-tool', '--harness', 'cursor'], { cwd: repo, env: { ARMORY_SESSION_ID: 'arch' }, stdin: {} });
      const still = fs.readdirSync(path.join(repo, 'armory_spec', 'process')).filter((name) => name.endsWith('.json'));
      assert.equal(still.length, 1, 'architect обновляет снимок и не заводит вторую цель');

      // process done: rejected не переснимает снимок и говорит, что делать с правкой; accepted переснимает.
      const processDir = path.join(repo, 'armory_spec', 'process');
      const openGoals = () => fs.readdirSync(processDir).filter((n) => n.endsWith('.json'))
        .map((n) => JSON.parse(fs.readFileSync(path.join(processDir, n), 'utf8'))).filter((g) => g.status === 'open');
      const devTick = () => runNode(HOOK, ['after-tool', '--harness', 'cursor'], { cwd: repo, env: { ARMORY_SESSION_ID: 'dev1' }, stdin: { command: 'node -v' } });
      fs.appendFileSync(path.join(repo, 'armory_spec', 'canon', 'rules.json'), '\n');
      devTick();
      const [first] = openGoals();
      assert.ok(first, 'новая правка из dev снова открывает цель');
      const rejected = runNode(ARMORY, ['process', 'done', first.id, '--resolution', 'rejected', '--session', 'arch'], { cwd: repo });
      assert.equal(rejected.status, 0, rejected.stderr + rejected.stdout);
      assert.match(rejected.stdout, /снимок не переснят[\s\S]*--resolution accepted/);
      assert.equal(openGoals().length, 0);
      devTick();
      const [again] = openGoals();
      assert.ok(again, 'отклонённая правка, оставшаяся в дереве, открывается снова');
      assert.equal(runNode(ARMORY, ['process', 'done', again.id, '--resolution', 'accepted', '--session', 'arch'], { cwd: repo }).status, 0);
      devTick();
      assert.equal(openGoals().length, 0, 'принятая правка вошла в снимок');
      const off = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-s2-off-'));
      try {
        ensureArmoryLayout(off);
        fs.writeFileSync(path.join(off, 'ARMORY.md'), '# x\n', 'utf8');
        writeSnapshot(off);
        fs.appendFileSync(path.join(off, 'ARMORY.md'), '\n');
        runNode(HOOK, ['after-tool', '--harness', 'cursor'], { cwd: off, stdin: {} });
        assert.ok(tamperBlock(off, 'ready', 'NEXT'), 'правка вне сессии блокирует ready');
      } finally {
        fs.rmSync(off, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 19. S3: слабая проба, коды выхода, redGreen, грязное дерево, тёмная зона.
  {
    assert.equal(computeStrength({ kind: 'probe', probeRef: null }), 'none');
    assert.equal(computeStrength({ kind: 'verbal', probeRef: null }), 'weak');
    assert.equal(computeStrength({ kind: 'probe', probeRef: 'p.mjs', confirmedMiss: true, touches: 'true', probeShared: 1, basis: 'promise' }), 'weak');
    assert.equal(computeStrength({ kind: 'probe', probeRef: 'p.mjs', touches: 'true', probeShared: 2, basis: 'promise' }), 'weak');
    assert.equal(computeStrength({ kind: 'probe', probeRef: 'p.mjs', touches: 'false', probeShared: 1, basis: 'promise', redGreen: true }), 'weak');
    assert.equal(computeStrength({ kind: 'probe', probeRef: 'p.mjs', touches: 'true', probeShared: 1, basis: 'promise', redGreen: true, mutationScore: 0.1 }), 'strong');
    assert.equal(computeStrength({ kind: 'probe', probeRef: 'p.mjs', touches: 'true', probeShared: 1, basis: 'promise', redGreen: false }), 'medium');

    // Предупреждение о ручном coverage: не на значения, которые пишет сам propose.
    // Selftest сам кладёт partial во временную папку, поэтому stderr перехватываем:
    // иначе CI видит ложный WARN, хотя живая разметка baseline держит только full.
    {
      const legacy = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-coverage-'));
      const warned = path.join(legacy, '.armory', 'state', 'legacy-coverage.warned');
      const captured = [];
      const originalError = console.error;
      console.error = (...args) => { captured.push(args.map(String).join(' ')); };
      try {
        warnLegacyCoverage(legacy, [{ coverage: 'full' }, { coverage: 'manual' }]);
        assert.equal(fs.existsSync(warned), false, 'default full и manual не устаревшие');
        assert.equal(captured.length, 0, 'full и manual не печатают предупреждение');
        warnLegacyCoverage(legacy, [{ coverage: 'partial' }]);
        assert.equal(fs.existsSync(warned), true, 'ручной partial игнорируется и о нём предупреждают');
        assert.match(captured.join('\n'), /поле coverage в разметке устарело и игнорируется/);
      } finally {
        console.error = originalError;
        fs.rmSync(legacy, { recursive: true, force: true });
      }
    }

    const crash = classifyProbeOutput(1, '', 'ReferenceError: x is not defined\n    at p.mjs:1');
    assert.equal(crash.klass, 'probe_error');
    assert.equal(crash.honestRed, false);
    assert.equal(classifyProbeOutput(1, '', 'FAIL: нет реализации').klass, 'fail');
    assert.equal(classifyProbeOutput(0, '', '').klass, 'pass');
    assert.equal(classifyProbeOutput(2, '', 'probe_error: нет модуля').klass, 'probe_error');

    const shot = { probe: 'p.mjs', probeHash: 'aaa', exitCode: 1, klass: 'fail' };
    assert.equal(resolveRedGreen(shot, 'aaa', 0), true);
    assert.equal(resolveRedGreen(shot, 'bbb', 0), false, 'правка пробы после hot сжигает redGreen');

    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-s3-'));
    const git = (args) => spawnSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 'Serenity', GIT_AUTHOR_EMAIL: 'alter4444@gmail.com', GIT_COMMITTER_NAME: 'Serenity', GIT_COMMITTER_EMAIL: 'alter4444@gmail.com' },
    });
    try {
      assert.equal(git(['init']).status, 0);
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'kept.mjs'), 'export const kept = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'stray.mjs'), 'export const stray = 1;\n', 'utf8');
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'proposer', '--session', 's3'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['new', 'T3', '--title', 'weak', '--scope', 'src/stray.mjs', '--session', 's3'], { cwd: repo }).status, 0);
      fs.mkdirSync(path.join(repo, 'armory_spec', 'tasks', 'T3', 'probes'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'tasks', 'T3', 'probes', 'empty.mjs'), 'process.exit(0);\n', 'utf8');
      const weak = runNode(ARMORY, ['propose', '--task', 'T3', '--dod', 'DOD-W|F-W|пустая|full|src/kept.mjs|armory_spec/tasks/T3/probes/empty.mjs', '--session', 's3'], { cwd: repo });
      assert.equal(weak.status, 0, weak.stderr);
      assert.match(weak.stderr, /probeTouchesScope=false/);
      const view = annotateCriterion(repo, {
        probeRef: 'armory_spec/tasks/T3/probes/empty.mjs',
        scope: ['src/kept.mjs'],
        coverage: 'full',
      }, [{ probeRef: 'armory_spec/tasks/T3/probes/empty.mjs' }]);
      assert.equal(view.touches, 'false');
      assert.equal(view.strength, 'weak');
      assert.equal(runNode(ARMORY, ['session', 'profile', '--to', 'strict', '--session', 's3'], { cwd: repo }).status, 0);
      const denied = runNode(ARMORY, ['propose', '--task', 'T3', '--dod', 'DOD-S|F-W|пустая strict|full|src/kept.mjs|armory_spec/tasks/T3/probes/empty.mjs', '--session', 's3'], { cwd: repo });
      assert.notEqual(denied.status, 0);
      assert.match(denied.stderr, /probeTouchesScope=false/);
      assert.equal(runNode(ARMORY, ['session', 'profile', '--to', 'normal', '--session', 's3'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['slice', '--task', 'T3', '--slice', 'S1|пусто|src/stray.mjs|DOD-W|parallel|'], { cwd: repo }).status, 0);
      assert.equal(git(['add', '-A']).status, 0);
      assert.equal(git(['commit', '-m', 'base']).status, 0);
      fs.writeFileSync(path.join(repo, 'extra.txt'), 'dirt\n', 'utf8');
      const dirty = runNode(ARMORY, ['ready', '--task', 'T3', '--session', 's3'], { cwd: repo });
      assert.notEqual(dirty.status, 0);
      assert.match(dirty.stderr, /extra\.txt/);
      const metaDirty = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T3', 'meta.json'), 'utf8'));
      assert.notEqual(metaDirty.readiness, 'hot');
      assert.equal(metaDirty.readyAt, null);
      fs.rmSync(path.join(repo, 'extra.txt'));
      const hot = runNode(ARMORY, ['ready', '--task', 'T3', '--session', 's3'], { cwd: repo });
      assert.equal(hot.status, 0, hot.stderr + hot.stdout);
      assert.match(hot.stderr, /ничего не проверяет до реализации/);
      assert.match(hot.stdout, /усыновить src\/stray\.mjs/);
      const metaHot = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T3', 'meta.json'), 'utf8'));
      assert.ok(metaHot.readyAt);
      assert.equal(metaHot.probeEvidence[0].klass, 'pass');
      const boom = path.join(repo, 'armory_spec', 'tasks', 'T3', 'probes', 'boom.mjs');
      fs.writeFileSync(boom, 'throw new ReferenceError("boom");\n', 'utf8');
      const ran = runProbeFile(repo, 'armory_spec/tasks/T3/probes/boom.mjs');
      assert.equal(ran.klass, 'probe_error');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 20. S1: соседний Baseline красный, досье называет DoD и файл, кеш соседа сбрасывается, лестница поднимается.
  {
    const level = selectLevel({ signals: [{ name: 'drift' }, { name: 'api' }, { name: 'data' }] });
    assert.equal(level.level, 'L2');
    assert.equal(level.verified, false);
    assert.equal(selectLevel({ signals: [], profile: 'strict' }).level, 'L1');

    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-s1-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const mark = "ok";\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'b.mjs'), 'export const b = 1;\n', 'utf8');
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'proposer', '--session', 's1'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-A', '--title', 'A', '--file', 'src/a.mjs'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-B', '--title', 'B', '--file', 'src/b.mjs', '--depends', 'F-A'], { cwd: repo }).status, 0);
      fs.mkdirSync(path.join(repo, 'probes'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'probes', 'b.mjs'), "import fs from 'node:fs'; const t = fs.readFileSync('src/a.mjs','utf8'); if (t.includes('broken')) { console.error('FAIL: neighbor'); process.exit(1); } process.exit(0);\n", 'utf8');
      assert.equal(runNode(ARMORY, ['ground', '--dod', 'DOD-B', '--feature', 'F-B', '--file', 'src/a.mjs', '--probe', 'probes/b.mjs', '--statement', 'сосед жив', '--session', 's1'], { cwd: repo }).status, 0);
      const folded = buildDossier(repo, { files: ['src/a.mjs'], budget: 40 });
      assert.ok(folded.hidden > 0, 'дальнее сворачивается по бюджету');
      assert.match(folded.text, /ещё/);
      const before = featureKey(repo, 'F-B');
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const mark = "broken";\n', 'utf8');
      assert.notEqual(featureKey(repo, 'F-B'), before, 'правка A меняет ключ B через depends_on');
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const mark = "ok";\n', 'utf8');
      assert.equal(runNode(ARMORY, ['new', 'TS1', '--title', 'touch A', '--scope', 'src/a.mjs', '--session', 's1'], { cwd: repo }).status, 0);
      const badWord = runNode(ARMORY, ['propose', '--task', 'TS1', '--dod', 'DOD-T|F-A|тронуть|partial|src/a.mjs|', '--signals', 'secuirty', '--session', 's1'], { cwd: repo });
      assert.notEqual(badWord.status, 0);
      assert.match(badWord.stderr, /security/);
      assert.equal(runNode(ARMORY, ['propose', '--task', 'TS1', '--dod', 'DOD-T|F-A|тронуть|partial|src/a.mjs|', '--session', 's1'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['slice', '--task', 'TS1', '--slice', 'S1|тронуть|src/a.mjs|DOD-T|parallel|'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['ready', '--task', 'TS1', '--session', 's1'], { cwd: repo }).status, 0);
      const first = runNode(ARMORY, ['run', '--task', 'TS1', '--all', '--session', 's1'], { cwd: repo, warm: true });
      assert.equal(first.status, 0, first.stderr + first.stdout);
      const second = runNode(ARMORY, ['run', '--task', 'TS1', '--all', '--session', 's1'], { cwd: repo, warm: true });
      assert.equal(second.status, 0, second.stderr + second.stdout);
      assert.match(second.stdout, /^<armory kind="run"[^>]* cached="F-B"/m, 'кеш — атрибут сигнала, а не строка вне тега');
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const mark = "broken";\n', 'utf8');
      const third = runNode(ARMORY, ['run', '--task', 'TS1', '--all', '--session', 's1'], { cwd: repo });
      assert.notEqual(third.status, 0);
      assert.doesNotMatch(third.stdout, /из кеша|cached=/);
      const diff = runNode(ARMORY, ['diffuse', '--task', 'TS1', '--session', 's1'], { cwd: repo });
      assert.notEqual(diff.status, 0);
      assert.match(diff.stdout + diff.stderr, /DOD-B/);
      assert.match(diff.stdout + diff.stderr, /src\/a\.mjs/);
      const pain = runNode(ARMORY, ['pain', '--task', 'TS1', '--session', 's1'], { cwd: repo });
      assert.match(pain.stdout, /DOD-B/);
      assert.match(pain.stdout, /src\/a\.mjs/);
      const shown = runNode(ARMORY, ['dossier', '--files', 'src/a.mjs'], { cwd: repo });
      assert.equal(shown.status, 0, shown.stderr);
      assert.match(shown.stdout, /DOD-B/);
      noteCacheMiss(repo, 'F-B', 'probes/b.mjs');
      assert.ok(fs.existsSync(path.join(repo, 'armory_spec', 'drafts', 'cache-gap.jsonl')));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 21. Вход: task / check / accept, снятие isolated, порядок изолированных проб.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-entry-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'proposer', '--session', 'entry'], { cwd: repo }).status, 0);
      const opened = runNode(ARMORY, ['task', 'демо входа'], { cwd: repo, env: { ARMORY_SESSION_ID: 'entry' } });
      assert.equal(opened.status, 0, opened.stderr + opened.stdout);
      assert.match(opened.stdout, /каркас propose готов/);

      fs.mkdirSync(path.join(repo, 'armory_spec', 'tasks', 'T-red', 'probes'), { recursive: true });
      const tick = path.join(repo, 'ticks.txt');
      fs.writeFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-red', 'probes', 'p.mjs'),
        `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(tick)}, 'x'); const src = fs.readFileSync('src/a.mjs','utf8'); if (!src.includes('ok')) { console.error('FAIL: нет ok'); process.exit(1); } process.exit(0);\n`, 'utf8');
      assert.equal(runNode(ARMORY, ['new', 'T-red', '--title', 'red', '--scope', 'src/a.mjs', '--session', 'entry'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['propose', '--task', 'T-red', '--dod', 'DOD-R|F-R|ok|partial|src/a.mjs|armory_spec/tasks/T-red/probes/p.mjs', '--session', 'entry'], { cwd: repo }).status, 0);
      const checked = runNode(ARMORY, ['check', '--task', 'T-red', '--session', 'entry'], { cwd: repo });
      assert.notEqual(checked.status, 0);
      assert.match(checked.stderr, /почему:/);
      assert.match(checked.stdout, /DOD-R|src\/a\.mjs/);
      const stopped = runNode(ARMORY, ['accept', '--task', 'T-red', '--session', 'entry'], { cwd: repo });
      assert.notEqual(stopped.status, 0);
      assert.match(stopped.stderr, /почему:/);
      assert.match(stopped.stderr, /продолжить:/);
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = "ok";\n', 'utf8');
      const again = runNode(ARMORY, ['accept', '--task', 'T-red', '--session', 'entry'], { cwd: repo });
      assert.equal(again.status, 2, again.stderr + again.stdout);
      const ticksAfter = fs.readFileSync(tick, 'utf8').length;
      const third = runNode(ARMORY, ['accept', '--task', 'T-red', '--session', 'entry'], { cwd: repo });
      assert.match(third.stdout, /уже пройден/);
      assert.equal(fs.readFileSync(tick, 'utf8').length, ticksAfter, 'повторный accept не гоняет зелёный шаг');

      assert.equal(runNode(ARMORY, ['new', 'T-iso', '--title', 'iso', '--scope', 'src/a.mjs', '--session', 'entry'], { cwd: repo }).status, 0);
      const overlap = runNode(ARMORY, ['slice', '--task', 'T-iso', '--slice', 'S1|один|src/a.mjs|DOD-X|isolated|', '--slice', 'S2|два|src/a.mjs|DOD-X|isolated|'], { cwd: repo });
      assert.equal(overlap.status, 0, overlap.stderr);
      assert.match(overlap.stderr, /S1/);
      assert.match(overlap.stderr, /S2/);
      const sliced = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-iso', 'meta.json'), 'utf8'));
      assert.equal(sliced.slices.every((s) => s.isolated === false), true);
      const hand = runNode(ARMORY, ['slice', '--task', 'T-iso', '--slice', 'H1|отдать|src/a.mjs|DOD-X|seq||handoff'], { cwd: repo });
      assert.match(hand.stderr, /handoff H1/);
      assert.match(hand.stderr, /бриф/);

      fs.mkdirSync(path.join(repo, 'armory_spec', 'tasks', 'T-par', 'probes'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-par', 'probes', 'slow.mjs'), 'setTimeout(() => process.exit(0), 350);\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-par', 'probes', 'fast.mjs'), 'process.exit(0);\n', 'utf8');
      assert.equal(runNode(ARMORY, ['new', 'T-par', '--title', 'par', '--scope', 'src/a.mjs', '--session', 'entry'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['propose', '--task', 'T-par',
        '--dod', 'DOD-S|F-P|медленно|partial|src/a.mjs|armory_spec/tasks/T-par/probes/slow.mjs|isolated',
        '--dod', 'DOD-F|F-P|быстро|partial|src/a.mjs|armory_spec/tasks/T-par/probes/fast.mjs|isolated',
        '--session', 'entry'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['slice', '--task', 'T-par', '--slice', 'S1|пробы|src/a.mjs|DOD-S,DOD-F|seq|'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['ready', '--task', 'T-par', '--session', 'entry'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['run', '--task', 'T-par', '--session', 'entry'], { cwd: repo }).status, 0);
      const active = JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'state', 'T-par', 'active-set.json'), 'utf8'));
      assert.deepEqual(active.active.map((row) => row.probe), [
        'armory_spec/tasks/T-par/probes/slow.mjs',
        'armory_spec/tasks/T-par/probes/fast.mjs',
      ]);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 22. Документы в графе и цели doc-drift / zombie. Архив от них не падает.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-docs-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.mkdirSync(path.join(repo, 'doc'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'dead.mjs'), 'export const dead = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'live.mjs'), 'export const live = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'doc', 'note.md'), '---\nspecifies: [F-X]\n---\n\n# Заметка\n', 'utf8');
      const past = new Date(Date.now() - 60_000);
      fs.utimesSync(path.join(repo, 'doc', 'note.md'), past, past);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      fs.writeFileSync(path.join(repo, 'armory_spec', 'config.json'), JSON.stringify({
        schemaVersion: '1',
        entryPoints: ['src/live.mjs'],
      }), 'utf8');
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-X', '--title', 'X', '--file', 'src/a.mjs'], { cwd: repo }).status, 0);
      const found = runNode(ARMORY, ['discover'], { cwd: repo });
      assert.equal(found.status, 0, found.stderr + found.stdout);
      assert.match(found.stdout, /DOC:doc\/note\.md/);
      assert.match(found.stdout, /specifies-> F-X/);
      const zombieLine = found.stdout.split(/\n/).find((line) => line.includes('zombie(')) || '';
      assert.match(zombieLine, /dead\.mjs/);
      assert.doesNotMatch(zombieLine, /live\.mjs/);
      const shown = runNode(ARMORY, ['dossier', '--files', 'src/a.mjs'], { cwd: repo });
      assert.match(shown.stdout, /DOC:doc\/note\.md specifies F-X/);
      fs.writeFileSync(path.join(repo, 'doc', 'note.md'), '---\nspecifies: [NO-SUCH]\n---\n\n# Заметка\n', 'utf8');
      const broken = runNode(ARMORY, ['discover'], { cwd: repo });
      assert.notEqual(broken.status, 0);
      assert.match(broken.stderr, /ближайшее:/);
      assert.match(broken.stderr, /F-X/);
      fs.writeFileSync(path.join(repo, 'doc', 'note.md'), '---\nspecifies: [F-X]\n---\n\n# Заметка\n', 'utf8');
      fs.utimesSync(path.join(repo, 'doc', 'note.md'), past, past);
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 2;\n', 'utf8');
      assert.equal(runNode(ARMORY, ['new', 'T-doc', '--title', 'doc', '--scope', 'src/a.mjs'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['propose', '--task', 'T-doc', '--dod', 'DOD-D|F-X|код|manual|src/a.mjs|'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['slice', '--task', 'T-doc', '--slice', 'S1|док|src/a.mjs|DOD-D|seq|'], { cwd: repo }).status, 0);
      const metaPath = path.join(repo, 'armory_spec', 'tasks', 'T-doc', 'meta.json');
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      meta.phase = 'diffuse';
      meta.featureRefs = ['F-X'];
      meta.slices[0].status = 'done';
      fs.writeFileSync(metaPath, JSON.stringify(meta));
      const dodPath = path.join(repo, 'armory_spec', 'tasks', 'T-doc', 'dod.json');
      const dod = JSON.parse(fs.readFileSync(dodPath, 'utf8'));
      dod.criteria[0].verified = true;
      fs.writeFileSync(dodPath, JSON.stringify(dod));
      const archived = runNode(ARMORY, ['archive', '--task', 'T-doc'], { cwd: repo });
      assert.equal(archived.status, 0, archived.stderr + archived.stdout);
      assert.match(archived.stdout, /doc-drift/);
      const goals = fs.readdirSync(path.join(repo, 'armory_spec', 'process')).filter((name) => name.endsWith('.json'));
      const kinds = goals.map((name) => JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'process', name), 'utf8')).kind);
      assert.ok(kinds.includes('doc-drift'));
      assert.ok(kinds.includes('zombie'));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // Пустой снимок берётся с коммита. Грязная правка не становится печатью.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-snap-'));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Serenity',
      GIT_AUTHOR_EMAIL: 'alter4444@gmail.com',
      GIT_COMMITTER_NAME: 'Serenity',
      GIT_COMMITTER_EMAIL: 'alter4444@gmail.com',
    };
    const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv });
    const rules = path.join(repo, 'armory_spec', 'canon', 'rules.json');
    try {
      assert.equal(git(['init']).status, 0);
      ensureArmoryLayout(repo);
      fs.mkdirSync(path.join(repo, 'armory_spec', 'canon'), { recursive: true });
      fs.writeFileSync(rules, '{"rules":[]}\n', 'utf8');
      assert.equal(git(['add', 'armory_spec']).status, 0);
      assert.equal(git(['commit', '-m', 'canon']).status, 0);
      fs.appendFileSync(rules, '\n');
      const dirty = effectAfterTool(repo, { role: 'dev', sessionId: 's', taskId: null });
      assert.ok(dirty.goal, 'грязная правка при пустом снимке открывает tamper');
      const snap = readSnapshot(repo);
      assert.notEqual(snap.entries['armory_spec/canon/rules.json'], sha256File(rules));
      const shaA = git(['rev-parse', 'HEAD']).stdout.trim();
      fs.writeFileSync(rules, '{"rules":["B"]}\n', 'utf8');
      assert.equal(git(['add', 'armory_spec']).status, 0);
      assert.equal(git(['commit', '-m', 'next']).status, 0);
      fs.rmSync(path.join(repo, '.armory', 'state', 'protected.json'));
      fs.mkdirSync(path.join(repo, 'armory_spec', 'history'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'history', 'tasks.jsonl'), `${JSON.stringify({ commit: shaA })}\n`, 'utf8');
      const fromArchive = effectAfterTool(repo, { role: 'dev', sessionId: 's2', taskId: null });
      assert.ok(fromArchive.goal, 'снимок с коммита архива видит последующий HEAD');
      assert.equal(readSnapshot(repo).head, shaA);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 23. Эволюция: кандидат miss, порог весов, ядро без модуля, PASS/FAIL не сдвигается.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-evolve-'));
    const git = (args) => spawnSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 'Serenity', GIT_AUTHOR_EMAIL: 'alter4444@gmail.com', GIT_COMMITTER_NAME: 'Serenity', GIT_COMMITTER_EMAIL: 'alter4444@gmail.com' },
    });
    const evolveFile = path.join(ROOT, 'tools', 'armory-evolve.mjs');
    const evolveOff = `${evolveFile}.off`;
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.mkdirSync(path.join(repo, 'probes'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'probes', 'ok.mjs'), 'process.exit(0);\n', 'utf8');
      assert.equal(git(['init']).status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['new', 'T-evo', '--title', 'evo', '--scope', 'src/a.mjs'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['propose', '--task', 'T-evo', '--dod', 'DOD-E|F-E|код|manual|src/a.mjs|'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['slice', '--task', 'T-evo', '--slice', 'S1|evo|src/a.mjs|DOD-E|seq|'], { cwd: repo }).status, 0);
      const metaPath = path.join(repo, 'armory_spec', 'tasks', 'T-evo', 'meta.json');
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      meta.phase = 'diffuse';
      meta.slices[0].status = 'done';
      fs.writeFileSync(metaPath, JSON.stringify(meta));
      const dodPath = path.join(repo, 'armory_spec', 'tasks', 'T-evo', 'dod.json');
      const dod = JSON.parse(fs.readFileSync(dodPath, 'utf8'));
      dod.criteria[0].verified = true;
      fs.writeFileSync(dodPath, JSON.stringify(dod));
      assert.equal(runNode(ARMORY, ['archive', '--task', 'T-evo'], { cwd: repo }).status, 0);
      fs.writeFileSync(path.join(repo, 'armory_spec', 'signals.json'), JSON.stringify({ vocabulary: [], weights: { probe_changed: 1.4 } }), 'utf8');
      const outcome = (strength, kind) => JSON.stringify({ at: '2026-12-17T00:00:00.000Z', taskId: 'T-evo', outcome: kind, strength });
      const lines = [
        ...Array.from({ length: 10 }, () => outcome('strong', 'miss')),
        ...Array.from({ length: 10 }, () => outcome('medium', 'miss')),
        ...Array.from({ length: 9 }, () => outcome('weak', 'ok')),
      ];
      fs.mkdirSync(path.join(repo, 'armory_spec', 'history'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'armory_spec', 'history', 'outcomes.jsonl'), `${lines.join('\n')}\n`, 'utf8');
      assert.equal(git(['add', '-A']).status, 0);
      assert.equal(git(['commit', '-m', 'archive T-evo']).status, 0);
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 2;\n', 'utf8');
      assert.equal(git(['add', 'src/a.mjs']).status, 0);
      assert.equal(git(['commit', '-m', 'fix: close the hole']).status, 0);
      const before = fs.readFileSync(path.join(repo, 'armory_spec', 'signals.json'), 'utf8');
      const evolved = runNode(ARMORY, ['evolve'], { cwd: repo });
      assert.equal(evolved.status, 0, evolved.stderr + evolved.stdout);
      assert.match(evolved.stdout, /кандидат miss/);
      assert.match(evolved.stdout, /Не хватает 1/);
      assert.equal(fs.readFileSync(path.join(repo, 'armory_spec', 'signals.json'), 'utf8'), before);
      assert.equal(runNode(path.join(repo, 'probes', 'ok.mjs'), [], { cwd: repo }).status, 0);
      fs.appendFileSync(path.join(repo, 'armory_spec', 'history', 'outcomes.jsonl'), `${outcome('strong', 'miss')}\n`);
      const calibrated = runNode(ARMORY, ['evolve'], { cwd: repo });
      assert.equal(calibrated.status, 0, calibrated.stderr + calibrated.stdout);
      assert.match(calibrated.stdout, /strength-rule/);
      assert.equal(fs.readFileSync(path.join(repo, 'armory_spec', 'signals.json'), 'utf8'), before);
      assert.equal(runNode(path.join(repo, 'probes', 'ok.mjs'), [], { cwd: repo }).status, 0);
      const miss = fs.readdirSync(path.join(repo, 'armory_spec', 'process'))
        .map((name) => JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'process', name), 'utf8')))
        .find((doc) => doc.kind === 'miss' && doc.status === 'open');
      assert.ok(miss);
      const confirmed = runNode(ARMORY, ['fix', miss.id], { cwd: repo });
      assert.equal(confirmed.status, 0, confirmed.stderr + confirmed.stdout);
      assert.match(fs.readFileSync(path.join(repo, 'armory_spec', 'history', 'outcomes.jsonl'), 'utf8'), /"outcome":"miss"/);
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 3;\n', 'utf8');
      assert.equal(git(['add', 'src/a.mjs']).status, 0);
      assert.equal(git(['commit', '-m', 'fix: second hole']).status, 0);
      const again = runNode(ARMORY, ['evolve'], { cwd: repo });
      const second = fs.readdirSync(path.join(repo, 'armory_spec', 'process'))
        .map((name) => JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'process', name), 'utf8')))
        .find((doc) => doc.kind === 'miss' && doc.status === 'open');
      assert.ok(second, again.stdout);
      assert.equal(runNode(ARMORY, ['fix', '--reject', second.id], { cwd: repo }).status, 0);
      const repeat = runNode(ARMORY, ['fix', '--reject', second.id], { cwd: repo });
      assert.equal(repeat.status, 0);
      assert.equal(repeat.stdout.trim(), '');
      fs.renameSync(evolveFile, evolveOff);
      const bare = runNode(ARMORY, ['status'], { cwd: repo });
      assert.equal(bare.status, 0, bare.stderr + bare.stdout);
    } finally {
      if (fs.existsSync(evolveOff) && !fs.existsSync(evolveFile)) fs.renameSync(evolveOff, evolveFile);
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // Диагноз мутации: подсветка без перехеша, выравнивание только среза, ручной sync помечен риском.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-drift-'));
    const git = (args) => spawnSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 'Serenity', GIT_AUTHOR_EMAIL: 'alter4444@gmail.com', GIT_COMMITTER_NAME: 'Serenity', GIT_COMMITTER_EMAIL: 'alter4444@gmail.com' },
    });
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'b.mjs'), 'export const b = 1;\n', 'utf8');
      assert.equal(git(['init']).status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-A', '--title', 'A', '--file', 'src/a.mjs'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['feature', 'add', '--id', 'F-B', '--title', 'B', '--file', 'src/b.mjs'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['new', 'T-d', '--title', 'd', '--scope', 'src/a.mjs'], { cwd: repo }).status, 0);
      const hashA = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-A.json'), 'utf8')).codeRefs[0].fileHash;
      const hashB = JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-B.json'), 'utf8')).codeRefs[0].fileHash;
      fs.writeFileSync(path.join(repo, 'src', 'b.mjs'), 'export const b = 2;\n', 'utf8');
      const warm = runNode(ARMORY, ['coherence', '--task', 'T-d', '--phase', 'warm'], { cwd: repo });
      assert.equal(warm.status, 0, warm.stderr + warm.stdout);
      assert.match(warm.stdout, /kind="drift"/);
      assert.match(warm.stdout, /F-B code src\/b\.mjs/);
      assert.match(warm.stdout, /outside/);
      assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-B.json'), 'utf8')).codeRefs[0].fileHash, hashB);
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 2;\n', 'utf8');
      const impl = runNode(ARMORY, ['coherence', '--task', 'T-d', '--phase', 'implement'], { cwd: repo });
      assert.equal(impl.status, 0, impl.stderr + impl.stdout);
      assert.match(impl.stdout, /F-A code src\/a\.mjs/);
      const aligned = runNode(ARMORY, ['coherence', '--align', '--task', 'T-d', '--phase', 'implement'], { cwd: repo });
      assert.equal(aligned.status, 0, aligned.stderr + aligned.stdout);
      assert.match(aligned.stdout, /выровнен срез T-d/);
      assert.notEqual(JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-A.json'), 'utf8')).codeRefs[0].fileHash, hashA);
      assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-B.json'), 'utf8')).codeRefs[0].fileHash, hashB);
      const risk = runNode(ARMORY, ['coherence', '--rehash-sources'], { cwd: repo });
      assert.equal(risk.status, 0, risk.stderr + risk.stdout);
      assert.match(risk.stdout, /риск: печать переснята без сверки цепочки/);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 24. Вложенный скоуп: родитель не видит дочерний armory_spec, хук резолвит от файла.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-nest-'));
    const child = path.join(repo, 'packages', 'app');
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.mkdirSync(path.join(child, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'root.mjs'), 'export const root = 1;\n', 'utf8');
      fs.writeFileSync(path.join(child, 'src', 'app.mjs'), 'export const app = 1;\n', 'utf8');
      assert.equal(spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' }).status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(runNode(ARMORY, ['init', '--nested'], { cwd: child }).status, 0);
      const listed = runNode(ARMORY, ['scope'], { cwd: repo });
      assert.equal(listed.status, 0, listed.stderr + listed.stdout);
      assert.match(listed.stdout, /packages\/app/);
      const disc = runNode(ARMORY, ['discover'], { cwd: repo });
      assert.equal(disc.status, 0, disc.stderr + disc.stdout);
      assert.doesNotMatch(disc.stdout, /packages\/app\/src\/app\.mjs/);
      const hook = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
        cwd: repo,
        stdin: {
          file_path: path.join(child, 'armory_spec', 'canon', 'rules.json'),
          cwd: repo,
          workspace_roots: [repo],
        },
      });
      assert.notEqual(hook.status, 0, 'хук должен бить в Canon дочернего скоупа, а не молча пропускать файл');
      const parentTick = path.join(repo, '.armory', 'tick', 'events.jsonl');
      const childTick = path.join(child, '.armory', 'tick', 'events.jsonl');
      const tickCount = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0);
      const parentBefore = tickCount(parentTick);
      const childBefore = tickCount(childTick);
      const nestedShell = runNode(HOOK, ['before-shell', '--harness', 'cursor'], {
        cwd: repo,
        stdin: {
          cwd: repo,
          workspace_roots: [repo],
          command: `node tools/armory.mjs status && cat ${path.join(child, 'src', 'app.mjs')}`,
          tool_input: { command: `node tools/armory.mjs status && cat ${path.join(child, 'src', 'app.mjs')}` },
        },
      });
      assert.equal(nestedShell.status, 0, nestedShell.stderr + nestedShell.stdout);
      assert.equal(tickCount(childTick), childBefore + 1, 'команда с путём дочернего файла должна писать тик в дочерний скоуп');
      assert.equal(tickCount(parentTick), parentBefore, 'команда с путём дочернего файла не должна писать тик в родителя');
      const rootShell = runNode(HOOK, ['before-shell', '--harness', 'cursor'], {
        cwd: child,
        stdin: {
          cwd: child,
          workspace_roots: [repo],
          command: `cat ${path.join(repo, 'src', 'root.mjs')}`,
          tool_input: { command: `cat ${path.join(repo, 'src', 'root.mjs')}` },
        },
      });
      assert.equal(rootShell.status, 0, rootShell.stderr + rootShell.stdout);
      assert.equal(tickCount(parentTick), parentBefore + 1, 'команда с корневым файлом должна писать тик в корневой скоуп даже при cwd во вложенном');
      const bareShell = runNode(HOOK, ['before-shell', '--harness', 'cursor'], {
        cwd: child,
        stdin: {
          cwd: child,
          workspace_roots: [repo],
          command: 'git status',
          tool_input: { command: 'git status' },
        },
      });
      assert.equal(bareShell.status, 0, bareShell.stderr + bareShell.stdout);
      assert.equal(tickCount(parentTick), parentBefore + 2, 'shell без пути файла должен остаться на workspace, а не уйти во вложенный cwd');
      const childSid = 'child-live';
      assert.equal(runNode(ARMORY, ['session', 'start', '--role', 'coordinator', '--session', childSid], { cwd: child }).status, 0);
      const parentStatus = runNode(ARMORY, ['status'], { cwd: repo });
      assert.equal(parentStatus.status, 0, parentStatus.stderr + parentStatus.stdout);
      assert.match(parentStatus.stdout, /child_session scope=packages\/app session=child-live/);
      const fileStatus = runNode(ARMORY, ['status', '--file', path.join('packages', 'app', 'src', 'app.mjs')], { cwd: repo });
      assert.equal(fileStatus.status, 0, fileStatus.stderr + fileStatus.stdout);
      assert.match(fileStatus.stdout, /session=child-live|root=.*packages\/app/);
      const parentAgain = runNode(ARMORY, ['status'], { cwd: repo });
      assert.match(parentAgain.stdout, new RegExp(`root=${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 25. Харнесс как в Cursor: id сессии из payload, дубль `.claude/settings.json`, цели записи shell.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-harness-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'app.mjs'), 'export const app = 1;\n', 'utf8');
      assert.equal(spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' }).status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      const conv = 'bc-conv-1';
      const noEnv = { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: '' };
      // CLI в shell Cursor видит сессию хука по CURSOR_CONVERSATION_ID.
      const started = runNode(ARMORY, ['session', 'start', '--role', 'coordinator', '--profile', 'strict'], {
        cwd: repo, env: { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: conv },
      });
      assert.equal(started.status, 0, started.stderr + started.stdout);
      assert.ok(fs.existsSync(path.join(repo, '.armory', 'sessions', `${conv}.json`)), 'сессия CLI названа id чата Cursor');
      const payload = (extra) => ({ conversation_id: conv, session_id: conv, cursor_version: '1.0.0', cwd: repo, workspace_roots: [repo], ...extra });

      // Быстрый хук находит сессию по payload, а не по env, и пускает правку в полный гейт.
      const fastEdit = runNode(HOOK_FAST, ['before-edit', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: payload({ file_path: path.join(repo, 'src', 'app.mjs') }),
      });
      assert.notEqual(fastEdit.status, 0, 'strict coordinator не правит src: быстрый хук обязан передать правку в гейт');
      assert.match(fastEdit.stdout, /"permission":"deny"/);

      // Под Cursor вызов с `--harness claude` — дубль, тихий выход без учёта.
      const dupFast = runNode(HOOK_FAST, ['before-edit', '--harness', 'claude'], {
        cwd: repo, env: noEnv, stdin: payload({ file_path: path.join(repo, 'src', 'app.mjs') }),
      });
      assert.equal(dupFast.status, 0);
      assert.equal(dupFast.stdout.trim(), '');
      const ticksBefore = fs.readFileSync(path.join(repo, '.armory', 'tick', 'events.jsonl'), 'utf8').trim().split('\n').length;
      const dupAfter = runNode(HOOK, ['after-edit', '--harness', 'claude'], {
        cwd: repo, env: noEnv, stdin: payload({ file_path: path.join(repo, 'src', 'app.mjs') }),
      });
      assert.equal(dupAfter.status, 0);
      const ticksAfter = fs.readFileSync(path.join(repo, '.armory', 'tick', 'events.jsonl'), 'utf8').trim().split('\n').length;
      assert.equal(ticksAfter, ticksBefore, 'дубль под Cursor не пишет тик и не двигает счётчики');

      // Shell: чтение и `2>&1` не запись; запись и удаление предка Canon — запись.
      const shell = (command) => runNode(HOOK, ['before-shell', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: payload({ tool_input: { command } }),
      });
      for (const ok of ['node tools/armory.mjs status 2>&1 | head -3', 'cat armory_spec/canon/rules.json', 'node -e "[1].map((a) => a)"']) {
        const res = shell(ok);
        assert.equal(res.status, 0, `ложный отказ shell: ${ok}\n${res.stdout}`);
      }
      for (const ok of ['echo x > armory_spec/tasks/T1/notes.md', 'node -v > /tmp/armory-selftest-v.txt']) {
        const res = shell(ok);
        assert.equal(res.status, 0, `ложный отказ shell-записи: ${ok}\n${res.stdout}`);
      }
      for (const bad of ['echo x > armory_spec/canon/rules.json', 'rm -rf armory_spec', 'cd src && rm -rf ../armory_spec/canon', 'git clean -fdx .', 'cp /tmp/x tools/armory.mjs', 'printf "" >> src/app.mjs', "sed -i 's/1/2/' src/app.mjs"]) {
        const res = shell(bad);
        assert.notEqual(res.status, 0, `запись мимо гейта: ${bad}`);
      }

      // git push — команда, а не слово в тексте: поиск и сообщение коммита не гейтятся.
      for (const ok of ['rg -n "git push" tools', 'git commit -qm "docs: зачем гейт на git push"', 'echo git push']) {
        const res = shell(ok);
        assert.equal(res.status, 0, `ложный гейт git push: ${ok}\n${res.stdout}`);
      }
      for (const bad of ['git push -u origin main', 'git add . && git commit -qm x && git push', 'git -C sub push', 'bash -c "git push"', 'GIT_TRACE=1 git push --force']) {
        const res = shell(bad);
        assert.notEqual(res.status, 0, `git push мимо гейта: ${bad}`);
        assert.match(res.stdout, /git push/);
      }

      // D39: решение оператора по push приходит только текстом промпта и действует на названную ветку.
      const sessFile = path.join(repo, '.armory', 'sessions', `${conv}.json`);
      const sessNow = () => JSON.parse(fs.readFileSync(sessFile, 'utf8'));
      const forged = runNode(HOOK_FAST, ['before-edit', '--harness', 'cursor'], { cwd: repo, env: noEnv, stdin: payload({ file_path: sessFile }) });
      assert.notEqual(forged.status, 0, 'агент не правит файл сессии: решение оператора не подделать');
      assert.notEqual(shell(`echo '{}' > .armory/sessions/${conv}.json`).status, 0, 'shell-запись в файл сессии тоже под гейтом');
      const notGrant = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: payload({ prompt: 'как разрешить? пример: armory: разрешаю push feat/x' }),
      });
      assert.equal(notGrant.status, 0);
      assert.equal(sessNow().hitlDecisions.length, 0, 'команда оператора — только с начала строки');
      const grant = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: payload({ prompt: 'пушь\narmory: разрешаю push feat/x, feat/y' }),
      });
      assert.equal(grant.status, 0, grant.stderr + grant.stdout);
      assert.match(grant.stdout, /hitl: оператор разрешил push веток \[feat\/x, feat\/y\]/);
      assert.deepEqual(sessNow().hitlDecisions.map((d) => `${d.kind}:${d.target}:${d.source}`), ['push:feat/x:operator', 'push:feat/y:operator']);
      for (const ok of ['git push -u origin feat/x', 'git push origin feat/x feat/y', 'git push --force-with-lease origin HEAD:feat/y', 'cd sub && git push -u origin refs/heads/feat/x 2>&1']) {
        const res = shell(ok);
        assert.equal(res.status, 0, `разрешённый оператором push отбит: ${ok}\n${res.stdout}`);
      }
      for (const bad of ['git push origin main', 'git push origin feat/x main', 'git push', 'git push origin', 'git push --force origin feat/x',
        'git push -uf origin feat/x', 'git push origin +feat/x', 'git push origin :feat/x', 'git push --all origin', 'git push origin $(git branch --show-current)']) {
        const res = shell(bad);
        assert.notEqual(res.status, 0, `push мимо решения оператора: ${bad}`);
        assert.match(res.stdout, /armory: разрешаю push/);
      }

      // Событие без id сессии при живой сессии скоупа: строжайшая политика, а не общий `default`.
      const anon = (extra) => ({ cursor_version: '1.0.0', cwd: repo, workspace_roots: [repo], ...extra });
      const anonEdit = runNode(HOOK_FAST, ['before-edit', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: anon({ file_path: path.join(repo, 'src', 'app.mjs') }),
      });
      assert.notEqual(anonEdit.status, 0, 'правка без id не проходит мимо гейтов');
      assert.match(anonEdit.stdout, /без id сессии/);
      const anonShell = (command) => runNode(HOOK, ['before-shell', '--harness', 'cursor'], { cwd: repo, env: noEnv, stdin: anon({ tool_input: { command } }) });
      assert.notEqual(anonShell('printf "" >> src/app.mjs').status, 0, 'shell-запись без id под strict');
      assert.equal(anonShell('cat src/app.mjs').status, 0, 'чтение без id не запрещено');
      assert.equal(fs.existsSync(path.join(repo, '.armory', 'sessions', 'default.json')), false, 'мерка без id не пишет сессию');
      assert.equal(runNode(ARMORY, ['session', 'end'], { cwd: repo, env: { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: conv } }).status, 0);
      const anonFree = runNode(HOOK_FAST, ['before-edit', '--harness', 'cursor'], {
        cwd: repo, env: noEnv, stdin: anon({ file_path: path.join(repo, 'src', 'app.mjs') }),
      });
      assert.equal(anonFree.status, 0, 'без живых сессий Armory выключен и правка без id свободна');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 26. Блокировки между сессиями: msg --block и session block, сама себе сессия блок не снимает.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-block-'));
    try {
      assert.equal(spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' }).status, 0);
      const cli = (sid, argv) => runNode(ARMORY, [...argv, '--session', sid], { cwd: repo, env: { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: '' } });
      // Выход и чтение статуса без Armory не ставят каркас.
      for (const argv of [['session', 'end'], ['session', 'status'], ['status']]) cli('main', argv);
      assert.equal(fs.existsSync(path.join(repo, 'armory_spec')), false, 'session end/status не создают armory_spec/');
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      assert.equal(cli('main', ['session', 'start', '--role', 'coordinator']).status, 0);
      assert.equal(cli('peer', ['session', 'start', '--role', 'explorer']).status, 0);
      const peerStatus = () => JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'sessions', 'peer.json'), 'utf8')).status;

      assert.equal(cli('main', ['msg', '--block', '--target', 'peer', '--text', 'стоп до решения человека']).status, 0);
      assert.equal(peerStatus(), 'blocked');
      const blockedEdit = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
        cwd: repo,
        env: { ARMORY_SESSION_ID: '' },
        stdin: { conversation_id: 'peer', cwd: repo, workspace_roots: [repo], file_path: path.join(repo, 'src', 'app.mjs') },
      });
      assert.notEqual(blockedEdit.status, 0);
      assert.match(blockedEdit.stdout, /заблокирована/);
      assert.doesNotMatch(blockedEdit.stdout, /architect/, 'отказ блокировки не отправляет к architect');
      // Заблокированная сессия читает статус, inbox и доску, но не больше.
      const blockedShell = (command) => runNode(HOOK, ['before-shell', '--harness', 'cursor'], {
        cwd: repo, env: { ARMORY_SESSION_ID: '' }, stdin: { conversation_id: 'peer', cwd: repo, workspace_roots: [repo], tool_input: { command } },
      });
      for (const ok of ['node tools/armory.mjs status', 'node ../../tools/armory.mjs inbox 2>&1', 'node tools/armory.mjs board', 'node tools/armory.mjs session status']) {
        assert.equal(blockedShell(ok).status, 0, `заблокированной сессии нужно чтение: ${ok}`);
      }
      for (const bad of ['node tools/armory.mjs status; rm -rf src', 'node tools/armory.mjs session unblock --target peer', 'node tools/armory.mjs inbox > /tmp/x', 'node tools/armory.mjs board $(touch x)']) {
        assert.notEqual(blockedShell(bad).status, 0, `заблокированной сессии лишнее: ${bad}`);
      }
      for (const argv of [['session', 'unblock', '--target', 'peer'], ['session', 'resume', '--force'], ['session', 'stop'], ['session', 'block', '--target', 'main']]) {
        const res = cli('peer', argv);
        assert.notEqual(res.status, 0, `заблокированная сессия не должна выполнить ${argv.join(' ')}`);
        assert.match(res.stderr, /заблокирована/);
      }
      assert.equal(peerStatus(), 'blocked');
      assert.equal(cli('main', ['session', 'unblock', '--target', 'peer']).status, 0);
      assert.equal(peerStatus(), 'busy');
      assert.match(cli('peer', ['inbox']).stdout, /стоп до решения человека/);

      assert.equal(cli('main', ['session', 'block', '--target', 'peer', '--reason', 'пауза координатора']).status, 0);
      assert.equal(peerStatus(), 'blocked');
      assert.notEqual(cli('peer', ['session', 'resume']).status, 0);
      assert.equal(cli('main', ['session', 'unblock', '--all']).status, 0);
      assert.equal(peerStatus(), 'busy');

      // Адресное сообщение видит только адресат.
      assert.equal(cli('other', ['session', 'start', '--role', 'explorer']).status, 0);
      assert.doesNotMatch(cli('other', ['inbox']).stdout, /стоп до решения человека/);

      // Отмена задачи снимает с неё и чужую сессию, с сообщением на шину.
      assert.equal(cli('main', ['new', 'T-GONE', '--title', 'уйдёт в отмену', '--scope', 'src/gone.mjs']).status, 0);
      const bound = cli('peer', ['session', 'start', '--role', 'explorer', '--task', 'T-GONE']);
      assert.equal(bound.status, 0, bound.stderr + bound.stdout);
      const peerSession = () => JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'sessions', 'peer.json'), 'utf8'));
      assert.equal(peerSession().taskId, 'T-GONE');
      assert.equal(cli('main', ['drop', 'T-GONE']).status, 0);
      assert.equal(peerSession().taskId, null, 'чужая сессия не остаётся на отменённой задаче');
      assert.equal(peerSession().role, 'coordinator');
      assert.match(cli('peer', ['inbox']).stdout, /задача T-GONE отменена/);
      assert.doesNotMatch(cli('other', ['inbox']).stdout, /T-GONE/);
      // У отменённой задачи нет цели: итерация ссылается на её архив.
      const reGone = cli('main', ['reopen', 'T-GONE', '--scope', 'src/narrow.mjs']);
      assert.equal(reGone.status, 0, reGone.stderr + reGone.stdout);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'tasks', 'T-GONE.r2', 'meta.json'), 'utf8')).scope, ['src/narrow.mjs'], 'reopen --scope заменяет скоуп родителя');
      assert.match(reGone.stdout, /parent=T-GONE \(armory_spec\/tasks\/archive\/T-GONE\/\)/);
      assert.doesNotMatch(reGone.stdout, /goals\/T-GONE\.md/);

      // level: известные сигналы считаются, опечатка и --task отвергаются явно.
      assert.match(cli('main', ['level', '--signals', 'api,config']).stdout, /^level=L\d sum=2/m);
      const typo = cli('main', ['level', '--signals', 'apii']);
      assert.notEqual(typo.status, 0, 'опечатка в сигнале не считается молча');
      assert.notEqual(cli('main', ['level', '--task', 'T1']).status, 0, 'level не делает вид, что считает задачу');

      // adopt decline идёт в свой обработчик, а не в полное усыновление.
      const declined = cli('main', ['adopt', 'decline', '--file', 'src/legacy.mjs', '--reason', 'не наш код']);
      assert.equal(declined.status, 0, declined.stderr + declined.stdout);
      assert.match(declined.stdout, /adopt decline: src\/legacy\.mjs/);
      assert.ok(fs.existsSync(path.join(repo, 'armory_spec', 'adoption', 'declined.jsonl')));

      // feature unref снимает отдельный codeRef, не пересоздавая фичу.
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'b.mjs'), 'export const b = 1;\n', 'utf8');
      const added = cli('main', ['feature', 'add', '--id', 'F-U', '--file', 'src/a.mjs', '--file', 'src/b.mjs', '--dod', 'DOD-U']);
      assert.equal(added.status, 0, added.stderr + added.stdout);
      const featU = () => JSON.parse(fs.readFileSync(path.join(repo, 'armory_spec', 'features', 'F-U.json'), 'utf8'));
      const unref = cli('main', ['feature', 'unref', '--id', 'F-U', '--file', 'src/b.mjs']);
      assert.equal(unref.status, 0, unref.stderr + unref.stdout);
      assert.deepEqual(featU().codeRefs.map((c) => c.file), ['src/a.mjs']);
      assert.deepEqual(featU().dodIds, ['DOD-U'], 'DoD фичи остаются');
      assert.match(fs.readFileSync(path.join(repo, 'armory_spec', 'history', 'prune.jsonl'), 'utf8'), /"kind":"coderef_removed","target":"F-U"/);
      assert.notEqual(cli('main', ['feature', 'unref', '--id', 'F-U', '--file', 'src/b.mjs']).status, 0, 'снять несуществующий codeRef нельзя');
      assert.notEqual(cli('main', ['feature', 'unref', '--id', 'F-U', '--file', 'src/a.mjs']).status, 0, 'последний файл снимает feature remove');

      // Молчащая дольше порога busy-сессия замок architect не держит, но под --lock-sessions попадает.
      const otherFile = path.join(repo, '.armory', 'sessions', 'other.json');
      const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
      fs.writeFileSync(otherFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(otherFile, 'utf8')), startedAt: twoHoursAgo.toISOString() }, null, 2));
      fs.utimesSync(otherFile, twoHoursAgo, twoHoursAgo);
      const toArch = cli('main', ['session', 'role', '--to', 'architect']);
      assert.notEqual(toArch.status, 0, 'живой peer держит замок');
      assert.match(toArch.stderr, /peer\(/);
      assert.doesNotMatch(toArch.stderr, /other\(/, 'сирота без активности замок не держит');
      assert.equal(cli('main', ['session', 'role', '--to', 'architect', '--lock-sessions']).status, 0);
      const statusOf = (id) => JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'sessions', `${id}.json`), 'utf8')).status;
      assert.equal(statusOf('other'), 'blocked', '--lock-sessions блокирует и молчащую сессию');
      assert.equal(statusOf('peer'), 'blocked');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 27. Сверка фичи вне задачи выравнивается только по решению оператора и только для того, что он видел.
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-seal-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 's.mjs'), 'export const s = 1;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'docs', 'spec.md'), '# S\n', 'utf8');
      assert.equal(spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' }).status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      const conv = 'bc-seal-1';
      const env = { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: conv };
      const cli = (argv) => runNode(ARMORY, argv, { cwd: repo, env });
      const added = cli(['feature', 'add', '--id', 'F-S', '--title', 'S', '--file', 'src/s.mjs', '--doc', 'docs/spec.md']);
      assert.equal(added.status, 0, added.stderr + added.stdout);
      assert.equal(cli(['session', 'start', '--role', 'coordinator']).status, 0);
      assert.ok(readSourcesIndex(repo)?.files['docs/spec.md']?.sha256 && readSourcesIndex(repo)?.files['src/s.mjs']?.sha256, 'feature add снял печать');
      const prompt = (text) => runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
        cwd: repo, env: { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: '' },
        stdin: { conversation_id: conv, session_id: conv, cwd: repo, workspace_roots: [repo], prompt: text },
      });
      const sess = () => JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'sessions', `${conv}.json`), 'utf8'));
      const sealOf = (rel) => readSourcesIndex(repo)?.files[rel]?.sha256;
      const shaOf = (rel) => sha256File(path.join(repo, rel));

      fs.writeFileSync(path.join(repo, 'docs', 'spec.md'), '# S\nновое требование\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 's.mjs'), 'export const s = 2;\n', 'utf8');
      const noGrant = cli(['coherence', '--align', '--feature', 'F-S']);
      assert.equal(noGrant.status, 1, 'без решения оператора печать фичи не выравнивается');
      assert.match(noGrant.stdout, /Отметить как сверенные\?/, 'без решения Армори сам задаёт вопрос');
      assert.notEqual(sealOf('docs/spec.md'), shaOf('docs/spec.md'));

      assert.equal(prompt('пример: armory: принимаю печать F-S').status, 0);
      assert.equal((sess().hitlDecisions || []).length, 0, 'строка оператора — только с начала строки');
      const granted = prompt('сверил\narmory: принимаю печать F-S, F-NONE');
      assert.equal(granted.status, 0, granted.stderr + granted.stdout);
      assert.match(granted.stdout, /оператор принял сверку — F-S: принято 2 путей/);
      assert.match(granted.stdout, /F-NONE: расхождений со сверкой нет/);
      const dec = sess().hitlDecisions;
      assert.deepEqual(dec.map((d) => `${d.kind}:${d.target}:${d.source}`), ['seal_accept:F-S:operator']);
      assert.deepEqual(Object.keys(dec[0].evidence).sort(), ['docs/spec.md', 'src/s.mjs']);

      fs.writeFileSync(path.join(repo, 'src', 's.mjs'), 'export const s = 3;\n', 'utf8');
      const late = cli(['coherence', '--align', '--feature', 'F-S']);
      assert.equal(late.status, 1, 'правка после решения оператора этим решением не принята');
      assert.match(late.stderr, /изменились \[src\/s\.mjs\]/);
      assert.notEqual(sealOf('docs/spec.md'), shaOf('docs/spec.md'), 'отказ атомарен: печать не тронута');

      assert.equal(prompt('armory: принимаю печать F-S').status, 0);
      const ok = cli(['coherence', '--align', '--feature', 'F-S']);
      assert.equal(ok.status, 0, ok.stderr + ok.stdout);
      assert.match(ok.stdout, /сверка фич \[F-S\]: 2 путей отмечены сверенными/);
      assert.equal(sealOf('docs/spec.md'), shaOf('docs/spec.md'));
      assert.equal(sealOf('src/s.mjs'), shaOf('src/s.mjs'));
      assert.doesNotMatch(cli(['coherence']).stdout, /<armory kind="drift"/, 'после выравнивания дрейфа по фиче нет');
      assert.notEqual(cli(['coherence', '--align', '--feature', 'F-S', '--task', 'T1']).status, 0, '--task и --feature вместе — отказ');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  // 28. Вопрос Армори: движок сам спрашивает «отметить как сверенные?» / «разрешить push?», человек отвечает «да».
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-ask-'));
    try {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 1;\n', 'utf8');
      const git = (...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
      assert.equal(git('init', '-q', '-b', 'main').status, 0);
      assert.equal(runNode(ARMORY, ['init'], { cwd: repo }).status, 0);
      const conv = 'bc-ask-1';
      const env = { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: conv };
      const cli = (argv) => runNode(ARMORY, argv, { cwd: repo, env });
      assert.equal(cli(['feature', 'add', '--id', 'F-A', '--title', 'A', '--file', 'src/a.mjs']).status, 0);
      assert.equal(cli(['session', 'start', '--role', 'coordinator']).status, 0);
      assert.equal(git('add', '-A').status, 0);
      assert.equal(git('commit', '-qm', 'base').status, 0);
      const payload = (extra) => ({ conversation_id: conv, session_id: conv, cwd: repo, workspace_roots: [repo], ...extra });
      const noEnv = { ARMORY_SESSION_ID: '', CURSOR_CONVERSATION_ID: '' };
      const prompt = (text) => runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], { cwd: repo, env: noEnv, stdin: payload({ prompt: text }) });
      const shell = (command) => runNode(HOOK, ['before-shell', '--harness', 'cursor'], { cwd: repo, env: noEnv, stdin: payload({ tool_input: { command } }) });
      const sess = () => JSON.parse(fs.readFileSync(path.join(repo, '.armory', 'sessions', `${conv}.json`), 'utf8'));
      const sealOf = (rel) => readSourcesIndex(repo)?.files[rel]?.sha256;
      const shaOf = (rel) => sha256File(path.join(repo, rel));

      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 2;\nexport const b = 3;\n', 'utf8');
      const ask = cli(['coherence', '--align', '--feature', 'F-A']);
      assert.equal(ask.status, 1);
      assert.match(ask.stdout, /файлы фичи изменились с последней сверки \(\w+\)\. Отметить как сверенные\?/);
      assert.match(ask.stdout, /`src\/a\.mjs` \+2\/−1/, 'в вопросе дифф от коммита сверки');
      assert.match(ask.stdout, /проб у фичи нет/, 'в вопросе риски');
      assert.match(ask.stderr, /вопрос #1/);
      assert.deepEqual(sess().hitlAsks.map((a) => `${a.n}:${a.kind}:${a.targets}`), ['1:seal_accept:F-A']);
      assert.equal(sess().hitlAsks[0].evidence['F-A']['src/a.mjs'], shaOf('src/a.mjs'));

      // «Да» внутри фразы — не ответ: вопрос снимается, решения нет.
      assert.equal(prompt('да, но сначала покажи дифф целиком').status, 0);
      assert.equal(sess().hitlAsks.length, 0);
      assert.equal((sess().hitlDecisions || []).length, 0);

      assert.equal(cli(['coherence', '--align', '--feature', 'F-A']).status, 1);
      const yes = prompt('да');
      assert.equal(yes.status, 0, yes.stderr + yes.stdout);
      assert.match(yes.stdout, /оператор подтвердил сверку \[F-A\]/);
      assert.equal(sess().hitlAsks.length, 0, 'ответ закрывает вопрос');
      const dec = sess().hitlDecisions;
      assert.deepEqual(dec.map((d) => `${d.kind}:${d.target}:${d.source}:${d.decision}`), ['seal_accept:F-A:operator:accept']);
      assert.equal(dec[0].evidence['src/a.mjs'], shaOf('src/a.mjs'), 'принято ровно то, что было в вопросе');
      const ok = cli(['coherence', '--align', '--feature', 'F-A']);
      assert.equal(ok.status, 0, ok.stderr + ok.stdout);
      assert.equal(sealOf('src/a.mjs'), shaOf('src/a.mjs'));

      // Два вопроса: «да» без номера ничего не решает, «да 2» — только второй.
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 4;\n', 'utf8');
      assert.equal(cli(['coherence', '--align', '--feature', 'F-A']).status, 1);
      assert.equal(git('checkout', '-qb', 'feat').status, 0);
      const push = shell('git push -u origin feat');
      assert.notEqual(push.status, 0, 'push без решения закрыт');
      assert.match(push.stdout, /вопрос #2/);
      assert.match(push.stdout, /разрешить push этих веток до конца сессии\?/);
      assert.match(push.stdout, /на origin её ещё нет — будет создана/);
      assert.notEqual(shell('git push --force origin feat').status, 0);
      assert.equal(sess().hitlAsks.length, 2, 'опасный push вопроса не открывает, повтор не плодит вопросы');
      assert.match(push.stdout, /Ответ: `1` — да · `2` — нет · `3` — покажи коммиты/);
      assert.match(prompt('да').stdout, /вопросов несколько, а номера нет; открыты \[#1, #2\]/);
      assert.match(prompt('1').stdout, /вариантов 1, а открытых вопросов 2/);
      assert.equal(sess().hitlAsks.length, 2, 'неразобранный ответ вопросы не снимает');

      // Блиц по порядку вопросов: «3» — подробности (вопрос открыт), «1» — да.
      const blitz = prompt('3 1');
      assert.match(blitz.stdout, /#1: оператор просит подробности/);
      assert.match(blitz.stdout, /#2: оператор разрешил push \[feat\]/);
      assert.deepEqual(sess().hitlAsks.map((a) => a.n), [1]);
      assert.deepEqual(sess().hitlDecisions.slice(1).map((d) => `${d.kind}:${d.target}:${d.source}`), ['push:feat:operator']);
      assert.equal(shell('git push -u origin feat').status, 0, 'после ответа push ветки открыт');
      assert.notEqual(sealOf('src/a.mjs'), shaOf('src/a.mjs'), '«3» сверку не дал');
      assert.match(prompt('1').stdout, /#1: оператор подтвердил сверку \[F-A\]/);
      assert.equal(cli(['coherence', '--align', '--feature', 'F-A']).status, 0);
      assert.equal(sealOf('src/a.mjs'), shaOf('src/a.mjs'));

      // «Нет» пишется в журнал как отказ оператора.
      fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const a = 5;\n', 'utf8');
      const reask = cli(['coherence', '--align', '--feature', 'F-A']);
      assert.equal(reask.status, 1);
      assert.match(reask.stdout, /Ответ: `1` — да · `2` — нет · `3` — покажи дифф/);
      const no = prompt('нет 1');
      assert.match(no.stdout, /оператор ответил «нет»/);
      assert.equal(sess().hitlDecisions.at(-1).decision, 'decline');
      assert.equal(cli(['coherence', '--align', '--feature', 'F-A']).status, 1, 'отказ не открывает сверку');

      // Факты push берутся из того репозитория, куда идёт push.
      prompt('ок, дальше');
      const other = path.join(repo, 'other');
      fs.mkdirSync(other);
      assert.equal(spawnSync('git', ['init', '-q', '-b', 'side'], { cwd: other }).status, 0);
      assert.equal(spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: other }).status, 0);
      const elsewhere = shell(`cd ${other} && git push -u origin side`);
      assert.match(elsewhere.stdout, /`side`: на origin её ещё нет/);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  console.log('ARMORY:SELFTEST — PASS (strict pilot + hooks + policy + diffuse + archive + factory bridge + config override + triad idom heal + slam + 3L adoption + production cycle FSM + trace overrides + optics + deterministic graph + prune + viz API + incremental index N1 + tamper S2 + honesty S3 + optics S1 + entry + docs zombie + snapshot base + evolve + drift + nested scope + harness session + session block + graph serve + handoff + operator seal + armory ask)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
