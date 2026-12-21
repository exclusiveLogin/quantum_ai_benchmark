/**
 * @fileoverview Диагноз мутации: печать звена фичи рядом с git diff задачи.
 *
 * Новый sha256 только подсвечивает, что звено сдвинулось с прошлой проверки.
 * Это не вердикт «плохо». Печать здесь не переписывается.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  armoryPaths,
  formatArmoryXml,
  isFile,
  isInsideChildArmoryScope,
  listChildArmoryScopes,
  listFeatures,
  matchScope,
  normPath,
  readCanon,
  readJson,
  readSourcesIndex,
  readTaskMeta,
  sha256File,
} from './armory-core.mjs';

function gitLines(root, args) {
  const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (run.error || run.status !== 0) return [];
  return (run.stdout || '').split(/\r?\n/).map((line) => normPath(line.trim())).filter(Boolean);
}

/** Пути, которые сдвинул git: после ready — от `readyAt`, иначе рабочее дерево против HEAD. */
export function gitTouched(root, task) {
  const base = task?.readyAt && task.readyAt !== true ? String(task.readyAt) : 'HEAD';
  const committed = base === 'HEAD' ? [] : gitLines(root, ['diff', '--relative', '--name-only', `${base}..HEAD`, '--', '.']);
  const work = gitLines(root, ['diff', '--relative', '--name-only', base, '--', '.']);
  const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard', '--', '.']);
  const childScopes = listChildArmoryScopes(root);
  return [...new Set([...committed, ...work, ...untracked])]
    .filter((rel) => rel !== '.armory' && !rel.startsWith('.armory/') && !rel.startsWith('.factory/'))
    .filter((rel) => !isInsideChildArmoryScope(root, rel, childScopes));
}

function featureOf(features, rel, link) {
  for (const feat of features) {
    if (link === 'code' && (feat.codeRefs || []).some((cr) => normPath(cr.file) === rel)) return feat.id;
    if (link === 'doc' && (feat.docs || []).some((doc) => normPath(doc) === rel)) return feat.id;
    if ((feat.dodIds || []).includes(rel)) return feat.id;
  }
  return null;
}

/**
 * Звено цепочки фичи для пути.
 * @returns {{ link: string, feature: string|null, neighbor: boolean, owner: string|null }}
 */
export function classifyPath(root, rel, task) {
  const n = normPath(rel);
  const id = task?.id || null;
  const taskHit = n.match(/^armory_spec\/tasks\/([^/]+)\//);
  if (taskHit) {
    const owner = taskHit[1];
    const neighbor = Boolean(id && owner !== id);
    const link = n.includes('/probes/') ? 'probe' : 'overlay';
    return { link, feature: (task && owner === id ? (task.featureRefs || [])[0] : null) || null, neighbor, owner };
  }
  if (n.startsWith('armory_spec/baseline/')) return { link: 'baseline', feature: null, neighbor: false, owner: null };
  const featFile = n.match(/^armory_spec\/features\/(.+)\.json$/);
  if (featFile) return { link: 'triad', feature: featFile[1], neighbor: false, owner: null };
  if (n.startsWith('armory_spec/canon/') || n.startsWith('doc/') || n.endsWith('.md')) {
    return { link: 'doc', feature: featureOf(listFeatures(root), n, 'doc'), neighbor: false, owner: null };
  }
  const features = listFeatures(root);
  const byCode = featureOf(features, n, 'code');
  if (byCode) return { link: 'code', feature: byCode, neighbor: false, owner: null };
  const baseline = readJson(armoryPaths(root).baselineIndex, { criteria: [] });
  const probed = (baseline.criteria || []).find((c) => c.probeRef && normPath(c.probeRef) === n);
  if (probed) return { link: 'probe', feature: probed.featureId || null, neighbor: false, owner: null };
  return { link: 'code', feature: null, neighbor: false, owner: null };
}

function expectedNote(phase, row, task) {
  if (!phase || !task) return 'noted';
  if (row.neighbor || row.link === 'baseline') return 'outside';
  if (phase === 'warm') return row.link === 'overlay' || row.link === 'probe' ? 'expected' : 'outside';
  const inScopeCode = row.link === 'code' && (task.scope || []).some((pat) => matchScope(row.path, [pat]));
  // Overlay своей задачи на implement и diffuse пишет сам движок (статусы слайсов, verified, handoff).
  const ownOverlay = row.link === 'overlay' && row.owner === task.id;
  if (phase === 'implement') return inScopeCode || ownOverlay ? 'expected' : 'outside';
  if (phase === 'diffuse') return row.link === 'probe' || inScopeCode || ownOverlay ? 'expected' : 'outside';
  return 'noted';
}

/** Живое сравнение печати и диска. Ничего не записывает. */
export function diagnoseDrift(root, { taskId = null, phase = null } = {}) {
  const task = taskId ? readTaskMeta(root, taskId) : null;
  const src = readSourcesIndex(root);
  const files = src?.files || {};
  const gitSet = new Set(gitTouched(root, task));
  const paths = new Set([...Object.keys(files), ...gitSet]);
  const rows = [];
  for (const rel of [...paths].sort()) {
    const stored = files[rel]?.sha256 || null;
    const live = isFile(path.join(root, rel)) ? sha256File(path.join(root, rel)) : null;
    const sealMoved = Boolean(stored && ((live && stored !== live) || !live));
    const gitOnly = !stored && gitSet.has(rel);
    if (!sealMoved && !gitOnly) continue;
    if (gitOnly && !taskId) continue;
    const kind = classifyPath(root, rel, task);
    const row = {
      path: rel,
      link: kind.link,
      feature: kind.feature,
      neighbor: kind.neighbor,
      owner: kind.owner,
      git: gitSet.has(rel),
      seal: Boolean(stored && ((live && stored !== live) || !live)),
      missing: Boolean(stored && !live),
      note: 'noted',
    };
    row.note = expectedNote(phase, { ...row, path: rel }, task);
    rows.push(row);
  }
  return rows;
}

/** true, если звено цепочки исчезло (файл печати больше нет на диске). */
export function chainBroken(rows) {
  return rows.some((row) => row.missing);
}

/** Короткая строка для хука и брифа. Пусто, если печать не разъехалась. */
export function driftSummary(root, taskId, phase) {
  const rows = diagnoseDrift(root, { taskId, phase }).filter((row) => row.seal || row.missing);
  if (!rows.length) return '';
  const head = rows.slice(0, 8).map((row) => `${row.feature || '—'} ${row.link} ${row.path} (${row.note})`).join('; ');
  const more = rows.length > 8 ? `; … ещё ${rows.length - 8}` : '';
  return `мутация цепочки фичи (не поломка): ${head}${more}`;
}

export function formatDriftReport(rows, { phase = null, taskId = null } = {}) {
  const body = rows.length
    ? rows.map((row) => `${row.feature || '—'} ${row.link} ${row.path} git=${row.git ? 'yes' : 'no'} seal=${row.seal ? 'yes' : 'no'} ${row.note}`).join('\n')
    : 'мутаций нет';
  return formatArmoryXml('drift', {
    phase: phase || '',
    task: taskId || '',
    count: rows.length,
    broken: chainBroken(rows) ? 'true' : 'false',
  }, body);
}

/**
 * Сдвинутая печать одной фичи: живой sha256 каждого пути и пропавшие звенья.
 * Улика для решения оператора `seal_accept` и сверка при `coherence --align --feature`.
 * @returns {{ evidence: Record<string, string>, missing: string[] }}
 */
export function featureSealEvidence(root, featureId) {
  const evidence = {};
  const missing = [];
  for (const row of diagnoseDrift(root, {})) {
    if (row.feature !== featureId || !row.seal) continue;
    if (row.missing) { missing.push(row.path); continue; }
    const live = sha256File(path.join(root, row.path));
    if (live) evidence[row.path] = live;
  }
  return { evidence, missing };
}

/** `+N/−M` пути от коммита последней сверки до рабочего дерева; пусто, если git не знает. */
function diffStat(root, sinceCommit, rel) {
  if (!sinceCommit) return '';
  const run = spawnSync('git', ['-C', root, 'diff', '--numstat', sinceCommit, '--', rel], { encoding: 'utf8' });
  const [add, del] = String(run.stdout || '').trim().split(/\s+/);
  return add && del && add !== '-' ? ` +${add}/−${del}` : '';
}

/**
 * Вопрос оператору «файлы фичи изменились с последней сверки — отметить как сверенные?».
 * Факты считает движок: пути и их sha256, ±строк от коммита сверки, задетый Canon, пробы фичи.
 * Улики — ровно те хеши, что увидит оператор: сдвиг после ответа сверку не пройдёт.
 * @param {string} root
 * @param {string[]} featureIds
 * @returns {{ targets: string[], evidence: Record<string, Record<string, string>>, question: string, notes: string[] }}
 */
export function featureSealQuestion(root, featureIds) {
  const p = armoryPaths(root);
  const sealCommit = gitLines(root, ['log', '-1', '--format=%h', '--', normPath(path.relative(root, p.sourcesJsonl))])[0] || null;
  const canonRules = readCanon(root).rules.filter((r) => !r.scope.includes('global'));
  const criteria = readJson(p.baselineIndex, { criteria: [] }).criteria || [];
  const titles = new Map(listFeatures(root).map((f) => [f.id, f.title]));
  const targets = [];
  const evidence = {};
  const notes = [];
  const lines = [];
  for (const id of featureIds) {
    const { evidence: ev, missing } = featureSealEvidence(root, id);
    if (missing.length) notes.push(`${id}: звено исчезло [${missing.join(', ')}] — сверкой не лечится, нужен \`feature unref\` или \`feature remove\``);
    const paths = Object.keys(ev);
    if (!paths.length) continue;
    targets.push(id);
    evidence[id] = ev;
    const canon = canonRules.filter((r) => paths.some((rel) => matchScope(rel, r.scope))).map((r) => r.id);
    const probes = [...new Set(criteria.filter((c) => c.featureId === id && c.probeRef).map((c) => normPath(c.probeRef)))];
    lines.push(`- **${id}**${titles.get(id) ? ` (${titles.get(id)})` : ''}: ${paths.map((rel) => `\`${rel}\`${diffStat(root, sealCommit, rel)}`).join(', ')}`);
    lines.push(`  Риски: ${canon.length ? `задет Canon [${canon.join(', ')}] — проверь, что правило соблюдено` : 'Canon не задет'}; ${probes.length
      ? `пробы фичи [${probes.join(', ')}] — их прогон покажет, держится ли поведение`
      : 'проб у фичи нет — изменения автоматически не проверены'}.`);
  }
  const question = targets.length ? [
    `Армори: файлы ${targets.length > 1 ? 'фич' : 'фичи'} изменились с последней сверки${sealCommit ? ` (${sealCommit})` : ''}. Отметить как сверенные?`,
    ...lines,
    'Да — запомню текущее состояние этих файлов как сверенное: фича та же. Нет — расхождение останется видимым.',
    'Ответ: `1` — да · `2` — нет · `3` — покажи дифф',
  ].join('\n') : '';
  return { targets, evidence, question, notes };
}

/** Пути среза задачи, которые можно выровнять после сверки цепочки. Baseline и чужие задачи не входят. */
export function slicePaths(root, taskId, rows) {
  const task = readTaskMeta(root, taskId);
  if (!task) return [];
  return rows.filter((row) => {
    if (!row.seal || row.missing) return false;
    if (row.neighbor || row.link === 'baseline') return false;
    if (row.owner && row.owner !== task.id) return false;
    if (row.link === 'overlay' || row.link === 'probe') return row.owner === task.id;
    if (row.link === 'triad') return (task.featureRefs || []).includes(row.feature);
    if (row.link === 'code' || row.link === 'doc') {
      const inScope = (task.scope || []).some((pat) => matchScope(row.path, [pat]));
      const ownFeature = Boolean(row.feature && (task.featureRefs || []).includes(row.feature));
      return inScope || ownFeature;
    }
    return false;
  }).map((row) => row.path);
}
