import type { AccentData, AppData, ChannelData, CoreData, LogData, NodeData, PresetData, SpecData, TopologyData } from './types';

/** Откуда пришли данные сцены: файл data.json рядом со сборкой или снимок, вшитый в сборку. */
export type DataSource = 'data.json' | 'bundle';

/** Результат загрузки: данные и их источник (показывается в плашке шапки). */
export interface LoadedData {
  data: AppData;
  source: DataSource;
}

/**
 * Режет data.json на ту же структуру, что и scripts/sync-data.mjs (срезы src/data/*.json):
 * оба пути загрузки дают приложению одинаковую форму.
 * @param d разобранный data.json
 */
export function fromDataJson(d: Record<string, unknown>): AppData {
  const g = d as Record<string, never>;
  return {
    core: { core: g.core, scene: g.scene, controls: g.controls, presetDefault: g.presetDefault, instruments: g.instruments } as CoreData,
    nodes: g.nodes as NodeData[],
    presets: g.presets as PresetData[],
    topologies: g.topologies as TopologyData[],
    accents: g.accents as AccentData[],
    channels: g.channels as ChannelData[],
    logs: g.log as LogData,
    specs: g.specs as SpecData[],
  };
}

/** Минимальная проверка формы: без узлов, пресетов, топологий и параметров сцены рисовать нечего. */
function looksValid(a: AppData): boolean {
  return (
    Array.isArray(a.nodes) && a.nodes.length > 0 &&
    Array.isArray(a.presets) && a.presets.length > 0 &&
    Array.isArray(a.topologies) && a.topologies.length > 0 &&
    Array.isArray(a.accents) && Array.isArray(a.channels) && Array.isArray(a.specs) &&
    !!a.core?.core && !!a.core?.scene?.particleCount && !!a.logs?.messages
  );
}

/**
 * Снимок данных, вшитый в сборку: срезы src/data/*.json грузятся лениво динамическим import()
 * с литеральными путями — Vite выносит каждый срез в свой чанк.
 */
export async function loadBundled(): Promise<AppData> {
  const [core, nodes, presets, topologies, accents, channels, logs, specs] = await Promise.all([
    import('./core.json'),
    import('./nodes.json'),
    import('./presets.json'),
    import('./topologies.json'),
    import('./accents.json'),
    import('./channels.json'),
    import('./logs.json'),
    import('./specs.json'),
  ]);
  return {
    core: core.default as unknown as CoreData,
    nodes: nodes.default as NodeData[],
    presets: presets.default as unknown as PresetData[],
    topologies: topologies.default as unknown as TopologyData[],
    accents: accents.default as AccentData[],
    channels: channels.default as unknown as ChannelData[],
    logs: logs.default as unknown as LogData,
    specs: specs.default as SpecData[],
  };
}

/**
 * Загружает данные сцены для режима lite. Источник — файл `data.json` рядом с index.html
 * (сервера нет: это обычный статический файл), поэтому правка data.json видна в интерфейсе
 * без пересборки. Если файл не читается (открыто с file://, файла нет, битый JSON) — берётся
 * снимок, вшитый в сборку, и плашка источника говорит об этом прямо.
 */
export async function loadAppData(): Promise<LoadedData> {
  const bundled = loadBundled();
  try {
    const res = await fetch('./data.json', { cache: 'no-store' });
    if (res.ok) {
      const parsed = fromDataJson((await res.json()) as Record<string, unknown>);
      if (looksValid(parsed)) {
        bundled.catch(() => undefined);
        return { data: parsed, source: 'data.json' };
      }
    }
  } catch {
    /* статический файл недоступен — ниже честный откат на снимок сборки */
  }
  return { data: await bundled, source: 'bundle' };
}
