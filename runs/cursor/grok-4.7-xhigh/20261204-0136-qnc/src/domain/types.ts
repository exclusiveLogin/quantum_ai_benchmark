/** Узел инспектора. Напряжение и нагрузка приходят из снимка, не из вёрстки. */
export interface NodeRec {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
}

/** Эталон пресета: топология, акцент, три регулятора и настроение лога. Узлы пресет не выбирает. */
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

/** Именованный акцент. `auto` значит «цвет от пресета», остальные перебивают его до нового пресета. */
export interface AccentRec {
  id: string;
  label: string;
  hex: string;
}

/** Канал осциллографа: роль и цвет линии. Частоты в этом типе нет — её задаёт слайдер. */
export interface ChannelRec {
  id: string;
  label: string;
  role: string;
  hex: string;
}

/** Заготовка строки лога. Текст собирается в рантайме, чтобы не плодить готовые фразы в разметке. */
export interface LogRec {
  level: string;
  source: string;
  tone: string;
}

/** Карточка топологии. `pitch` — целевой наклон камеры, к нему сцена догоняет при морфинге. */
export interface TopologyRec {
  id: string;
  label: string;
  blurb: string;
  pitch: number;
  family: string;
}

/** Границы слайдера из снимка. Шаг нужен, чтобы подпись не уезжала от положения ручки. */
export interface RangeRec {
  min: number;
  max: number;
  step: number;
}

/** Подписи экрана и диапазоны. Число частиц — параметр, не константа в компоненте. */
export interface CoreRec {
  title: string;
  subtitle: string;
  status: string;
  /** lite: сервера нет, сцена читается из снимка. */
  linkState: string;
  linkLabel: string;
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

/** Весь снимок `data.json`. Компоненты читают только его. */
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

/** Кадр, который сцена публикует приборам. Осциллограф его не читает: ему хватает частоты импульсов. */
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

/** Мост в движок. Меняется каждый жест, канва при этом не монтируется заново. */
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
