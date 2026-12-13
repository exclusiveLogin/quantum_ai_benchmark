/** Общие типы доменных данных, приходящих из src/data/*.json. */

/** Один нейро-узел: идентичность = hue (оттенок), акцент его не меняет. */
export interface NodeData {
  id: string;
  name: string;
  channel: string;
  voltage: number;
  load: number;
  /** Hue в HSL (0..360) — цвет узла, постоянная идентичность. */
  hue: number;
}

/** Пресет: задаёт акцент (если «авто»), топологию, темп, плотность, тон лога. Узлы не выбирает
 *  (не отмечает их в inspector), но подсвечивает свои `litNodes` в сцене и приборах — см.
 *  settings.json particleGlow.source: ["preset.activeNodes", "focus"]. litNodes — id узлов,
 *  выбранных по ранжированию нагрузки (calm → тишиные, warn/pulse → активные, info → средние). */
export interface PresetData {
  id: string;
  label: string;
  accent: string;
  topology: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: 'calm' | 'info' | 'drift' | 'warn' | 'pulse';
  /** id узлов, которые пресет подсвечивает в сцене/приборах (не выбирает их в inspector). */
  litNodes?: string[];
}

/** Мета топологии (из settings): морфология, наклон камеры, рисунок связей. Формулы — в topology.ts. */
export interface TopologyData {
  id: string;
  label: string;
  family: string;
  /** «свой» наклон камеры, чтобы форма читалась. */
  camera?: string;
  plane?: 'XZ' | 'XY' | 'YZ';
  links?: string;
  recursionDepth?: number;
  jagged?: boolean;
}

/** Каналь осциллографа: свой цвет и характер волны. В приборах не участвует. */
export interface ChannelData {
  id: string;
  name: string;
  color: string;
  character: 'pulses' | 'slow-wave';
}

/** Акцент: «авто» + шесть различимых цветов. Один цвет на весь UI и сцену. */
export interface AccentData {
  id: string;
  label: string;
  hex: string;
}

/** Карточка «Спецификация ядра» — одновременно кнопка топологии. */
export interface SpecData {
  id: string;
  title: string;
  body: string;
}

/** Ядро: число частиц (параметр, не константа), история лога, время морфинга. */
export interface CoreData {
  title: string;
  subtitle: string;
  status: string;
  deployment: { mode: string; backend: string; source: string };
  particleCount: { default: number; min: number; max: number; step: number };
  logHistoryLimit: number;
  morphMs: number;
}

/** Типы лога: уровень/источник/код/значение. */
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
