#!/usr/bin/env node
/**
 * @fileoverview Универсальный тикер-хук Armory Specs (`tools/armory-hook.mjs`).
 *
 * Адаптируется под разные харнесы (`--harness cursor|claude|opencode|cli`):
 *   - Не вмешивается в обычные QNC-прогоны без `armory_spec/` / `.armory/` (кроме триггера в prompt-submit);
 *   - Автоматически включает контур Armory при явном триггере «используй армори» / «armory»;
 *   - Эмитит компактные `<armory kind="...">` блоки (тик-пульс, полиси, боль, восстановление после компактизации).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ARMORY_SCHEMA_VERSION } from '../schema/armory.mjs';
import {
  appendJsonl,
  armoryPaths,
  ensureArmoryLayout,
  formatArmoryXml,
  hasArmoryOverlay,
  isDir,
  nowIso,
  parseCliArgs,
  readFailures,
  readJsonl,
  readSession,
  readTaskMeta,
  resolveArmoryRoot,
  resolveSessionId,
  writeSession,
} from './armory-core.mjs';
import { evaluatePolicy } from './armory-policy.mjs';

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Сборка непрочитанных/последних сообщений локальной шины `.armory/bus/` без демонов. */
function readBusSummary(root, role) {
  const p = armoryPaths(root);
  if (!isDir(p.busDir)) return [];
  const msgs = [];
  for (const f of fs.readdirSync(p.busDir)) {
    if (!f.endsWith('.jsonl')) continue;
    for (const m of readJsonl(path.join(p.busDir, f))) {
      if (m.toRole === 'all' || m.toRole === role) msgs.push(m);
    }
  }
  return msgs.slice(-3);
}

/** Формирование ответа в формате конкретного харнеса. */
function emitHarnessResponse(harness, { allow = true, context = '', message = '' } = {}) {
  if (harness === 'cursor') {
    const out = {};
    if (!allow) {
      out.continue = false;
      out.permission = 'deny';
      out.user_message = message || context;
      out.agent_message = context || message;
    } else {
      out.continue = true;
      if (context) out.additional_context = context;
    }
    console.log(JSON.stringify(out));
    return;
  }

  if (harness === 'claude') {
    if (!allow) {
      console.error(context || message);
      process.exit(2);
    }
    if (context) {
      console.log(JSON.stringify({ hookSpecificOutput: { additionalContext: context } }));
    }
    return;
  }

  // OpenCode / CLI: отдаём JSON или чистый `<armory>` текст.
  if (context || !allow) {
    console.log(JSON.stringify({ allow, context, message }));
  }
  if (!allow) process.exit(2);
}

function logTick(root, sessionId, event, data = {}) {
  const p = armoryPaths(root, sessionId);
  if (!isDir(p.runtime)) return;
  appendJsonl(p.tickEvents, { ts: nowIso(), sessionId, event, ...data });
}

// ---------- main ----------

const argv = process.argv.slice(2);
const event = argv[0] || '';
const args = parseCliArgs(argv.slice(1));
const harness = String(args.harness && args.harness !== true ? args.harness : 'cli');
const payload = readStdinJson();

const startDir = payload.workspace_roots?.[0] || payload.cwd || process.cwd();
const root = resolveArmoryRoot(startDir, args.dir);
const sid = resolveSessionId(args.session || payload.session_id || payload.conversation_id);
const activeOverlay = hasArmoryOverlay(root);
let session = activeOverlay ? readSession(root, sid) : null;

// Быстрый выход для чистых QNC-прогонов: если нет активной сессии и это не явная команда включения Armory — не мешаем.
const promptText = String(payload.prompt || payload.user_prompt || payload.text || '');
const triggerRx = /(?:(?:используй|включи|запусти|активируй|через)\s+(?:армори|armory)|(?:use|enable|start|activate|with)\s+armory\b)/i;

if (event === 'prompt-submit') {
  if (!session && !triggerRx.test(promptText)) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  if (!session) {
    ensureArmoryLayout(root);
    const gates = /\bauto\b|автоворота/i.test(promptText) ? 'auto' : 'confirm';
    const strict = !/\brelaxed\b|мягкий\s+режим/i.test(promptText);
    session = writeSession(root, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      sessionId: sid,
      harness,
      role: 'coordinator',
      taskId: null,
      phase: 'propose',
      strict,
      gates,
      activeSkill: 'armory-coordinator',
      tickCount: 1,
      editsSinceLastRun: 0,
      startedAt: nowIso(),
      lastCheckAt: null,
      lastJournalAt: nowIso(),
      lastCompactAt: null,
    });
    logTick(root, sid, 'autostart', { harness, strict, gates });
    const bootXml = formatArmoryXml('bootstrap', { role: 'coordinator', strict, gates, session: sid },
      [
        'Armory Specs активирован по триггеру.',
        'Твоя стартовая роль: coordinator. Прочитай `ARMORY.md` (тонкий роутер).',
        'Первый шаг: `node tools/armory.mjs status` или `discover` / `new <id>`.',
      ].join('\n'));
    emitHarnessResponse(harness, { allow: true, context: bootXml });
    process.exit(0);
  }

  // Активная сессия: тик-пульс + unread шина + pain.
  const ticks = session.tickCount + 1;
  session = writeSession(root, { ...session, tickCount: ticks });
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  const bus = readBusSummary(root, session.role);
  const lines = [
    `tick=${ticks} role=${session.role} task=${session.taskId || '—'} phase=${session.phase || '—'} edits_since_run=${session.editsSinceLastRun}`,
  ];
  if (fail && fail.failed > 0) lines.push(`pain: ${fail.failed} failed -> \`node tools/armory.mjs pain --task ${session.taskId}\``);
  if (bus.length) lines.push(`bus(${bus.length}): ` + bus.map((m) => `${m.fromRole}: ${m.text}`).join(' | '));
  logTick(root, sid, 'prompt-tick', { ticks });
  emitHarnessResponse(harness, {
    allow: true,
    context: formatArmoryXml('tick', { role: session.role, task: session.taskId || '', tick: ticks }, lines.join('\n')),
  });
  process.exit(0);
}

// Для остальных хуков: если оверлей не инициализирован и путь не в `armory_spec/canon/`, сразу выходим.
const toolInput = payload.tool_input || payload.input || {};
const fileTarget = payload.file_path || toolInput.file_path || toolInput.path || toolInput.target_file || args.file || '';
const shellTarget = toolInput.command || payload.command || args.shell || '';

if (!activeOverlay && !String(fileTarget).replace(/\\/g, '/').includes('armory_spec/canon')) {
  emitHarnessResponse(harness, { allow: true });
  process.exit(0);
}

if (event === 'before-edit') {
  if (!fileTarget) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const res = evaluatePolicy(root, session, { kind: 'edit', target: fileTarget });
  logTick(root, sid, 'before-edit', { file: fileTarget, decision: res.decision });
  if (res.decision === 'deny') {
    const xml = formatArmoryXml('policy', { decision: 'deny', role: session?.role || 'none' }, res.reason);
    emitHarnessResponse(harness, { allow: false, context: xml, message: res.reason });
    process.exit(2);
  }
  const ctx = res.canonHints.length
    ? formatArmoryXml('canon', { file: fileTarget }, `Учитывай Canon перед правкой:\n- ${res.canonHints.join('\n- ')}`)
    : (res.decision === 'warn' ? formatArmoryXml('policy', { decision: 'warn' }, res.reason) : '');
  emitHarnessResponse(harness, { allow: true, context: ctx });
  process.exit(0);
}

if (event === 'before-shell') {
  if (!shellTarget) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const res = evaluatePolicy(root, session, { kind: 'shell', target: shellTarget });
  logTick(root, sid, 'before-shell', { decision: res.decision });
  if (res.decision === 'deny') {
    const xml = formatArmoryXml('policy', { decision: 'deny', role: session?.role || 'none' }, res.reason);
    emitHarnessResponse(harness, { allow: false, context: xml, message: res.reason });
    process.exit(2);
  }
  emitHarnessResponse(harness, { allow: true });
  process.exit(0);
}

if (event === 'after-edit') {
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const edits = session.editsSinceLastRun + 1;
  session = writeSession(root, { ...session, editsSinceLastRun: edits, tickCount: session.tickCount + 1 });
  logTick(root, sid, 'after-edit', { file: fileTarget, editsSinceLastRun: edits });
  const ctx = edits >= 5
    ? formatArmoryXml('tick', { role: session.role, task: session.taskId || '', edits },
      `Сделано ${edits} правок без прогона проб. Запусти \`node tools/armory.mjs run --task ${session.taskId || '<id>'}\`.`)
    : '';
  emitHarnessResponse(harness, { allow: true, context: ctx });
  process.exit(0);
}

if (event === 'pre-compact') {
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  session = writeSession(root, { ...session, lastCompactAt: nowIso() });
  logTick(root, sid, 'pre-compact', { task: session.taskId, phase: session.phase });
  const xml = formatArmoryXml('recovery', { role: session.role, task: session.taskId || '', phase: session.phase || '' }, [
    `Якорь после компактизации: session=${sid}, role=${session.role}, phase=${session.phase || '—'}, task=${session.taskId || '—'}`,
    meta ? `scope=${meta.scope.join(', ') || '—'} | readiness=${meta.readiness}` : '',
    fail && fail.failed > 0 ? `unfixed_pain=${fail.failed}` : 'unfixed_pain=0',
    'Для восстановления прочитай: `node tools/armory.mjs status` и `ARMORY.md`.',
  ].filter(Boolean).join('\n'));
  emitHarnessResponse(harness, { allow: true, context: xml });
  process.exit(0);
}

if (event === 'stop') {
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  const notes = [];
  if (session.strict && session.editsSinceLastRun > 0 && session.role === 'dev') {
    notes.push(`Есть ${session.editsSinceLastRun} непроверенных правок без \`armory run\`.`);
  }
  if (fail && fail.failed > 0) {
    notes.push(`Остаются ${fail.failed} непройденных проб в failures.json.`);
  }
  logTick(root, sid, 'stop', { notes: notes.length });
  const ctx = notes.length
    ? formatArmoryXml('stop_check', { role: session.role, task: session.taskId || '' }, notes.join('\n'))
    : '';
  emitHarnessResponse(harness, { allow: true, context: ctx });
  process.exit(0);
}

emitHarnessResponse(harness, { allow: true });
