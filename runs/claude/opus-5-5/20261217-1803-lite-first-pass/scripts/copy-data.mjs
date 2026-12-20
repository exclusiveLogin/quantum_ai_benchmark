/**
 * Кладёт data.json рядом с собранным index.html (dist/data.json): в режиме lite снимок сцены
 * лежит при статике так же, как в корне прогона, и виден без сервера.
 */
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('dist/index.html не найден: сначала vite build');
  process.exit(1);
}
copyFileSync(join(root, 'data.json'), join(root, 'dist', 'data.json'));
console.log('dist/data.json готов');
