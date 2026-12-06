// Очередь команд сцены (RabbitMQ). Приложение — только издатель: проверил контракт →
// поставил в очередь → 202. Пишет БД исключительно воркер (src/worker.ts).
// Соединение ленивое и самовосстанавливающееся: обрыв брокера не роняет app —
// enqueue честно падает в QUEUE_UNAVAILABLE (503), а не в тихую потерю.

import amqp, { ChannelModel, Channel } from 'amqplib';
import { log } from '../../observability';
import { SceneCommandMessage } from '../../domain/command';

export const COMMAND_QUEUE = 'qnc.scene.events';
/** DI-токен порта очереди для контроллеров. */
export const QUEUE_PORT = 'QUEUE_PORT';

export interface QueuePort {
  enqueue(msg: SceneCommandMessage): Promise<void>;
  close(): Promise<void>;
}

export class QueueUnavailableError extends Error {}

export class AmqpQueue implements QueuePort {
  private conn: ChannelModel | null = null;
  private ch: Channel | null = null;
  private closing = false;

  constructor(private readonly url: string) {}

  private async channel(): Promise<Channel> {
    if (this.ch) return this.ch;
    this.conn = await amqp.connect(this.url);
    // обрыв брокера: сбрасываем кэш канала, следующее enqueue переподключится
    const markDead = (why: string): void => {
      if (!this.closing) log.warn(`очередь: ${why} — будет переподключение при следующей команде`);
      this.ch = null;
    };
    this.conn.on('close', () => markDead('соединение закрыто'));
    this.conn.on('error', (e: Error) => markDead(`ошибка соединения: ${e.message.slice(0, 120)}`));
    const ch = await this.conn.createChannel();
    await ch.assertQueue(COMMAND_QUEUE, { durable: true });
    this.ch = ch;
    return ch;
  }

  async enqueue(msg: SceneCommandMessage): Promise<void> {
    // одна повторная попытка: канал мог «протухнуть» между проверкой и отправкой
    for (let attempt = 1; ; attempt++) {
      try {
        const ch = await this.channel();
        const ok = ch.sendToQueue(COMMAND_QUEUE, Buffer.from(JSON.stringify(msg)), {
          persistent: true, contentType: 'application/json', messageId: msg.eventId, timestamp: Math.floor(Date.now() / 1000),
        });
        if (!ok) await new Promise<void>((resolve) => ch.once('drain', () => resolve())); // backpressure — не теряем
        return;
      } catch (e) {
        this.ch = null;
        if (attempt >= 2) throw new QueueUnavailableError(String((e as Error)?.message ?? e).slice(0, 160));
      }
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    try { await this.ch?.close(); } catch { /* уже закрыт */ }
    try { await this.conn?.close(); } catch { /* уже закрыт */ }
  }
}

/** Очередь не настроена (QUEUE_HOST и AMQP_URL пусты) — команды честно отклоняются (503). */
export class DisabledQueue implements QueuePort {
  async enqueue(): Promise<void> { throw new QueueUnavailableError('очередь не настроена (QUEUE_HOST и AMQP_URL пусты)'); }
  async close(): Promise<void> { /* нечего закрывать */ }
}
