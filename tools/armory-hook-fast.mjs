/**
 * @fileoverview Быстрый вход хука: без сессии и без защищённого пути не грузит ядро и не зовёт git.
 * Иначе передаёт тот же stdin в armory-hook.mjs.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const event = process.argv[2] || '';
const root = process.cwd();
const sid = String(process.env.ARMORY_SESSION_ID || 'default').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'default';
const sessionFile = path.join(root, '.armory', 'sessions', `${sid}.json`);
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = ''; }
const protectedHit = /armory_spec\/(?:canon|config\.json|overrides|process|codemode)|tools\/armory|\.cursor\/hooks\.json|\.claude\/settings\.json|ARMORY\.md/.test(stdin);
const fast = !fs.existsSync(sessionFile) && !protectedHit && event === 'before-edit';
if (fast) {
  process.stdout.write(`${JSON.stringify({ continue: true })}\n`);
  process.exit(0);
}
const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), 'armory-hook.mjs');
const run = spawnSync(process.execPath, [hook, ...process.argv.slice(2)], {
  cwd: root,
  input: stdin,
  encoding: 'utf8',
  env: process.env,
});
if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);
process.exit(run.status ?? 1);
