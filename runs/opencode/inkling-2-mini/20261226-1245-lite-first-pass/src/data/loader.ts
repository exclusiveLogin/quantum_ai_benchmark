/**
 * Ленивая загрузка пакета данных сцены из src/data/*.json.
 *
 * Динамические import() с литеральными путями — Vite разбивает их в отдельные
 * чанки и грузит по требованию, поэтому значения сцены не вшиваются в разметку
 * и не блокируют первый кадр. При ошибке загрузки вызывающий код видит
 * отклонённый промис и переводит UI в состояние error.
 *
 * JSON-файлы грузятся как «сырые» модули: их значения типизуются по контракту
 * домена через явные касты на границе данных — без `any` и без фолбэков.
 */
import type {
  AccentDef,
  ChannelDef,
  DataBundle,
  LogMessageDef,
  NodeRecord,
  PresetDef,
  SpecCard,
  TopologyDef,
} from '../domain/types';

interface NodesJson { nodes: NodeRecord[]; }
interface PresetsJson { presets: PresetDef[]; }
interface AccentsJson { accents: AccentDef[]; }
interface TopologiesJson { topologies: TopologyDef[]; }
interface ChannelsJson { channels: ChannelDef[]; }
interface SpecsJson { specs: SpecCard[]; }
interface LogsJson { logMessages: LogMessageDef[]; }
interface CoreJson {
  particleCountDefault: number;
  particleCountMin: number;
  particleCountMax: number;
  particleCountStep: number;
}

/**
 * Загружает и агрегирует все файлы данных в один DataBundle.
 * @returns Promise<DataBundle> — 8 узлов, 4 пресета, 7 акцентов, 14 топологий,
 *   2 канала, 14 карточек, пул 12 сообщений и параметры числа частиц.
 */
export async function loadAll(): Promise<DataBundle> {
  const [nodes, presets, accents, topologies, channels, specs, logs, core] = await Promise.all([
    import('./nodes.json') as Promise<NodesJson>,
    import('./presets.json') as Promise<PresetsJson>,
    import('./accents.json') as Promise<AccentsJson>,
    import('./topologies.json') as Promise<TopologiesJson>,
    import('./channels.json') as Promise<ChannelsJson>,
    import('./specs.json') as Promise<SpecsJson>,
    import('./logs.json') as Promise<LogsJson>,
    import('./core.json') as Promise<CoreJson>,
  ]);

  return {
    nodes: nodes.nodes,
    presets: presets.presets,
    accents: accents.accents,
    topologies: topologies.topologies,
    channels: channels.channels,
    specs: specs.specs,
    logMessages: logs.logMessages,
    particleCountDefault: core.particleCountDefault,
    particleCountMin: core.particleCountMin,
    particleCountMax: core.particleCountMax,
    particleCountStep: core.particleCountStep,
  };
}
