/** Типы каталога. Значения приходят из JSON, не из разметки. */

export interface NodeRec {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
}

export interface PresetRec {
  id: string;
  label: string;
  accent: string;
  topology: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: string;
}

export interface AccentRec {
  id: string;
  label: string;
  hex: string;
}

export interface ChannelRec {
  id: string;
  label: string;
  role: string;
  hex: string;
}

export interface LogRec {
  level: string;
  source: string;
  tone: string;
}

export interface TopologyRec {
  id: string;
  label: string;
  blurb: string;
  pitch: number;
  family: string;
}

export interface RangeRec {
  min: number;
  max: number;
  step: number;
}

export interface CoreRec {
  title: string;
  subtitle: string;
  status: string;
  sceneCaption: string;
  sceneDetail: string;
  scopeCaption: string;
  particleDefault: number;
  particleMin: number;
  particleMax: number;
  particleStep: number;
  morphMs: number;
  historyLimit: number;
  bandsPerNode: number;
  speed: RangeRec;
  density: RangeRec;
  pulse: RangeRec;
}

export interface Catalog {
  nodes: NodeRec[];
  presets: PresetRec[];
  accents: AccentRec[];
  channels: ChannelRec[];
  logs: LogRec[];
  topologies: TopologyRec[];
  core: CoreRec;
}

/** Снимок кадра для приборов: эквалайзер и локус читают его, не осциллограф. */
export interface ClusterFrame {
  cx: number;
  cy: number;
  angle: number;
  major: number;
  minor: number;
  energy: number;
  count: number;
  hue: number;
  selected: boolean;
}

export interface LiveFrame {
  bins: Float32Array;
  peaks: Float32Array;
  clusters: ClusterFrame[];
  energySum: number;
  nodeCount: number;
  bandCount: number;
  selectedCount: number;
  time: number;
  /** Темп вращения: им дышит эквалайзер, не частотой импульсов. */
  speed: number;
}

export interface SceneBridge {
  topologyId: string;
  particleCount: number;
  speed: number;
  density: number;
  pulseHz: number;
  /** Индексы выбранных узлов. Пусто — никто не светится. */
  selected: number[];
  accent: [number, number, number];
  /** Цвет последнего выбранного узла для перекраски связей сцены. */
  sceneTint: [number, number, number] | null;
  theme: 'dark' | 'light';
  hues: number[];
  loads: number[];
  voltages: number[];
  morphMs: number;
  bandsPerNode: number;
  /** Наклон камеры этой топологии — из данных, не из разметки. */
  targetPitch: number;
}
