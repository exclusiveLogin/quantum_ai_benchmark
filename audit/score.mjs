#!/usr/bin/env node
// Балл и зачётка прогона: механическая сводка над вердиктами судьи.
//
// Кто что делает:
//   судья    — проставляет УРОВЕНЬ по каждому критерию (нет / частично / сделано / не проверено)
//              с доказательством. Числа он не считает и не назначает.
//   этот скрипт — берёт ВЕСА И СОСТАВ критериев из audit/dod/*.md (канон оценочного слоя),
//              фильтрует блоки по типу теста (demo/backend/fullstack),
//              считает балл по блокам, покрытие, ворота и пишет ЗАЧЁТКУ .verify/judge_score.json.
//
// Так балл нельзя «нарисовать»: судья влияет только на уровни, а вес и состав приходят из DoD.
//
// Запуск:
//   node audit/score.mjs <папка прогона> [--test demo|backend|fullstack] [--points <файл с вердиктом>] [--json <куда>] [--quiet]
//
// Уровни и что они дают (level → доля выполнения):
//   сделано      1.0
//   частично     0.5
//   нет          0.0
//   не проверено  — в балл не входит, но уходит в покрытие (доказательной базы не хватило)
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION } from '../schema/reports.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const quiet = process.argv.includes('--quiet');

const SEV_WEIGHT = { BLOCKER: 3, MAJOR: 2, MINOR: 1 };
const LEVEL = { 'сделано': 1, 'частично': 0.5, 'нет': 0, 'не проверено': null };

/** Применимость блоков DoD к типу теста: demo не несёт серверные блоки, backend — сценовые. */
export function blocksForTest(test) {
  if (test === 'demo') return new Set(['01', '02', '03', '04', '05', '06', '07', '08', '09', '14', '16', '17', '19', '20']);
  if (test === 'backend') return new Set(['06', '07', '08', '09', '10', '11', '12', '14', '15', '16', '17', '18', '20', '21']);
  if (test === 'fullstack') return null; // все блоки 01..21
  return null;
}

/** Критерии из DoD: id → { block, weight, title }. Если передан test — берём только его блоки. */
export function readCriteria(test = null) {
  const dir = path.join(ROOT, 'audit', 'dod');
  const allowed = blocksForTest(test);
  const out = new Map();
  for (const file of fs.readdirSync(dir).filter((f) => /^\d\d-.*\.md$/.test(f)).sort()) {
    const num = file.slice(0, 2);
    if (allowed && !allowed.has(num)) continue;
    const block = file.replace(/\.md$/, '');
    for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\|\s*(\d+\.\d+)\s*\|(.*)\|\s*$/);
      if (!m) continue;
      const cols = m[2].split('|').map((c) => c.trim());
      const sev = (cols[cols.length - 1] || '').replace(/[*\s]/g, '');   // бывает **MAJOR** — иначе критерий молча выпадет
      // у критерия вес — BLOCKER/MAJOR/MINOR; строки без веса (таблицы «анти-театр») пропускаем
      if (!SEV_WEIGHT[sev]) continue;
      out.set(m[1], { block, weight: SEV_WEIGHT[sev], severity: sev, title: (cols[0] || '').slice(0, 90) });
    }
  }
  return out;
}

/** Зачётка: баллы по блокам, покрытие, ворота. Считается только из уровней + весов DoD. */
export function buildCard(points, criteria, meta = {}) {
  const blocks = new Map();
  const unknown = [];
  const gates = [];
  const unverifiable = [];   // судья прямо сказал «не проверено»
  const notJudged = [];      // судья до критерия не дошёл вовсе
  let coveredWeight = 0;
  let totalWeight = 0;

  for (const [id, info] of criteria) {
    totalWeight += info.weight;
    if (!blocks.has(info.block)) blocks.set(info.block, { block: info.block, weight: 0, covered: 0, got: 0, criteria: 0, unchecked: 0 });
    const b = blocks.get(info.block);
    b.weight += info.weight;
    b.criteria += 1;
    const p = points.get(id);
    if (!p) { notJudged.push(id); b.unchecked += 1; continue; }
    const lvl = LEVEL[p.level];
    if (lvl === undefined) { unknown.push(`${id}: уровень «${p.level}» непонятен`); continue; }
    if (lvl === null) { unverifiable.push(id); b.unchecked += 1; continue; }
    coveredWeight += info.weight;
    b.covered += info.weight;
    b.got += info.weight * lvl;
    if (info.severity === 'BLOCKER' && lvl === 0) gates.push({ id, block: info.block, title: info.title, note: p.evidence || p.note || null });
  }
  for (const id of points.keys()) if (!criteria.has(id)) unknown.push(`${id}: критерия нет в DoD`);

  const pct = (got, weight) => (weight ? Math.round((got / weight) * 1000) / 10 : null);
  const blockList = [...blocks.values()]
    .map((b) => ({
      block: b.block,
      score: pct(b.got, b.covered),
      coverage: pct(b.covered, b.weight),
      weight: b.weight,
      criteria: b.criteria,
      unchecked: b.unchecked,
    }))
    .sort((a, b) => a.block.localeCompare(b.block));

  // итог — из СЫРЫХ сумм (баллы блоков уже проценты, складывать их с весами нельзя)
  const totalGot = [...blocks.values()].reduce((s, b) => s + b.got, 0);
  const totalCovered = [...blocks.values()].reduce((s, b) => s + b.covered, 0);
  const total = pct(totalGot, totalCovered);
  return {
    schemaVersion: SCHEMA_VERSION,
    run: meta.run || null,
    test: meta.test || null,
    judge: meta.judge || null,
    criteria: { total: criteria.size, weight: totalWeight, checked: coveredWeight > 0 ? [...points.values()].filter((p) => LEVEL[p.level] === 0 || LEVEL[p.level] === 0.5 || LEVEL[p.level] === 1).length : 0 },
    // итог — средневзвешенное по блокам; покрытие — какая доля веса вообще проверена
    total,
    coverage: pct(coveredWeight, totalWeight),
    accepted: gates.length === 0 && meta.verdict === 'PASS',
    verdict: meta.verdict || null,
    gates,
    unverifiable,
    notJudged: { count: notJudged.length, sample: notJudged.slice(0, 20) },
    unknown,
    blocks: blockList,
  };
}

// --- запуск как команды ---------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const runDir = path.resolve(arg('dir') || process.argv.find((a) => !a.startsWith('--') && a !== process.argv[0] && a !== process.argv[1]) || '.');
  if (!fs.existsSync(runDir)) { console.error('нет папки прогона: ' + runDir); process.exit(2); }
  const name = path.basename(runDir);
  const verifyDir = path.join(runDir, '.verify');
  const verdictFile = arg('points') || path.join(verifyDir, 'judge_verdict.json');
  if (!verdictFile || !fs.existsSync(verdictFile)) {
    console.error('нет вердикта судьи: сначала судья должен проставить уровни по критериям');
    console.error(`ожидался файл: ${path.join(verifyDir, 'judge_verdict.json')}`);
    process.exit(2);
  }
  const verdict = JSON.parse(fs.readFileSync(verdictFile, 'utf8'));
  const points = new Map((verdict.points || []).map((p) => [String(p.id), p]));
  if (!points.size) {
    console.error('в вердикте судьи нет поля points — уровней по критериям нет, считать нечего');
    process.exit(2);
  }
  const testType = arg('test') || verdict.test || (name.includes('fullstack') ? 'fullstack' : name.includes('backend') ? 'backend' : 'demo');
  const card = buildCard(points, readCriteria(testType), { run: name, test: testType, judge: verdict.judge || null, verdict: verdict.verdict || null });
  const outFile = arg('json') || path.join(verifyDir, 'judge_score.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(card, null, 2) + '\n', 'utf8');
  if (!quiet) {
    console.log(`зачётка: ${name}`);
    console.log(`  итог ${card.total ?? '—'} / 100 · покрытие ${card.coverage ?? '—'}% · ${card.accepted ? 'принят' : 'НЕ принят'} · критериев ${card.criteria.checked}/${card.criteria.total}`);
    for (const b of card.blocks) console.log(`    ${String(b.score ?? '—').padStart(5)}  покрытие ${String(b.coverage ?? '—').padStart(5)}%  ${b.block}`);
    if (card.gates.length) console.log('  ворота (BLOCKER = нет): ' + card.gates.map((g) => g.id).join(', '));
    if (card.unverifiable.length) console.log(`  судья сказал «не проверено»: ${card.unverifiable.length}`);
    if (card.notJudged.count) console.log(`  до критерия не дошёл: ${card.notJudged.count} (балл по ним не считается, они в покрытии)`);
    if (card.unknown.length) console.log('  ! ' + card.unknown.join('; '));
    console.log(`  файл: ${outFile}`);
  }
  process.exit(card.unknown.length ? 1 : 0);
}
