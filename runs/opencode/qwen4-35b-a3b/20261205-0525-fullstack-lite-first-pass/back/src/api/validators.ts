/**
 * Валидация на границе (S23): типы, диапазоны, длины; неизвестные поля отбрасываются
 * (mass assignment не проходит — S21). Ошибки — в едином формате VALIDATION_FAILED с details.
 * Доменные правила (60…400 и т.п.) здесь НЕ дублируются: они живут в value objects агрегатов.
 */
import { DomainError } from '../domain/errors';

/** Строка: тип, длина. */
export function vString(value: unknown, field: string, opts: { min?: number; max?: number } = {}): string {
  if (typeof value !== 'string') throw bad(field, 'строка');
  const min = opts.min ?? 1;
  const max = opts.max ?? 4096;
  if (value.length < min || value.length > max) throw bad(field, `длина ${min}..${max}`);
  return value;
}

/** Целое число (для limit и т.п.). */
export function vInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw bad(field, 'целое число');
  return value;
}

/** Число с плавающей точкой. */
export function vNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw bad(field, 'число');
  return value;
}

/** UUID. */
export function vUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw bad(field, 'uuid');
  }
  return value;
}

/**
 * Email на границе (S23/C5): форма local@domain. Пробелы, кавычки, точка с запятой
 * и управляющие символы — 400 до обращения к БД: инъекционные пробы отсекаются
 * на входе, а не «переживают» как 401.
 */
export function vEmail(value: unknown, field = 'email'): string {
  const s = vString(value, field, { min: 3, max: 254 });
  // eslint-disable-next-line no-control-regex
  if (/[^\x21-\x7e]|[\s"'\\;,<>]/.test(s)) throw bad(field, 'форма local@domain, без пробелов и кавычек');
  const at = s.indexOf('@');
  if (at < 1 || at !== s.lastIndexOf('@') || at === s.length - 1) throw bad(field, 'форма local@domain');
  const domain = s.slice(at + 1);
  if (!/^[A-Za-z0-9.-]+$/.test(domain) || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    throw bad(field, 'форма local@domain');
  }
  return s.toLowerCase();
}

/**
 * Операторы `$` в пользовательском вводе отклоняются (S13): объект вместо значения
 * (`{"$ne": null}`) — 400, а не попытка NoSQL-инъекции.
 */
export function rejectDollarOperators(value: unknown, path = ''): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => rejectDollarOperators(v, `${path}[${i}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith('$')) throw bad(path ? `${path}.${k}` : k, 'операторы $ запрещены');
    rejectDollarOperators(v, path ? `${path}.${k}` : k);
  }
}

/** Тело запроса: объект, без $-операторов; лишние поля отбрасываются вызывающим кодом (whitelist). */
export function vBody(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw bad('(body)', 'объект JSON');
  }
  rejectDollarOperators(body);
  return body as Record<string, unknown>;
}

/** Ключ идемпотентности: обязателен для команд, не длиннее 200 символов (API.md). */
export function vIdempotencyKey(header: unknown): string {
  if (typeof header !== 'string' || header.trim().length === 0) {
    throw new DomainError('VALIDATION_FAILED', 'заголовок Idempotency-Key обязателен для команд', [
      { field: 'Idempotency-Key', rule: 'непустая строка' },
    ]);
  }
  if (header.length > 200) {
    throw new DomainError('VALIDATION_FAILED', 'Idempotency-Key не длиннее 200 символов', [
      { field: 'Idempotency-Key', rule: '≤ 200 символов' },
    ]);
  }
  return header.trim();
}

/** If-Match: номер версии или отсутствие заголовка. */
export function vIfMatch(header: unknown): number | null {
  if (header === undefined || header === null) return null;
  const n = Number(String(header).replace(/^"|"$/g, ''));
  if (!Number.isInteger(n) || n < 1) throw bad('If-Match', 'номер версии');
  return n;
}

function bad(field: string, rule: string): DomainError {
  return new DomainError('VALIDATION_FAILED', `поле «${field}» не проходит правило`, [{ field, rule }]);
}