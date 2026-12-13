/** Генератор корневого data.json — офлайн-снимок сцены для режима lite (канон: data.json в корне
 *  прогона, читается стендом; tools/run.mjs --mode lite --check, tools/verify.mjs шаг `data`).
 *  Источник — src/data/*.json (данные отделены от кода, lazy import в приложении). Пересобирается
 *  на сборке, чтобы файл не старел. Формы ключей: узлы, пресеты, топологии, акценты, каналы, specs, core. */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const runRoot = join(__dirname, '..');          // корень прогона (где лежит data.json)
const dataDir = join(__dirname, '..', 'src', 'data');

const sources = ['nodes', 'presets', 'topologies', 'accents', 'channels', 'specs', 'core'];
const snapshot = {};
for (const key of sources) {
  const raw = readFileSync(join(dataDir, `${key}.json`), 'utf8');
  snapshot[key] = JSON.parse(raw);
}

const out = join(runRoot, 'data.json');
writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
console.log(`data.json: ${sources.length} слоёв — ${Object.keys(snapshot).join(', ')}`);
