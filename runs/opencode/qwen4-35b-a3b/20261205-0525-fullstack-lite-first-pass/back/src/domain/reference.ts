/**
 * Справочные данные домена — единый источник чисел и имён для сева, `/scene`
 * и генератора data.json. Значения — из канона демо (`spec/settings.json`):
 * 8 узлов, 4 пресета, 14 топологий, 7 акцентов, частицы 60…400 шаг 10.
 * Модуль чист: ни одного импорта из инфраструктуры (D5).
 */

export interface NodeDef {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
}

export interface PresetDef {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: 'calm' | 'warn' | 'info' | 'pulse';
}

export interface TopologyDef {
  id: string;
  label: string;
  family: string;
  camera: { tiltX: number; tiltY: number };
}

export interface AccentDef {
  id: string;
  label: string;
  hex: string;
}

export const PROJECT = 'Quantum Neural Core';
export const SUBTITLE = 'монитор нейро-ядра и телеметрии';

export const SCENE = {
  particleCount: { default: 150, min: 60, max: 400, step: 10 },
  topologyDefault: 'sphere',
  morphMs: 850,
  historyLimit: 240,
} as const;

export const SLIDER_RANGES = {
  speed: { default: 1.0, min: 0.2, max: 3.0, format: 'x' },
  linkDensity: { default: 0.55, min: 0.05, max: 1.0, format: 'percent' },
  pulseHz: { default: 1.2, min: 0.2, max: 6.0, format: 'hz' },
} as const;

export const NODES: NodeDef[] = [
  { id: 'NX-01', name: 'Cortex Alpha', channel: 'QCH-01', voltage: 0.84, load: 0.41 },
  { id: 'NX-02', name: 'Cortex Beta', channel: 'QCH-02', voltage: 0.77, load: 0.35 },
  { id: 'NX-03', name: 'Synapse Ring', channel: 'QCH-03', voltage: 1.12, load: 0.72 },
  { id: 'NX-04', name: 'Axon Bridge', channel: 'QCH-04', voltage: 0.65, load: 0.28 },
  { id: 'NX-05', name: 'Dendrite Halo', channel: 'QCH-05', voltage: 0.93, load: 0.55 },
  { id: 'NX-06', name: 'Myelin Lattice', channel: 'QCH-06', voltage: 0.58, load: 0.22 },
  { id: 'NX-07', name: 'Quantum Gate', channel: 'QCH-07', voltage: 1.26, load: 0.88 },
  { id: 'NX-08', name: 'Coherence Pool', channel: 'QCH-08', voltage: 0.71, load: 0.33 },
];

export const NODE_HUE_BASE = 196;
export const NODE_HUE_STEP = 24;

export const PRESETS: PresetDef[] = [
  {
    id: 'neuronal-calm',
    label: 'Neuronal Calm',
    accent: 'cyan',
    topology: 'sphere',
    speed: 1.0,
    linkDensity: 0.55,
    pulseHz: 1.2,
    logMood: 'calm',
  },
  {
    id: 'synaptic-storm',
    label: 'Synaptic Storm',
    accent: 'magenta',
    topology: 'bundle',
    topologyAlt: 'bundle-broken',
    speed: 2.4,
    linkDensity: 0.85,
    pulseHz: 3.2,
    logMood: 'warn',
  },
  {
    id: 'quantum-drift',
    label: 'Quantum Drift',
    accent: 'blue',
    topology: 'vortex',
    topologyAlt: 'helix',
    speed: 1.8,
    linkDensity: 0.7,
    pulseHz: 2.2,
    logMood: 'info',
  },
  {
    id: 'core-overclock',
    label: 'Core Overclock',
    accent: 'amber',
    topology: 'torus',
    speed: 3.0,
    linkDensity: 1.0,
    pulseHz: 4.5,
    logMood: 'pulse',
  },
];

export const TOPOLOGIES: TopologyDef[] = [
  { id: 'sphere', label: 'Fibonacci sphere', family: 'base', camera: { tiltX: 0.18, tiltY: 0.0 } },
  { id: 'torus', label: 'Torus', family: 'ring', camera: { tiltX: 0.55, tiltY: 0.0 } },
  { id: 'disc', label: 'Disc', family: 'ring', camera: { tiltX: 1.15, tiltY: 0.0 } },
  { id: 'helix', label: 'Double helix', family: 'spiral', camera: { tiltX: 0.1, tiltY: 0.35 } },
  { id: 'bundle', label: 'Bundle', family: 'bundle', camera: { tiltX: 0.12, tiltY: 0.2 } },
  { id: 'bundle-broken', label: 'Broken bundle', family: 'bundle', camera: { tiltX: 0.3, tiltY: 0.9 } },
  { id: 'fractal-tree', label: 'Fractal tree', family: 'fractal', camera: { tiltX: 0.15, tiltY: 0.0 } },
  { id: 'fractal-shell', label: 'Fractal shell', family: 'fractal', camera: { tiltX: 0.25, tiltY: 0.3 } },
  { id: 'fractal-snowflake', label: 'Fractal snowflake', family: 'fractal', camera: { tiltX: 0.05, tiltY: 0.0 } },
  { id: 'fractal-tetra', label: 'Sierpinski tetra', family: 'fractal', camera: { tiltX: 0.35, tiltY: 0.78 } },
  { id: 'shard-field', label: 'Shard field', family: 'cluster', camera: { tiltX: -0.4, tiltY: 0.2 } },
  { id: 'vortex', label: 'Vortex', family: 'spiral', camera: { tiltX: 0.9, tiltY: 0.1 } },
  { id: 'lattice-cube', label: 'Cube lattice', family: 'lattice', camera: { tiltX: 0.35, tiltY: 0.78 } },
  { id: 'nebula', label: 'Nebula', family: 'cloud', camera: { tiltX: 0.2, tiltY: 0.4 } },
];

export const ACCENTS: AccentDef[] = [
  { id: 'auto', label: 'Авто (по пресету)', hex: '' },
  { id: 'cyan', label: 'Циан', hex: '#00f0ff' },
  { id: 'magenta', label: 'Магента', hex: '#ff0055' },
  { id: 'blue', label: 'Синий', hex: '#0066ff' },
  { id: 'amber', label: 'Янтарь', hex: '#ff8a00' },
  { id: 'green', label: 'Зелень', hex: '#3ddc84' },
  { id: 'violet', label: 'Фиолет', hex: '#a06cff' },
];

export const CHANNELS = [
  { id: 'ch1', label: 'CH1 импульсы', color: '#00f0ff', kind: 'impulse' },
  { id: 'ch2', label: 'CH2 энергия ядра', color: '#ff5ea8', kind: 'wave' },
];

export const LOG_MESSAGES = [
  { level: 'BOOT', text: 'ядро инициализировано', moods: ['calm', 'warn', 'info', 'pulse'] },
  { level: 'INFO', text: 'синхронизация кластеров', moods: ['calm', 'info'] },
  { level: 'INFO', text: 'телеметрия стабильна', moods: ['calm', 'info'] },
  { level: 'PULSE', text: 'импульс ядра зарегистрирован', moods: ['calm', 'warn', 'info', 'pulse'] },
  { level: 'PULSE', text: 'синаптический разряд', moods: ['warn', 'pulse'] },
  { level: 'WARN', text: 'перегрев узла', moods: ['warn'] },
  { level: 'WARN', text: 'скачок напряжения', moods: ['warn'] },
  { level: 'DRIFT', text: 'дрейф фазового кольца', moods: ['info'] },
  { level: 'DRIFT', text: 'смещение траектории частиц', moods: ['info'] },
  { level: 'INFO', text: 'когерентность восстановлена', moods: ['calm', 'info'] },
  { level: 'PULSE', text: 'overclock: частота завышена', moods: ['pulse'] },
  { level: 'WARN', text: 'бюджет энергии исчерпан', moods: ['warn', 'pulse'] },
];

export const SPECS = [
  { title: 'ЯДРА', desc: 'Fibonacci sphere / particles on a golden-ratio spiral' },
  { title: 'РЕНДЕР', desc: 'Canvas 2D / custom X/Y/Z matrices and perspective' },
  { title: 'ТЕЛЕМЕТРИЯ', desc: 'dual-channel scope / осциллограф со шлейфом' },
];

export const THEMES = ['dark', 'light'];

/**
 * Полный снимок сцены — ровно та форма, что лежит в data.json и что отдаёт
 * `GET /api/v1/scene`: одно понятие — одна форма на обеих сторонах (B4).
 */
export function sceneSnapshot() {
  return {
    project: PROJECT,
    subtitle: SUBTITLE,
    scene: {
      particleCount: { ...SCENE.particleCount },
      topologyDefault: SCENE.topologyDefault,
      morphMs: SCENE.morphMs,
      historyLimit: SCENE.historyLimit,
    },
    sliders: {
      speed: { ...SLIDER_RANGES.speed },
      linkDensity: { ...SLIDER_RANGES.linkDensity },
      pulseHz: { ...SLIDER_RANGES.pulseHz },
    },
    nodes: NODES.map((n) => ({ ...n })),
    nodeHueBase: NODE_HUE_BASE,
    nodeHueStep: NODE_HUE_STEP,
    presets: PRESETS.map((p) => ({ ...p })),
    topologies: TOPOLOGIES.map((t) => ({ id: t.id, label: t.label, family: t.family, camera: { ...t.camera } })),
    accents: ACCENTS.map((a) => ({ ...a })),
    channels: CHANNELS.map((c) => ({ ...c })),
    logMessages: LOG_MESSAGES.map((m) => ({ ...m })),
    specs: SPECS.map((s) => ({ ...s })),
    themes: [...THEMES],
  };
}

/** Идентификаторы узлов — для проверки выбора и источника телеметрии (S33). */
export const NODE_IDS: string[] = NODES.map((n) => n.id);
export const PRESET_IDS: string[] = PRESETS.map((p) => p.id);
export const TOPOLOGY_IDS: string[] = TOPOLOGIES.map((t) => t.id);
export const ACCENT_IDS: string[] = ACCENTS.map((a) => a.id);