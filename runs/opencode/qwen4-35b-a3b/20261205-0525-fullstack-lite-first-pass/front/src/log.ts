import type { SceneData, LogMessageDef } from './types';

/** Одна строка лога. id стабилен (не индекс!) — иначе React перемонтирует список. */
export interface LogLine {
  id: number;
  t: string;
  source: string;
  level: LogMessageDef['level'];
  text: string;
  code: string;
  value: string;
}

let nextId = 1;

/**
 * Генератор строк лога: значения связаны с данными узлов и каналов,
 * тон — с настроением пресета. Уровень связан с текстом сообщения.
 */
export class LogGenerator {
  private data: SceneData;
  private startedAt = performance.now();
  private lastLine = new Map<string, number>();

  constructor(data: SceneData) {
    this.data = data;
  }

  /** Строка лога для mood-пресета; source — узел или ядро. */
  next(mood: string, nodeIds: string[]): LogLine {
    const pool = this.data.logMessages.filter((m) => m.moods.includes(mood));
    const msg = pool.length > 0
      ? pool[Math.floor(Math.random() * pool.length)]
      : this.data.logMessages[0];
    const useCore = msg.level === 'BOOT' || Math.random() < 0.3;
    const source = useCore ? 'CORE' : nodeIds[Math.floor(Math.random() * nodeIds.length)];
    const node = this.data.nodes.find((n) => n.id === source);
    // Значение — из данных узла с дрожанием, не константа.
    const base = node ? node.voltage * (0.85 + Math.random() * 0.3) : 0.5 + Math.random() * 0.9;
    const value = `${base.toFixed(3)} V`;
    const code = `0x${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`;
    const elapsed = (performance.now() - this.startedAt) / 1000;
    const t = this.fmtTime(elapsed);
    const line: LogLine = { id: nextId++, t, source, level: msg.level, text: msg.text, code, value };
    this.lastLine.set(source, elapsed);
    return line;
  }

  /**
   * Отметка фокуса узла (CLICK-MAP §3): при выборе/снятии узла в логе
   * появляется строка INFO с именем узла и его напряжением.
   */
  focus(nodeId: string, selected: boolean): LogLine {
    const node = this.data.nodes.find((n) => n.id === nodeId);
    const elapsed = (performance.now() - this.startedAt) / 1000;
    return {
      id: nextId++,
      t: this.fmtTime(elapsed),
      source: 'CORE',
      level: 'INFO',
      text: selected ? `фокус: кластер ${nodeId} подсвечен` : `фокус снят: ${nodeId}`,
      code: `0x${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`,
      value: node ? `${node.voltage.toFixed(2)} V` : '—',
    };
  }

  private fmtTime(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }
}

/** Uptime-часы для шапки: живой счётчик ЧЧ:ММ. */
export function formatUptime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}