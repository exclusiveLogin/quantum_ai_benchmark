/**
 * Складывает src/data/*.json в один data.json в корне прогона.
 * Это снимок режима lite: его же вшивает сборка.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(runDir, 'src', 'data');
const keys = ['nodes', 'presets', 'accents', 'channels', 'logs', 'topologies', 'core'];
const snap = {};
for (const key of keys) {
  snap[key] = JSON.parse(fs.readFileSync(path.join(dataDir, `${key}.json`), 'utf8'));
}
fs.writeFileSync(path.join(runDir, 'data.json'), `${JSON.stringify(snap, null, 2)}\n`);
