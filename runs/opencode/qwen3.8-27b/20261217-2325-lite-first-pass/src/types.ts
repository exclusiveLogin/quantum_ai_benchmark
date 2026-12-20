// Типы данных сцены. Значения приходят из data.json (корень прогона) —
// в компонентах никаких «вшитых» значений сцены нет.

export type ThemeName = 'dark' | 'light';

export interface NodeDef {
  id: string;        // NX-0N
  name: string;      // Cortex Alpha
  channel: string;   // QCH-0N
  voltage: number;   // вольт
  load: number;      // 0..1
  hue: string;       // собственный оттенок узла — его идентичность, акцент не меняет
}

export type LogMood = 'calm' | 'warn' | 'drift' | 'pulse';

export interface PresetDef {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;       // множитель скорости вращения
  linkDensity: number; // 0..1
  pulseHz: number;
  logMood: LogMood;
}

export interface TopologyDef {
  id: string;
  label: string;
  family: string;
  camera: string;
  links: string;
  plane?: 'XZ';
  jagged?: boolean;
  recursionDepth?: number;
  tilt: [number, number]; // целевой наклон камеры [X, Z]
}

export interface AccentDef {
  id: string;
  label: string;
  hex: string; // пусто для «авто»
}

export interface ChannelDef {
  id: string; // CH1 / CH2
  label: string;
  color: string;
  kind: 'impulses' | 'energy';
}

export interface SpecDef {
  title: string;
  desc: string;
}

export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';

export interface LogMsgDef {
  level: LogLevel;
  src: 'core' | 'node';
  text: string;
}

export interface SceneCore {
  project: string;
  subtitle: string;
  version: number;
  scene: {
    particleCount: { default: number; min: number; max: number; step: number };
    topologyDefault: string;
    morphMs: number;
    linkCutoffDefault: number;
  };
}

export interface WidgetsDef {
  eq: { barsPerNode: number };
  locus: { sigma: number };
}

export interface SceneData {
  core: SceneCore;
  nodes: NodeDef[];
  presets: PresetDef[];
  topologies: TopologyDef[];
  accents: AccentDef[];
  channels: ChannelDef[];
  specs: SpecDef[];
  log: { pool: LogMsgDef[]; moods: Record<LogMood, Record<LogLevel, number>> };
  widgets: WidgetsDef;
}
