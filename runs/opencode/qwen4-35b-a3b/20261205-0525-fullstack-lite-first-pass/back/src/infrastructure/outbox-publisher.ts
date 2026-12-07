/**
 * Поллер исходящей таблицы: забирает непублицованные события и отправляет их в очередь.
 * Брокер может лежать — события ждут в outbox и уходят после его подъёма (F10).
 * Пользовательский запрос при этом не падает и не ждёт: публикация вне пути запроса.
 */
import type { OutboxRepository } from '../domain/ports';
import type { EventPublisherPort } from '../domain/ports';

const POLL_INTERVAL_MS = 500;
const BATCH = 50;

export class OutboxPublisher {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly publisher: EventPublisherPort,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, POLL_INTERVAL_MS);
  }

  /** Один проход: взять пачку, каждое событие — опубликовать и отметить individually.
   * Ошибка на событии — проход прерывается: неотмеченные события уйдут в следующий такт (F10). */
  async flush(): Promise<number> {
    if (this.running) return 0; // предыдущий проход ещё идёт — не задвигаем
    this.running = true;
    let sent = 0;
    try {
      const rows = await this.outbox.takeUnpublished(BATCH);
      for (const row of rows) {
        try {
          await this.publisher.publish(row.eventType, row.payload);
          await this.outbox.markPublished([row.id]);
          sent += 1;
        } catch {
          // Брокер/БД недоступны — событие остаётся непубликованным; повторим в следующий такт.
          break;
        }
      }
    } catch {
      // пачку не удалось взять — попробуем в следующий такт; событие не потеряно.
    } finally {
      this.running = false;
    }
    return sent;
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // Доигрываем остаток, чтобы событие не осталось неопубликованным (graceful shutdown).
    await this.flush();
  }
}