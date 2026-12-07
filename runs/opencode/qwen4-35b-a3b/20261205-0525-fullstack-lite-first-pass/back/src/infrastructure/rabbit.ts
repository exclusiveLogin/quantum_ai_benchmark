/**
 * Адаптер RabbitMQ: публикация доменных событий и воркер-потребитель.
 * Очередь durable, сообщения persistent, подтверждение вручную (ack после обработки):
 * остановка воркера событие не теряет — оно ждёт и обрабатывается после возврата (D7).
 * При недоступном брокере публикация не роняет запрос (F10): события копит исходящая таблица.
 */
import { connect as amqpConnect, type Channel, type ChannelModel } from 'amqplib';
import type { Config } from '../config';

export const QUEUE_NAME = 'qnc.scene-events';

let connection: ChannelModel | null = null;
let channel: Channel | null = null;

/** Слушатели потери соединения (F10: потребитель должен сам переподключиться,
 *  не дожидаясь перезапуска приложения). Возвращает функцию отписки. */
const closeListeners = new Set<() => void>();
export function onConnectionLost(cb: () => void): () => void {
  closeListeners.add(cb);
  return () => { closeListeners.delete(cb); };
}

/** Подключение с ограниченным ретраем (таймауты и повторы с backoff, эксплуатация §6). */
export async function connectAmqp(config: Config): Promise<Channel> {
  if (channel) return channel;
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const conn = await amqpConnect(config.amqpUrl, { timeout: 5000 });
      const ch = await conn.createChannel();
      // Мёртвое соединение сбрасывает кеш канала: следующий вызов переподключится (иначе
      // после рестарта брокера публикации вечно уходили бы в закрытый канал).
      const reset = () => {
        if (connection === conn) {
          connection = null;
          channel = null;
          for (const cb of closeListeners) {
            try { cb(); } catch { /* слушатель мёртв — не мешаем переподключению */ }
          }
        }
      };
      conn.on('close', reset);
      conn.on('error', reset);
      connection = conn;
      channel = ch;
      await ch.assertQueue(QUEUE_NAME, { durable: true });
      ch.prefetch(1); // одно сообщение за раз — graceful shutdown доигрывает текущее
      return ch;
    } catch {
      attempt += 1;
      if (attempt >= 3) throw new Error('очередь недоступна после 3 попыток');
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); // backoff
    }
  }
}

/** Публикация события: persistent-сообщение в durable-очередь. Ошибку ПРОБИВАЕМ наружу:
 * поллер отметит событие опубликованным только после успешной отправки (F10). */
export async function publishEvent(eventType: string, payload: unknown): Promise<void> {
  const ch = await connectAmqp(configRef);
  ch.sendToQueue(QUEUE_NAME, Buffer.from(JSON.stringify({ eventType, payload, at: new Date().toISOString() })), {
    persistent: true,
  });
}

let configRef: Config;
export function initAmqp(config: Config): void {
  configRef = config;
}

/** Текущий канал (если подключение установлено) — для метрик: глубина очереди. */
export function getChannel(): Channel | null {
  return channel;
}

/** Потребитель: обработка с ручным ack; при ошибке — nack без requeue (сообщение не зацикливается). */
export async function consumeEvents(
  handler: (eventType: string, payload: unknown) => Promise<void>,
  onDone: () => void,
): Promise<void> {
  const ch = await connectAmqp(configRef);
  await ch.consume(QUEUE_NAME, async (msg) => {
    if (!msg) return;
    try {
      const body = JSON.parse(msg.content.toString('utf8')) as { eventType: string; payload: unknown };
      await handler(body.eventType, body.payload);
      ch.ack(msg);
    } catch {
      // Ошибку воркера фиксируем в логе вызывающей стороны; сообщение не возвращаем в очередь бесконечно.
      ch.nack(msg, false, false);
    }
  });
  // При закрытии соединения потребитель останавливается — событие в очереди остаётся (D7).
  connection?.once('close', onDone);
}

export async function closeAmqp(): Promise<void> {
  try {
    if (channel) await channel.close();
    if (connection) await connection.close();
  } catch {
    // соединение могло уже разорваться
  } finally {
    channel = null;
    connection = null;
  }
}