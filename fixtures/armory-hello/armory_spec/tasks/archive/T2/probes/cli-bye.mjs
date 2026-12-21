/** @fileoverview Проба DOD-T2-BYE: `node src/cli.mjs` печатает ровно `bye`. Запуск из корня скоупа. */
import { spawnSync } from 'node:child_process';

const out = spawnSync(process.execPath, ['src/cli.mjs'], { encoding: 'utf8' });
if (out.status !== 0 || out.stdout.trim() !== 'bye') {
  console.error(`FAIL: ожидалось bye, получено ${JSON.stringify(out.stdout.trim())}`);
  process.exit(1);
}
