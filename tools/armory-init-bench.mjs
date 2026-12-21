#!/usr/bin/env node
/**
 * @fileoverview Прогон холодного `init`/`discover`: что алгоритм размечает сам, а что остаётся модели.
 *
 * Эталон известен только стенду. Алгоритм не получает имена фич и DoD — только файлы и якоря `@scope`.
 * Метрики печатаются JSON-ом. Временный репозиторий удаляется в `finally`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARMORY = path.join(ROOT, 'tools', 'armory.mjs');

function run(argv, cwd) {
  const res = spawnSync(process.execPath, [ARMORY, ...argv], { cwd, encoding: 'utf8', timeout: 30000 });
  return { status: res.status ?? 1, out: `${res.stdout || ''}${res.stderr || ''}` };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armory-init-bench-'));

try {
  write(path.join(tmp, 'src', 'billing', 'index.mjs'), [
    '// @scope billing',
    '// @feature F-BILL',
    "export function openInvoice() { return 'ok'; }",
    '',
  ].join('\n'));
  write(path.join(tmp, 'src', 'billing', 'charge.mjs'), [
    "import { openInvoice } from './index.mjs';",
    'export function charge() { return openInvoice(); }',
    '',
  ].join('\n'));
  write(path.join(tmp, 'src', 'legacy', 'util.mjs'), [
    "import { charge } from '../billing/charge.mjs';",
    'export function runLegacy() { return charge(); }',
    '',
  ].join('\n'));
  write(path.join(tmp, 'src', 'orphan_leaf.mjs'), 'export const leaf = 1;\n');
  write(path.join(tmp, 'package.json'), '{ "type": "module" }\n');
  for (let i = 1; i <= 15; i++) {
    write(path.join(tmp, 'src', 'noise', `n${i}.mjs`), `export const n${i} = ${i};\n`);
  }
  // Мусор, который оптика по умолчанию не пускает в карту: сборка, скрытое, сам движок Armory.
  const goldOutOfOptics = ['dist/bundle.mjs', '.cache/tmp.mjs', 'tools/armory-local.mjs'];
  for (const rel of goldOutOfOptics) write(path.join(tmp, rel), 'export const junk = 1;\n');

  const goldOrphans = [
    'src/legacy/util.mjs',
    'src/orphan_leaf.mjs',
    ...Array.from({ length: 15 }, (_, i) => `src/noise/n${i + 1}.mjs`),
  ];
  const goldOwned = ['src/billing/index.mjs', 'src/billing/charge.mjs'];
  const goldNoise = ['package.json'];
  const goldFeatures = ['F-BILL'];
  const goldDod = ['DOD-BILL-CHARGE'];

  if (run(['init'], tmp).status !== 0) throw new Error('init failed');
  if (run(['canon', 'add', '--id', 'CANON-BILL', '--title', 'Биллинг', '--statement', 'Списание только после счёта', '--scope', 'src/billing/**'], tmp).status !== 0) {
    throw new Error('canon add failed');
  }
  if (run(['canon', 'add', '--id', 'CANON-GLOBAL', '--title', 'Ветка', '--statement', 'Работа не в main', '--scope', 'global'], tmp).status !== 0) {
    throw new Error('canon global failed');
  }

  const discover = run(['discover'], tmp);
  const investigate = run(['discover', '--file', 'src/legacy/util.mjs', '--investigate'], tmp);
  const features = run(['feature', 'list'], tmp);

  const orphanLine = discover.out.split('\n').find((l) => l.includes('voids_orphan_files')) || '';
  const shown = orphanLine.includes(': нет')
    ? []
    : orphanLine.split(':').slice(1).join(':').split(',').map((s) => s.trim()).filter(Boolean);
  const nodesLine = discover.out.split('\n').find((l) => l.startsWith('nodes=')) || '';
  const nodeCount = Number((nodesLine.match(/nodes=(\d+)/) || [])[1] || 0);

  const triad = JSON.parse(fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'triad.json'), 'utf8'));
  const nodes = fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'nodes.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const orphanIds = nodes.filter((n) => n.slice === 'code_scope' && n.status === 'orphan').map((n) => n.title);

  const hit = goldOrphans.filter((f) => orphanIds.includes(f));
  const ownedLeak = goldOwned.filter((f) => orphanIds.includes(f));
  const noiseHit = goldNoise.filter((f) => orphanIds.includes(f));
  const promptHit = goldOrphans.filter((f) => shown.includes(f));

  const metrics = {
    scenario: 'cold-init',
    init: 'layout-only',
    nodes: nodeCount,
    stats: triad.stats,
    orphanRecall: Number((hit.length / goldOrphans.length).toFixed(3)),
    orphanFalseOnOwned: ownedLeak,
    noiseFalseOrphans: noiseHit,
    opticsLeaks: goldOutOfOptics.filter((f) => nodes.some((n) => n.id === `CODE:${f}`)),
    promptOrphanCoverage: Number((promptHit.length / goldOrphans.length).toFixed(3)),
    promptShown: shown.length,
    goldOrphans: goldOrphans.length,
    featureFilesWritten: (features.out.match(/F-[A-Z0-9-]+/g) || []).filter((id) => id !== 'F-ID').length,
    goldFeatures: goldFeatures.length,
    dodWritten: 0,
    goldDod: goldDod.length,
    canonDebtShown: /CANON-BILL/.test(discover.out) && !/CANON-GLOBAL/.test((discover.out.split('debt_canon')[1] || '')),
    slamSeesImport: /src\/billing\/charge\.mjs/.test(investigate.out),
    slamScope: (investigate.out.match(/idom_hint="\/\/ @scope ([^"]+)"/) || [])[1] || null,
    gaps: [],
  };

  if (metrics.featureFilesWritten === 0) {
    metrics.gaps.push('фичи и DoD скрипт не выводит: это решение модели по доке и ADR, init только проверяет уже записанные хеши');
  }
  if (metrics.promptOrphanCoverage < 1) {
    metrics.gaps.push(`discover печатает только ${metrics.promptShown} из ${metrics.goldOrphans} сирот: модель не видит хвост списка`);
  }
  if (noiseHit.length) {
    metrics.gaps.push('package.json и прочий JSON попадают в обход кода и становятся ложными сиротами (лечится exclude в traversal.md)');
  }
  if (metrics.opticsLeaks.length) {
    metrics.gaps.push(`оптика пропустила в карту мусор: ${metrics.opticsLeaks.join(', ')}`);
    process.exitCode = 1;
  }
  if (metrics.slamScope !== 'billing') {
    metrics.gaps.push(`SLAM для legacy/util предложил scope=${metrics.slamScope}, а не домен импорта billing`);
  }
  if (!ownedLeak.length) {
    metrics.gaps.push('сосед без комментария (charge.mjs) снят с сирот наследованием index, но в Baseline/DoD сам не попал');
  }

  const edgesBefore = fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'edges.jsonl'), 'utf8');
  const nodesBefore = fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'nodes.jsonl'), 'utf8');
  const initAgain = run(['init'], tmp);
  if (initAgain.status !== 0) throw new Error(`повторный init должен пройти: ${initAgain.out}`);
  if (fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'edges.jsonl'), 'utf8') !== edgesBefore) {
    throw new Error('повторный init изменил edges.jsonl');
  }
  if (fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'nodes.jsonl'), 'utf8') !== nodesBefore) {
    throw new Error('повторный init изменил nodes.jsonl');
  }
  const rulesPath = path.join(tmp, 'armory_spec', 'canon', 'rules.json');
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  rules.rules[0].hash = 'deadbeefdeadbeef';
  fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
  const initBad = run(['init'], tmp);
  if (initBad.status !== 0 || !/CANON-/.test(initBad.out)) {
    throw new Error(`init должен поставить битый Canon в срез features, а не останавливаться: ${initBad.out}`);
  }
  const queuedOnce = fs.readFileSync(path.join(tmp, 'armory_spec', 'drafts', 'features.jsonl'), 'utf8');
  const initTwice = run(['init'], tmp);
  if (initTwice.status !== 0) throw new Error(initTwice.out);
  if (fs.readFileSync(path.join(tmp, 'armory_spec', 'drafts', 'features.jsonl'), 'utf8') !== queuedOnce) {
    throw new Error('повторный init продублировал драфт');
  }
  metrics.repeatInitIdempotent = true;
  metrics.hashQueuedNotRejected = true;

  // Оптика команды: exclude в traversal.md убирает шумовой JSON из карты.
  write(path.join(tmp, 'armory_spec', 'overrides', 'traversal.md'), '---\nexclude:\n  - package.json\n---\nКонфиги пакета — не продукт.\n');
  if (run(['graph', 'init'], tmp).status !== 0) throw new Error('graph init после traversal.md должен пройти');
  const nodesOptics = fs.readFileSync(path.join(tmp, 'armory_spec', 'graph', 'nodes.jsonl'), 'utf8');
  metrics.traversalExcludesNoise = goldNoise.every((f) => !nodesOptics.includes(`"CODE:${f}"`));

  console.log(JSON.stringify(metrics, null, 2));
  if (discover.status !== 0) process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
