/**
 * Единственный словарь типов приложения (strict TS, без any).
 * Значения приходят из src/data/*.json; типы фиксируют форму, не константы.
 */

export type ThemeId = 'dark' | 'light';
export type AccentId = 'auto' | 'cyan' | 'magenta' | 'blue' | 'amber' | 'green' | 'violet';
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
export type LogMood = 'calm' | 'warn' | 'info' | 'pulse';
export type DataStatus = 'loading' | 'ready' | 'error';

export type TopologyId =
  | 'sphere' | 'torus' | 'disc' | 'helix' | 'bundle' | 'bundle-broken'
  | 'fractal-tree' | 'fractal-shell' | 'fractal-snowflake' | 'fractal-tetra'
  | 'shard-field' | 'vortex' | 'lattice-cube' | 'nebula';

export type PresetId = 'neuronal-calm' | 'synaptic-storm' | 'quantum-drift' | 'core-overclock';

export interface Vec3 { x: number; y: number; z: number; }

/** Акцент: 7 штук, первый — 'auto' (hex пустой: акцент берётся у активного пресета). */
export interface AccentDef { id: AccentId; label: string; hex: string; }

/** Узел: идентичность (оттенок) живёт в данных и не меняется акцентом. */
export interface NodeRecord {
  id: string;       // 'NX-01' … 'NX-08'
  name: string;     // 'Cortex Alpha' … 'Coherence Pool'
  channel: string;  // 'QCH-01' … 'QCH-08'
  voltage: number;  // вольты
  load: number;     // 0..1
  hue: number;      // градус оттенка
  hex: string;      // '#4cc5f0' …
}

/** Топология: карточка в инспекторе = кнопка этой топологии. */
export interface TopologyDef {
  id: TopologyId;
  label: string;           // подпись карточки
  family: string;
  camera: string;          // ключ целевого наклона камеры
  links: string;           // ключ рисунка связей
  plane?: 'XZ';            // torus и disc строятся в плоскости XZ
  jagged?: boolean;        // bundle-broken: сегменты с оси, на стыках «искры»
  litNodes?: boolean;      // метка топологии, в отрисовке инертна
  recursionDepth?: number; // фракталы: tree 5, shell/snowflake/tetra 4
}

export interface PresetDef {
  id: PresetId;
  label: string;
  accent: string;          // hex акцента пресета — используется в режиме 'auto'
  topology: TopologyId;
  topologyAlt?: TopologyId;
  speed: number;
  linkDensity: number;     // 0..1
  pulseHz: number;
  logMood: LogMood;
}

export interface ChannelDef { id: 'CH1' | 'CH2'; label: string; role: 'ch1' | 'ch2'; }

/** Карточка «Спецификация ядра»: заголовок + короткое описание мелким кеглем. */
export interface SpecCard { topology: TopologyId; title: string; description: string; }

/** Пул сообщений лога (12 штук): уровень связан с текстом. */
export interface LogMessageDef { level: LogLevel; source: 'CORE' | 'NX'; text: string; }

/** Строка лога: стабильный ключ (не индекс), время от старта сессии. */
export interface LogLine {
  key: string;      // уникальный стабильный ключ для React-списка
  t: number;        // мс от старта сессии
  source: string;   // 'CORE' | 'NX-01' … 'NX-08'
  level: LogLevel;
  code: string;     // hex-код вида '0x6D5961'
  value: number;    // значение, связанное с данными узлов/каналов
  unit: string;     // 'V' и др.
  text: string;     // текст из пула
}

/** Пакет данных: ровно то, что грузит loader. */
export interface DataBundle {
  nodes: NodeRecord[];          // ровно 8
  presets: PresetDef[];         // ровно 4
  accents: AccentDef[];         // ровно 7, первый 'auto'
  topologies: TopologyDef[];    // ровно 14
  channels: ChannelDef[];       // ровно 2
  specs: SpecCard[];            // карточки по топологиям
  logMessages: LogMessageDef[]; // пул 12
  particleCountDefault: number; // 150
  particleCountMin: number;     // 60
  particleCountMax: number;     // 400
  particleCountStep: number;    // 10
}

/** Состояние приложения — единственный источник правды (store). */
export interface AppState {
  dataStatus: DataStatus;
  offline: boolean;          // lite: явное состояние «офлайн» (плашка в шапке)
  theme: ThemeId;
  accentId: AccentId;        // 'auto' => акцент активного пресета
  presetId: PresetId;
  topologyId: TopologyId;    // текущая топология
  particleCount: number;     // 60..400, шаг 10, старт 150
  speed: number;
  linkDensity: number;       // 0..1
  pulseHz: number;
  selection: string[];       // NodeId[] — МУЛЬТИвыбор
  soundOn: boolean;          // старт false
}

/** Действия над состоянием. */
export interface AppActions {
  ready(bundle: DataBundle): void;
  setTheme(theme: ThemeId): void;
  setAccent(id: AccentId): void;
  applyPreset(id: PresetId): void;
  setTopology(id: TopologyId): void;
  setParticleCount(n: number): void;
  setSpeed(v: number): void;
  setLinkDensity(v: number): void;
  setPulseHz(v: number): void;
  toggleNode(id: string): void;
  clearSelection(): void;
  toggleSound(): void;
}

/** Генератор топологии: чистая функция; точки идут СПЛОШНЫМИ БЛОКАМИ по узлам. */
export type TopologyGenerator = (particleCount: number, seed: number) => Vec3[];

/** Кадр эквалайзера: группы = узлы, полос на узел = 6, бин 0 — ближние к камере. */
export interface EqGroup { nodeId: string; levels: number[]; peaks: number[]; } // длиной 6
export interface EqFrame { groups: EqGroup[]; selected: string[]; }

/** Кадр локуса: эллипс 1σ облака частиц узла + энергия из данных узла. */
export interface LocusPoint {
  nodeId: string; cx: number; cy: number; rx: number; ry: number; // rx/ry в одном масштабе
  angle: number; energy: number; selected: boolean;
}
export interface LocusFrame { points: LocusPoint[]; totalEnergy: number; }
