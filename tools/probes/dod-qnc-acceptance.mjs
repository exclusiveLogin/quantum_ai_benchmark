/**
 * @fileoverview Узкая проба DOD-QNC-ACCEPTANCE: связность канона, роли и двери ТЗ.
 * Движок Armory сюда не входит.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = spawnSync(process.execPath, [path.join(root, 'audit', 'checks', 'spec-coherence.mjs')], { cwd: root, encoding: 'utf8' });
const out = `${run.stdout || ''}${run.stderr || ''}`;
if (run.status !== 0 || !/VERIFY:SPEC — PASS/.test(out)) {
  console.error(out || 'FAIL: связность канона не прошла');
  process.exit(1);
}
process.exit(0);
