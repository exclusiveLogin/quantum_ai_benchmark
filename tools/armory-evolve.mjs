/**
 * @fileoverview Опциональная эволюция. Ядро (`ready`, `check`, `archive`) этот файл не импортирует.
 *
 * Fix-коммит после архива задачи — кандидат `miss`, не метка на DoD.
 * Веса в `signals.json` двигаются только после `evolve.minOutcomes` исходов.
 * PASS/FAIL проб эта команда не меняет.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  appendJsonl,
  armoryPaths,
  gitPrefix,
  isDir,
  isFile,
  isInsideChildArmoryScope,
  listChildArmoryScopes,
  matchScope,
  normPath,
  nowIso,
  readArmoryConfig,
  readJson,
  resolveArmoryRoot,
  scopeGitPath,
  writeJson,
} from './armory-core.mjs';

const DEFAULT_FIX = /^(?:fix(?:\(.+\))?!?:|revert(?:\b|!?:))/i;

function git(root, args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' });
}

function fixTest(message, pattern) {
  try {
    return new RegExp(pattern || DEFAULT_FIX.source, 'i').test(String(message || '').trim());
  } catch {
    return DEFAULT_FIX.test(String(message || '').trim());
  }
}

function listGoals(root) {
  const dir = path.join(root, 'armory_spec', 'process');
  if (!isDir(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => readJson(path.join(dir, name), null)).filter(Boolean);
}

function writeGoal(root, doc) {
  const dir = path.join(root, 'armory_spec', 'process');
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, `${doc.id}.json`), doc);
  return doc;
}

function archivedTasks(root) {
  const dir = path.join(root, 'armory_spec', 'tasks', 'archive');
  if (!isDir(dir)) return [];
  return fs.readdirSync(dir).map((name) => readJson(path.join(dir, name, 'meta.json'), null)).filter((meta) => meta && meta.id);
}

function handled(goals, taskId, sha) {
  return goals.some((goal) => goal.kind === 'miss'
    && goal.evidence?.taskId === taskId
    && goal.evidence?.commit === sha
    && (goal.status === 'open' || goal.resolution?.resolution === 'rejected' || goal.resolution?.resolution === 'accepted'));
}

function intersects(scope, files) {
  return files.some((file) => (scope || []).some((pat) => {
    const rel = normPath(file);
    const rule = normPath(pat);
    return rel === rule || matchScope(rel, [rule]);
  }));
}

function readOutcomes(root) {
  const file = armoryPaths(root).outcomesFile;
  if (!isFile(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function rates(rows) {
  const buckets = { strong: { miss: 0, total: 0 }, medium: { miss: 0, total: 0 }, weak: { miss: 0, total: 0 }, none: { miss: 0, total: 0 } };
  for (const row of rows) {
    const strength = buckets[row.strength] ? row.strength : 'weak';
    buckets[strength].total += 1;
    if (row.outcome === 'miss') buckets[strength].miss += 1;
  }
  const ratio = (name) => (buckets[name].total ? buckets[name].miss / buckets[name].total : null);
  return { strong: ratio('strong'), medium: ratio('medium'), weak: ratio('weak'), none: ratio('none') };
}

function monotonic(rate) {
  const seq = [rate.strong, rate.medium, rate.weak, rate.none].filter((value) => value != null);
  for (let i = 1; i < seq.length; i++) if (seq[i] < seq[i - 1]) return false;
  return true;
}

/**
 * Ищет fix-коммиты после архива. Кандидат — цель, не метка.
 *
 * @param {string} root
 */
export function cmdEvolve(args) {
  const root = resolveArmoryRoot(args.root || process.cwd(), args.dir);
  const cfg = readArmoryConfig(root).evolve || {};
  const minOutcomes = cfg.minOutcomes || 30;
  const goals = listGoals(root);
  const opened = [];
  for (const meta of archivedTasks(root)) {
    const marked = git(root, ['log', '-1', '--format=%H', '--', `armory_spec/goals/${meta.id}.md`]);
    const archiveSha = (marked.stdout || '').trim();
    if (!archiveSha) continue;
    const log = git(root, ['log', '--format=%H%x09%s', `${archiveSha}..HEAD`, '--', '.']);
    if (log.status !== 0) continue;
    const prefix = gitPrefix(root);
    const childScopes = listChildArmoryScopes(root);
    for (const line of (log.stdout || '').split(/\r?\n/).filter(Boolean)) {
      const [sha, ...rest] = line.split('\t');
      const subject = rest.join('\t');
      if (!fixTest(subject, cfg.fixPattern)) continue;
      if (handled(goals, meta.id, sha)) continue;
      const diff = git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--relative', sha, '--', '.']);
      const files = (diff.stdout || '').split(/\r?\n/)
        .map((file) => scopeGitPath(file, prefix))
        .filter((file) => file && !isInsideChildArmoryScope(root, file, childScopes));
      if (!intersects(meta.scope, files)) continue;
      const doc = {
        id: crypto.randomUUID(),
        kind: 'miss',
        status: 'open',
        role: 'architect',
        sourceTask: meta.id,
        evidence: { taskId: meta.id, commit: sha, subject, files },
        createdAt: nowIso(),
        resolution: null,
      };
      writeGoal(root, doc);
      goals.push(doc);
      opened.push(doc);
      console.log(`evolve: кандидат miss ${doc.id} задача ${meta.id} коммит ${sha.slice(0, 7)}`);
    }
  }
  const rows = readOutcomes(root);
  if (rows.length < minOutcomes) {
    console.log(`evolve: исходов ${rows.length} из ${minOutcomes}, веса не меняются. Не хватает ${minOutcomes - rows.length}.`);
    return { opened, calibrated: false };
  }
  return { opened, ...calibrate(root, rows) };
}

function calibrate(root, rows) {
  const rate = rates(rows);
  if (!monotonic(rate)) {
    const doc = {
      id: crypto.randomUUID(),
      kind: 'strength-rule',
      status: 'open',
      role: 'architect',
      sourceTask: null,
      evidence: { rates: rate, note: 'доля промахов не растёт от strong к weak' },
      createdAt: nowIso(),
      resolution: null,
    };
    writeGoal(root, doc);
    console.log(`evolve: цель strength-rule ${doc.id}. Принимает architect. Веса не подменены.`);
    return { calibrated: false, strengthRule: doc.id };
  }
  const file = path.join(root, 'armory_spec', 'signals.json');
  const current = isFile(file) ? readJson(file, {}) : {};
  const weights = { ...(current.weights || {}) };
  weights.probe_changed = Number(((weights.probe_changed || 1) + rows.length * 0.001).toFixed(3));
  writeJson(file, { ...current, vocabulary: current.vocabulary || [], weights });
  console.log(`evolve: веса пересчитаны, исходов ${rows.length}`);
  return { calibrated: true };
}

/**
 * Подтвердить кандидата или отклонить навсегда.
 * Повторный reject уже закрытой цели ничего не пишет.
 *
 * @param {{ _: string[], reject?: string | boolean, note?: string | boolean, strength?: string | boolean }} args
 */
export function cmdFix(args) {
  const root = resolveArmoryRoot(args.root || process.cwd(), args.dir);
  const rejectId = args.reject && args.reject !== true ? String(args.reject) : '';
  const id = rejectId || String(args._[0] || '');
  if (!id) {
    console.error('fix: укажи uuid кандидата или --reject <uuid>');
    process.exit(2);
  }
  const file = path.join(root, 'armory_spec', 'process', `${id}.json`);
  const doc = readJson(file, null);
  if (!doc || doc.kind !== 'miss') {
    console.error(`fix: цель miss ${id} не найдена`);
    process.exit(2);
  }
  if (doc.resolution?.resolution === 'rejected') return;
  if (rejectId) {
    doc.status = 'done';
    doc.resolution = { resolution: 'rejected', at: nowIso() };
    writeGoal(root, doc);
    return;
  }
  if (doc.resolution?.resolution === 'accepted') return;
  doc.status = 'done';
  doc.resolution = { resolution: 'accepted', at: nowIso(), note: args.note && args.note !== true ? String(args.note) : '' };
  writeGoal(root, doc);
  appendJsonl(armoryPaths(root).outcomesFile, {
    at: nowIso(),
    taskId: doc.evidence?.taskId || null,
    outcome: 'miss',
    commit: doc.evidence?.commit || null,
    strength: args.strength && args.strength !== true ? String(args.strength) : 'weak',
  });
  console.log(`fix: ${id} подтверждён, исход дописан`);
  cmdEvolve({ root });
}
