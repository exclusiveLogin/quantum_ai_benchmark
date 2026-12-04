// Курсоры пагинации: непрозрачная строка base64url(payload).hmac (S17).
// Подделка — 400 VALIDATION_FAILED, а не произвольный запрос. Никаких SQL-фрагментов внутри.

import { ValidationError } from '../../application/errors';

export interface CursorPayload {
  /** ключсет: id последней отданной строки (телеметрия) */
  i?: number;
  /** ключсет списка: created_at + id строки */
  c?: string;
  s?: string;
}

export class CursorCodec {
  constructor(private readonly sign: (data: string) => string) {}

  encode(payload: CursorPayload): string {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${data}.${this.sign(data).slice(0, 22)}`;
  }

  /** Пустой/неподписанный/изменённый курсор — ValidationError (C5/C8 «чужой курсор -> 400»). */
  decode(raw: string): CursorPayload {
    const dot = raw.lastIndexOf('.');
    if (dot <= 0 || dot === raw.length - 1) throw new ValidationError([{ field: 'cursor', rule: 'непрозрачный подписанный курсор' }]);
    const data = raw.slice(0, dot);
    const mac = raw.slice(dot + 1);
    const expected = this.sign(data).slice(0, 22);
    if (mac.length !== expected.length || !timingSafeEqualStr(mac, expected)) {
      throw new ValidationError([{ field: 'cursor', rule: 'курсор не прошёл проверку подписи' }]);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
      throw new ValidationError([{ field: 'cursor', rule: 'курсор повреждён' }]);
    }
    if (typeof payload !== 'object' || payload === null) {
      throw new ValidationError([{ field: 'cursor', rule: 'курсор повреждён' }]);
    }
    const p = payload as CursorPayload;
    if (p.i !== undefined && typeof p.i !== 'number') {
      throw new ValidationError([{ field: 'cursor', rule: 'курсор повреждён' }]);
    }
    return p;
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}
