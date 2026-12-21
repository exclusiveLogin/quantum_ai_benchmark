/**
 * @fileoverview Базовое ядро Armory Specs: резолв корней, сессии, scope-матчер, XML-сигналы и QNC-мост.
 *
 * Архитектурный принцип:
 *   - `ENGINE_ROOT` определяется от `import.meta.url` (скрипты движка могут лежать отдельно от целевого проекта);
 *   - `armoryRoot` ищется вверх от `cwd` (или берётся из `--dir`), поэтому изолированные прогоны
 *     и корень стенда не смешиваются;
 *   - QNC-специфичная трансляция в `.factory/journal.jsonl` работает опционально, только если `.factory/` есть.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  ARMORY_SCHEMA_VERSION,
  ArmoryConfig,
  ArmorySession,
  CanonFile,
  EdgeRecord,
  FailuresReport,
  FeatureFile,
  RoleMergeFile,
  SourcesIndex,
  TaskMeta,
  TriadGraph,
  checkArmory,
} from '../schema/armory.mjs';

export const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const nowIso = () => new Date().toISOString();
export const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * Поиск корня Armory вверх от `startDir`.
 * При отсутствии `armory_spec/` или `.armory/` возвращает `path.resolve(startDir)`.
 *
 * Приоритет: явный `--dir` → `ARMORY_SCOPE` → `ARMORY_ROOT` → ближайший скоуп вверх от `startDir`.
 *
 * @param {string} [startDir]
 * @param {string|null} [explicitDir]
 * @returns {string}
 */
export function resolveArmoryRoot(startDir = process.cwd(), explicitDir = null) {
  if (explicitDir && explicitDir !== true) return path.resolve(startDir, String(explicitDir));
  const envScope = process.env.ARMORY_SCOPE || process.env.ARMORY_ROOT;
  if (envScope) return path.resolve(startDir, envScope);
  return walkUpArmoryRoot(startDir);
}

/**
 * Ближайший скоуп к целевому файлу или каталогу.
 * `--dir` и `ARMORY_SCOPE` сильнее обхода; `ARMORY_ROOT` не перекрывает файл во вложенном скоупе.
 *
 * @param {string} targetPath
 * @param {string} [fallbackDir]
 * @param {string|null} [explicitDir]
 * @returns {string}
 */
export function resolveArmoryRootForTarget(targetPath, fallbackDir = process.cwd(), explicitDir = null) {
  if (explicitDir && explicitDir !== true) return path.resolve(fallbackDir, String(explicitDir));
  if (process.env.ARMORY_SCOPE) return path.resolve(fallbackDir, process.env.ARMORY_SCOPE);
  const raw = String(targetPath || '').trim();
  if (raw) {
    const abs = path.isAbsolute(raw) ? raw : path.resolve(fallbackDir, raw);
    const found = walkUpArmoryRoot(abs);
    if (hasArmoryOverlay(found)) return found;
  }
  return resolveArmoryRoot(fallbackDir, explicitDir);
}

/**
 * Скоуп по пути аффекта: обход вверх от файла или каталога.
 * `ARMORY_SCOPE`, `ARMORY_ROOT` и cwd сюда не входят — иначе чужой скоуп перебивает файл действия.
 *
 * @param {string} targetPath
 * @param {string} [baseDir]
 * @returns {string|null}
 */
export function resolveArmoryRootFromAffect(targetPath, baseDir = process.cwd()) {
  const raw = String(targetPath || '').trim();
  if (!raw) return null;
  const abs = path.isAbsolute(raw) ? raw : path.resolve(baseDir, raw);
  const found = walkUpArmoryRoot(abs);
  return hasArmoryOverlay(found) ? found : null;
}

/** Путь похож на файл или каталог действия, а не на ветку git или флаг. */
export function looksLikeAffectPath(tok, base) {
  const clean = String(tok || '').replace(/^['"]|['"]$/g, '');
  if (!clean || clean.startsWith('-') || clean.startsWith('$')) return false;
  if (path.isAbsolute(clean) || clean.startsWith('./') || clean.startsWith('../')) return true;
  if (/\.[A-Za-z0-9]{1,8}$/.test(clean)) return true;
  try { return fs.existsSync(path.resolve(base, clean)); } catch { return false; }
}

/**
 * Путь аффекта shell-команды: цель чтения/записи, `cd`, `git -C` или редирект.
 * Берётся последний путь действия, не первый токен команды. `git diff` не вызывается.
 */
export function shellAffectPath(command, baseDir) {
  let base = path.resolve(baseDir);
  let affect = null;
  const segments = String(command || '').split(/&&|\|\||;|\n/);
  for (const seg of segments) {
    const tokens = seg.replace(/\\/g, '/').split(/[\s'"]+/).filter(Boolean);
    if (!tokens.length) continue;
    if (tokens[0] === 'cd' && tokens[1]) {
      base = path.resolve(base, tokens[1].replace(/^['"]|['"]$/g, ''));
      affect = base;
      continue;
    }
    for (let i = 0; i < tokens.length - 2; i += 1) {
      if ((tokens[i] === 'git' || tokens[i].endsWith('/git')) && tokens[i + 1] === '-C') {
        affect = path.resolve(base, tokens[i + 2].replace(/^['"]|['"]$/g, ''));
      }
    }
    const redirRx = /(?:^|[^<>])>>?\s*([^\s;|&<>()]+)/g;
    let m;
    while ((m = redirRx.exec(seg))) {
      const dest = m[1].replace(/^['"]|['"]$/g, '');
      if (looksLikeAffectPath(dest, base)) affect = path.resolve(base, dest);
    }
    const paths = [];
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i].replace(/^['"]|['"]$/g, '');
      if (looksLikeAffectPath(tok, base)) paths.push(path.resolve(base, tok));
    }
    if (paths.length) affect = paths[paths.length - 1];
  }
  return affect;
}

/** Пути аффекта CLI: `--file`, `--files`, `--script`, `--path`. */
export function cliAffectPaths(args = {}) {
  const out = [];
  const push = (value) => {
    if (!value || value === true) return;
    for (const part of String(value).split(',')) {
      const clean = part.trim();
      if (clean) out.push(clean);
    }
  };
  for (const file of args.multi?.file || []) push(file);
  push(args.file);
  push(args.files);
  push(args.script);
  push(args.path);
  return out;
}

/**
 * Корень CLI по аффекту.
 * Файл операции сильнее `--dir` и cwd. Без пути файла — `--dir`, иначе текущий скоуп cwd.
 * Изменённые файлы через `git diff` не угадываются.
 */
export function resolveCliRoot(args = {}, cwd = process.cwd()) {
  const affects = cliAffectPaths(args);
  for (let i = affects.length - 1; i >= 0; i -= 1) {
    const found = resolveArmoryRootFromAffect(affects[i], cwd);
    if (found) return found;
  }
  if (args.shell && args.shell !== true) {
    const affect = shellAffectPath(String(args.shell), cwd);
    const found = affect ? resolveArmoryRootFromAffect(affect, cwd) : null;
    if (found) return found;
  }
  return resolveArmoryRoot(cwd, args.dir);
}

/** Обход вверх до ближайшего `armory_spec/` или `.armory/`. */
function walkUpArmoryRoot(startDir) {
  let cur = path.resolve(startDir);
  try {
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) cur = path.dirname(cur);
  } catch { /* путь ещё не создан — идём от каталога как есть */ }
  const origin = cur;
  while (true) {
    if (isDir(path.join(cur, 'armory_spec')) || isDir(path.join(cur, '.armory'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return origin;
}

/**
 * Проверка, инициализирован ли контур Armory в указанном корне.
 *
 * @param {string} root
 * @returns {boolean}
 */
export function hasArmoryOverlay(root) {
  return isDir(path.join(root, 'armory_spec')) || isDir(path.join(root, '.armory'));
}

/**
 * Родительский скоуп выше `root`, если он есть.
 *
 * @param {string} root
 * @returns {string|null}
 */
export function findParentArmoryScope(root) {
  let cur = path.dirname(path.resolve(root));
  while (true) {
    if (hasArmoryOverlay(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

const SCOPE_WALK_SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', 'vendor']);

/**
 * Вложенные скоупы внутри `root` (относительные пути). Сам `root` не входит.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listChildArmoryScopes(root) {
  const found = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SCOPE_WALK_SKIP.has(entry.name)) continue;
      if (entry.name === 'armory_spec' || entry.name === '.armory') continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (hasArmoryOverlay(abs)) found.push(normPath(childRel));
      walk(abs, childRel);
    }
  };
  walk(path.resolve(root), '');
  return [...new Set(found)].sort();
}

/**
 * Путь лежит внутри дочернего скоупа этого корня.
 *
 * @param {string} root
 * @param {string} rel
 * @param {string[]} [children]
 * @returns {boolean}
 */
export function isInsideChildArmoryScope(root, rel, children = listChildArmoryScopes(root)) {
  const n = normPath(rel);
  return children.some((child) => n === child || n.startsWith(`${child}/`));
}

/**
 * Префикс git от корня репозитория до `root` (`pkg/` или пустая строка).
 *
 * @param {string} root
 * @returns {string}
 */
export function gitPrefix(root) {
  const run = spawnSync('git', ['-C', root, 'rev-parse', '--show-prefix'], { encoding: 'utf8' });
  if (run.error || run.status !== 0) return '';
  const p = normPath((run.stdout || '').trim());
  return p && !p.endsWith('/') ? `${p}/` : p;
}

/**
 * Снять git-префикс. Путь вне скоупа даёт `null`.
 *
 * @param {string} rel
 * @param {string} prefix
 * @returns {string|null}
 */
export function stripGitPrefix(rel, prefix) {
  const n = normPath(rel);
  if (!prefix) return n;
  if (n.startsWith(prefix)) return n.slice(prefix.length);
  if (`${n}/` === prefix) return '';
  return null;
}

/**
 * Путь git в координатах скоупа: снимает префикс, если он есть,
 * иначе оставляет уже относительный путь (`ls-files` / `ls-tree` из подпапки).
 *
 * @param {string} rel
 * @param {string} prefix
 * @returns {string}
 */
export function scopeGitPath(rel, prefix) {
  const n = normPath(rel);
  if (!n) return '';
  const stripped = stripGitPrefix(n, prefix);
  return stripped == null ? n : stripped;
}

/**
 * Определение идентификатора сессии для исключения гонок между параллельными воркерами.
 *
 * `CURSOR_CONVERSATION_ID` — id чата Cursor в shell агента. Хук получает тот же id в payload
 * (`conversation_id`), поэтому CLI из shell и хук правки попадают в одну сессию.
 *
 * @param {string|null} [explicit]
 * @returns {string}
 */
export function resolveSessionId(explicit = null) {
  const raw = (explicit && explicit !== true ? String(explicit) : '')
    || process.env.ARMORY_SESSION_ID
    || process.env.ORCA_TERMINAL_HANDLE
    || process.env.HERDR_PANE_ID
    || process.env.CURSOR_SESSION_ID
    || process.env.CURSOR_CONVERSATION_ID
    || 'default';
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'default';
}

/**
 * Карта путей персистентного (`armory_spec/`) и локального (`.armory/`) слоёв.
 *
 * @param {string} root
 * @param {string} [sessionId]
 */
export function armoryPaths(root, sessionId = resolveSessionId()) {
  const spec = path.join(root, 'armory_spec');
  const runtime = path.join(root, '.armory');
  return {
    root,
    spec,
    configFile: path.join(spec, 'config.json'),
    canonDir: path.join(spec, 'canon'),
    canonRules: path.join(spec, 'canon', 'rules.json'),
    rolesFile: path.join(spec, 'roles.json'),
    featuresDir: path.join(spec, 'features'),
    graphDir: path.join(spec, 'graph'),
    triadFile: path.join(spec, 'graph', 'triad.json'),
    draftsDir: path.join(spec, 'drafts'),
    nodesFile: path.join(spec, 'graph', 'nodes.jsonl'),
    edgesFile: path.join(spec, 'graph', 'edges.jsonl'),
    sourcesFile: path.join(spec, 'graph', 'sources.json'),
    sourcesJsonl: path.join(spec, 'graph', 'sources.jsonl'),
    baselineDir: path.join(spec, 'baseline'),
    baselineIndex: path.join(spec, 'baseline', 'index.json'),
    baselineProbes: path.join(spec, 'baseline', 'probes'),
    tasksDir: path.join(spec, 'tasks'),
    archiveDir: path.join(spec, 'tasks', 'archive'),
    goalsDir: path.join(spec, 'goals'),
    historyDir: path.join(spec, 'history'),
    adoptedRunsFile: path.join(spec, 'history', 'adopted-runs.jsonl'),
    signalsFile: path.join(spec, 'history', 'signals.jsonl'),
    outcomesFile: path.join(spec, 'history', 'outcomes.jsonl'),
    codemodeDir: path.join(spec, 'codemode'),
    codemodeRegistry: path.join(spec, 'codemode', 'registry.json'),
    runtime,
    sessionsDir: path.join(runtime, 'sessions'),
    sessionFile: path.join(runtime, 'sessions', `${sessionId}.json`),
    stateDir: path.join(runtime, 'state'),
    busDir: path.join(runtime, 'bus'),
    rsiDir: path.join(runtime, 'rsi'),
    rsiRegistry: path.join(runtime, 'rsi', 'registry.json'),
    tickDir: path.join(runtime, 'tick'),
    tickEvents: path.join(runtime, 'tick', 'events.jsonl'),
    sessionMarker: path.join(runtime, 'tick', `${sessionId}.armed`),
  };
}

export function readJson(file, fallback = null) {
  if (!isFile(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function readJsonl(file) {
  if (!isFile(file)) return [];
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean);
}

export function appendJsonl(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8');
}

/**
 * Создание каркаса `armory_spec/` (shared) и `.armory/` (runtime).
 * Повторный вызов идемпотентен — существующие файлы не затираются.
 *
 * @param {string} root
 */
export function ensureArmoryLayout(root) {
  const p = armoryPaths(root);
  const dirs = [
    p.canonDir, p.featuresDir, p.graphDir, p.draftsDir, p.baselineDir, p.baselineProbes,
    p.tasksDir, p.archiveDir, p.goalsDir, p.historyDir, p.codemodeDir,
    p.sessionsDir, p.stateDir, p.busDir, p.rsiDir, p.tickDir,
  ];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });

  if (!isFile(p.configFile)) {
    writeJson(p.configFile, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      defaultProfile: 'balanced',
      defaultGates: null,
      override: false,
      requireDevPlan: 'strict',
      slamDefault: 'ask',
    });
  }
  if (!isFile(p.canonRules)) {
    writeJson(p.canonRules, { schemaVersion: ARMORY_SCHEMA_VERSION, rules: [] });
  }
  if (!isFile(p.triadFile)) {
    writeJson(p.triadFile, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), nodes: [], edges: [] });
  }
  if (!isFile(p.baselineIndex)) {
    writeJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });
  }
  if (!isFile(p.codemodeRegistry)) {
    writeJson(p.codemodeRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });
  }
  if (!isFile(p.rsiRegistry)) {
    writeJson(p.rsiRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });
  }
  return p;
}

function draftSliceForPath(rel) {
  const norm = normPath(rel || '');
  if (/\.(md|markdown)$/i.test(norm) || /(^|\/)(doc|docs|adr)\//i.test(norm)) return 'features';
  return 'design';
}

/**
 * Расхождения хешей для очереди модели. Скрипт не решает, фича это или задача:
 * доку кладёт в срез `features`, файл кода — в срез `design`.
 *
 * @param {string} root
 * @returns {{ key: string, slice: string, path: string|null, kind: string, reason: string, sha256: string|null, title: string }[]}
 */
export function auditInitHashes(root) {
  const p = armoryPaths(root);
  const items = [];
  const canon = computeCanonCascade(root);
  const seenRules = new Set();
  for (const stored of canon.storedRules) {
    if (seenRules.has(stored.id)) {
      items.push({ key: `dup:${stored.id}`, slice: 'design', path: 'armory_spec/canon/rules.json', kind: 'duplicate', reason: 'повтор правила Canon', sha256: stored.hash || null, title: stored.id });
    }
    seenRules.add(stored.id);
    const actual = canon.rootRules.find((r) => r.id === stored.id);
    if (stored.hash && actual && stored.hash !== actual.hash) {
      items.push({
        key: stored.id,
        slice: 'features',
        path: 'armory_spec/canon/rules.json',
        kind: 'doc',
        reason: 'хеш правила Canon разошёлся, модель перечитывает доку',
        sha256: actual.hash,
        title: stored.title || stored.id,
      });
    }
  }

  const features = listFeatures(root);
  const featIds = new Set();
  for (const f of features) {
    if (featIds.has(f.id)) {
      items.push({ key: `dup:${f.id}`, slice: 'features', path: `armory_spec/features/${f.id}.json`, kind: 'duplicate', reason: 'повтор фичи', sha256: f.hash || null, title: f.id });
    }
    featIds.add(f.id);
    const actual = computeFeatureHash(f);
    if (f.hash && f.hash !== actual) {
      items.push({
        key: f.id,
        slice: 'features',
        path: `armory_spec/features/${f.id}.json`,
        kind: 'feature',
        reason: 'хеш фичи разошёлся',
        sha256: actual,
        title: f.title || f.id,
      });
    }
  }

  if (isFile(p.nodesFile)) {
    const ids = new Set();
    for (const n of readJsonl(p.nodesFile)) {
      if (!n || !n.id) continue;
      if (ids.has(n.id)) {
        items.push({ key: `dup-node:${n.id}`, slice: 'design', path: n.title || null, kind: 'duplicate', reason: 'повтор узла', sha256: null, title: n.id });
      }
      ids.add(n.id);
    }
  }
  if (isFile(p.edgesFile)) {
    const keys = new Set();
    for (const e of readJsonl(p.edgesFile)) {
      if (!e || e.op === 'unlink') continue;
      const key = `${e.from}|${e.kind}|${e.to}`;
      if (keys.has(key)) {
        items.push({ key: `dup-edge:${key}`, slice: 'design', path: null, kind: 'duplicate', reason: 'повтор ребра', sha256: null, title: key });
      }
      keys.add(key);
    }
  }

  if (isFile(p.sourcesFile)) {
    const src = readSourcesIndex(root);
    for (const [rel, entry] of Object.entries(src?.files || {})) {
      const cur = sha256File(path.join(root, rel));
      if (cur && cur === entry.sha256) continue;
      const slice = draftSliceForPath(rel);
      items.push({
        key: rel,
        slice,
        path: rel,
        kind: slice === 'features' ? 'doc' : 'file',
        reason: cur ? 'хеш файла разошёлся' : 'файл из снимка отсутствует',
        sha256: cur,
        title: rel,
      });
    }
  }
  return items.map((it) => ({ ...it, origin: 'init' }));
}

/** Причины, которые ставит только init: по ним узнаются его строки, записанные до поля `origin`. */
const INIT_DRAFT_REASONS = new Set([
  'повтор правила Canon',
  'хеш правила Canon разошёлся, модель перечитывает доку',
  'повтор фичи',
  'хеш фичи разошёлся',
  'повтор узла',
  'повтор ребра',
  'хеш файла разошёлся',
  'файл из снимка отсутствует',
]);

/**
 * Prune очереди init: открытая строка init, которой нет в свежей сверке, закрывается как `done`.
 * Расхождение ушло (rehash, файл выпал из codeRefs, правило Canon удалено, сменился конфиг).
 * Строки модели не трогаются, ничего не удаляется. `sha256` обнуляется, чтобы новый дрейф снова открыл строку.
 *
 * @param {string} root
 * @param {{ key: string, slice: string }[]} currentItems свежая выдача `auditInitHashes`
 * @returns {string[]} закрытые ключи
 */
export function pruneInitDrafts(root, currentItems) {
  const p = armoryPaths(root);
  const live = new Set(currentItems.map((it) => `${it.slice}|${it.key}`));
  const pruned = [];
  for (const slice of ['design', 'features']) {
    const file = path.join(p.draftsDir, `${slice}.jsonl`);
    if (!isFile(file)) continue;
    const rows = readJsonl(file);
    let dirty = false;
    const next = rows.map((row) => {
      if (!row || row.status !== 'pending') return row;
      const fromInit = row.origin === 'init' || (!row.origin && INIT_DRAFT_REASONS.has(row.reason));
      if (!fromInit || live.has(`${slice}|${row.key}`)) return row;
      dirty = true;
      pruned.push(row.key);
      return { ...row, origin: 'init', status: 'done', reason: `prune: расхождение ушло (было: ${row.reason})`, sha256: null, at: nowIso() };
    });
    if (dirty) writeJsonl(file, next);
  }
  return pruned;
}

/**
 * Сериализация драфта в срез. Уже закрытая запись с тем же хешем пропускается.
 * `--force` открывает её снова. Повтор того же ключа не добавляет вторую строку.
 *
 * @param {string} root
 * @param {{ key: string, slice?: string, path?: string|null, kind?: string, reason?: string, sha256?: string|null, title?: string, status?: string }[]} items
 * @param {{ force?: boolean }} [opts]
 */
export function upsertDrafts(root, items, { force = false } = {}) {
  const p = armoryPaths(root);
  fs.mkdirSync(p.draftsDir, { recursive: true });
  const slices = ['design', 'features', 'tasks'];
  const files = Object.fromEntries(slices.map((s) => [s, path.join(p.draftsDir, `${s}.jsonl`)]));
  const maps = Object.fromEntries(slices.map((s) => [s, new Map()]));
  for (const slice of slices) {
    if (!isFile(files[slice])) fs.writeFileSync(files[slice], '', 'utf8');
    for (const row of readJsonl(files[slice])) {
      if (row && row.key) maps[slice].set(row.key, row);
    }
  }

  const added = [];
  const skipped = [];
  const dirty = new Set();
  for (const item of items) {
    const slice = slices.includes(item.slice) ? item.slice : 'design';
    const prev = maps[slice].get(item.key);
    const sameHash = prev && prev.sha256 === (item.sha256 || null);
    if (prev && !force && prev.status === 'done' && sameHash) {
      skipped.push(item.key);
      continue;
    }
    if (prev && !force && prev.status === 'pending' && sameHash && prev.reason === (item.reason || '')) {
      skipped.push(item.key);
      continue;
    }
    maps[slice].set(item.key, {
      key: item.key,
      slice,
      path: item.path || null,
      kind: item.kind || 'file',
      status: item.status || 'pending',
      reason: item.reason || '',
      sha256: item.sha256 || null,
      title: item.title || item.key,
      origin: item.origin || prev?.origin || 'model',
      at: nowIso(),
    });
    dirty.add(slice);
    added.push(item.key);
  }
  for (const slice of dirty) writeJsonl(files[slice], [...maps[slice].values()]);
  return { added, skipped };
}

/** Чтение проектного конфига `armory_spec/config.json` (если файла нет — возвращает безопасные дефолты). */
export function readArmoryConfig(root) {
  const p = armoryPaths(root);
  const exists = isFile(p.configFile);
  const raw = exists ? readJson(p.configFile, null) : null;
  if (!raw) {
    return {
      exists: false,
      schemaVersion: ARMORY_SCHEMA_VERSION,
      defaultProfile: 'balanced',
      defaultGates: null,
      override: false,
      requireDevPlan: 'strict',
      slamDefault: 'ask',
    };
  }
  const v = checkArmory(ArmoryConfig, raw, 'armory_spec/config.json');
  const data = v.ok ? v.data : {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    defaultProfile: 'balanced',
    defaultGates: null,
    override: false,
    requireDevPlan: 'strict',
    slamDefault: 'ask',
  };
  return { exists: true, ...data };
}

/** Сохранение проектного конфига `armory_spec/config.json`. */
export function writeArmoryConfig(root, cfg) {
  const v = checkArmory(ArmoryConfig, cfg, 'armory_spec/config.json');
  if (!v.ok) throw new Error(v.issues.join('; '));
  const p = armoryPaths(root);
  writeJson(p.configFile, v.data);
  return v.data;
}

/**
 * Разрешение итогового профиля с учётом `armory_spec/config.json` и флага `override`:
 *   - при `override: true` конфиг блокирует смену профиля из промпта/CLI;
 *   - при `override: false` конфиг перебивает дефолты хуков, но уступает явному запросу.
 */
export function resolveEffectiveProfile(root, {
  requestedProfile = null,
  requestedGates = null,
  fallbackProfile = 'balanced',
} = {}) {
  const cfg = readArmoryConfig(root);
  const rawReq = requestedProfile ? String(requestedProfile).toLowerCase() : '';
  const reqProf = ['strict', 'balanced', 'relaxed', 'normal'].includes(rawReq)
    ? (rawReq === 'balanced' || rawReq === 'relaxed' ? 'normal' : rawReq)
    : null;
  const storedProfile = ['balanced', 'relaxed'].includes(String(cfg.defaultProfile || '').toLowerCase())
    ? 'normal'
    : (cfg.defaultProfile || fallbackProfile);
  const reqGates = requestedGates && ['confirm', 'auto'].includes(String(requestedGates).toLowerCase())
    ? String(requestedGates).toLowerCase()
    : null;

  if (cfg.override) {
    const profile = storedProfile;
    const strict = profile === 'strict';
    const gates = cfg.defaultGates || (strict ? 'confirm' : 'auto');
    if (reqProf && reqProf !== profile) {
      return {
        ok: false,
        locked: true,
        profile,
        strict,
        gates,
        config: cfg,
        reason: `Профиль зафиксирован в armory_spec/config.json (defaultProfile=${profile}, override=true): переключение на ${reqProf} заблокировано.`,
      };
    }
    return { ok: true, locked: true, profile, strict, gates, config: cfg, reason: '' };
  }

  const profile = reqProf || (cfg.exists ? storedProfile : (fallbackProfile === 'balanced' || fallbackProfile === 'relaxed' ? 'normal' : fallbackProfile));
  const strict = profile === 'strict';
  const gates = reqGates || (!reqProf && cfg.exists && cfg.defaultGates) || (strict ? 'confirm' : 'auto');
  const alias = rawReq === 'balanced' || rawReq === 'relaxed' ? rememberProfileAlias(root, rawReq) : '';
  return { ok: true, locked: false, profile, strict, gates, config: cfg, reason: alias };
}

/** Одно предупреждение на имя старого профиля. */
function rememberProfileAlias(root, raw) {
  const file = path.join(root, '.armory', 'state', 'profile-alias.json');
  const prev = readJson(file, { warned: [] });
  if ((prev.warned || []).includes(raw)) return '';
  writeJson(file, { warned: [...new Set([...(prev.warned || []), raw])] });
  return `профиль ${raw} читается как normal`;
}

/** Чтение активной сессии с валидацией схемой. */
export function readSession(root, sessionId = resolveSessionId()) {
  const p = armoryPaths(root, sessionId);
  const raw = readJson(p.sessionFile, null);
  if (!raw) return null;
  const v = checkArmory(ArmorySession, raw, 'session.json');
  return v.ok ? v.data : null;
}

/** Сохранение активной сессии + защитного маркера (чтобы поймать ручное удаление файла сессии без `session end`). */
export function writeSession(root, session) {
  const v = checkArmory(ArmorySession, session, 'session.json');
  if (!v.ok) throw new Error(v.issues.join('; '));
  const p = armoryPaths(root, v.data.sessionId);
  writeJson(p.sessionFile, v.data);
  writeJson(p.sessionMarker, {
    sessionId: v.data.sessionId,
    role: v.data.role,
    taskId: v.data.taskId,
    armedAt: nowIso(),
  });
  return v.data;
}

/** Штатное закрытие сессии: удаляет и файл сессии, и маркер `.armed`. */
export function endSessionCleanly(root, sessionId = resolveSessionId()) {
  const p = armoryPaths(root, sessionId);
  const hadSession = isFile(p.sessionFile);
  if (hadSession) fs.unlinkSync(p.sessionFile);
  if (isFile(p.sessionMarker)) fs.unlinkSync(p.sessionMarker);
  return hadSession;
}

/** Проверка, была ли сессия удалена вручную без штатного выхода. */
export function hasOrphanedSessionMarker(root, sessionId = resolveSessionId()) {
  const p = armoryPaths(root, sessionId);
  return !isFile(p.sessionFile) && isFile(p.sessionMarker);
}

/** Однократно забирает и очищает маркер нештатно удалённой сессии (для предупреждения о когеренции). */
export function consumeOrphanedSessionMarker(root, sessionId = resolveSessionId()) {
  const p = armoryPaths(root, sessionId);
  if (isFile(p.sessionFile) || !isFile(p.sessionMarker)) return null;
  const marker = readJson(p.sessionMarker, { sessionId });
  fs.unlinkSync(p.sessionMarker);
  return marker;
}

/** Список всех зарегистрированных сессий в `.armory/sessions/*.json`. */
export function listSessions(root) {
  const p = armoryPaths(root);
  if (!isDir(p.sessionsDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(p.sessionsDir)) {
    if (!name.endsWith('.json')) continue;
    const raw = readJson(path.join(p.sessionsDir, name), null);
    if (!raw) continue;
    const v = checkArmory(ArmorySession, raw, `sessions/${name}`);
    if (v.ok) out.push(v.data);
  }
  return out.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
}

/**
 * Снимает задачу со всех сессий, которые на ней стоят: задача ушла в архив или отменена,
 * и роль на ней больше ничего не засчитывает. Чужой сессии — сообщение на шину с причиной.
 *
 * @param {string} root
 * @param {string} taskId
 * @param {{ bySessionId?: string, reason: string }} opts
 * @returns {string[]} id освобождённых сессий
 */
export function releaseTaskSessions(root, taskId, { bySessionId = '', reason }) {
  const released = [];
  for (const s of listSessions(root)) {
    if (s.taskId !== taskId) continue;
    writeSession(root, { ...s, role: 'coordinator', taskId: null, phase: null, activeSkill: 'armory-coordinator', editsSinceLastRun: 0, seq: (s.seq || 0) + 1, seenCanon: [] });
    released.push(s.sessionId);
    if (s.sessionId === bySessionId) continue;
    appendJsonl(path.join(armoryPaths(root).busDir, 'armory.jsonl'), {
      ts: nowIso(), fromWorker: 'armory', fromRole: 'coordinator', toRole: 'all', toSession: s.sessionId, taskId,
      text: `задача ${taskId} ${reason}; сессия снята с задачи и стоит координатором`, readBy: [],
    });
  }
  return released;
}

/** Сколько молчит `busy`-сессия, прежде чем перестать держать замок `architect` (сирота субагента и т.п.). */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

/**
 * Последняя активность сессии: запись её файла или последний тик хука с её id.
 * Читается только хвост журнала тиков — он растёт весь срок жизни `.armory/`.
 */
export function sessionLastActivity(root, session) {
  const p = armoryPaths(root, session.sessionId);
  let last = Date.parse(session.startedAt || '') || 0;
  try { last = Math.max(last, fs.statSync(p.sessionFile).mtimeMs); } catch { /* файла нет */ }
  try {
    const size = fs.statSync(p.tickEvents).size;
    const len = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(p.tickEvents, 'r');
    try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      if (!line.includes(`"sessionId":"${session.sessionId}"`)) continue;
      try { last = Math.max(last, Date.parse(JSON.parse(line).ts) || 0); break; } catch { /* обрезанная строка */ }
    }
  } catch { /* тиков нет */ }
  return last;
}

/**
 * Поиск других сессий в статусе `busy` (исключая `excludeSessionId`).
 * Сессия, молчащая дольше `SESSION_IDLE_MS`, замок не держит; `includeIdle` возвращает и её (для `--lock-sessions`).
 */
export function findOtherBusySessions(root, excludeSessionId = '', { includeIdle = false, now = Date.now() } = {}) {
  return listSessions(root).filter((s) => s.sessionId !== excludeSessionId && (s.status || 'busy') === 'busy'
    && (includeIdle || now - sessionLastActivity(root, s) < SESSION_IDLE_MS));
}

/** Адресное сообщение (`toSession`) видит только адресат; без адреса — роль или все. */
export function busAddressed(m, sessionId, role) {
  if (m.toSession) return m.toSession === sessionId;
  return m.toRole === 'all' || m.toRole === role;
}

/** Чтение только новых сообщений из `.armory/bus/*.jsonl` для роли/сессии после `session.lastBusAt`. */
export function readUnreadBus(root, session) {
  const p = armoryPaths(root);
  if (!session || !isDir(p.busDir)) return { messages: [], latestTs: session?.lastBusAt || null };
  const msgs = [];
  let latestTs = session.lastBusAt || null;
  for (const f of fs.readdirSync(p.busDir)) {
    if (!f.endsWith('.jsonl')) continue;
    for (const m of readJsonl(path.join(p.busDir, f))) {
      const targetOk = busAddressed(m, session.sessionId, session.role);
      if (!targetOk) continue;
      if (m.fromWorker === session.sessionId) continue;
      if (session.lastBusAt && m.ts <= session.lastBusAt) continue;
      msgs.push(m);
      if (!latestTs || m.ts > latestTs) latestTs = m.ts;
    }
  }
  msgs.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  return { messages: msgs, latestTs };
}

/** Загрузка метаданных задачи. */
export function readTaskMeta(root, taskId) {
  const p = armoryPaths(root);
  const activeFile = path.join(p.tasksDir, taskId, 'meta.json');
  const archivedFile = path.join(p.archiveDir, taskId, 'meta.json');
  const file = isFile(activeFile) ? activeFile : (isFile(archivedFile) ? archivedFile : null);
  if (!file) return null;
  const raw = readJson(file, null);
  if (!raw) return null;
  const v = checkArmory(TaskMeta, raw, `tasks/${taskId}/meta.json`);
  return v.ok ? v.data : null;
}

/** Запись метаданных задачи. */
export function writeTaskMeta(root, meta) {
  const next = { ...meta, updatedAt: nowIso() };
  const v = checkArmory(TaskMeta, next, `tasks/${meta.id}/meta.json`);
  if (!v.ok) throw new Error(v.issues.join('; '));
  const p = armoryPaths(root);
  const dir = meta.phase === 'archived'
    ? path.join(p.archiveDir, meta.id)
    : path.join(p.tasksDir, meta.id);
  writeJson(path.join(dir, 'meta.json'), v.data);
  return v.data;
}

/** Список всех активных задач в `armory_spec/tasks/` (без `archive/`). */
export function listActiveTasks(root) {
  const p = armoryPaths(root);
  if (!isDir(p.tasksDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(p.tasksDir)) {
    if (name === 'archive' || name.startsWith('.')) continue;
    const meta = readTaskMeta(root, name);
    if (meta) out.push(meta);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Короткий детерминированный SHA-256 (16 hex-символов). */
export function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
}

/** SHA-256 файла с нормализацией CRLF -> LF, чтобы хэши совпадали на Windows/Linux. */
export function sha256File(absPath) {
  if (!isFile(absPath)) return null;
  const buf = fs.readFileSync(absPath);
  const norm = buf.toString('utf8').replace(/\r\n/g, '\n');
  return sha256Text(norm);
}

/** Поиск доменных шардов Canon (`armory_spec/canon/<domain>/rules.json` или `*.canon.json` кроме корневого `canon/rules.json`). */
export function findCanonShardFiles(root) {
  const p = armoryPaths(root);
  if (!isDir(p.canonDir)) return [];
  const out = [];
  const walk = (dir, depth = 0) => {
    if (depth > 5) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs, depth + 1);
      else if (ent.isFile() && (ent.name === 'rules.json' || ent.name.endsWith('.canon.json'))) {
        const rel = normPath(path.relative(root, abs));
        if (rel !== 'armory_spec/canon/rules.json') out.push(rel);
      }
    }
  };
  walk(p.canonDir);
  return out.sort();
}

/** Каскадный хэш одного правила Canon: поля правила + хэши связанных `.md`/документов внутри `armory_spec/canon/`. */
export function computeRuleCascadeHash(root, rule) {
  const docHashes = [];
  for (const d of (rule.docs || []).map(normPath).sort()) {
    if (!d.startsWith('armory_spec/canon/')) continue;
    const h = sha256File(path.join(root, d));
    docHashes.push(`${d}:${h || 'missing'}`);
  }
  return sha256Text(JSON.stringify({
    id: rule.id,
    title: rule.title,
    statement: rule.statement,
    scope: rule.scope,
    docs: rule.docs || [],
    probeRef: rule.probeRef ?? null,
    docHashes,
  }));
}

/** Вычисляет каскадное дерево хэшей Canon (правила -> доменные шарды -> rootHash оглавления) без записи на диск. */
export function computeCanonCascade(root) {
  const p = armoryPaths(root);
  const rawRoot = readJson(p.canonRules, { schemaVersion: ARMORY_SCHEMA_VERSION, rules: [], shards: [] });
  const vRoot = checkArmory(CanonFile, rawRoot, 'canon/rules.json');
  const rootRules = (vRoot.ok ? vRoot.data.rules : []).map((r) => ({ ...r, hash: computeRuleCascadeHash(root, r) }));

  const shardFiles = findCanonShardFiles(root);
  const shards = [];
  const shardDocs = new Map();
  const allRules = [...rootRules];

  for (const rel of shardFiles) {
    const rawShard = readJson(path.join(root, rel), { schemaVersion: ARMORY_SCHEMA_VERSION, rules: [] });
    const vShard = checkArmory(CanonFile, rawShard, rel);
    const sRules = (vShard.ok ? vShard.data.rules : []).map((r) => ({ ...r, hash: computeRuleCascadeHash(root, r) }));
    const sHash = sha256Text(JSON.stringify(sRules.map((r) => `${r.id}:${r.hash}`)));
    shards.push({ path: rel, hash: sHash });
    shardDocs.set(rel, { ...(vShard.ok ? vShard.data : { schemaVersion: ARMORY_SCHEMA_VERSION }), rootHash: sHash, rules: sRules });
    allRules.push(...sRules);
  }

  const rootHash = sha256Text(JSON.stringify({
    rules: rootRules.map((r) => `${r.id}:${r.hash}`),
    shards: shards.map((s) => `${s.path}:${s.hash}`),
  }));

  return {
    rootHash,
    rootRules,
    shards,
    allRules,
    shardDocs,
    storedRootHash: vRoot.ok ? vRoot.data.rootHash : null,
    storedShards: vRoot.ok ? vRoot.data.shards : [],
    storedRules: vRoot.ok ? vRoot.data.rules : [],
  };
}

/** Пересчёт и запись каскадного оглавления Canon (вызывается из `armory canon`, `heal` и `after-edit` на `canon/**`). */
export function syncCanonHashes(root) {
  const p = armoryPaths(root);
  const c = computeCanonCascade(root);
  for (const [rel, doc] of c.shardDocs.entries()) {
    writeJson(path.join(root, rel), {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      rootHash: doc.rootHash,
      shards: [],
      rules: doc.rules,
    });
  }
  writeJson(p.canonRules, {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    rootHash: c.rootHash,
    shards: c.shards,
    rules: c.rootRules,
  });
  return { rootHash: c.rootHash, shards: c.shards, rules: c.allRules };
}

/** Быстрая загрузка Canon (индекс `rules.json` + подключённые шарды без пересчёта хэшей файлов). */
export function readCanon(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.canonRules, { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] });
  const v = checkArmory(CanonFile, raw, 'canon/rules.json');
  if (!v.ok) return { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] };
  const rules = [...v.data.rules];
  const shardPaths = new Set([
    ...v.data.shards.map((s) => normPath(s.path)),
    ...findCanonShardFiles(root),
  ]);
  for (const rel of shardPaths) {
    const sRaw = readJson(path.join(root, rel), null);
    if (!sRaw) continue;
    const sv = checkArmory(CanonFile, sRaw, rel);
    if (sv.ok) rules.push(...sv.data.rules);
  }
  return { ...v.data, rules };
}

/** Инкремент логического `seq` активной сессии (для дельта-инжекта в хуке). */
export function bumpSessionSeq(root, sessionId = resolveSessionId(), patch = {}) {
  const cur = readSession(root, sessionId);
  if (!cur) return null;
  return writeSession(root, { ...cur, ...patch, seq: (cur.seq || 0) + 1 });
}

/** Загрузка TriadGraph: лёгкий индекс из `triad.json` + подгрузка контента из `nodes.jsonl` и `edges.jsonl`. */
export function readTriad(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.triadFile, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), features: {}, domains: {} });
  const v = checkArmory(TriadGraph, raw, 'graph/triad.json');
  const base = v.ok ? v.data : { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), features: {}, domains: {} };
  const jsonlNodes = isFile(p.nodesFile) ? readJsonl(p.nodesFile) : [];
  const nodes = jsonlNodes.length ? jsonlNodes : (base.nodes || []);
  const { edges: activeEdges } = readActiveEdges(root);
  const edges = activeEdges.length ? activeEdges : (base.edges || []);
  return { ...base, nodes, edges };
}

/** Вычисление Merkle-хеша отдельной фичи (`armory_spec/features/<F-ID>.json`). */
export function computeFeatureHash(feat) {
  return sha256Text(JSON.stringify({
    id: feat.id,
    title: feat.title,
    domain: feat.domain,
    status: feat.status,
    origin: feat.origin,
    summary: feat.summary || '',
    canonRefs: [...(feat.canonRefs || [])].sort(),
    docs: [...(feat.docs || [])].map(normPath).sort(),
    dodIds: [...(feat.dodIds || [])].sort(),
    dependsOn: [...(feat.dependsOn || [])].sort(),
    codeRefs: [...(feat.codeRefs || [])]
      .map((c) => ({ file: normPath(c.file), anchorId: c.anchorId || null, symbol: c.symbol || null, fileHash: c.fileHash || '' }))
      .sort((a, b) => a.file.localeCompare(b.file)),
  }));
}

/** Загрузка Merkle-файла фичи. */
export function readFeature(root, id) {
  const p = armoryPaths(root);
  const raw = readJson(path.join(p.featuresDir, `${id}.json`), null);
  if (!raw) return null;
  const v = checkArmory(FeatureFile, raw, `features/${id}.json`);
  return v.ok ? v.data : null;
}

/** Сохранение Merkle-файла фичи с автоматическим пересчётом `hash`. */
export function writeFeature(root, feat) {
  const p = armoryPaths(root);
  const base = { ...feat, schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), hash: null };
  const v = checkArmory(FeatureFile, base, `features/${feat.id}.json`);
  if (!v.ok) throw new Error(v.issues.join('; '));
  const finalDoc = { ...v.data, hash: computeFeatureHash(v.data) };
  writeJson(path.join(p.featuresDir, `${finalDoc.id}.json`), finalDoc);
  return finalDoc;
}

/**
 * Дописывает критерии Baseline в `dodIds` их фичи. Без этой связи prune считает критерий
 * «без фичи», хотя `featureId` у него есть. Фичи нет — ничего не делает.
 *
 * @param {string} root
 * @param {string} featureId
 * @param {string[]} dodIds
 * @returns {object|null} сохранённая фича или `null`
 */
export function linkDodsToFeature(root, featureId, dodIds) {
  const feat = featureId ? readFeature(root, featureId) : null;
  if (!feat) return null;
  const have = new Set(feat.dodIds || []);
  const add = dodIds.filter((id) => id && !have.has(id));
  if (!add.length) return feat;
  return writeFeature(root, { ...feat, dodIds: [...(feat.dodIds || []), ...add] });
}

/** Список всех Merkle-фич в `armory_spec/features/*.json`. */
export function listFeatures(root) {
  const p = armoryPaths(root);
  if (!isDir(p.featuresDir)) return [];
  return fs.readdirSync(p.featuresDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => readFeature(root, f.replace(/\.json$/, '')))
    .filter(Boolean);
}

/** Перезапись JSONL-файла компактными строками (по 1 JSON-объекту на строку). */
export function writeJsonl(filePath, items) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const body = (items || []).map((it) => JSON.stringify(it)).join('\n');
  fs.writeFileSync(filePath, body ? `${body}\n` : '', 'utf8');
}

/** Чтение активных рёбер из `armory_spec/graph/edges.jsonl` (сворачивает `link`/`unlink`). */
export function readActiveEdges(root) {
  const p = armoryPaths(root);
  const map = new Map();
  for (const raw of readJsonl(p.edgesFile)) {
    const v = checkArmory(EdgeRecord, raw, 'graph/edges.jsonl');
    if (!v.ok) continue;
    const key = `${v.data.from}|${v.data.kind}|${v.data.to}`;
    if (v.data.op === 'unlink') map.delete(key);
    else {
      const prev = map.get(key);
      const manual = prev?.source === 'manual' || v.data.source === 'manual';
      map.set(key, {
        from: v.data.from,
        to: v.data.to,
        kind: v.data.kind,
        source: manual ? 'manual' : 'triad',
        ...(manual ? { ts: (v.data.source === 'manual' ? v.data.ts : prev?.ts) || v.data.ts } : {}),
      });
    }
  }
  const edges = [...map.values()].sort((a, b) =>
    `${a.from}|${a.kind}|${a.to}`.localeCompare(`${b.from}|${b.kind}|${b.to}`),
  );
  const manualEdges = edges.filter((e) => e.source === 'manual').sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const edgesHash = sha256Text(JSON.stringify(edges.map(({ from, to, kind }) => ({ from, to, kind }))));
  return { edges, manualEdges, edgesHash };
}

/** Дозапись ребра в `armory_spec/graph/edges.jsonl`. */
export function appendEdgeRecord(root, { op = 'link', from, to, kind, source = 'manual', meta = {} }) {
  const p = armoryPaths(root);
  const v = checkArmory(EdgeRecord, { op, from, to, kind, source, meta, ts: nowIso() }, 'edges.jsonl');
  if (!v.ok) throw new Error(v.issues.join('; '));
  appendJsonl(p.edgesFile, v.data);
  return v.data;
}

/** Загрузка Role Merge конфига (`armory_spec/roles.json`). */
export function readRolesMerge(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.rolesFile, null);
  if (!raw) return null;
  const v = checkArmory(RoleMergeFile, raw, 'roles.json');
  return v.ok ? v.data : null;
}

/** Сохранение Role Merge конфига (`armory_spec/roles.json`) с пересчётом `hash`. */
export function writeRolesMerge(root, doc) {
  const p = armoryPaths(root);
  const v = checkArmory(RoleMergeFile, { ...doc, schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), hash: null }, 'roles.json');
  if (!v.ok) throw new Error(v.issues.join('; '));
  const hash = sha256Text(JSON.stringify({
    workflowOwner: v.data.workflowOwner,
    sourceDocs: v.data.sourceDocs,
    externalRoles: v.data.externalRoles,
    mergedRoles: v.data.mergedRoles,
  }));
  const finalDoc = { ...v.data, hash };
  writeJson(p.rolesFile, finalDoc);
  return finalDoc;
}

/**
 * Индекс печати — короткий json, строки путей — jsonl.
 * Старый объект `files` внутри json читается, пока jsonl ещё нет.
 */
export function readSourcesIndex(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.sourcesFile, null);
  const rows = readJsonl(p.sourcesJsonl);
  if (!raw && !rows.length) return null;
  const base = raw || { schemaVersion: '1', updatedAt: nowIso(), coherenceState: 'clean', files: {} };
  if (rows.length) {
    const files = {};
    for (const row of rows) {
      if (!row?.path) continue;
      files[normPath(row.path)] = {
        sha256: row.sha256,
        kind: row.kind || 'code',
        refs: Array.isArray(row.refs) ? row.refs : [],
      };
    }
    base.files = files;
  }
  const v = checkArmory(SourcesIndex, base, 'graph/sources.json');
  return v.ok ? v.data : null;
}

/** Записать строки каталога и короткий индекс. Список в json не дублируется. */
export function writeSourcesCatalog(root, doc) {
  const p = armoryPaths(root);
  const files = doc.files || {};
  const rows = Object.entries(files)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([filePath, entry]) => ({
      path: filePath,
      sha256: entry.sha256,
      kind: entry.kind || 'code',
      refs: [...(entry.refs || [])].sort(),
    }));
  writeJsonl(p.sourcesJsonl, rows);
  const index = { ...doc, files: {} };
  const v = checkArmory(SourcesIndex, index, 'graph/sources.json');
  if (!v.ok) throw new Error(v.issues.join('; '));
  writeJson(p.sourcesFile, v.data);
  return { ...v.data, files };
}

/** Загрузка отчёта боли (`failures.json`) для таски. */
export function readFailures(root, taskId) {
  if (!taskId) return null;
  const p = armoryPaths(root);
  const raw = readJson(path.join(p.stateDir, taskId, 'failures.json'), null);
  if (!raw) return null;
  const v = checkArmory(FailuresReport, raw, `state/${taskId}/failures.json`);
  return v.ok ? v.data : null;
}

/**
 * Сбрасывает актуальность отчёта проб при правке кода задачи (`stale: true`),
 * чтобы гейты не пропускали устаревший зелёный отчёт.
 */
export function markFailuresStale(root, taskId, reason = 'code changed') {
  if (!taskId) return false;
  const p = armoryPaths(root);
  const file = path.join(p.stateDir, taskId, 'failures.json');
  const cur = readFailures(root, taskId);
  if (!cur) return false;
  if (cur.stale && cur.staleReason === reason) return true;
  writeJson(file, { ...cur, stale: true, staleReason: reason, staleAt: nowIso() });
  return true;
}

/** Проверка наличия реальных скриптов `task probes` на диске (`probeRef` или `tasks/<id>/probes/*.mjs`). */
export function hasTaskProbeFiles(root, taskId) {
  const p = armoryPaths(root);
  const dodDoc = readJson(path.join(p.tasksDir, taskId, 'dod.json'), { criteria: [] });
  const existing = [];
  const missing = [];
  for (const c of dodDoc.criteria || []) {
    if (c.probeRef) {
      const abs = path.isAbsolute(c.probeRef) ? c.probeRef : path.join(root, c.probeRef);
      if (isFile(abs)) existing.push(normPath(c.probeRef));
      else missing.push(normPath(c.probeRef));
    }
  }
  const probesDir = path.join(p.tasksDir, taskId, 'probes');
  if (isDir(probesDir)) {
    for (const f of fs.readdirSync(probesDir)) {
      if (/\.m?js$/i.test(f)) {
        const rel = normPath(path.relative(root, path.join(probesDir, f)));
        if (!existing.includes(rel)) existing.push(rel);
      }
    }
  }
  const needProbeForFull = (dodDoc.criteria || []).some((c) => c.coverage === 'full');
  return { existing, missing, needProbeForFull };
}

/**
 * Простой glob-матчер для `scope` (поддержка `**`, `*`, префиксов каталогов и `"global"`).
 *
 * @param {string} relFile
 * @param {string[]} patterns
 * @returns {boolean}
 */
export function matchScope(relFile, patterns = []) {
  const target = normPath(relFile);
  for (const patRaw of patterns || []) {
    const pat = normPath(patRaw);
    if (!pat) continue;
    if (pat === 'global' || pat === '*') return true;
    if (pat.endsWith('/') && target.startsWith(pat)) return true;
    if (!pat.includes('*') && (target === pat || target.startsWith(pat + '/'))) return true;
    const escaped = pat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '\u0001')
      .replace(/\*\*/g, '\u0002')
      .replace(/\*/g, '[^/]*')
      .replace(/\u0001/g, '(?:.+/)?')
      .replace(/\u0002/g, '.*');
    if (new RegExp(`^${escaped}$`).test(target)) return true;
  }
  return false;
}

/**
 * Форматирование системной вставки для RL-моделей.
 * Тег `<armory ...>` отделяет сигнал среды/тикера от пользовательских запросов.
 *
 * @param {string} kind
 * @param {Record<string, string|number|boolean|null|undefined>} attrs
 * @param {string} body
 * @returns {string}
 */
export function formatArmoryXml(kind, attrs = {}, body = '') {
  const attrStr = Object.entries({ kind, ...attrs })
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`)
    .join(' ');
  const inner = String(body || '').trim();
  return `<armory ${attrStr}>\n${inner}\n</armory>`;
}

/**
 * QNC-адаптер: если в `root` заведён журнал `.factory/journal.jsonl`,
 * аккуратно транслирует событие Armory в единый append-only лог стенда.
 * В сторонних проектах без `.factory/` ничего не пишет.
 *
 * @param {string} root
 * @param {string} kind
 * @param {string} role
 * @param {string|null} taskId
 * @param {Record<string, unknown>} [payload]
 */
export function syncFactoryEvent(root, kind, role, taskId = null, payload = {}) {
  const factoryDir = path.join(root, '.factory');
  const journal = path.join(factoryDir, 'journal.jsonl');
  const logCli = path.join(ENGINE_ROOT, 'tools', 'factory-log.mjs');
  if (!isDir(factoryDir) || !isFile(journal) || !isFile(logCli)) return false;

  // `factory-log` копит `--task` в массив (multi), и `armory-event` его не читает: id задачи едет в payload.
  const argv = [logCli, 'armory-event', '--dir', root, '--kind', kind, '--role', role || 'lead'];
  argv.push('--json', JSON.stringify(taskId ? { task: taskId, ...payload } : payload));
  const r = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 15000 });
  return r.status === 0;
}

/**
 * Запись решения человека (HITL): в мету задачи (если `taskId` есть и задача найдена) и в журнал фабрики.
 * Мета пишется, только если её не передали (`meta`): вызывающий сам кладёт решение в свою запись меты.
 *
 * @param {string} root
 * @param {{ kind: string, decision: string, target?: string|null, note?: string, source?: 'operator'|'agent' }} d
 * @param {{ role?: string, taskId?: string|null, writeMeta?: boolean }} [opts]
 * @returns {object} нормализованное решение
 */
export function recordHitlDecision(root, d, { role = 'lead', taskId = null, writeMeta = true } = {}) {
  const entry = { at: nowIso(), target: null, note: '', source: 'agent', ...d };
  if (writeMeta && taskId) {
    const meta = readTaskMeta(root, taskId);
    if (meta) writeTaskMeta(root, { ...meta, hitlDecisions: [...(meta.hitlDecisions || []), entry] });
  }
  syncFactoryEvent(root, 'armory.hitl', role, taskId, {
    ...entry,
    summary: `HITL ${entry.kind}${entry.target ? ` ${entry.target}` : ''}: ${entry.decision} (${entry.source})`,
  });
  return entry;
}

/**
 * Хеши путей фичи, которые оператор принял в этой сессии ответом «да» на вопрос Армори или строкой `armory: принимаю сверку <F-ID>`.
 * Позднее решение по тому же пути перекрывает раннее.
 * @returns {Record<string, string>}
 */
export function operatorSealEvidence(session, featureId) {
  const out = {};
  for (const d of session?.hitlDecisions || []) {
    if (d.kind === 'seal_accept' && d.source === 'operator' && d.decision === 'accept' && d.target === featureId) {
      Object.assign(out, d.evidence || {});
    }
  }
  return out;
}

/**
 * Завести вопрос Армори оператору в сессии. Вопрос того же вида по тем же целям заменяется, номер сохраняется.
 * @param {string} root
 * @param {object} session  живая сессия
 * @param {{ kind: 'seal_accept'|'push', targets: string[], evidence?: object, question: string }} ask
 * @returns {{ session: object, ask: object }}
 */
export function openHitlAsk(root, session, ask) {
  const key = (a) => `${a.kind}:${[...a.targets].sort().join(',')}`;
  const asks = session.hitlAsks || [];
  const same = asks.find((a) => key(a) === key(ask));
  const n = same ? same.n : Math.max(0, ...asks.map((a) => a.n)) + 1;
  const entry = { ...ask, n, at: nowIso() };
  const next = writeSession(root, { ...session, hitlAsks: [...asks.filter((a) => a !== same), entry] });
  return { session: next, ask: entry };
}

/** Синхронизация статуса задачи/слайса в `.factory/journal.jsonl`, если он присутствует. */
export function syncFactoryTask(root, id, status, role = 'lead', note = '') {
  const factoryDir = path.join(root, '.factory');
  const journal = path.join(factoryDir, 'journal.jsonl');
  const logCli = path.join(ENGINE_ROOT, 'tools', 'factory-log.mjs');
  if (!isDir(factoryDir) || !isFile(journal) || !isFile(logCli)) return false;
  const argv = [logCli, 'task', '--dir', root, '--id', id, '--status', status, '--role', role];
  if (note) argv.push('--note', note);
  const r = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 15000 });
  return r.status === 0;
}

/** Синхронизация переключения роли в `.factory/journal.jsonl`, если он присутствует. */
export function syncFactoryRole(root, toRole, why = '', initiator = 'self') {
  const factoryDir = path.join(root, '.factory');
  const journal = path.join(factoryDir, 'journal.jsonl');
  const logCli = path.join(ENGINE_ROOT, 'tools', 'factory-log.mjs');
  if (!isDir(factoryDir) || !isFile(journal) || !isFile(logCli)) return false;
  const r = spawnSync(
    process.execPath,
    [logCli, 'role', '--dir', root, '--to', toRole, '--why', why || 'armory role switch', '--initiator', initiator],
    { encoding: 'utf8', timeout: 15000 },
  );
  return r.status === 0;
}

/** Проверка, расписан ли у слайса детальный план лида для fresh-исполнителя. */
export function isSlicePlanReady(slice) {
  return Boolean(slice && String(slice.goal || '').trim() && Array.isArray(slice.steps) && slice.steps.length > 0);
}

/** Сборка и сохранение самодостаточного брифа слайса (`armory_spec/tasks/<id>/slices/<S1>.md`). */
export function writeSliceBriefFile(root, meta, slice) {
  const p = armoryPaths(root);
  const dodDoc = readJson(path.join(p.tasksDir, meta.id, 'dod.json'), { criteria: [] });
  const canon = readCanon(root);
  const sliceScope = slice.scope.length ? slice.scope : meta.scope;
  const dodSet = new Set(slice.dodIds || []);
  const dodItems = (dodDoc.criteria || []).filter((c) => dodSet.has(c.id));
  const touchedCanon = canon.rules.filter((r) => r.scope.includes('global')
    || sliceScope.some((f) => matchScope(f, r.scope))
    || (meta.canonRefs || []).includes(r.id));

  const resolvedQuestions = (meta.openQuestions || []).filter((q) => q.resolved && q.answer);
  const investigated = meta.investigatedSources || [];

  const lines = [
    `# [${meta.id}/${slice.id}] ${slice.title}`,
    '',
    `- **Статус:** \`${slice.status}\` | **Роль:** \`${slice.assigneeRole || 'dev'}\` | **Делегирование:** ${slice.parallelizable ? 'параллельно' : 'последовательно'}${slice.dependsOn?.length ? ` (ждёт: ${slice.dependsOn.join(', ')})` : ''}`,
    `- **Разрешённый scope:** ${sliceScope.map((s) => `\`${s}\``).join(', ') || '—'}`,
    '',
    '## 1. Архитектурная цель лида',
    slice.goal ? slice.goal : '_(не заполнено — дополни через `armory slice plan`)_',
    '',
    '## 2. Критерии готовности (DoD) этого слайса',
    ...(dodItems.length
      ? dodItems.map((c) => `- **${c.id}** (\`${c.coverage}\`, verified=${Boolean(c.verified)}): ${c.statement}${c.probeRef ? ` (проба: \`${c.probeRef}\`)` : ''}`)
      : ['- _(DoD не привязаны)_']),
    '',
    '## 3. Затронутый Canon (не нарушать)',
    ...(touchedCanon.length
      ? touchedCanon.map((r) => `- **${r.id}** (${r.title}): ${r.statement}`)
      : ['- _(нет затронутых правил Canon)_']),
    '',
    '## 4. Прочитать сначала (якоря кода)',
    ...(slice.anchors?.length ? slice.anchors.map((a) => `- \`${a}\``) : ['- _(не заданы)_']),
    ...(investigated.length ? ['', '### Проверенные источники (прогрев)', ...investigated.map((s) => `- \`${s}\``)] : []),
    ...(resolvedQuestions.length ? ['', '### Закрытые уточнения (HITL)', ...resolvedQuestions.map((q) => `- **${q.id}:** ${q.question} -> ${q.answer}`)] : []),
    '',
    '## 5. Принятые контракты и ограничения',
    ...(slice.contracts?.length ? slice.contracts.map((c) => `- **Контракт:** ${c}`) : ['- **Контракт:** _(не задан)_']),
    ...(slice.pitfalls?.length ? slice.pitfalls.map((x) => `- **НЕ делать:** ${x}`) : []),
    '',
    '## 6. Пошаговый план для dev (выполнять строго по пунктам)',
    ...(slice.steps?.length
      ? slice.steps.map((st) => `${st.order}. **[${st.target}]** ${st.action}${st.check ? `\n   - *Проверка шага:* \`${st.check}\`` : ''}`)
      : ['1. _(шаги не расписаны — сначала выполни `armory slice plan`)_']),
    '',
    '## 7. Завершение и приёмка слайса',
    ...(slice.verifyCmd ? [`- Локальная проверка: \`${slice.verifyCmd}\``] : []),
    `- Прогон проб задачи: \`node tools/armory.mjs run --task ${meta.id}\``,
    `- Перевод в ревью: \`node tools/armory.mjs slice status --task ${meta.id} --slice ${slice.id} --status review\``,
    '',
  ];

  const relBrief = normPath(path.join('armory_spec', 'tasks', meta.id, 'slices', `${slice.id}.md`));
  const absBrief = path.join(root, relBrief);
  fs.mkdirSync(path.dirname(absBrief), { recursive: true });
  fs.writeFileSync(absBrief, lines.join('\n'), 'utf8');
  return relBrief;
}

/** Парсинг флагов CLI с поддержкой повторяющихся флагов (`--scope`, `--dod`, `--file`). */
export function parseCliArgs(argv) {
  const out = { _: [], multi: {} };
  const multiKeys = new Set([
    'scope', 'dod', 'file', 'doc', 'feature', 'slice', 'depends',
    'anchor', 'contract', 'pitfall', 'step', 'absorb', 'rule', 'external',
    'source', 'finding', 'question', 'answer',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ? argv[++i] : true;
      if (multiKeys.has(key)) (out.multi[key] ||= []).push(val);
      else out[key] = val;
    } else {
      out._.push(a);
    }
  }
  return out;
}

/**
 * Каталог отказов. У каждого кода есть зачем, что делать и как продолжить.
 * Строковый `die(msg)` тоже печатается этим форматом: текст становится «почему».
 */
export const REFUSALS = [
  { code: 'archive-no-task', blocked: 'archive', why: 'не названа задача', purpose: 'нельзя закрыть неизвестную задачу', instruction: 'передай --task <id>', resume: 'повтори archive --task <id>' },
  { code: 'archive-failed', blocked: 'archive', why: 'есть непройденные пробы', purpose: 'нельзя принять красную задачу', instruction: 'почини код или отклони приёмку', resume: 'повтори archive после зелёного прогона' },
  { code: 'archive-stale', blocked: 'archive', why: 'отчёт проб устарел', purpose: 'вердикт должен смотреть свежий прогон', proposal: 'node tools/armory.mjs diffuse --task <id>', resume: 'затем повтори archive' },
  { code: 'archive-unverified', blocked: 'archive', why: 'не подтверждена вычитка DoD', purpose: 'обещание без вычитки не считается принятым', proposal: 'diffuse --confirm-review', resume: 'затем повтори archive' },
  { code: 'hook-deny', blocked: 'hook', why: 'роль, задача, блок сессии или Canon не пускают действие', purpose: 'действие засчитывается только роли и фазе, которым его отдал воркфлоу', instruction: 'выполни то, что названо в строке «почему», или откажись от действия', resume: 'повтори действие после исправления' },
  { code: 'fsm-illegal', blocked: 'fsm', why: 'переход фазы запрещён', purpose: 'задача не перескакивает гейт', instruction: 'выполни команду, которую назвала FSM', resume: 'повтори переход из разрешённой фазы' },
];

/**
 * Пять строк отказа. Объект из каталога или произвольный текст существующего die().
 * @param {string | { code?: string, blocked?: string, reason?: string, why?: string, purpose?: string, proposal?: string, instruction?: string, resume?: string }} input
 */
export function renderRefusal(input) {
  const known = typeof input === 'object' && input?.code ? REFUSALS.find((item) => item.code === input.code) : null;
  const why = (typeof input === 'string' ? input : input?.why) || known?.why || (typeof input === 'object' ? input?.reason : '') || '';
  const reason = typeof input === 'string' ? String(input).split('\n')[0] : (input?.reason || why.split('\n')[0]);
  const blocked = (typeof input === 'object' && input?.blocked) || known?.blocked || 'armory';
  const purpose = (typeof input === 'object' && input?.purpose) || known?.purpose || 'отказ без объяснения нельзя обойти молча';
  const proposal = (typeof input === 'object' && input?.proposal) || known?.proposal || (String(why).match(/`([^`]+)`/) || [])[1] || '';
  const instruction = (typeof input === 'object' && input?.instruction) || known?.instruction || (proposal ? '' : 'исправь причину из строки «почему»');
  const resume = (typeof input === 'object' && input?.resume) || known?.resume || 'повтори ту же команду armory';
  const action = proposal ? `предложение: ${proposal}` : `инструкция: ${instruction}`;
  return [`что: ${blocked} — ${reason}`, `почему: ${why}`, `зачем: ${purpose}`, action, `продолжить: ${resume}`].join('\n');
}
