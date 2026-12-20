/**
 * Режет data.json (канон значений сцены, лежит в корне прогона) на срезы src/data/*.json.
 *
 * Зачем: ТЗ требует одновременно «данные сцены одним файлом data.json в корне» (режим lite) и
 * «≥4 JSON в src/data/ с ленивой загрузкой import()». Чтобы источник был один, срезы не правятся
 * руками, а выводятся отсюда детерминированно; `npm run verify` сверяет, что они не разошлись.
 *
 * Запуск: `node scripts/sync-data.mjs` (вызывается из `npm run build`), `--check` — только сверка.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Раскладка data.json по срезам: имя файла → функция выборки.
 * @param {Record<string, any>} d разобранный data.json
 * @returns {Record<string, unknown>} содержимое срезов
 */
export function slices(d) {
  return {
    'core.json': { core: d.core, scene: d.scene, controls: d.controls, presetDefault: d.presetDefault, instruments: d.instruments },
    'nodes.json': d.nodes,
    'presets.json': d.presets,
    'topologies.json': d.topologies,
    'accents.json': d.accents,
    'channels.json': d.channels,
    'logs.json': d.log,
    'specs.json': d.specs,
  };
}

/**
 * Пишет (или сверяет) срезы. Возвращает список разошедшихся файлов.
 * @param {boolean} checkOnly только сравнить, ничего не писать
 */
export function sync(checkOnly = false) {
  const data = JSON.parse(readFileSync(join(root, 'data.json'), 'utf8'));
  const dir = join(root, 'src', 'data');
  mkdirSync(dir, { recursive: true });
  const drift = [];
  for (const [name, value] of Object.entries(slices(data))) {
    const file = join(dir, name);
    const text = JSON.stringify(value, null, 2) + '\n';
    const cur = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (cur !== text) {
      drift.push(name);
      if (!checkOnly) writeFileSync(file, text);
    }
  }
  return drift;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const drift = sync(check);
  if (check && drift.length) {
    console.error(`src/data расходится с data.json: ${drift.join(', ')}`);
    process.exit(1);
  }
  console.log(check ? 'src/data совпадает с data.json' : `src/data синхронизирован (${drift.length ? 'обновлено: ' + drift.join(', ') : 'без изменений'})`);
}
