/**
 * Генератор data.json из доменного справочника (B4): форма снимка сцены — одна
 * на обеих сторонах. data.json — то, что фронт читает без сервера (offline),
 * и ровно та же форма, что отдаёт GET /api/v1/scene.
 * Скрипт сверяет существующий файл со свежим снимком: если расходятся —
 * перезаписывает и сообщает, что именно обновилось. Запуск: node scripts/gen-data.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneSnapshot } from '../dist/domain/reference.js';

const runRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const target = path.join(runRoot, 'data.json');

const fresh = sceneSnapshot();
const freshText = JSON.stringify(fresh, null, 2) + '\n';

let previous = null;
try {
  previous = JSON.parse(readFileSync(target, 'utf8'));
} catch {
  previous = null;
}

const same = previous !== null && JSON.stringify(previous) === JSON.stringify(fresh);
if (same) {
  console.log('data.json уже совпадает со справочником домена — изменений нет');
} else {
  writeFileSync(target, freshText, 'utf8');
  const changedKeys = previous === null
    ? ['(файл создан)']
    : Object.keys(fresh).filter((k) => JSON.stringify(previous[k]) !== JSON.stringify(fresh[k]));
  console.log(`data.json перезаписан из домена; изменились ключи: ${changedKeys.join(', ') || 'нет (порядок/формат)'}`);
}