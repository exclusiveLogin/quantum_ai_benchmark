/**
 * @fileoverview Узкая проба DOD-QNC-REPORTING: каскад отчётов, без самопроверки движка Armory.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = spawnSync(process.execPath, [path.join(root, 'tools', 'reports.mjs')], { cwd: root, encoding: 'utf8' });
const out = `${run.stdout || ''}${run.stderr || ''}`;
if (run.status !== 0 || !/REPORTS — PASS/.test(out)) {
  console.error(out || 'FAIL: отчёты не собрались');
  process.exit(1);
}
process.exit(0);
