import type { Catalog } from '../domain/types';

/**
 * Ленивая загрузка снимка. Путь у import() литеральный — так Vite
 * вшивает JSON в сборку, а компоненты не держат числа сами.
 */
export async function loadCatalog(): Promise<Catalog> {
  const [nodes, presets, accents, channels, logs, topologies, core] = await Promise.all([
    import('../data/nodes.json'),
    import('../data/presets.json'),
    import('../data/accents.json'),
    import('../data/channels.json'),
    import('../data/logs.json'),
    import('../data/topologies.json'),
    import('../data/core.json'),
  ]);
  return {
    nodes: nodes.default,
    presets: presets.default,
    accents: accents.default,
    channels: channels.default,
    logs: logs.default,
    topologies: topologies.default,
    core: core.default,
  };
}
