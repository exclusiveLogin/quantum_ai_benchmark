#!/usr/bin/env node
/**
 * sync-data: разбивает data.json (корень прогона — единый источник значений сцены)
 * на модули src/data/*.json, которые приложение грузит ленивым dynamic import().
 *
 * Зачем: значения сцены нельзя прибивать к компонентам. data.json — снимок режима lite
 * (его же раздаёт стенд рядом со сборкой), а src/data/*.json — то же, что вшивается в бандл.
 * Синхронизация на сборке гарантирует, что компонентные JSON не расходятся с data.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const dataPath = path.join(runRoot, 'data.json');
const outDir = path.join(runRoot, 'src', 'data');

const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

const files = {
  'core.json': {
    project: raw.project,
    subtitle: raw.subtitle,
    version: raw.version,
    scene: raw.scene,
  },
  'nodes.json': raw.nodes,
  'presets.json': raw.presets,
  'topologies.json': raw.topologies,
  'accents.json': raw.accents,
  'channels.json': raw.channels,
  'specs.json': raw.specs,
  'log.json': { pool: raw.logPool, moods: raw.logMoods },
  'widgets.json': raw.widgets,
};

fs.mkdirSync(outDir, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  fs.writeFileSync(path.join(outDir, name), JSON.stringify(content, null, 2) + '\n', 'utf8');
}
console.log(`sync-data: ${Object.keys(files).length} файлов в src/data/ (источник: data.json)`);
