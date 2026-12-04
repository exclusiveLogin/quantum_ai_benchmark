// Структурные логи (S26, E5): JSON-строки с requestId; без токенов, паролей и полных тел.
// requestId живёт в AsyncLocalStorage — связывает лог ответа с логом ошибки.

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestContext {
  requestId: string;
  method: string;
  route: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

export function setRequestUser(userId: string): void {
  const s = storage.getStore();
  if (s) s.userId = userId;
}

export function newRequestId(): string {
  return randomUUID();
}

type Level = 'info' | 'warn' | 'error';

function emit(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const ctx = storage.getStore();
  const line = JSON.stringify({
    ts: new Date().toISOString(), level, msg,
    requestId: ctx?.requestId, method: ctx?.method, route: ctx?.route, userId: ctx?.userId,
    ...fields,
  });
  if (level === 'error') process.stderr.write(line + '\n'); else process.stdout.write(line + '\n');
}

export const log = {
  info: (msg: string, fields?: Record<string, unknown>) => emit('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => emit('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => emit('error', msg, fields),
};
