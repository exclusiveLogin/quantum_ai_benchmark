/**
 * Непрозрачные курсоры пагинации: base64url(JSON) + подпись HMAC (S17).
 * Курсор не содержит SQL-фрагментов; подделка или чужой курсор — 400 VALIDATION_FAILED (C5/B6).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors';

export interface CursorPayload {
  [k: string]: string | number;
}

export function encodeCursor(payload: CursorPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function decodeCursor(cursor: string, secret: string): CursorPayload {
  const parts = cursor.split('.');
  if (parts.length !== 2) {
    throw new DomainError('VALIDATION_FAILED', 'курсор повреждён', [
      { field: 'cursor', rule: 'непрозрачный курсор из ответа API' },
    ]);
  }
  const [body, sig] = parts;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new DomainError('VALIDATION_FAILED', 'курсор повреждён', [
      { field: 'cursor', rule: 'подпись курсора не совпала' },
    ]);
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CursorPayload;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
    return parsed;
  } catch {
    throw new DomainError('VALIDATION_FAILED', 'курсор повреждён', [
      { field: 'cursor', rule: 'содержимое курсора не читается' },
    ]);
  }
}