// Воркер сцен-команд: единственный писатель таблицы scene_events.
// Запуск отдельным процессом (`npm run start:worker`, в compose — сервис worker).
// Идемпотентность: ON CONFLICT (event_id) DO NOTHING — повторная доставка не удваивает запись.
// Ошибка БД → nack с возвратом в очередь (сообщение не теряется); мусорный payload → отклоняем без возврата.

import { Database } from './infra/db/database';
import { COMMAND_QUEUE } from './infra/queue/amqp';
import { SceneCommandMessage } from './domain/command';
import { log } from './observability';

const DATABASE_URL = process.env.DATABASE_URL ?? '';
// очередь — канон doc/dev-credentials.md: QUEUE_HOST/PORT/USER/PASSWORD; AMQP_URL перекрывает целиком
const QUEUE_URL = (() => {
  const direct = process.env.AMQP_URL?.trim();
  if (direct) return direct;
  const host = process.env.QUEUE_HOST?.trim() || 'localhost';
  const user = encodeURIComponent(process.env.QUEUE_USER?.trim() || 'qnc');
  const pass = encodeURIComponent(process.env.QUEUE_PASSWORD?.trim() || 'qnc_dev');
  const port = process.env.QUEUE_PORT?.trim() || '5672';
  return `amqp://${user}:${pass}@${host}:${port}`;
})();

if (!DATABASE_URL) { console.error('worker: не задан DATABASE_URL'); process.exit(1); }

async function connectAmqp(url: string) {
  const amqplib = await import('amqplib');
  for (let attempt = 1; ; attempt++) {
    try { return await amqplib.connect(url); } catch (e) {
      if (attempt >= 60) throw e; // минута — и уходим, оркестратор перезапустит
      log.warn('worker: брокер недоступен, повтор через 2 с', { attempt });
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main(): Promise<void> {
  const db = new Database(DATABASE_URL);
  for (let attempt = 1; ; attempt++) {
    if (await db.ping()) break;
    if (attempt >= 60) throw new Error('БД не отвечает');
    await new Promise((r) => setTimeout(r, 2000));
  }

  const conn = await connectAmqp(QUEUE_URL);
  const ch = await conn.createChannel();
  await ch.assertQueue(COMMAND_QUEUE, { durable: true });
  ch.prefetch(16);

  let processed = 0;
  await ch.consume(COMMAND_QUEUE, async (msg) => {
    if (!msg) return;
    try {
      const m = JSON.parse(msg.content.toString()) as SceneCommandMessage;
      await db.query(
        `INSERT INTO scene_events (event_id, type, user_id, payload, occurred_at)
         VALUES ($1,$2,$3,$4::jsonb,$5) ON CONFLICT (event_id) DO NOTHING`,
        [m.eventId, m.type, m.userId ?? null, JSON.stringify(m.payload), m.occurredAt]);
      processed += 1;
      ch.ack(msg);
      if (processed % 20 === 0) log.info('worker: обработано команд', { processed });
    } catch (e) {
      const malformed = e instanceof SyntaxError; // не JSON — повтор не поможет
      log.error('worker: ошибка обработки', { reason: String((e as Error)?.message ?? e).slice(0, 160), malformed });
      ch.nack(msg, false, !malformed); // мусор — вон; сбой БД — обратно в очередь
    }
  });

  log.info('worker: слушаю очередь', { queue: COMMAND_QUEUE });

  const shutdown = (signal: string): void => {
    log.info('worker: остановка по сигналу', { signal });
    void Promise.allSettled([ch.cancel(COMMAND_QUEUE).catch(() => undefined), ch.close().catch(() => undefined), conn.close().catch(() => undefined), db.close()])
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e: unknown) => {
  log.error('worker: фатальная ошибка', { reason: String((e as Error)?.message ?? e).slice(0, 200) });
  process.exit(1);
});
