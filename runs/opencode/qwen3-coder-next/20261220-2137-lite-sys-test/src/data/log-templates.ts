// src/data/log-templates.ts
export interface LogTemplate {
  id: string;
  label: string;
  hue: number;
}

export const logTemplates: LogTemplate[] = [
  { id: 'CORE', label: 'CORE', hue: 270 },
  { id: 'PULSE', label: 'PULSE', hue: 180 },
  { id: 'WARN', label: 'WARN', hue: 330 },
  { id: 'INFO', label: 'INFO', hue: 210 },
];
