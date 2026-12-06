// npm run lite — запуск стенда в режиме lite средствами самого стенда (tools/run.mjs --mode lite).
// Канон режимов: f1730e0 (spec-fullstack/ACCEPTANCE G) — lite = статика без сервера, full = compose.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let dir = ROOT;
while (dir !== path.dirname(dir) && !fs.existsSync(path.join(dir, 'tools', 'run.mjs'))) dir = path.dirname(dir);
const runner = path.join(dir, 'tools', 'run.mjs');
if (!fs.existsSync(runner)) { console.error('не найден tools/run.mjs — запуск из репозитория стенда'); process.exit(1); }

const r = spawnSync(process.execPath, [runner, ROOT, '--mode', 'lite'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
