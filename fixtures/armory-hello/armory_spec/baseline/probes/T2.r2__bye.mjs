/** @fileoverview Проба DOD-T2-BYE-ENTRY: `node src/bye.mjs` печатает ровно `bye`, `node src/cli.mjs` по-прежнему `hello`. Запуск из корня скоупа. */
import { spawnSync } from 'node:child_process';

const bye = spawnSync(process.execPath, ['src/bye.mjs'], { encoding: 'utf8' });
if (bye.status !== 0 || bye.stdout.trim() !== 'bye') {
  console.error(`FAIL: src/bye.mjs — ожидалось bye, получено ${JSON.stringify(bye.stdout.trim())}`);
  process.exit(1);
}
const cli = spawnSync(process.execPath, ['src/cli.mjs'], { encoding: 'utf8' });
if (cli.stdout.trim() !== 'hello') {
  console.error(`FAIL: src/cli.mjs должен остаться hello, получено ${JSON.stringify(cli.stdout.trim())}`);
  process.exit(1);
}
