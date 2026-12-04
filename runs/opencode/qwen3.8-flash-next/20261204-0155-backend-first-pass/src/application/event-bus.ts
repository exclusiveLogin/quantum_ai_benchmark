// Шина доменных событий: публикация ПОСЛЕ фиксации транзакции (DOMAIN.md).
// Минимум одно событие имеет обработчика с наблюдаемым следом — PresetApplied и
// ParticleCountChanged пишут строку телеметрии (D6).

import { DomainEvent } from '../domain/shared';
import { ParticleCountChanged, PresetApplied, TopologyChanged } from '../domain/events';
import { TelemetryRepository } from '../domain/ports';
import { TelemetryStream } from '../domain/telemetry/telemetry-stream';
import { log } from '../observability';

export type EventHandler = (event: DomainEvent) => Promise<void>;

export class EventBus {
  private handlers: Map<string, EventHandler[]> = new Map();

  on(type: string, handler: EventHandler): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  async publish(events: readonly DomainEvent[]): Promise<void> {
    for (const e of events) {
      const list = this.handlers.get(e.type) ?? [];
      for (const h of list) {
        try { await h(e); } catch (err) {
          // след наблюдения не должен ронять уже зафиксированную команду — пишем в лог
          log.error('обработчик события упал', { event: e.type, reason: (err as Error).message });
        }
      }
    }
  }
}

/** Обработчики с наблюдаемым следом: событие ядра → строка телеметрии. */
export function registerTelemetryProjections(bus: EventBus, telemetry: TelemetryRepository): void {
  const write = async (coreId: string, level: 'INFO' | 'PULSE' | 'WARN', code: string, value: string) => {
    const stream = TelemetryStream.empty(coreId); // след пишется напрямую; история урезается репозиторием
    const line = stream.append({ source: 'CORE', level, code, value });
    await telemetry.appendMany(coreId, [line]);
  };

  bus.on('PresetApplied', async (e) => {
    const ev = e as PresetApplied;
    await write(ev.aggregateId, 'INFO', `PRESET_${ev.presetId.toUpperCase().replace(/-/g, '_')}`, '1 шт');
  });
  bus.on('ParticleCountChanged', async (e) => {
    const ev = e as ParticleCountChanged;
    await write(ev.aggregateId, 'PULSE', 'PARTICLES_SET', `${ev.particleCount} шт`);
  });
  bus.on('TopologyChanged', async (e) => {
    const ev = e as TopologyChanged;
    await write(ev.aggregateId, 'INFO', `TOPOLOGY_${ev.topologyId.toUpperCase().replace(/-/g, '_')}`, '1 шт');
  });
}
