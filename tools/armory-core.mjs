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
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  ARMORY_SCHEMA_VERSION,
  ArmorySession,
  CanonFile,
  FailuresReport,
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
 * @param {string} [startDir]
 * @param {string|null} [explicitDir]
 * @returns {string}
 */
export function resolveArmoryRoot(startDir = process.cwd(), explicitDir = null) {
  if (explicitDir && explicitDir !== true) return path.resolve(startDir, String(explicitDir));
  let cur = path.resolve(startDir);
  while (true) {
    if (isDir(path.join(cur, 'armory_spec')) || isDir(path.join(cur, '.armory'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(startDir);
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
 * Определение идентификатора сессии для исключения гонок между параллельными воркерами.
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
    canonDir: path.join(spec, 'canon'),
    canonRules: path.join(spec, 'canon', 'rules.json'),
    graphDir: path.join(spec, 'graph'),
    triadFile: path.join(spec, 'graph', 'triad.json'),
    baselineDir: path.join(spec, 'baseline'),
    baselineIndex: path.join(spec, 'baseline', 'index.json'),
    baselineProbes: path.join(spec, 'baseline', 'probes'),
    tasksDir: path.join(spec, 'tasks'),
    archiveDir: path.join(spec, 'tasks', 'archive'),
    goalsDir: path.join(spec, 'goals'),
    historyDir: path.join(spec, 'history'),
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
    p.canonDir, p.graphDir, p.baselineDir, p.baselineProbes,
    p.tasksDir, p.archiveDir, p.goalsDir, p.historyDir, p.codemodeDir,
    p.sessionsDir, p.stateDir, p.busDir, p.rsiDir, p.tickDir,
  ];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });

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

/** Чтение активной сессии с валидацией схемой. */
export function readSession(root, sessionId = resolveSessionId()) {
  const p = armoryPaths(root, sessionId);
  const raw = readJson(p.sessionFile, null);
  if (!raw) return null;
  const v = checkArmory(ArmorySession, raw, 'session.json');
  return v.ok ? v.data : null;
}

/** Сохранение активной сессии. */
export function writeSession(root, session) {
  const v = checkArmory(ArmorySession, session, 'session.json');
  if (!v.ok) throw new Error(v.issues.join('; '));
  const p = armoryPaths(root, v.data.sessionId);
  writeJson(p.sessionFile, v.data);
  return v.data;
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

/** Загрузка Canon с нормализацией. */
export function readCanon(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.canonRules, { schemaVersion: ARMORY_SCHEMA_VERSION, rules: [] });
  const v = checkArmory(CanonFile, raw, 'canon/rules.json');
  return v.ok ? v.data : { schemaVersion: ARMORY_SCHEMA_VERSION, rules: [] };
}

/** Загрузка TriadGraph с нормализацией. */
export function readTriad(root) {
  const p = armoryPaths(root);
  const raw = readJson(p.triadFile, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), nodes: [], edges: [] });
  const v = checkArmory(TriadGraph, raw, 'graph/triad.json');
  return v.ok ? v.data : { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), nodes: [], edges: [] };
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
      .replace(/\*\*\//g, '(?:.+/)?')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*');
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

  const argv = [logCli, 'armory-event', '--dir', root, '--kind', kind, '--role', role || 'lead'];
  if (taskId) argv.push('--task', taskId);
  argv.push('--json', JSON.stringify(payload));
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

/** Парсинг флагов CLI с поддержкой повторяющихся флагов (`--scope`, `--dod`, `--file`). */
export function parseCliArgs(argv) {
  const out = { _: [], multi: {} };
  const multiKeys = new Set(['scope', 'dod', 'file', 'doc', 'feature', 'slice', 'depends']);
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
