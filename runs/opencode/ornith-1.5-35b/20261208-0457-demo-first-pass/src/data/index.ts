/** Агрегатор доменных данных: СТАТИЧЕСКИЙ import src/data/*.json в один модуль.
 *  Статика вместо динамических chunk-импортов — сборка не делает отдельных запросов,
 *  пути не разрешаются через import.meta.url (надёжно во вложенном пути и на Pages),
 *  данные отделены от кода: источник значений — src/data/*.json. */

import nodes from './nodes.json';
import presets from './presets.json';
import topologies from './topologies.json';
import accents from './accents.json';
import channels from './channels.json';
import specs from './specs.json';
import core from './core.json';

import type { NodeData, PresetData, TopologyData, ChannelData, AccentData, SpecData, CoreData } from '../engine/types';

export const nodesData: NodeData[] = nodes.nodes;
export const presetsData: PresetData[] = presets.presets as PresetData[];
export const topologiesData: TopologyData[] = topologies.topologies as TopologyData[];
export const accentsData: AccentData[] = accents.accents;
export const channelsData: ChannelData[] = channels.channels as ChannelData[];
export const specsData: SpecData[] = specs.specs;
export const coreData: CoreData = core.core;

/** Единый объект данных, как у корневого data.json (те же ключи). */
export const data = {
  nodes: nodesData,
  presets: presetsData,
  topologies: topologiesData,
  accents: accentsData,
  channels: channelsData,
  specs: specsData,
  core: coreData,
};
