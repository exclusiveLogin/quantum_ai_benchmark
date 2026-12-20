/** Типы данных сцены. Значения приходят только из data.json (через срезы src/data/*.json). */

/** Узел нейро-ядра: строка инспектора, кластер частиц, группа полос приборов. */
export interface NodeData {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  /** Оттенок узла — его идентичность; акцент его не перекрашивает. */
  hue: string;
}

/** Тон лога, задаваемый пресетом. */
export type LogMood = 'calm' | 'warn' | 'info' | 'pulse';

/** Пресет-эталон: топология, акцент, темпы и тон лога. Узлы пресет не выбирает. */
export interface PresetData {
  id: string;
  label: string;
  accent: string;
  topology: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: LogMood;
  /** Общая нагрузка ядра в этом режиме (0..1) — двигает виджет НАГРУЗКА ЯДРА. */
  coreLoad: number;
  /** Сила пульса яркости сцены. */
  pulseGain: number;
}

/** Пункт выпадашки акцента; у «Авто» hex пустой. */
export interface AccentData {
  id: string;
  label: string;
  hex: string;
}

/** Карточка топологии из библиотеки. */
export interface TopologyData {
  id: string;
  label: string;
  text: string;
  family: string;
  recursionDepth?: number;
  /** Предпочтительный наклон камеры (рад) и крен, к которым камера плавно доворачивает. */
  camera: { tilt: number; roll: number };
  /** Порог «близости» связи в мировых единицах. */
  linkCutoff: number;
  links: string;
  litNodes?: boolean;
  jagged?: boolean;
}

/** Информационная карточка спецификации ядра. */
export interface SpecData {
  id: string;
  title: string;
  text: string;
}

/** Канал осциллографа. */
export interface ChannelData {
  id: string;
  label: string;
  color: string;
  kind: 'pulse' | 'energy';
}

/** Уровень строки лога. */
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';

/** Сообщение из пула лога: уровень привязан к тексту. */
export interface LogMessageData {
  id: string;
  level: LogLevel;
  source: 'core' | 'node';
  text: string;
  unit: string;
  value: 'coherence' | 'voltage' | 'load' | 'pulse' | 'energy' | 'density' | 'drift';
}

/** Настройки лога и веса уровней по тону пресета. */
export interface LogData {
  history: number;
  animMs: number;
  scrollMs: number;
  messages: LogMessageData[];
  moods: Record<LogMood, Record<LogLevel, number> & { coreShare: number }>;
  colors: Record<string, string>;
}

/** Описание ползунка дока. */
export interface ControlData {
  label: string;
  min?: number;
  max?: number;
  step?: number;
  default?: number;
  format: 'x' | '%' | 'Hz' | 'n';
}

/** Общие параметры ядра, сцены и подписи интерфейса. */
export interface CoreData {
  core: {
    title: string;
    subtitle: string;
    status: string;
    statusColor: string;
    source: { mode: string; label: string; fallbackLabel: string; state: string; hint: string; fallbackHint: string };
    ui: Record<string, string>;
  };
  scene: {
    particleCount: { default: number; min: number; max: number; step: number };
    topologyDefault: string;
    morphMs: number;
    cameraDistance: number;
    cursor: { radius: number; force: number; spring: number; gain: number; damping: number };
    wave: { lifeMs: number; speed: number; band: number; impulse: number };
    links: { maxPerNode: number; width: number; focusAlpha: [number, number]; focusWidth: number; dash: [number, number]; dimOthers: number };
    depthBins: number;
  };
  controls: { speed: ControlData; density: ControlData; pulse: ControlData; particles: ControlData };
  presetDefault: string;
  instruments: { eqBarsPerNode: number; spectrumBarsPerNode: number };
}

/** Всё, что приложение получает из данных. */
export interface AppData {
  core: CoreData;
  nodes: NodeData[];
  presets: PresetData[];
  topologies: TopologyData[];
  accents: AccentData[];
  channels: ChannelData[];
  logs: LogData;
  specs: SpecData[];
}
