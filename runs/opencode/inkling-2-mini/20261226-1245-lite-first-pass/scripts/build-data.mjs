#!/usr/bin/env node
/**
 * Собирает корневой `data.json` — слепок всех файлов src/data/*.json.
 *
 * Корневой `data.json` — то, что раздаёт дверь `lite` и Pages; исходные
 * значения живут в `src/data/*.json`. Скрипт перечитывает каждый JSON,
 * проверяет счётчики и записывает единый композит, чтобы дверь `lite`
 * отдавала тот же пакет данных, что и ленивый лоадер фронта.
 *
 * Запуск: npm run data (или внутри `npm run build`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const dataDir = path.join(runRoot, 'src', 'data');
const outFile = path.join(runRoot, 'data.json');

const readJson = (name) => {
  const file = path.join(dataDir, name);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    console.error(`build-data: не удалось прочитать ${file}: ${err.message}`);
    process.exit(1);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`build-data: ${name} — невалидный JSON: ${err.message}`);
    process.exit(1);
  }
};

const nodes = readJson('nodes.json');
const presets = readJson('presets.json');
const accents = readJson('accents.json');
const topologies = readJson('topologies.json');
const channels = readJson('channels.json');
const specs = readJson('specs.json');
const logs = readJson('logs.json');
const core = readJson('core.json');

const problems = [];
const expect = (label, actual, want) => {
  if (actual !== want) problems.push(`${label}: ожидалось ${want}, пришло ${actual}`);
};

expect('nodes.length', Array.isArray(nodes.nodes) ? nodes.nodes.length : -1, 8);
expect('presets.length', Array.isArray(presets.presets) ? presets.presets.length : -1, 4);
expect('accents.length', Array.isArray(accents.accents) ? accents.accents.length : -1, 7);
expect('topologies.length', Array.isArray(topologies.topologies) ? topologies.topologies.length : -1, 14);
expect('channels.length', Array.isArray(channels.channels) ? channels.channels.length : -1, 2);
expect('specs.length', Array.isArray(specs.specs) ? specs.specs.length : -1, 14);
expect('logMessages.length', Array.isArray(logs.logMessages) ? logs.logMessages.length : -1, 12);

// Первый акцент — 'auto', без hex: акцент берётся у активного пресета.
if (Array.isArray(accents.accents) && accents.accents[0]?.id !== 'auto') {
  problems.push('accents[0].id: ожидался "auto"');
}

// Пресеты должны ссылаться на топологии, которые есть в библиотеке.
const topologyIds = new Set((topologies.topologies || []).map((t) => t.id));
for (const preset of presets.presets || []) {
  if (!topologyIds.has(preset.topology)) problems.push(`presets.${preset.id}: topology "${preset.topology}" не найдена`);
  if (preset.topologyAlt !== undefined && !topologyIds.has(preset.topologyAlt)) {
    problems.push(`presets.${preset.id}: topologyAlt "${preset.topologyAlt}" не найдена`);
  }
}
// Карточки спецификаций должны ссылаться на существующие топологии.
for (const spec of specs.specs || []) {
  if (!topologyIds.has(spec.topology)) problems.push(`specs: topology "${spec.topology}" не найдена`);
}

// Акцент пресета — тот же hex, что у ручного акцента в палитре (для режима 'auto').
const accentHex = new Map((accents.accents || []).map((a) => [a.id, a.hex]));
for (const preset of presets.presets || []) {
  const known = [...accentHex.values()].includes(preset.accent);
  if (!known) problems.push(`presets.${preset.id}: accent "${preset.accent}" нет в палитре`);
}

if (problems.length > 0) {
  console.error('build-data: данные не соответствуют канону:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const bundle = {
  nodes: nodes.nodes,
  presets: presets.presets,
  accents: accents.accents,
  topologies: topologies.topologies,
  channels: channels.channels,
  specs: specs.specs,
  logMessages: logs.logMessages,
  particleCountDefault: core.particleCountDefault,
  particleCountMin: core.particleCountMin,
  particleCountMax: core.particleCountMax,
  particleCountStep: core.particleCountStep,
};

fs.writeFileSync(outFile, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
console.log(`build-data: ${path.relative(runRoot, outFile)} собран (${bundle.nodes.length} узлов, ${bundle.presets.length} пресетов, ${bundle.topologies.length} топологий, ${bundle.logMessages.length} сообщений)`);
