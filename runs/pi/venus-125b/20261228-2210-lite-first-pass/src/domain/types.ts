/** Вектор в нормализованном пространстве сцены, где базовая фигура вписана в единичный куб. */
export type Vec3 = readonly [x: number, y: number, z: number];

/** Стабильная запись частицы: целевая форма и фактическая упругая позиция. */
export interface Particle {
  id: number;
  home: Vec3;
  position: Vec3;
  velocity: Vec3;
  nodeIndex: number;
  phase: number;
}

/** Математическое состояние всех частиц, общее для сцены и приборов. */
export interface SceneEngineState {
  topology: string;
  particleCount: number;
  rotation: number;
  tilt: number;
  targetTilt: number;
  time: number;
  wave: { x: number; y: number; radius: number; strength: number } | null;
  pointer: { x: number; y: number; active: boolean };
}

/** Настройки, приходит из JSON и меняется только регуляторами/пресетами. */
export interface SceneSettings {
  particleCount: number;
  rotationSpeed: number;
  linkDensity: number;
  pulseHz: number;
  morphMs: number;
  maxLinksPerParticle: number;
  linkCutoff: number;
}

export interface NodeDatum {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
  hex: string;
}

export interface PresetDatum {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: string;
}

export interface AccentDatum {
  id: string;
  label: string;
  hex: string;
}

export interface ChannelDatum {
  id: string;
  label: string;
  character: 'spike' | 'wave';
  colorDark: string;
  colorLight: string;
  windowMs: number;
  sampleMs: number;
}

export interface SpecDatum {
  id: string;
  title: string;
  description: string;
  topology: string;
}

export interface LogDatum {
  id: string;
  source: string;
  level: string;
  code: string;
  value: number;
  unit: string;
  mood: string;
}

export interface TopologyDatum {
  id: string;
  label: string;
  family: string;
  camera: string;
  links: string;
  tilt: number;
  plane?: string;
  recursionDepth?: number;
  litNodes?: boolean;
  jagged?: boolean;
}

export interface CoreSettings {
  particleCount: { default: number; min: number; max: number; step: number };
  rotationSpeed: { default: number; min: number; max: number; step: number };
  linkDensity: { default: number; min: number; max: number; step: number };
  pulseHz: { default: number; min: number; max: number; step: number };
  morphMs: number;
  maxLinksPerParticle: number;
  linkCutoff: number;
  logHistoryLimit: number;
  logIntervalMs: Record<string, number>;
  soundEnabledByDefault: false;
  bandsPerNode: number;
  source: string;
}
