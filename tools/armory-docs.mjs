/**
 * @fileoverview Граф документов и кандидаты мёртвого кода.
 *
 * Цели `doc-drift` и `zombie` лежат в `armory_spec/process/` и архив не держат:
 * `listTamper` смотрит только `kind: tamper`. Удаление файла сюда не входит.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  hasArmoryOverlay,
  isDir,
  isFile,
  listFeatures,
  matchScope,
  normPath,
  nowIso,
  readArmoryConfig,
  readCanon,
  readJson,
  writeJson,
} from './armory-core.mjs';
import { resealPaths } from './armory-protect.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.armory', 'build', 'coverage']);

function walk(root) {
  const out = [];
  const step = (dir, rel) => {
    if (!isDir(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = path.join(dir, name);
      const next = rel ? `${rel}/${name}` : name;
      let st;
      try { st = fs.statSync(abs); } catch { continue; }
      if (st.isDirectory()) {
        // Вложенный скоуп принадлежит своему Armory, родитель его документы не читает.
        if (next && hasArmoryOverlay(abs)) continue;
        step(abs, next);
      } else out.push(normPath(next));
    }
  };
  step(root, '');
  return out;
}

function docGlobs(root) {
  const cfg = readArmoryConfig(root);
  return {
    include: cfg.docs?.include?.length ? cfg.docs.include : ['doc/**/*.md'],
    exclude: cfg.docs?.exclude || ['doc/archive/**'],
  };
}

/** @param {string} text */
export function readFrontmatter(text) {
  if (!String(text).startsWith('---')) return {};
  const end = text.indexOf('\n---', 3);
  if (end < 0) return {};
  const out = {};
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (!match) continue;
    const raw = match[2].trim();
    if (raw.startsWith('[')) {
      out[match[1]] = raw.replace(/[\[\]]/g, '').split(',').map((part) => part.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    }
  }
  return out;
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = a[i - 1] === b[j - 1] ? prev : Math.min(prev, row[j], row[j - 1]) + 1;
      prev = row[j];
      row[j] = cur;
    }
  }
  return row[b.length];
}

function nearest(word, known) {
  let best = known[0] || '';
  let score = Infinity;
  for (const item of known) {
    const gap = distance(String(word), String(item));
    if (gap < score) {
      score = gap;
      best = item;
    }
  }
  return best;
}

/**
 * Документы из `docs.include` и рёбра frontmatter.
 * Битая ссылка попадает в `errors`, документ без frontmatter остаётся узлом без рёбер.
 *
 * @param {string} root
 */
export function scanDocs(root) {
  const globs = docGlobs(root);
  const files = walk(root).filter((rel) => globs.include.some((pat) => matchScope(rel, [pat]))
    && !globs.exclude.some((pat) => matchScope(rel, [pat])));
  const features = listFeatures(root).map((feat) => feat.id);
  const canon = readCanon(root).rules.map((rule) => rule.id);
  const known = [...features, ...canon, ...files];
  const nodes = [];
  const edges = [];
  const errors = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const fm = readFrontmatter(text);
    nodes.push({ id: `DOC:${rel}`, path: rel, edges: 0 });
    for (const kind of ['specifies', 'affects', 'supersedes']) {
      for (const target of fm[kind] || []) {
        const ref = kind === 'specifies' ? target : normPath(target);
        if (!known.includes(ref) && !known.includes(target)) {
          errors.push({ path: rel, kind, target, nearest: nearest(target, known) });
          continue;
        }
        edges.push({ from: `DOC:${rel}`, kind, to: kind === 'specifies' ? target : `DOC:${normPath(target)}` });
      }
    }
    nodes[nodes.length - 1].edges = edges.filter((edge) => edge.from === `DOC:${rel}`).length;
  }
  return { nodes, edges, errors };
}

/** Пишет `armory_spec/graph/docs.json`, чтобы досье видело документы. */
export function writeDocGraph(root, scan = scanDocs(root)) {
  const file = path.join(root, 'armory_spec', 'graph', 'docs.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { updatedAt: nowIso(), nodes: scan.nodes, edges: scan.edges });
  return file;
}

/**
 * Код фичи новее документа, который её описывает.
 *
 * @param {string} root
 * @param {string[]} featureIds
 */
export function docDrift(root, featureIds = []) {
  const scan = scanDocs(root);
  const features = listFeatures(root).filter((feat) => !featureIds.length || featureIds.includes(feat.id));
  const lines = [];
  for (const edge of scan.edges) {
    if (edge.kind !== 'specifies') continue;
    const feat = features.find((item) => item.id === edge.to);
    if (!feat) continue;
    const docPath = edge.from.slice(4);
    const docTime = fs.statSync(path.join(root, docPath)).mtimeMs;
    const newer = (feat.codeRefs || []).filter((ref) => {
      const abs = path.join(root, ref.file);
      return isFile(abs) && fs.statSync(abs).mtimeMs > docTime + 5;
    });
    if (newer.length) lines.push(`${docPath} specifies ${feat.id}, код новее: ${newer.map((ref) => ref.file).join(', ')}`);
  }
  return lines;
}

function openGoal(root, kind, evidence) {
  const dir = path.join(root, 'armory_spec', 'process');
  fs.mkdirSync(dir, { recursive: true });
  const key = JSON.stringify(evidence);
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const doc = readJson(path.join(dir, name), null);
    if (doc && doc.kind === kind && doc.status === 'open' && JSON.stringify(doc.evidence) === key) return doc;
  }
  const id = crypto.randomUUID();
  const doc = {
    id,
    kind,
    status: 'open',
    role: 'architect',
    sourceTask: evidence.taskId || null,
    evidence,
    createdAt: nowIso(),
    resolution: null,
  };
  writeJson(path.join(dir, `${id}.json`), doc);
  resealPaths(root, [`armory_spec/process/${id}.json`]);
  return doc;
}

/** Цель doc-drift. Архив после этого не останавливается. */
export function noteDocDrift(root, taskId, featureIds = []) {
  const lines = docDrift(root, featureIds);
  if (!lines.length) return null;
  return openGoal(root, 'doc-drift', { taskId, lines });
}

function packageEntries(root) {
  const file = path.join(root, 'package.json');
  if (!isFile(file)) return [];
  const pkg = readJson(file, {});
  const found = [];
  const push = (value) => {
    if (typeof value === 'string' && /\.(m?js|cjs)$/.test(value)) found.push(normPath(value.replace(/^\.\//, '')));
  };
  push(pkg.main);
  if (pkg.bin && typeof pkg.bin === 'object') Object.values(pkg.bin).forEach(push);
  if (typeof pkg.bin === 'string') push(pkg.bin);
  const walkExports = (node) => {
    if (typeof node === 'string') push(node);
    else if (node && typeof node === 'object') Object.values(node).forEach(walkExports);
  };
  walkExports(pkg.exports);
  for (const script of Object.values(pkg.scripts || {})) {
    const match = String(script).match(/[\w./-]+\.(?:m?js|cjs)/);
    if (match) push(match[0]);
  }
  return found;
}

function localImports(root, rel) {
  if (!isFile(path.join(root, rel))) return [];
  const text = fs.readFileSync(path.join(root, rel), 'utf8');
  const out = [];
  const re = /(?:import\s+(?:[^'";]*?\s+from\s+)?|require\s*\(\s*)['"](\.[^'"]+)['"]/g;
  let match;
  while ((match = re.exec(text))) {
    const base = normPath(path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1])));
    const hit = [base, `${base}.mjs`, `${base}.js`].find((cand) => isFile(path.join(root, cand)));
    if (hit) out.push(hit);
  }
  return out;
}

function mentionedInDocs(root, rel, docs) {
  return docs.some((doc) => fs.readFileSync(path.join(root, doc), 'utf8').includes(rel));
}

function commitsInWindow(root, rel, days) {
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const result = spawnSync('git', ['rev-list', '--count', `--since=${since}`, 'HEAD', '--', rel], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) return 0;
  return Number(result.stdout.trim()) || 0;
}

/**
 * Кандидаты мёртвого кода. Файл из точек входа не кандидат.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function scanZombies(root) {
  const cfg = readArmoryConfig(root);
  const days = cfg.zombie?.windowDays || 180;
  const files = walk(root).filter((rel) => /\.(m?js|cjs)$/.test(rel) && !rel.startsWith('armory_spec/') && !rel.startsWith('tools/'));
  const probes = walk(root).filter((rel) => /(^|\/)probes\//.test(rel) && /\.(m?js|cjs)$/.test(rel));
  const baselineProbes = (readJson(path.join(root, 'armory_spec', 'baseline', 'index.json'), { criteria: [] }).criteria || [])
    .map((c) => c.probeRef).filter(Boolean);
  probes.push(...baselineProbes);
  const extra = (cfg.entryPoints || []).flatMap((pat) => files.filter((rel) => matchScope(rel, [pat])));
  const entries = new Set([...packageEntries(root), ...probes, ...extra].map(normPath));
  const incoming = new Map();
  const reachable = new Set(entries);
  const queue = [...entries];
  while (queue.length) {
    const rel = queue.pop();
    for (const next of localImports(root, rel)) {
      incoming.set(next, (incoming.get(next) || 0) + 1);
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  const useReach = entries.size > 0;
  const docs = scanDocs(root).nodes.map((node) => node.path);
  const found = [];
  for (const rel of files) {
    if (entries.has(rel)) continue;
    if ((incoming.get(rel) || 0) > 0) continue;
    if (useReach && reachable.has(rel)) continue;
    if (mentionedInDocs(root, rel, docs)) continue;
    if (commitsInWindow(root, rel, days) > 0) continue;
    found.push(rel);
  }
  return found;
}

/** Открывает цели zombie. Ничего не удаляет. */
export function noteZombies(root) {
  const goals = [];
  for (const rel of scanZombies(root)) {
    goals.push(openGoal(root, 'zombie', { path: rel }));
  }
  return goals;
}
