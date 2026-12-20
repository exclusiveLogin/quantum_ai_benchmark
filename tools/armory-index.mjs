/**
 * @fileoverview Инкрементальный индекс Armory: отпечаток дерева, дельта A/M/D/R, локальный кеш.
 *
 * Индекс живёт в `.armory/cache/index/` и не коммитится. Хуки его не пересчитывают.
 * Команды решений (`archive`) берут дельту от `indexedAt` и хешируют только её.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { armoryPaths, gitPrefix, isInsideChildArmoryScope, listChildArmoryScopes, normPath, nowIso, readFeature, sha256File, stripGitPrefix, writeFeature } from './armory-core.mjs';

const LOCK_MS = 60_000;

/**
 * Запуск git в корне репозитория. Нет git или это не репозиторий — `ok: false`.
 * @param {string} root
 * @param {string[]} args
 */
function git(root, args) {
  const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (run.error || run.status !== 0) return { ok: false, stdout: run.stdout || '', stderr: run.stderr || '' };
  return { ok: true, stdout: run.stdout || '' };
}

/** Репозиторий с хотя бы одним коммитом. */
export function hasGitHead(root) {
  return git(root, ['rev-parse', '--verify', 'HEAD']).ok;
}

/**
 * Отпечаток: HEAD и тройки (путь, size, mtimeNs) грязных и неотслеживаемых файлов.
 * Повторная правка уже изменённого файла меняет mtime и поэтому попадает в дельту.
 * @param {string} root
 * @returns {{ ok: boolean, fingerprint: string|null, head: string|null, triples: Array<{path: string, size: number, mtimeNs: string}> }}
 */
export function fingerprintState(root) {
  const head = git(root, ['rev-parse', 'HEAD']);
  if (!head.ok) return { ok: false, fingerprint: null, head: null, triples: [] };
  const triples = dirtyTriples(root);
  const body = `${head.stdout.trim()}\n${triples.map((t) => `${t.path}\t${t.size}\t${t.mtimeNs}`).join('\n')}`;
  const fingerprint = crypto.createHash('sha256').update(body).digest('hex');
  return { ok: true, fingerprint, head: head.stdout.trim(), triples };
}

/** Грязные и неотслеживаемые пути, кроме `.armory/` и дочерних скоупов. */
function dirtyTriples(root) {
  const status = git(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', '.']);
  if (!status.ok) return [];
  const prefix = gitPrefix(root);
  const childScopes = listChildArmoryScopes(root);
  const records = parsePorcelain(status.stdout);
  const triples = [];
  for (const rec of records) {
    const rel = stripGitPrefix(rec.path, prefix);
    if (!rel || rel.startsWith('.armory/')) continue;
    if (isInsideChildArmoryScope(root, rel, childScopes)) continue;
    if (rec.status.includes('D')) {
      triples.push({ path: rel, size: -1, mtimeNs: '0' });
      continue;
    }
    const abs = path.join(root, rel);
    let size = -1;
    let mtimeNs = '0';
    try {
      const st = fs.statSync(abs);
      size = st.size;
      mtimeNs = st.mtimeNs !== undefined ? String(st.mtimeNs) : String(st.mtimeMs);
    } catch { /* файл исчез между status и stat */ }
    triples.push({ path: rel, size, mtimeNs });
  }
  triples.sort((a, b) => a.path.localeCompare(b.path));
  return triples;
}

/**
 * Разбор `git status -z`. Переименование: `R  old\\0new\\0`.
 * @param {string} raw
 */
function parsePorcelain(raw) {
  const parts = String(raw).split('\0').filter((p) => p.length > 0);
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const status = rec.slice(0, 2);
    const first = rec.slice(3).replace(/\\/g, '/');
    if (status.includes('R') || status.includes('C')) {
      const next = (parts[i + 1] || '').replace(/\\/g, '/');
      i += 1;
      out.push({ status, from: first, path: next || first });
    } else {
      out.push({ status, path: first });
    }
  }
  return out;
}

function indexFile(root) {
  return path.join(armoryPaths(root).runtime, 'cache', 'index', 'state.json');
}

function lockFile(root) {
  return path.join(armoryPaths(root).runtime, 'cache', 'index.lock');
}

/** Снять замок старше 60 с или с мёртвым pid. */
function acquireLock(root) {
  const file = lockFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    if (age > LOCK_MS) fs.rmSync(file, { force: true });
    else {
      const pid = Number(fs.readFileSync(file, 'utf8').trim());
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (alive && pid !== process.pid) throw new Error('index.lock занят другим процессом');
      fs.rmSync(file, { force: true });
    }
  }
  fs.writeFileSync(file, String(process.pid), 'utf8');
}

function releaseLock(root) {
  fs.rmSync(lockFile(root), { force: true });
}

/** @returns {{ indexedAt: string|null, fingerprint: string|null, triples: object[], edges: object[], owners: Record<string, string|null> }} */
export function readIndex(root) {
  const file = indexFile(root);
  if (!fs.existsSync(file)) return { indexedAt: null, fingerprint: null, triples: [], edges: [], owners: {} };
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { indexedAt: null, fingerprint: null, triples: [], edges: [], owners: {} }; }
}

/** Атомарная запись: временный файл и переименование. */
export function writeIndex(root, state) {
  const file = indexFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `state.${process.pid}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * Дельта от `indexedAt`. Если метка не предок HEAD — полная пересборка (`full: true`).
 * @param {string} root
 */
export function computeDelta(root) {
  const fp = fingerprintState(root);
  if (!fp.ok) return { ok: false, full: true, entries: [], notice: '' };
  const index = readIndex(root);
  if (!index.indexedAt) return { ok: true, full: false, entries: [], head: fp.head, notice: '' };
  const ancestor = git(root, ['merge-base', '--is-ancestor', index.indexedAt, 'HEAD']);
  if (!ancestor.ok) return { ok: true, full: true, entries: [], head: fp.head, notice: 'история не продолжает indexedAt — нужна полная пересборка' };

  const diff = git(root, ['diff', '--relative', '--name-status', '-M', '--find-renames', index.indexedAt, 'HEAD', '--', '.']);
  const entries = [];
  const childScopes = listChildArmoryScopes(root);
  if (diff.ok) {
    for (const line of diff.stdout.split(/\r?\n/).filter(Boolean)) {
      const bits = line.split('\t');
      const code = bits[0] || '';
      if (code.startsWith('R') || code.startsWith('C')) {
        const from = normPath(bits[1]);
        const to = normPath(bits[2]);
        if (isInsideChildArmoryScope(root, to, childScopes) || isInsideChildArmoryScope(root, from, childScopes)) continue;
        entries.push({ type: 'R', from, path: to });
      } else if ('AMD'.includes(code[0])) {
        const rel = normPath(bits[1]);
        if (isInsideChildArmoryScope(root, rel, childScopes)) continue;
        entries.push({ type: code[0], path: rel });
      }
    }
  }
  const prev = new Map((index.triples || []).map((t) => [t.path, t]));
  const now = new Map(fp.triples.map((t) => [t.path, t]));
  for (const [p, t] of now) {
    const was = prev.get(p);
    if (!was || was.size !== t.size || was.mtimeNs !== t.mtimeNs) {
      if (!entries.some((e) => e.path === p)) entries.push({ type: was ? 'M' : 'A', path: p });
    }
  }
  for (const [p] of prev) {
    if (!now.has(p) && !entries.some((e) => e.path === p || e.from === p)) entries.push({ type: 'D', path: p });
  }
  const orphans = entries.filter((e) => e.type === 'A' && !index.owners?.[e.path]).length;
  const notice = orphans ? `N новых файлов без владельца: ${orphans}` : '';
  return { ok: true, full: false, entries, head: fp.head, notice };
}

/**
 * Обновить локальный индекс, если отпечаток изменился.
 * Первое наблюдение ставит `indexedAt = HEAD` и не объявляет весь репозиторий дельтой.
 * @param {string} root
 */
export function refreshIndex(root) {
  if (!hasGitHead(root)) return { changed: false, notice: '' };
  acquireLock(root);
  try {
    const fp = fingerprintState(root);
    const index = readIndex(root);
    if (index.fingerprint === fp.fingerprint) return { changed: false, notice: '' };
    const delta = computeDelta(root);
    const owners = { ...(index.owners || {}) };
    const edges = [...(index.edges || [])];
    if (!delta.full) applyEntries(root, owners, edges, delta.entries);
    const next = {
      indexedAt: index.indexedAt || fp.head,
      fingerprint: fp.fingerprint,
      triples: fp.triples,
      owners,
      edges,
      updatedAt: nowIso(),
    };
    writeIndex(root, next);
    return { changed: true, notice: delta.notice || '', full: delta.full };
  } finally {
    releaseLock(root);
  }
}

/**
 * Перенос рёбер и владельцев по типам A/M/D/R.
 * @param {string} root
 * @param {Record<string, string|null>} owners
 * @param {Array<{from: string, to: string, kind: string}>} edges
 * @param {Array<{type: string, path: string, from?: string}>} entries
 */
function applyEntries(root, owners, edges, entries) {
  for (const entry of entries) {
    if (entry.type === 'A') {
      if (!(entry.path in owners)) owners[entry.path] = null;
    } else if (entry.type === 'D') {
      delete owners[entry.path];
      for (let i = edges.length - 1; i >= 0; i -= 1) {
        if (edges[i].from === entry.path || edges[i].to === entry.path) edges.splice(i, 1);
      }
    } else if (entry.type === 'R' && entry.from) {
      if (entry.from in owners) {
        owners[entry.path] = owners[entry.from];
        delete owners[entry.from];
      }
      for (const edge of edges) {
        if (edge.from === entry.from) edge.from = entry.path;
        if (edge.to === entry.from) edge.to = entry.path;
      }
      moveFeatureRefs(root, entry.from, entry.path);
    }
  }
}

/** Переименовать `codeRefs` фич со старого пути на новый. */
function moveFeatureRefs(root, from, to) {
  let names = [];
  try { names = fs.readdirSync(armoryPaths(root).featuresDir); } catch { return; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const feat = readFeature(root, name.replace(/\.json$/, ''));
    if (!feat) continue;
    let changed = false;
    const codeRefs = (feat.codeRefs || []).map((cr) => {
      if (normPath(cr.file) !== from) return cr;
      changed = true;
      return { ...cr, file: to };
    });
    if (changed) writeFeature(root, { ...feat, codeRefs });
  }
}

/**
 * Зафиксировать индекс на текущем HEAD после архива.
 * @param {string} root
 */
export function markIndexedAtHead(root) {
  const fp = fingerprintState(root);
  if (!fp.ok) return;
  const index = readIndex(root);
  writeIndex(root, { ...index, indexedAt: fp.head, fingerprint: fp.fingerprint, triples: fp.triples, updatedAt: nowIso() });
}

/**
 * Привязать файлы дельты к фиче задачи: `codeRefs` + владелец в индексе.
 * @param {string} root
 * @param {string} featureId
 * @param {string[]} paths
 */
export function attachDeltaToFeature(root, featureId, paths) {
  const feat = readFeature(root, featureId);
  if (!feat) return null;
  const have = new Set((feat.codeRefs || []).map((cr) => normPath(cr.file)));
  const codeRefs = [...(feat.codeRefs || [])];
  for (const rel of paths) {
    const file = normPath(rel);
    if (have.has(file)) continue;
    const hash = sha256File(path.join(root, file));
    if (!hash) continue;
    codeRefs.push({ file, anchorId: null, symbol: null, fileHash: hash });
    have.add(file);
  }
  const saved = writeFeature(root, { ...feat, codeRefs });
  const index = readIndex(root);
  const owners = { ...(index.owners || {}) };
  for (const rel of paths) owners[normPath(rel)] = featureId;
  writeIndex(root, { ...index, owners });
  return saved;
}
