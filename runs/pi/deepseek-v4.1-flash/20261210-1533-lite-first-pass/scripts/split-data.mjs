// split-data.mjs — единственный мост между `data.json` (источник сцены в корне прогона)
// и файлами, которые вшиваются в сборку (`src/data/*.json`).
//
// Почему так: канон требует отделить источник данных от кода и держать его одним файлом
// `data.json` в корне прогона. А в сборку данные попадают несколькими JSON, которые грузятся
// лениво через dynamic import(). Здесь data.json раскладывается на эти файлы.
//
// Запуск: node scripts/split-data.mjs (вызывается из npm run build / npm run data).

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const source = path.join(root, 'data.json');
const outDir = path.join(root, 'src', 'data');

const raw = JSON.parse(fs.readFileSync(source, 'utf8'));

const files = {
  'nodes.json': raw.nodes,
  'presets.json': raw.presets,
  'topologies.json': raw.topologies,
  'accents.json': raw.accents,
  'channels.json': raw.channels,
  'log-messages.json': raw.logMessages,
  'core-spec.json': raw.coreSpec,
  'scene.json': {
    project: raw.project,
    subtitle: raw.subtitle,
    scene: raw.scene,
    dock: raw.dock,
    themes: raw.themes,
  },
};

fs.mkdirSync(outDir, { recursive: true });
for (const [file, value] of Object.entries(files)) {
  fs.writeFileSync(path.join(outDir, file), JSON.stringify(value, null, 2) + '\n', 'utf8');
}
console.log(`split-data: ${Object.keys(files).length} файлов в src/data из data.json`);
