#!/usr/bin/env node
/**
 * Сборка data.json для режима lite.
 *
 * data.json в корне прогона — сериализованный вид(modules) src/data/*.json:
 * один и тот же источник, nenhuma разнарядка значений. Запускается до vite build
 * (assemble) и после — с --copy (копия в dist), чтобы сборка открывалась из папки.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const dataDir = path.join(runRoot, 'src', 'data');

const read = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));

function assemble() {
  const nodes = read('nodes.json');
  const presets = read('presets.json');
  const scene = read('scene.json');
  const channels = read('channels.json');
  const logs = read('logs.json');
  const accents = read('accents.json');
  const specs = read('specs.json');
  return {
    schema: 1,
    project: 'Quantum Neural Core',
    mode: 'lite',
    nodes,
    presets,
    scene,
    channels,
    logs,
    accents,
    specs,
  };
}

const copyToDist = () => {
  const dist = path.join(runRoot, 'dist');
  if (!fs.existsSync(dist)) return false;
  fs.copyFileSync(path.join(runRoot, 'data.json'), path.join(dist, 'data.json'));
  return true;
};

const payload = assemble();
const out = path.join(runRoot, 'data.json');
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n', 'utf8');
if (process.argv.includes('--copy')) {
  const ok = copyToDist();
  console.log(`build-data: data.json собран (${Object.keys(payload).length} секций)${ok ? ', скопирован в dist/' : ''}`);
} else {
  console.log(`build-data: data.json собран (${Object.keys(payload).length} секций)`);
}
