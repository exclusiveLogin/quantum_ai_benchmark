/**
 * @fileoverview Достоверность проб: сила, касание scope, коды выхода, чистое дерево, тёмная зона.
 *
 * `coverage` и `strength` считаются при чтении и в разметку не пишутся.
 * Старое поле `coverage` один раз предупреждает и на решение не влияет.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  appendJsonl,
  armoryPaths,
  gitPrefix,
  isFile,
  isInsideChildArmoryScope,
  listChildArmoryScopes,
  listFeatures,
  matchScope,
  normPath,
  nowIso,
  readArmoryConfig,
  sha256File,
  stripGitPrefix,
} from './armory-core.mjs';

const ENV_CRASH = /Cannot find module|ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError/;
const SPAWN_MARK = /\b(spawnSync|spawn|execFile|exec|fork|child_process|fetch|http\.request)\b/;
const LOCAL_IMPORT = /(?:import\s+(?:[^'";]*?\s+from\s+)?|require\s*\(\s*)['"](\.[^'"]+)['"]/g;
const PATH_LITERAL = /['"]([^'"]+)['"]/g;

/**
 * Класс выхода пробы.
 * `0` — утверждение выполнено, `1` без стек-трейса среды — честный провал,
 * остальное и стек-трейс Node без префикса `FAIL:` — сломана сама проба.
 *
 * @param {number | null} status
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @returns {{ klass: 'pass' | 'fail' | 'probe_error', exitCode: number, honestRed: boolean }}
 */
export function classifyProbeOutput(status, stdout = '', stderr = '') {
  const exitCode = status == null ? 2 : status;
  const text = `${stdout}\n${stderr}`;
  if (exitCode === 0) return { klass: 'pass', exitCode, honestRed: false };
  const honestFail = /(^|\n)FAIL:/.test(text);
  if (exitCode === 1 && !(ENV_CRASH.test(text) && !honestFail)) {
    return { klass: 'fail', exitCode, honestRed: true };
  }
  return { klass: 'probe_error', exitCode, honestRed: false };
}

/**
 * Запуск файла пробы. Не импортирует диффузию, чтобы не зациклить модули.
 *
 * @param {string} root
 * @param {string} probeRel
 */
export function runProbeFile(root, probeRel) {
  const abs = path.isAbsolute(probeRel) ? probeRel : path.join(root, probeRel);
  if (!isFile(abs)) {
    return { klass: 'probe_error', exitCode: 2, honestRed: false, stdout: '', stderr: `файл пробы не найден: ${normPath(probeRel)}` };
  }
  const r = spawnSync(process.execPath, [abs], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, ARMORY_ROOT: root },
  });
  const judged = classifyProbeOutput(r.status, r.stdout || '', r.stderr || '');
  return { ...judged, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/**
 * @param {object} dod
 * @returns {'probe' | 'lint' | 'verbal'}
 */
export function inferKind(dod) {
  if (dod.kind === 'probe' || dod.kind === 'lint' || dod.kind === 'verbal') return dod.kind;
  if (!dod.probeRef && dod.coverage === 'manual') return 'verbal';
  if (dod.probeRef) return 'probe';
  return 'verbal';
}

/**
 * @param {object} dod
 * @returns {'promise' | 'characterization'}
 */
export function inferBasis(dod) {
  if (dod.basis === 'promise' || dod.basis === 'characterization') return dod.basis;
  if (dod.origin === 'wild') return 'characterization';
  return 'promise';
}

/**
 * Статика: касается ли проба файлов scope.
 * Команда без файла, spawn и сеть — `unknown`. Нет пересечения — `false`.
 *
 * @param {string} root
 * @param {string | null} probeRef
 * @param {string[]} scope
 * @returns {'true' | 'false' | 'unknown'}
 */
export function probeTouchesScope(root, probeRef, scope = []) {
  if (!probeRef || !isFile(path.join(root, probeRef))) return 'unknown';
  const visited = new Set();
  const literals = new Set();
  let sawSpawn = false;

  const walk = (rel) => {
    const abs = path.join(root, rel);
    const key = normPath(rel);
    if (visited.has(key) || !isFile(abs)) return;
    visited.add(key);
    const text = fs.readFileSync(abs, 'utf8');
    if (SPAWN_MARK.test(text)) sawSpawn = true;
    LOCAL_IMPORT.lastIndex = 0;
    let imp;
    while ((imp = LOCAL_IMPORT.exec(text))) {
      const resolved = resolveLocal(root, path.posix.dirname(key), imp[1]);
      if (resolved) walk(resolved);
    }
    PATH_LITERAL.lastIndex = 0;
    let lit;
    while ((lit = PATH_LITERAL.exec(text))) {
      const raw = lit[1];
      if (raw.startsWith('.') || raw.includes('/') || /\.[a-z0-9]{1,8}$/i.test(raw)) literals.add(normPath(raw));
    }
  };
  walk(normPath(probeRef));

  for (const lit of literals) {
    const fromProbe = normPath(path.posix.normalize(path.posix.join(path.posix.dirname(normPath(probeRef)), lit)));
    for (const candidate of [lit, fromProbe]) {
      if ((scope || []).some((pat) => matchScope(candidate, [pat]) || candidate === normPath(pat))) return 'true';
    }
  }
  if (sawSpawn) return 'unknown';
  return 'false';
}

function resolveLocal(root, fromDir, spec) {
  const base = normPath(path.posix.normalize(path.posix.join(fromDir, spec)));
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, path.posix.join(base, 'index.mjs'), path.posix.join(base, 'index.js')];
  return candidates.find((rel) => isFile(path.join(root, rel))) || null;
}

/**
 * Сила проверки. Первое сработавшее правило — итог. Мутаций нет, правила 4a и 4b пропускаются.
 *
 * @param {object} input
 * @returns {'none' | 'weak' | 'medium' | 'strong'}
 */
export function computeStrength(input) {
  const kind = input.kind;
  const hasCheck = kind === 'probe' || kind === 'lint' || kind === 'verbal';
  if (!hasCheck || (kind !== 'verbal' && !input.probeRef && kind !== 'lint')) return 'none';
  if (kind === 'verbal') return 'weak';
  if (input.confirmedMiss) return 'weak';
  if ((input.probeShared || 0) > 1 || input.touches === 'false') return 'weak';
  if (kind === 'probe' && input.redGreen === true && input.basis === 'promise' && (input.touches === 'true' || input.touches === 'unknown')) {
    return 'strong';
  }
  return 'medium';
}

/**
 * @param {'probe' | 'lint' | 'verbal'} kind
 * @param {'none' | 'weak' | 'medium' | 'strong'} strength
 * @returns {'full' | 'partial' | 'none'}
 */
export function computeCoverage(kind, strength) {
  if (strength === 'none') return 'none';
  if ((kind === 'probe' || kind === 'lint') && (strength === 'strong' || strength === 'medium')) return 'full';
  return 'partial';
}

/**
 * Статус узла. `unknown` и `unverified` зелёными не считаются.
 *
 * @param {{ inMap: boolean, kind: string, verified: boolean, strength: string }} input
 * @returns {'verified' | 'judged' | 'unverified' | 'unknown'}
 */
export function computeStatus(input) {
  if (!input.inMap) return 'unknown';
  if (input.kind === 'verbal' && input.verified) return 'judged';
  if (input.verified && input.strength !== 'none') return 'verified';
  return 'unverified';
}

/**
 * Сводка DoD для чтения: сила, покрытие, касание. Хранимое `coverage` не читается как истина.
 *
 * @param {string} root
 * @param {object} dod
 * @param {object[]} peers
 */
export function annotateCriterion(root, dod, peers = []) {
  const kind = inferKind(dod);
  const basis = inferBasis(dod);
  const probeShared = dod.probeRef ? peers.filter((item) => item.probeRef === dod.probeRef).length : 0;
  const touches = kind === 'probe' && dod.probeRef ? probeTouchesScope(root, dod.probeRef, dod.scope || []) : 'unknown';
  const strength = computeStrength({
    kind,
    basis,
    probeRef: dod.probeRef,
    probeShared,
    touches,
    redGreen: dod.redGreen === true,
    confirmedMiss: false,
  });
  return { kind, basis, touches, probeShared, strength, coverage: computeCoverage(kind, strength) };
}

/**
 * Один раз на репозиторий: в файле ручное `coverage: partial`. `full` — значение схемы по умолчанию,
 * `manual` читают граф и оптика; игнорируется только `partial`, его заменяет расчёт.
 */
export function warnLegacyCoverage(root, criteria = []) {
  if (!(criteria || []).some((item) => item?.coverage === 'partial')) return;
  const flag = path.join(root, '.armory', 'state', 'legacy-coverage.warned');
  if (isFile(flag)) return;
  fs.mkdirSync(path.dirname(flag), { recursive: true });
  fs.writeFileSync(flag, nowIso(), 'utf8');
  console.error('WARN: поле coverage в разметке устарело и игнорируется. Сила и покрытие считаются при чтении.');
}

/**
 * @param {string} root
 * @param {object[]} criteria
 * @param {string} profile
 * @returns {null | { blocked: string, why: string, purpose: string, instruction: string, resume: string }}
 */
export function guardProbeTouch(root, criteria, profile) {
  for (const dod of criteria || []) {
    if (!dod.probeRef) continue;
    const touches = probeTouchesScope(root, dod.probeRef, dod.scope || []);
    if (touches !== 'false') continue;
    const why = `проба ${dod.probeRef} не касается scope [${(dod.scope || []).join(', ') || '—'}] (probeTouchesScope=false, strength=weak)`;
    if (profile === 'strict') {
      return {
        blocked: 'проба не поставлена',
        why,
        purpose: 'пустой зелёный не должен выглядеть проверкой обещания',
        instruction: 'добавь в пробу путь файла из scope или сузь scope до того, что проба читает',
        resume: 'повтори propose или ground',
      };
    }
    console.error(`WARN: ${why}`);
  }
  return null;
}

/**
 * Грязные пути git, кроме `.armory/**`, `.factory/**` и `cleanCheck.ignore`.
 * Нет репозитория — `null` (проверять нечего).
 *
 * @param {string} root
 * @returns {string[] | null}
 */
export function dirtyPaths(root) {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all', '-z', '--', '.'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (r.status !== 0) return null;
  const prefix = gitPrefix(root);
  const childScopes = listChildArmoryScopes(root);
  const ignore = readArmoryConfig(root).cleanCheck?.ignore || [];
  const out = [];
  const parts = (r.stdout || '').split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    const xy = rec.slice(0, 2);
    const file = rec.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i += 1;
    const rel = stripGitPrefix(file, prefix);
    if (!rel || rel.startsWith('.armory/') || rel === '.armory') continue;
    // Журнал QNC-моста дописывает сам движок на каждом событии: это не дельта задачи.
    if (rel.startsWith('.factory/')) continue;
    if (isInsideChildArmoryScope(root, rel, childScopes)) continue;
    if (ignore.some((pat) => matchScope(rel, [pat]))) continue;
    out.push(rel);
  }
  return out;
}

/**
 * @param {string} root
 * @param {string} taskId
 * @returns {null | object}
 */
export function cleanTreeRefusal(root, taskId) {
  const dirty = dirtyPaths(root);
  if (!dirty || dirty.length === 0) return null;
  return {
    blocked: `ready задачи ${taskId} не зафиксирован`,
    why: dirty.join(', '),
    purpose: 'иначе дельта задачи смешается с незакоммиченной правкой',
    proposal: `git add -- ${dirty.join(' ')} && git commit -m "точка до задачи ${taskId}"`,
    instruction: 'артефакты пробы убери в .gitignore или cleanCheck.ignore через владельца конфига',
    resume: 'повтори ready',
  };
}

/** @param {string} root */
export function readHead(root) {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return (r.stdout || '').trim() || null;
}

/**
 * Один прогон проб задачи на переходе в hot. Код 0 до реализации и ошибка пробы печатаются, ready не роняют.
 *
 * @param {string} root
 * @param {string} taskId
 * @param {object[]} criteria
 */
export function captureHotEvidence(root, taskId, criteria = []) {
  const evidence = [];
  for (const dod of criteria) {
    if (!dod.probeRef || !isFile(path.join(root, dod.probeRef))) continue;
    const ran = runProbeFile(root, dod.probeRef);
    evidence.push({
      probe: normPath(dod.probeRef),
      probeHash: sha256File(path.join(root, dod.probeRef)),
      exitCode: ran.exitCode,
      klass: ran.klass,
    });
    if (ran.klass === 'pass') {
      console.error(`проба ${dod.probeRef} ничего не проверяет до реализации: это характеризация или проба не проверяет DoD`);
    } else if (ran.klass === 'probe_error') {
      console.error(`сломана проба ${dod.probeRef}: ${((ran.stderr || ran.stdout || '').trim()).split(/\r?\n/)[0] || `exit ${ran.exitCode}`}`);
    }
  }
  if (evidence.length) {
    console.error(`hot ${taskId}: снято свидетельство проб (${evidence.length})`);
  }
  return evidence;
}

/**
 * redGreen жив, только если на hot был честный код 1, сейчас 0 и хеш пробы тот же.
 *
 * @param {object | undefined} shot
 * @param {string} probeHash
 * @param {number} exitCode
 */
export function resolveRedGreen(shot, probeHash, exitCode) {
  if (!shot) return false;
  if (shot.probeHash !== probeHash) return false;
  return shot.klass === 'fail' && shot.exitCode === 1 && exitCode === 0;
}

/** Сравнение porcelain до и после проб. Изменение — предупреждение, не блокировка. */
export function warnProbeHygiene(root, before, after, probeId) {
  if (!before || !after) return;
  const prev = new Set(before);
  const added = after.filter((rel) => !prev.has(rel));
  if (!added.length) return;
  console.error(`WARN: проба ${probeId} пишет в дерево: ${added.join(', ')}`);
  const p = armoryPaths(root);
  fs.mkdirSync(path.dirname(p.signalsFile), { recursive: true });
  appendJsonl(p.signalsFile, { at: nowIso(), kind: 'hygiene', probe: probeId, paths: added });
}

/**
 * Файлы scope задачи, которых нет ни в фичах, ни в Baseline. Не блокируют.
 *
 * @param {string} root
 * @param {object} meta
 * @returns {string[]}
 */
export function unknownTouched(root, meta) {
  const p = armoryPaths(root);
  const owned = new Set();
  for (const feat of listFeatures(root)) {
    for (const ref of feat.codeRefs || []) owned.add(normPath(ref.file));
  }
  const baseline = fs.existsSync(p.baselineIndex)
    ? JSON.parse(fs.readFileSync(p.baselineIndex, 'utf8'))
    : { criteria: [] };
  for (const dod of baseline.criteria || []) {
    for (const file of dod.scope || []) owned.add(normPath(file));
  }
  const hits = [];
  for (const pat of meta.scope || []) {
    const rel = normPath(pat);
    if (rel.includes('*')) continue;
    if (!isFile(path.join(root, rel))) continue;
    if (owned.has(rel)) continue;
    hits.push(rel);
  }
  return hits;
}

function readDeclined(root) {
  const file = path.join(root, 'armory_spec', 'adoption', 'declined.jsonl');
  if (!isFile(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function churnSince(root, rel, sinceIso) {
  const r = spawnSync('git', ['rev-list', '--count', `--since=${sinceIso || '1970-01-01'}`, 'HEAD', '--', rel], {
    cwd: root,
    encoding: 'utf8',
  });
  if (r.status !== 0) return 0;
  return Number(r.stdout.trim()) || 0;
}

/**
 * До `adoption.maxPerTask` предложений. Отказ молча не повторяется, пока churn не вырастет.
 *
 * @param {string} root
 * @param {object} meta
 * @returns {string[]}
 */
export function suggestAdoption(root, meta) {
  const cfg = readArmoryConfig(root).adoption || {};
  const limit = cfg.maxPerTask ?? 2;
  const reoffer = cfg.reofferChurn ?? 5;
  const declined = readDeclined(root);
  const lines = [];
  for (const rel of unknownTouched(root, meta)) {
    const prior = [...declined].reverse().find((row) => normPath(row.path) === rel);
    if (prior && churnSince(root, rel, prior.at) < reoffer) continue;
    lines.push(rel);
    if (lines.length >= limit) break;
  }
  for (const rel of lines) {
    console.log(`усыновить ${rel}: файл в тёмной зоне (unknown), не блокирует. Отказ: armory adopt decline --file ${rel} --task ${meta.id} --reason "..."`);
  }
  return lines;
}

/**
 * @param {string} root
 * @param {{ path: string, taskId?: string, reason?: string }} row
 */
export function declineAdoption(root, row) {
  const dir = path.join(root, 'armory_spec', 'adoption');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'declined.jsonl');
  fs.appendFileSync(file, `${JSON.stringify({ path: normPath(row.path), at: nowIso(), taskId: row.taskId || null, reason: row.reason || '' })}\n`, 'utf8');
}
