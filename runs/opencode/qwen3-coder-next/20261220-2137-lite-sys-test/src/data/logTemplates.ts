// src/data/logTemplates.ts — пул сообщений лога (MATH §1: 12+ сообщений).
// Уровень связан с текстом; тон пресета фильтрует пул (LEVELS_PER_MOOD).
// Источник: 'CORE' (ядро) или 'NODE' (случайный узел NX-0N). Код и значение
// генерируются при записи строки (см. useSimulation.addLog) — не константы.

export interface LogTemplate {
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  source: 'CORE' | 'NODE';
  message: string;
}

export const logTemplates: LogTemplate[] = [
  { level: 'BOOT', source: 'CORE', message: 'System boot sequence initiated' },
  { level: 'BOOT', source: 'CORE', message: 'Neural core initialized' },
  { level: 'BOOT', source: 'CORE', message: 'Channels calibrated' },
  { level: 'INFO', source: 'CORE', message: 'System nominal' },
  { level: 'INFO', source: 'CORE', message: 'Topology updated' },
  { level: 'INFO', source: 'CORE', message: 'Parameters adjusted' },
  { level: 'INFO', source: 'CORE', message: 'Link density modified' },
  { level: 'INFO', source: 'NODE', message: 'Channel handshake complete' },
  { level: 'INFO', source: 'NODE', message: 'Voltage rail report' },
  { level: 'INFO', source: 'NODE', message: 'Load rebalanced' },
  { level: 'PULSE', source: 'CORE', message: 'Pulse wave generated' },
  { level: 'PULSE', source: 'CORE', message: 'Energy surge detected' },
  { level: 'PULSE', source: 'CORE', message: 'Resonance peak' },
  { level: 'PULSE', source: 'NODE', message: 'Charge pulse dispatched' },
  { level: 'PULSE', source: 'NODE', message: 'Synaptic burst relayed' },
  { level: 'WARN', source: 'CORE', message: 'Threshold warning' },
  { level: 'WARN', source: 'CORE', message: 'Overheat alert' },
  { level: 'WARN', source: 'CORE', message: 'Stability compromised' },
  { level: 'WARN', source: 'NODE', message: 'Voltage rail unstable' },
  { level: 'WARN', source: 'NODE', message: 'Load spike on channel' },
  { level: 'WARN', source: 'NODE', message: 'Coherence loss detected' },
  { level: 'DRIFT', source: 'CORE', message: 'Drift pattern detected' },
  { level: 'DRIFT', source: 'CORE', message: 'Stable drift mode' },
  { level: 'DRIFT', source: 'NODE', message: 'Phase drift on channel' },
];

/** Тон пресета -> какие уровни живут в логе (CLICK-MAP §1: характер лога). */
export const LEVELS_PER_MOOD: Record<string, string[]> = {
  calm: ['BOOT', 'INFO'],
  warn: ['WARN', 'INFO'],
  info: ['INFO', 'DRIFT'],
  pulse: ['PULSE', 'INFO'],
};
