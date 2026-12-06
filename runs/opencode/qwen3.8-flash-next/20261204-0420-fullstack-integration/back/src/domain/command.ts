// Контракт команд сцены (spec-fullstack/COMMANDS.md). Единый контракт для фронта,
// HTTP-приёмника и воркера: тип + payload проходят проверку ДО постановки в очередь.
// Нумерация узлов/диапазоны — из доменного каталога (domain/core.ts), не дублируются.

import { randomUUID } from 'node:crypto';
import { MAX_VOLTAGE, MIN_VOLTAGE } from './core/core';

export type ZoneId = 'core' | 'channels' | 'logs';

export interface SceneCommandMessage {
  eventId: string;          // uuid — идемпотентность на стороне записи
  type: 'preset' | 'topology' | 'density' | 'node' | 'zone';
  payload: Record<string, unknown>;
  userId: string | null;    // кто отправил (uuid пользователя)
  occurredAt: string;       // ISO время клиента
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const NODE_RE = /^n[1-8]$/;
const ZONES: ZoneId[] = ['core', 'channels', 'logs'];

export interface FieldError { field: string; message: string }
export class CommandValidationError extends Error {
  readonly fields: FieldError[];
  constructor(fields: FieldError[]) {
    super('команда не прошла проверку контракта');
    this.fields = fields;
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Проверка payload по типу команды. Бросает CommandValidationError со списком полей. */
export function validateCommandPayload(type: string, payload: unknown): Record<string, unknown> {
  const errs: FieldError[] = [];
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new CommandValidationError([{ field: 'payload', message: 'ожидается объект' }]);
  }
  const p = payload as Record<string, unknown>;

  switch (type) {
    case 'preset':
      if (typeof p.presetId !== 'string' || !ID_RE.test(p.presetId)) errs.push({ field: 'presetId', message: 'строка-идентификатор пресета' });
      return { presetId: p.presetId };
    case 'topology':
      if (typeof p.topologyId !== 'string' || !ID_RE.test(p.topologyId)) errs.push({ field: 'topologyId', message: 'строка-идентификатор топологии' });
      return { topologyId: p.topologyId };
    case 'density':
      if (!isNum(p.value) || p.value < 0.1 || p.value > 1) errs.push({ field: 'value', message: 'число 0.1..1' });
      return { value: p.value };
    case 'node': {
      if (typeof p.nodeId !== 'string' || !NODE_RE.test(p.nodeId)) errs.push({ field: 'nodeId', message: 'узел сцены: n1..n8' });
      const out: Record<string, unknown> = { nodeId: p.nodeId };
      const hasLoad = p.load !== undefined;
      const hasVolt = p.voltage !== undefined;
      if (!hasLoad && !hasVolt) errs.push({ field: 'load|voltage', message: 'нужен хотя бы один из load/voltage' });
      if (hasLoad && (!isNum(p.load) || p.load < 0 || p.load > 1)) errs.push({ field: 'load', message: 'число 0..1' });
      if (hasVolt && (!isNum(p.voltage) || p.voltage < MIN_VOLTAGE || p.voltage > MAX_VOLTAGE)) {
        errs.push({ field: 'voltage', message: `число ${MIN_VOLTAGE}..${MAX_VOLTAGE}` });
      }
      if (hasLoad) out.load = p.load;
      if (hasVolt) out.voltage = p.voltage;
      return out;
    }
    case 'zone':
      if (typeof p.zoneId !== 'string' || !ZONES.includes(p.zoneId as ZoneId)) errs.push({ field: 'zoneId', message: 'core | channels | logs' });
      if (typeof p.collapsed !== 'boolean') errs.push({ field: 'collapsed', message: 'boolean' });
      return { zoneId: p.zoneId, collapsed: p.collapsed };
    default:
      throw new CommandValidationError([{ field: 'type', message: 'неизвестный тип команды' }]);
  }
}

/** Собирает сообщение очереди из тела запроса + пользователя. Валидирует envelope и payload. */
export function buildCommandMessage(body: unknown, userId: string | null): SceneCommandMessage {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new CommandValidationError([{ field: '_', message: 'ожидается JSON-объект команды' }]);
  }
  const b = body as Record<string, unknown>;
  const errs: FieldError[] = [];

  if (typeof b.type !== 'string') errs.push({ field: 'type', message: 'строка' });
  if (b.occurredAt !== undefined && (typeof b.occurredAt !== 'string' || Number.isNaN(Date.parse(b.occurredAt)))) {
    errs.push({ field: 'occurredAt', message: 'ISO-время' });
  }
  let eventId: string = randomUUID();
  if (b.eventId !== undefined) {
    if (typeof b.eventId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.eventId)) eventId = b.eventId as SceneCommandMessage['eventId'];
    else errs.push({ field: 'eventId', message: 'uuid (или опустить — сгенерируем)' });
  }
  if (errs.length) throw new CommandValidationError(errs);

  const payload = validateCommandPayload(b.type as string, b.payload); // бросит со своими полями
  return {
    eventId,
    type: b.type as SceneCommandMessage['type'],
    payload,
    userId,
    occurredAt: (b.occurredAt as string) ?? new Date().toISOString(),
  };
}
