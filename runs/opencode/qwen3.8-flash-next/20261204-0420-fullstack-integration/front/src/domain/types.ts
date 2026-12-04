// Типы данных прогона и наблюдаемых величин движка.

export type ThemeName = 'dark' | 'light';
export type LogMood = 'calm' | 'info' | 'warn' | 'pulse';

export interface NodeDatum {
  index: number;
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
}

export interface TopologyDatum {
  id: string;
  label: string;
  desc: string;
  family: string;
  plane?: string;
  camera: string;
  links: string;
  cutoff: number;
  bridgeCutoff?: number;
  recursionDepth?: number;
  jagged?: boolean;
  tiltX: number;
  zoom: number;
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
  logMood: LogMood;
  selects: number[];
}

export interface AccentDatum {
  id: string;
  label: string;
  hex: string;
}

export interface LogTemplate {
  id: string;
  level: 'BOOT' | 'INFO' | 'PULSE' | 'DRIFT' | 'WARN';
  text: string;
  source: 'core' | 'node';
  valueFrom: 'node.voltage' | 'channel.ch1' | 'channel.ch2' | 'core.load';
  moods: LogMood[];
}

export interface ChannelDatum {
  id: 'ch1' | 'ch2';
  label: string;
  color: string;
  kind: 'spikes' | 'slow-wave';
  baseHzFactor: number;
  amplitude: number;
  jitter: number;
  decayMs: number;
}

export interface WidgetDatum {
  id: string;
  label: string;
  kind: 'equalizer' | 'locus' | 'load-gauge' | 'spectrum';
  barsPerNode?: number;
  peakHoldDecay?: number;
  captionTemplate: string;
  axisCaption?: string;
  uniformScale?: boolean;
  segmentsFrom?: string;
  drivenByPulseHz?: boolean;
}

export interface ParticleParam {
  default: number;
  min: number;
  max: number;
  step: number;
}

export interface LogLine {
  key: number;
  stamp: string;
  sourceLabel: string;
  level: string;
  code: string;
  value: string;
  isNodeSource: boolean;
}

/** Наблюдаемые числа движка — их снимает приёмка прогона. */
export interface EngineStats {
  particleCount: number;
  particleParam: ParticleParam;
  nodeCount: number;
  topology: string;
  morphProgress: number;
  rotationYRad: number;
  tiltXRad: number;
  speed: number;
  density: number;
  pulseHz: number;
  linkCountTotal: number;
  linkCountVisible: number;
  maxLinkLengthPx: number;
  medianLinkLengthPx: number;
  selectedNodes: number[];
  litParticles: number;
  cursorActive: boolean;
  repelledParticles: number;
  activeWaves: number;
  audioOn: boolean;
  fps: number;
  eqBandCount: number;
  eqBarsPerNode: number;
  eqMeanHeight: number;
  eqNodeHeights: number[];
  eqSelectedNodes: number[];
  locusNodeCount: number;
  locusEnergySum: number;
  loadGaugePercent: number;
  spectrumMean: number;
  scopeCh1Peak: number;
  scopeCh2Peak: number;
  logLines: number;
}
