/**
 * Типы данных сцены. Соответствие полей — spec/settings.json;
 * значения приходят из src/data/*.json (см. load.ts), не из кода.
 */

export interface NodeData {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  /** Оттенок идентичности узла (HSL hue), Degrees. */
  hue: number;
  hex: string;
}

export interface LogWeights {
  BOOT: number;
  INFO: number;
  PULSE: number;
  WARN: number;
  DRIFT: number;
}

export interface PresetData {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: 'calm' | 'warn' | 'info' | 'pulse';
  logWeights: LogWeights;
  hint: string;
}

export interface TopologyInfo {
  id: string;
  label: string;
  family: string;
  camera: string;
  links: string;
  tiltX: number;
  tiltZ: number;
  size: number;
  plane?: 'XZ';
  litNodes?: boolean;
  jagged?: boolean;
  recursionDepth?: number;
}

export interface SceneConfig {
  particleCount: { default: number; min: number; max: number; step: number; control: string };
  topologyDefault: string;
  morphMs: number;
  cameraDistance: number;
  figureSize: number;
  topologyLibrary: TopologyInfo[];
  linkStyle: {
    maxPerNode: number;
    cutoffDefault: number;
    gradientTransparency: boolean;
    flicker: boolean;
    glowOnlyWhenFocused: boolean;
    width: number;
    decimation: string;
    focusLink: { alpha: [number, number]; pulse: boolean; dashFlow: [number, number]; lineWidth: number; glow: string };
  };
  depth: { nearScale: number; farScale: number; nearAlpha: number; farAlpha: number };
  cursor: { radiusPx: number; repelForce: number; springK: number; damping: number };
  wave: { speedPx: number; lifeSec: number; bandPx: number; impulse: number };
}

export interface ChannelData {
  id: string;
  label: string;
  hex: string;
  kind: 'pulse' | 'energy';
  note: string;
}

export interface LogTemplate {
  id: string;
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  sourceKind: 'CORE' | 'NODE' | 'PULSE';
  text: string;
  unit: string;
  valueKind: 'const' | 'voltage' | 'load' | 'loadPercent' | 'particles' | 'phase' | 'pulse' | 'resonance' | 'noise' | 'drift';
  min: number;
  max: number;
}

export interface LogConfig {
  historyLimit: number;
  animMs: number;
  smoothScrollMs: number;
  pool: LogTemplate[];
  focusMark: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  presetMark: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  themeMark: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  accentMark: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  soundMarkOn: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  soundMarkOff: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
  topologyMark: Pick<LogTemplate, 'sourceKind' | 'level' | 'text' | 'unit' | 'valueKind'>;
}

export interface AccentData {
  id: string;
  label: string;
  hex: string;
}

export interface AccentConfig {
  list: AccentData[];
  statusOnline: string;
  warn: string;
  coreSource: string;
  nodeSource: string;
  pulseSource: string;
  infoSource: string;
  lightTheme: {
    bg: string;
    panel: string;
    ink: string;
    inkSoft: string;
    border: string;
    inkDarken: number;
    linkMidAlpha: number;
    gridAlpha: number;
    restAlpha: number;
    glowToShadow: boolean;
  };
}

/** Полный набор данных сцены; собирается из src/data/*.json. */
export interface SceneData {
  nodes: NodeData[];
  presets: PresetData[];
  scene: SceneConfig;
  channels: ChannelData[];
  logs: LogConfig;
  accents: AccentConfig;
  specs: SpecConfig;
}

export interface SpecConfig {
  core: { title: string; subtitle: string; online: string; sourceBadge: string };
  specCards: { id: string; title: string; lines: string[] }[];
  widgets: {
    equalizer: { title: string; caption: string; barsPerNode: number };
    locus: { title: string; caption: string };
    oscilloscope: { title: string; windowSec: number };
    terminal: { title: string };
  };
}

export interface LogLine {
  id: number;
  timeMs: number;
  source: string;
  sourceKind: 'CORE' | 'NODE' | 'PULSE' | 'WARN' | 'INFO';
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  code: number;
  text: string;
  value: string;
  unit: string;
  fresh: boolean;
}
