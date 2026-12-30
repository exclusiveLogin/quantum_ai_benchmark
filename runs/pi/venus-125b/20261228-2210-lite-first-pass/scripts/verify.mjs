#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.verify');
fs.mkdirSync(out, { recursive: true });
const run = (command, args, outFile) => {
  const result = spawnSync(command, args, {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    shell: process.platform === 'win32' && command === 'npm',
    maxBuffer: 20 * 1024 * 1024,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (outFile) fs.writeFileSync(path.join(root, outFile), output);
  return { command: [command, ...args].join(' '), code: result.status ?? 1, out: outFile };
};

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const checks = [];
const check = (name, condition, detail) => {
  checks.push({ name, pass: Boolean(condition), detail });
  if (!condition) {
    fs.writeFileSync(path.join(out, 'verify-results.json'), JSON.stringify({ passed: false, checks, commands: [] }, null, 2));
    console.error(`FAIL: ${name}: ${detail}`);
    process.exit(1);
  }
};

const pkg = readJson('package.json');
const data = readJson('data.json');
check('package scripts', pkg.scripts?.build?.includes('tsc --noEmit') && pkg.scripts.lite === 'node scripts/lite-door.mjs', JSON.stringify(pkg.scripts));
check('relative base', fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8').includes("base: './'"), 'Vite base должен быть ./');
check('8 узлов', data.nodes.length === 8, `nodes=${data.nodes.length}`);
check('14 топологий', data.topologies.length === 14, `topologies=${data.topologies.length}`);
check('14 карточек топологий без фиктивных спецификаций', fs.readdirSync(path.join(root, 'src/data')).includes('topologies.json') && !fs.existsSync(path.join(root, 'src/data/specs.json')) && fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8').includes('topology-library'), 'specs.json удалён, в App остались 14 карточек топологий');
check('4 пресета', data.presets.length === 4, `presets=${data.presets.length}`);
check('2 канала', data.channels.length === 2, `channels=${data.channels.length}`);
check('150 частиц по умолчанию', data.core.particleCount.default === 150, JSON.stringify(data.core.particleCount));
check('240 записей лога', data.core.logHistoryLimit === 240, String(data.core.logHistoryLimit));
const dataFiles = fs.readdirSync(path.join(root, 'src/data')).filter((f) => f.endsWith('.json'));
check('отдельные JSON-данные', dataFiles.length >= 4, dataFiles.join(','));
check('Canvas 2D без 3D-библиотек', !fs.readFileSync(path.join(root, 'package.json'), 'utf8').match(/three|@react-three|@babylonjs|playwright.*three/i), 'Three.js/Babylon.js не используются');

const build = run('npm', ['run', 'build'], '.verify/build-final.out');
if (build.code !== 0) {
  fs.writeFileSync(path.join(out, 'verify-results.json'), JSON.stringify({ passed: false, checks, commands: [build] }, null, 2));
  process.exit(build.code);
}
const acceptance = run(process.execPath, ['scripts/acceptance.mjs'], '.verify/acceptance-final.out');
const commands = [build, acceptance];
const passed = acceptance.code === 0;
const report = {
  passed,
  date: new Date().toISOString(),
  commands,
  checks,
  data: { nodes: data.nodes.length, topologies: data.topologies.length, presets: data.presets.length, channels: data.channels.length, particles: data.core.particleCount, logHistoryLimit: data.core.logHistoryLimit },
};
fs.writeFileSync(path.join(out, 'verify-results.json'), JSON.stringify({ ...report, ok: passed }, null, 2));
const now = new Date().toISOString();
const writeVerify = (step, status, how, facts, skip = {}) => {
  const file = path.join(out, `verify_${step}.json`);
  const body = { schemaVersion: 1, run: '20261228-2210-lite-first-pass', step, checkedAt: now, status, how, facts, problems: passed ? [] : ['acceptance failed'], skip };
  fs.writeFileSync(file, JSON.stringify(body, null, 2));
  return { file, ...body };
};
const artifacts = [
  writeVerify('01', 'ok', ['npm run verify'], { checks, data: report.data }),
  writeVerify('02', build.code === 0 ? 'ok' : 'problem', ['npm run build'], { build: build.code, base: './' }),
  writeVerify('03', acceptance.code === 0 ? 'ok' : 'problem', ['node scripts/lite-door.mjs --port 5178', 'node scripts/acceptance.mjs'], { viewport: '1280x900', headless: true, url: 'http://127.0.0.1:5178/' }),
];
const summary = { schemaVersion: 1, run: '20261228-2210-lite-first-pass', step: '00', checkedAt: now, status: passed ? 'ok' : 'problem', how: ['npm run verify'], facts: { checks: checks.length, build: build.code, acceptance: acceptance.code }, problems: passed ? [] : ['acceptance failed'], skip: {}, artifacts };
fs.writeFileSync(path.join(out, 'verify_summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ok: passed, build: build.code, acceptance: acceptance.code, checks: checks.length, data: report.data }, null, 2));
if (!passed) process.exit(1);
