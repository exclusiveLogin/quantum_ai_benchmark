/**
 * @fileoverview Исполнение проб, система боли (`failures.json`), двухтактная диффузия и архивация.
 *
 * Универсальный контракт пробы:
 *   - `node <probe.mjs>` (или команда с тем же контрактом);
 *   - `exit 0`  -> PASS (в отчёт боли НЕ попадает);
 *   - `exit != 0` -> FAIL -> записывается в `.armory/state/<taskId>/failures.json`
 *     с `signalKind: 'probe_fail' | 'conflict'`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  FailuresReport,
  checkArmory,
} from '../schema/armory.mjs';
import {
  armoryPaths,
  ensureArmoryLayout,
  formatArmoryXml,
  isDir,
  isFile,
  matchScope,
  normPath,
  nowIso,
  readCanon,
  readFailures,
  readJson,
  readSession,
  readTaskMeta,
  resolveArmoryRoot,
  resolveSessionId,
  syncFactoryEvent,
  writeJson,
  writeSession,
  writeTaskMeta,
} from './armory-core.mjs';
import { computeImpact, syncTriadGraph } from './armory-graph.mjs';

function die(msg, code = 2) {
  console.error('armory-diffuse: ' + msg);
  process.exit(code);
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
  if (r.status === 0) return { ok: true, failure: null };

  const rawOut = ((r.stdout || '') + '\n' + (r.stderr || '')).trim();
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
      signalKind: parsed?.signalKind === 'conflict' ? 'conflict' : (meta.signalKind || 'probe_fail'),
      scope: meta.scope || [],
      dodId: parsed?.dodId || meta.dodId || null,
      featureId: parsed?.featureId || meta.featureId || null,
      reviewScope: meta.reviewScope || [],
      expected: parsed?.expected || meta.expected || 'exit 0 (PASS)',
      actual: parsed?.actual || rawOut.slice(0, 280) || `exit ${r.status}`,
    },
  };
}

/** Сбор и запуск проб задачи (и затронутых проб baseline, если указано). */
export function runTaskProbes(root, taskId, { includeBaseline = false } = {}) {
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
  for (const item of probesToRun) {
    const r = executeProbe(root, item.probe, item);
    activeProbes.push({ testId: item.testId, probe: item.probe, dodId: item.dodId || null, ok: r.ok });
    if (r.ok) passed += 1;
    else failures.push(r.failure);
  }
  const shadowedProbes = (baseline.criteria || [])
    .filter((c) => c.shadowedBy)
    .map((c) => ({ dodId: c.id, probe: c.probeRef, shadowedBy: c.shadowedBy }));

  const report = checkArmory(FailuresReport, {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    taskId,
    checkedAt: nowIso(),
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
  return report.data;
}

// ---------- run / pain ----------

export function cmdRun(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('run: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`run: задача ${taskId} не найдена`);
  if (meta.phase === 'propose') {
    writeTaskMeta(root, { ...meta, phase: 'implement' });
  }

  const report = runTaskProbes(root, taskId, { includeBaseline: Boolean(args.all) });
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
    console.log(formatArmoryXml('pain', { task: taskId, passed: report.passed, failed: report.failed },
      report.failures.map((f) => `- [${f.signalKind}] ${f.testId} (${f.probe}): expected="${f.expected}" actual="${f.actual}"`).join('\n')));
    process.exit(1);
  }
  console.log(formatArmoryXml('run', { task: taskId, passed: report.passed, failed: 0 }, `PASS (${report.passed} проб)`));
}

export function cmdPain(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('pain: нужен --task <id>');

  const rep = readFailures(root, taskId);
  if (!rep) {
    console.log(formatArmoryXml('pain', { task: taskId, failed: 0 }, 'Отчёт failures.json ещё не собирался — запусти `armory run`'));
    return;
  }
  if (rep.failed === 0) {
    console.log(formatArmoryXml('pain', { task: taskId, passed: rep.passed, failed: 0 }, 'Сбоев нет (failures = 0)'));
    return;
  }
  console.log(formatArmoryXml('pain', { task: taskId, passed: rep.passed, failed: rep.failed },
    rep.failures.map((f) => `- [${f.signalKind}] ${f.testId} dod=${f.dodId || '—'} probe=${f.probe}\n  expected: ${f.expected}\n  actual: ${f.actual}`).join('\n')));
}

// ---------- двухтактная diffuse ----------

export function cmdDiffuse(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('diffuse: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`diffuse: задача ${taskId} не найдена`);

  // Такт 1: прогон тасковых проб + всех активных проб baseline/
  const rep = runTaskProbes(root, taskId, { includeBaseline: true });
  if (rep.failed > 0) {
    const conflicts = rep.failures.filter((f) => f.signalKind === 'conflict');
    const body = [
      `Такт 1 (пробы baseline + task) ПРОВАЛЕН: passed=${rep.passed}, failed=${rep.failed} (conflicts=${conflicts.length})`,
      ...rep.failures.map((f) => `- [${f.signalKind}] ${f.testId} (${f.probe}): ${f.actual}`),
      conflicts.length ? 'Обнаружен конфликт с Baseline DoD — требуется правка или HITL-разбор (DoD vs DoD).' : '',
    ].filter(Boolean).join('\n');
    console.log(formatArmoryXml('pain', { task: taskId, phase: 'diffuse', tact: 1 }, body));
    process.exit(1);
  }

  // Такт 2: при зелёных пробах — проверка Canon (global + touched) и partial/manual reviewScope.
  const impact = computeImpact(root, { taskId });
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const dodDoc = readJson(path.join(p.tasksDir, taskId, 'dod.json'), { criteria: [] });
  const reviewItems = [
    ...impact.touchedBaseline.filter((c) => c.coverage !== 'full' && !c.shadowedBy),
    ...(dodDoc.criteria || []).filter((c) => c.coverage !== 'full'),
  ];

  // Опциональное ослепление/вытеснение нижней пробы верхней: `--shadow BASELINE_DOD:NEW_DOD`
  const shadowedReport = [...meta.shadowedReport];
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
  }

  const nextMeta = writeTaskMeta(root, {
    ...meta,
    phase: 'diffuse',
    canonRefs: impact.touchedCanon.map((r) => r.id),
    blastRadius: impact.touchedBaseline.map((c) => c.id),
    shadowedReport,
  });
  if (s) writeSession(root, { ...s, taskId, phase: 'diffuse', lastCheckAt: nowIso() });
  syncFactoryEvent(root, 'armory.diffuse', s?.role || 'diffuser', taskId, {
    tact: 2,
    passed: rep.passed,
    canonCount: impact.touchedCanon.length,
    reviewCount: reviewItems.length,
    summary: `diffuse ${taskId}: tact1 PASS (${rep.passed}), tact2 review items=${reviewItems.length}`,
  });

  const tact2Lines = [
    `Такт 1 PASS: ${rep.passed} проб (task + baseline) зелёные.`,
    `Такт 2 (целевое ревью):`,
    `  Canon (global + touched, ${impact.touchedCanon.length}): ${impact.touchedCanon.map((r) => `${r.id}(${r.title})`).join(', ') || 'нет'}`,
    `  Partial/Manual reviewScope (${reviewItems.length}): ${reviewItems.map((c) => `${c.id}[${c.coverage}]: ${(c.reviewScope || c.scope).join(',')}`).join(' ; ') || 'нет'}`,
    shadowedReport.length ? `  Shadowed probes (${shadowedReport.length}): ${shadowedReport.map((x) => `${x.baselineDodId}->${x.newDodId}`).join(', ')}` : '',
    `Готово к archive: node tools/armory.mjs archive --task ${taskId}`,
  ].filter(Boolean).join('\n');
  console.log(formatArmoryXml('diffuse', { task: taskId, phase: nextMeta.phase, tact: 2 }, tact2Lines));
}

// ---------- archive / promote + сжатие в goals/ ----------

export function cmdArchive(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sid = resolveSessionId(args.session);
  const s = readSession(root, sid);
  const taskId = String(args.task && args.task !== true ? args.task : (args._[0] || s?.taskId || '')).trim();
  if (!taskId) die('archive: нужен --task <id>');

  const meta = readTaskMeta(root, taskId);
  if (!meta) die(`archive: задача ${taskId} не найдена`);
  const rep = readFailures(root, taskId);
  if (rep && rep.failed > 0) die(`archive: у задачи ${taskId} есть ${rep.failed} непройденных проб в failures.json`);

  const taskDir = path.join(p.tasksDir, taskId);
  const dodDoc = readJson(path.join(taskDir, 'dod.json'), { criteria: [] });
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
    const merged = { ...c, probeRef: nextProbeRef };
    const idx = baseline.criteria.findIndex((x) => x.id === merged.id);
    if (idx >= 0) baseline.criteria[idx] = merged; else baseline.criteria.push(merged);
  }
  baseline.updatedAt = nowIso();
  writeJson(p.baselineIndex, baseline);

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

  syncTriadGraph(root);
  if (s && s.taskId === taskId) {
    writeSession(root, { ...s, role: 'coordinator', taskId: null, phase: null, activeSkill: 'armory-coordinator', editsSinceLastRun: 0 });
  }
  syncFactoryEvent(root, 'armory.phase', s?.role || 'diffuser', taskId, {
    phase: 'archived',
    goalFile: `armory_spec/goals/${taskId}.md`,
    summary: `archived ${taskId} -> baseline + goals/${taskId}.md`,
  });
  console.log(`archive: ${taskId} -> baseline (${(dodDoc.criteria || []).length} DoD), goal -> armory_spec/goals/${taskId}.md`);
}
