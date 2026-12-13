/**
 * Типы данных сцены и настроек.
 *
 * Значения приходят из `data.json` (через `src/data/*.json`, см. `scripts/split-data.mjs`),
 * поэтому здесь описаны только формы, без единой константы сцены.
 */

export type Theme = 'dark' | 'light';
export type ThemeSetting = Theme | 'auto';

export type TopologyId =
  | 'sphere'
  | 'torus'
  | 'disc'
  | 'helix'
  | 'bundle'
  | 'bundle-broken'
  | 'fractal-tree'
  | 'fractal-shell'
  | 'fractal-snowflake'
  | 'fractal-tetra'
  | 'shard-field'
  | 'vortex'
  | 'lattice-cube'
  | 'nebula';

/** Уровень сообщения лога: он же определяет цвет источника строки. */
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';

/** Тон лога, который задаёт пресет: спокойный, тревожный, дрейфующий, перегретый. */
export type LogMood = 'calm' | 'warn' | 'info' | 'pulse';

/** Узел ядра: идентичность (hue), данные канала и нагрузка. */
export interface NodeDatum {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
}

/** Акцентный цвет интерфейса и сцены; `auto` означает «взять из пресета». */
export interface AccentDatum {
  id: string;
  label: string;
  hex: string;
}

/** Пресет-эталон: акцент, топология, темпы и тон лога. */
export interface PresetDatum {
  id: string;
  label: string;
  accent: string;
  topology: TopologyId;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: LogMood;
}

/** Описание топологии: морфология живёт в генераторе, здесь — параметры связей и камеры. */
export interface TopologyDatum {
  id: TopologyId;
  label: string;
  family: string;
  term: string;
  description: string;
  cameraPitch: number;
  linkCutoff: number;
  maxLinks: number;
  linkStyle: string;
  jagged?: boolean;
}

/** Канал осциллографа: характер волны и цвет. */
export interface ChannelDatum {
  id: string;
  label: string;
  color: string;
  kind: 'impulse' | 'wave';
  rateScale: number;
}

/** Сообщение пула лога: тон сообщения привязан к пресету через `moods`. */
export interface LogMessageDatum {
  level: LogLevel;
  text: string;
  moods: LogMood[];
}

/** Информационная карточка спецификации ядра. */
export interface CoreSpecDatum {
  title: string;
  term: string;
  note: string;
}

export type SliderId = 'speed' | 'density' | 'pulseHz' | 'particleCount';

/** Ползунок дока: диапазон и формат значения тоже данные, а не константы разметки. */
export interface SliderDatum {
  id: SliderId;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  digits: number;
}

/** Настройки сцены и дока: границы, длительности анимаций, история лога. */
export interface SceneSettings {
  project: string;
  subtitle: string;
  scene: {
    particleCount: number;
    particleMin: number;
    particleMax: number;
    particleStep: number;
    morphMs: number;
    perspective: number;
    sphereRadius: number;
    linkMaxPerNode: number;
    logHistoryLimit: number;
    logAnimMs: number;
    logScrollMs: number;
  };
  dock: { sliders: SliderDatum[] };
  themes: Theme[];
}

/** Полный набор данных приложения, собранный загрузчиком. */
export interface DataBundle {
  nodes: NodeDatum[];
  presets: PresetDatum[];
  topologies: TopologyDatum[];
  accents: AccentDatum[];
  channels: ChannelDatum[];
  logMessages: LogMessageDatum[];
  coreSpec: CoreSpecDatum[];
  settings: SceneSettings;
}

/** Строка лога с стабильной идентичностью (по ключу, а не по индексу массива). */
export interface LogLine {
  key: number;
  time: string;
  source: string;
  level: LogLevel;
  code: string;
  value: string;
  text: string;
  nodeIndex: number | null;
}

/** Параметры, которыми управляет интерфейс и которые читает движок сцены. */
export interface SceneParams {
  speed: number;
  density: number;
  pulseHz: number;
  particleCount: number;
  topologyId: TopologyId;
  selectedNodes: number[];
}

/** Статистика одного кластера для прибора «локус». */
export interface ClusterStat {
  nodeIndex: number;
  hue: number;
  count: number;
  energy: number;
  centroid: { x: number; y: number };
  rms: number;
  major: number;
  minor: number;
  angle: number;
}

/** Снимок кадра: его забирают приборы, чтобы жить от геометрии, а не от таймера. */
export interface SceneFrame {
  clusters: ClusterStat[];
  depthHist: number[][];
  depthMax: number;
  selected: boolean[];
  yaw: number;
  pitch: number;
}
