#!/usr/bin/env node
/**
 * Слой «судья» — независимый критик, и он же собирает ранкинг.
 *
 *   node tools/judge-layer.mjs <папка прогона> --task    задание судье (с глобальным DoD и рубрикой)
 *   node tools/judge-layer.mjs <папка прогона> --check   проверить пришедший judge_verdict.json
 *   node tools/judge-layer.mjs --all                     ранкинг: карточки бенчей из локальных проходов
 *
 * Отличие от аудитора: судья видит **глобальный DoD** (`audit/dod/*`) с весами и рубрику (`audit/rules/*`),
 * ставит уровень по каждому пункту, а `audit/score.mjs` считает из этого балл. Глобально судья берёт
 * локальные вердикты и собирает ранкинг — карточки бенчей с баллами, покрытием, воротами и слоями.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { JudgeVerdict, check as schemaCheck } from '../schema/reports.mjs';
import { Ranking, checkVerify } from '../schema/verify.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const target = args.find((a) => !a.startsWith('--'));
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
const read = (p) => fs.readFileSync(p, 'utf8');

/** Глобальный DoD: критерии с весами и признаками провала. Судье доступен, аудитору — нет. */
function globalDod() {
  const out = [];
  const dir = path.join(ROOT, 'audit', 'dod');
  if (!isDir(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => /^\d\d-.*\.md$/.test(x)).sort()) {
    out.push({ file: `audit/dod/${f}`, text: read(path.join(dir, f)) });
  }
  return out;
}

function rubric() {
  const dir = path.join(ROOT, 'audit', 'rules');
  if (!isDir(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => ({ file: `audit/rules/${f}`, text: read(path.join(dir, f)) }));
}

/** Что уже есть по прогону: каскад, аудитор, самоотчёт — судья смотрит всё. */
function evidence(runDir) {
  const dir = path.join(runDir, '.verify');
  const out = { verify: null, auditor: null, artifacts: [] };
  if (!isDir(dir)) return out;
  out.artifacts = fs.readdirSync(dir).sort();
  const s = path.join(dir, 'verify_summary.json');
  if (isFile(s)) { try { out.verify = JSON.parse(read(s)) } catch { /* скажет проверка */ } }
  const a = path.join(dir, 'auditor_verdict.json');
  if (isFile(a)) { try { out.auditor = JSON.parse(read(a)) } catch { /* скажет проверка */ } }
  return out;
}

function buildTask(runDir) {
  const dod = globalDod();
  const rules = rubric();
  const ev = evidence(runDir);
  const outDir = path.join(runDir, '.verify');
  fs.mkdirSync(outDir, { recursive: true });
  const lines = [];
  lines.push('# Задание судье: независимая оценка прогона по DoD');
  lines.push('');
  lines.push(`Прогон: \`${rel(runDir)}\``);
  lines.push('');
  lines.push('Ты — **судья**: независимый критик. Ставишь уровень по КАЖДОМУ пункту DoD с доказательством.');
  lines.push('Балл считает машина (`audit/score.mjs`) из весов DoD и твоих уровней — тебе балл считать не нужно.');
  lines.push('PASS при BLOCKER или при проваленном блоке невозможен: артефакт не пройдёт схему.');
  lines.push('');
  lines.push('## Что уже проверено (машинный каскад и аудитор)');
  if (ev.verify) {
    lines.push(`Каскад: ${ev.verify.status}; проблемы: ${ev.verify.problems.length}`);
    for (const p of ev.verify.problems.slice(0, 20)) lines.push('- ' + p);
  } else lines.push('Каскад не гоняли.');
  if (ev.auditor) lines.push('', `Аудитор: вердикт ${ev.auditor.verdict}, находок ${(ev.auditor.findings || []).length}`);
  lines.push('', 'Артефакты в `.verify/`: ' + ev.artifacts.join(', '));
  lines.push('');
  lines.push('## Глобальный DoD (тебе доступен)');
  for (const d of dod) lines.push('', `### ${d.file}`, '```', d.text, '```');
  lines.push('');
  lines.push('## Метод оценки (рубрика)');
  for (const r of rules) lines.push('', `### ${r.file}`, '```', r.text.slice(0, 5000), '```');
  lines.push('');
  lines.push('## Что вернуть');
  lines.push('Файл `.verify/judge_verdict.json` по схеме `JudgeVerdict` (`schema/reports.mjs`): `run`, `test`,');
  lines.push('`judge {model, at, method}`, `verdict` (PASS|FAIL|UNVERIFIABLE), `points[]` (по каждому пункту DoD),');
  lines.push('`blocks[]` (вердикт по блокам с доказательством), `findings[]`, `note`.');
  const f = path.join(outDir, 'judge_task.md');
  fs.writeFileSync(f, lines.join('\n') + '\n', 'utf8');
  console.log('задание судье: ' + rel(f));
  return f;
}

function checkAnswer(runDir) {
  const f = path.join(runDir, '.verify', 'judge_verdict.json');
  if (!isFile(f)) { console.log('вердикта судьи нет: ' + rel(f)); return 1; }
  let raw;
  try { raw = JSON.parse(read(f)); } catch (e) { console.error('judge_verdict.json не читается: ' + e.message); return 1; }
  const v = schemaCheck(JudgeVerdict, raw, 'judge_verdict.json');
  if (!v.ok) { console.error('вердикт судьи не прошёл схему:\n  ' + v.issues.join('\n  ')); return 1; }
  console.log(`вердикт судьи принят: ${v.data.verdict}, пунктов ${v.data.points.length}, блоков ${v.data.blocks.length}`);
  return 0;
}

/** Ранкинг: карточки бенчей из локальных проходов судей, каскада и аудиторов (детерминированный мерж). */
export function buildRanking({ silent = false } = {}) {
  const index = path.join(ROOT, 'reports', 'index.json');
  if (!isFile(index)) { if (!silent) console.error('нет reports/index.json — сначала npm run reports'); return 1; }
  const rep = JSON.parse(read(index));
  const cards = [];
  for (const r of rep.runs || []) {
    const runDir = path.join(ROOT, 'runs', r.sandbox, r.model, r.name);
    const dir = path.join(runDir, '.verify');
    const has = (f) => isFile(path.join(dir, f));
    let points = null;
    const jf = path.join(dir, 'judge_verdict.json');
    if (has('judge_verdict.json')) {
      try {
        const j = JSON.parse(read(jf));
        const total = Array.isArray(j.points) ? j.points.length : 0;
        const judged = Array.isArray(j.points) ? j.points.filter((p) => p.level && p.level !== 'не проверено').length : 0;
        points = { total, judged };
      } catch { /* битый вердикт покажет проверка */ }
    }
    const layer = (st) => (st === 'ok' ? 'ok' : st === 'problem' ? 'problem' : st === 'skip' ? 'skip' : 'not_run');
    cards.push({
      run: r.id, model: r.model, test: r.test, date: r.date,
      score: r.score && r.score.total !== null ? r.score.total : null,
      coverage: r.score && r.score.coverage !== null ? r.score.coverage : null,
      accepted: r.score ? Boolean(r.score.accepted) : null,
      gates: (r.score && r.score.gates ? r.score.gates.map((g) => g.id) : []),
      points,
      layers: {
        verify: layer(r.verify && r.verify.status),
        auditor: has('auditor_verdict.json') ? 'ok' : (has('audit_verdict.json') ? 'ok' : 'not_run'),
        judge: has('judge_verdict.json') ? 'ok' : 'not_run',
      },
    });
  }
  const ranking = { schemaVersion: '1', generated: new Date().toISOString(), cards };
  const v = checkVerify(Ranking, ranking, 'reports/ranking.json');
  if (!v.ok) { if (!silent) console.error('ранкинг не прошёл схему:\n  ' + v.issues.join('\n  ')); return 1; }
  fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'reports', 'ranking.json'), JSON.stringify(ranking, null, 2) + '\n', 'utf8');
  const withJudge = cards.filter((c) => c.layers.judge === 'ok').length;
  if (!silent) console.log(`ранкинг: reports/ranking.json — карточек ${cards.length}, с вердиктом судьи ${withJudge}`);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (flag('all')) process.exit(buildRanking());
  if (!target) { console.error('укажи папку прогона или --all'); process.exit(2); }
  const runDir = path.resolve(ROOT, target);
  if (!isDir(runDir)) { console.error('нет такой папки: ' + target); process.exit(2); }
  if (!flag('check')) buildTask(runDir);
  process.exit(flag('task') ? 0 : checkAnswer(runDir));
}
