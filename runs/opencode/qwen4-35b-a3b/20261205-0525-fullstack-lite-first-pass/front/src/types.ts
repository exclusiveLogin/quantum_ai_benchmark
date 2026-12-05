/** Типы данных сцены: единая форма для data.json (lite) и будущего API (full). */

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

export interface ChannelDef {
  id: string;
  label: string;
  color: string;
  kind: 'impulse' | 'wave';
}

export interface LogMessageDef {
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  text: string;
  moods: string[];
}

export interface SpecDef {
  title: string;
  desc: string;
}

export interface SceneData {
  project: string;
  subtitle: string;
  scene: {
    particleCount: { default: number; min: number; max: number; step: number };
    topologyDefault: string;
    morphMs: number;
    historyLimit: number;
  };
  sliders: {
    speed: { default: number; min: number; max: number; format: string };
    linkDensity: { default: number; min: number; max: number; format: string };
    pulseHz: { default: number; min: number; max: number; format: string };
  };
  nodes: NodeDef[];
  nodeHueBase: number;
  nodeHueStep: number;
  presets: PresetDef[];
  topologies: TopologyDef[];
  accents: AccentDef[];
  channels: ChannelDef[];
  logMessages: LogMessageDef[];
  specs: SpecDef[];
  themes: string[];
}

/** Состояние загрузки данных сцены: идёт / пришла / не пришла. */
export type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: SceneData }
  | { status: 'error'; message: string };