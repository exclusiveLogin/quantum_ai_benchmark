// Живой источник строк терминала: шаблоны и уровни — из данных, характер — от настроения
// пресета и частоты импульсов. Строки имеют стабильный ключ (не индекс) — иначе React
// перемонтирует список и весь терминал мерцает.

import type { LogLine, LogMood, LogTemplate, NodeDatum } from './types';
import { hash32 } from './math3d';

export interface LogSourceOptions {
  pool: LogTemplate[];
  nodes: NodeDatum[];
  historyLimit: number;
}

export class LogSource {
  private readonly pool: LogTemplate[];
  private readonly nodes: NodeDatum[];
  private readonly historyLimit: number;

  private mood: LogMood = 'calm';
  private pulseHz = 1.2;
  private startedAt = performance.now();
  private keySeq = 0;
  private tickTimer = 0;
  private lines: LogLine[] = [];
  private listeners = new Set<(lines: LogLine[]) => void>();

  constructor(opts: LogSourceOptions) {
    this.pool = opts.pool;
    this.nodes = opts.nodes;
    this.historyLimit = opts.historyLimit;
  }

  start(): void {
    if (this.tickTimer) return;
    // стартовая строка, чтобы терминал не был пустым
    this.emit(this.compose('boot-core'));
    this.schedule();
  }

  stop(): void {
    window.clearTimeout(this.tickTimer);
    this.tickTimer = 0;
  }

  setMood(mood: LogMood): void {
    this.mood = mood;
  }

  setPulseHz(hz: number): void {
    this.pulseHz = hz;
  }

  subscribe(fn: (lines: LogLine[]) => void): () => void {
    this.listeners.add(fn);
    fn(this.lines);
    return () => this.listeners.delete(fn);
  }

  getLines(): LogLine[] {
    return this.lines;
  }

  /** Отметка фокуса узла — по клику в инспекторе. */
  focusMark(nodeIndex: number, on: boolean): void {
    const node = this.nodes[nodeIndex];
    if (!node) return;
    this.emit({
      key: this.nextKey(),
      stamp: this.stamp(),
      sourceLabel: 'CORE',
      level: 'INFO',
      code: `FOCUS ${on ? '+' : '-'}${node.id}`,
      value: `${node.voltage.toFixed(2)} V`,
      isNodeSource: false,
    });
  }

  // ---------- внутреннее ----------

  private schedule(): void {
    // темп: чаще при высокой частоте импульсов; настроение тоже ускоряет поток
    const moodFactor = this.mood === 'pulse' ? 0.55 : this.mood === 'warn' ? 0.7 : this.mood === 'info' ? 0.85 : 1;
    const baseMs = 950 / (0.6 + this.pulseHz * 0.5) * moodFactor;
    const jitter = 0.6 + Math.random() * 0.8;
    this.tickTimer = window.setTimeout(() => {
      this.emit(this.pick());
      this.schedule();
    }, baseMs * jitter);
  }

  private pick(): LogLine {
    const eligible = this.pool.filter((t) => t.moods.includes(this.mood));
    const list = eligible.length > 0 ? eligible : this.pool;
    const template = list[Math.floor(Math.random() * list.length)];
    return this.compose(template.id);
  }

  private compose(templateId: string): LogLine {
    const template = this.pool.find((t) => t.id === templateId) ?? this.pool[0];
    const isNode = template.source === 'node';
    const node = this.nodes[Math.floor(Math.random() * this.nodes.length)];

    let value: string;
    switch (template.valueFrom) {
      case 'node.voltage':
        value = `${(node.voltage * (0.85 + Math.random() * 0.3)).toFixed(3)} V`;
        break;
      case 'channel.ch1':
        value = `${(Math.random() * 2 - 1).toFixed(3).slice(1)} A`;
        break;
      case 'channel.ch2':
        value = `${(0.4 + Math.random() * 0.6).toFixed(3)} J`;
        break;
      default:
        value = `${(0.5 + Math.random() * 0.5).toFixed(3)} L`;
    }

    const h = hash32(this.keySeq * 2654435761) >>> 8; // как в эталоне: 6 hex-разрядов
    return {
      key: this.nextKey(),
      stamp: this.stamp(),
      sourceLabel: isNode ? node.id : 'CORE',
      level: template.level,
      code: `0x${h.toString(16).toUpperCase().padStart(6, '0')}`,
      value,
      isNodeSource: isNode,
    };
  }

  private emit(line: LogLine): void {
    this.lines = [...this.lines.slice(-(this.historyLimit - 1)), line];
    for (const fn of this.listeners) fn(this.lines);
  }

  private nextKey(): number {
    return (this.keySeq += 1);
  }

  private stamp(): string {
    const ms = performance.now() - this.startedAt;
    const total = Math.floor(ms);
    const hh = String(Math.floor(total / 3_600_000)).padStart(2, '0');
    const mm = String(Math.floor(total / 60_000) % 60).padStart(2, '0');
    const ss = String(Math.floor(total / 1000) % 60).padStart(2, '0');
    const mmm = String(total % 1000).padStart(3, '0');
    return `${hh}:${mm}:${ss}.${mmm}`;
  }
}
