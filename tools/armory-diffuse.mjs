/**
 * @fileoverview Исполнение проб, система боли (`failures.json`), двухтактная диффузия и архивация.
 *
 * Универсальный контракт пробы:
 *   - `node <probe.mjs>` (или команда с тем же контрактом);
 *   - `exit 0`  -> PASS (в отчёт боли НЕ попадает);
 *   - `exit != 0` -> FAIL -> записывается в `.armory/state/<taskId>/failures.json`
 *     с `signalKind: 'probe_fail' | 'conflict'`.
 */
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import {
  annotateCriterion,
  classifyProbeOutput,
  dirtyPaths,
  resolveRedGreen,
  runProbeFile,
  warnLegacyCoverage,
  warnProbeHygiene,
} from './armory-honesty.mjs';
import {
  buildDossier,
  featureForProbe,
  featureKey,
  lookupVerdict,
  recordVerdict,
} from './armory-optics.mjs';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  FailuresReport,
  checkArmory,
} from '../schema/armory.mjs';
import {
  appendJsonl,
  armoryPaths,
  ensureArmoryLayout,
  formatArmoryXml,
  isDir,
  isFile,
  linkDodsToFeature,
  matchScope,
  normPath,
  nowIso,
  readCanon,
  sha256File,
  readFailures,
  readArmoryConfig,
  readJson,
  readSession,
  recordHitlDecision,
  releaseTaskSessions,
  readSourcesIndex,
  readTaskMeta,
  resolveCliRoot,
  resolveSessionId,
  syncFactoryEvent,
  syncFactoryRole,
  syncFactoryTask,
  writeJson,
  writeSession,
  writeTaskMeta,
  renderRefusal,
} from './armory-core.mjs';
import { computeImpact, formatPruneLine, rebuildGraph, syncSourcesSnapshot, syncTriadGraph } from './armory-graph.mjs';
import { attachDeltaToFeature, computeDelta, markIndexedAtHead, readIndex } from './armory-index.mjs';
import { tamperBlock } from './armory-protect.mjs';
import { makeTraversalFilter } from './armory-overrides.mjs';
import { docDrift, noteDocDrift } from './armory-docs.mjs';
import { checkTransition } from './armory-fsm.mjs';

function die(msg, code = 2) {
  console.error(renderRefusal(msg));
  process.exit(code);
}

/** Гейт FSM для run / diffuse / reject / archive. */
function guardTransition(meta, event, opts) {
  const err = checkTransition(meta, event, opts);
  if (err) die(err);
}

/** Запуск одной пробы по её пути относительно `root`. */
function executeProbe(root, probeRel, meta = {}) {
  const abs = path.isAbsolute(probeRel) ? probeRel : path.join(root, probeRel);
  if (!isFile(abs)) {
    return {
      ok: false,
      failure: {
        testId: meta.testId || path.basename(probeRel),
        probe: normPath(probeRel),
        signalKind: 'probe_fail',
        scope: meta.scope || [],
        dodId: meta.dodId || null,
        featureId: meta.featureId || null,
        reviewScope: meta.reviewScope || [],
        expected: 'существующий скрипт пробы',
        actual: `файл пробы не найден: ${normPath(probeRel)}`,
      },
    };
  }

  const r = spawnSync(process.execPath, [abs], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, ARMORY_ROOT: root },
  });
  return finishProbe(r.status, r.stdout || '', r.stderr || '', probeRel, meta);
}

/** Тот же разбор, что у синхронного запуска. Нужен параллельному пулу. */
function finishProbe(status, stdout, stderr, probeRel, meta) {
  const judged = classifyProbeOutput(status, stdout, stderr);
  if (judged.klass === 'pass') return { ok: true, failure: null, judged };

  const rawOut = (`${stdout}\n${stderr}`).trim();
  let parsed = null;
  const lastLine = rawOut.split(/\r?\n/).filter(Boolean).pop() || '';
  if (lastLine.startsWith('{')) {
    try { parsed = JSON.parse(lastLine); } catch { parsed = null; }
  }
  return {
    ok: false,
    failure: {
      testId: parsed?.testId || meta.testId || path.basename(probeRel, path.extname(probeRel)),
      probe: normPath(probeRel),
      signalKind: parsed?.signalKind === 'conflict'
        ? 'conflict'
        : (judged.klass === 'probe_error' ? 'probe_error' : (meta.signalKind || 'probe_fail')),
      scope: meta.scope || [],
      dodId: parsed?.dodId || meta.dodId || null,
      featureId: parsed?.featureId || meta.featureId || null,
      reviewScope: meta.reviewScope || [],
      expected: parsed?.expected || meta.expected || 'exit 0 (PASS)',
      actual: parsed?.actual || rawOut.slice(0, 280) || `exit ${status}`,
    },
  };
}

function probeLimit(root) {
  const cfg = readArmoryConfig(root).probes?.concurrency;
  if (cfg) return cfg;
  return Math.max(1, (os.cpus()?.length || 2) - 1);
}

function executeProbeAsync(root, probeRel, meta = {}) {
  const abs = path.isAbsolute(probeRel) ? probeRel : path.join(root, probeRel);
  if (!isFile(abs)) return Promise.resolve(executeProbe(root, probeRel, meta));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [abs], { cwd: root, env: { ...process.env, ARMORY_ROOT: root } });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 60000);
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve(finishProbe(status, stdout, stderr, probeRel, meta));
    });
  });
}

/** Isolated-пробы пачкой, остальные подряд. Отчёт в порядке разметки. */
async function runProbeQueue(root, items) {
  const groups = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (item.isolated && last?.isolated) last.items.push(item);
    else groups.push({ isolated: Boolean(item.isolated), items: [item] });
  }
  const ordered = [];
  const settle = async (item) => {
    const owner = featureForProbe(root, item.probe);
    const key = owner ? featureKey(root, owner) : null;
    const cached = owner ? lookupVerdict(root, owner, key, item.probe) : null;
    if (cached?.passed) return { item, result: { ok: true, failure: null }, owner, key, cached: true };
    const result = item.isolated
      ? await executeProbeAsync(root, item.probe, item)
      : executeProbe(root, item.probe, item);
    return { item, result, owner, key, cached: false };
  };
  for (const group of groups) {
    if (!group.isolated) {
      for (const item of group.items) ordered.push(await settle(item));
      continue;
    }
    const limit = Math.min(probeLimit(root), group.items.length);
    const bucket = new Array(group.items.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < group.items.length) {
        const index = cursor;
        cursor += 1;
        bucket[index] = await settle(group.items[index]);
      }
    };
    await Promise.all(Array.from({ length: limit }, () => worker()));
    ordered.push(...bucket);
  }
  return ordered;
}

/** Сбор и запуск проб задачи (и затронутых проб baseline, если указано). */
export async function runTaskProbes(root, taskId, { includeBaseline = false } = {}) {
  const p = armoryPaths(root);
  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`задача ${taskId} не найдена`);

  const dodDoc = readJson(path.join(p.tasksDir, taskId, 'dod.json'), { criteria: [] });
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const probesToRun = [];
  const seenProbe = new Set();

  for (const c of dodDoc.criteria || []) {
    if (c.probeRef && !seenProbe.has(c.probeRef)) {
      seenProbe.add(c.probeRef);
      probesToRun.push({
        probe: c.probeRef,
        testId: `${taskId}:${c.id}`,
        dodId: c.id,
        featureId: c.featureId,
        scope: c.scope || meta.scope,
        reviewScope: c.reviewScope || [],
        signalKind: 'probe_fail',
        isolated: Boolean(c.isolated),
      });
    }
  }

  // Также подхватываем все `.mjs` прямо из `tasks/<id>/probes/`, если они не привязаны вручную.
  const taskProbesDir = path.join(p.tasksDir, taskId, 'probes');
  if (isDir(taskProbesDir)) {
    for (const f of fs.readdirSync(taskProbesDir).filter((x) => /\.m?js$/i.test(x))) {
      const rel = normPath(path.relative(root, path.join(taskProbesDir, f)));
      if (!seenProbe.has(rel)) {
        seenProbe.add(rel);
        probesToRun.push({ probe: rel, testId: `${taskId}:${f}`, scope: meta.scope, signalKind: 'probe_fail' });
      }
    }
  }

  if (includeBaseline) {
    for (const c of baseline.criteria || []) {
      if (c.shadowedBy) continue;
      if (c.probeRef && !seenProbe.has(c.probeRef)) {
        seenProbe.add(c.probeRef);
        // Падение затронутой или чужой пробы baseline в диффузии — сигнал конфликта или регрессии.
        const touched = (c.scope || []).some((s) => meta.scope.some((ms) => matchScope(ms, [s]) || matchScope(s, [ms])));
        probesToRun.push({
          probe: c.probeRef,
          testId: `BASELINE:${c.id}`,
          dodId: c.id,
          featureId: c.featureId,
          scope: c.scope || [],
          reviewScope: c.reviewScope || [],
          signalKind: touched ? 'conflict' : 'probe_fail',
        });
      }
    }
  }

  let passed = 0;
  const failures = [];
  const activeProbes = [];
  const treeBefore = dirtyPaths(root);
  const cacheHits = [];
  const settled = await runProbeQueue(root, probesToRun);
  for (const row of settled) {
    if (row.cached) cacheHits.push(row.owner);
    activeProbes.push({ testId: row.item.testId, probe: row.item.probe, dodId: row.item.dodId || null, ok: row.result.ok, cached: Boolean(row.cached) });
    if (row.result.ok) {
      passed += 1;
      if (row.owner && !row.cached) recordVerdict(root, { featureId: row.owner, key: row.key, passed: true, probe: row.item.probe, exitCode: 0 });
    } else {
      if (row.owner && !row.cached) recordVerdict(root, { featureId: row.owner, key: row.key, passed: false, probe: row.item.probe, exitCode: 1 });
      failures.push(row.result.failure);
    }
  }
  warnProbeHygiene(root, treeBefore, dirtyPaths(root), taskId);
  warnLegacyCoverage(root, dodDoc.criteria || []);
  const shadowedProbes = (baseline.criteria || [])
    .filter((c) => c.shadowedBy)
    .map((c) => ({ dodId: c.id, probe: c.probeRef, shadowedBy: c.shadowedBy }));

  const report = checkArmory(FailuresReport, {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    taskId,
    checkedAt: nowIso(),
    layer: includeBaseline ? 'all' : 'task',
    stale: false,
    staleReason: '',
    staleAt: null,
    passed,
    failed: failures.length,
    failures,
  }, `failures:${taskId}`);
  if (!report.ok) die(report.issues.join('; '));

  writeJson(path.join(p.stateDir, taskId, 'failures.json'), report.data);
  writeJson(path.join(p.stateDir, taskId, 'active-set.json'), {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    taskId,
    checkedAt: report.data.checkedAt,
    active: activeProbes,
    shadowed: shadowedProbes,
  });

  // Автоматически помечаем как verified только критерии с coverage=full, у которых проба прошла PASS.
  // Критерии с coverage=partial|manual или без пробы требуют явной вычитки на Такте 2 (diffuser/coordinator).
  let dodChanged = false;
  for (const c of dodDoc.criteria || []) {
    if (c.probeRef) {
      const probeRes = activeProbes.find((x) => x.probe === c.probeRef);
      if (probeRes) {
        const view = annotateCriterion(root, c, dodDoc.criteria || []);
        if (probeRes.ok && view.coverage === 'full' && !c.verified) {
          c.verified = true;
          c.verifiedBy = 'probe';
          dodChanged = true;
        } else if (!probeRes.ok && c.verified) {
          c.verified = false;
          c.verifiedBy = null;
          dodChanged = true;
        }
      }
    }
  }
  if (dodChanged) writeJson(path.join(p.tasksDir, taskId, 'dod.json'), dodDoc);

  return { ...report.data, cachedFrom: [...new Set(cacheHits)] };
}

// ---------- run / pain ----------

/** Фичи, чьи пробы засчитаны из кеша вердиктов: атрибут сигнала, а не строка вне тега. */
function cachedAttr(report) {
  return report.cachedFrom?.length ? { cached: report.cachedFrom.join(',') } : {};
}

export async function cmdRun(args) {
  const root = resolveCliRoot(args);
  ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('run: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`run: задача ${taskId} не найдена`);
  guardTransition(meta, 'run');
  if (meta.phase === 'propose') {
    writeTaskMeta(root, { ...meta, phase: 'implement' });
  }

  const report = await runTaskProbes(root, taskId, { includeBaseline: Boolean(args.all) });
  if (s) {
    writeSession(root, {
      ...s,
      taskId,
      phase: meta.phase === 'propose' ? 'implement' : s.phase,
      editsSinceLastRun: 0,
      lastCheckAt: nowIso(),
    });
  }
  syncFactoryEvent(root, 'armory.pain', s?.role || 'dev', taskId, {
    passed: report.passed,
    failed: report.failed,
    summary: `run ${taskId}: pass=${report.passed} fail=${report.failed}`,
  });

  if (report.failed > 0) {
    console.log(formatArmoryXml('pain', { task: taskId, passed: report.passed, failed: report.failed, ...cachedAttr(report), look: `.armory/state/${taskId}/failures.json` },
      report.failures.map((f) => `- [${f.signalKind}] ${f.testId} (${f.probe}): expected="${f.expected}" actual="${f.actual}"`).join('\n')));
    process.exit(1);
  }
  console.log(formatArmoryXml('run', { task: taskId, passed: report.passed, failed: 0, ...cachedAttr(report), look: `.armory/state/${taskId}/failures.json` }, `PASS (${report.passed} проб)`));
}

export function cmdPain(args) {
  const root = resolveCliRoot(args);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('pain: нужен --task <id>');

  const rep = readFailures(root, taskId);
  const lookFile = `.armory/state/${taskId}/failures.json`;
  if (!rep) {
    console.log(formatArmoryXml('pain', { task: taskId, failed: 0, look: lookFile }, 'Отчёт failures.json ещё не собирался — запусти `armory run`'));
    return;
  }
  if (rep.failed === 0) {
    console.log(formatArmoryXml('pain', { task: taskId, passed: rep.passed, failed: 0, stale: Boolean(rep.stale), look: lookFile },
      rep.stale ? `Предыдущий прогон зелёный, но отчёт устарел (${rep.staleReason}) — перезапусти \`armory run\`` : 'Сбоев нет (failures = 0)'));
    return;
  }
  const files = [...new Set(rep.failures.flatMap((f) => f.scope || []))];
  const dossier = buildDossier(root, { files });
  console.log(formatArmoryXml('pain', { task: taskId, passed: rep.passed, failed: rep.failed, stale: Boolean(rep.stale), look: lookFile },
    `${rep.failures.map((f) => `- [${f.signalKind}] ${f.testId} dod=${f.dodId || '—'} probe=${f.probe}\n  expected: ${f.expected}\n  actual: ${f.actual}`).join('\n')}\n${dossier.text}`));
}

// ---------- двухтактная diffuse ----------

export async function cmdDiffuse(args) {
  const root = resolveCliRoot(args);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('diffuse: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`diffuse: задача ${taskId} не найдена`);
  guardTransition(meta, 'diffuse');

  // Такт 1: прогон тасковых проб + всех активных проб baseline/
  const rep = await runTaskProbes(root, taskId, { includeBaseline: true });
  if (rep.failed > 0) {
    const conflicts = rep.failures.filter((f) => f.signalKind === 'conflict');
    const body = [
      `Такт 1 (пробы baseline + task) ПРОВАЛЕН: passed=${rep.passed}, failed=${rep.failed} (conflicts=${conflicts.length})`,
      ...rep.failures.map((f) => `- [${f.signalKind}] ${f.testId} (${f.probe}): ${f.actual}`),
      buildDossier(root, { files: [...new Set(rep.failures.flatMap((f) => f.scope || []))] }).text,
      conflicts.length ? 'Обнаружен конфликт с Baseline DoD — требуется правка или HITL-разбор (DoD vs DoD).' : '',
    ].filter(Boolean).join('\n');
    console.log(formatArmoryXml('pain', { task: taskId, phase: 'diffuse', tact: 1, look: `.armory/state/${taskId}/failures.json` }, body));
    process.exit(1);
  }

  // Такт 2: при зелёных пробах — полная вычитка по ВСЕМ DoD, Canon (global + touched) и partial/manual reviewScope.
  const impact = computeImpact(root, { taskId });
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const dodFile = path.join(p.tasksDir, taskId, 'dod.json');
  const dodDoc = readJson(dodFile, { criteria: [] });
  const reviewerRole = s?.role || 'diffuser';

  // Подтверждение ручных/частичных DoD по результатам вычитки: `--verify-dod DOD-1,DOD-2` или `--confirm-review`
  const verifyIds = new Set(
    args['verify-dod'] && args['verify-dod'] !== true
      ? String(args['verify-dod']).split(',').map((x) => x.trim()).filter(Boolean)
      : [],
  );
  const confirmAll = Boolean(args['confirm-review']);
  let dodUpdated = false;
  for (const c of dodDoc.criteria || []) {
    if (confirmAll || verifyIds.has(c.id)) {
      c.verified = true;
      c.verifiedBy = c.verifiedBy || reviewerRole;
      if (args.note && args.note !== true) c.verifyNote = String(args.note);
      dodUpdated = true;
    }
  }
  if (dodUpdated) writeJson(dodFile, dodDoc);

  const reviewItems = [
    ...impact.touchedBaseline.filter((c) => !c.shadowedBy && annotateCriterion(root, c, baseline.criteria || []).coverage !== 'full'),
    ...(dodDoc.criteria || []).filter((c) => annotateCriterion(root, c, dodDoc.criteria || []).coverage !== 'full'),
  ];

  // Опциональное ослепление/вытеснение нижней пробы верхней: `--shadow BASELINE_DOD:NEW_DOD`
  const shadowedReport = [...meta.shadowedReport];
  const hitl = [];
  if (args.shadow && args.shadow !== true) {
    const [baseDodId, newDodId] = String(args.shadow).split(':').map((x) => x.trim());
    const baseItem = (baseline.criteria || []).find((c) => c.id === baseDodId);
    const newItem = (dodDoc.criteria || []).find((c) => c.id === newDodId);
    if (!baseItem || !newItem) die(`diffuse --shadow: не найден DoD (${baseDodId} или ${newDodId})`);
    if (baseItem.featureId !== newItem.featureId && !args['hitl-approve']) {
      die(`HITL STOP (DoD vs DoD): ${baseDodId} (${baseItem.featureId}) и ${newDodId} (${newItem.featureId}) относятся к разным требованиям; без --hitl-approve ослепление запрещено`, 3);
    }
    shadowedReport.push({
      baselineProbe: baseItem.probeRef || 'none',
      baselineDodId: baseItem.id,
      replacedByProbe: newItem.probeRef || 'none',
      newDodId: newItem.id,
      reason: String(args.reason && args.reason !== true ? args.reason : 'верхняя проба полностью покрывает нижний сценарий без удара по исходному DoD'),
      approvedBy: args['hitl-approve'] ? 'hitl' : 'auto_coexist',
      at: nowIso(),
    });
    if (args['hitl-approve']) {
      hitl.push(recordHitlDecision(root, {
        kind: 'shadow_approve', decision: 'allow', target: `${baseDodId}:${newDodId}`, note: shadowedReport[shadowedReport.length - 1].reason,
      }, { role: reviewerRole, taskId, writeMeta: false }));
    }
  }

  // Единый гейт доски: при `--confirm-review` в done переходят ТОЛЬКО слайсы, уже доведённые исполнителем до `review`,
  // и у которых все DoD подтверждены (никаких прыжков todo -> done ни в одном профиле).
  const slices = [...(meta.slices || [])];
  if (confirmAll) {
    for (let i = 0; i < slices.length; i++) {
      const sl = slices[i];
      if (sl.status === 'review') {
        const allOk = sl.dodIds.every((did) => (dodDoc.criteria || []).some((c) => c.id === did && c.verified));
        if (allOk) {
          slices[i] = { ...sl, status: 'done' };
          syncFactoryTask(root, `${taskId}:${sl.id}`, 'done', reviewerRole, 'diffuse tact2 verified');
        }
      }
    }
  }

  const nextMeta = writeTaskMeta(root, {
    ...meta,
    phase: 'diffuse',
    slices,
    canonRefs: impact.touchedCanon.map((r) => r.id),
    blastRadius: impact.touchedBaseline.map((c) => c.id),
    shadowedReport,
    hitlDecisions: [...(meta.hitlDecisions || []), ...hitl],
  });
  if (s) writeSession(root, { ...s, taskId, phase: 'diffuse', lastCheckAt: nowIso() });
  syncFactoryEvent(root, 'armory.diffuse', reviewerRole, taskId, {
    tact: 2,
    passed: rep.passed,
    canonCount: impact.touchedCanon.length,
    reviewCount: reviewItems.length,
    summary: `diffuse ${taskId}: tact1 PASS (${rep.passed}), tact2 review items=${reviewItems.length}`,
  });

  const unverified = (dodDoc.criteria || []).filter((c) => !c.verified);
  const openSlices = slices.filter((sl) => sl.status !== 'done');
  const notInReview = openSlices.filter((sl) => sl.status !== 'review');
  const dodChecklist = (dodDoc.criteria || []).map((c) => {
    const view = annotateCriterion(root, c, dodDoc.criteria || []);
    return `  - [${c.verified ? `VERIFIED:${c.verifiedBy || 'ok'}` : 'NEEDS_REVIEW'}] ${c.id} (${view.coverage}, ${view.strength}): ${c.statement}`;
  });
  const tact2Lines = [
    `Такт 1 PASS: ${rep.passed} проб (task + baseline) зелёные${rep.cachedFrom.length ? `, из кеша: ${rep.cachedFrom.join(', ')}` : ''}.`,
    `Такт 2 (вычитка и сверка по ВСЕМ DoD):`,
    ...dodChecklist,
    `  Canon (global + touched, ${impact.touchedCanon.length}): ${impact.touchedCanon.map((r) => `${r.id}(${r.title})`).join(', ') || 'нет'}`,
    `  Partial/Manual reviewScope (${reviewItems.length}): ${reviewItems.map((c) => `${c.id}[${annotateCriterion(root, c, dodDoc.criteria || []).coverage}]: ${(c.reviewScope || c.scope).join(',')}`).join(' ; ') || 'нет'}`,
    shadowedReport.length ? `  Shadowed probes (${shadowedReport.length}): ${shadowedReport.map((x) => `${x.baselineDodId}->${x.newDodId}`).join(', ')}` : '',
    ...docDrift(root, meta.featureRefs || []).map((line) => `  doc-drift: ${line}`),
    notInReview.length
      ? `Слайсы не переведены в review: [${notInReview.map((x) => `${x.id}:${x.status}`).join(', ')}] — сначала сдвинь по доске (\`slice status --task ${taskId} --slice all --status review\`) или верни в dev: \`armory reject --task ${taskId} --reason "..."\``
      : (unverified.length || openSlices.length
        ? `Нужна допроверка или возврат: unverified_dod=[${unverified.map((c) => c.id).join(',')}], open_slices=[${openSlices.map((x) => `${x.id}:${x.status}`).join(',')}]. Подтверди \`diffuse --confirm-review\` или верни в dev: \`armory reject --task ${taskId} --reason "..."\``
        : `Все DoD и слайсы подтверждены. Готово к archive: node tools/armory.mjs archive --task ${taskId}`),
  ].filter(Boolean);
  console.log(formatArmoryXml('diffuse', {
    task: taskId,
    phase: nextMeta.phase,
    tact: 2,
    status: unverified.length || openSlices.length ? 'needs_review' : 'ready_to_archive',
    look: `armory_spec/tasks/${taskId}/dod.json`,
  }, tact2Lines.join('\n')));
}

// ---------- reject (возврат с приёмки по доске обратно в dev) ----------

export function cmdReject(args) {
  const root = resolveCliRoot(args);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  const reason = String(args.reason && args.reason !== true ? args.reason : '').trim();
  if (!taskId || !reason) die('reject: нужны --task <id> и --reason "<что не сошлось>"');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`reject: задача ${taskId} не найдена`);
  guardTransition(meta, 'reject');

  const targetSlice = args.slice && args.slice !== true ? String(args.slice) : null;
  const targetDod = args.dod && args.dod !== true ? String(args.dod) : null;
  const dodFile = path.join(p.tasksDir, taskId, 'dod.json');
  const dodDoc = readJson(dodFile, { schemaVersion: ARMORY_SCHEMA_VERSION, taskId, criteria: [] });

  // Сбрасываем verified у спорного DoD (или всех, если конкретный не указан)
  const affectedDodIds = new Set();
  for (const c of dodDoc.criteria || []) {
    if (!targetDod || c.id === targetDod) {
      c.verified = false;
      c.verifiedBy = null;
      c.verifyNote = reason;
      affectedDodIds.add(c.id);
    }
  }
  writeJson(dodFile, dodDoc);

  // Возвращаем слайсы (review/done -> doing) — в .factory/ это честно учтётся как rework
  const slices = [...(meta.slices || [])];
  const reopened = [];
  for (let i = 0; i < slices.length; i++) {
    const sl = slices[i];
    const matchSlice = targetSlice ? sl.id === targetSlice : (!targetDod || sl.dodIds.some((d) => affectedDodIds.has(d)));
    if (matchSlice && sl.status !== 'doing') {
      slices[i] = { ...sl, status: 'doing' };
      reopened.push(sl.id);
      syncFactoryTask(root, `${taskId}:${sl.id}`, 'doing', s?.role || 'diffuser', `reject: ${reason}`);
    }
  }

  writeTaskMeta(root, { ...meta, phase: 'implement', slices });

  // Фиксируем отбивку в failures.json (вектор боли), handoffs.jsonl и возвращаем шапку в dev
  const prevRep = readFailures(root, taskId);
  const rejectItem = {
    testId: `REVIEW_REJECT:${targetDod || targetSlice || taskId}`,
    probe: 'review:dod-checklist',
    signalKind: 'probe_fail',
    scope: meta.scope,
    dodId: targetDod || null,
    featureId: meta.featureRefs[0] || null,
    reviewScope: meta.scope,
    expected: 'Выполнение всех DoD на вычитке',
    actual: reason,
  };
  const nextFailures = [...(prevRep?.failures || []), rejectItem];
  writeJson(path.join(p.stateDir, taskId, 'failures.json'), {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    taskId,
    checkedAt: nowIso(),
    layer: prevRep?.layer || 'all',
    stale: false,
    staleReason: '',
    staleAt: null,
    passed: prevRep?.passed || 0,
    failed: nextFailures.length,
    failures: nextFailures,
  });

  const busText = `REJECT ${taskId} (${targetDod || targetSlice || 'DoD'}): ${reason}`;
  appendJsonl(path.join(p.busDir, `${s?.sessionId || 'diffuser'}.jsonl`), {
    ts: nowIso(),
    fromWorker: s?.sessionId || 'diffuser',
    fromRole: s?.role || 'diffuser',
    toRole: 'dev',
    taskId,
    text: busText,
    readBy: [],
  });

  appendJsonl(path.join(p.tasksDir, taskId, 'handoffs.jsonl'), {
    ts: nowIso(),
    fromRole: s?.role || 'diffuser',
    toRole: 'dev',
    done: `Вычитка выявила расхождение (${targetDod || targetSlice || 'DoD'})`,
    need: reason,
    questions: [],
  });

  if (s) {
    writeSession(root, { ...s, role: 'dev', taskId, phase: 'implement', activeSkill: 'armory-dev', seq: (s.seq || 0) + 1, lastJournalAt: nowIso() });
  }
  syncFactoryRole(root, 'dev', `reject -> return to dev: ${reason}`, 'self');
  syncFactoryEvent(root, 'armory.pain', s?.role || 'diffuser', taskId, {
    rejected: true,
    reopened,
    reason,
    summary: `reject ${taskId} -> dev (${reason})`,
  });

  console.log(formatArmoryXml('pain', { task: taskId, phase: 'implement', role: 'dev', rejected: 'true', look: `.armory/state/${taskId}/failures.json` },
    `Приёмка отклонила ${taskId} (слайсы -> doing: ${reopened.join(',') || '—'}).\nПричина: ${reason}\nРоль возвращена в dev.`));
}

// ---------- archive / promote + сжатие в goals/ ----------

export function cmdArchive(args) {
  const root = resolveCliRoot(args);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('archive: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`archive: задача ${taskId} не найдена`);
  const archiveTamper = tamperBlock(root, 'archive', taskId);
  if (archiveTamper) die(archiveTamper);
  const archiveProfile = s?.profile || (s ? (s.strict ? 'strict' : 'balanced') : 'balanced');
  guardTransition(meta, 'archive', { relaxed: archiveProfile === 'relaxed' || Boolean(args.force) });
  const rep = readFailures(root, taskId);
  if (rep && rep.failed > 0) die(`archive: у задачи ${taskId} есть ${rep.failed} непройденных проб/отклонений в failures.json`);
  if (rep && rep.stale) die(`archive: отчёт проб ${taskId} устарел (${rep.staleReason}) — перепрогони \`node tools/armory.mjs diffuse --task ${taskId}\``);

  const taskDir = path.join(p.tasksDir, taskId);
  const dodDoc = readJson(path.join(taskDir, 'dod.json'), { criteria: [] });
  const profile = s?.profile || (s ? (s.strict ? 'strict' : 'balanced') : 'balanced');
  // Регламент приёмки единый для всех рабочих профилей (strict и balanced):
  // в archive допускается только задача с нарезанными слайсами (>0), все слайсы в done и все DoD подтверждены.
  if (profile !== 'relaxed' && !args.force) {
    if (!(meta.slices || []).length) {
      die(`archive (${profile}): у задачи ${taskId} 0 слайсов — задача без декомпозиции не может быть принята.`);
    }
    const unverified = (dodDoc.criteria || []).filter((c) => !c.verified).map((c) => c.id);
    if (unverified.length) {
      die(`archive (${profile}): не подтверждена вычитка по DoD [${unverified.join(', ')}]. Проведи \`diffuse --confirm-review\` (или \`--verify-dod\`), либо отклони в dev через \`armory reject\``);
    }
    const openSlices = (meta.slices || []).filter((sl) => sl.status !== 'done').map((sl) => `${sl.id}:${sl.status}`);
    if (openSlices.length) {
      die(`archive (${profile}): не все слайсы закрыты в done [${openSlices.join(', ')}]. Сдвинь их в review (\`slice status --slice all --status review\`) и подтверди \`diffuse --confirm-review\`, либо верни в dev через \`armory reject\``);
    }
  }
  const baseline = readJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });

  // 1. Вытесняем ослеплённые пробы в history/ (если есть shadowedReport).
  for (const sh of meta.shadowedReport || []) {
    const bIdx = baseline.criteria.findIndex((c) => c.id === sh.baselineDodId);
    if (bIdx >= 0) baseline.criteria[bIdx].shadowedBy = sh.newDodId;
    if (sh.baselineProbe && sh.baselineProbe !== 'none') {
      const srcProbe = path.join(root, sh.baselineProbe);
      if (isFile(srcProbe)) {
        const dstProbe = path.join(p.historyDir, `${taskId}__${path.basename(sh.baselineProbe)}`);
        fs.copyFileSync(srcProbe, dstProbe);
        fs.unlinkSync(srcProbe);
      }
    }
  }

  // 2. Переносим DoD и пробы задачи в baseline/.
  for (const c of dodDoc.criteria || []) {
    let nextProbeRef = c.probeRef;
    if (c.probeRef && isFile(path.join(root, c.probeRef))) {
      const dst = path.join(p.baselineProbes, `${taskId}__${path.basename(c.probeRef)}`);
      fs.copyFileSync(path.join(root, c.probeRef), dst);
      nextProbeRef = normPath(path.relative(root, dst));
    }
    let redGreen = c.redGreen === true;
    if (c.probeRef && isFile(path.join(root, c.probeRef))) {
      const hash = sha256File(path.join(root, c.probeRef));
      const shot = (meta.probeEvidence || []).find((item) => item.probe === normPath(c.probeRef));
      const ran = runProbeFile(root, c.probeRef);
      redGreen = resolveRedGreen(shot, hash, ran.exitCode);
    }
    const merged = { ...c, probeRef: nextProbeRef, redGreen };
    const idx = baseline.criteria.findIndex((x) => x.id === merged.id);
    if (idx >= 0) baseline.criteria[idx] = merged; else baseline.criteria.push(merged);
  }
  baseline.updatedAt = nowIso();
  writeJson(p.baselineIndex, baseline);
  const dodsByFeature = new Map();
  for (const c of dodDoc.criteria || []) {
    if (c.featureId) dodsByFeature.set(c.featureId, [...(dodsByFeature.get(c.featureId) || []), c.id]);
  }
  for (const [featureId, ids] of dodsByFeature) linkDodsToFeature(root, featureId, ids);

  // 3. Сжимаем контекст задачи в HLD-итог armory_spec/goals/<taskId>.md.
  const decisionsPath = path.join(taskDir, 'decisions.md');
  const decisionsRaw = isFile(decisionsPath) ? fs.readFileSync(decisionsPath, 'utf8').trim() : '';
  const goalMd = [
    `# Goal Summary: ${meta.id} — ${meta.title}`,
    '',
    `- **Дата архивации:** ${nowIso()}`,
    `- **Затронутый scope:** ${meta.scope.join(', ') || '—'}`,
    `- **Canon refs:** ${meta.canonRefs.join(', ') || '—'}`,
    '',
    '## Принятые критерии (Baseline DoD)',
    ...(dodDoc.criteria || []).map((c) => `- **${c.id}** (${c.featureId}, ${c.coverage}): ${c.statement}${c.probeRef ? ` → \`${c.probeRef}\`` : ''}`),
    '',
    ...(meta.shadowedReport.length ? [
      '## Вытесненные/ослеплённые пробы (`history/`)',
      ...meta.shadowedReport.map((x) => `- \`${x.baselineDodId}\` (${x.baselineProbe}) вытеснена \`${x.newDodId}\` (${x.replacedByProbe}): ${x.reason} [${x.approvedBy}]`),
      '',
    ] : []),
    '## Ключевые решения (сжатый итог)',
    decisionsRaw ? decisionsRaw.split(/\r?\n/).slice(0, 30).join('\n') : '_Дополнительных записей нет._',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(p.goalsDir, `${taskId}.md`), goalMd, 'utf8');

  // 4. Перемещаем папку задачи в tasks/archive/<taskId>/.
  const archivedMeta = { ...meta, phase: 'archived', updatedAt: nowIso() };
  const archiveTarget = path.join(p.archiveDir, taskId);
  if (isDir(archiveTarget)) fs.rmSync(archiveTarget, { recursive: true, force: true });
  fs.cpSync(taskDir, archiveTarget, { recursive: true });
  fs.rmSync(taskDir, { recursive: true, force: true });
  writeJson(path.join(archiveTarget, 'meta.json'), archivedMeta);

  if (isFile(p.sourcesFile)) {
    const delta = computeDelta(root);
    const known = readIndex(root).indexedAt;
    if (delta.ok && known && !delta.full) {
      const keep = makeTraversalFilter(root);
      const paths = delta.entries.filter((entry) => entry.type !== 'D').map((entry) => entry.path).filter((rel) => keep(rel));
      // Git-дельта от indexedAt тянет и правки, закоммиченные после прошлого archive; меняла файл задача или нет, видно только по хешу снимка.
      const sealedBefore = readSourcesIndex(root)?.files || {};
      syncSourcesSnapshot(root, { rehash: true, only: paths });
      const featureId = (dodDoc.criteria || []).map((c) => c.featureId).find(Boolean);
      // К фиче идёт только дельта задачи: служебные файлы оверлея и чужие правки в скоупе нет.
      const taskPaths = paths.filter((rel) => matchScope(rel, meta.scope || [])
        && sealedBefore[rel]?.sha256 !== sha256File(path.join(root, rel)));
      if (featureId && taskPaths.length) {
        try { attachDeltaToFeature(root, featureId, taskPaths); } catch { /* фичи нет — архив не останавливаем */ }
      }
    } else {
      syncSourcesSnapshot(root, { rehash: true });
    }
    try { markIndexedAtHead(root); } catch { /* не git */ }
  }
  const pruneRes = rebuildGraph(root);
  if (pruneRes.removed.length || pruneRes.drafted.length) console.log(formatPruneLine(pruneRes));
  releaseTaskSessions(root, taskId, { bySessionId: s?.sessionId, reason: 'ушла в архив' });
  syncFactoryEvent(root, 'armory.phase', s?.role || 'diffuser', taskId, {
    phase: 'archived',
    goalFile: `armory_spec/goals/${taskId}.md`,
    summary: `archived ${taskId} -> baseline + goals/${taskId}.md`,
  });
  const recordedAt = nowIso();
  appendJsonl(p.signalsFile, { at: recordedAt, taskId, kind: 'archive', note: 'задача закрыта, обучение не запускается' });
  appendJsonl(p.outcomesFile, { at: recordedAt, taskId, outcome: 'archived' });
  console.log(`archive: ${taskId} -> baseline (${(dodDoc.criteria || []).length} DoD), goal -> armory_spec/goals/${taskId}.md`);
  const drift = noteDocDrift(root, taskId, meta.featureRefs || []);
  if (drift) console.log(`doc-drift ${drift.id}: архив не ждёт эту цель`);
}
