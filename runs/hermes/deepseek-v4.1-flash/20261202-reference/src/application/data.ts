import type { AccentRec, ChannelRec, CoreCfg, LogRec, NodeRec, PresetRec, SpecRec } from '../domain/types';

export interface QncData {
  core: CoreCfg;
  nodes: NodeRec[];
  logs: LogRec[];
  presets: PresetRec[];
  channels: ChannelRec[];
  specs: SpecRec[];
  accents: AccentRec[];
}

/** Lazy, literal-specifier imports so Vite bundles every JSON into its own chunk. */
export async function loadData(): Promise<QncData> {
  const core = await import('../data/core.json');
  const nodes = await import('../data/nodes.json');
  const logs = await import('../data/logs.json');
  const presets = await import('../data/presets.json');
  const channels = await import('../data/channels.json');
  const specs = await import('../data/specs.json');
  const accents = await import('../data/accents.json');
  return {
    core: core.default as CoreCfg,
    nodes: nodes.default as NodeRec[],
    logs: logs.default as LogRec[],
    presets: presets.default as PresetRec[],
    channels: channels.default as ChannelRec[],
    specs: specs.default as SpecRec[],
    accents: accents.default as AccentRec[],
  };
}
