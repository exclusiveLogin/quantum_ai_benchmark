// Путь записи: команды (DOMAIN.md «CQRS»). У каждой — валидация входа (на границе),
// загрузка агрегата, вызов доменного поведения, сохранение, публикация событий ПОСЛЕ коммита.
// Команда — не «просто save()»: состояние меняет только поведение агрегата (D4).

import { randomUUID } from 'node:crypto';
import { Database } from '../infra/db/database';
import { CoreRepository, IdempotencyStore, TelemetryRepository } from '../domain/ports';
import { Core } from '../domain/core/core';
import { TelemetryStream } from '../domain/telemetry/telemetry-stream';
import { DomainError, DomainEvent } from '../domain/shared';
import { NODES } from '../domain/catalog';
import { ConflictError, NotFoundError, VersionConflictError } from './errors';
import { EventBus } from './event-bus';
import { buildProjection, CoreProjection } from './projection';

export interface CommandMeta {
  actorId: string;
  /** маршрут команды — область уникальности ключа идемпотентности (API.md) */
  route: string;
  idempotencyKey?: string;
  requestHash: string;
  ifMatch?: number;
}

export interface CommandResult { status: number; body: unknown }

interface Executed { body: CoreProjection | Record<string, unknown>; events: DomainEvent[] }

export class CoreCommands {
  constructor(
    private readonly db: Database,
    private readonly cores: CoreRepository,
    private readonly telemetryRepo: TelemetryRepository,
    private readonly idempotency: IdempotencyStore,
    private readonly bus: EventBus,
  ) {}

  // ---------- команды ядра ----------

  async createCore(meta: CommandMeta, dto: { name?: unknown }): Promise<CommandResult> {
    return this.execute(meta, 201, async () => {
      const id = randomUUID();
      return this.db.transaction(async () => {
        // валидация имени — домен (Core.create), не DTO
        const core = Core.create(id, meta.actorId, String(dto.name ?? ''));
        await this.cores.insert(core);
        return { body: this.project(core), events: core.pullDomainEvents() };
      });
    });
  }

  applyPreset(coreId: string, meta: CommandMeta, dto: { presetId?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => {
      core.applyPreset(dto.presetId); // выбор узлов НЕ меняется — инвариант пресета в агрегате
    });
  }

  setTopology(coreId: string, meta: CommandMeta, dto: { topologyId?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.setTopology(dto.topologyId));
  }

  setAccent(coreId: string, meta: CommandMeta, dto: { accentId?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.setAccent(dto.accentId));
  }

  setParticles(coreId: string, meta: CommandMeta, dto: { particleCount?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.setParticleCount(dto.particleCount));
  }

  setSliders(coreId: string, meta: CommandMeta, dto: { speed?: unknown; linkDensity?: unknown; pulseHz?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.setSliders(dto));
  }

  selectNode(coreId: string, meta: CommandMeta, dto: { nodeId?: unknown }): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.selectNode(dto.nodeId)); // повтор идемпотентен в Selection
  }

  deselectNode(coreId: string, meta: CommandMeta, nodeId: string): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.deselectNode(nodeId));
  }

  clearSelection(coreId: string, meta: CommandMeta): Promise<CommandResult> {
    return this.mutate(coreId, meta, (core) => core.clearSelection());
  }

  /** Телеметрия — отдельный агрегат (TelemetryStream), не «строчка в таблице ядра». */
  async appendTelemetry(coreId: string, meta: CommandMeta, dto: { source?: unknown; level?: unknown; code?: unknown; value?: unknown }): Promise<CommandResult> {
    return this.execute(meta, 200, async () => {
      return this.db.transaction(async () => {
        await this.loadOwnedCore(coreId, meta.actorId); // владение проверяется и здесь (S22)

        const history = await this.telemetryRepo.page(coreId, { limit: 240 });
        const stream = TelemetryStream.load(coreId, history.map(({ id: _id, ...l }) => l));
        const line = stream.append(dto); // инварианты уровня/источника/значения — в домене (S33–S35)

        await this.telemetryRepo.appendMany(coreId, [line]);
        return { body: { ok: true }, events: stream.pullDomainEvents() };
      });
    });
  }

  // ---------- общий механизм команды ----------

  private mutate(
    coreId: string, meta: CommandMeta, behavior: (core: Core) => void,
  ): Promise<CommandResult> {
    return this.execute(meta, 200, async () => {
      return this.db.transaction(async (): Promise<Executed> => {
        const core = await this.loadOwnedCore(coreId, meta.actorId);

        // конкурентность: If-Match сверяется с версией загруженного агрегата (B5)
        if (meta.ifMatch !== undefined && meta.ifMatch !== core.version) throw new VersionConflictError();

        const expectedVersion = core.version;
        behavior(core); // правило нарушено нельзя: DomainError вырывается до записи
        const events = core.pullDomainEvents();

        const saved = await this.cores.updateWithVersion(core, expectedVersion);
        if (!saved) throw new VersionConflictError('ресурс изменён параллельным запросом');

        return { body: this.project(core), events };
      });
    });
  }

  /** Идемпотентность: повтор с тем же ключом возвращает результат первого вызова (B4). */
  private async execute(meta: CommandMeta, status: number, run: () => Promise<Executed>): Promise<CommandResult> {
    if (meta.idempotencyKey) {
      const existing = await this.idempotency.reserve(meta.actorId, meta.route, meta.idempotencyKey, meta.requestHash);
      if (existing) {
        if (existing.requestHash !== meta.requestHash) {
          throw new ConflictError('этот Idempotency-Key уже использован с другим запросом');
        }
        if (existing.status === 0) throw new ConflictError('запрос с этим ключом ещё выполняется');
        return { status: existing.status, body: JSON.parse(existing.bodyJson) }; // второй эффект не создаётся
      }
    }

    let result: Executed;
    try {
      result = await run(); // транзакция внутри уже зафиксирована к этому моменту
    } catch (e) {
      // команда не дала эффекта — ключ освобождаем, повтор тем же ключом допустим
      if (meta.idempotencyKey) {
        await this.idempotency.release(meta.actorId, meta.route, meta.idempotencyKey).catch(() => undefined);
      }
      throw e;
    }

    // события — после фиксации транзакции (DOMAIN.md)
    await this.bus.publish(result.events);

    const out: CommandResult = { status, body: result.body };
    if (meta.idempotencyKey) {
      await this.idempotency.complete(meta.actorId, meta.route, meta.idempotencyKey, out.status, JSON.stringify(out.body));
    }
    return out;
  }

  /** Загрузка СВОЕГО ядра: чужое неотличимо от отсутствующего — 404 (S18). */
  private async loadOwnedCore(coreId: string, actorId: string): Promise<Core> {
    let core: Core | null;
    try {
      core = await this.cores.findById(coreId);
    } catch (e) {
      if (e instanceof DomainError) {
        // состояние в БД нарушает доменный инвариант — правило живёт в домене, обход через БД виден (D2)
        throw new ConflictError('состояние ядра нарушает доменный инвариант');
      }
      throw e;
    }
    if (!core || core.ownerId !== actorId) throw new NotFoundError();
    return core;
  }

  private project(core: Core): CoreProjection {
    const s = core.snapshot();
    return buildProjection({ ...s, nodeCount: NODES.length });
  }
}
