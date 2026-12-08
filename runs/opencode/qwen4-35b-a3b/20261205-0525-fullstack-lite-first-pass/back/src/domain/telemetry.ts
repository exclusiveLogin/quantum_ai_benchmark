/**
 * Агрегат `TelemetryStream` — журнал строк ядра, ограничен по истории (240).
 * Инварианты: порядок меток времени строго неубывающий; уровень только из списка;
 * источник — CORE либо идентификатор узла; значение — конечное число;
 * текст sanitизуется от управляющих последовательностей и ломающей вёрстки разметки (S33–S35).
 * Модуль чист (D5).
 */
import { DomainError } from './errors';
import { NODE_IDS, SCENE } from './reference';

export const TELEMETRY_LEVELS = ['BOOT', 'INFO', 'PULSE', 'WARN', 'DRIFT'] as const;
export type TelemetryLevel = (typeof TELEMETRY_LEVELS)[number];

export interface TelemetryInput {
  source: unknown;
  level: unknown;
  code: unknown;
  value: unknown;
  note?: unknown;
}

export interface TelemetryRow {
  id?: number;
  coreId: string;
  ts: Date;
  source: string;
  level: TelemetryLevel;
  code: string;
  value: number;
  note: string;
}

/** Убирает управляющие последовательности и экранирует разметку, ломающую отображение (S35). */
export function sanitizeText(input: unknown, field: string, maxLength: number): string {
  if (typeof input !== 'string') {
    throw new DomainError('VALIDATION_FAILED', `поле «${field}» — строка`, [{ field, rule: 'строка' }]);
  }
  // eslint-disable-next-line no-control-regex
  const cleaned = input.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, maxLength);
  return cleaned.replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[ch] as string);
}

export class TelemetryStream {
  private rows: TelemetryRow[] = [];

  get history(): readonly TelemetryRow[] {
    return this.rows;
  }

  /**
   * Добавить строку с проверкой всех правил телеметрии как границы доверия.
   * `allowedNodeIds` — узлы СВОЕГО ядра: чужой узел отклоняется (S33).
   */
  append(input: TelemetryInput, allowedNodeIds: string[], now: Date = new Date()): TelemetryRow {
    const level = input.level;
    if (typeof level !== 'string' || !(TELEMETRY_LEVELS as readonly string[]).includes(level)) {
      throw new DomainError('VALIDATION_FAILED', 'уровень телеметрии не из списка', [
        { field: 'level', rule: TELEMETRY_LEVELS.join('|') },
      ]);
    }

    let source: string;
    if (input.source === 'CORE') {
      source = 'CORE';
    } else if (typeof input.source === 'string' && allowedNodeIds.includes(input.source)) {
      source = input.source;
    } else {
      throw new DomainError('VALIDATION_FAILED', 'источник — CORE или узел своего ядра', [
        { field: 'source', rule: 'CORE или NX-01…NX-08 своего ядра' },
      ]);
    }

    const code = sanitizeText(input.code, 'code', 48);
    if (!/^[A-Za-z0-9_.:-]+$/.test(code)) {
      throw new DomainError('VALIDATION_FAILED', 'код телеметрии — буквы, цифры, _ . : -', [
        { field: 'code', rule: '^[A-Za-z0-9_.:-]{1,48}$' },
      ]);
    }

    if (typeof input.value !== 'number' || !Number.isFinite(input.value)) {
      throw new DomainError('VALIDATION_FAILED', 'значение — конечное число', [
        { field: 'value', rule: 'конечное число' },
      ]);
    }

    const note = input.note === undefined ? '' : sanitizeText(input.note, 'note', 120);

    // Порядок: метки времени строго неубывающие — «заядкоенное» время подтягивается к последнему.
    const last = this.rows[this.rows.length - 1];
    const ts = last && now.getTime() < last.ts.getTime() ? last.ts : now;

    const row: TelemetryRow = {
      coreId: '',
      ts,
      source,
      level: level as TelemetryLevel,
      code,
      value: input.value,
      note,
    };
    this.rows.push(row);

    // История не больше 240 строк; вытесняются самые старые.
    while (this.rows.length > SCENE.historyLimit) this.rows.shift();
    return row;
  }

  /** Страница лога: новые сверху, курсор — (ts, id) последней выданной строки. */
  page(opts: { limit: number }): TelemetryRow[] {
    return [...this.rows].sort((a, b) => b.ts.getTime() - a.ts.getTime() || (b.id ?? 0) - (a.id ?? 0)).slice(0, opts.limit);
  }

  /** Проверка, что источник допустим для ядра (используется репозиторием при вставке). */
  static isAllowedSource(source: string, coreNodeIds: string[]): boolean {
    return source === 'CORE' || coreNodeIds.includes(source);
  }

  static defaultNodeIds(): string[] {
    return [...NODE_IDS];
  }
}