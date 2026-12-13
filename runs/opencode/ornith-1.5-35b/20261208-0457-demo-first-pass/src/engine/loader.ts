/** Загрузка доменных данных — из статического агрегатора src/data/index.ts.
 *  Данные уже в сборке (отдельных запросов/путей через import.meta.url нет), поэтому
 *  loadAll просто отдаёт готовый объект; ошибка одного файла ловится на stage сборки (tsc). */

import type { NodeData, PresetData, TopologyData, ChannelData, AccentData, SpecData, CoreData } from './types';
import { data } from '../data';

export async function loadAll(): Promise<{
  nodes: NodeData[]; presets: PresetData[]; topologies: TopologyData[];
  channels: ChannelData[]; accents: AccentData[]; specs: SpecData[]; core: CoreData;
}> {
  return data;
}
