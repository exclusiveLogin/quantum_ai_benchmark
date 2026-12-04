// Валидация входа на границе (S23): типы, диапазоны, длины; неизвестные поля отбрасываются
// (массовое назначение невозможно — DTO выбирает только известные поля, S21).
// Глубокий скан отклоняет операторы `$` в именах полей и значениях-объектах вместо скаляров (S13).

import { createHash } from 'node:crypto';
import { Request } from 'express';
import { ValidationError, VersionConflictError } from '../application/errors';

export interface FieldRule { field: string; rule: string }

/** Рекурсивный скан: `$`-ключи и `$`-строки — признак инъекции операторов. */
export function scanForOperators(value: unknown, path = ''): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const v of value) scanForOperators(v, path);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const where = path ? `${path}.${k}` : k;
    if (k.startsWith('$')) throw new ValidationError([{ field: where, rule: 'имя поля не может начинаться с $' }]);
    if (typeof v === 'string' && /^\s*\$/.test(v)) {
      throw new ValidationError([{ field: where, rule: 'значение не может начинаться с $' }]);
    }
    scanForOperators(v, where);
  }
}

export function strField(body: Record<string, unknown>, field: string, opts: { max?: number; pattern?: RegExp; optional?: boolean }): string | undefined {
  const raw = body[field];
  if (raw === undefined) {
    if (opts.optional) return undefined;
    throw new ValidationError([{ field, rule: 'обязательное поле' }]);
  }
  if (typeof raw !== 'object' || raw === null) { /* скаляр — ок */ } else {
    throw new ValidationError([{ field, rule: 'ожидалось скалярное значение' }]); // объект вместо значения (S13)
  }
  const s = String(raw);
  if (s.length > (opts.max ?? 200)) throw new ValidationError([{ field, rule: `до ${opts.max ?? 200} символов` }]);
  if (opts.pattern && !opts.pattern.test(s)) throw new ValidationError([{ field, rule: opts.pattern.source }]);
  return s;
}

export function numField(body: Record<string, unknown>, field: string, min: number, max: number): number {
  const raw = body[field];
  if (typeof raw !== 'object' && raw !== null && typeof raw !== 'boolean') { /* ок */ } else {
    throw new ValidationError([{ field, rule: 'ожидалось число' }]);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new ValidationError([{ field, rule: `число в диапазоне ${min}..${max}` }]);
  return n;
}

/** Заголовок Idempotency-Key: обязателен для команд, 1..200 символов (API.md). */
export function requireIdempotencyKey(req: Request): string {
  const raw = req.header('idempotency-key');
  if (!raw || raw.trim().length === 0) {
    throw new ValidationError([{ field: 'Idempotency-Key', rule: 'обязателен для команд' }]);
  }
  if (raw.length > 200) throw new ValidationError([{ field: 'Idempotency-Key', rule: 'до 200 символов' }]);
  return raw;
}

/** If-Match: кавычки/слабый префикс терпимы; нечисловое значение — конфликт версии (B5). */
export function parseIfMatch(req: Request): number | undefined {
  const raw = req.header('if-match');
  if (!raw) return undefined;
  const cleaned = raw.replace(/^\s*W\//, '').replace(/"/g, '').trim();
  const n = Number(cleaned);
  if (!Number.isInteger(n) || n < 1) throw new VersionConflictError('заголовок If-Match не совпадает с версией ресурса');
  return n;
}

/** Отпечаток запроса для ключа идемпотентности: маршрут + метод + тело. */
export function requestHashOf(req: Request): string {
  const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
  return createHash('sha256').update(JSON.stringify({ m: req.method, p: req.path, b: body })).digest('hex');
}

/** Тело команды как объект после скана; неизвестные поля просто не читаются (S21). */
export function commandBody(req: Request): Record<string, unknown> {
  const b = req.body;
  if (b === undefined || b === null) return {};
  if (typeof b !== 'object' || Array.isArray(b)) throw new ValidationError([{ field: 'body', rule: 'ожидался JSON-объект' }]);
  scanForOperators(b);
  return b as Record<string, unknown>;
}
