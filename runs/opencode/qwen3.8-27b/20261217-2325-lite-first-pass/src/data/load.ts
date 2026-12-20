import type {
  AccentDef,
  ChannelDef,
  NodeDef,
  PresetDef,
  SceneCore,
  SceneData,
  SpecDef,
  TopologyDef,
  WidgetsDef,
} from '../types';

/**
 * Ленивая загрузка данных сцены: dynamic import() с литеральными путями (требование ТЗ).
 * Модули src/data/*.json генерируются из data.json скриптом scripts/sync-data.mjs —
 * единый источник значений, никакого хардкода в разметке.
 */
export async function loadSceneData(): Promise<SceneData> {
  const [core, nodes, presets, topologies, accents, channels, specs, log, widgets] = await Promise.all([
    import('./core.json'),
    import('./nodes.json'),
    import('./presets.json'),
    import('./topologies.json'),
    import('./accents.json'),
    import('./channels.json'),
    import('./specs.json'),
    import('./log.json'),
    import('./widgets.json'),
  ]);
  // JSON-модули дают широкие типы (string вместо union, number[] вместо кортежа) — сужаем
  return {
    core: core.default as SceneCore,
    nodes: nodes.default as NodeDef[],
    presets: presets.default as PresetDef[],
    topologies: topologies.default as TopologyDef[],
    accents: accents.default as AccentDef[],
    channels: channels.default as ChannelDef[],
    specs: specs.default as SpecDef[],
    log: log.default as SceneData['log'],
    widgets: widgets.default as WidgetsDef,
  };
}
