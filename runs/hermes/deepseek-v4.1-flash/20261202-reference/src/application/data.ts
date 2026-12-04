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

/** Как выглядит файл данных сцены (data.json в корне прогона). */
interface SceneFile {
  particleCount: CoreCfg['particleCount'];
  core: Omit<CoreCfg, 'particleCount'>;
  nodes: NodeRec[];
  presets: PresetRec[];
  specs: SpecRec[];
  accents: AccentRec[];
  channels: ChannelRec[];
  logs: LogRec[];
}

/**
 * Данные сцены приходят ОДНИМ файлом и читаются В РАНТАЙМЕ.
 *
 * Почему не `import ... from '../data/*.json'`: тогда данные вшиваются в бандл при сборке, и правка
 * файла не меняет ничего — источник оказывается не отделён от кода. Здесь наоборот: файл лежит в
 * корне прогона (копия — рядом со сборкой), приложение его запрашивает, и изменение файла видно в
 * интерфейсе после перезагрузки.
 */
export async function loadData(): Promise<QncData> {
  const res = await fetch('./data.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`data.json не прочитан: ${res.status}`);
  const raw = (await res.json()) as SceneFile;
  return {
    core: { ...raw.core, particleCount: raw.particleCount },
    nodes: raw.nodes,
    logs: raw.logs,
    presets: raw.presets,
    channels: raw.channels,
    specs: raw.specs,
    accents: raw.accents,
  };
}
