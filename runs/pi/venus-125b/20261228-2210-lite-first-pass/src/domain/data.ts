import type { AccentDatum, ChannelDatum, CoreSettings, LogDatum, NodeDatum, PresetDatum, SpecDatum, TopologyDatum } from './types';

/** Снимок lite-сцены: каждый раздел приходит отдельным ленивым JSON-модулем. */
export interface SceneData {
  nodes: NodeDatum[];
  presets: PresetDatum[];
  accents: AccentDatum[];
  channels: ChannelDatum[];
  specs: SpecDatum[];
  logs: LogDatum[];
  topologies: TopologyDatum[];
  core: CoreSettings;
}

/** Загружает значения из literal-путей, поэтому сборка самодостаточна и не зависит от API. */
export async function loadSceneData(): Promise<SceneData> {
  const [nodes, presets, accents, channels, specs, logs, topologies, core] = await Promise.all([
    import('../data/nodes.json'),
    import('../data/presets.json'),
    import('../data/accents.json'),
    import('../data/channels.json'),
    import('../data/specs.json'),
    import('../data/logs.json'),
    import('../data/topologies.json'),
    import('../data/core.json'),
  ]);
  return {
    nodes: nodes.default as NodeDatum[],
    presets: presets.default as PresetDatum[],
    accents: accents.default as AccentDatum[],
    channels: channels.default as ChannelDatum[],
    specs: specs.default as SpecDatum[],
    logs: logs.default as LogDatum[],
    topologies: topologies.default as TopologyDatum[],
    core: core.default as CoreSettings,
  };
}
