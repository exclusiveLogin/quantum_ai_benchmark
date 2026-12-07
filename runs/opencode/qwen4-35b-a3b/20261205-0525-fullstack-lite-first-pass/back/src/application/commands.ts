/**
 * Команды записи: у каждой — имя в повелительном наклонении, загрузка агрегата,
 * вызов доменного поведения, сохранение и публикация событий (DOMAIN.md «CQRS»).
 * Команда не «просто save()» (D4): без загрузки агрегата и доменного поведения команда не существует.
 * События уходят в исходящую таблицу в той же транзакции, наружу — после фиксации (F10).
 */
import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors';
import { Core, type CoreEvent, type CoreProjection } from '../domain/core';
import { TelemetryStream } from '../domain/telemetry';
import { NODE_IDS } from '../domain/reference';
import type {
  CoreRepository,
  IdempotencyRepository,
  TelemetryRepository,
  CachePort,
} from '../domain/ports';
import type { MessageBus } from './bus';

/** Контекст вызывающего: кто и с какой версией expects (If-Match). */
export interface CommandContext {
  userId: string;
  /** Ожидаемая версия ресурса из If-Match; null — не передавали. */
  ifMatch: number | null;
  /** Ключ идемпотентности (обязателен для команд). */
  idempotencyKey: string;
  /** Маршрут для ключа идемпотентности. */
  route: string;
}

export interface CommandResult {
  status: number;
  body: CoreProjection;
}

interface CommandDeps {
  cores: CoreRepository;
  telemetry: TelemetryRepository;
  idempotency: IdempotencyRepository;
  cache: CachePort;
}

/** Загрузить ядро и проверить владение: чужое — 404, существование не подтверждаем (S18). */
async function loadOwned(deps: CommandDeps, coreId: string, userId: string): Promise<Core> {
  const found = await deps.cores.findById(coreId);
  if (!found || found.core.ownerId !== userId) {
    throw new DomainError('NOT_FOUND', 'ядро не найдено');
  }
  return found.core;
}

/**
 * Выполнить команду обёрнуто в идемпотентность: повтор с тем же ключом возвращает
 * результат первого вызова, второй эффект не создаётся (API.md «Идемпотентность»).
 */
export async function runIdempotentCommand(
  deps: CommandDeps,
  ctx: CommandContext,
  run: () => Promise<CommandResult>,
): Promise<CommandResult> {
  const cached = await deps.idempotency.get(ctx.userId, ctx.route, ctx.idempotencyKey);
  if (cached) return cached as CommandResult;

  const result = await run();
  await deps.idempotency.put(ctx.userId, ctx.route, ctx.idempotencyKey, result.status, result.body);
  return result;
}

/** Общая обвязка команды: владение, If-Match, доменное поведение, сохранение, события, кеш. */
export async function mutateCore(
  deps: CommandDeps,
  coreId: string,
  ctx: CommandContext,
  mutate: (core: Core, events: CoreEvent[]) => void,
): Promise<CommandResult> {
  return runIdempotentCommand(deps, ctx, async () => {
    const found = await deps.cores.findById(coreId);
    if (!found || found.core.ownerId !== ctx.userId) throw new DomainError('NOT_FOUND', 'ядро не найдено');
    const core = found.core;

    if (ctx.ifMatch !== null && ctx.ifMatch !== core.currentVersion) {
      throw new DomainError('VERSION_CONFLICT', 'версия ресурса не совпала');
    }

    const events: CoreEvent[] = [];
    mutate(core, events);

    // События уходят в исходящую таблицу В той же транзакции, что и изменение ядра
    // (репозиторий save): событие не теряется и не появляется без изменения (F10).
    await deps.cores.save(core, found.row, events);
    // Кеш проекции инвалидируется записью: после записи кеш не отдаёт старое (F8).
    deps.cache.invalidatePrefix(`core:${coreId}`);

    return { status: 200, body: core.projection() };
  });
}

/** Регистрация всех команд записи в шине. */
export function registerCommands(bus: MessageBus, deps: CommandDeps): void {
  /** POST /cores — создание ядра владельцем. Событие CoreCreated — в той же транзакции (F10). */
  bus.onCommand('CreateCore', async (cmd: { name: string; ctx: CommandContext }) => {
    const cached = await deps.idempotency.get(cmd.ctx.userId, cmd.ctx.route, cmd.ctx.idempotencyKey);
    if (cached) return cached;
    const core = Core.create(randomUUID(), cmd.ctx.userId, cmd.name);
    const p = core.projection();
    const events: CoreEvent[] = [{
      type: 'CoreCreated',
      coreId: core.id,
      ownerId: core.ownerId,
      at: new Date().toISOString(),
      data: { version: p.version, particleCount: p.particleCount },
    }];
    await deps.cores.create(core, events);
    const result: CommandResult = { status: 201, body: core.projection() };
    await deps.idempotency.put(cmd.ctx.userId, cmd.ctx.route, cmd.ctx.idempotencyKey, result.status, result.body);
    return result;
  });

  /** POST /cores/:id/preset — применить пресет (выбор узлов не меняется). */
  bus.onCommand('ApplyPreset', async (cmd: { coreId: string; presetId: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.applyPreset(cmd.presetId, events)));

  /** PUT /cores/:id/topology */
  bus.onCommand('SetTopology', async (cmd: { coreId: string; topologyId: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.setTopology(cmd.topologyId, events)));

  /** PUT /cores/:id/accent */
  bus.onCommand('SetAccent', async (cmd: { coreId: string; accentId: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.setAccent(cmd.accentId, events)));

  /** PUT /cores/:id/particles */
  bus.onCommand('SetParticleCount', async (cmd: { coreId: string; particleCount: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.setParticleCount(cmd.particleCount, events)));

  /** PUT /cores/:id/sliders */
  bus.onCommand('SetSliders', async (cmd: {
    coreId: string;
    sliders: { speed?: unknown; linkDensity?: unknown; pulseHz?: unknown };
    ctx: CommandContext;
  }) => mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.setSliders(cmd.sliders, events)));

  /** POST /cores/:id/selection — добавить узел (повтор идемпотентен). */
  bus.onCommand('SelectNode', async (cmd: { coreId: string; nodeId: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.selectNode(cmd.nodeId, events)));

  /** DELETE /cores/:id/selection/:nodeId */
  bus.onCommand('DeselectNode', async (cmd: { coreId: string; nodeId: unknown; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.deselectNode(cmd.nodeId, events)));

  /** DELETE /cores/:id/selection */
  bus.onCommand('ClearSelection', async (cmd: { coreId: string; ctx: CommandContext }) =>
    mutateCore(deps, cmd.coreId, cmd.ctx, (core, events) => core.clearSelection(events)));

  /**
   * POST /cores/:id/telemetry — строка телеметрии как граница доверия (S33–S35):
   * источник — CORE или узел своего ядра, уровень из списка, значение конечное, текст санитизирован.
   * Версию ядра команда не поднимает: телеметрия — отдельный поток, а не состояние ядра.
   */
  bus.onCommand('AppendTelemetry', async (cmd: {
    coreId: string;
    input: { source: unknown; level: unknown; code: unknown; value: unknown; note?: unknown };
    ctx: CommandContext;
  }) =>
    runIdempotentCommand(deps, cmd.ctx, async () => {
      const found = await deps.cores.findById(cmd.coreId);
      if (!found || found.core.ownerId !== cmd.ctx.userId) throw new DomainError('NOT_FOUND', 'ядро не найдено');

      // Валидация — доменным агрегатом телеметрии, а не «на веру» контроллеру.
      const stream = new TelemetryStream();
      const row = stream.append(cmd.input, NODE_IDS);
      await deps.telemetry.append(cmd.coreId, row);
      return { status: 200, body: found.core.projection() };
    }));
}