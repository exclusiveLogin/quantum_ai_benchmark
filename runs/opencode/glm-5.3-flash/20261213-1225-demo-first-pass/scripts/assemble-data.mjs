// Собирает src/data/*.json в один data.json в корне прогона — артефакт режима
// lite (дверь `npm run lite`). Перед сборкой проверяет состав по MATH.md §1:
// 8 узлов, 4 пресета, 14 топологий, 2 канала, 7 акцентов, пул лога ≥12 с пятью
// уровнями. Ошибка состава роняет дверь до публикации статики.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sections = [
  'nodes',
  'presets',
  'topologies',
  'channels',
  'accents',
  'logs',
  'specs',
  'core',
];

const out = { project: 'Quantum Neural Core', kind: 'scene-data' };
for (const section of sections) {
  out[section] = JSON.parse(
    readFileSync(path.join(root, 'src/data', `${section}.json`), 'utf8'),
  );
}

const fail = (msg) => {
  console.error(`assemble-data: ${msg}`);
  process.exit(1);
};
if (out.nodes.items.length !== 8) fail('узлов должно быть 8');
if (out.presets.items.length !== 4) fail('пресетов должно быть 4');
if (out.topologies.items.length !== 14) fail('топологий должно быть 14');
if (out.channels.items.length !== 2) fail('каналов осциллографа должно быть 2');
if (out.accents.items.length !== 7) fail('акцентов должно быть 7 (авто + 6)');
if (out.logs.pool.length < 12) fail('в пуле лога должно быть не менее 12 сообщений');
const levels = new Set(out.logs.pool.map((m) => m.level));
for (const level of ['BOOT', 'INFO', 'PULSE', 'WARN', 'DRIFT']) {
  if (!levels.has(level)) fail(`в пуле лога нет уровня ${level}`);
}

writeFileSync(path.join(root, 'data.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(`data.json собран: ${sections.length} разделов, состав на месте`);
