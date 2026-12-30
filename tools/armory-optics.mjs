/**
 * @fileoverview Оптика итерации 4: досье участка, словарь сигналов, кеш вердикта фичи, лестница.
 *
 * Кеш лежит только в `.armory/cache/verdicts.jsonl`. CI и `ARMORY_CACHE=cold` его не читают.
 * Черновик inferred в ключ не входит: только принятые `depends_on`.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  armoryPaths,
  isFile,
  listFeatures,
  matchScope,
  normPath,
  nowIso,
  readActiveEdges,
  readArmoryConfig,
  readCanon,
  readFeature,
  readJson,
  sha256File,
} from './armory-core.mjs';
import { annotateCriterion } from './armory-honesty.mjs';
import { scanDocs } from './armory-docs.mjs';

const BASE_SIGNALS = ['drift', 'api', 'data', 'ui', 'perf', 'security', 'config'];
const LEVELS = ['L0', 'L1', 'L2', 'L3'];

/** @param {string} root */
export function signalBook(root) {
  const file = path.join(root, 'armory_spec', 'signals.json');
  const extra = isFile(file) ? readJson(file, {}) : {};
  const vocabulary = [...BASE_SIGNALS, ...((extra.vocabulary || []).filter((word) => typeof word === 'string'))];
  const weights = extra.weights && typeof extra.weights === 'object' ? extra.weights : {};
  return { vocabulary: [...new Set(vocabulary)], weights };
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

/**
 * Слово не из словаря. Ближайшее — подсказка, не подстановка.
 *
 * @param {string} root
 * @param {string[]} words
 * @returns {null | { blocked: string, why: string, purpose: string, instruction: string, resume: string }}
 */
export function unknownSignal(root, words = []) {
  const book = signalBook(root);
  for (const word of words) {
    if (!word || book.vocabulary.includes(word)) continue;
    let nearest = book.vocabulary[0];
    let best = Infinity;
    for (const known of book.vocabulary) {
      const score = distance(word, known);
      if (score < best) {
        best = score;
        nearest = known;
      }
    }
    return {
      blocked: 'сигнал не принят',
      why: `«${word}» нет в словаре сигналов. Ближайшее: ${nearest}`,
      purpose: 'опечатка молча выключила бы сигнал',
      instruction: `замени на ${nearest} или добавь слово в armory_spec/signals.json (vocabulary) от владельца`,
      resume: 'повтори команду с словом из словаря',
    };
  }
  return null;
}

/** @param {string} root */
export function assertFeatureSignals(root) {
  for (const feat of listFeatures(root)) {
    const bad = unknownSignal(root, feat.signals || []);
    if (bad) return bad;
  }
  return null;
}

function fileHash(root, rel) {
  const abs = path.join(root, rel);
  return isFile(abs) ? sha256File(abs) : 'missing';
}

function localImports(root, rel, seen = new Set()) {
  const key = normPath(rel);
  if (seen.has(key) || !isFile(path.join(root, key))) return [];
  seen.add(key);
  const text = fs.readFileSync(path.join(root, key), 'utf8');
  const out = [];
  const re = /(?:import\s+(?:[^'";]*?\s+from\s+)?|require\s*\(\s*)['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(text))) {
    const base = normPath(path.posix.normalize(path.posix.join(path.posix.dirname(key), m[1])));
    const hit = [base, `${base}.mjs`, `${base}.js`].find((cand) => isFile(path.join(root, cand)));
    if (hit) out.push(hit, ...localImports(root, hit, seen));
  }
  return out;
}

function depsOf(root, featureId) {
  const feat = readFeature(root, featureId);
  const ids = new Set(feat?.dependsOn || []);
  for (const edge of readActiveEdges(root).edges || []) {
    if (edge.kind === 'depends_on' && edge.from === featureId) ids.add(edge.to);
  }
  return [...ids];
}

/**
 * Ключ фичи. Сосед по depends_on входит рекурсивно, даже если его файлы не трогали.
 *
 * @param {string} root
 * @param {string} featureId
 * @param {Set<string>} [seen]
 */
export function featureKey(root, featureId, seen = new Set()) {
  if (seen.has(featureId)) return `cycle:${featureId}`;
  seen.add(featureId);
  const feat = readFeature(root, featureId);
  if (!feat) return `missing:${featureId}`;
  const p = armoryPaths(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const dods = (baseline.criteria || []).filter((c) => c.featureId === featureId || (feat.dodIds || []).includes(c.id));
  const parts = [`node:${process.version}`];
  const lock = ['package-lock.json', 'npm-shrinkwrap.json'].find((rel) => isFile(path.join(root, rel)));
  parts.push(`lock:${lock ? sha256File(path.join(root, lock)) : 'none'}`);
  const optics = path.join(root, 'armory_spec', 'overrides', 'traversal.md');
  parts.push(`optics:${isFile(optics) ? sha256File(optics) : 'default'}`);
  for (const ref of feat.codeRefs || []) parts.push(`code:${normPath(ref.file)}:${fileHash(root, ref.file)}`);
  for (const dod of dods) {
    parts.push(`dod:${dod.id}:${dod.statement || ''}`);
    for (const scope of dod.scope || []) {
      if (!String(scope).includes('*')) parts.push(`scope:${normPath(scope)}:${fileHash(root, scope)}`);
    }
    if (dod.probeRef) {
      const launch = `node ${normPath(dod.probeRef)}`;
      parts.push(`card:${dod.id}:${launch}`);
      parts.push(`probe:${normPath(dod.probeRef)}:${fileHash(root, dod.probeRef)}`);
      for (const imp of localImports(root, dod.probeRef)) parts.push(`imp:${imp}:${fileHash(root, imp)}`);
    }
  }
  for (const dep of depsOf(root, featureId).sort()) parts.push(`dep:${dep}:${featureKey(root, dep, seen)}`);
  return createHash('sha256').update(parts.sort().join('\n')).digest('hex');
}

function cacheCold() {
  return Boolean(process.env.CI) || process.env.ARMORY_CACHE === 'cold';
}

function verdictFile(root) {
  return path.join(root, '.armory', 'cache', 'verdicts.jsonl');
}

/** @param {string} root */
export function readVerdicts(root) {
  if (cacheCold() || !isFile(verdictFile(root))) return [];
  return fs.readFileSync(verdictFile(root), 'utf8').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

/**
 * @param {string} root
 * @param {string} featureId
 * @param {string} key
 * @param {string} [probe]
 */
export function lookupVerdict(root, featureId, key, probe = '') {
  if (cacheCold()) return null;
  const wantProbe = probe ? normPath(probe) : '';
  const rows = readVerdicts(root).filter(
    (row) => row.featureId === featureId && row.key === key && (!wantProbe || normPath(row.probe || '') === wantProbe),
  );
  return rows.length ? rows[rows.length - 1] : null;
}

/**
 * @param {string} root
 * @param {{ featureId: string, key: string, passed: boolean, probe: string, exitCode: number }} row
 */
export function recordVerdict(root, row) {
  if (cacheCold()) return;
  const file = verdictFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ...row, at: nowIso() })}\n`, 'utf8');
}

/** Какая фича держит эту пробу. */
export function featureForProbe(root, probeRef) {
  const p = armoryPaths(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const dod = (baseline.criteria || []).find((c) => c.probeRef && normPath(c.probeRef) === normPath(probeRef));
  if (!dod) return null;
  return readFeature(root, dod.featureId) ? dod.featureId : null;
}

/**
 * Кеш сказал PASS, прогон сказал FAIL — дыра разметки, не зелёная приёмка.
 *
 * @param {string} root
 * @param {string} featureId
 * @param {string} probe
 */
export function noteCacheMiss(root, featureId, probe) {
  const p = armoryPaths(root);
  fs.mkdirSync(p.draftsDir, { recursive: true });
  const file = path.join(p.draftsDir, 'cache-gap.jsonl');
  fs.appendFileSync(file, `${JSON.stringify({ at: nowIso(), featureId, probe, kind: 'depends_on-or-scope' })}\n`, 'utf8');
}

function leafState(dod, cached) {
  if (cached) return 'из кеша';
  if (dod.kind === 'verbal' || (!dod.probeRef && dod.coverage === 'manual')) {
    return dod.verified ? 'verbal не вычитан' : 'verbal не вычитан';
  }
  if (dod.verified) return 'зелёный';
  if (dod.failed) return 'красный';
  return 'не проверен';
}

/**
 * Досье файлов. Ближнее целиком, дальнее сворачивается по бюджету.
 *
 * @param {string} root
 * @param {{ files?: string[], budget?: number }} input
 */
export function buildDossier(root, input) {
  const budget = input.budget || readArmoryConfig(root).dossier?.budget || 4000;
  const files = (input.files || []).map(normPath);
  const p = armoryPaths(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const canon = readCanon(root);
  const features = listFeatures(root);
  const near = [];
  const far = [];
  for (const file of files) {
    const owners = features.filter((feat) => (feat.codeRefs || []).some((ref) => normPath(ref.file) === file)
      || (feat.dodIds || []).some((id) => (baseline.criteria || []).some((c) => c.id === id && (c.scope || []).some((s) => matchScope(file, [s])))));
    const dods = (baseline.criteria || []).filter((c) => (c.scope || []).some((s) => matchScope(file, [s]))
      || owners.some((feat) => feat.id === c.featureId || (feat.dodIds || []).includes(c.id)));
    if (!owners.length && !dods.length) {
      near.push(`${file}: unknown, не размечен. усыновить: armory adopt decline не нужен, пока не откажется — armory ground --file ${file}`);
      continue;
    }
    for (const dod of dods) {
      const view = annotateCriterion(root, dod, baseline.criteria || []);
      const featureId = owners.find((feat) => feat.id === dod.featureId)?.id || dod.featureId;
      const cached = featureId && lookupVerdict(root, featureId, featureKey(root, featureId));
      near.push(`${file} DoD ${dod.id} (${leafState({ ...dod, kind: view.kind }, Boolean(cached))}) strength=${view.strength} basis=${view.basis} probe=${dod.probeRef || '—'}`);
    }
    for (const feat of owners) far.push(`${feat.id}: ${feat.title}`);
    for (const rule of canon.rules || []) {
      const hit = (rule.scope || []).includes('global') || (rule.scope || []).some((s) => matchScope(file, [s]));
      if (hit) far.push(`${rule.id}: ${rule.title}`);
    }
    for (const edge of scanDocs(root).edges) {
      if (edge.kind !== 'specifies') continue;
      if (!owners.some((feat) => feat.id === edge.to) && !dods.some((dod) => dod.featureId === edge.to || dod.id === edge.to)) continue;
      far.push(`${edge.from} specifies ${edge.to}`);
    }
  }
  const seen = new Set();
  const farUnique = far.filter((line) => (seen.has(line) ? false : seen.add(line)));
  let body = near.join('\n');
  let used = body.length;
  let hidden = 0;
  const kept = [];
  for (const line of farUnique) {
    if (used + line.length + 1 > budget) hidden += 1;
    else {
      kept.push(line);
      used += line.length + 1;
    }
  }
  if (kept.length) body = `${body}${body ? '\n' : ''}${kept.join('\n')}`;
  if (hidden) {
    const hint = files[0] || '.';
    body += `\n… ещё ${hidden} (armory dossier --files ${hint} --budget ${budget * 2})`;
  }
  return { text: body || 'досье пусто', budget, hidden, near, far: farUnique };
}

/**
 * Ступень внимания. Сигналы только поднимают. Профиль задаёт пол.
 * Узел сам verified не становится.
 *
 * @param {{ signals?: { name: string, weight?: number }[], profile?: string, floor?: string, weights?: Record<string, number> }} input
 */
export function selectLevel(input) {
  const weights = input.weights || {};
  const sum = (input.signals || []).reduce((acc, sig) => acc + (sig.weight ?? weights[sig.name] ?? 1), 0);
  const byScore = sum >= 5 ? 'L3' : sum >= 3 ? 'L2' : sum >= 2 ? 'L1' : 'L0';
  const profileMin = input.profile === 'strict' ? 'L1' : 'L0';
  const floor = input.floor || 'L0';
  const rank = (name) => LEVELS.indexOf(name);
  const level = LEVELS[Math.max(rank(byScore), rank(floor), rank(profileMin))];
  return { level, sum, verified: false };
}
