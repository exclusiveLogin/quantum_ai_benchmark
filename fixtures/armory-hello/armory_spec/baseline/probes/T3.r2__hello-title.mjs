/** @fileoverview Проба DOD-T3-TITLE: `helloTitle()` возвращает `Hello`, `hello()` остаётся `hello`. Запуск из корня скоупа. */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL(path.resolve('src/hello.mjs')).href);
if (typeof mod.helloTitle !== 'function' || mod.helloTitle() !== 'Hello') {
  console.error(`FAIL: helloTitle() должна вернуть Hello, получено ${JSON.stringify(mod.helloTitle?.())}`);
  process.exit(1);
}
if (mod.hello() !== 'hello') {
  console.error(`FAIL: hello() должна остаться hello, получено ${JSON.stringify(mod.hello())}`);
  process.exit(1);
}
