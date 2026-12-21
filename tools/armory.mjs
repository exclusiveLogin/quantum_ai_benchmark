#!/usr/bin/env node
/**
 * @fileoverview Единый CLI оверлея Armory Specs (`tools/armory.mjs`).
 *
 * Поддерживает OpenSpec-подобный фасад и детальные команды:
 *   - каркас и сессии: `init`, `status`, `session start|role|task|phase|end`
 *   - цикл тасок: `new [--from-draft]`, `propose`, `warm`, `ready`, `pause`, `drop`, `reopen`, `run`, `slice`, `board`, `task fsm`
 *     (все переходы phase/readiness проходят через таблицу `tools/armory-fsm.mjs`)
 *   - коммуникация: `handoff`, `msg`, `inbox`
 *   - ментальная карта и RSI (Этап 2 / 2.5): `discover`, `ground`, `impact`, `graph`, `tool`, `coherence`
 *   - внимание и диффузия (Этап 3): `pain`, `diffuse`, `archive`
 */
import { driftSummary } from './armory-drift.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  DoDCriterion,
  OpenQuestion,
  TaskSlice,
  checkArmory,
} from '../schema/armory.mjs';
import {
  appendJsonl,
  armoryPaths,
  auditInitHashes,
  pruneInitDrafts,
  upsertDrafts,
  bumpSessionSeq,
  computeFeatureHash,
  endSessionCleanly,
  ensureArmoryLayout,
  findOtherBusySessions,
  findParentArmoryScope,
  formatArmoryXml,
  gitPrefix,
  hasOrphanedSessionMarker,
  hasTaskProbeFiles,
  isFile,
  isSlicePlanReady,
  listActiveTasks,
  listChildArmoryScopes,
  listFeatures,
  listSessions,
  busAddressed,
  releaseTaskSessions,
  matchScope,
  normPath,
  nowIso,
  parseCliArgs,
  readArmoryConfig,
  readCanon,
  readFailures,
  readJson,
  readJsonl,
  readRolesMerge,
  readSession,
  readTaskMeta,
  recordHitlDecision,
  readTriad,
  resolveArmoryRoot,
  resolveEffectiveProfile,
  resolveSessionId,
  syncFactoryEvent,
  syncFactoryRole,
  syncFactoryTask,
  writeArmoryConfig,
  writeJson,
  writeSession,
  writeSliceBriefFile,
  writeTaskMeta,
  renderRefusal,
  sha256File,
} from './armory-core.mjs';
import { computeImpact, formatPruneLine, rebuildGraph } from './armory-graph.mjs';
import { closeTamper, effectAfterTool, tamperBlock, writeSnapshot } from './armory-protect.mjs';
import {
  captureHotEvidence,
  cleanTreeRefusal,
  declineAdoption,
  guardProbeTouch,
  readHead,
  suggestAdoption,
} from './armory-honesty.mjs';
import { assertFeatureSignals, buildDossier, selectLevel, unknownSignal } from './armory-optics.mjs';
import {
  checkOverrides,
  formatTrace,
  listOverrideFiles,
  readTraversal,
  resolveTrace,
} from './armory-overrides.mjs';
import { checkTransition, formatFsmTable, formatNextStep, nextStep } from './armory-fsm.mjs';
import { runTaskProbes } from './armory-diffuse.mjs';

function die(msg, code = 2) {
  console.error(renderRefusal(msg));
  process.exit(code);
}

/** Гейт FSM: нелегальный переход завершает команду с подсказкой скилла. */
function guardTransition(meta, event, opts) {
  const err = checkTransition(meta, event, opts);
  if (err) die(err);
}

function resolveProfileConfig(root, args, fallbackProfile = 'balanced') {
  const raw = args.profile && args.profile !== true ? String(args.profile).toLowerCase() : null;
  const requestedProfile = raw && ['strict', 'balanced', 'relaxed', 'normal'].includes(raw)
    ? raw
    : (args.strict ? 'strict' : (args.relaxed ? 'relaxed' : null));
  const requestedGates = args.auto
    ? 'auto'
    : (args.gates && args.gates !== true ? String(args.gates).toLowerCase() : null);

  const res = resolveEffectiveProfile(root, { requestedProfile, requestedGates, fallbackProfile });
  if (!res.ok) die(res.reason);
  return res;
}

/** Сборка компактного JIT-контекста для роли/фазы в формате `<armory>`. */
function buildJitBrief(root, session, meta) {
  const canon = readCanon(root);
  const globalRules = canon.rules.filter((r) => r.scope.includes('global')).map((r) => `${r.id}: ${r.title}`);
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  const profile = session.profile || (session.strict ? 'strict' : 'balanced');
  const status = session.status || 'busy';
  const look = session.taskId ? `armory_spec/tasks/${session.taskId}/meta.json` : 'ARMORY.md';
  const lines = [
    `role=${session.role} | status=${status} | phase=${session.phase || '—'} | task=${session.taskId || '—'} | profile=${profile} | gates=${session.gates} | seq=${session.seq || 0}`,
  ];
  if (status === 'blocked') {
    lines.push(`blocked_by=${session.blockedBy || 'coordinator'} | reason=${session.statusReason || 'ожидание разблокировки'}`);
  }
  if (meta) {
    lines.push(`readiness=${meta.readiness} | paused=${meta.paused} | scope=${meta.scope.join(', ') || '—'}`);
    if (session.role === 'dev' && meta.slices?.length) {
      const briefs = meta.slices
        .filter((s) => s.status !== 'done')
        .map((s) => `${s.id}:${isSlicePlanReady(s) ? `READY(${s.steps.length}ш->${s.briefFile})` : 'NO_PLAN'}`);
      if (briefs.length) lines.push(`dev_briefs: ${briefs.join(' | ')}`);
    }
  }
  if (globalRules.length && ['propose', 'diffuse', 'baseline'].includes(session.phase || '')) {
    lines.push(`global_canon: ${globalRules.join(' ; ')}`);
  }
  const rolesDoc = readRolesMerge(root);
  if (rolesDoc?.mergedRoles?.[session.role]) {
    const rm = rolesDoc.mergedRoles[session.role];
    lines.push(`workflow=armory (Role Merge #${rolesDoc.hash || ''}; при отключении вернётся ${rolesDoc.fallbackWorkflow}; external=[${rolesDoc.externalRoles.join(',')}])`);
    if (rm.absorbedProjectRoles?.length || rm.injectedRules?.length) {
      lines.push(`role_merge(${session.role}): absorbed=[${rm.absorbedProjectRoles.join(',')}]${rm.injectedRules.length ? ` | rules: ${rm.injectedRules.join(' ; ')}` : ''}`);
    }
  }
  const driftLine = driftSummary(root, session.taskId || null, session.phase || null);
  if (driftLine) lines.push(driftLine);
  if (fail && (fail.failed > 0 || fail.stale)) {
    lines.push(`probe_report: failed=${fail.failed} stale=${Boolean(fail.stale)} -> \`node tools/armory.mjs pain --task ${session.taskId}\``);
  }
  return formatArmoryXml('jit', {
    role: session.role,
    status,
    task: session.taskId || '',
    phase: session.phase || '',
    look,
  }, lines.join('\n'));
}

// ---------- init / status ----------

function cmdProcess(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sub = args._[0] || '';
  const id = String(args._[1] || (args.id && args.id !== true ? args.id : '')).trim();
  if (sub !== 'done' || !id) die('process: нужно `process done <uuid> --resolution accepted|reverted|rejected`');
  const resolution = String(args.resolution && args.resolution !== true ? args.resolution : '').trim();
  if (!['accepted', 'reverted', 'rejected'].includes(resolution)) die('process done: нужен --resolution accepted|reverted|rejected');
  const sess = readSession(root, resolveSessionId(args.session));
  const res = closeTamper(root, id, { resolution, note: args.note && args.note !== true ? String(args.note) : '', role: sess?.role || 'architect' });
  if (!res.ok) die(res.reason);
  console.log(`process done: ${id} ${resolution}`);
  if (resolution === 'rejected') {
    console.log('снимок не переснят: если правка ещё в дереве, откати её (`git checkout -- <file>`), иначе цель откроется снова; оставить правку — `--resolution accepted`');
  }
}

function cmdInit(args) {
  const startedAt = nowIso();
  // `--nested` ставит скоуп в текущей папке (или `--dir`), даже если выше уже есть Armory.
  const root = args.nested
    ? path.resolve(process.cwd(), args.dir && args.dir !== true ? String(args.dir) : '.')
    : resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const audit = auditInitHashes(root);
  const pruned = pruneInitDrafts(root, audit);
  const queued = upsertDrafts(root, audit, { force: Boolean(args.force) });
  const rebuilt = rebuildGraph(root, { since: startedAt });
  writeSnapshot(root);
  const optics = readTraversal(root);
  console.log(formatArmoryXml('init', {
    status: 'pass',
    queued: queued.added.length,
    skipped: queued.skipped.length,
    pruned: pruned.length,
    prune_removed: rebuilt.removed.length,
    prune_drafted: rebuilt.drafted.length,
    look: 'armory_spec/drafts/',
  },
    [
      formatPruneLine(rebuilt),
      `Оптика: ${optics.file || 'встроенный дефолт'}${optics.exclude.length ? ` exclude=[${optics.exclude.join(', ')}]` : ''}${optics.include.length ? ` include=[${optics.include.join(', ')}]` : ''}.`,
      'Каркас готов. Повтор не плодит вторые строки.',
      'Скрипт не решает, что является фичей, задачей или сиротой. Это делает модель.',
      `В проверку добавлено: ${queued.added.join(', ') || 'ничего'}.`,
      `Пропущено как уже стоящее в очереди или закрытое: ${queued.skipped.length}.`,
      `Prune (расхождение ушло, строка закрыта): ${pruned.join(', ') || 'ничего'}.`,
      'Новые файлы init не видит: сирот вне codeRefs ищет модель (query --grep / discover).',
      'Срезы: drafts/design.jsonl (файлы), drafts/features.jsonl (дока и фичи), drafts/tasks.jsonl (задачи).',
    ].join('\n')));
}

function cmdScope(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const session = readSession(root, sid);
  const parent = findParentArmoryScope(root);
  const children = listChildArmoryScopes(root);
  console.log(formatArmoryXml('scope', {
    root,
    parent: parent || '',
    gitPrefix: gitPrefix(root),
    session: session ? sid : '',
  }, [
    `parentScope: ${parent || '—'}`,
    `childScopes: ${children.join(', ') || '—'}`,
    `gitPrefix: ${gitPrefix(root) || '—'}`,
    `activeSession: ${session ? `${sid} (${session.role || 'none'})` : '—'}`,
  ].join('\n')));
}

function cmdDraft(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sub = args._[0] || 'list';
  const sliceRaw = (args.multi.slice && args.multi.slice[0]) || (args.slice && args.slice !== true ? args.slice : 'features');
  const slice = String(sliceRaw);
  if (sub === 'list') {
    const rows = readJsonl(pathJoinDraft(root, slice));
    console.log(formatArmoryXml('draft', { slice, count: rows.length, look: `armory_spec/drafts/${slice}.jsonl` },
      rows.map((r) => `- ${r.status} ${r.key} [${r.kind}] ${r.reason || ''}`).join('\n') || '(пусто)'));
    return;
  }
  if (sub === 'add' || sub === 'done') {
    const key = String(args.key && args.key !== true ? args.key : '').trim();
    if (!key) die('draft: нужен --key');
    const fileRaw = args.multi.file?.[0] ?? args.file;
    const file = fileRaw && fileRaw !== true ? normPath(String(fileRaw)) : null;
    const res = upsertDrafts(root, [{
      key,
      slice,
      path: file,
      kind: args.kind && args.kind !== true ? String(args.kind) : (slice === 'tasks' ? 'task' : 'feature'),
      title: args.title && args.title !== true ? String(args.title) : key,
      reason: args.reason && args.reason !== true ? String(args.reason) : (sub === 'done' ? 'модель закрыла драфт' : 'модель поставила драфт'),
      sha256: null,
      status: sub === 'done' ? 'done' : 'pending',
      origin: 'model',
    }], { force: Boolean(args.force) || sub === 'done' });
    console.log(formatArmoryXml('draft', { slice, key, status: sub === 'done' ? 'done' : 'pending' },
      `записано=${res.added.length} пропущено=${res.skipped.length}`));
    return;
  }
  die(`draft: неизвестная подкоманда ${sub}`);
}

function pathJoinDraft(root, slice) {
  const name = ['design', 'features', 'tasks'].includes(slice) ? slice : 'features';
  return path.join(armoryPaths(root).draftsDir, `${name}.jsonl`);
}

function cmdStatus(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const tasks = listActiveTasks(root);
  if (!s) {
    if (hasOrphanedSessionMarker(root, sid)) {
      const taskNames = tasks.map((t) => `${t.id}(${t.phase})`).join(', ') || 'нет';
      console.log(formatArmoryXml('status', { session: sid, active: 'false', coherence_warning: 'orphaned_session' },
        [
          `ВНИМАНИЕ: файл сессии Armory (sessions/${sid}.json) был удалён без штатного выхода (\`session end\`).`,
          `Режим Armory сейчас ОТКЛЮЧЁН (воркфлоу не действует), но остаётся риск нарушения когеренции незавершённых задач: [${taskNames}].`,
          `Для возврата контроля запусти \`node tools/armory.mjs session start --role coordinator\` или скажи «используй армори».`,
        ].join('\n')));
      return;
    }
    console.log(formatArmoryXml('status', { session: sid, active: 'false' },
      `Активной сессии нет (root=${normPath(root)}). Воркфлоу Armory отключён — работай как обычный агент. Включить: \`node tools/armory.mjs session start --role coordinator\`.`));
    return;
  }
  const meta = s.taskId ? readTaskMeta(root, s.taskId) : null;
  const fail = s.taskId ? readFailures(root, s.taskId) : null;
  const profile = s.profile || (s.strict ? 'strict' : 'balanced');
  const status = s.status || 'busy';
  const lines = [
    `session=${s.sessionId} status=${status} harness=${s.harness} role=${s.role} profile=${profile} strict=${s.strict} gates=${s.gates} seq=${s.seq || 0}`,
    status === 'blocked' ? `blocked_by=${s.blockedBy || 'coordinator'} reason=${s.statusReason || '—'}` : null,
    `task=${s.taskId || 'none'} phase=${s.phase || 'none'} readiness=${meta?.readiness || '—'} paused=${meta?.paused ?? false}`,
    `active_tasks=${tasks.length} ticks=${s.tickCount} edits_since_run=${s.editsSinceLastRun}`,
    `probe_report=${fail ? `failed:${fail.failed},stale:${Boolean(fail.stale)},layer:${fail.layer}` : 'none'}`,
  ].filter(Boolean);
  console.log(formatArmoryXml('status', {
    role: s.role,
    status,
    task: s.taskId || '',
    phase: s.phase || '',
    look: s.taskId ? `armory_spec/tasks/${s.taskId}/meta.json` : 'ARMORY.md',
  }, lines.join('\n')));
}

// ---------- session ----------

function blockSessionEntry(root, targetSess, byLabel, reason) {
  const updated = writeSession(root, {
    ...targetSess,
    status: 'blocked',
    blockedBy: byLabel,
    statusReason: reason,
    seq: (targetSess.seq || 0) + 1,
  });
  const p = armoryPaths(root);
  appendJsonl(path.join(p.busDir, 'coordinator.jsonl'), {
    ts: nowIso(),
    fromWorker: byLabel,
    fromRole: 'coordinator',
    toRole: targetSess.role,
    toSession: targetSess.sessionId,
    taskId: targetSess.taskId || null,
    text: `BLOCKED: ${reason}`,
    readBy: [],
  });
  return updated;
}

function unblockSessionEntry(root, targetSess) {
  return writeSession(root, {
    ...targetSess,
    status: 'busy',
    blockedBy: null,
    statusReason: '',
    seq: (targetSess.seq || 0) + 1,
  });
}

function cmdSession(args) {
  const sub = args._[0] || 'status';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  // Каркас ставит только старт сессии: выход и чтение не пишут armory_spec/.
  if (sub === 'start') ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);

  if (sub === 'status') return cmdStatus(args);

  if (sub === 'list') {
    const sessions = listSessions(root);
    if (!sessions.length) {
      console.log('Активных или сохранённых сессий нет.');
      return;
    }
    const lines = sessions.map((s) => {
      const st = s.status || 'busy';
      const extra = st === 'blocked' ? ` reason="${s.statusReason || '—'}" by=${s.blockedBy || '—'}` : '';
      return `- ${s.sessionId}: status=${st} role=${s.role} task=${s.taskId || '—'} phase=${s.phase || '—'} profile=${s.profile}${extra}`;
    });
    console.log(formatArmoryXml('sessions', { count: sessions.length, look: '.armory/sessions/' }, lines.join('\n')));
    return;
  }

  if (sub === 'start') {
    const taskId = args.task && args.task !== true ? String(args.task) : (cur?.taskId || null);
    const meta = taskId ? readTaskMeta(root, taskId) : null;
    const role = String(args.role && args.role !== true ? args.role : 'coordinator');
    const { profile, strict, gates } = resolveProfileConfig(root, args, cur?.profile || 'balanced');
    if (role === 'architect') {
      const busy = findOtherBusySessions(root, sid);
      if (busy.length > 0 && !args['lock-sessions']) {
        const list = busy.map((s) => `${s.sessionId}(${s.role}${s.taskId ? `:${s.taskId}` : ''})`).join(', ');
        die(`нельзя стартовать сразу в architect, пока работают busy-сессии [${list}]. Дождись их остановки или добавь \`--lock-sessions\`.`);
      }
      if (args['lock-sessions']) {
        for (const b of findOtherBusySessions(root, sid, { includeIdle: true })) blockSessionEntry(root, b, `architect:${sid}`, 'canon_lock: правка Canon архитектором');
      }
    }
    const next = writeSession(root, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      sessionId: sid,
      harness: String(args.harness && args.harness !== true ? args.harness : 'cli'),
      role,
      status: 'busy',
      statusReason: '',
      blockedBy: null,
      taskId,
      phase: args.phase && args.phase !== true ? String(args.phase) : (meta?.phase || (role === 'dev' ? 'implement' : 'propose')),
      profile,
      strict,
      gates,
      activeSkill: args.skill && args.skill !== true ? String(args.skill) : `armory-${role}`,
      seq: 1,
      injectedSeq: 0,
      canonHash: readCanon(root).rootHash || null,
      seenCanon: [],
      lastBusAt: null,
      tickCount: 0,
      editsSinceLastRun: 0,
      startedAt: nowIso(),
      lastCheckAt: null,
      lastJournalAt: nowIso(),
      lastCompactAt: null,
    });
    syncFactoryRole(root, role, 'armory session start', 'self');
    console.log(buildJitBrief(root, next, meta));
    return;
  }

  // Заблокированная сессия ждёт снятия блока извне: сама ни снять, ни поставить блок не может.
  if (cur?.status === 'blocked' && (sub === 'block' || sub === 'unblock')) {
    die(`сессия ${sid} заблокирована (${cur.blockedBy || 'coordinator'}): ${cur.statusReason}. Блок снимает другая сессия или человек: \`session unblock --target ${sid}\`.`);
  }

  if (sub === 'block') {
    const targetId = args.target && args.target !== true ? String(args.target) : null;
    const reason = args.reason && args.reason !== true ? String(args.reason) : 'приостановлено координатором';
    const byLabel = cur ? `${cur.role}:${cur.sessionId}` : `coordinator:${sid}`;
    const all = listSessions(root);
    const targets = args.all
      ? all.filter((s) => s.sessionId !== sid)
      : (targetId ? all.filter((s) => s.sessionId === targetId) : []);
    if (!targets.length) die('session block: укажи --target <sessionId> или --all (исключая текущую сессию)');
    const blockedNames = [];
    for (const t of targets) {
      blockSessionEntry(root, t, byLabel, reason);
      blockedNames.push(t.sessionId);
    }
    console.log(formatArmoryXml('blocked', { targets: blockedNames.join(','), look: '.armory/sessions/' },
      `Заблокированы сессии [${blockedNames.join(', ')}] (reason="${reason}").`));
    return;
  }

  if (sub === 'unblock') {
    const targetId = args.target && args.target !== true ? String(args.target) : null;
    const canonLockOnly = Boolean(args['canon-lock'] || args['unlock-sessions']);
    const all = listSessions(root);
    const targets = all.filter((s) => {
      if (s.status !== 'blocked') return false;
      if (targetId) return s.sessionId === targetId;
      if (canonLockOnly) return String(s.statusReason || '').startsWith('canon_lock') || String(s.blockedBy || '').startsWith('architect:');
      return Boolean(args.all);
    });
    if (!targets.length) die('session unblock: некого разблокировать (укажи --target <sid>, --canon-lock или --all)');
    const resumed = [];
    for (const t of targets) {
      unblockSessionEntry(root, t);
      resumed.push(t.sessionId);
    }
    console.log(formatArmoryXml('unblocked', { targets: resumed.join(','), look: '.armory/sessions/' },
      `Разблокированы сессии [${resumed.join(', ')}] -> status=busy.`));
    return;
  }

  if (!cur) die('нет активной сессии; сначала `armory session start`');

  if (sub === 'stop') {
    if (cur.status === 'blocked') {
      die(`сессия ${sid} заблокирована (${cur.blockedBy || 'coordinator'}): ${cur.statusReason}. Снять блок можно только через \`session unblock\`.`);
    }
    const reason = args.reason && args.reason !== true ? String(args.reason) : 'штатная остановка агентом';
    writeSession(root, { ...cur, status: 'stopped', statusReason: reason, seq: (cur.seq || 0) + 1 });
    console.log(formatArmoryXml('stopped', { session: sid, status: 'stopped', look: `.armory/sessions/${sid}.json` },
      `Сессия ${sid} переведена в status=stopped (${reason}). Возобновить: \`session resume\` или новый промпт.`));
    return;
  }

  if (sub === 'resume') {
    if (cur.status === 'blocked') {
      die(`сессия ${sid} заблокирована (${cur.blockedBy || 'coordinator'}): ${cur.statusReason}. Дождись \`session unblock --target ${sid}\`.`);
    }
    const next = writeSession(root, { ...cur, status: 'busy', statusReason: '', blockedBy: null, seq: (cur.seq || 0) + 1 });
    console.log(buildJitBrief(root, next, next.taskId ? readTaskMeta(root, next.taskId) : null));
    return;
  }

  if (cur.status === 'blocked' && sub !== 'end') {
    die(`сессия ${sid} заблокирована (${cur.blockedBy || 'coordinator'}): ${cur.statusReason}. Сними блок через \`session unblock --target ${sid}\`.`);
  }

  if (sub === 'role') {
    const to = args.to && args.to !== true ? String(args.to) : (args.role && args.role !== true ? String(args.role) : null);
    if (!to) die('session role: нужен --to <role>');
    const lockedList = [];
    if (to === 'architect') {
      const busy = findOtherBusySessions(root, sid);
      if (busy.length > 0 && !args['lock-sessions']) {
        const list = busy.map((s) => `${s.sessionId}(${s.role}${s.taskId ? `:${s.taskId}` : ''})`).join(', ');
        die(`нельзя надеть роль architect, пока в работе есть busy-сессии [${list}]. Дождись их перехода в stopped/end или осознанно поставь на паузу: \`node tools/armory.mjs session role --to architect --lock-sessions\`.`);
      }
      if (args['lock-sessions']) {
        for (const b of findOtherBusySessions(root, sid, { includeIdle: true })) {
          blockSessionEntry(root, b, `architect:${sid}`, 'canon_lock: правка Canon архитектором');
          lockedList.push(b.sessionId);
        }
      }
    }

    const unlockedList = [];
    if (cur.role === 'architect' && to !== 'architect' && args['unlock-sessions']) {
      for (const s of listSessions(root)) {
        if (s.status === 'blocked' && (s.blockedBy === `architect:${sid}` || String(s.statusReason || '').startsWith('canon_lock'))) {
          unblockSessionEntry(root, s);
          unlockedList.push(s.sessionId);
        }
      }
    }

    const taskId = args.task && args.task !== true ? String(args.task) : cur.taskId;
    const meta = taskId ? readTaskMeta(root, taskId) : null;
    const phase = args.phase && args.phase !== true
      ? String(args.phase)
      : (to === 'dev' ? 'implement' : (to === 'diffuser' ? 'diffuse' : (meta?.phase || cur.phase)));
    const next = writeSession(root, {
      ...cur,
      status: 'busy',
      role: to,
      taskId,
      phase,
      activeSkill: `armory-${to}`,
      seq: (cur.seq || 0) + 1,
      lastJournalAt: nowIso(),
    });
    syncFactoryRole(root, to, args.why && args.why !== true ? String(args.why) : 'armory role switch', 'self');
    if (lockedList.length) {
      console.log(`canon_lock: поставлены на паузу (blocked) сессии [${lockedList.join(', ')}]`);
    }
    if (unlockedList.length) {
      console.log(`canon_unlock: разблокированы (busy) сессии [${unlockedList.join(', ')}]`);
    }
    console.log(buildJitBrief(root, next, meta));
    return;
  }

  if (sub === 'task') {
    const taskId = args.id && args.id !== true ? String(args.id) : (args.task && args.task !== true ? String(args.task) : null);
    if (!taskId) die('session task: нужен --id <taskId>');
    const meta = readTaskMeta(root, taskId);
    if (!meta) die(`задача ${taskId} не найдена в armory_spec/tasks/`);
    const next = writeSession(root, { ...cur, taskId, phase: meta.phase, seq: (cur.seq || 0) + 1, seenCanon: [] });
    console.log(buildJitBrief(root, next, meta));
    return;
  }

  if (sub === 'phase') {
    const phase = args.to && args.to !== true ? String(args.to) : (args.phase && args.phase !== true ? String(args.phase) : null);
    if (!phase) die('session phase: нужен --to <propose|implement|diffuse|baseline>');
    const next = writeSession(root, { ...cur, phase, seq: (cur.seq || 0) + 1 });
    syncFactoryEvent(root, 'armory.phase', next.role, next.taskId, { phase, summary: `phase=${phase}` });
    console.log(`session ${sid}: phase=${phase}`);
    return;
  }

  if (sub === 'profile') {
    const to = args.to && args.to !== true ? String(args.to).toLowerCase() : (args.profile && args.profile !== true ? String(args.profile).toLowerCase() : null);
    if (!to || !['strict', 'balanced', 'relaxed', 'normal'].includes(to)) die('session profile: нужен --to <strict|normal>');
    const { profile, strict, gates } = resolveProfileConfig(root, { ...args, profile: to }, to);
    const next = writeSession(root, { ...cur, profile, strict, gates, seq: (cur.seq || 0) + 1 });
    syncFactoryEvent(root, 'armory.phase', next.role, next.taskId, { profile, summary: `profile=${profile} gates=${gates}` });
    console.log(buildJitBrief(root, next, next.taskId ? readTaskMeta(root, next.taskId) : null));
    return;
  }

  if (sub === 'end') {
    endSessionCleanly(root, sid);
    syncFactoryEvent(root, 'armory.phase', cur.role, cur.taskId, { ended: true, summary: `session ${sid} closed` });
    const leftTaskNote = cur.taskId
      ? `Задача ${cur.taskId} сохранена в armory_spec/tasks/${cur.taskId}/ (не удалена).`
      : '';
    console.log(formatArmoryXml('exit', { session: sid, active: 'false' }, [
      `Сессия Armory ${sid} закрыта. Режим Armory ОТКЛЮЧЁН.`,
      'Не следуй больше воркфлоу Armory (не вызывай `new/propose/slice/diffuse/archive`, смены ролей и `armory run`). Работай как обычный агент.',
      leftTaskNote,
      'Защита `armory_spec/canon/**` остаётся активной.',
    ].filter(Boolean).join('\n')));
    return;
  }

  die(`session: неизвестная подкоманда ${sub}`);
}

// ---------- task / new / propose / pause / drop / slice / board ----------

function parseScopeList(args) {
  const raw = [...(args.multi.scope || [])];
  if (args.scope && args.scope !== true) raw.push(args.scope);
  const arr = raw.flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  return [...new Set(arr.map(normPath))];
}

function cmdNew(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  // Вход из драфта: `new --from-draft <key>` берёт title/file из drafts/tasks.jsonl.
  const draftKey = args['from-draft'] && args['from-draft'] !== true ? String(args['from-draft']).trim() : null;
  const draft = draftKey
    ? (readJsonl(pathJoinDraft(root, 'tasks')).find((r) => r.key === draftKey)
      || readJsonl(path.join(p.historyDir, 'drafts.jsonl')).filter((r) => r.slice === 'tasks' && r.key === draftKey).pop()
      || null)
    : null;
  if (draftKey && !draft) die(`new --from-draft: драфт ${draftKey} не найден в armory_spec/drafts/tasks.jsonl (поставь через \`draft add --slice tasks --key ${draftKey}\`)`);
  if (draft && draft.status === 'done' && !args.force) die(`new --from-draft: драфт ${draftKey} уже разобран (status=done); переобработка — \`--force\``);

  const id = String(args.id && args.id !== true ? args.id : (args._[0] || draftKey || '')).trim();
  if (!id) die('new: укажи id задачи (`armory new T1 --title "..."`)');
  const existing = readTaskMeta(root, id);
  if (existing) die(`задача ${id} уже существует (phase=${existing.phase}); дальше: ${formatNextStep(nextStep(existing))}`);
  guardTransition(null, 'new');

  const title = args.title && args.title !== true ? String(args.title) : (draft?.title || id);
  const scope = [...new Set([...parseScopeList(args), ...(draft?.path ? [normPath(draft.path)] : [])])];
  const features = (args.multi.feature || []).map(String);
  const meta = writeTaskMeta(root, {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    id,
    title,
    phase: 'propose',
    readiness: 'cold',
    paused: false,
    dropped: false,
    featureRefs: features,
    dodIds: [],
    scope,
    canonRefs: [],
    blastRadius: [],
    investigatedSources: [],
    openQuestions: [],
    slices: [],
    hitlDecisions: [],
    shadowedReport: [],
    parentTask: null,
    sourceDraft: draftKey,
    updatedAt: nowIso(),
  });
  if (draft) {
    upsertDrafts(root, [{ ...draft, status: 'done', reason: `заведена задача ${id}` }], { force: true });
  }

  const tDir = path.join(p.tasksDir, id);
  fs.mkdirSync(path.join(tDir, 'probes'), { recursive: true });
  writeJson(path.join(tDir, 'dod.json'), { schemaVersion: ARMORY_SCHEMA_VERSION, taskId: id, criteria: [] });
  if (!isFile(path.join(tDir, 'decisions.md'))) {
    fs.writeFileSync(path.join(tDir, 'decisions.md'), `# ${id} — ${title}\n\n## Договорённости (живой контекст до archive)\n\n`, 'utf8');
  }

  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (cur) writeSession(root, { ...cur, taskId: id, phase: 'propose', seq: (cur.seq || 0) + 1, seenCanon: [] });
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', id, { phase: 'propose', readiness: 'cold', summary: `new ${id}: ${title}` });
  console.log(`new: ${id} (phase=${meta.phase}, readiness=${meta.readiness}${draftKey ? `, из драфта ${draftKey} -> done` : ''})`);
  console.log(`next: ${formatNextStep(nextStep(meta))}`);

  // Пакетный режим: если вместе с `new` сразу переданы --dod / --slice / --ready / --impact / --go,
  // выполняем постановку без лишних последовательных CLI-ходов (единый регламент, но в параллель).
  if ((args.multi.dod && args.multi.dod.length) || (args.multi.slice && args.multi.slice.length) || args.ready || args.impact || args.go || args['to-dev']) {
    cmdPropose({ ...args, id, task: id, _: [id] });
  }
}

function mergeSlices(root, meta, rawSlices) {
  const slices = [...meta.slices];
  for (const raw of rawSlices || []) {
    // Формат: "S1|название блока|src/a,src/b|DOD-1,DOD-2|parallel|S0"
    const [slId, title, sc = '', dods = '', par = 'seq', deps = '', hand = ''] = String(raw).split('|').map((s) => s.trim());
    if (!slId || !title) die(`slice: плохой --slice "${raw}"`);
    const parsed = checkArmory(TaskSlice, {
      id: slId,
      title,
      scope: sc ? sc.split(',').map((x) => normPath(x.trim())).filter(Boolean) : meta.scope,
      dodIds: dods ? dods.split(',').map((x) => x.trim()).filter(Boolean) : meta.dodIds,
      parallelizable: par === 'parallel' || par === 'true' || par === 'isolated',
      isolated: par === 'isolated',
      handoff: hand === 'handoff' || hand === 'true',
      dependsOn: deps ? deps.split(',').map((x) => x.trim()).filter(Boolean) : [],
      status: 'todo',
      assigneeRole: 'dev',
    }, `slice:${slId}`);
    if (!parsed.ok) die(parsed.issues.join('; '));
    const idx = slices.findIndex((s) => s.id === slId);
    if (idx >= 0) slices[idx] = parsed.data; else slices.push(parsed.data);
  }
  return settleSlices(root, meta, slices);
}

/** Пересечение scope снимает isolated. Неполный handoff не уходит наружу. */
function settleSlices(root, meta, slices) {
  const next = slices.map((slice) => ({ ...slice }));
  const notes = [];
  const overlap = (left, right) => (left.scope || []).some((a) => (right.scope || []).some((b) => normPath(a) === normPath(b) || matchScope(a, [b]) || matchScope(b, [a])));
  for (let i = 0; i < next.length; i++) {
    if (!next[i].isolated) continue;
    for (let j = i + 1; j < next.length; j++) {
      if (!next[j].isolated || !overlap(next[i], next[j])) continue;
      notes.push(`isolated снят: ${next[i].id} и ${next[j].id} делят scope`);
      next[i].isolated = false;
      next[j].isolated = false;
    }
  }
  const dodDoc = readJson(path.join(armoryPaths(root).tasksDir, meta.id, 'dod.json'), { criteria: [] });
  for (const slice of next) {
    if (!slice.handoff) continue;
    const missing = [];
    if (!(slice.scope || []).length) missing.push('scope');
    if (!(slice.dodIds || []).length) missing.push('DoD');
    if (!slice.goal || !(slice.steps || []).length) missing.push('бриф');
    const probes = (dodDoc.criteria || []).filter((c) => (slice.dodIds || []).includes(c.id) && c.probeRef);
    if (!probes.length) missing.push('пробы');
    if (missing.length) {
      slice.handoff = false;
      notes.push(`handoff ${slice.id} не отдан: не хватает ${missing.join(', ')}`);
    }
  }
  if (notes.length) console.error(notes.join('\n'));
  return next;
}

function assertReadyGate(root, meta, cmdName, profile = 'balanced') {
  const openQs = (meta.openQuestions || []).filter((q) => !q.resolved);
  if (openQs.length) {
    die({
      blocked: `${cmdName}: задача ${meta.id} не может перейти в hot`,
      why: `есть незакрытые неоднозначности [${openQs.map((q) => `${q.id}: ${q.question}`).join('; ')}]`,
      purpose: 'dev получает полностью уточнённый контракт без угадывания',
      instruction: `добери ответ в коде/доках или уточни у пользователя и закрой через \`node tools/armory.mjs investigate --task ${meta.id} --answer "${openQs[0].id}|ответ"\``,
      resume: `повтори ${cmdName} --task ${meta.id}`,
    });
  }
  if (!meta.dodIds.length) die(`${cmdName}: у задачи ${meta.id} нет DoD — сначала \`armory propose\``);
  if (!meta.slices.length) {
    die(`${cmdName}: у задачи ${meta.id} 0 слайсов. Слайсы — это атомарные шаги для выполнения DoD; нарежь хотя бы один (\`--slice "S1|...|..."\`).`);
  }
  const covered = new Set(meta.slices.flatMap((s) => s.dodIds || []));
  const uncovered = meta.dodIds.filter((d) => !covered.has(d));
  if (uncovered.length) {
    die(`${cmdName}: DoD [${uncovered.join(', ')}] не привязаны ни к одному слайсу — распредели их по слайсам перед переходом в hot.`);
  }
  const probeInfo = hasTaskProbeFiles(root, meta.id);
  if (probeInfo.missing.length) {
    die(`${cmdName}: указанные probeRef не найдены на диске [${probeInfo.missing.join(', ')}]. Напиши реальные скрипты проб перед переводом задачи в hot.`);
  }
  if (probeInfo.needProbeForFull && probeInfo.existing.length === 0) {
    die(`${cmdName}: в ${meta.id} есть DoD с coverage=full, но нет ни одного скрипта пробы в armory_spec/tasks/${meta.id}/probes/*.mjs.`);
  }

  // Гейт инженерного плана для dev ("Deep Lead Plans -> Cheap Fresh Dev Executes"):
  const cfg = readArmoryConfig(root);
  const reqPlan = cfg.requireDevPlan || 'strict';
  const unreadyPlans = meta.slices.filter((s) => !isSlicePlanReady(s));
  if (unreadyPlans.length && reqPlan !== 'off' && profile !== 'relaxed') {
    const ids = unreadyPlans.map((s) => s.id).join(', ');
    const example = `node tools/armory.mjs slice plan --task ${meta.id} --slice ${unreadyPlans[0].id} --goal "архитектурная цель" --anchor "src/file.ts#fn" --contract "инвариант" --step "src/file.ts|что сделать|проверка"`;
    if (reqPlan === 'always' || (reqPlan === 'strict' && profile === 'strict')) {
      die(`${cmdName}: слайсы [${ids}] не имеют детального плана для dev (нужны goal + steps, чтобы fresh/слабая модель не изобретала велосипед). Расширь через: ${example}`);
    }
    console.error(`WARN (${cmdName}): слайсы [${ids}] без пошагового плана для fresh dev — для делегирования субагенту дополни через \`slice plan\`.`);
  }

  // Синхронизируем сгенерированные брифы на диске для всех слайсов с планом.
  let changed = false;
  const nextSlices = meta.slices.map((s) => {
    if (!isSlicePlanReady(s)) return s;
    const relBrief = writeSliceBriefFile(root, meta, s);
    if (s.briefFile !== relBrief) changed = true;
    return { ...s, briefFile: relBrief };
  });
  if (changed) return writeTaskMeta(root, { ...meta, slices: nextSlices });
  return meta;
}

function applyInvestigationArgs(root, meta, args) {
  const p = armoryPaths(root);
  const sourcesAdd = [...(args.multi?.source || [])]
    .flatMap((s) => String(s).split(','))
    .map((s) => normPath(s.trim()))
    .filter(Boolean);
  const findings = (args.multi?.finding || []).map((s) => String(s).trim()).filter(Boolean);
  const qInputs = (args.multi?.question || []).map((s) => String(s).trim()).filter(Boolean);
  const aInputs = (args.multi?.answer || []).map((s) => String(s).trim()).filter(Boolean);

  if (!sourcesAdd.length && !findings.length && !qInputs.length && !aInputs.length) {
    return { meta, changed: false, notes: [] };
  }

  const investigatedSources = [...new Set([...(meta.investigatedSources || []), ...sourcesAdd])];
  const questions = (meta.openQuestions || []).map((q) => ({ ...q }));
  const decisionLines = [];
  const notes = [];
  const hitl = [];

  for (const rawQ of qInputs) {
    const idxBar = rawQ.indexOf('|');
    let qId;
    let qText;
    if (idxBar > 0) {
      qId = rawQ.slice(0, idxBar).trim();
      qText = rawQ.slice(idxBar + 1).trim();
    } else {
      let n = questions.length + 1;
      while (questions.some((q) => q.id === `Q${n}`)) n += 1;
      qId = `Q${n}`;
      qText = rawQ;
    }
    if (!qText) die(`investigate: пустой текст вопроса "${rawQ}"`);
    const v = checkArmory(OpenQuestion, {
      id: qId,
      question: qText,
      checkedSources: investigatedSources,
      answer: '',
      resolved: false,
    }, `question:${qId}`);
    if (!v.ok) die(v.issues.join('; '));
    const idx = questions.findIndex((q) => q.id === qId);
    if (idx >= 0) questions[idx] = v.data;
    else questions.push(v.data);
    decisionLines.push(`- [вопрос ${qId}] ${qText}${investigatedSources.length ? ` (проверено: ${investigatedSources.join(', ')})` : ''}`);
    notes.push(`открыт вопрос ${qId}: ${qText}`);
  }

  for (const rawA of aInputs) {
    const idxBar = rawA.indexOf('|');
    if (idxBar <= 0) die(`investigate: плохой --answer "${rawA}" (ожидается "Q1|ответ")`);
    const qId = rawA.slice(0, idxBar).trim();
    const ans = rawA.slice(idxBar + 1).trim();
    if (!ans) die(`investigate: пустой ответ для ${qId}`);
    const idx = questions.findIndex((q) => q.id === qId);
    if (idx < 0) die(`investigate: вопрос ${qId} не найден в задаче ${meta.id}`);
    questions[idx] = { ...questions[idx], answer: ans, resolved: true };
    hitl.push(recordHitlDecision(root, { kind: 'question_answer', decision: ans, target: qId, note: questions[idx].question },
      { role: readSession(root, resolveSessionId(args.session))?.role || 'proposer', taskId: meta.id, writeMeta: false }));
    decisionLines.push(`- [ответ ${qId}] ${questions[idx].question} -> ${ans}`);
    notes.push(`закрыт вопрос ${qId}`);
  }

  for (const f of findings) {
    decisionLines.push(`- [исследование] ${f}`);
    notes.push(`вывод: ${f}`);
  }

  if (decisionLines.length) {
    const decPath = path.join(p.tasksDir, meta.id, 'decisions.md');
    fs.mkdirSync(path.dirname(decPath), { recursive: true });
    if (!isFile(decPath)) {
      fs.writeFileSync(decPath, `# ${meta.id} — ${meta.title}\n\n## Договорённости (живой контекст до archive)\n\n`, 'utf8');
    }
    fs.appendFileSync(decPath, `${decisionLines.join('\n')}\n`, 'utf8');
  }

  const next = writeTaskMeta(root, {
    ...meta, investigatedSources, openQuestions: questions, hitlDecisions: [...(meta.hitlDecisions || []), ...hitl],
  });
  return { meta: next, changed: true, notes };
}

function cmdInvestigate(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const id = currentTaskId(root, args) || String(args._[0] || '').trim();
  if (!id) die('investigate: нужен --task <id>');
  const meta = readTaskMeta(root, id);
  if (!meta) die(`investigate: задача ${id} не найдена`);
  guardTransition(meta, 'investigate');

  const res = applyInvestigationArgs(root, meta, args);
  const openCount = (res.meta.openQuestions || []).filter((q) => !q.resolved).length;
  const totalCount = (res.meta.openQuestions || []).length;
  const bodyLines = [
    `sources(${(res.meta.investigatedSources || []).length}): ${(res.meta.investigatedSources || []).join(', ') || '—'}`,
    `questions: open=${openCount}/${totalCount}`,
    ...(res.meta.openQuestions || []).map((q) => `- [${q.resolved ? 'resolved' : 'OPEN'}] ${q.id}: ${q.question}${q.resolved ? ` -> ${q.answer}` : ''}`),
    ...res.notes,
    `next: ${formatNextStep(nextStep(res.meta))}`,
  ];
  console.log(formatArmoryXml('investigate', {
    task: id,
    open_questions: openCount,
    look: `armory_spec/tasks/${id}/decisions.md`,
  }, bodyLines.join('\n')));
}

function cmdPropose(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const id = String(args.task && args.task !== true ? args.task : (args.id && args.id !== true ? args.id : (args._[0] || ''))).trim();
  if (!id) die('propose: нужен id задачи');
  let meta = readTaskMeta(root, id);
  if (!meta) die(`задача ${id} не найдена; сначала \`armory new ${id}\``);
  guardTransition(meta, (args.go || args['to-dev']) ? 'go' : (args.ready ? 'ready' : 'propose'));

  const scopeAdd = parseScopeList(args);
  const scope = [...new Set([...meta.scope, ...scopeAdd])];
  const dodFile = path.join(p.tasksDir, id, 'dod.json');
  const dodDoc = readJson(dodFile, { schemaVersion: ARMORY_SCHEMA_VERSION, taskId: id, criteria: [] });

  // Добавляем DoD в формате "DOD-1|F-1|описание|[full|partial|manual]|[reviewScope]|[probeRef]"
  for (const raw of args.multi.dod || []) {
    const parts = String(raw).split('|').map((s) => s.trim());
    const [dodId, featureId, statement, coverage = 'full', review = '', probeRefRaw = '', isolatedRaw = ''] = parts;
    if (!dodId || !featureId || !statement) die(`propose: плохой --dod "${raw}" (ожидается id|featureId|statement|[full|partial|manual]|[reviewScope]|[probeRef])`);
    const item = checkArmory(DoDCriterion, {
      id: dodId,
      featureId,
      statement,
      coverage,
      reviewScope: review ? review.split(',').map((s) => s.trim()).filter(Boolean) : [],
      scope,
      probeRef: probeRefRaw ? normPath(probeRefRaw) : null,
      shadowedBy: null,
      isolated: isolatedRaw === 'isolated' || isolatedRaw === 'true',
    }, `dod:${dodId}`);
    if (!item.ok) die(item.issues.join('; '));
    const idx = dodDoc.criteria.findIndex((c) => c.id === dodId);
    if (idx >= 0) dodDoc.criteria[idx] = item.data; else dodDoc.criteria.push(item.data);
  }
  const signalWords = args.signals && args.signals !== true ? String(args.signals).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const badSignal = unknownSignal(root, signalWords);
  if (badSignal) die(badSignal);
  writeJson(dodFile, dodDoc);
  const proposeProfile = readSession(root, resolveSessionId(args.session))?.profile || resolveProfileConfig(root, args).profile;
  const weakProbe = guardProbeTouch(root, dodDoc.criteria, proposeProfile);
  if (weakProbe) die(weakProbe);

  const dodIds = dodDoc.criteria.map((c) => c.id);
  const featureRefs = [...new Set([...meta.featureRefs, ...dodDoc.criteria.map((c) => c.featureId)])];
  const goDev = Boolean(args.go || args['to-dev']);
  const readiness = (args.ready || goDev)
    ? 'hot'
    : (args.readiness && args.readiness !== true ? String(args.readiness) : (dodIds.length && scope.length ? 'warm' : 'cold'));

  meta = {
    ...meta,
    // Расширение scope/DoD во время implement фазу не откатывает.
    phase: goDev || meta.phase === 'implement' ? 'implement' : 'propose',
    readiness,
    paused: false,
    scope,
    dodIds,
    featureRefs,
  };
  if (args.multi.slice && args.multi.slice.length) {
    meta = { ...meta, slices: mergeSlices(root, meta, args.multi.slice) };
  }
  const invRes = applyInvestigationArgs(root, meta, args);
  meta = invRes.meta;
  if (args.ready || goDev) {
    const clean = cleanTreeRefusal(root, meta.id);
    if (clean) die(clean);
    meta = assertReadyGate(root, meta, 'propose', proposeProfile);
  }

  // Опциональный встроенный расчёт impact в том же вызове (`--impact` или `--go`)
  let impact = null;
  if (args.impact || goDev) {
    // Запишем предварительную мету, чтобы computeImpact видел актуальные scope/dodIds
    writeTaskMeta(root, meta);
    impact = computeImpact(root, { taskId: id });
    meta = {
      ...meta,
      canonRefs: impact.touchedCanon.map((r) => r.id),
      blastRadius: impact.touchedBaseline.map((c) => c.id),
    };
  }

  let updated = writeTaskMeta(root, meta);
  if (updated.readiness === 'hot') {
    const evidence = captureHotEvidence(root, id, dodDoc.criteria || []);
    suggestAdoption(root, updated);
    updated = writeTaskMeta(root, { ...updated, readyAt: readHead(root), probeEvidence: evidence });
  }

  // Подгружаем глобальные инварианты Canon на фазе propose (неизмеримые правила с scope: "global").
  const canon = readCanon(root);
  const globals = canon.rules.filter((r) => r.scope.includes('global'));
  syncFactoryEvent(root, 'armory.phase', 'proposer', id, {
    phase: updated.phase,
    readiness,
    dodCount: dodIds.length,
    sliceCount: updated.slices.length,
    summary: `propose ${id} -> ${readiness} (dod=${dodIds.length}, slices=${updated.slices.length})`,
  });
  console.log(`propose: ${id} readiness=${updated.readiness} phase=${updated.phase} dod=${dodIds.length} slices=${updated.slices.length} scope=${scope.join(',') || '—'}`);
  if (impact) {
    console.log(formatArmoryXml('impact', { task: id },
      `touched_canon=[${impact.touchedCanon.map((r) => r.id).join(', ')}] | blast_radius=[${impact.touchedBaseline.map((c) => c.id).join(', ')}]`));
  }
  if (globals.length) {
    console.log(formatArmoryXml('global', { task: id, phase: 'propose' },
      globals.map((g) => `- ${g.id} (${g.title}): ${g.statement}`).join('\n')));
  }

  if (goDev) {
    const sid = resolveSessionId(args.session);
    const cur = readSession(root, sid);
    appendJsonl(path.join(p.tasksDir, id, 'handoffs.jsonl'), {
      ts: nowIso(),
      fromRole: cur?.role || 'coordinator',
      toRole: 'dev',
      done: `Пакетная постановка (dod=${dodIds.length}, slices=${updated.slices.length})`,
      need: 'Реализация и пробы',
      questions: [],
    });
    if (cur) {
      const nextSess = writeSession(root, { ...cur, role: 'dev', taskId: id, phase: 'implement', activeSkill: 'armory-dev', seq: (cur.seq || 0) + 1, lastJournalAt: nowIso() });
      syncFactoryRole(root, 'dev', `propose --go -> dev (${id})`, 'self');
      console.log(buildJitBrief(root, nextSess, updated));
    }
  } else {
    bumpSessionSeq(root, resolveSessionId(args.session), { taskId: id, phase: updated.phase });
  }
}

function cmdReady(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  const meta = readTaskMeta(root, id);
  if (!meta) die(`ready: задача ${id} не найдена`);
  const readySession = readSession(root, resolveSessionId(args.session));
  if (!readySession) effectAfterTool(root, null);
  const readyTamper = tamperBlock(root, 'ready', id);
  if (readyTamper) die(readyTamper);
  guardTransition(meta, 'ready');
  const clean = cleanTreeRefusal(root, id);
  if (clean) die(clean);
  const sid = resolveSessionId(args.session);
  const curProf = readSession(root, sid)?.profile || resolveProfileConfig(root, args).profile;
  const dodFile = path.join(armoryPaths(root).tasksDir, id, 'dod.json');
  const dodDoc = readJson(dodFile, { criteria: [] });
  const weakProbe = guardProbeTouch(root, dodDoc.criteria, curProf);
  if (weakProbe) die(weakProbe);
  const gated = assertReadyGate(root, meta, 'ready', curProf);
  const evidence = captureHotEvidence(root, id, dodDoc.criteria || []);
  suggestAdoption(root, gated);
  const next = writeTaskMeta(root, { ...gated, readiness: 'hot', paused: false, readyAt: readHead(root), probeEvidence: evidence });
  bumpSessionSeq(root, sid, { taskId: id });
  syncFactoryEvent(root, 'armory.phase', 'proposer', id, { readiness: 'hot', summary: `task ${id} -> hot` });
  console.log(`ready: ${id} -> hot`);
  return next;
}

function cmdPauseOrDrop(kind, args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  if (!id) die(`${kind}: нужен id задачи`);
  const meta = readTaskMeta(root, id);
  if (!meta) die(`${kind}: задача ${id} не найдена`);
  guardTransition(meta, kind);

  // Отменённая задача уезжает в archive целиком: иначе активная копия meta.json перекрывает архивную.
  if (kind === 'drop') {
    const p = armoryPaths(root);
    const activeDir = path.join(p.tasksDir, id);
    if (fs.existsSync(activeDir)) {
      fs.cpSync(activeDir, path.join(p.archiveDir, id), { recursive: true });
      fs.rmSync(activeDir, { recursive: true, force: true });
    }
  }

  const next = writeTaskMeta(root, {
    ...meta,
    paused: kind === 'pause' ? true : meta.paused,
    dropped: kind === 'drop' ? true : meta.dropped,
    phase: kind === 'drop' ? 'archived' : meta.phase,
  });

  // Сброс роли и активной задачи в runtime-сессии при паузе/отмене (как требует регламент).
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (kind === 'drop') {
    releaseTaskSessions(root, id, { bySessionId: sid, reason: 'отменена' });
  } else if (cur && cur.taskId === id) {
    writeSession(root, { ...cur, role: 'coordinator', taskId: null, phase: null, activeSkill: 'armory-coordinator', editsSinceLastRun: 0, seq: (cur.seq || 0) + 1, seenCanon: [] });
  }
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', id, { [kind]: true, summary: `${kind} ${id}` });
  console.log(`${kind}: ${next.id} (paused=${next.paused}, dropped=${next.dropped}); сессия сброшена в coordinator`);
}

/** Где лежит итог родительской задачи: цель `goals/<id>.md`, если её написали, иначе архив задачи. */
function parentOutcomeRef(root, parentId) {
  const p = armoryPaths(root);
  if (isFile(path.join(p.goalsDir, `${parentId}.md`))) return `armory_spec/goals/${parentId}.md`;
  return `armory_spec/tasks/archive/${parentId}/`;
}

/**
 * Бриф прогрева: всё, что модели нужно дочитать перед доработкой задачи, одним блоком.
 * Источники — только уже существующие артефакты оверлея задачи и Триады.
 */
function buildWarmBrief(root, meta) {
  const p = armoryPaths(root);
  const taskDir = path.join(meta.phase === 'archived' ? p.archiveDir : p.tasksDir, meta.id);
  const lines = [`phase=${meta.phase} | readiness=${meta.readiness} | paused=${meta.paused} | scope=${meta.scope.join(', ') || '—'} | features=[${meta.featureRefs.join(', ')}]${meta.parentTask ? ` | parent=${meta.parentTask} (${parentOutcomeRef(root, meta.parentTask)})` : ''}`];

  const decisionsFile = path.join(taskDir, 'decisions.md');
  if (isFile(decisionsFile)) {
    const tail = fs.readFileSync(decisionsFile, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).slice(-8);
    lines.push(`decisions(${tail.length}): ${tail.join(' | ') || 'пусто'}`);
  }
  const handoffs = readJsonl(path.join(taskDir, 'handoffs.jsonl')).slice(-3);
  if (handoffs.length) lines.push(`handoffs: ${handoffs.map((h) => `${h.fromRole}->${h.toRole}: ${h.done}${h.need ? ` / нужно: ${h.need}` : ''}`).join(' | ')}`);

  const fail = readFailures(root, meta.id);
  if (fail) lines.push(`pain: failed=${fail.failed} stale=${Boolean(fail.stale)}${fail.stale ? ` (${fail.staleReason})` : ''}${fail.failed ? ` -> \`armory pain --task ${meta.id}\`` : ''}`);

  if (meta.slices.length) {
    lines.push(`slices: ${meta.slices.map((s) => `${s.id}[${s.status}|${isSlicePlanReady(s) ? 'plan' : 'NO_PLAN'}]`).join(' ')}`);
  }
  if ((meta.investigatedSources || []).length) {
    lines.push(`investigated: [${meta.investigatedSources.join(', ')}]`);
  }
  if ((meta.openQuestions || []).length) {
    const openQs = meta.openQuestions.filter((q) => !q.resolved);
    lines.push(`open_questions(${openQs.length}/${meta.openQuestions.length}): ${meta.openQuestions.map((q) => `${q.id}[${q.resolved ? 'ok' : 'OPEN'}]: ${q.question}`).join(' | ')}`);
  }

  const feats = listFeatures(root).filter((f) => meta.featureRefs.includes(f.id)
    || (f.codeRefs || []).some((c) => meta.scope.some((g) => matchScope(normPath(c.file), [g]))));
  const driftedFeats = feats.filter((f) => f.hash && computeFeatureHash(f) !== f.hash);
  lines.push(`triad: features(${feats.length})=[${feats.map((f) => f.id).join(', ') || '—'}]${driftedFeats.length ? ` | feature_hash_drift=[${driftedFeats.map((f) => f.id).join(', ')}]` : ''}`);
  const warmDrift = driftSummary(root, meta.id, 'warm');
  if (warmDrift) lines.push(warmDrift);
  if (meta.scope.length && meta.phase !== 'archived') {
    const impact = computeImpact(root, { taskId: meta.id });
    lines.push(`impact: canon=[${impact.touchedCanon.map((r) => r.id).join(', ') || '—'}] | baseline_dod=[${impact.touchedBaseline.map((c) => c.id).join(', ') || '—'}]`);
  }
  lines.push(`next: ${formatNextStep(nextStep(meta))}`);
  return lines.join('\n');
}

/** `warm <id>`: снять с паузы, пересчитать readiness и выдать бриф прогрева. */
function cmdWarm(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  if (!id) die('warm: нужен id задачи');
  const meta = readTaskMeta(root, id);
  if (!meta) die(`warm: задача ${id} не найдена`);
  const clean = cleanTreeRefusal(root, id);
  if (clean) die(clean);
  guardTransition(meta, 'warm');

  const readiness = meta.readiness === 'hot' ? 'hot' : (meta.dodIds.length && meta.scope.length ? 'warm' : 'cold');
  const next = writeTaskMeta(root, { ...meta, paused: false, readiness });
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (cur) writeSession(root, { ...cur, taskId: id, phase: next.phase, seq: (cur.seq || 0) + 1, seenCanon: [] });
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', id, { readiness, warm: true, summary: `warm ${id} -> ${readiness}` });
  console.log(formatArmoryXml('warm', { task: id, readiness, look: `armory_spec/tasks/${id}/meta.json` }, buildWarmBrief(root, next)));
}

/** `reopen <id>`: новая итерация `<id>.rN` поверх принятого baseline; архив исходной задачи не трогается. */
function cmdReopen(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  if (!id) die('reopen: нужен id задачи');
  const parent = readTaskMeta(root, id);
  if (!parent) die(`reopen: задача ${id} не найдена`);
  guardTransition(parent, 'reopen');

  const base = id.replace(/\.r\d+$/, '');
  const taken = new Set([
    ...(fs.existsSync(p.tasksDir) ? fs.readdirSync(p.tasksDir) : []),
    ...(fs.existsSync(p.archiveDir) ? fs.readdirSync(p.archiveDir) : []),
  ]);
  let n = 2;
  while (taken.has(`${base}.r${n}`)) n += 1;
  const newId = `${base}.r${n}`;
  const title = args.title && args.title !== true ? String(args.title) : `${parent.title} (итерация ${n})`;
  const scopeOverride = parseScopeList(args);

  const meta = writeTaskMeta(root, {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    id: newId,
    title,
    phase: 'propose',
    readiness: 'cold',
    paused: false,
    dropped: false,
    featureRefs: [...parent.featureRefs],
    dodIds: [],
    // `--scope` заменяет скоуп родителя: итерация может уйти в другой файл, а не только расшириться.
    scope: scopeOverride.length ? scopeOverride : [...parent.scope],
    canonRefs: [...parent.canonRefs],
    blastRadius: parent.dropped ? [...parent.blastRadius] : [...new Set([...parent.dodIds, ...parent.blastRadius])],
    investigatedSources: [],
    openQuestions: [],
    slices: [],
    hitlDecisions: [],
    shadowedReport: [],
    parentTask: id,
    sourceDraft: null,
    updatedAt: nowIso(),
  });
  const tDir = path.join(p.tasksDir, newId);
  fs.mkdirSync(path.join(tDir, 'probes'), { recursive: true });
  writeJson(path.join(tDir, 'dod.json'), { schemaVersion: ARMORY_SCHEMA_VERSION, taskId: newId, criteria: [] });
  const why = args.reason && args.reason !== true ? String(args.reason) : 'доработка принятой задачи';
  fs.writeFileSync(path.join(tDir, 'decisions.md'), [
    `# ${newId} — ${title}`,
    '',
    '## Договорённости (живой контекст до archive)',
    '',
    `- Итерация поверх ${id}${parent.dropped ? ' (отменённой)' : `: итог в ${parentOutcomeRef(root, id)}, принятые DoD [${parent.dodIds.join(', ')}] в baseline`}.`,
    `- Причина: ${why}`,
    '',
  ].join('\n'), 'utf8');

  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (cur) writeSession(root, { ...cur, taskId: newId, phase: 'propose', seq: (cur.seq || 0) + 1, seenCanon: [] });
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', newId, { phase: 'propose', readiness: 'cold', parentTask: id, summary: `reopen ${id} -> ${newId}` });
  console.log(formatArmoryXml('reopen', { task: newId, parent: id, readiness: 'cold', look: `armory_spec/tasks/${newId}/meta.json` }, buildWarmBrief(root, meta)));
}

function cmdSlice(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  const sub = args._[0];

  // Подкоманда `slice status --task <id> --slice <S1|S1,S2|all> --status <todo|doing|review|done|blocked>`
  if (sub === 'status' || (args.status && args.status !== true)) {
    const id = String(args.task && args.task !== true ? args.task : (cur?.taskId || '')).trim();
    const rawTarget = String((args.multi.slice && args.multi.slice.join(',')) || (args.slice && args.slice !== true ? args.slice : (args._[1] || ''))).trim();
    const nextStatus = String(args.status && args.status !== true ? args.status : '').trim();
    if (!id || !rawTarget || !nextStatus) die('slice status: нужны --task, --slice <S1|S1,S2|all> и --status <todo|doing|review|done|blocked>');
    const meta = readTaskMeta(root, id);
    if (!meta) die(`slice status: задача ${id} не найдена`);
    if ((meta.paused || meta.dropped) && ['doing', 'review', 'done'].includes(nextStatus)) {
      die(`slice status: задача ${id} ${meta.dropped ? 'отменена' : `на паузе — сначала \`armory warm ${id}\``}`);
    }
    const slices = [...meta.slices];
    const targets = rawTarget.toLowerCase() === 'all'
      ? slices.filter((s) => s.status !== 'done' && s.status !== 'blocked').map((s) => s.id)
      : rawTarget.split(',').map((x) => x.trim()).filter(Boolean);
    if (!targets.length) die(`slice status: нет подходящих слайсов в ${id}`);
    const changed = [];
    const cfg = readArmoryConfig(root);
    const reqPlan = cfg.requireDevPlan || 'strict';
    const profile = cur?.profile || cfg.defaultProfile || 'balanced';
    for (const sliceId of targets) {
      const idx = slices.findIndex((s) => s.id === sliceId);
      if (idx < 0) die(`slice status: слайс ${sliceId} не найден в ${id}`);
      const target = slices[idx];
      if (nextStatus === 'doing' && !isSlicePlanReady(target) && reqPlan !== 'off' && profile !== 'relaxed') {
        const msg = `слайс ${id}/${sliceId} не имеет детального плана лида (нужны goal + steps через \`armory slice plan --task ${id} --slice ${sliceId} --goal "..." --step "..."\`, не переноси план в plan.md)`;
        if (reqPlan === 'always' || (reqPlan === 'strict' && profile === 'strict')) {
          die(`slice status: нельзя перевести в doing — ${msg}`);
        }
        console.error(formatArmoryXml('slice_plan_required', { task: id, slice: sliceId }, `WARN: ${msg}`));
      }
      if (['doing', 'review', 'done'].includes(nextStatus) && target.dependsOn.length) {
        const blockedBy = target.dependsOn.filter((dep) => {
          const d = slices.find((s) => s.id === dep);
          return !d || d.status !== 'done';
        });
        if (blockedBy.length) die(`slice status: ${sliceId} заблокирован незавершёнными зависимостями [${blockedBy.join(', ')}]`);
      }
      slices[idx] = { ...target, status: nextStatus };
      syncFactoryTask(root, `${id}:${sliceId}`, nextStatus, cur?.role || 'dev', args.note && args.note !== true ? String(args.note) : '');
      changed.push(sliceId);
    }
    const saved = writeTaskMeta(root, { ...meta, slices });
    for (const sliceId of changed) {
      if (!isFile(path.join(armoryPaths(root).tasksDir, id, 'slices', `${sliceId}.md`))) continue;
      writeSliceBriefFile(root, saved, saved.slices.find((s) => s.id === sliceId));
    }
    console.log(`slice status: ${id}/[${changed.join(',')}] -> ${nextStatus}`);
    return;
  }

  // Подкоманда `slice plan --task <id> --slice <S1> --goal "..." [--anchor ...] [--contract ...] [--pitfall ...] [--step "target|action|check"] [--verify "..."]`
  if (sub === 'plan') {
    const id = String(args.task && args.task !== true ? args.task : (cur?.taskId || '')).trim();
    const sliceId = String((args.slice && args.slice !== true ? args.slice : '') || (args.multi.slice?.[0] || '') || (args._[1] || '')).trim();
    if (!id || !sliceId) die('slice plan: нужны --task <id> и --slice <S1>');
    const meta = readTaskMeta(root, id);
    if (!meta) die(`slice plan: задача ${id} не найдена`);
    const slices = [...meta.slices];
    const idx = slices.findIndex((s) => s.id === sliceId);
    if (idx < 0) die(`slice plan: слайс ${sliceId} не найден в ${id}`);
    const curSlice = slices[idx];

    const goal = args.goal && args.goal !== true ? String(args.goal).trim() : curSlice.goal;
    const anchors = (args.multi.anchor && args.multi.anchor.length)
      ? args.multi.anchor.map((x) => String(x).trim()).filter(Boolean)
      : curSlice.anchors;
    const contracts = (args.multi.contract && args.multi.contract.length)
      ? args.multi.contract.map((x) => String(x).trim()).filter(Boolean)
      : curSlice.contracts;
    const pitfalls = (args.multi.pitfall && args.multi.pitfall.length)
      ? args.multi.pitfall.map((x) => String(x).trim()).filter(Boolean)
      : curSlice.pitfalls;
    const verifyCmd = args.verify && args.verify !== true ? String(args.verify).trim() : curSlice.verifyCmd;

    let steps = curSlice.steps || [];
    if (args.multi.step && args.multi.step.length) {
      steps = args.multi.step.map((raw, i) => {
        const [target = '', action = '', check = ''] = String(raw).split('|').map((x) => x.trim());
        if (!target || !action) die(`slice plan: плохой --step "${raw}" (ожидается "file_or_symbol|что сделать|[как проверить]")`);
        return { order: i + 1, target, action, check };
      });
    }

    const updatedSlice = {
      ...curSlice,
      goal,
      anchors,
      contracts,
      pitfalls,
      steps,
      verifyCmd,
    };
    const relBrief = writeSliceBriefFile(root, meta, updatedSlice);
    updatedSlice.briefFile = relBrief;
    const parsed = checkArmory(TaskSlice, updatedSlice, `slice:${sliceId}`);
    if (!parsed.ok) die(parsed.issues.join('; '));
    slices[idx] = parsed.data;
    writeTaskMeta(root, { ...meta, slices });
    syncFactoryEvent(root, 'armory.slice_plan', cur?.role || 'coordinator', id, {
      sliceId,
      steps: parsed.data.steps.length,
      contracts: parsed.data.contracts.length,
      anchors: parsed.data.anchors.length,
      briefFile: relBrief,
      summary: `${id}/${sliceId}: план для dev (${parsed.data.steps.length} шагов)`,
    });
    console.log(formatArmoryXml('slice_plan', {
      task: id,
      slice: sliceId,
      steps: parsed.data.steps.length,
      ready: isSlicePlanReady(parsed.data),
      look: relBrief,
    }, `Сохранён детальный план для dev (${parsed.data.steps.length} шагов, контрактов=${parsed.data.contracts.length}, якорей=${parsed.data.anchors.length}) -> ${relBrief}`));
    return;
  }

  // Подкоманда `slice brief --task <id> --slice <S1> [--for-subagent]` — self-contained бриф для fresh dev / субагента.
  if (sub === 'brief') {
    const id = String(args.task && args.task !== true ? args.task : (cur?.taskId || '')).trim();
    const sliceId = String((args.slice && args.slice !== true ? args.slice : '') || (args.multi.slice?.[0] || '') || (args._[1] || '')).trim();
    if (!id || !sliceId) die('slice brief: нужны --task <id> и --slice <S1>');
    const meta = readTaskMeta(root, id);
    if (!meta) die(`slice brief: задача ${id} не найдена`);
    const slice = meta.slices.find((s) => s.id === sliceId);
    if (!slice) die(`slice brief: слайс ${sliceId} не найден в ${id}`);
    if ((args['for-subagent'] || cur?.profile === 'strict') && !isSlicePlanReady(slice)) {
      die(`slice brief: нельзя отдавать fresh-исполнителю слайс ${id}/${sliceId} без детального плана лида (\`armory slice plan --task ${id} --slice ${sliceId} --goal "..." --step "..."\`)`);
    }
    const relBrief = writeSliceBriefFile(root, meta, slice);
    if (slice.briefFile !== relBrief) {
      const nextSlices = meta.slices.map((s) => (s.id === sliceId ? { ...s, briefFile: relBrief } : s));
      writeTaskMeta(root, { ...meta, slices: nextSlices });
    }
    const briefBody = fs.readFileSync(path.join(root, relBrief), 'utf8');
    console.log(formatArmoryXml('slice_brief', {
      task: id,
      slice: sliceId,
      plan_ready: isSlicePlanReady(slice),
      look: relBrief,
    }, briefBody));
    return;
  }

  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  const meta = readTaskMeta(root, id);
  if (!meta) die(`slice: задача ${id} не найдена`);

  const slices = mergeSlices(root, meta, args.multi.slice || []);
  writeTaskMeta(root, { ...meta, slices });
  console.log(`slice: ${id} -> блоков ${slices.length}`);
}

function cmdBoard(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = armoryPaths(root);
  const tasks = listActiveTasks(root);
  if (!tasks.length) {
    console.log('board: активных задач в armory_spec/tasks/ нет');
    return;
  }
  const lines = ['# Armory Board (проекция armory_spec/tasks/)', ''];
  for (const t of tasks) {
    const mark = t.paused ? 'PAUSED' : t.phase;
    const dodDoc = readJson(path.join(p.tasksDir, t.id, 'dod.json'), { criteria: [] });
    const doneDod = (dodDoc.criteria || []).filter((c) => c.verified).length;
    lines.push(`- **${t.id}** [${mark} | ${t.readiness}] ${t.title} (scope: ${t.scope.join(', ') || '—'}, DoD: ${doneDod}/${t.dodIds.length} verified${t.parentTask ? `, parent: ${t.parentTask}` : ''})`);
    lines.push(`    next: ${formatNextStep(nextStep(t, { dodVerified: doneDod }))}`);
    for (const s of t.slices) {
      // Карта делегируемости субагенту: можно отдавать на сторону, если parallelizable, нет зависимостей И расписан план для fresh dev.
      const unresolvedDeps = s.dependsOn.filter((dep) => {
        const d = t.slices.find((x) => x.id === dep);
        return !d || d.status !== 'done';
      });
      const planOk = isSlicePlanReady(s);
      const canDelegate = s.parallelizable && unresolvedDeps.length === 0 && planOk;
      const subTag = canDelegate
        ? 'субагент: ДА'
        : `субагент: НЕТ (${!s.parallelizable ? 'seq' : (unresolvedDeps.length ? `ждёт ${unresolvedDeps.join(',')}` : 'нет плана лида')})`;
      const planTag = planOk ? `план: READY (${s.steps.length}ш -> ${s.briefFile || 'slice brief'})` : 'план: ПУСТО';
      lines.push(`    - [${s.status}] ${s.id}: ${s.title} (${subTag}, ${planTag}, scope: ${s.scope.join(',') || '—'}, DoD: ${s.dodIds.join(',') || '—'})`);
    }
  }
  console.log(lines.join('\n'));
}

// ---------- коммуникация: handoff / msg / inbox ----------

function cmdHandoff(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (s?.taskId || '')).trim();
  if (!taskId) die('handoff: нужен --task <id>');
  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`handoff: задача ${taskId} не найдена`);

  const entry = {
    ts: nowIso(),
    fromRole: String(args.from && args.from !== true ? args.from : (s?.role || 'coordinator')),
    toRole: String(args.to && args.to !== true ? args.to : 'dev'),
    done: String(args.done && args.done !== true ? args.done : ''),
    need: String(args.need && args.need !== true ? args.need : ''),
    questions: (args.multi?.question && args.multi.question.length) ? args.multi.question.map(String) : [],
  };
  appendJsonl(path.join(p.tasksDir, taskId, 'handoffs.jsonl'), entry);
  syncFactoryEvent(root, 'armory.comms', entry.fromRole, taskId, { kind: 'handoff', to: entry.toRole, summary: `${entry.fromRole}->${entry.toRole}: ${entry.done}` });
  console.log(`handoff: ${taskId} ${entry.fromRole} -> ${entry.toRole}`);
}

function cmdMsg(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const worker = String(args.worker && args.worker !== true ? args.worker : sid).replace(/[^a-zA-Z0-9._-]+/g, '_');
  const toSession = args.target && args.target !== true ? String(args.target) : null;
  const entry = {
    ts: nowIso(),
    fromWorker: worker,
    fromRole: s?.role || String(args.from || 'coordinator'),
    toRole: String(args.to && args.to !== true ? args.to : 'all'),
    ...(toSession ? { toSession } : {}),
    taskId: args.task && args.task !== true ? String(args.task) : (s?.taskId || null),
    text: String(args.text && args.text !== true ? args.text : (args._.join(' ') || '')),
    readBy: [],
  };
  if (!entry.text) die('msg: нужен --text "..."');
  appendJsonl(path.join(p.busDir, `${worker}.jsonl`), entry);
  syncFactoryEvent(root, 'armory.comms', entry.fromRole, entry.taskId, { kind: 'bus', to: toSession || entry.toRole, summary: entry.text.slice(0, 120) });

  if (args.block) {
    const all = listSessions(root);
    const targets = all.filter((sess) => sess.sessionId !== sid && (
      toSession ? sess.sessionId === toSession : (entry.toRole === 'all' || sess.role === entry.toRole)
    ));
    for (const t of targets) {
      writeSession(root, {
        ...t,
        status: 'blocked',
        blockedBy: `${entry.fromRole}:${worker}`,
        statusReason: entry.text,
        seq: (t.seq || 0) + 1,
      });
    }
    console.log(`msg -> .armory/bus/${worker}.jsonl (${toSession || entry.toRole}, blocked=[${targets.map((t) => t.sessionId).join(',')}])`);
    return;
  }
  console.log(`msg -> .armory/bus/${worker}.jsonl (${toSession || entry.toRole})`);
}

function cmdInbox(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = armoryPaths(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const myRole = String(args.role && args.role !== true ? args.role : (s?.role || 'coordinator'));
  if (!fs.existsSync(p.busDir)) { console.log('inbox: пусто'); return; }
  const msgs = [];
  for (const f of fs.readdirSync(p.busDir)) {
    if (!f.endsWith('.jsonl')) continue;
    for (const m of readJsonl(path.join(p.busDir, f))) {
      if (busAddressed(m, sid, myRole)) msgs.push(m);
    }
  }
  if (!msgs.length) { console.log('inbox: пусто'); return; }
  msgs.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  console.log(formatArmoryXml('comms', { role: myRole, count: msgs.length, look: '.armory/bus/' },
    msgs.slice(-10).map((m) => `- [${m.ts}] ${m.fromRole}(${m.fromWorker}) -> ${m.toSession || m.toRole}: ${m.text}`).join('\n')));
}

// ---------- config (armory_spec/config.json) ----------

function cmdConfig(args) {
  const sub = args._[0] || 'show';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const cfg = readArmoryConfig(root);

  if (sub === 'show') {
    console.log(formatArmoryXml('config', {
      profile: cfg.defaultProfile,
      override: cfg.override,
      gates: cfg.defaultGates || 'auto-by-profile',
      requireDevPlan: cfg.requireDevPlan || 'strict',
      slam: cfg.slamDefault,
      look: 'armory_spec/config.json',
    }, [
      `defaultProfile=${cfg.defaultProfile}`,
      `override=${cfg.override} (${cfg.override ? 'жёсткая блокировка переключения для моделей' : 'разрешено явное переключение по просьбе'})`,
      `defaultGates=${cfg.defaultGates || 'auto-by-profile'}`,
      `requireDevPlan=${cfg.requireDevPlan || 'strict'}`,
      `slamDefault=${cfg.slamDefault}`,
    ].join('\n')));
    return;
  }

  if (sub === 'set') {
    const sid = resolveSessionId(args.session);
    const cur = readSession(root, sid);
    if (cur && (cfg.override || cur.role !== 'architect')) {
      die(`config set: запрещено менять armory_spec/config.json из активной сессии (role=${cur.role}, override=${cfg.override}). Отредактируй файл вручную вне сессии или сними override вне агента.`);
    }
    const nextProfile = args.profile && args.profile !== true ? String(args.profile).toLowerCase() : cfg.defaultProfile;
    const nextOverride = args.override !== undefined
      ? (args.override === true || String(args.override).toLowerCase() === 'true')
      : cfg.override;
    const nextGates = args.gates === 'null' || args.gates === 'auto-by-profile'
      ? null
      : (args.gates && args.gates !== true ? String(args.gates).toLowerCase() : cfg.defaultGates);
    const nextReqPlan = args['require-dev-plan'] && args['require-dev-plan'] !== true
      ? String(args['require-dev-plan']).toLowerCase()
      : (cfg.requireDevPlan || 'strict');
    const nextSlam = args.slam && args.slam !== true ? String(args.slam).toLowerCase() : cfg.slamDefault;
    const saved = writeArmoryConfig(root, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      defaultProfile: nextProfile,
      defaultGates: nextGates,
      override: nextOverride,
      requireDevPlan: nextReqPlan,
      slamDefault: nextSlam,
    });
    writeSnapshot(root);
    console.log(`config set: defaultProfile=${saved.defaultProfile} override=${saved.override} defaultGates=${saved.defaultGates || 'auto-by-profile'} requireDevPlan=${saved.requireDevPlan} slam=${saved.slamDefault}`);
    return;
  }

  die(`config: неизвестная подкоманда ${sub}`);
}

// ---------- заглушки маршрутизации к модулям Этапов 2, 2.5, 3 (динамический импорт) ----------

async function delegate(modName, fnName, args) {
  const mod = await import(new URL(`./${modName}`, import.meta.url));
  return mod[fnName](args);
}

const TASK_SUBS = new Set(['create', 'investigate', 'propose', 'ready', 'pause', 'drop', 'slice', 'warm', 'reopen', 'status', 'fsm']);

function taskSlug(text) {
  const slug = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  return slug || 'task';
}

function currentTaskId(root, args) {
  if (args.task && args.task !== true) return String(args.task);
  const session = readSession(root, resolveSessionId(args.session));
  return session?.taskId || '';
}

function probeFingerprint(root, taskId) {
  const dod = readJson(path.join(armoryPaths(root).tasksDir, taskId, 'dod.json'), { criteria: [] });
  const parts = (dod.criteria || []).map((c) => {
    if (!c.probeRef) return `${c.id}:none`;
    const abs = path.join(root, c.probeRef);
    return `${c.id}:${isFile(abs) ? sha256File(abs) : 'missing'}`;
  });
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

/** `armory task "фраза"`: new, warm, каркас propose, бриф. Подкоманды сюда не попадают. */
function cmdTaskMacro(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const title = args._.join(' ').trim();
  if (!title) die('task: нужна фраза описания или известная подкоманда');
  const id = `T-${taskSlug(title)}`;
  const clean = cleanTreeRefusal(root, id);
  if (clean) die(clean);
  const tamper = tamperBlock(root, 'ready', id);
  if (tamper) die(tamper);
  cmdNew({ ...args, _: [id], title });
  cmdPropose({
    ...args,
    _: [],
    task: id,
    multi: { ...(args.multi || {}), dod: [`${id}-DOD|F-TASK|${title}|manual||`] },
  });
  cmdWarm({ ...args, _: [id], task: id });
  console.log(`task: ${id} — каркас propose готов`);
}

async function cmdCheck(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const id = currentTaskId(root, args);
  if (!id) die('check: нет активной задачи. Укажи --task <id> или запусти armory task.');
  const report = await runTaskProbes(root, id, { includeBaseline: false });
  if (report.failed > 0) {
    const files = [...new Set(report.failures.flatMap((f) => f.scope || []))];
    const dossier = buildDossier(root, { files });
    console.error(renderRefusal({
      blocked: `check задачи ${id}`,
      why: report.failures.map((f) => `${f.dodId || f.testId}: ${f.actual}`).join('; '),
      purpose: 'рабочий контур ловит поломку до приёмки',
      instruction: `armory check --task ${id}`,
      resume: 'повтори armory check после правки',
    }));
    console.log(dossier.text);
    process.exit(1);
  }
  console.log(`check: ${id} PASS (${report.passed})`);
}

async function cmdAccept(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const id = currentTaskId(root, args);
  if (!id) die('accept: нет активной задачи');
  const meta = readTaskMeta(root, id);
  if (!meta) die(`accept: задача ${id} не найдена`);
  const fingerprint = probeFingerprint(root, id);
  const cursor = meta.acceptCursor;
  const same = cursor && cursor.fingerprint === fingerprint;
  let report = null;
  if (same && (cursor.step === 'probes' || cursor.step === 'confirm' || cursor.step === 'archive')) {
    console.log(`accept: шаг probes уже пройден на этом отпечатке`);
  } else {
    report = await runTaskProbes(root, id, { includeBaseline: true });
    if (report.failed > 0) {
      console.error(renderRefusal({
        blocked: `accept задачи ${id}`,
        why: report.failures.map((f) => `${f.dodId || f.testId}: ${f.actual}`).join('; '),
        purpose: 'в Baseline не входит красная проверка',
        instruction: 'почини код или отклони приёмку armory reject',
        resume: 'повтори armory accept',
      }));
      process.exit(1);
    }
  }
  const fresh = readTaskMeta(root, id) || meta;
  const dod = readJson(path.join(armoryPaths(root).tasksDir, id, 'dod.json'), { criteria: [] });
  const unverified = (dod.criteria || []).filter((c) => !c.verified).map((c) => c.id);
  const openSlices = (fresh.slices || []).filter((s) => s.status !== 'done').map((s) => s.id);
  writeTaskMeta(root, {
    ...fresh,
    phase: fresh.phase === 'archived' ? fresh.phase : 'diffuse',
    acceptCursor: { fingerprint, step: 'probes' },
  });
  if (unverified.length || openSlices.length || fresh.phase === 'propose') {
    console.error(renderRefusal({
      blocked: `accept задачи ${id} на вычитке`,
      why: `не подтверждено DoD [${unverified.join(', ') || '—'}], открытые слайсы [${openSlices.join(', ') || '—'}]`,
      purpose: 'архив только после вычитки',
      instruction: 'подтверди diffuse --confirm-review и закрой слайсы в done',
      resume: 'повтори armory accept',
    }));
    process.exit(2);
  }
  if (same && cursor.step === 'archive') {
    console.log(`accept: ${id} уже архивирован на этом отпечатке`);
    return;
  }
  const { cmdArchive } = await import('./armory-diffuse.mjs');
  cmdArchive({ ...args, task: id });
  const after = readTaskMeta(root, id);
  if (after) writeTaskMeta(root, { ...after, acceptCursor: { fingerprint, step: 'archive' } });
}

async function cmdTaskFacade(args) {
  const sub = args._[0] || 'status';
  if (!TASK_SUBS.has(sub)) return cmdTaskMacro(args);
  if (sub === 'create') return cmdNew({ ...args, _: args._.slice(1) });
  if (sub === 'investigate') return cmdInvestigate({ ...args, _: args._.slice(1) });
  if (sub === 'propose') return cmdPropose({ ...args, _: args._.slice(1) });
  if (sub === 'ready') return cmdReady({ ...args, _: args._.slice(1) });
  if (sub === 'pause') return cmdPauseOrDrop('pause', { ...args, _: args._.slice(1) });
  if (sub === 'drop') return cmdPauseOrDrop('drop', { ...args, _: args._.slice(1) });
  if (sub === 'slice') return cmdSlice({ ...args, _: args._.slice(1) });
  if (sub === 'warm') return cmdWarm({ ...args, _: args._.slice(1) });
  if (sub === 'reopen') return cmdReopen({ ...args, _: args._.slice(1) });
  if (sub === 'status') return cmdBoard(args);
  if (sub === 'fsm') {
    console.log(formatArmoryXml('fsm', { look: 'tools/armory-fsm.mjs' }, formatFsmTable()));
    return;
  }
  die(`task: неизвестная подкоманда ${sub}`);
}

// ---------- trace / prune ----------

/** Роль по умолчанию для скилла: какие `roles/<role>.md` подмешиваются в его трассу. */
const SKILL_ROLE = {
  'armory-dev': 'dev',
  'armory-pain': 'dev',
  'armory-diffuse': 'diffuser',
  'armory-coordinator': 'coordinator',
  'armory-task-create': 'coordinator',
  'armory-task-warm': 'coordinator',
  'armory-tick': 'coordinator',
  'armory-explorer': 'explorer',
  'armory-init': 'explorer',
  'armory-discover': 'explorer',
  'armory-ground': 'explorer',
  'armory-coherence': 'architect',
  'armory-architect': 'architect',
  'armory-canon-create': 'architect',
  'armory-rsi': 'architect',
};

/** Итоговая трасса скилла с учётом командных оверрайдов (`trace show|list|check`). */
function cmdTrace(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sub = args._[0] || 'list';
  if (sub === 'list') {
    const files = listOverrideFiles(root);
    const optics = readTraversal(root);
    console.log(formatArmoryXml('trace', { kind: 'list', count: files.length, look: 'armory_spec/overrides/' },
      [
        files.length ? files.map((f) => `- ${f}`).join('\n') : 'Оверрайдов нет: скиллы выполняют встроенные трассы.',
        `оптика: ${optics.file || 'встроенный дефолт'} exclude=[${optics.exclude.join(', ')}] include=[${optics.include.join(', ')}]`,
      ].join('\n')));
    return;
  }
  if (sub === 'check') {
    const errors = checkOverrides(root);
    console.log(formatArmoryXml('trace', { kind: 'check', status: errors.length ? 'fail' : 'pass', count: errors.length },
      errors.length ? errors.join('\n') : 'Оверрайды сливаются со встроенными трассами без ошибок.'));
    if (errors.length) process.exit(1);
    return;
  }
  if (sub === 'show') {
    const skill = String(args._[1] || args.skill || '').trim();
    if (!skill) die('trace show: укажи скилл (`armory trace show armory-dev`)');
    const sid = resolveSessionId(args.session);
    const s = readSession(root, sid);
    const taskId = args.task && args.task !== true ? String(args.task) : (s?.taskId || null);
    const role = args.role && args.role !== true ? String(args.role) : (SKILL_ROLE[skill] || s?.role || null);
    const domain = args.domain && args.domain !== true ? String(args.domain) : null;
    const res = resolveTrace(root, { skill, role, domain, taskId });
    console.log(formatArmoryXml('trace', {
      skill,
      role: role || '',
      task: taskId || '',
      domain: domain || '',
      layers: res.layers.length,
      status: res.errors.length ? 'fail' : 'pass',
      look: res.layers[0]?.file || res.skillFile || '',
    }, [
      res.layers.length ? `слои: ${res.layers.map((l) => `${l.level}/${l.type}`).join(' -> ')}` : 'слоёв нет: выполняй встроенную трассу',
      formatTrace(res),
    ].join('\n')));
    if (res.errors.length) process.exit(1);
    return;
  }
  die(`trace: неизвестная подкоманда ${sub} (show|list|check)`);
}

/** Ручной prune карты (`armory prune [--dry-run]`); в штатном ходе он идёт сам в конце пересборки. */
function cmdDossier(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const budget = args.budget && args.budget !== true ? Number(args.budget) : undefined;
  let files = [...(args.multi.file || [])];
  if (args.files && args.files !== true) files.push(...String(args.files).split(','));
  const taskId = args.task && args.task !== true ? String(args.task) : '';
  if (taskId) {
    const meta = readTaskMeta(root, taskId);
    if (!meta) die(`dossier: задача ${taskId} не найдена`);
    files.push(...(meta.scope || []).filter((rel) => !String(rel).includes('*')));
  }
  files = [...new Set(files.map((rel) => String(rel).trim()).filter(Boolean))];
  if (!files.length) die('dossier: укажи --files <path> или --task <id>');
  const doc = buildDossier(root, { files, budget });
  if (args.json) console.log(JSON.stringify(doc));
  else console.log(doc.text);
}

function cmdLevel(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  if (args.task) die('level: уровень считается по сигналам, а не по задаче; передай `--signals <s1,s2>`');
  const names = String(args.signals && args.signals !== true ? args.signals : '').split(',').map((s) => s.trim()).filter(Boolean);
  const badSignal = unknownSignal(root, names);
  if (badSignal) die(badSignal);
  const profile = args.profile && args.profile !== true ? String(args.profile) : 'normal';
  const picked = selectLevel({ signals: names.map((name) => ({ name })), profile });
  console.log(`level=${picked.level} sum=${picked.sum} verified=${picked.verified}`);
}

function cmdAdopt(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sub = String(args._[0] || '');
  if (sub !== 'decline') die('adopt: нужна подкоманда decline --file <path> --task <id> --reason "..."');
  const file = String(args.multi.file?.[0] || (args.file && args.file !== true ? args.file : ''));
  if (!file) die('adopt decline: укажи --file <path>');
  const taskId = args.task && args.task !== true ? String(args.task) : '';
  const reason = args.reason && args.reason !== true ? String(args.reason) : '';
  declineAdoption(root, { path: file, taskId, reason });
  console.log(`adopt decline: ${file} записан в armory_spec/adoption/declined.jsonl`);
}

function cmdPrune(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const res = rebuildGraph(root, { dryRun: Boolean(args['dry-run']), since: nowIso() });
  console.log(formatArmoryXml('prune', { removed: res.removed.length, drafted: res.drafted.length, dry_run: res.dryRun, look: 'armory_spec/history/prune.jsonl' }, formatPruneLine(res)));
}

// ---------- main ----------

const argv = process.argv.slice(2);
const cmd = argv[0];
const args = parseCliArgs(argv.slice(1));

const handlers = {
  init: cmdInit,
  scope: cmdScope,
  draft: cmdDraft,
  config: cmdConfig,
  status: cmdStatus,
  session: cmdSession,
  process: cmdProcess,
  task: cmdTaskFacade,
  check: cmdCheck,
  accept: cmdAccept,
  new: cmdNew,
  investigate: cmdInvestigate,
  propose: cmdPropose,
  ready: cmdReady,
  warm: cmdWarm,
  reopen: cmdReopen,
  pause: (a) => cmdPauseOrDrop('pause', a),
  drop: (a) => cmdPauseOrDrop('drop', a),
  slice: cmdSlice,
  board: cmdBoard,
  handoff: cmdHandoff,
  msg: cmdMsg,
  inbox: cmdInbox,
  trace: cmdTrace,
  dossier: cmdDossier,
  level: cmdLevel,
  prune: cmdPrune,
  // Модули Этапа 2 / 2.5 / 3 + усыновление/Merkle-фичи/Role Merge:
  discover: (a) => delegate('armory-graph.mjs', 'cmdDiscover', a),
  ground: (a) => delegate('armory-graph.mjs', 'cmdGround', a),
  impact: (a) => delegate('armory-graph.mjs', 'cmdImpact', a),
  graph: (a) => delegate('armory-graph.mjs', 'cmdGraph', a),
  query: (a) => delegate('armory-graph.mjs', 'cmdQuery', a),
  tool: (a) => delegate('armory-graph.mjs', 'cmdTool', a),
  coherence: (a) => delegate('armory-graph.mjs', 'cmdCoherence', a),
  canon: (a) => delegate('armory-graph.mjs', 'cmdCanon', a),
  feature: (a) => delegate('armory-graph.mjs', 'cmdFeature', a),
  roles: (a) => delegate('armory-graph.mjs', 'cmdRoles', a),
  adopt: (a) => (a._[0] === 'decline' ? cmdAdopt(a) : delegate('armory-graph.mjs', 'cmdAdopt', a)),
  run: (a) => delegate('armory-diffuse.mjs', 'cmdRun', a),
  pain: (a) => delegate('armory-diffuse.mjs', 'cmdPain', a),
  diffuse: (a) => delegate('armory-diffuse.mjs', 'cmdDiffuse', a),
  reject: (a) => delegate('armory-diffuse.mjs', 'cmdReject', a),
  archive: (a) => delegate('armory-diffuse.mjs', 'cmdArchive', a),
  promote: (a) => delegate('armory-diffuse.mjs', 'cmdArchive', a),
  evolve: (a) => delegate('armory-evolve.mjs', 'cmdEvolve', a),
  fix: (a) => delegate('armory-evolve.mjs', 'cmdFix', a),
};

if (!cmd || !handlers[cmd]) {
  console.error('armory команды: ' + Object.keys(handlers).join(', '));
  process.exit(2);
}
await handlers[cmd](args);
