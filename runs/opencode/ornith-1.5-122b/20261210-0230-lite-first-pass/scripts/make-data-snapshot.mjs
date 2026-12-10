// Собрать единый файл data.json в корне прогона из источников src/data/*.json (режим lite).
// Источник значений — src/data; этот снимок — зеркало для контракта «данные одним файлом».
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const dataDir = join(here, '..', 'src', 'data')
const out = join(here, '..', 'data.json')

const read = (name) => JSON.parse(readFileSync(join(dataDir, name), 'utf8'))

const snap = {
  generatedBy: 'scripts/make-data-snapshot.mjs',
  mode: 'lite',
  nodes: read('nodes.json').nodes,
  accents: read('accents.json').options,
  channels: read('channels.json').channels,
  presets: read('presets.json').presets.map(({ note, ...rest }) => rest),
  logPool: read('logMessages.json').messages,
  specCards: read('specs.json').cards,
  topologyCards: read('topologyCards.json').cards,
}

writeFileSync(out, JSON.stringify(snap, null, 2))
console.log(`data.json: ${snap.nodes.length} узлов, ${snap.presets.length} пресетов, ${snap.topologyCards.length} топологий -> ${out}`)
