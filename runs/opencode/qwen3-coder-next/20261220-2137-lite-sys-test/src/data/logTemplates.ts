// src/data/logTemplates.ts - шаблоны сообщений лога
export interface LogTemplate {
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  source: string;
  message: string;
  hue: number;
}

export const logTemplates: LogTemplate[] = [
  { level: 'BOOT', source: 'CORE', message: 'System boot sequence initiated', hue: 270 },
  { level: 'BOOT', source: 'CORE', message: 'Neural core initialized', hue: 270 },
  { level: 'BOOT', source: 'CORE', message: 'Particles allocated', hue: 270 },
  { level: 'BOOT', source: 'CORE', message: 'Channels calibrated', hue: 270 },
  { level: 'INFO', source: 'CORE', message: 'System nominal', hue: 270 },
  { level: 'INFO', source: 'CORE', message: 'Topology updated', hue: 270 },
  { level: 'INFO', source: 'CORE', message: 'Parameters adjusted', hue: 270 },
  { level: 'INFO', source: 'CORE', message: 'Link density modified', hue: 270 },
  { level: 'PULSE', source: 'CORE', message: 'Pulse wave generated', hue: 270 },
  { level: 'PULSE', source: 'CORE', message: 'Energy surge detected', hue: 270 },
  { level: 'PULSE', source: 'CORE', message: 'Resonance peak', hue: 270 },
  { level: 'WARN', source: 'CORE', message: 'Threshold warning', hue: 0 },
  { level: 'WARN', source: 'CORE', message: 'Overheat alert', hue: 0 },
  { level: 'WARN', source: 'CORE', message: 'Stability compromised', hue: 0 },
  { level: 'DRIFT', source: 'CORE', message: 'Drift pattern detected', hue: 200 },
  { level: 'DRIFT', source: 'CORE', message: 'Stable drift mode', hue: 200 },
  { level: 'INFO', source: 'CORE', message: 'Pulse frequency adjusted', hue: 270 },
];
