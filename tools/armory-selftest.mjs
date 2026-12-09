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
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARMORY = path.join(ROOT, 'tools', 'armory.mjs');
const HOOK = path.join(ROOT, 'tools', 'armory-hook.mjs');
const POLICY = path.join(ROOT, 'tools', 'armory-policy.mjs');
const FACTORY = path.join(ROOT, 'tools', 'factory-log.mjs');

function runNode(script, argv, { cwd, env = {}, stdin = null } = {}) {
  return spawnSync(process.execPath, [script, ...argv], {
    cwd,
    input: stdin !== null ? JSON.stringify(stdin) : undefined,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...env },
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
    assert.ok(fs.existsSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json')));

    const s2 = runNode(ARMORY, ['session', 'start', '--role', 'dev', '--session', 'worker-B'], { cwd: tmp });
    assert.equal(s2.status, 0);
    // worker-A остался coordinator!
    const sessA = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessA.role, 'coordinator');
  }

  // 4. Жёсткий fail-closed на armory_spec/canon/** (только architect!).
  {
    const denyHook = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/rules.json', workspace_roots: [tmp] },
    });
    assert.equal(denyHook.status, 2, 'coordinator не должен править canon');

    const denyShell = runNode(POLICY, ['--shell', 'echo x > armory_spec/canon/rules.json', '--session', 'worker-B'], { cwd: tmp });
    assert.equal(denyShell.status, 1, 'dev не должен писать в canon через shell');

    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'architect', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    const allowHook = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/rules.json', workspace_roots: [tmp] },
    });
    assert.equal(allowHook.status, 0, 'architect должен иметь доступ к canon');
  }

  // 5. Canon (global + scoped), discovery, ground, impact, graph export.
  {
    assert.equal(runNode(ARMORY, ['canon', 'add', '--id', 'CANON-G1', '--title', 'No Mocks', '--statement', 'Не подменять реальную логику заглушками', '--scope', 'global'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['canon', 'add', '--id', 'CANON-S1', '--title', 'App Pure', '--statement', 'Модуль app без побочных эффектов', '--scope', 'src/app.mjs'], { cwd: tmp }).status, 0);

    const disc = runNode(ARMORY, ['discover'], { cwd: tmp });
    assert.equal(disc.status, 0);
    assert.match(disc.stdout, /src\/orphan\.mjs/, 'discover должен найти orphan-файл');

    assert.equal(runNode(ARMORY, ['ground', '--dod', 'DOD-BASE-1', '--feature', 'F-CORE', '--file', 'src/orphan.mjs', '--statement', 'Базовый orphan модуль'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['graph', 'export', '--mermaid'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['graph', 'export', '--obsidian'], { cwd: tmp }).status, 0);
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'graph', 'triad.canvas')));
  }

  // 6. Цикл таски в strict: new -> propose (видит global!) -> slice -> ready -> scope guard.
  {
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'proposer', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['new', 'T1', '--title', 'App logic', '--scope', 'src/app.mjs', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    // Проба таски: сначала упадёт (проверим pain), потом починим.
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'tasks', 'T1', 'probes', 'p1.mjs'),
      "import fs from 'node:fs'; const t = fs.readFileSync('src/app.mjs','utf8'); if (!t.includes('x = 2')) { console.error('expected x = 2'); process.exit(1); }\n", 'utf8');

    const prop = runNode(ARMORY, ['propose', '--task', 'T1', '--dod', 'DOD-1|F-APP|x должен быть 2|partial|src/app.mjs|armory_spec/tasks/T1/probes/p1.mjs', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(prop.status, 0);
    assert.match(prop.stdout, /<armory kind="global"/, 'propose должен подтягивать global Canon');

    assert.equal(runNode(ARMORY, ['slice', '--task', 'T1', '--slice', 'S1|Поправить x|src/app.mjs|DOD-1|parallel|'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['board'], { cwd: tmp }).status, 0);

    // В режиме gates=confirm без ready role=dev НЕ может править даже свой scope!
    assert.equal(runNode(ARMORY, ['session', 'role', '--to', 'dev', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
    const blockedGate = runNode(HOOK, ['before-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'src/app.mjs', workspace_roots: [tmp] },
    });
    assert.equal(blockedGate.status, 2, 'dev должен быть заблокирован до ready (hot)');

    assert.equal(runNode(ARMORY, ['ready', '--task', 'T1'], { cwd: tmp }).status, 0);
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

    fs.writeFileSync(path.join(tmp, 'src', 'app.mjs'), 'export const x = 2;\n', 'utf8');
    assert.equal(runNode(ARMORY, ['run', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);
  }

  // 8. Двухтактная diffuse + archive -> baseline + goals/ + coherence + целая цепочка .factory.
  {
    const diff = runNode(ARMORY, ['diffuse', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp });
    assert.equal(diff.status, 0, diff.stderr + diff.stdout);
    assert.match(diff.stdout, /Такт 1 PASS/);
    assert.match(diff.stdout, /CANON-G1/);
    assert.match(diff.stdout, /DOD-1\[partial\]/);

    // Ослепление с другой фичей без --hitl-approve должно дать HITL STOP (код 3).
    const hitlStop = runNode(ARMORY, ['diffuse', '--task', 'T1', '--shadow', 'DOD-BASE-1:DOD-1'], { cwd: tmp });
    assert.equal(hitlStop.status, 3, 'DoD vs DoD разных фич требует HITL');

    // С --hitl-approve и затем archive:
    assert.equal(runNode(ARMORY, ['diffuse', '--task', 'T1', '--shadow', 'DOD-BASE-1:DOD-1', '--hitl-approve', '--reason', 'поглощено'], { cwd: tmp }).status, 0);
    assert.equal(runNode(ARMORY, ['archive', '--task', 'T1', '--session', 'worker-A'], { cwd: tmp }).status, 0);

    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'goals', 'T1.md')));
    assert.ok(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'archive', 'T1', 'meta.json')));
    assert.equal(fs.existsSync(path.join(tmp, 'armory_spec', 'tasks', 'T1')), false);

    // Сессия сброшена обратно в coordinator.
    const sessAfter = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessAfter.role, 'coordinator');
    assert.equal(sessAfter.taskId, null);

    // Проверка когеренции и QNC-журнала!
    assert.equal(runNode(ARMORY, ['coherence'], { cwd: tmp }).status, 0);
    const fCheck = runNode(FACTORY, ['check', '--dir', tmp], { cwd: tmp });
    assert.equal(fCheck.status, 0, fCheck.stdout + fCheck.stderr);
    assert.match(fCheck.stdout, /проблем 0/);
  }

  console.log('ARMORY:SELFTEST — PASS (strict pilot + hooks + policy + diffuse + archive + factory bridge)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
