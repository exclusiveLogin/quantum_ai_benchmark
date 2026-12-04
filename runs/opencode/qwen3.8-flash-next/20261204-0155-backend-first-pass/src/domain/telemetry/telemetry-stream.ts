// Агрегат TelemetryStream: журнал строк ядра. Инварианты: порядок меток неубывающий,
// уровни из списка, источник — CORE или идентификатор узла, значение — конечное число с единицей,
// история ≤ 240 (вытесняются старейшие). Строка телеметрии — данные от клиента: санитизация обязательна.

import { AggregateRoot, assert } from '../shared';
import { NODES, TELEMETRY_HISTORY } from '../catalog';
import { events } from '../events';

export const TELEMETRY_LEVELS = ['BOOT', 'INFO', 'PULSE', 'WARN', 'DRIFT'] as const;
export type TelemetryLevel = (typeof TELEMETRY_LEVELS)[number];

export interface TelemetryLine {
  readonly ts: Date;
  readonly level: TelemetryLevel;
  readonly source: string; // CORE | NX-01..NX-08
  readonly code: string;   // короткая метка без разметки и управляющих символов
  readonly valueNumber: number;
  readonly valueUnit: string;
}

/** Убирает управляющие символы и разметку, ломающую отображение (S35). */
export function sanitizeText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001F\u007F<>&"'`\\]/g, '').trim().slice(0, 64);
}

/** Значение: конечное число с единицей. Формат: "12.5 мс", "88 %", голое число → безразмерная величина. */
export function parseValue(raw: unknown): { number: number; unit: string } {
  if (typeof raw === 'number') {
    assert(Number.isFinite(raw), 'value', 'значение должно быть конечным числом');
    return { number: raw, unit: '' };
  }
  assert(typeof raw === 'string' && raw.length <= 64, 'value', 'значение — строка до 64 символов');
  const cleaned = sanitizeText(raw);
  const m = /^(-?\d+(?:[.,]\d+)?)\s*([^\s]{0,15})$/.exec(cleaned);
  assert(m !== null, 'value', 'значение: число с необязательной единицей (например, "12.5 мс")');
  const n = Number((m as RegExpExecArray)[1].replace(',', '.'));
  assert(Number.isFinite(n), 'value', 'значение должно быть конечным числом');
  return { number: n, unit: (m as RegExpExecArray)[2] ?? '' };
}

export class TelemetryStream extends AggregateRoot {
  private lines: TelemetryLine[] = [];
  private lastTsMs = -Infinity;

  private constructor(readonly coreId: string) {
    super();
  }

  static empty(coreId: string): TelemetryStream {
    return new TelemetryStream(coreId);
  }

  /** Загрузка истории из хранилища (старые → новые). */
  static load(coreId: string, lines: readonly TelemetryLine[]): TelemetryStream {
    const s = new TelemetryStream(coreId);
    s.lines = [...lines].sort((a, b) => a.ts.getTime() - b.ts.getTime()).slice(-TELEMETRY_HISTORY);
    for (const l of s.lines) s.lastTsMs = Math.max(s.lastTsMs, l.ts.getTime());
    return s;
  }

  /**
   * Добавление строки. Источник проверяется здесь: CORE или узел справочника;
   * принадлежность узла конкретному ядру проверяет приложение (у всех ядер один справочник узлов).
   */
  append(input: { source?: unknown; level?: unknown; code?: unknown; value?: unknown }, ts?: Date): TelemetryLine {
    const level = String(input.level ?? '');
    assert((TELEMETRY_LEVELS as readonly string[]).includes(level), 'level',
      `уровень должен быть одним из: ${TELEMETRY_LEVELS.join(', ')}`);

    const source = sanitizeText(String(input.source ?? ''));
    assert(source === 'CORE' || NODES.some((n) => n.id === source), 'source',
      'источник — CORE или идентификатор узла справочника');

    const code = sanitizeText(String(input.code ?? ''));
    assert(/^[A-Za-z][A-Za-z0-9_.:-]{0,47}$/.test(code), 'code', 'код строки: метка до 48 символов без разметки');

    const value = parseValue(input.value);

    // порядок меток строго неубывающий: серверное время, но не раньше последней строки
    const now = ts ?? new Date();
    const stampMs = Math.max(now.getTime(), this.lastTsMs);
    const line: TelemetryLine = {
      ts: new Date(stampMs), level: level as TelemetryLevel, source, code,
      valueNumber: value.number, valueUnit: value.unit,
    };

    this.lines.push(line);
    this.lastTsMs = stampMs;
    if (this.lines.length > TELEMETRY_HISTORY) {
      this.lines.splice(0, this.lines.length - TELEMETRY_HISTORY); // вытесняются старейшие
    }
    this.raise(events.telemetryAppended(this.coreId, line.level, line.code));
    return line;
  }

  get history(): readonly TelemetryLine[] {
    return this.lines;
  }
}
