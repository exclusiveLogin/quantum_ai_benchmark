/**
 * @fileoverview Проба Baseline `DOD-BASE-HELLO`: функция `hello()` возвращает ровно `hello`.
 *
 * Проверяется контракт функции, а не печать файла: так вынос печати в отдельную точку входа
 * не ломает Baseline, а смена фразы ломает. Запуск — из корня скоупа `fixtures/armory-hello`.
 */
import { spawnSync } from 'node:child_process';

const out = spawnSync(process.execPath, ['--input-type=module', '-e', "import('./src/hello.mjs').then((m) => process.stdout.write('RET:' + m.hello()))"], { encoding: 'utf8' });
const ret = (out.stdout.match(/RET:(.*)$/) || [])[1];
if (out.status !== 0 || ret !== 'hello') {
  console.error(`FAIL: hello() должна вернуть ровно hello, получено ${JSON.stringify(ret)}`);
  process.exit(1);
}
process.exit(0);
