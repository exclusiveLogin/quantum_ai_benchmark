/**
 * Генератор строк телеметрии.
 *
 * Почему отдельным модулем: строка лога — это данные (пул сообщений, узлы, уровни), а не разметка.
 * Уровень берётся из текста сообщения, тон — из пресета, значения — из данных узлов, поэтому
 * лог меняется вместе с пресетом и не превращается в зацикленную константу.
 */

import type { LogLevel, LogLine, LogMessageDatum, LogMood, NodeDatum } from '../types';

let nextKey = 1;

/** Выдаёт следующий стабильный ключ строки: ключ не зависит от позиции в массиве. */
export function nextLineKey(): number {
  return nextKey++;
}

/**
 * Форматирует время сессии как `ЧЧ:ММ:СС.ммм`.
 * @param elapsedMs миллисекунды с начала сессии
 */
export function formatElapsed(elapsedMs: number): string {
  const total = Math.max(0, elapsedMs);
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = Math.floor(total % 1000);
  const pad = (value: number, size = 2): string => String(value).padStart(size, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
}

/** Уровни, которые уместны для тона пресета: спокойный лог не должен сыпать WARN. */
const LEVEL_BY_MOOD: Record<LogMood, LogLevel[]> = {
  calm: ['BOOT', 'INFO', 'PULSE'],
  warn: ['WARN', 'PULSE', 'INFO'],
  info: ['INFO', 'DRIFT', 'PULSE'],
  pulse: ['PULSE', 'WARN', 'INFO'],
};

/**
 * Выбирает сообщение из пула с учётом тона пресета.
 * @param messages пул сообщений
 * @param mood тон активного пресета
 * @param roll число 0…1 для детерминированного выбора
 */
export function pickMessage(
  messages: LogMessageDatum[],
  mood: LogMood,
  roll: number,
): LogMessageDatum {
  const preferred = messages.filter((message) => message.moods.includes(mood));
  const pool = preferred.length ? preferred : messages;
  const index = Math.min(pool.length - 1, Math.floor(roll * pool.length));
  return pool[index];
}

/**
 * Собирает строку лога из данных сцены.
 * @param options источник данных, тон, время сессии и номер строки
 * @returns строка с стабильным ключом (ключ не зависит от позиции в массиве)
 */
export function buildLogLine(options: {
  messages: LogMessageDatum[];
  nodes: NodeDatum[];
  mood: LogMood;
  elapsedMs: number;
  roll: number;
}): LogLine {
  const { messages, nodes, mood, elapsedMs, roll } = options;
  const message = pickMessage(messages, mood, roll);
  const node = nodes[Math.min(nodes.length - 1, Math.floor(roll * nodes.length))];
  const allowed = LEVEL_BY_MOOD[mood];
  const level: LogLevel = allowed.includes(message.level) ? message.level : allowed[0];
  const voltage = node.voltage + (roll - 0.5) * 0.06;
  const code = Math.floor(((roll * 9301 + 49297) % 233280) * 0.0029 + 0x100000)
    .toString(16)
    .toUpperCase()
    .slice(0, 6)
    .padStart(6, '0');
  return {
    key: nextKey++,
    time: formatElapsed(elapsedMs),
    source: level === 'BOOT' ? 'CORE' : node.id,
    level,
    code: `0x${code}`,
    value: `${voltage.toFixed(3)} V`,
    text: message.text,
    nodeIndex: level === 'BOOT' ? null : nodes.indexOf(node),
  };
}
