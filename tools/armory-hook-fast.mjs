/**
 * @fileoverview Быстрый вход хука: без сессии и без защищённого пути не грузит ядро и не зовёт git.
 * Иначе передаёт тот же stdin в armory-hook.mjs.
 *
 * Корень скоупа берётся от целевого файла (ближайший `armory_spec/` / `.armory/`).
 * Без файла — workspace харнесса, не cwd: cwd может указать на чужой вложенный скоуп.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const event = process.argv[2] || '';
const harnessIdx = process.argv.indexOf('--harness');
const harness = harnessIdx > 0 ? String(process.argv[harnessIdx + 1] || '') : '';
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = ''; }

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function hasOverlay(dir) {
  return isDir(path.join(dir, 'armory_spec')) || isDir(path.join(dir, '.armory'));
}

function walkUp(start) {
  let cur = path.resolve(start);
  try {
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) cur = path.dirname(cur);
  } catch { /* путь ещё не создан */ }
  const origin = cur;
  while (true) {
    if (hasOverlay(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return origin;
    cur = parent;
  }
}

function parsePayload(raw) {
  try { return raw.trim() ? JSON.parse(raw) : {}; } catch { return {}; }
}

const payload = parsePayload(stdin);
// Дубль под Cursor: `.claude/settings.json` исполняется рядом с `.cursor/hooks.json` (см. armory-hook.mjs).
if (harness === 'claude' && payload.cursor_version) {
  process.exit(0);
}
// Тот же порядок, что у полного хука и `resolveSessionId`: id из payload харнесса важнее env.
const sid = String(
  payload.session_id
  || payload.conversation_id
  || process.env.ARMORY_SESSION_ID
  || process.env.ORCA_TERMINAL_HANDLE
  || process.env.HERDR_PANE_ID
  || process.env.CURSOR_SESSION_ID
  || process.env.CURSOR_CONVERSATION_ID
  || 'default',
).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'default';
const toolInput = payload.tool_input || payload.input || {};
const fileTarget = payload.file_path || toolInput.file_path || toolInput.path || toolInput.target_file || '';
const cwd = payload.cwd || process.cwd();
const workspace = Array.isArray(payload.workspace_roots) && payload.workspace_roots[0]
  ? payload.workspace_roots[0]
  : (payload.cwd || process.cwd());
const start = fileTarget
  ? (path.isAbsolute(String(fileTarget)) ? String(fileTarget) : path.resolve(cwd, String(fileTarget)))
  : workspace;
const root = walkUp(start);
const sessionFile = path.join(root, '.armory', 'sessions', `${sid}.json`);
const protectedHit = /armory_spec\/(?:canon|config\.json|overrides|process|codemode)|tools\/armory|\.cursor\/hooks\.json|\.claude\/settings\.json|ARMORY\.md/.test(stdin);
// Событие без id при живых сессиях скоупа ядро проверяет строжайшей политикой.
const anonymousLive = sid === 'default' && (() => {
  try { return fs.readdirSync(path.join(root, '.armory', 'sessions')).some((n) => n.endsWith('.json')); } catch { return false; }
})();
const fast = !fs.existsSync(sessionFile) && !anonymousLive && !protectedHit && event === 'before-edit';
if (fast) {
  process.stdout.write(`${JSON.stringify({ continue: true })}\n`);
  process.exit(0);
}
const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), 'armory-hook.mjs');
const run = spawnSync(process.execPath, [hook, ...process.argv.slice(2)], {
  cwd: root,
  input: stdin,
  encoding: 'utf8',
  env: { ...process.env, ARMORY_SCOPE: root },
});
if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);
process.exit(run.status ?? 1);
