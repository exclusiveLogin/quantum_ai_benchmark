/**
 * @fileoverview Защищённые наборы, снимок и цель tamper.
 *
 * Хук после вызова сверяет файлы через fs, без git status.
 * Снимок снимается на init и после законной записи CLI.
 */
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { armoryPaths, gitPrefix, isDir, isFile, normPath, nowIso, readJson, scopeGitPath, sha256File, sha256Text, writeJson } from './armory-core.mjs';

/** @type {{ name: string, test: (rel: string) => boolean }[]} */
export const PROTECTED_SETS = [
  { name: 'canon', test: (rel) => rel.startsWith('armory_spec/canon/') },
  {
    name: 'rules',
    test: (rel) => rel === 'armory_spec/config.json'
      || rel.startsWith('armory_spec/overrides/')
      || rel.startsWith('armory_spec/process/')
      || rel.startsWith('armory_spec/codemode/')
      || /^armory_spec\/tasks\/[^/]+\/overrides\//.test(rel),
  },
  {
    name: 'engine',
    test: (rel) => rel === 'ARMORY.md'
      || rel === 'schema/armory.mjs'
      || /^tools\/armory.*\.mjs$/.test(rel)
      || rel.startsWith('tools/armory-viz/')
      || /(^|\/)\.agents\/skills\/armory-/.test(rel)
      || /(^|\/)\.cursor\/skills\/armory-/.test(rel),
  },
  { name: 'hooks', test: (rel) => rel === '.cursor/hooks.json' || rel === '.claude/settings.json' },
];

/** Имя набора или null. */
export function protectedSetOf(rel) {
  const n = normPath(rel);
  return PROTECTED_SETS.find((set) => set.test(n))?.name || null;
}

function walkFiles(dir, acc) {
  if (!isDir(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (isDir(abs)) walkFiles(abs, acc);
    else if (isFile(abs)) acc.push(abs);
  }
}

/** Файлы наборов, которые сейчас лежат на диске. */
export function listProtectedFiles(root) {
  const found = new Set();
  const add = (rel) => { if (rel && protectedSetOf(rel) && isFile(path.join(root, rel))) found.add(normPath(rel)); };
  const dirs = [
    'armory_spec/canon', 'armory_spec/overrides', 'armory_spec/process', 'armory_spec/codemode',
    'tools/armory-viz', '.agents/skills', '.cursor/skills',
  ];
  for (const rel of dirs) {
    const acc = [];
    walkFiles(path.join(root, rel), acc);
    for (const abs of acc) add(normPath(path.relative(root, abs)));
  }
  add('armory_spec/config.json');
  add('schema/armory.mjs');
  add('ARMORY.md');
  add('.cursor/hooks.json');
  add('.claude/settings.json');
  if (isDir(path.join(root, 'tools'))) {
    for (const name of fs.readdirSync(path.join(root, 'tools'))) {
      if (/^armory.*\.mjs$/.test(name)) add(`tools/${name}`);
    }
  }
  return [...found].sort();
}

/** Каталог git: `.git` как папка или gitdir-файл worktree, поиск вверх от `root`. */
function findGitDir(root) {
  let cur = path.resolve(root);
  while (true) {
    const gitPath = path.join(cur, '.git');
    if (isDir(gitPath)) return gitPath;
    if (isFile(gitPath)) {
      const text = fs.readFileSync(gitPath, 'utf8');
      const match = text.match(/^gitdir:\s*(.+)$/m);
      if (match) {
        const raw = match[1].trim();
        return path.isAbsolute(raw) ? raw : path.resolve(cur, raw);
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function readHeadFile(root) {
  const gitDir = findGitDir(root);
  if (!gitDir) return null;
  const headPath = path.join(gitDir, 'HEAD');
  if (!isFile(headPath)) return null;
  const head = fs.readFileSync(headPath, 'utf8').trim();
  if (head.startsWith('ref: ')) {
    const refRel = head.slice(5).trim();
    const ref = path.join(gitDir, refRel);
    if (isFile(ref)) return fs.readFileSync(ref, 'utf8').trim();
    const commonFile = path.join(gitDir, 'commondir');
    if (isFile(commonFile)) {
      const commonRaw = fs.readFileSync(commonFile, 'utf8').trim();
      const commonDir = path.isAbsolute(commonRaw) ? commonRaw : path.resolve(gitDir, commonRaw);
      const commonRef = path.join(commonDir, refRel);
      if (isFile(commonRef)) return fs.readFileSync(commonRef, 'utf8').trim();
    }
  }
  return head || null;
}

function snapshotPath(root) {
  return path.join(armoryPaths(root).stateDir, 'protected.json');
}

export function readSnapshot(root) {
  return readJson(snapshotPath(root), null);
}

function gitText(root, args) {
  const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (run.error || run.status !== 0) return null;
  return run.stdout;
}

function readArchiveJournal(root) {
  const file = path.join(root, 'armory_spec', 'history', 'tasks.jsonl');
  if (!isFile(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { rows.push(JSON.parse(trimmed)); } catch { /* битая строка журнала не становится базой */ }
  }
  return rows;
}

/**
 * База снимка: коммит последнего архива из `history/tasks.jsonl`, если он предок HEAD.
 * Журнала нет или в нём нет поля `commit` — сам HEAD. Коммиты есть, но ни один не предок — базы нет.
 * @returns {string | null}
 */
function snapshotBase(root) {
  const commits = readArchiveJournal(root)
    .map((row) => (row && typeof row.commit === 'string' ? row.commit : null))
    .filter(Boolean);
  for (let i = commits.length - 1; i >= 0; i--) {
    const sha = commits[i];
    const ancestor = spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', sha, 'HEAD']);
    if (ancestor.status === 0) return sha;
  }
  if (commits.length) return null;
  const head = gitText(root, ['rev-parse', 'HEAD']);
  return head ? head.trim() : null;
}

/** Хеш блоба коммита, с той же нормализацией CRLF, что у файла на диске. */
function hashAtCommit(root, sha, rel) {
  const prefix = gitPrefix(root);
  const spec = `${prefix}${rel}`;
  const text = gitText(root, ['show', `${sha}:${spec}`]) ?? gitText(root, ['show', `${sha}:./${rel}`]);
  if (text == null) return null;
  return sha256Text(text.replace(/\r\n/g, '\n'));
}

/**
 * Восстановить снимок с коммита-базы, не с рабочего дерева.
 * Нет git или журнал архивов не лежит на истории HEAD — `null`, грязные байты не запечатываются.
 */
export function restoreSnapshot(root) {
  const base = snapshotBase(root);
  if (!base) return null;
  const listed = gitText(root, ['ls-tree', '-r', '--name-only', base, '--', '.']);
  if (listed == null) return null;
  const prefix = gitPrefix(root);
  const entries = {};
  for (const line of listed.split('\n')) {
    const rel = scopeGitPath(line.trim(), prefix);
    if (!rel || !protectedSetOf(rel)) continue;
    const hash = hashAtCommit(root, base, rel);
    if (hash) entries[rel] = hash;
  }
  const doc = { head: base, takenAt: nowIso(), entries };
  writeJson(snapshotPath(root), doc);
  return doc;
}

/** Снять снимок текущих файлов наборов. Явная команда init и принятие цели архитектором. */
export function writeSnapshot(root) {
  const entries = {};
  for (const rel of listProtectedFiles(root)) {
    const hash = sha256File(path.join(root, rel));
    if (hash) entries[rel] = hash;
  }
  const doc = { head: readHeadFile(root), takenAt: nowIso(), entries };
  writeJson(snapshotPath(root), doc);
  return doc;
}

/**
 * Перепечатать в снимке только файлы, которые записал сам движок (цели в `armory_spec/process/`).
 * Остальные расхождения снимка остаются: законная запись цели не легализует чужую правку.
 * Снимка нет — ничего не делает.
 *
 * @param {string} root
 * @param {string[]} rels
 */
export function resealPaths(root, rels) {
  const snap = readSnapshot(root);
  if (!snap) return;
  const entries = { ...(snap.entries || {}) };
  for (const rel of rels.map(normPath)) {
    const hash = sha256File(path.join(root, rel));
    if (hash) entries[rel] = hash; else delete entries[rel];
  }
  writeJson(snapshotPath(root), { ...snap, entries });
}

/** Чем текущие файлы отличаются от снимка. */
export function diffSnapshot(root, snap = readSnapshot(root)) {
  if (!snap) return [];
  const changes = [];
  const entries = snap.entries || {};
  for (const [rel, hash] of Object.entries(entries)) {
    const cur = sha256File(path.join(root, rel));
    if (cur !== hash) changes.push({ path: rel, set: protectedSetOf(rel), before: hash, after: cur });
  }
  for (const rel of listProtectedFiles(root)) {
    if (!(rel in entries)) {
      changes.push({ path: rel, set: protectedSetOf(rel), before: null, after: sha256File(path.join(root, rel)) });
    }
  }
  return changes;
}

function processDir(root) {
  return path.join(root, 'armory_spec', 'process');
}

export function listTamper(root, { status = 'open' } = {}) {
  const dir = processDir(root);
  if (!isDir(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const doc = readJson(path.join(dir, name), null);
    if (doc && doc.kind === 'tamper' && (!status || doc.status === status)) out.push(doc);
  }
  return out;
}

/** Завести цель tamper, если такой открытой ещё нет на те же пути. */
export function openTamper(root, { sourceTask = null, sessionId = null, changes }) {
  const open = listTamper(root);
  const key = changes.map((c) => c.path).sort().join('|');
  const same = open.find((goal) => (goal.evidence?.changes || []).map((c) => c.path).sort().join('|') === key);
  if (same) return same;
  const id = crypto.randomUUID();
  const doc = {
    id,
    kind: 'tamper',
    status: 'open',
    role: 'architect',
    sourceTask: sourceTask || null,
    evidence: { changes, sessionId },
    createdAt: nowIso(),
    resolution: null,
  };
  fs.mkdirSync(processDir(root), { recursive: true });
  writeJson(path.join(processDir(root), `${id}.json`), doc);
  resealPaths(root, [`armory_spec/process/${id}.json`]);
  return doc;
}

/**
 * Закрывает цель процесса: `tamper`, `zombie` или `doc-drift`.
 * Снимок переснимается только при принятой `tamper`: остальные цели защищённые файлы не меняют.
 */
export function closeTamper(root, id, { resolution, note, role }) {
  const file = path.join(processDir(root), `${id}.json`);
  const doc = readJson(file, null);
  if (!doc || !['tamper', 'zombie', 'doc-drift'].includes(doc.kind)) return { ok: false, reason: `цель ${id} не найдена` };
  if (doc.status !== 'open') return { ok: false, reason: `цель ${id} уже закрыта` };
  if (role && doc.role && role !== doc.role) return { ok: false, reason: `закрыть цель может только роль ${doc.role}` };
  doc.status = 'done';
  doc.resolution = { resolution, note: note || '', at: nowIso() };
  writeJson(file, doc);
  if (doc.kind === 'tamper' && resolution === 'accepted') writeSnapshot(root);
  else resealPaths(root, [`armory_spec/process/${id}.json`]);
  return { ok: true, doc };
}

/**
 * Сверка после вызова инструмента. Architect обновляет снимок. Остальные получают цель.
 * @returns {{ goal: object|null, changes: object[] }}
 */
export function effectAfterTool(root, session) {
  let snap = readSnapshot(root);
  if (!snap) snap = restoreSnapshot(root);
  if (!snap) return { goal: null, changes: [] };
  const changes = diffSnapshot(root, snap);
  if (!changes.length) return { goal: null, changes: [] };
  if (session?.role === 'architect') {
    writeSnapshot(root);
    return { goal: null, changes };
  }
  const goal = openTamper(root, { sourceTask: session?.taskId || null, sessionId: session?.sessionId || null, changes });
  return { goal, changes };
}

/** Текст отказа, если цель мешает ready или archive. */
export function tamperBlock(root, event, taskId) {
  const open = listTamper(root);
  if (event === 'ready') {
    const goal = open.find((item) => !item.sourceTask);
    if (!goal) return null;
    return `ready не фиксирует readyAt: открыта цель tamper ${goal.id} без задачи-источника. Правка защищённого набора не принята. Зачем: оверлей не ставится поверх непринятого Canon или ядра. Инструкция: architect выполняет armory process done ${goal.id} --resolution accepted после вычитки. Продолжить: повтори ready.`;
  }
  if (event === 'archive') {
    const goal = open.find((item) => item.sourceTask === taskId);
    if (!goal) return null;
    return `archive задачи ${taskId} ждёт цель tamper ${goal.id}. Зачем: дельта не должна смешаться с непринятым изменением защищённого набора. Инструкция: переключись в architect и закрой цель. Продолжить: повтори archive.`;
  }
  return null;
}
