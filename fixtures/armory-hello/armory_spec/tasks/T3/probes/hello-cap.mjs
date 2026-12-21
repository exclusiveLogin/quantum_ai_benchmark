/** @fileoverview Проба DOD-T3-CAP: `hello()` возвращает ровно `Hello`. Запуск из корня скоупа. */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { hello } = await import(pathToFileURL(path.resolve('src/hello.mjs')).href);
if (hello() !== 'Hello') {
  console.error(`FAIL: ожидалось Hello, получено ${JSON.stringify(hello())}`);
  process.exit(1);
}
