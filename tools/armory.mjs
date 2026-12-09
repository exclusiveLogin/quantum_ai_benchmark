#!/usr/bin/env node
/**
 * @fileoverview Единый CLI оверлея Armory Specs (`tools/armory.mjs`).
 *
 * Поддерживает OpenSpec-подобный фасад и детальные команды:
 *   - каркас и сессии: `init`, `status`, `session start|role|task|phase|end`
 *   - цикл тасок: `new`, `propose`, `ready`, `pause`, `drop`, `run`, `slice`, `board`
 *   - коммуникация: `handoff`, `msg`, `inbox`
 *   - ментальная карта и RSI (Этап 2 / 2.5): `discover`, `ground`, `impact`, `graph`, `tool`, `coherence`
 *   - внимание и диффузия (Этап 3): `pain`, `diffuse`, `archive`
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  DoDCriterion,
  TaskSlice,
  checkArmory,
} from '../schema/armory.mjs';
import {
  appendJsonl,
  armoryPaths,
  ensureArmoryLayout,
  formatArmoryXml,
  isFile,
  listActiveTasks,
  normPath,
  nowIso,
  parseCliArgs,
  readCanon,
  readFailures,
  readJson,
  readJsonl,
  readSession,
  readTaskMeta,
  readTriad,
  resolveArmoryRoot,
  resolveSessionId,
  syncFactoryEvent,
  syncFactoryRole,
  writeJson,
  writeSession,
  writeTaskMeta,
} from './armory-core.mjs';

function die(msg, code = 2) {
  console.error('armory: ' + msg);
  process.exit(code);
}

/** Сборка компактного JIT-контекста для роли/фазы в формате `<armory>`. */
function buildJitBrief(root, session, meta) {
  const canon = readCanon(root);
  const globalRules = canon.rules.filter((r) => r.scope.includes('global')).map((r) => `${r.id}: ${r.title}`);
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  const lines = [
    `role=${session.role} | phase=${session.phase || '—'} | task=${session.taskId || '—'} | strict=${session.strict} | gates=${session.gates}`,
  ];
  if (meta) {
    lines.push(`readiness=${meta.readiness} | paused=${meta.paused} | scope=${meta.scope.join(', ') || '—'}`);
  }
  if (globalRules.length && ['propose', 'diffuse', 'baseline'].includes(session.phase || '')) {
    lines.push(`global_canon: ${globalRules.join(' ; ')}`);
  }
  if (fail && fail.failed > 0) {
    lines.push(`pain_failures=${fail.failed} -> запусти \`node tools/armory.mjs pain --task ${session.taskId}\``);
  }
  return formatArmoryXml('jit', {
    role: session.role,
    task: session.taskId || '',
    phase: session.phase || '',
  }, lines.join('\n'));
}

// ---------- init / status ----------

function cmdInit(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  console.log(`armory init: ${p.spec} (shared) + ${p.runtime} (local)`);
}

function cmdStatus(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const tasks = listActiveTasks(root);
  if (!s) {
    console.log(formatArmoryXml('status', { session: sid, active: 'false' },
      `Активной сессии нет (root=${normPath(root)}). Запусти: node tools/armory.mjs session start --role coordinator`));
    return;
  }
  const meta = s.taskId ? readTaskMeta(root, s.taskId) : null;
  const fail = s.taskId ? readFailures(root, s.taskId) : null;
  const lines = [
    `session=${s.sessionId} harness=${s.harness} role=${s.role} strict=${s.strict} gates=${s.gates}`,
    `task=${s.taskId || 'none'} phase=${s.phase || 'none'} readiness=${meta?.readiness || '—'} paused=${meta?.paused ?? false}`,
    `active_tasks=${tasks.length} ticks=${s.tickCount} edits_since_run=${s.editsSinceLastRun}`,
    `pain_failed=${fail ? fail.failed : 0}`,
  ];
  console.log(formatArmoryXml('status', { role: s.role, task: s.taskId || '', phase: s.phase || '' }, lines.join('\n')));
}

// ---------- session ----------

function cmdSession(args) {
  const sub = args._[0] || 'status';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);

  if (sub === 'status') return cmdStatus(args);

  if (sub === 'start') {
    const taskId = args.task && args.task !== true ? String(args.task) : (cur?.taskId || null);
    const meta = taskId ? readTaskMeta(root, taskId) : null;
    const role = String(args.role && args.role !== true ? args.role : 'coordinator');
    const next = writeSession(root, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      sessionId: sid,
      harness: String(args.harness && args.harness !== true ? args.harness : 'cli'),
      role,
      taskId,
      phase: args.phase && args.phase !== true ? String(args.phase) : (meta?.phase || (role === 'dev' ? 'implement' : 'propose')),
      strict: args.relaxed ? false : true,
      gates: args.auto ? 'auto' : (args.gates === 'auto' ? 'auto' : 'confirm'),
      activeSkill: args.skill && args.skill !== true ? String(args.skill) : `armory-${role}`,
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

  if (!cur) die('нет активной сессии; сначала `armory session start`');

  if (sub === 'role') {
    const to = args.to && args.to !== true ? String(args.to) : (args.role && args.role !== true ? String(args.role) : null);
    if (!to) die('session role: нужен --to <role>');
    const taskId = args.task && args.task !== true ? String(args.task) : cur.taskId;
    const meta = taskId ? readTaskMeta(root, taskId) : null;
    const phase = args.phase && args.phase !== true
      ? String(args.phase)
      : (to === 'dev' ? 'implement' : (to === 'diffuser' ? 'diffuse' : (meta?.phase || cur.phase)));
    const next = writeSession(root, {
      ...cur,
      role: to,
      taskId,
      phase,
      activeSkill: `armory-${to}`,
      lastJournalAt: nowIso(),
    });
    syncFactoryRole(root, to, args.why && args.why !== true ? String(args.why) : 'armory role switch', 'self');
    console.log(buildJitBrief(root, next, meta));
    return;
  }

  if (sub === 'task') {
    const taskId = args.id && args.id !== true ? String(args.id) : (args.task && args.task !== true ? String(args.task) : null);
    if (!taskId) die('session task: нужен --id <taskId>');
    const meta = readTaskMeta(root, taskId);
    if (!meta) die(`задача ${taskId} не найдена в armory_spec/tasks/`);
    const next = writeSession(root, { ...cur, taskId, phase: meta.phase });
    console.log(buildJitBrief(root, next, meta));
    return;
  }

  if (sub === 'phase') {
    const phase = args.to && args.to !== true ? String(args.to) : (args.phase && args.phase !== true ? String(args.phase) : null);
    if (!phase) die('session phase: нужен --to <propose|implement|diffuse|baseline>');
    const next = writeSession(root, { ...cur, phase });
    syncFactoryEvent(root, 'armory.phase', next.role, next.taskId, { phase, summary: `phase=${phase}` });
    console.log(`session ${sid}: phase=${phase}`);
    return;
  }

  if (sub === 'end') {
    const p = armoryPaths(root, sid);
    if (isFile(p.sessionFile)) fs.unlinkSync(p.sessionFile);
    syncFactoryEvent(root, 'armory.phase', cur.role, cur.taskId, { ended: true, summary: `session ${sid} closed` });
    console.log(`session ${sid}: закрыта`);
    return;
  }

  die(`session: неизвестная подкоманда ${sub}`);
}

// ---------- task / new / propose / pause / drop / slice / board ----------

function parseScopeList(args) {
  const arr = [...(args.multi.scope || [])];
  if (args.scope && args.scope !== true) {
    arr.push(...String(args.scope).split(',').map((s) => s.trim()).filter(Boolean));
  }
  return [...new Set(arr.map(normPath))];
}

function cmdNew(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const id = String(args.id && args.id !== true ? args.id : (args._[0] || '')).trim();
  if (!id) die('new: укажи id задачи (`armory new T1 --title "..."`)');
  if (readTaskMeta(root, id)) die(`задача ${id} уже существует`);

  const title = args.title && args.title !== true ? String(args.title) : id;
  const scope = parseScopeList(args);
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
    slices: [],
    hitlDecisions: [],
    shadowedReport: [],
    updatedAt: nowIso(),
  });

  const tDir = path.join(p.tasksDir, id);
  fs.mkdirSync(path.join(tDir, 'probes'), { recursive: true });
  writeJson(path.join(tDir, 'dod.json'), { schemaVersion: ARMORY_SCHEMA_VERSION, taskId: id, criteria: [] });
  if (!isFile(path.join(tDir, 'decisions.md'))) {
    fs.writeFileSync(path.join(tDir, 'decisions.md'), `# ${id} — ${title}\n\n## Договорённости (живой контекст до archive)\n\n`, 'utf8');
  }

  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (cur) writeSession(root, { ...cur, taskId: id, phase: 'propose' });
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', id, { phase: 'propose', readiness: 'cold', summary: `new ${id}: ${title}` });
  console.log(`new: ${id} (phase=${meta.phase}, readiness=${meta.readiness})`);
}

function cmdPropose(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const id = String(args.task && args.task !== true ? args.task : (args.id && args.id !== true ? args.id : (args._[0] || ''))).trim();
  if (!id) die('propose: нужен id задачи');
  const meta = readTaskMeta(root, id);
  if (!meta) die(`задача ${id} не найдена; сначала \`armory new ${id}\``);

  const scopeAdd = parseScopeList(args);
  const scope = [...new Set([...meta.scope, ...scopeAdd])];
  const dodFile = path.join(p.tasksDir, id, 'dod.json');
  const dodDoc = readJson(dodFile, { schemaVersion: ARMORY_SCHEMA_VERSION, taskId: id, criteria: [] });

  // Добавляем DoD в формате "DOD-1|F-1|описание|[full|partial|manual]|[reviewScope]|[probeRef]"
  for (const raw of args.multi.dod || []) {
    const parts = String(raw).split('|').map((s) => s.trim());
    const [dodId, featureId, statement, coverage = 'full', review = '', probeRefRaw = ''] = parts;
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
    }, `dod:${dodId}`);
    if (!item.ok) die(item.issues.join('; '));
    const idx = dodDoc.criteria.findIndex((c) => c.id === dodId);
    if (idx >= 0) dodDoc.criteria[idx] = item.data; else dodDoc.criteria.push(item.data);
  }
  writeJson(dodFile, dodDoc);

  const dodIds = dodDoc.criteria.map((c) => c.id);
  const featureRefs = [...new Set([...meta.featureRefs, ...dodDoc.criteria.map((c) => c.featureId)])];
  const readiness = args.ready ? 'hot' : (args.readiness && args.readiness !== true ? String(args.readiness) : (dodIds.length && scope.length ? 'warm' : 'cold'));

  const updated = writeTaskMeta(root, {
    ...meta,
    phase: 'propose',
    readiness,
    paused: false,
    scope,
    dodIds,
    featureRefs,
  });

  // Подгружаем глобальные инварианты Canon на фазе propose (неизмеримые правила с scope: "global").
  const canon = readCanon(root);
  const globals = canon.rules.filter((r) => r.scope.includes('global'));
  syncFactoryEvent(root, 'armory.phase', 'proposer', id, { phase: 'propose', readiness, dodCount: dodIds.length, summary: `propose ${id} -> ${readiness}` });
  console.log(`propose: ${id} readiness=${updated.readiness} dod=${dodIds.length} scope=${scope.join(',') || '—'}`);
  if (globals.length) {
    console.log(formatArmoryXml('global', { task: id, phase: 'propose' },
      globals.map((g) => `- ${g.id} (${g.title}): ${g.statement}`).join('\n')));
  }
}

function cmdReady(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  const meta = readTaskMeta(root, id);
  if (!meta) die(`ready: задача ${id} не найдена`);
  if (!meta.dodIds.length) die(`ready: у задачи ${id} нет DoD — сначала \`armory propose\``);
  const next = writeTaskMeta(root, { ...meta, readiness: 'hot', paused: false });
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

  const next = writeTaskMeta(root, {
    ...meta,
    paused: kind === 'pause' ? true : meta.paused,
    dropped: kind === 'drop' ? true : meta.dropped,
    phase: kind === 'drop' ? 'archived' : meta.phase,
  });

  // Сброс роли и активной задачи в runtime-сессии при паузе/отмене (как требует регламент).
  const sid = resolveSessionId(args.session);
  const cur = readSession(root, sid);
  if (cur && cur.taskId === id) {
    writeSession(root, { ...cur, role: 'coordinator', taskId: null, phase: null, activeSkill: 'armory-coordinator', editsSinceLastRun: 0 });
  }
  syncFactoryEvent(root, 'armory.phase', cur?.role || 'coordinator', id, { [kind]: true, summary: `${kind} ${id}` });
  console.log(`${kind}: ${next.id} (paused=${next.paused}, dropped=${next.dropped}); сессия сброшена в coordinator`);
}

function cmdSlice(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const id = String(args.task && args.task !== true ? args.task : (args._[0] || '')).trim();
  const meta = readTaskMeta(root, id);
  if (!meta) die(`slice: задача ${id} не найдена`);

  const slices = [...meta.slices];
  for (const raw of args.multi.slice || []) {
    // Формат: "S1|название блока|src/a,src/b|DOD-1,DOD-2|parallel|S0"
    const [sid, title, sc = '', dods = '', par = 'seq', deps = ''] = String(raw).split('|').map((s) => s.trim());
    if (!sid || !title) die(`slice: плохой --slice "${raw}"`);
    const parsed = checkArmory(TaskSlice, {
      id: sid,
      title,
      scope: sc ? sc.split(',').map((x) => normPath(x.trim())).filter(Boolean) : meta.scope,
      dodIds: dods ? dods.split(',').map((x) => x.trim()).filter(Boolean) : meta.dodIds,
      parallelizable: par === 'parallel' || par === 'true',
      dependsOn: deps ? deps.split(',').map((x) => x.trim()).filter(Boolean) : [],
      status: 'todo',
      assigneeRole: 'dev',
    }, `slice:${sid}`);
    if (!parsed.ok) die(parsed.issues.join('; '));
    const idx = slices.findIndex((s) => s.id === sid);
    if (idx >= 0) slices[idx] = parsed.data; else slices.push(parsed.data);
  }
  writeTaskMeta(root, { ...meta, slices });
  console.log(`slice: ${id} -> блоков ${slices.length}`);
}

function cmdBoard(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const tasks = listActiveTasks(root);
  if (!tasks.length) {
    console.log('board: активных задач в armory_spec/tasks/ нет');
    return;
  }
  const lines = ['# Armory Board (проекция armory_spec/tasks/)', ''];
  for (const t of tasks) {
    const mark = t.paused ? 'PAUSED' : t.phase;
    lines.push(`- **${t.id}** [${mark} | ${t.readiness}] ${t.title} (scope: ${t.scope.join(', ') || '—'}, DoD: ${t.dodIds.length})`);
    for (const s of t.slices) {
      lines.push(`    - [${s.status}] ${s.id}: ${s.title} (${s.parallelizable ? 'parallel' : 'seq'}${s.dependsOn.length ? `, deps: ${s.dependsOn.join(',')}` : ''})`);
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
    questions: args.question && args.question !== true ? [String(args.question)] : [],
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
  const entry = {
    ts: nowIso(),
    fromWorker: worker,
    fromRole: s?.role || String(args.from || 'coordinator'),
    toRole: String(args.to && args.to !== true ? args.to : 'all'),
    taskId: args.task && args.task !== true ? String(args.task) : (s?.taskId || null),
    text: String(args.text && args.text !== true ? args.text : (args._.join(' ') || '')),
    readBy: [],
  };
  if (!entry.text) die('msg: нужен --text "..."');
  appendJsonl(path.join(p.busDir, `${worker}.jsonl`), entry);
  syncFactoryEvent(root, 'armory.comms', entry.fromRole, entry.taskId, { kind: 'bus', to: entry.toRole, summary: entry.text.slice(0, 120) });
  console.log(`msg -> .armory/bus/${worker}.jsonl (${entry.toRole})`);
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
      if (m.toRole === 'all' || m.toRole === myRole) msgs.push(m);
    }
  }
  if (!msgs.length) { console.log('inbox: пусто'); return; }
  console.log(formatArmoryXml('comms', { role: myRole, count: msgs.length },
    msgs.slice(-10).map((m) => `- [${m.ts}] ${m.fromRole}(${m.fromWorker}) -> ${m.toRole}: ${m.text}`).join('\n')));
}

// ---------- заглушки маршрутизации к модулям Этапов 2, 2.5, 3 (динамический импорт) ----------

async function delegate(modName, fnName, args) {
  const mod = await import(new URL(`./${modName}`, import.meta.url));
  return mod[fnName](args);
}

async function cmdTaskFacade(args) {
  const sub = args._[0] || 'status';
  if (sub === 'create') return cmdNew({ ...args, _: args._.slice(1) });
  if (sub === 'propose') return cmdPropose({ ...args, _: args._.slice(1) });
  if (sub === 'ready') return cmdReady({ ...args, _: args._.slice(1) });
  if (sub === 'pause') return cmdPauseOrDrop('pause', { ...args, _: args._.slice(1) });
  if (sub === 'drop') return cmdPauseOrDrop('drop', { ...args, _: args._.slice(1) });
  if (sub === 'slice') return cmdSlice({ ...args, _: args._.slice(1) });
  if (sub === 'status') return cmdBoard(args);
  die(`task: неизвестная подкоманда ${sub}`);
}

// ---------- main ----------

const argv = process.argv.slice(2);
const cmd = argv[0];
const args = parseCliArgs(argv.slice(1));

const handlers = {
  init: cmdInit,
  status: cmdStatus,
  session: cmdSession,
  task: cmdTaskFacade,
  new: cmdNew,
  propose: cmdPropose,
  ready: cmdReady,
  pause: (a) => cmdPauseOrDrop('pause', a),
  drop: (a) => cmdPauseOrDrop('drop', a),
  slice: cmdSlice,
  board: cmdBoard,
  handoff: cmdHandoff,
  msg: cmdMsg,
  inbox: cmdInbox,
  // Модули Этапа 2 / 2.5 / 3:
  discover: (a) => delegate('armory-graph.mjs', 'cmdDiscover', a),
  ground: (a) => delegate('armory-graph.mjs', 'cmdGround', a),
  impact: (a) => delegate('armory-graph.mjs', 'cmdImpact', a),
  graph: (a) => delegate('armory-graph.mjs', 'cmdGraph', a),
  tool: (a) => delegate('armory-graph.mjs', 'cmdTool', a),
  coherence: (a) => delegate('armory-graph.mjs', 'cmdCoherence', a),
  canon: (a) => delegate('armory-graph.mjs', 'cmdCanon', a),
  run: (a) => delegate('armory-diffuse.mjs', 'cmdRun', a),
  pain: (a) => delegate('armory-diffuse.mjs', 'cmdPain', a),
  diffuse: (a) => delegate('armory-diffuse.mjs', 'cmdDiffuse', a),
  archive: (a) => delegate('armory-diffuse.mjs', 'cmdArchive', a),
  promote: (a) => delegate('armory-diffuse.mjs', 'cmdArchive', a),
};

if (!cmd || !handlers[cmd]) {
  console.error('armory команды: ' + Object.keys(handlers).join(', '));
  process.exit(2);
}
await handlers[cmd](args);
