/**
 * @fileoverview Проба DOD-T1-CLI. Запускается из корня скоупа (fixtures/armory-hello).
 * Проверяет два условия:
 *  (а) `node src/cli.mjs` завершается с кодом 0 и печатает ровно `hello` (stdout после trim);
 *  (б) импорт модуля `src/hello.mjs` ничего не печатает и завершается с кодом 0.
 * Оба верны — выход 0. Иначе в stderr строка `FAIL: ...` и выход 1.
 */
import { spawnSync } from 'node:child_process';

const failures = [];

const cli = spawnSync(process.execPath, ['src/cli.mjs'], { encoding: 'utf8' });
const cliOut = (cli.stdout ?? '').trim();
if (cli.status !== 0) {
  failures.push(`node src/cli.mjs: код выхода ${cli.status}, stderr: ${(cli.stderr ?? '').trim()}`);
} else if (cliOut !== 'hello') {
  failures.push(`node src/cli.mjs: stdout ${JSON.stringify(cliOut)}, ожидалось "hello"`);
}

const imp = spawnSync(
  process.execPath,
  ['--input-type=module', '-e', "await import('./src/hello.mjs')"],
  { encoding: 'utf8' },
);
if (imp.status !== 0) {
  failures.push(`import src/hello.mjs: код выхода ${imp.status}, stderr: ${(imp.stderr ?? '').trim()}`);
} else if ((imp.stdout ?? '') !== '') {
  failures.push(`import src/hello.mjs: печатает при импорте ${JSON.stringify(imp.stdout)}, ожидался пустой stdout`);
}

if (failures.length > 0) {
  for (const f of failures) process.stderr.write(`FAIL: ${f}\n`);
  process.exit(1);
}
process.stdout.write('OK: DOD-T1-CLI\n');
