/**
 * @fileoverview Ментальная карта Триады, Canon, Discovery, Grounding, Impact, Coherence и RSI/codemode.
 *
 * Универсальный слой графа работает над `armory_spec/` и `.armory/` без привязки к домену QNC.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  CanonFile,
  CanonRule,
  ToolRegistryEntry,
  TriadGraph,
  checkArmory,
} from '../schema/armory.mjs';
import {
  armoryPaths,
  computeCanonCascade,
  ensureArmoryLayout,
  formatArmoryXml,
  isDir,
  isFile,
  listActiveTasks,
  matchScope,
  normPath,
  nowIso,
  readCanon,
  readJson,
  readTaskMeta,
  readTriad,
  resolveArmoryRoot,
  syncCanonHashes,
  syncFactoryEvent,
  writeJson,
  writeTaskMeta,
} from './armory-core.mjs';

function die(msg, code = 2) {
  console.error('armory-graph: ' + msg);
  process.exit(code);
}

/** Сбор реальных файлов кода в проекте (с исключением служебных и чужих директорий). */
function walkCodeFiles(root, rel = '', depth = 0) {
  if (depth > 6) return [];
  const abs = path.join(root, rel);
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  const skip = new Set([
    'node_modules', '.git', '.armory', 'armory_spec', 'dist', 'build',
    '.verify', '.factory', 'reports', 'runs', 'audit', '.cursor', '.agents', '.claude',
  ]);
  let out = [];
  for (const e of entries) {
    if (skip.has(e.name) || e.name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out = out.concat(walkCodeFiles(root, childRel, depth + 1));
    else if (/\.(m?js|cjs|ts|tsx|jsx|py|go|rs|css|html|json)$/i.test(e.name)) out.push(normPath(childRel));
  }
  return out;
}

/** Пересборка `armory_spec/graph/triad.json` на основе Canon, Baseline, Tasks и файлов кода. */
export function syncTriadGraph(root) {
  const p = ensureArmoryLayout(root);
  const prev = readTriad(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);
  const codeFiles = walkCodeFiles(root);

  const nodes = [];
  const edges = [];
  const seenIds = new Set();
  const pushNode = (n) => {
    if (seenIds.has(n.id)) return;
    seenIds.add(n.id);
    nodes.push(n);
  };

  for (const r of canon.rules) {
    pushNode({
      id: r.id,
      slice: 'canon',
      title: r.title,
      status: r.probeRef || r.scope.includes('global') ? 'baseline' : 'debt',
      scope: r.scope,
      docs: r.docs,
      parentId: null,
    });
  }

  for (const c of baseline.criteria || []) {
    pushNode({
      id: c.id,
      slice: 'features_dod',
      title: c.statement,
      status: c.probeRef || c.coverage === 'manual' ? 'baseline' : 'debt',
      scope: c.scope || [],
      docs: c.reviewScope || [],
      parentId: c.featureId,
    });
  }

  for (const t of tasks) {
    pushNode({
      id: `TASK:${t.id}`,
      slice: 'tasks',
      title: t.title,
      status: t.paused ? 'debt' : (t.dodIds.length ? 'active' : 'orphan'),
      scope: t.scope,
      docs: [],
      parentId: null,
    });
    for (const d of t.dodIds) {
      edges.push({ from: `TASK:${t.id}`, to: d, kind: 'implements' });
    }
  }

  // Привязываем файлы кода и отмечаем orphan/void, если нет ни одного владельца.
  const allScopes = [
    ...canon.rules.filter((r) => !r.scope.includes('global')).map((r) => ({ id: r.id, scope: r.scope })),
    ...(baseline.criteria || []).map((c) => ({ id: c.id, scope: c.scope || [] })),
    ...tasks.map((t) => ({ id: `TASK:${t.id}`, scope: t.scope })),
  ];

  for (const f of codeFiles) {
    const owners = allScopes.filter((o) => matchScope(f, o.scope));
    const nodeId = `CODE:${f}`;
    pushNode({
      id: nodeId,
      slice: 'code_scope',
      title: f,
      status: owners.length ? 'baseline' : 'orphan',
      scope: [f],
      docs: [],
      parentId: null,
    });
    for (const o of owners) {
      edges.push({ from: o.id, to: nodeId, kind: 'scope' });
    }
  }

  // Сохраняем пользовательские рёбра (grounds, depends_on, touches), если оба конца ещё существуют.
  for (const e of prev.edges || []) {
    if (['grounds', 'depends_on', 'touches', 'verifies'].includes(e.kind) && seenIds.has(e.from) && seenIds.has(e.to)) {
      const dup = edges.some((x) => x.from === e.from && x.to === e.to && x.kind === e.kind);
      if (!dup) edges.push(e);
    }
  }

  const graph = {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    updatedAt: nowIso(),
    nodes,
    edges,
  };
  const v = checkArmory(TriadGraph, graph, 'triad.json');
  if (!v.ok) die(v.issues.join('; '));
  writeJson(p.triadFile, v.data);
  return v.data;
}

// ---------- canon ----------

export function cmdCanon(args) {
  const sub = args._[0] || 'list';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const doc = readCanon(root);

  if (sub === 'list') {
    const scopeFilter = args.scope && args.scope !== true ? normPath(args.scope) : null;
    const rows = scopeFilter
      ? doc.rules.filter((r) => r.scope.includes('global') || matchScope(scopeFilter, r.scope))
      : doc.rules;
    console.log(formatArmoryXml('canon', { count: rows.length, rootHash: doc.rootHash || '' },
      rows.map((r) => `- ${r.id} [${r.scope.join(', ')}]${r.hash ? ` #${r.hash}` : ''}: ${r.title}${r.docs.length ? ` (docs: ${r.docs.join(', ')})` : ''} — ${r.statement}`).join('\n') || '(пусто)'));
    return;
  }

  if (sub === 'rehash' || sub === 'sync') {
    const res = syncCanonHashes(root);
    syncTriadGraph(root);
    syncFactoryEvent(root, 'armory.canon', 'architect', null, { rootHash: res.rootHash, count: res.rules.length, summary: `canon rehash rootHash=${res.rootHash}` });
    console.log(`canon rehash: rootHash=${res.rootHash} (rules=${res.rules.length}, shards=${res.shards.length})`);
    return;
  }

  if (sub === 'add') {
    const id = String(args.id && args.id !== true ? args.id : '').trim();
    const title = String(args.title && args.title !== true ? args.title : id).trim();
    const statement = String(args.statement && args.statement !== true ? args.statement : '').trim();
    const scopes = [...(args.multi.scope || [])];
    if (args.scope && args.scope !== true) scopes.push(...String(args.scope).split(',').map((s) => s.trim()).filter(Boolean));
    if (!id || !statement || !scopes.length) die('canon add: нужны --id, --statement и --scope (<glob>|global)');

    const v = checkArmory(CanonRule, {
      id,
      title,
      statement,
      scope: scopes.map(normPath),
      docs: (args.multi.doc || []).map(normPath),
      protected: true,
      probeRef: args.probe && args.probe !== true ? normPath(args.probe) : null,
      hash: null,
    }, `canon:${id}`);
    if (!v.ok) die(v.issues.join('; '));

    // Опциональная запись в доменный шард (`--shard armory_spec/canon/auth/rules.json`) + каскадный пересчёт оглавления.
    const shardArg = args.shard && args.shard !== true ? normPath(String(args.shard)) : null;
    const targetFile = shardArg ? path.join(root, shardArg) : p.canonRules;
    const targetRaw = readJson(targetFile, { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] });
    const targetV = checkArmory(CanonFile, targetRaw, shardArg || 'canon/rules.json');
    const targetDoc = targetV.ok ? targetV.data : { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] };

    const idx = targetDoc.rules.findIndex((r) => r.id === id);
    if (idx >= 0) targetDoc.rules[idx] = v.data; else targetDoc.rules.push(v.data);
    writeJson(targetFile, targetDoc);
    const hashed = syncCanonHashes(root);
    syncTriadGraph(root);
    syncFactoryEvent(root, 'armory.canon', 'architect', null, { id, scope: v.data.scope, rootHash: hashed.rootHash, summary: `canon ${id} updated` });
    console.log(`canon add: ${id} (scope=${v.data.scope.join(',')}, rootHash=${hashed.rootHash})`);
    return;
  }

  die(`canon: неизвестная подкоманда ${sub}`);
}

// ---------- discover / ground / impact ----------

export function cmdDiscover(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const graph = syncTriadGraph(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);

  const orphans = graph.nodes.filter((n) => n.slice === 'code_scope' && n.status === 'orphan').map((n) => n.title);
  const debtRules = canon.rules.filter((r) => !r.scope.includes('global') && !r.probeRef).map((r) => r.id);
  const debtDod = (baseline.criteria || []).filter((c) => c.coverage !== 'manual' && !c.probeRef).map((c) => c.id);
  const coldTasks = tasks.filter((t) => t.paused || t.dodIds.length === 0).map((t) => `${t.id}(${t.paused ? 'paused' : 'no-dod'})`);

  const summary = [
    `nodes=${graph.nodes.length} edges=${graph.edges.length}`,
    `voids_orphan_files(${orphans.length}): ${orphans.slice(0, 12).join(', ') || 'нет'}`,
    `debt_canon_without_probe(${debtRules.length}): ${debtRules.join(', ') || 'нет'}`,
    `debt_baseline_dod_without_probe(${debtDod.length}): ${debtDod.join(', ') || 'нет'}`,
    `debt_tasks(${coldTasks.length}): ${coldTasks.join(', ') || 'нет'}`,
  ].join('\n');

  console.log(formatArmoryXml('discover', { role: 'explorer' }, summary));
  return { orphans, debtRules, debtDod, coldTasks };
}

export function cmdGround(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const fileRaw = (args.multi.file && args.multi.file[0]) || (args.file && args.file !== true ? args.file : null);
  const file = fileRaw ? normPath(fileRaw) : null;
  if (!file) die('ground: нужен --file <path>');

  if (args.task && args.task !== true) {
    const taskId = String(args.task);
    const meta = readTaskMeta(root, taskId);
    if (!meta) die(`ground: задача ${taskId} не найдена`);
    const scope = [...new Set([...meta.scope, file])];
    writeTaskMeta(root, { ...meta, scope });
    syncTriadGraph(root);
    console.log(`ground: ${file} привязан к задаче ${taskId}`);
    return;
  }

  // Либо приземление напрямую в Baseline (с указанием Feature и DoD).
  const dodRaw = (args.multi.dod && args.multi.dod[0]) || (args.dod && args.dod !== true ? args.dod : null);
  const dodId = dodRaw ? String(dodRaw) : null;
  const featRaw = (args.multi.feature && args.multi.feature[0]) || (args.feature && args.feature !== true ? args.feature : null);
  const featureId = featRaw ? String(featRaw) : 'GROUNDED';
  if (!dodId) die('ground: укажи --task <id> или --dod <DOD-ID> [--feature <F-ID>]');
  const baseline = readJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });
  const idx = baseline.criteria.findIndex((c) => c.id === dodId);
  if (idx >= 0) {
    baseline.criteria[idx].scope = [...new Set([...(baseline.criteria[idx].scope || []), file])];
  } else {
    baseline.criteria.push({
      id: dodId,
      featureId,
      statement: String(args.statement && args.statement !== true ? args.statement : `Grounded ${file}`),
      coverage: 'manual',
      reviewScope: [file],
      scope: [file],
      probeRef: null,
      shadowedBy: null,
    });
  }
  baseline.updatedAt = nowIso();
  writeJson(p.baselineIndex, baseline);
  syncTriadGraph(root);
  console.log(`ground: ${file} -> baseline ${dodId}`);
}

/** Расчёт blast radius: какие Canon, Baseline DoD и активные таски задевает файл/задача. */
export function computeImpact(root, { files = [], taskId = null } = {}) {
  const p = armoryPaths(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);

  let targetFiles = [...files.map(normPath)];
  if (taskId) {
    const meta = readTaskMeta(root, taskId);
    if (meta) targetFiles = [...new Set([...targetFiles, ...meta.scope])];
  }

  const touchedCanon = canon.rules.filter(
    (r) => r.scope.includes('global') || targetFiles.some((f) => matchScope(f, r.scope)),
  );
  const touchedBaseline = (baseline.criteria || []).filter(
    (c) => targetFiles.some((f) => matchScope(f, c.scope || [])),
  );
  const touchedTasks = tasks.filter(
    (t) => t.id !== taskId && targetFiles.some((f) => matchScope(f, t.scope || [])),
  );
  return { targetFiles, touchedCanon, touchedBaseline, touchedTasks };
}

export function cmdImpact(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const files = [...(args.multi.file || [])];
  if (args.file && args.file !== true) files.push(args.file);
  const taskId = args.task && args.task !== true ? String(args.task) : null;
  if (!files.length && !taskId) die('impact: нужен --file <path> или --task <id>');

  const res = computeImpact(root, { files, taskId });
  const lines = [
    `target_scope: ${res.targetFiles.join(', ') || '—'}`,
    `canon_affected(${res.touchedCanon.length}): ${res.touchedCanon.map((r) => `${r.id}${r.scope.includes('global') ? '[global]' : ''}`).join(', ') || 'нет'}`,
    `baseline_dod_affected(${res.touchedBaseline.length}): ${res.touchedBaseline.map((c) => `${c.id}(${c.coverage})`).join(', ') || 'нет'}`,
    `active_tasks_overlap(${res.touchedTasks.length}): ${res.touchedTasks.map((t) => t.id).join(', ') || 'нет'}`,
  ];
  console.log(formatArmoryXml('impact', { task: taskId || '' }, lines.join('\n')));
}

// ---------- graph ----------

export function cmdGraph(args) {
  const sub = args._[0] || 'init';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);

  if (sub === 'init') {
    const g = syncTriadGraph(root);
    console.log(`graph init: nodes=${g.nodes.length} edges=${g.edges.length}`);
    return;
  }

  if (sub === 'link') {
    const from = String(args.from && args.from !== true ? args.from : '').trim();
    const to = String(args.to && args.to !== true ? args.to : '').trim();
    const kind = String(args.kind && args.kind !== true ? args.kind : 'touches').trim();
    if (!from || !to) die('graph link: нужны --from и --to');
    const g = readTriad(root);
    g.edges.push({ from, to, kind });
    g.updatedAt = nowIso();
    writeJson(p.triadFile, g);
    console.log(`graph link: ${from} -[${kind}]-> ${to}`);
    return;
  }

  if (sub === 'export') {
    const g = syncTriadGraph(root);
    if (args.obsidian) {
      // Генерация Obsidian Canvas JSON (группировка по трём осям Триады + Canon).
      const cols = { canon: 0, features_dod: 360, tasks: 720, code_scope: 1080 };
      const yPos = { canon: 0, features_dod: 0, tasks: 0, code_scope: 0 };
      const canvasNodes = g.nodes.slice(0, 80).map((n) => {
        const x = cols[n.slice] ?? 0;
        const y = yPos[n.slice] ?? 0;
        yPos[n.slice] = y + 120;
        return {
          id: n.id.replace(/[^a-zA-Z0-9_-]/g, '_'),
          type: 'text',
          text: `[${n.slice} | ${n.status}]\n**${n.id}**\n${n.title}`,
          x,
          y,
          width: 300,
          height: 95,
        };
      });
      const outPath = path.join(p.graphDir, 'triad.canvas');
      writeJson(outPath, { nodes: canvasNodes, edges: [] });
      console.log(`graph export (obsidian): ${normPath(path.relative(root, outPath))} (nodes=${canvasNodes.length})`);
      return;
    }

    const lines = ['flowchart LR'];
    for (const n of g.nodes.slice(0, 60)) {
      const safe = n.id.replace(/[^a-zA-Z0-9_]/g, '_');
      lines.push(`  ${safe}["${n.id}: ${n.title.replace(/"/g, "'")} (${n.status})"]`);
    }
    for (const e of g.edges.slice(0, 100)) {
      const a = e.from.replace(/[^a-zA-Z0-9_]/g, '_');
      const b = e.to.replace(/[^a-zA-Z0-9_]/g, '_');
      lines.push(`  ${a} -->|${e.kind}| ${b}`);
    }
    const mmdPath = path.join(p.graphDir, 'triad.mmd');
    fs.writeFileSync(mmdPath, lines.join('\n') + '\n', 'utf8');
    console.log(lines.join('\n'));
    return;
  }

  die(`graph: неизвестная подкоманда ${sub}`);
}

// ---------- RSI / codemode ----------

export function cmdTool(args) {
  const sub = args._[0] || 'list';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sharedReg = readJson(p.codemodeRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });
  const localReg = readJson(p.rsiRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });

  if (sub === 'list') {
    const all = [...sharedReg.tools, ...localReg.tools];
    console.log(formatArmoryXml('rsi', { count: all.length },
      all.map((t) => `- ${t.id} [${t.visibility}/${t.platform}] script=${t.script} <-> artifact=${t.artifactRef}`).join('\n') || '(пусто)'));
    return;
  }

  if (sub === 'register') {
    const id = String(args.id && args.id !== true ? args.id : '').trim();
    const script = normPath(args.script && args.script !== true ? args.script : '');
    const artifactRef = String(args.artifact && args.artifact !== true ? args.artifact : '').trim();
    if (!id || !script || !artifactRef) die('tool register: нужны --id, --script и --artifact');

    const shared = Boolean(args.shared);
    const visibility = shared ? 'shared' : 'local';
    const platform = String(args.platform && args.platform !== true ? args.platform : 'any');

    // Защита кроссплатформенного тулинга: не перезаписывать скрипт другой платформы.
    const reg = shared ? sharedReg : localReg;
    const regFile = shared ? p.codemodeRegistry : p.rsiRegistry;
    const conflict = reg.tools.find((t) => t.id === id && t.platform !== platform && t.script === script);
    if (conflict) {
      die(`tool register: конфликт платформ (${conflict.platform} vs ${platform}) на одном пути ${script}; используй <name>.${platform}.mjs`);
    }

    const entry = checkArmory(ToolRegistryEntry, {
      id,
      script,
      artifactRef,
      visibility,
      platform,
      contract: String(args.contract && args.contract !== true ? args.contract : 'exit 0 = PASS, exit != 0 = FAIL'),
      createdByRole: String(args.role && args.role !== true ? args.role : 'proposer'),
      createdAt: nowIso(),
    }, `tool:${id}`);
    if (!entry.ok) die(entry.issues.join('; '));

    const idx = reg.tools.findIndex((t) => t.id === id && t.platform === platform);
    if (idx >= 0) reg.tools[idx] = entry.data; else reg.tools.push(entry.data);
    writeJson(regFile, reg);
    console.log(`tool register (${visibility}/${platform}): ${id} -> ${script}`);
    return;
  }

  if (sub === 'promote') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    if (!id) die('tool promote: нужен --id <toolId>');
    const item = localReg.tools.find((t) => t.id === id);
    if (!item) die(`tool promote: локальный инструмент ${id} не найден в .armory/rsi/`);
    const absOld = path.isAbsolute(item.script) ? item.script : path.join(root, item.script);
    const baseName = path.basename(item.script);
    const absNew = path.join(p.codemodeDir, baseName);
    if (isFile(absOld) && absOld !== absNew) fs.copyFileSync(absOld, absNew);
    const promoted = { ...item, visibility: 'shared', script: normPath(path.relative(root, absNew)) };
    sharedReg.tools = [...sharedReg.tools.filter((t) => !(t.id === id && t.platform === item.platform)), promoted];
    localReg.tools = localReg.tools.filter((t) => !(t.id === id && t.platform === item.platform));
    writeJson(p.codemodeRegistry, sharedReg);
    writeJson(p.rsiRegistry, localReg);
    console.log(`tool promote: ${id} -> ${promoted.script} (shared)`);
    return;
  }

  if (sub === 'check') {
    const problems = [];
    for (const t of [...sharedReg.tools, ...localReg.tools]) {
      const abs = path.isAbsolute(t.script) ? t.script : path.join(root, t.script);
      if (!isFile(abs)) problems.push(`tool ${t.id}: отсутствует скрипт ${t.script}`);
    }
    if (problems.length) {
      console.log('COHERENCE:TOOL FAIL — ' + problems.join('; '));
      process.exit(1);
    }
    console.log(`tool check: ok (${sharedReg.tools.length} shared, ${localReg.tools.length} local)`);
    return;
  }

  die(`tool: неизвестная подкоманда ${sub}`);
}

// ---------- coherence ----------

export function cmdCoherence(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = armoryPaths(root);
  const issues = [];

  if (!isDir(p.spec)) issues.push('нет armory_spec/');
  let canon = readCanon(root);

  // Проверка каскадного Merkle-оглавления Canon (`canon/rules.json` <-> шарды и файлы `.md` внутри `canon/`).
  const cascade = computeCanonCascade(root);
  if (canon.rootHash && canon.rootHash !== cascade.rootHash) {
    if (args.heal) {
      syncCanonHashes(root);
      canon = readCanon(root);
    } else {
      const drifted = cascade.allRules
        .filter((cr) => {
          const prev = canon.rules.find((r) => r.id === cr.id);
          return prev && prev.hash && prev.hash !== cr.hash;
        })
        .map((r) => r.id);
      issues.push(
        `canon rootHash mismatch (stored=${canon.rootHash} actual=${cascade.rootHash}${drifted.length ? `, drifted=[${drifted.join(',')}]` : ''}) — проверь несанкционированные правки в canon/ или запусти \`armory canon rehash\` / \`coherence --heal\``,
      );
    }
  }

  for (const r of canon.rules) {
    if (r.probeRef && !isFile(path.join(root, r.probeRef))) issues.push(`${r.id}: не найден файл пробы ${r.probeRef}`);
  }
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  for (const c of baseline.criteria || []) {
    if (c.probeRef && !isFile(path.join(root, c.probeRef))) issues.push(`baseline ${c.id}: нет пробы ${c.probeRef}`);
  }

  const tasks = listActiveTasks(root);
  for (const t of tasks) {
    const dodDoc = readJson(path.join(p.tasksDir, t.id, 'dod.json'), { criteria: [] });
    const idsInFile = new Set((dodDoc.criteria || []).map((c) => c.id));
    for (const id of t.dodIds) {
      if (!idsInFile.has(id)) issues.push(`task ${t.id}: висячий DoD ${id}`);
    }
    for (const c of dodDoc.criteria || []) {
      if (c.probeRef && !isFile(path.join(root, c.probeRef))) issues.push(`task ${t.id} ${c.id}: нет пробы ${c.probeRef}`);
    }
  }

  const sharedReg = readJson(p.codemodeRegistry, { tools: [] });
  const localReg = readJson(p.rsiRegistry, { tools: [] });
  for (const t of [...(sharedReg.tools || []), ...(localReg.tools || [])]) {
    if (!isFile(path.join(root, t.script))) issues.push(`tool ${t.id}: отсутствует ${t.script}`);
  }

  if (issues.length) {
    console.log(formatArmoryXml('coherence', { status: 'fail', count: issues.length }, issues.join('\n')));
    process.exit(1);
  }
  console.log(formatArmoryXml('coherence', { status: 'pass', tasks: tasks.length, canon: canon.rules.length },
    `Когеренция Armory PASS (canon=${canon.rules.length}, baseline=${(baseline.criteria || []).length}, tasks=${tasks.length})`));
}
