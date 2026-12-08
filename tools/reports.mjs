#!/usr/bin/env node
// ОДНА команда стенда: каскадом обходит runs/ и собирает отчёты для дашборда.
// Запуск: node tools/reports.mjs [--out reports] [--strict]
//
// Каскад: прогон -> отчёт прогона -> финальный отчёт проекта (единственное, что читает дашборд).
// Всё, что попадает в отчёт, проверяется схемой (schema/reports.mjs): вердикт аудитора — тоже.
// Невалидный артефакт не «частично проходит»: он помечается проблемой и виден в дашборде.
//
// Ничего статического не генерируется: только JSON-артефакты. UI читает их в рантайме.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION, RunReport, ScoreCard, ProjectReport, JudgeVerdict, MetaFile, check } from '../schema/reports.mjs';
import { scanRuns, detectTest, buildDir, composeFile, dataFile, isDir, isFile , trackedRuns, runKey } from './scan.mjs';
import { detectModes } from './run.mjs';
import { buildRanking } from './judge-layer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = path.join(ROOT, 'runs');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };

/**
 * Вердикт-самоотчёт остался шаблоном: в файле не заполнены заглушки вида `<PASS|FAIL>`.
 * Такой прогон нельзя считать отчитавшимся — иначе «пустой шаблон» выглядит как отсутствие
 * вердикта, а не как незакрытый пункт процесса.
 */
const verdictIsTemplate = (runDir) => {
  const p = path.join(runDir, 'verdict.md');
  if (!isFile(p)) return false;
  const t = fs.readFileSync(p, 'utf8');
  return /<PASS\|FAIL>|<N\/N шагов>|<песочница>|<модель>|<дата>|<N>|<M>|<K>/.test(t);
};

const readVerdictMd = (runDir) => {
  const p = path.join(runDir, 'verdict.md');
  if (!isFile(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  // Шаблон вердиктом не считается: иначе заглушка `<PASS|FAIL>` из шаблона читается как
  // настоящий PASS, и прогон без отчёта выглядит принятым (проверка, которая врёт).
  if (/<PASS\|FAIL>/.test(text)) return null;
  for (const line of text.split(/\r?\n/).slice(0, 60)) {
    if (/<[^>]*>/.test(line)) continue;          // строки с заглушками пропускаем
    const m = line.match(/(?:\*\*)?\s*\b(PASS|FAIL)\b/i);
    if (m) return m[1].toUpperCase();
  }
  return null;
};

/** Результаты проверки в `.verify/`: машина пишет `audit_verdict.json`, судья — `judge_verdict.json`. */
function readAudit(runDir, name, problems) {
  const dir = path.join(runDir, '.verify');
  const out = { verdict: null, source: null, findings: 0, blocks: 0, judge: null, blocksList: [], findingsList: [], note: null,
    modes: { lite: { state: 'unknown', how: null }, full: { state: 'unknown', how: null } } };
  if (!isDir(dir)) return out;

  const judgeFile = path.join(dir, 'judge_verdict.json');
  if (isFile(judgeFile)) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(judgeFile, 'utf8')); }
    catch (e) { problems.push(`вердикт судьи не читается как JSON: judge_verdict.json (${e.message})`); }
    if (raw) {
      const r = check(JudgeVerdict, raw, 'вердикт судьи judge_verdict.json');
      if (r.ok) {
        out.verdict = r.data.verdict; out.source = 'judge';
        out.findings = r.data.findings.length;
        out.blocks = r.data.blocks.length;
        out.judge = r.data.judge.model;
        out.blocksList = r.data.blocks.map((b) => ({ id: b.id, title: b.title, verdict: b.verdict, note: b.note ?? null }));
        out.findingsList = r.data.findings.map((f) => ({ severity: f.severity, text: f.text }));
        out.note = r.data.note ?? null;
        if (r.data.modes) out.modes = r.data.modes;   // судья сказал, что проверил
      } else problems.push(...r.issues);
    }
  }

  const machineFile = path.join(dir, 'audit_verdict.json');
  if (isFile(machineFile) && !out.verdict) {
    try {
      const v = JSON.parse(fs.readFileSync(machineFile, 'utf8'));
      if (v.verdict) { out.verdict = v.verdict === 'PASS' || v.verdict === 'FAIL' ? v.verdict : 'UNVERIFIABLE'; out.source = 'machine'; }
      if (v.modes) out.modes = v.modes;             // машинный слой сказал, что прогнал
      const checks = v.checks || {};
      out.findings = Object.values(checks).filter((c) => c && c.verdict === 'FAIL').length;
    } catch { problems.push('вердикт машинного слоя аудита не читается: audit_verdict.json'); }
  }

  const summary = path.join(dir, 'audit_summary.json');
  if (isFile(summary) && !out.findings) {
    try {
      const s = JSON.parse(fs.readFileSync(summary, 'utf8'));
      let n = 0;
      const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (Array.isArray(v.findings)) n += v.findings.length; if (Array.isArray(v.warnings)) n += v.warnings.length; Object.values(v).forEach(walk); } };
      walk(s); out.findings = n;
    } catch { /* сводка — вспомогательная, молчание допустимо */ }
  }
  return out;
}

/**
 * Подпись события журнала для дашборда: короткая строка «что произошло» — только из данных события,
 * без домыслов. Длинный свободный текст (заметка, эскалация) обрезаем: полный текст живёт в журнале.
 */
function summarizeEvent(e) {
  const d = e.data || {};
  const type = String(e.type || '');
  let what = type;
  if (type === 'run.start') what = `прогон начат: ${d.agent || '—'} / ${d.model || '—'}${d.brief ? `, ТЗ ${d.brief}` : ''}`;
  else if (type === 'note') what = String(d.text || '');
  else if (type === 'plan.cut') what = `нарезка задач: ${Array.isArray(d.tasks) ? d.tasks.length : 0}`;
  else if (type === 'task.status') what = `${d.id || '—'} → ${d.to || '—'}${d.why ? ` · ${d.why}` : ''}`;
  else if (type === 'role.switch') what = `${d.from || '—'} → ${d.to || d.role || '—'}`;
  else if (type === 'verify.run') what = `${d.cmd || 'проверка'} → код ${d.code ?? '—'}`;
  else if (type === 'verdict') what = `${d.result || '—'}${Array.isArray(d.dod) ? `, пунктов: ${d.dod.length}` : ''}`;
  else if (type === 'run.end') what = `прогон завершён${d.status ? `: ${d.status}` : ''}`;
  else if (type === 'escalation') what = `${d.kind || 'эскалация'}: ${d.text || d.summary || ''}`;
  return {
    seq: Number.isInteger(e.seq) ? e.seq : null,
    ts: typeof e.ts === 'string' ? e.ts : null,
    type,
    role: (e.actor && e.actor.role) || null,
    what: String(what || '').replace(/\s+/g, ' ').trim().slice(0, 400),
  };
}

const JOURNAL_CAP = 500;   // журнал бывает длинным: в отчёт кладём первые 500 событий, остальное — счётчиком

/**
 * Артефакты машинного каскада. Проверки живут в `tools/verify.mjs` (одно место), а отчёт их ЧИТАЕТ:
 * статус слоя, счётчики, проблемы и список файлов. Нет артефактов — честно «не гоняли».
 */
function readVerify(runDir) {
  const f = path.join(runDir, '.verify', 'verify_summary.json');
  if (!isFile(f)) return { status: 'not_run', counts: null, problems: [], artifacts: [] };
  try {
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    const dir = path.join(runDir, '.verify');
    let artifacts = [];
    try { artifacts = fs.readdirSync(dir).filter((x) => x.startsWith('verify_')).sort(); } catch { /* нет папки */ }
    return {
      status: v.status || 'skip',
      counts: v.counts || null,
      problems: Array.isArray(v.problems) ? v.problems : [],
      artifacts,
    };
  } catch { return { status: 'not_run', counts: null, problems: ['verify_summary.json не читается как JSON'], artifacts: [] }; }
}

/** Слой аудитора: критик со стороны исполнителя. Читаем артефакт, не перепроверяем его. */
function readAuditor(runDir) {
  const f = path.join(runDir, '.verify', 'auditor_verdict.json');
  if (!isFile(f)) return { present: false, verdict: null, role: null, findings: 0, problems: [] };
  try {
    const a = JSON.parse(fs.readFileSync(f, 'utf8'));
    const findings = Array.isArray(a.findings) ? a.findings : [];
    const problems = [];
    if (!findings.length) problems.push('аудит без находок: аудитор не сказал ничего');
    if (findings.some((x) => !x.evidence)) problems.push('в аудите есть находка без доказательства');
    return { present: true, verdict: a.verdict || null, role: a.role || null, findings: findings.length, problems };
  } catch { return { present: true, verdict: null, role: null, findings: 0, problems: ['auditor_verdict.json не читается как JSON'] }; }
}

function readJournal(runDir) {
  const j = path.join(runDir, '.factory', 'journal.jsonl');
  if (!isFile(j)) return { present: false, events: 0, chainOk: null, first: null, last: null, list: [], listTruncated: false };
  const lines = fs.readFileSync(j, 'utf8').split(/\r?\n/).filter(Boolean);
  const parse = (l) => { try { return JSON.parse(l) } catch { return null } };
  const parsed = lines.map(parse).filter(Boolean);
  const first = parsed.length ? parsed[0] : null;
  const last = parsed.length ? parsed[parsed.length - 1] : null;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'factory-log.mjs'), 'check', '--dir', runDir],
    { encoding: 'utf8', timeout: 60000 });
  return {
    present: true, events: lines.length, chainOk: r.status === 0, first, last,
    list: parsed.slice(0, JOURNAL_CAP).map(summarizeEvent),
    listTruncated: parsed.length > JOURNAL_CAP,
  };
}

/** Метаинфа прогона: из meta.json, иначе из журнала, иначе из папки. Незаполненное — placeholder. */
function buildMeta(runDir, sandbox, modelDir, journal, problems) {
  const file = path.join(runDir, 'meta.json');
  let m = null;
  if (isFile(file)) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { problems.push('meta.json не читается как JSON: ' + e.message); }
    if (raw) {
      const r = check(MetaFile, raw, 'meta.json');
      if (r.ok) m = r.data; else problems.push(...r.issues);
    }
  }
  const j = (journal.first && journal.first.data) || {};
  const one = (fileVal, journalVal, folderVal) => {
    if (m && fileVal) return { v: fileVal, src: 'meta' };
    if (journalVal) return { v: journalVal, src: 'journal' };
    if (folderVal) return { v: folderVal, src: 'folder' };
    return { v: null, src: 'placeholder' };
  };
  const list = (fileVal) => (m && Array.isArray(fileVal) && fileVal.length ? { v: fileVal, src: 'meta' } : { v: [], src: 'placeholder' });
  // Скиллы окружения — обязательная часть меты: по ним отличают ЧИСТЫЙ прогон (шёл от ТЗ и ничего
  // больше) от прогона, которому подсказывали скиллами. Пустой список — это «шёл без скиллов»,
  // а отсутствие поля — молчание, из-за которого чистое от подсказанного не отличить.
  // Формат меты (скиллы, доработки) проверяет машинный каскад — здесь только сборка полей отчёта.
  const setupFromJournal = j.brief ? [{ v: [`ТЗ: ${j.brief}`], src: 'journal' }] : [];
  const setup = (m && Array.isArray(m.setup) && m.setup.length) ? { v: m.setup, src: 'meta' } : (setupFromJournal[0] || { v: [], src: 'placeholder' });
  return {
    author: one(m && m.author, null, null),
    driver: one(m && m.driver, j.agent, sandbox),
    model: one(m && m.model, j.model, modelDir),
    provider: one(m && m.provider, null, null),   // только из меты: журнал провайдера не знает
    startedAt: one(m && m.startedAt, journal.first && journal.first.ts, null),
    finishedAt: one(m && m.finishedAt, journal.last && journal.last.ts, null),
    skills: (m && Array.isArray(m.skills)) ? { v: m.skills, src: 'meta' } : { v: [], src: 'placeholder' },
    setup,
    note: one(m && m.note, null, null),
    revised: one(m && m.revised, null, null),      // только из меты: доработки — факт от человека
    revisions: one(m && m.revisions, null, null),
    revisionLog: (m && Array.isArray(m.revisionLog)) ? { v: m.revisionLog, src: 'meta' } : { v: [], src: 'placeholder' },
  };
}

/** Зачётка прогона: балл по блокам и покрытие. Считает audit/score.mjs из уровней судьи. */
function readScore(runDir, name, problems) {
  const file = path.join(runDir, '.verify', 'judge_score.json');
  if (!isFile(file)) return null;
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { problems.push('зачётка не читается как JSON: ' + e.message); return null; }
  const r = check(ScoreCard, raw, `зачётка ${name}`);
  if (!r.ok) { problems.push(...r.issues); return null; }
  return r.data;
}

function collectRuns() {
  const runs = [];
  // На стенд (и значит в публикацию на Pages) попадают только прогоны из git этого чекаута: на CI чекаут —
// main, поэтому Pages получает main. Прогон из ветки или рабочей копии в отчёт не попадает вовсе —
// правило одно с подготовкой площадки (tools/scan.mjs).
const tracked = trackedRuns(ROOT);
if (!tracked) console.log('  ! git недоступен — фильтр «только прогоны из этого чекаута» не применён');
const allRuns = scanRuns(RUNS).filter((r) => {
  if (!tracked) return true;
  if (tracked.has(runKey(`runs/${r.sandbox}/${r.model}/${r.name}`))) return true;
  console.log(`  пропуск (нет в git этого чекаута, на стенд не уезжает): runs/${r.sandbox}/${r.model}/${r.name}`);
  return false;
});
for (const { sandbox, model, name, dir: runDir } of allRuns) {
    const problems = [];
    const test = detectTest(runDir, name);
    // Сборка фронта: front/dist (частей две) либо dist в корне (часть одна). Форма — doc/target-run.md.
    const build = buildDir(runDir);
    const hasDist = Boolean(build);
    const compose = composeFile(runDir);
    // сборка обязана открываться из вложенного пути: ссылки на ресурсы от корня дают 404
    const nestedOk = hasDist ? !/(?:src|href)="\//.test(fs.readFileSync(path.join(build.dir, 'index.html'), 'utf8')) : false;
    const selfReport = readVerdictMd(runDir);
    const verify = readVerify(runDir);
    const auditor = readAuditor(runDir);
    const audit = readAudit(runDir, name, problems);
    const score = readScore(runDir, name, problems);
    const journal = readJournal(runDir);
    if (hasDist && !nestedOk) problems.push('сборка ссылается на ресурсы от корня — из вложенного пути 404 (base: "./" в сборке)');
    // Форму прогона (двери, README, .env.example, структура, данные, журнал, доставка режимов) проверяет
    // каскад: здесь только факты для отчёта плюс его проблемы.
    // Заказ профиля: какие режимы ждёт ПОЛЬЗОВАТЕЛЬ (объявлено в мете до работы). Без заказа
    // «выберу lite, чтобы не делать базу» не отличить от честного упрощения.
    const metaRaw = (() => { try { return JSON.parse(fs.readFileSync(path.join(runDir, 'meta.json'), 'utf8')); } catch { return null; } })();
    const declared = Array.isArray(metaRaw && metaRaw.modes) ? metaRaw.modes : null;

    runs.push({
      schemaVersion: SCHEMA_VERSION,
      id: `${sandbox}__${model}__${name}`,
      sandbox, model, name, test,
      date: fs.statSync(runDir).mtime.toISOString().slice(0, 10),
      meta: buildMeta(runDir, sandbox, model, journal, problems),
      modes: { lite: hasDist, full: detectModes(runDir).full.ok },
      ordered: {
        lite: Boolean(declared && declared.includes('lite')),
        full: Boolean(declared && declared.includes('full')),
        src: declared ? 'meta' : 'placeholder',
      },
      // ссылка у всего, что реально открывается из своей папки. Отсутствие data.json — пометка
      // в проблемах (требование канона), но не запрет: сборка из старого канона живёт со вшитыми
      // данными и открывается нормально, а прятать живое демо незачем.
      build: { hasDist, nestedOk, link: hasDist && nestedOk ? `runs/${sandbox}/${model}/${name}/` : null },
      verify, auditor,
      selfReport, audit, score, journal,
      // Проблемы прогона = свои (ссылки, судья, балл) + из каскада, без повторов.
      problems: [...new Set(problems.concat(verify.problems, auditor.problems))],
    });
  }
  return runs;
}

/** Состояние канона. ВАЖНО: spec-coherence сам гоняет генератор отчётов, поэтому вложенный вызов
 *  обязан идти с --no-stand — иначе reports и spec-coherence уходят в бесконечную цепочку друг за
 *  другом (проверено на живом хосте: 900+ процессов node). */
function standState() {
  if (process.argv.includes('--no-stand') || process.env.BENCH_NO_STAND === '1') {
    return { ok: true, problems: 0, note: 'не проверялось (вложенный вызов)' };
  }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'audit', 'checks', 'spec-coherence.mjs')],
    { encoding: 'utf8', timeout: 120000, env: { ...process.env, BENCH_NO_STAND: '1', BENCH_NO_CANON: '1' } });
  const out = (r.stdout || '') + (r.stderr || '');
  const m = out.match(/проблем (\d+)/);
  return { ok: r.status === 0, problems: m ? Number(m[1]) : (r.status === 0 ? 0 : 1) };
}

// ---------- каскад ----------
const runs = collectRuns();
const outDir = path.resolve(arg('out', path.join(ROOT, 'reports')));
fs.mkdirSync(path.join(outDir, 'runs'), { recursive: true });

const schemaIssues = [];
for (const r of runs) {
  const v = check(RunReport, r, `отчёт прогона ${r.name}`);
  if (!v.ok) { schemaIssues.push(...v.issues); r.problems.push(...v.issues); }
  fs.writeFileSync(path.join(outDir, 'runs', `${r.id}.json`), JSON.stringify(r, null, 2) + '\n', 'utf8');
}

const stand = standState();
const project = {
  schemaVersion: SCHEMA_VERSION,
  generated: new Date().toISOString(),
  stand: { ok: stand.ok, problems: stand.problems, note: stand.ok ? 'канон и стенд связны' : 'канон и стенд разошлись' },
  counts: {
    runs: runs.length,
    withBuild: runs.filter((r) => r.build.hasDist).length,
    audited: runs.filter((r) => r.audit.source !== null).length,
    passed: runs.filter((r) => r.audit.verdict === 'PASS' && r.audit.source === 'judge').length,
    byTest: runs.reduce((a, r) => { a[r.test] = (a[r.test] || 0) + 1; return a; }, {}),
  },
  runs,
};
// Агрегат каскада (reports/verify.json) кладём в финальный артефакт: дашборд читает только его.
try {
  const vf = path.join(ROOT, 'reports', 'verify.json');
  if (isFile(vf)) project.verify = JSON.parse(fs.readFileSync(vf, 'utf8'));
} catch { /* агрегат вспомогательный: без него страница проверок честно пуста */ }
const pv = check(ProjectReport, project, 'финальный отчёт');
if (!pv.ok) schemaIssues.push(...pv.issues);
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(project, null, 2) + '\n', 'utf8');

// Детерминированный мерж локальных карточек в reports/ranking.json (без участия ИИ).
const rankCode = buildRanking({ silent: false });
if (rankCode !== 0) schemaIssues.push('reports/ranking.json не прошёл сборку/схему');

// ---------- сводка ----------
console.log(`reports -> ${path.join(outDir, 'index.json')}`);
console.log(`  прогонов: ${project.counts.runs} | со сборкой: ${project.counts.withBuild} | проверено аудитом: ${project.counts.audited} | принято судьёй: ${project.counts.passed}`);
console.log(`  стенд: ${stand.ok ? 'ок' : `проблем ${stand.problems}`} | схемных нарушений: ${schemaIssues.length}`);
for (const r of runs) {
  const aud = r.audit.verdict ? `${r.audit.verdict}${r.audit.source === 'judge' ? '' : ' (маш.)'}` : 'нет';
  const flags = [r.modes.lite ? 'lite' : null, r.modes.full ? 'full' : null].filter(Boolean).join('+') || '—';
  const ord = r.ordered.src === 'meta' ? [r.ordered.lite ? 'lite' : null, r.ordered.full ? 'full' : null].filter(Boolean).join('+') || '—' : 'не заказан';
  const audModes = ['lite', 'full'].filter((m) => r.modes[m] || r.ordered[m]).map((m) => `${m}:${r.audit.modes[m].state}`).join(' ');
  console.log(`  · ${r.test.padEnd(9)} ${r.model}/${r.name}`);
  console.log(`      прогон: ${r.selfReport || '—'} | аудит: ${aud} | заказано: ${ord} | по факту: ${flags} | по аудиту: ${audModes || '—'} | журнал: ${r.journal.present ? `${r.journal.events} событий${r.journal.chainOk === false ? ', ЦЕПОЧКА БИТА' : ''}` : 'нет'}`);
  const metaShort = ['author', 'driver', 'startedAt'].map((k) => `${k}=${r.meta[k].v || '—'}${r.meta[k].src === 'placeholder' ? '(нет)' : ''}`).join(' ');
  console.log(`      мета: ${metaShort} | скиллов: ${r.meta.skills.v.length} | устройство: ${r.meta.setup.v.length}`);
  if (r.score) {
    console.log(`      зачётка: ${r.score.total ?? '—'}/100 · покрытие ${r.score.coverage ?? '—'}% · ${r.score.accepted ? 'принят' : 'НЕ принят'}${r.score.gates.length ? ` · ворота: ${r.score.gates.map((g) => g.id).join(', ')}` : ''}`);
  }
  for (const p of r.problems) console.log(`      ! ${p}`);
}
if (schemaIssues.length) {
  console.log('\nсхема не прошла:');
  for (const s of schemaIssues) console.log('  - ' + s);
}
const strict = process.argv.includes('--strict');
const fail = schemaIssues.length > 0 || (strict && (stand.problems > 0 || runs.some((r) => r.problems.length)));
console.log(fail ? '\nREPORTS — FAIL' : '\nREPORTS — PASS: отчёты собраны и валидны');
process.exit(fail ? 1 : 0);
