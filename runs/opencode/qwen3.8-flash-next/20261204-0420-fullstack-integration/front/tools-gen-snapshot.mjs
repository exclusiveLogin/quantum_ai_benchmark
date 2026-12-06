// Собирает офлайн-снимок сцены из канонических JSON в tools-data/ — в ТОМ ЖЕ формате, что отдаёт
// GET /api/v1/scene. Запуск: node tools-gen-snapshot.mjs (из front/). Два адресата (doc/target-run.md):
// public/data.json — рядом с артефактом (vite кладёт в dist/, офлайн-путь фронта, E/G1b) и
// ../data.json — корень прогона (форма канона, режим lite). Онлайн-источник один: API (B1).
import fs from 'node:fs';

const read = (f) => JSON.parse(fs.readFileSync('./tools-data/' + f, 'utf8'));
const core = read('core.json');
const nodesFile = read('nodes.json');
const topologiesFile = read('topologies.json');
const presetsFile = read('presets.json');
const accentsFile = read('accents.json');
const logs = read('logs.json');
const channels = read('channels.json');

// узлы: index 0..7 — как в индексе фронта (сервер хранит ord=index)
const nodes = nodesFile.nodes.map((n, i) => ({ index: i, id: n.id, name: n.name, channel: n.channel, voltage: n.voltage, load: n.load, hue: n.hue }));

// пресеты: акцент — hex (в фронтовом JSON он уже hex)
const presets = presetsFile.items.map((p) => {
  const out = { id: p.id, label: p.label, accent: p.accent, topology: p.topology };
  if (p.topologyAlt) out.topologyAlt = p.topologyAlt;
  Object.assign(out, { speed: p.speed, linkDensity: p.linkDensity, pulseHz: p.pulseHz, logMood: p.logMood, selects: p.selects ?? [] });
  return out;
});

const snapshot = {
  core,
  channels,
  logs,
  nodes,
  presets,
  topologies: { base: 'sphere', items: topologiesFile.items },
  accents: accentsFile.items,
};

fs.mkdirSync('./public', { recursive: true });
fs.writeFileSync('./public/data.json', JSON.stringify(snapshot, null, 2) + '\n');
// Канон формы (doc/target-run.md): данные сцены одним файлом — и в КОРНЕ прогона (data.json),
// это источник для режима lite; vite кладёт public/data.json рядом с index.html в dist/, чтобы
// сборка открывалась офлайн и на Pages, где публикуется только front/dist.
fs.writeFileSync('../data.json', JSON.stringify(snapshot, null, 2) + '\n');
console.log('public/data.json:', fs.statSync('./public/data.json').size, 'байт; узлов', nodes.length, ', пресетов', presets.length, ', топологий', snapshot.topologies.items.length);
