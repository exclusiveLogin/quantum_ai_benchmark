/**
 * Генератор строк лога (чистый TS, без DOM/React).
 *
 * Строка формата: `[ЧЧ:ММ:СС.мсс] источник • уровень • 0xHEX · значение единица`
 * (пример из UI-CONTRACT.md: `[00:00:07.882] NX-08 • PULSE • 0x6D5961 · 0.958 V`).
 * Время — от старта сессии, мс до 3 знаков. Источник — CORE или NX-0N.
 * Уровень связан с текстом сообщения и тоном пресета. Значение связано с
 * данными узлов и каналов (не константа). История ограничена 240 строками.
 * Ключи строк стабильны (не индекс) — лог всплывает только новой строкой.
 */
import type { LogLevel, LogMood, LogMessageDef, LogLine, NodeRecord } from './types';

/** История лога: ~240 строк (settings.json). */
export const LOG_HISTORY_LIMIT = 240;

/** Ввод строки лога без стабильного ключа (ключ генерирует LogHistory). */
export interface LogLineInput {
  /** мс от старта сессии. */
  t: number;
  /** 'CORE' | 'NX-01' … 'NX-08'. */
  source: string;
  level: LogLevel;
  /** hex-код вида '0x6D5961'. */
  code: string;
  /** Значение, связанное с данными узлов/каналов. */
  value: number;
  /** Единица измерения ('V' и др.). */
  unit: string;
  /** Текст из пула 12 сообщений. */
  text: string;
}

/** Формат времени '[ЧЧ:ММ:СС.мсс]' — время от старта сессии. */
export function formatTime(tMs: number): string {
  const t = Math.max(0, tMs);
  const hours = Math.floor(t / 3600000);
  const minutes = Math.floor((t % 3600000) / 60000);
  const seconds = Math.floor((t % 60000) / 1000);
  const ms = Math.floor(t % 1000);
  const p = (n: number, len: number): string => String(n).padStart(len, '0');
  return `${p(hours, 2)}:${p(minutes, 2)}:${p(seconds, 2)}.${p(ms, 3)}`;
}

/** Формат значения с единицей (3 знака — как в UI-CONTRACT.md). */
export function formatValue(value: number, unit: string): string {
  return `${value.toFixed(3)} ${unit}`;
}

/** Строка лога в полном формате. */
export function formatLogLine(line: LogLine): string {
  return `[${formatTime(line.t)}] ${line.source} • ${line.level} • ${line.code} · ${formatValue(line.value, line.unit)}`;
}

/**
 * Детерминированный hex-код строки: 6 цифр вида '0x6D5961',
 * зависит от источника, уровня и порядкового номера строки.
 */
export function hexCode(source: string, level: LogLevel, counter: number): string {
  const s = `${source}|${level}|${counter}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return '0x' + h.toString(16).toUpperCase().padStart(6, '0').slice(-6);
}

/** Уровни, допустимые для тона пресета (calm/warn/info/pulse). */
export function moodLevels(mood: LogMood): LogLevel[] {
  switch (mood) {
    case 'calm':
      return ['INFO', 'BOOT'];
    case 'warn':
      return ['WARN', 'INFO', 'PULSE'];
    case 'info':
      return ['INFO', 'DRIFT'];
    case 'pulse':
      return ['PULSE', 'INFO'];
  }
}

/**
 * Выбор сообщения из пула 12 по тону пресета: уровень должен совпадать с
 * moodLevels(mood). Детерминированный выбор по переданному rand().
 */
export function pickMessage(
  mood: LogMood,
  pool: LogMessageDef[],
  rand: () => number,
): LogMessageDef {
  const allowed = new Set(moodLevels(mood));
  const eligible = pool.filter((m) => allowed.has(m.level));
  if (eligible.length === 0) return pool[Math.floor(rand() * pool.length)];
  return eligible[Math.floor(rand() * eligible.length)];
}

/**
 * Значение строки источника NX-0N: напряжение узла с детерминированным
 * джиттером 0.90–1.10. Не константа — зависит от данных узла.
 */
export function nodeValue(
  source: string,
  nodes: NodeRecord[],
  rand: () => number,
): { value: number; unit: string } {
  const node = nodes.find((n) => n.id === source);
  if (!node) return { value: 0, unit: 'V' };
  return { value: node.voltage * (0.9 + 0.2 * rand()), unit: 'V' };
}

/**
 * Значение строки источника CORE: среднее напряжение узлов с джиттером
 * 0.90–1.10. Не константа — зависит от данных узлов.
 */
export function coreValue(
  nodes: NodeRecord[],
  rand: () => number,
): { value: number; unit: string } {
  if (nodes.length === 0) return { value: 0, unit: 'V' };
  const avg = nodes.reduce((s, n) => s + n.voltage, 0) / nodes.length;
  return { value: avg * (0.9 + 0.2 * rand()), unit: 'V' };
}

/**
 * История лога: стабильные ключи (не индекс), лимит строк 240 (самые старые
 * выпадают). Каждый push создаёт строку с новым ключом.
 */
export class LogHistory {
  private _lines: LogLine[] = [];
  private counter = 0;

  constructor(readonly limit = LOG_HISTORY_LIMIT) {}

  /** Добавляет строку; возвращает её с ключом. Старейшие выпадают при превышении лимита. */
  push(input: LogLineInput): LogLine {
    this.counter++;
    const line: LogLine = {
      key: `log-${this.counter}`,
      t: input.t,
      source: input.source,
      level: input.level,
      code: input.code,
      value: input.value,
      unit: input.unit,
      text: input.text,
    };
    this._lines.push(line);
    if (this._lines.length > this.limit) {
      this._lines = this._lines.slice(this._lines.length - this.limit);
    }
    return line;
  }

  /** Текущие строки (снизу вверх: старейшая первая). */
  get lines(): readonly LogLine[] {
    return this._lines;
  }

  get size(): number {
    return this._lines.length;
  }

  clear(): void {
    this._lines = [];
    this.counter = 0;
  }
}
