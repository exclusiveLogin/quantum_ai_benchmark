/**
 * Дверь `npm run lite`: отдаёт собранную статику dist/ вместе с data.json, без сервера данных.
 * Порт — `--port N` или переменная PORT (по умолчанию 5178). Останов — Ctrl-C.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './static-server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('Нет dist/index.html — сначала `npm run build`.');
  process.exit(1);
}
const i = process.argv.indexOf('--port');
const port = Number(i > 0 ? process.argv[i + 1] : process.env.PORT || 5178);
const srv = await serveStatic({ root: dist, mount: '/', port });
console.log(`lite: ${srv.url}  (статика dist/ + data.json, сервера данных нет; Ctrl-C — стоп)`);
const stop = () => srv.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
