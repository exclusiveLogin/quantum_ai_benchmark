/**
 * Терминальный лог: единственный писатель строк терминала. Шаблоны, история и
 * темп — из data/logs.json; узлы и напряжения — из data/nodes.json. Код не
 * знает ни текстов, ни лимита истории. Настроение (раскладка уровней) задаёт
 * активный пресет; частота импульсов движка на лог НЕ влияет — она двигает
 * только осциллограф.
 */

import { getSceneData } from '../data/sceneData';
import { uptimeMs } from '../lib/clock';

export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';

export interface LogLine {
  /** Монотонный счётчик — стабильный ключ строки, не индекс массива. */
  id: number;
  /** Аптайм в момент записи; штамп форматирует компонент. */
  stampMs: number;
  source: string;
  level: LogLevel;
  text: string;
}

/** Раскладка уровней базового потока по настроению пресета (суммы 1).
 *  PULSE в базовый поток не входит: пульсовые строки приходят от движка
 *  с частотой pulseHz — слайдер «Частота импульсов» учащает и их. */
const MOOD_WEIGHTS: Record<string, Array<[LogLevel, number]>> = {
  calm: [
    ['INFO', 0.55],
    ['DRIFT', 0.3],
    ['WARN', 0.15],
  ],
  info: [
    ['INFO', 0.65],
    ['DRIFT', 0.25],
    ['WARN', 0.1],
  ],
  pulse: [
    ['INFO', 0.6],
    ['DRIFT', 0.2],
    ['WARN', 0.2],
  ],
  warn: [
    ['WARN', 0.55],
    ['INFO', 0.35],
    ['DRIFT', 0.1],
  ],
};

let counter = 0;
const lines: LogLine[] = [];
const subscribers = new Set<(list: LogLine[]) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let mood = 'calm';

function notify(): void {
  const snapshot = lines.slice();
  for (const fn of subscribers) fn(snapshot);
}

/** Случайный уровень по весам настроения. */
function pickLevel(): LogLevel {
  const weights = MOOD_WEIGHTS[mood] ?? MOOD_WEIGHTS.calm;
  let roll = Math.random();
  for (const [level, weight] of weights) {
    roll -= weight;
    if (roll <= 0) return level;
  }
  return 'INFO';
}

/** Шесть hex-символов для пульсовых строк «0x6D5961». */
function randomHex(): string {
  return Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .toUpperCase()
    .padStart(6, '0');
}

function emitLine(level: LogLevel): void {
  const data = getSceneData();
  if (!data) return;
  const pool = data.logs.pool.filter((t) => t.level === level);
  if (pool.length === 0) return;
  const template = pool[Math.floor(Math.random() * pool.length)];
  let source: string;
  let text: string;
  if (template.source === 'core') {
    source = 'CORE';
    text = template.text
      .replace('{v}', `${(0.6 + Math.random() * 0.7).toFixed(3)} V`)
      .replace('{h}', randomHex())
      .replace('{load}', `${Math.round(Math.random() * 100)}%`);
  } else {
    const node = data.nodes.items[Math.floor(Math.random() * data.nodes.items.length)];
    source = node.id;
    text = template.text
      .replace('{nx}', node.id)
      .replace('{v}', `${(node.voltage + (Math.random() - 0.5) * 0.08).toFixed(3)} V`)
      .replace('{h}', randomHex())
      .replace('{load}', `${Math.round(node.load * 100)}%`);
  }
  lines.push({ id: counter++, stampMs: uptimeMs(), source, level, text });
  const limit = data.logs.historyLimit;
  if (lines.length > limit) lines.splice(0, lines.length - limit);
  notify();
}

/** Темп лога: случайный интервал, независимый от pulseHz движка. */
function schedule(): void {
  timer = setTimeout(() => {
    emitLine(pickLevel());
    schedule();
  }, 700 + Math.random() * 1200);
}

export const logFeed = {
  /** Подписка компонента на смену списка; возвращает отписку. */
  subscribe(fn: (list: LogLine[]) => void): () => void {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  },
  list(): readonly LogLine[] {
    return lines;
  },
  /** Пульсовая строка: движок бьёт импульсом с частотой pulseHz. */
  pulse(): void {
    emitLine('PULSE');
  },
  /** Отметка фокуса (T8): клик по строке узла виден и в терминале. */
  focus(node: { id: string; name: string; channel: string }, added: boolean): void {
    const data = getSceneData();
    if (!data) return;
    lines.push({
      id: counter++,
      stampMs: uptimeMs(),
      source: 'FOCUS',
      level: 'INFO',
      text: `${node.id} ${node.name} — ${added ? 'фокус' : 'фокус снят'} (${node.channel})`,
    });
    const limit = data.logs.historyLimit;
    if (lines.length > limit) lines.splice(0, lines.length - limit);
    notify();
  },
  /** Системная строка от источника UI (T9: звук, тема) — вне потока данных. */
  event(source: string, level: LogLevel, text: string): void {
    const data = getSceneData();
    lines.push({ id: counter++, stampMs: uptimeMs(), source, level, text });
    if (data && lines.length > data.logs.historyLimit) {
      lines.splice(0, lines.length - data.logs.historyLimit);
    }
    notify();
  },
  /** Настроение лога — его задаёт активный пресет (T5). */
  setMood(next: string): void {
    mood = next;
  },
  /** Старт генератора и загрузочная последовательность BOOT. */
  start(): void {
    if (timer !== null) return;
    const data = getSceneData();
    if (!data) return;
    // Загрузка: три строки BOOT с коротким разлётом, дальше — темп.
    emitLine('BOOT');
    setTimeout(() => emitLine('BOOT'), 220);
    setTimeout(() => emitLine('BOOT'), 480);
    schedule();
  },
  stop(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  },
};
