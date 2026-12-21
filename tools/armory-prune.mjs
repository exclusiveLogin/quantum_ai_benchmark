/**
 * @fileoverview Prune при пересборке карты Armory.
 *
 * Правило: механический мусор удаляется с записью в `armory_spec/history/prune.jsonl`
 * (что, откуда, почему, хеш), а всё, что требует решения, становится драфтом для модели
 * (`origin: prune`). Ничего не пропадает бесследно, повторный prune идемпотентен.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  appendJsonl,
  armoryPaths,
  auditInitHashes,
  isDir,
  isFile,
  listActiveTasks,
  listFeatures,
  matchScope,
  normPath,
  nowIso,
  readActiveEdges,
  readCanon,
  readJson,
  readJsonl,
  upsertDrafts,
  writeFeature,
  writeJsonl,
} from './armory-core.mjs';
import { listAllProjectFiles, makeTraversalFilter } from './armory-overrides.mjs';

/** Запись в журнал prune (`armory_spec/history/prune.jsonl`). */
export function appendPruneLog(root, entry) {
  appendJsonl(path.join(armoryPaths(root).historyDir, 'prune.jsonl'), { at: nowIso(), ...entry });
}

/**
 * Prune карты после пересборки Триады.
 *
 * @param {string} root
 * @param {{ dryRun?: boolean, since?: string|null }} [opts]
 * @returns {{ dryRun: boolean, removed: {kind: string, target: string, reason: string}[], drafted: {slice: string, key: string, reason: string}[], graphChanged: boolean }}
 */
export function pruneArmory(root, { dryRun = false, since = null } = {}) {
  const p = armoryPaths(root);
  const keep = makeTraversalFilter(root);
  const removed = [];
  const candidates = [];
  let graphChanged = false;

  const remove = (entry) => {
    removed.push(entry);
    if (!dryRun) appendPruneLog(root, entry);
  };

  const features = listFeatures(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);

  // 1. codeRefs фич на файлы, исключённые оптикой (движок, traversal.md exclude).
  for (const f of features) {
    const drop = (f.codeRefs || []).filter((cr) => isFile(path.join(root, normPath(cr.file))) && !keep(normPath(cr.file)));
    if (!drop.length) continue;
    for (const cr of drop) {
      remove({ kind: 'coderef_excluded', target: `${f.id} -> ${normPath(cr.file)}`, reason: 'файл исключён оптикой траверса', hash: cr.fileHash || null });
    }
    if (!dryRun) writeFeature(root, { ...f, codeRefs: f.codeRefs.filter((cr) => !drop.includes(cr)) });
    graphChanged = true;
  }

  // 2. Ручные рёбра с исчезнувшим концом: снимаются, а решение человека возвращается модели драфтом.
  const known = new Set([
    ...readJsonl(p.nodesFile).map((n) => n.id),
    ...features.map((f) => f.id),
    ...canon.rules.map((r) => r.id),
    ...(baseline.criteria || []).flatMap((c) => [c.id, c.featureId].filter(Boolean)),
    ...tasks.flatMap((t) => [t.id, `TASK:${t.id}`, ...(t.dodIds || [])]),
  ]);
  const endpointAlive = (id) => {
    if (id.startsWith('CODE:')) {
      const rel = id.slice(5);
      return isFile(path.join(root, rel)) && keep(rel);
    }
    if (id.startsWith('DOMAIN:') || id.startsWith('ANCHOR:')) return true;
    return known.has(id);
  };
  const { manualEdges } = readActiveEdges(root);
  const dangling = manualEdges.filter((e) => !endpointAlive(e.from) || !endpointAlive(e.to));
  if (dangling.length) {
    const deadKeys = new Set(dangling.map((e) => `${e.from}|${e.kind}|${e.to}`));
    for (const e of dangling) {
      const key = `${e.from}|${e.kind}|${e.to}`;
      remove({ kind: 'edge_dangling', target: key, reason: 'ручное ребро потеряло конец', data: { ts: e.ts || null } });
      candidates.push({ slice: 'design', key: `edge:${key}`, reason: 'ручное ребро снято: конец исчез, проверь, нужна ли связь' });
    }
    if (!dryRun) {
      const rows = readJsonl(p.edgesFile).filter((r) => !(r.source === 'manual' && deadKeys.has(`${r.from}|${r.kind}|${r.to}`)));
      writeJsonl(p.edgesFile, rows);
    }
    graphChanged = true;
  }

  // 3. Закрытые драфты, чьё расхождение ушло, переезжают в history/drafts.jsonl.
  const liveAudit = new Set(auditInitHashes(root).map((it) => `${it.slice}|${it.key}`));
  for (const slice of ['design', 'features', 'tasks']) {
    const file = path.join(p.draftsDir, `${slice}.jsonl`);
    if (!isFile(file)) continue;
    const rows = readJsonl(file);
    const stay = [];
    const moved = [];
    for (const row of rows) {
      // Архивация закрытых строк — только по явной отсечке (init, ручной prune): закрытое в этом же ходе остаётся видно.
      const old = Boolean(since) && String(row.at || '') < since;
      if (row.status === 'done' && old && !liveAudit.has(`${slice}|${row.key}`)) moved.push(row); else stay.push(row);
    }
    if (!moved.length) continue;
    for (const row of moved) remove({ kind: 'draft_archived', target: `${slice}/${row.key}`, reason: `закрытый драфт (${row.reason || 'done'}) уходит в историю` });
    if (!dryRun) {
      for (const row of moved) appendJsonl(path.join(p.historyDir, 'drafts.jsonl'), { ...row, archivedAt: nowIso() });
      writeJsonl(file, stay);
    }
  }

  // 4. Runtime-состояние задач, которых больше нет среди активных.
  const activeIds = new Set(tasks.map((t) => t.id));
  if (isDir(p.stateDir)) {
    for (const id of fs.readdirSync(p.stateDir)) {
      if (activeIds.has(id) || !isDir(path.join(p.stateDir, id))) continue;
      remove({ kind: 'task_state', target: normPath(path.relative(root, path.join(p.stateDir, id))), reason: 'задачи нет среди активных' });
      if (!dryRun) fs.rmSync(path.join(p.stateDir, id), { recursive: true, force: true });
    }
  }

  // 5. Смысловые хвосты — драфтами, решает модель.
  const referencedDods = new Set(features.flatMap((f) => f.dodIds || []));
  for (const c of baseline.criteria || []) {
    if (!referencedDods.has(c.id)) candidates.push({ slice: 'features', key: `dod:${c.id}`, reason: `baseline DoD без фичи (featureId=${c.featureId || '—'})` });
  }
  if (isDir(p.baselineProbes)) {
    const probeRefs = new Set([
      ...canon.rules.map((r) => r.probeRef),
      ...(baseline.criteria || []).map((c) => c.probeRef),
      ...tasks.flatMap((t) => (readJson(path.join(p.tasksDir, t.id, 'dod.json'), { criteria: [] }).criteria || []).map((c) => c.probeRef)),
    ].filter(Boolean).map(normPath));
    for (const name of fs.readdirSync(p.baselineProbes)) {
      const rel = normPath(path.relative(root, path.join(p.baselineProbes, name)));
      if (isFile(path.join(root, rel)) && !probeRefs.has(rel)) candidates.push({ slice: 'design', key: rel, reason: 'проба без DoD' });
    }
  }
  let allFiles = null;
  for (const r of canon.rules) {
    if (r.scope.includes('global')) continue;
    allFiles ??= listAllProjectFiles(root);
    if (!allFiles.some((f) => matchScope(f, r.scope))) {
      candidates.push({ slice: 'features', key: `canon:${r.id}`, reason: `scope правила не совпадает ни с одним файлом: [${r.scope.join(', ')}]` });
    }
  }
  for (const f of features) {
    if (!(f.codeRefs || []).length && !(f.docs || []).length) candidates.push({ slice: 'features', key: `feature:${f.id}`, reason: 'фича без кода и без доки' });
  }

  const drafted = [];
  const liveCand = new Set(candidates.map((c) => `${c.slice}|${c.key}`));
  if (dryRun) {
    for (const c of candidates) {
      const rows = readJsonl(path.join(p.draftsDir, `${c.slice}.jsonl`));
      if (!rows.some((r) => r.key === c.key && r.status === 'pending')) drafted.push(c);
    }
  } else {
    const res = upsertDrafts(root, candidates.map((c) => ({ ...c, kind: 'prune', title: c.key, origin: 'prune', sha256: null })));
    const added = new Set(res.added);
    drafted.push(...candidates.filter((c) => added.has(c.key)));
    // Строки prune, условие которых ушло, закрываются (как init закрывает свои).
    for (const slice of ['design', 'features']) {
      const file = path.join(p.draftsDir, `${slice}.jsonl`);
      if (!isFile(file)) continue;
      let dirty = false;
      const rows = readJsonl(file).map((row) => {
        if (row.origin !== 'prune' || row.status !== 'pending' || liveCand.has(`${slice}|${row.key}`)) return row;
        dirty = true;
        return { ...row, status: 'done', reason: `prune: условие ушло (было: ${row.reason})`, at: nowIso() };
      });
      if (dirty) writeJsonl(file, rows);
    }
  }

  return { dryRun, removed, drafted, graphChanged };
}
