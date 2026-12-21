/**
 * @fileoverview Узкая проба DOD-QNC-RUN: журнал требует бриф до doing и держит цепочку.
 * Движок Armory сюда не входит.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dod-qnc-run-'));
const run = (args) => spawnSync(process.execPath, [path.join(root, 'tools', 'factory-log.mjs'), ...args, '--dir', dir], { cwd: root, encoding: 'utf8' });

try {
  const steps = [
    run(['init']),
    run(['start', '--agent', 'opencode', '--model', 'probe']),
    run(['plan', '--task', 'T1|Число частиц|src/domain|регулятор', '--task', 'T2|Док|src/ui|слайдеры']),
    run(['brief', '--id', 'T1', '--goal', 'Буфер', '--anchor', 'spec/MATH.md', '--contract', '60..400', '--pitfall', 'Не мутировать data.json', '--step', 'src/domain/engine.ts|Буфер|npm run build', '--verify', 'npm run build']),
    run(['task', '--id', 'T1', '--status', 'doing', '--role', 'developer']),
    run(['check']),
  ];
  const show = run(['brief', '--id', 'T1', '--show']);
  if (steps.some((step) => step.status !== 0) || show.status !== 0 || !/READY/.test(show.stdout || '')) {
    console.error('FAIL: цепочка журнала не держится');
    process.exit(1);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
