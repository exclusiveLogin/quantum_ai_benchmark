import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'data.json');
const target = path.join(root, 'dist', 'data.json');
if (!fs.existsSync(source)) throw new Error('data.json отсутствует в корне прогона');
fs.copyFileSync(source, target);
console.log(`data: ${path.relative(root, source)} -> ${path.relative(root, target)}`);
