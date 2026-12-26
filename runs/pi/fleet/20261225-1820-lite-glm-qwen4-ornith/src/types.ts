/**
 * Единый контракт типов каркаса. Все экспорты — из одного файла; второй копии
 * типов не существует. Поля переименовывать нельзя, лишних полей нет.
 */

/** Идентификаторы. */
export type ThemeId = 'dark' | 'light';

export type AccentId =
  | 'auto' | 'cyan' | 'magenta' | 'blue' | 'amber' | 'green' | 'violet'; // 7 пунктов выпадашки

export type NodeId =
  | 'NX-01' | 'NX-02' | 'NX-03' | 'NX-04'
  | 'NX-05' | 'NX-06' | 'NX-07' | 'NX-08';                                // ровно 8 узлов

export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';       // 5 уровней

export type TopologyId =
  | 'sphere' | 'torus' | 'disc' | 'helix' | 'bundle' | 'bundle-broken'
  | 'fractal-tree' | 'fractal-shell' | 'fractal-snowflake' | 'fractal-tetra'
  | 'shard-field' | 'vortex' | 'lattice-cube' | 'nebula';                  // ровно 14, из settings.json

export type PresetId =
  | 'neuronal-calm' | 'synaptic-storm' | 'quantum-drift' | 'core-overclock'; // ровно 4

export type SoundState = 'off' | 'on';
export type DataStatus = 'loading' | 'ready' | 'error';

/** Форма JSON-файлов. */
export interface Vec3 { x: number; y: number; z: number; }

/** Узел: идентичность = оттенок из данных; акцент его не меняет. */
export interface NodeIdentity {
  id: NodeId;        // 'NX-01'…'NX-08'
  label: string;     // 'Cortex Alpha' … 'Coherence Pool' (8 имён — UI-CONTRACT §6.2)
  channel: string;   // 'QCH-01'…'QCH-08'
  voltage: number;   // вольты, 2 знака в подписи: '0.84'
  load: number;      // 0…1
  hue: number;       // 4…340 — идентичность узла
  hex: string;       // '#4cc5f0' … '#f0574c' — из settings.json
}

/** Пресет: числа — из settings.json, менять нельзя. */
export interface Preset {
  id: PresetId;
  label: string;              // 'Neuronal Calm' … 'Core Overclock'
  accent: string;             // hex акцента пресета
  topology: TopologyId;       // основная топология
  topologyAlt?: TopologyId;   // альтернатива (storm: bundle-broken; drift: helix)
  speed: number;              // множитель вращения: 1.0 / 2.4 / 1.8 / 3.0
  linkDensity: number;        // 0…1: 0.55 / 0.85 / 0.7 / 1.0
  pulseHz: number;            // 1.2 / 3.2 / 2.2 / 4.5
  logMood: LogLevel[];        // тон лога: ['BOOT','INFO'] / ['INFO','WARN'] / ['INFO','DRIFT'] / ['PULSE']
}

/** Топология библиотеки; морфология — spec/MATH.md §6, поля-флаги из settings.json. */
export interface Topology {
  id: TopologyId;
  label: string;              // 'Fibonacci sphere', 'Torus', … — из settings.json
  caption: string;            // подписи карточки — UI-CONTRACT §6.3
  family: 'base' | 'ring' | 'spiral' | 'bundle' | 'fractal' | 'cluster' | 'lattice' | 'cloud';
  camera: string;             // целевой наклон камеры, напр. 'above-ring'
  links: string;              // рисунок связей, напр. 'ring-and-cross'
  plane?: 'XZ';               // torus и disc строятся в плоскости XZ
  recursionDepth?: number;    // фракталы: 5 / 4 / 4 / 4 — настоящая рекурсия
  litNodes?: boolean;         // метка lit — на отрисовку НЕ влияет
  jagged?: boolean;           // bundle-broken: сегменты смещены с оси, «искры» на стыках
}

/** Пункт выпадашки акцента; 'auto' → hex активного пресета. */
export interface AccentOption { id: AccentId; label: string; hex: string; }

/** Сообщение пула лога: уровень связан с текстом и тоном пресета. */
export interface LogMessage { level: LogLevel; source: 'CORE' | NodeId; text: string; }

/** Параметры сцены — значения из settings.json. */
export interface SceneConfig {
  particleCount: { default: 150; min: 60; max: 400; step: 10; }; // параметр данных, не константа
  morphMs: 850;                                                  // морфинг топологий
  maxPerNode: 5;                                                 // связей на частицу максимум
  cutoff: 0.42;                                                  // порог «близости» для связи
  linkWidth: 0.8;                                                // толщина линии покоя, доли px…1px
  focusLink: { alpha: [number, number]; pulse: boolean; dashFlow: [number, number]; lineWidth: number; };
  waveMs: 1000;                                                  // жизнь ударной волны
  logHistoryLimit: 240;
}

/** Приборы: полосы = узлы × 6 по глубине; локус = моменты облака; НЕ от частоты импульсов. */
export interface WidgetConfig {
  id: 'eq-spectrograph' | 'energy-locus';
  label: string;                 // 'ЭКЛАЙЗЕР-СПЕКТРОГРАФ' / 'ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ'
  kind: 'equalizer' | 'locus';
  caption: string;               // шаблон подписи — UI-CONTRACT §6.4
  bandsPerNode?: 6;              // только equalizer
}

/** Композит src/data/data.json — ключи фиксированы, порядок полей не важен. */
export interface AppData {
  project: 'Quantum Neural Core';
  nodes: NodeIdentity[];    // ровно 8
  presets: Preset[];        // ровно 4
  topologies: Topology[];   // ровно 14
  accents: AccentOption[];  // ровно 7, первая 'auto'
  logMessages: LogMessage[]; // ровно 12
  widgets: WidgetConfig[];  // ровно 2
  scene: SceneConfig;
  themes: ['dark', 'light'];
}

/** Фигура: позиции xyz×P (P = число частиц) и метки lit; форма вписана в куб ≈ единичного размера. */
export interface TopologyShape { positions: Float32Array; lit: boolean[]; }

/** Связь «только между близкими»: индексы частиц. */
export interface Link { a: number; b: number; }

/** Момент облака частиц узла — из clusterStats(). */
export interface ClusterStat {
  node: NodeId;
  centroid: Vec3;   // центр облака
  rms: number;      // разброс
  covariance: [number, number, number]; // 3 собственных значения ковариации
  ellipse: { major: number; minor: number; angle: number; }; // 1σ-эллипс
  energy: number;   // из данных узла: load × voltage × размер кластера (растёт от обоих)
}

/** Гистограмма глубин кластера узла: bins=6, бин 0 — ближайшие к камере. */
export type DepthHistograms = { node: NodeId; bins: Float32Array /* length 6 */ }[];

/** Строка терминала: время от начала сессии до мс, источник, уровень, hex-код, значение+единица. */
export interface LogLine {
  key: string;      // стабильный ключ (НЕ индекс массива!)
  timeMs: number;   // от начала сессии
  time: string;     // '[00:00:07.882]' — формат в UI-CONTRACT §6.4
  source: 'CORE' | NodeId;
  level: LogLevel;
  code: string;     // '0x6D5961' — hex-код события
  value: number;    // связано с данными узлов/каналов, не константа
  unit: 'V';        // единица значения
  text: string;     // текст из пула сообщений
}

/** Состояние слайдеров дока. */
export interface SliderState {
  speed: number;        // 0.20…3.00, шаг 0.05, формат подписи '1.00x'
  linkDensity: number;  // 20…100, шаг 5, формат '55%'
  pulseHz: number;      // 0.4…4.5, шаг 0.1, формат '1.2 Hz'
  particles: number;    // 60…400, шаг 10, формат '150'
}

/** Состояние приложения. */
export interface AppState {
  dataStatus: DataStatus;
  theme: ThemeId;               // запоминается между перезапусками
  accentId: AccentId;           // 'auto' → hex активного пресета; ручной выбор перебивает до 'auto'
  presetId: PresetId;
  topologyId: TopologyId;
  focus: NodeId[];              // мультивыбор, при старте [], пресет узлы не выбирает
  sliders: SliderState;
  sound: SoundState;            // по умолчанию 'off', включается только по жесту
  bootTime: number;             // Date.now() старта сессии — для UPTIME
}

/** Действия store (полный список; других нет). */
export type AppAction =
  | { type: 'data/loaded'; data: AppData }
  | { type: 'data/failed'; error: string }
  | { type: 'theme/set'; theme: ThemeId }
  | { type: 'accent/set'; accent: AccentId }
  | { type: 'preset/apply'; preset: PresetId }     // меняет акцент(если auto), топологию, слайдеры, тон лога; НЕ выбирает узлы
  | { type: 'topology/set'; topology: TopologyId } // морфинг ~850 мс + доворот камеры; НЕ выбирает узлы
  | { type: 'focus/toggle'; node: NodeId }         // добавляет/снимает узел; сцена не пересоздаётся
  | { type: 'focus/clear' }
  | { type: 'slider/set'; key: keyof SliderState; value: number }
  | { type: 'sound/toggle' };
