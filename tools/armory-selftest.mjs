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
    assert.match(out.additional_context, /profile="balanced"/);
    assert.ok(fs.existsSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json')));

    const sessBalanced = JSON.parse(fs.readFileSync(path.join(tmp, '.armory', 'sessions', 'worker-A.json'), 'utf8'));
    assert.equal(sessBalanced.profile, 'balanced');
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

    // Имитация правки вики-файла канона (after-edit -> каскадный rootHash -> canon_updated в тикере):
    fs.writeFileSync(path.join(tmp, 'armory_spec', 'canon', 'auth', 'SPEC.md'), '# Auth Canon v3\n', 'utf8');
    assert.equal(runNode(HOOK, ['after-edit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { file_path: 'armory_spec/canon/auth/SPEC.md', workspace_roots: [tmp] },
    }).status, 0);
    const tickCanon = runNode(HOOK, ['prompt-submit', '--harness', 'cursor'], {
      cwd: tmp,
      env: { ARMORY_SESSION_ID: 'worker-A' },
      stdin: { prompt: 'после правки канона', workspace_roots: [tmp] },
    });
    assert.match(JSON.parse(tickCanon.stdout.trim()).additional_context, /canon_updated/);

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
    assert.match(diff.stdout, /DOD-1\[partial\]/);
    assert.match(diff.stdout, /NEEDS_REVIEW/);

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
    fs.rmSync(path.join(tmp, 'armory_spec', 'tasks', 'T_NOSLICE'), { recursive: true, force: true });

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

  console.log('ARMORY:SELFTEST — PASS (strict pilot + hooks + policy + diffuse + archive + factory bridge)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
