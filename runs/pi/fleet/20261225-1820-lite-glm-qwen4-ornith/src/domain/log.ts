/**
 * log.ts — терминал: строки лога по данным (spec/MATH.md §4).
 * Строка = время от начала сессии · источник · уровень · hex-код · значение+единица.
 * Значение связано с данными узлов/каналов (напряжение), не константа.
 * Ключи стабильные (НЕ индекс массива) — React не перемонтирует список.
 * История ограничена лимитом из data.json (logHistoryLimit). Чистые функции.
 */

import type { LogLevel, LogLine, LogMessage, NodeIdentity } from '../types';

/** '[HH:MM:SS.mmm]' — время от начала сессии (UI-CONTRACT §6.4). */
export function formatSessionTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms));
  const hh = Math.floor(t / 3600000);
  const mm = Math.floor((t % 3600000) / 60000);
  const ss = Math.floor((t % 60000) / 1000);
  const mmm = t % 1000;
  const pad = (v: number, w: number) => String(v).padStart(w, '0');
  return `[${pad(hh, 2)}:${pad(mm, 2)}:${pad(ss, 2)}.${pad(mmm, 3)}]`;
}

/** Детерминированный хеш строки (FNV-1a) — код события и выбор сообщения. */
function fnv(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

let seq = 0; // монотонный счётчик для стабильных ключей (не индекс массива!)

/**
 * Создаёт строку лога: сообщение — из пула, уровень — из тона пресета
 * (logMood); значение — из данных узла-источника (напряжение с лёгкой
 * детерминированной модуляцией от времени), у CORE — средневзвешенное.
 * Выбор сообщения детерминирован (время + пул), случайности без seed нет.
 */
export function makeLogLine(
  now: number,
  pool: LogMessage[],
  tone: LogLevel[],
  nodes: NodeIdentity[],
): LogLine {
  const candidates = pool.filter((m) => tone.includes(m.level));
  const usable = candidates.length > 0 ? candidates : pool;
  const pick = usable[fnv(`${Math.floor(now)}:${usable.length}`) % usable.length]!;

  let value: number;
  if (pick.source !== 'CORE') {
    const node = nodes.find((n) => n.id === pick.source);
    const v = node ? node.voltage : 0;
    // детерминированная модуляция ±6% от напряжения узла — значение «живое», но из данных
    const wobble = 1 + 0.06 * Math.sin(now / 900 + (node ? node.hue : 0));
    value = v * wobble;
  } else {
    // CORE: среднее напряжение каналов — тоже из данных
    const mean = nodes.length > 0
      ? nodes.reduce((acc, n) => acc + n.voltage, 0) / nodes.length
      : 0;
    value = mean * (0.94 + 0.12 * ((fnv(`${Math.floor(now)}:core`) % 1000) / 1000));
  }
  value = Math.round(value * 1000) / 1000;

  const code = `0x${fnv(`${Math.floor(now)}:${pick.text}`).toString(16).toUpperCase().padStart(6, '0').slice(-6)}`;
  seq += 1;
  return {
    key: `${Math.floor(now)}-${seq.toString(36)}`, // стабильный, не индекс
    timeMs: Math.floor(now),
    time: formatSessionTime(now),
    source: pick.source,
    level: pick.level,
    code,
    value,
    unit: 'V',
    text: pick.text,
  };
}

/**
 * История терминала: push() добавляет строку, хранимость ограничена лимитом
 * из data.json (по умолчанию 240). Старые строки вытесняются с начала.
 */
export class LogHistory {
  private readonly limit: number;
  private lines: LogLine[] = [];

  constructor(limit: number) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  push(line: LogLine): void {
    this.lines.push(line);
    if (this.lines.length > this.limit) {
      this.lines.splice(0, this.lines.length - this.limit);
    }
  }

  /** Копия истории (старые → новые); ключи стабильны для React. */
  all(): LogLine[] {
    return this.lines.slice();
  }

  size(): number {
    return this.lines.length;
  }
}