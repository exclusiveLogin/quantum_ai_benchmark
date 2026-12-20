/**
 * Единственный источник значений сцены — JSON в src/data/. Код значений не
 * знает: ни имён узлов, ни палитры, ни порогов связей. Загрузка ленивая,
 * динамическим import() с литеральными путями (требование ТЗ), результат
 * кешируется в singleton — движок сцены и виджеты читают одни и те же данные.
 */

export interface NodeItem {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  /** Оттенок узла — его идентичность; акцент его не меняет. */
  hue: string;
}

export interface PresetItem {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: string;
  /** Узлы, которые пресет подсвечивает при применении (эталоны приёмки). */
  activeNodes: string[];
}

export interface TopologyItem {
  id: string;
  label: string;
  family: string;
  camera: string;
  links: string;
  plane?: string;
  recursionDepth?: number;
  litNodes?: boolean;
  jagged?: boolean;
  /** Короткое описание для карточки «Спецификация ядра». */
  sub: string;
}

export interface ChannelItem {
  id: string;
  label: string;
  color: string;
  character: string;
}

export interface AccentItem {
  id: string;
  label: string;
  hex: string;
}

export interface LogTemplate {
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  /** core — от ядра, node — шаблон подставит id узла. */
  source: 'core' | 'node';
  /** Текст с токенами {nx} {v} {h} {load}, заменяемыми при выводе строки. */
  text: string;
}

export type SpecCard =
  | { kind: 'topology'; id: string }
  | { kind: 'info'; title: string; sub: string };

export interface CoreConfig {
  particleCount: { default: number; min: number; max: number; step: number };
  nodeClusters: { mapping: string };
  linkStyle: {
    maxPerNode: number;
    cutoffDefault: number;
    width: number;
    focusLink: { alphaMin: number; alphaMax: number; dashFlow: [number, number]; lineWidth: number };
  };
  layout: { scopeHeightPx: number; logMinHeightPx: number; sensorMinHeightPx: number };
}

export interface SceneData {
  nodes: { count: number; idPrefix: string; channelPrefix: string; items: NodeItem[] };
  presets: { items: PresetItem[] };
  topologies: { default: string; morphMs: number; items: TopologyItem[] };
  channels: { items: ChannelItem[] };
  accents: { items: AccentItem[] };
  logs: { historyLimit: number; animMs: number; smoothScrollMs: number; pool: LogTemplate[] };
  specs: { items: SpecCard[] };
  core: CoreConfig;
}

let cache: SceneData | null = null;

/** Данные после загрузки; до завершения — null (UI показывает состояние загрузки). */
export function getSceneData(): SceneData | null {
  return cache;
}

/**
 * Ленивая загрузка всех разделов данных. Пути литеральные — Vite режет их на
 * чанки и типы выводятся статично; приведение через unknown гасит расхождение
 * между выведенной формой JSON-модуля и контрактом (необязательные поля).
 */
export async function loadSceneData(): Promise<SceneData> {
  if (cache) return cache;
  const [nodes, presets, topologies, channels, accents, logs, specs, core] = await Promise.all([
    import('./nodes.json'),
    import('./presets.json'),
    import('./topologies.json'),
    import('./channels.json'),
    import('./accents.json'),
    import('./logs.json'),
    import('./specs.json'),
    import('./core.json'),
  ]);
  cache = {
    nodes: nodes.default as unknown as SceneData['nodes'],
    presets: presets.default as unknown as SceneData['presets'],
    topologies: topologies.default as unknown as SceneData['topologies'],
    channels: channels.default as unknown as SceneData['channels'],
    accents: accents.default as unknown as SceneData['accents'],
    logs: logs.default as unknown as SceneData['logs'],
    specs: specs.default as unknown as SceneData['specs'],
    core: core.default as unknown as SceneData['core'],
  };
  return cache;
}
