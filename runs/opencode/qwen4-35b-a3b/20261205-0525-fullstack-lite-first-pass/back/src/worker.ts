/**
 * Воркер событий: потребляет очередь RabbitMQ и пишет строки телеметрии в БД.
 * Отдельный процесс (форкается из main.js): остановка воркера НЕ теряет события —
 * сообщения лежат в durable-очереди и обрабатываются после возврата (D7/F5).
 * При недоступном брокере — повторы с backoff; событие в очереди ждёт (F10).
 */
import { loadConfig } from './config';
import { initPool, closePool, query } from './infrastructure/pg';
import { initAmqp, connectAmqp, closeAmqp, onConnectionLost, QUEUE_NAME } from './infrastructure/rabbit';
import { TelemetryStream, type TelemetryRow } from './domain/telemetry';
import { NODE_IDS } from './domain/reference';

const config = loadConfig();

interface QueueMessage {
  eventType: string;
  payload: {
    coreId?: string;
    data?: Record<string, unknown>;
    [k: string]: unknown;
  };
}

/** Событие домена → строка телеметрии. Пользовательские/сессии — не сцена, в журнал не идут. */
function eventToTelemetry(eventType: string, payload: QueueMessage['payload']): {
  coreId: string;
  source: string;
  level: TelemetryRow['level'];
  code: string;
  value: number;
  note: string;
} | null {
  const coreId = typeof payload.coreId === 'string' ? payload.coreId : '';
  if (!coreId) return null;
  const d = payload.data ?? {};
  const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb);
  const num = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);

  switch (eventType) {
    case 'CoreCreated':
      return { coreId, source: 'CORE', level: 'BOOT', code: 'core.created', value: num(d.particleCount, 150), note: 'ядро создано' };
    case 'PresetApplied':
      return { coreId, source: 'CORE', level: 'PULSE', code: 'preset.applied', value: num(d.pulseHz, 1), note: `пресет ${str(d.presetId)}` };
    case 'TopologyChanged':
      return { coreId, source: 'CORE', level: 'INFO', code: 'topology.changed', value: 1, note: str(d.topologyId) };
    case 'AccentChanged':
      return { coreId, source: 'CORE', level: 'INFO', code: 'accent.changed', value: 1, note: str(d.accentId) };
    case 'ParticleCountChanged':
      return { coreId, source: 'CORE', level: 'INFO', code: 'particles.changed', value: num(d.particleCount), note: '' };
    case 'SliderChanged': {
      const parts = Object.keys(d).filter((k) => k !== 'version');
      return { coreId, source: 'CORE', level: 'INFO', code: 'slider.changed', value: 1, note: parts.join(',') };
    }
    case 'NodeSelected':
      return { coreId, source: str(d.nodeId, 'CORE'), level: 'INFO', code: 'node.selected', value: 1, note: '' };
    case 'NodeDeselected':
      return { coreId, source: str(d.nodeId, 'CORE'), level: 'INFO', code: 'node.deselected', value: 1, note: '' };
    case 'SelectionCleared':
      return { coreId, source: 'CORE', level: 'INFO', code: 'selection.cleared', value: 0, note: '' };
    default:
      return null;
  }
}

async function insertRow(row: {
  coreId: string;
  source: string;
  level: TelemetryRow['level'];
  code: string;
  value: number;
  note: string;
}): Promise<void> {
  await query(
    'INSERT INTO telemetry (core_id, ts, source, level, code, value, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [row.coreId, new Date(), row.source, row.level, row.code, row.value, row.note],
  );
  // История ≤ 240 строк на ядро (домен задаёт правило, БД хранит).
  await query(
    `DELETE FROM telemetry WHERE core_id = $1 AND id <= (
       SELECT id FROM telemetry WHERE core_id = $1 ORDER BY ts DESC, id DESC OFFSET 239 LIMIT 1
     )`,
    [row.coreId],
  );
}

const stream = new TelemetryStream();

async function main(): Promise<void> {
  initPool(config);
  initAmqp(config);
  console.log(JSON.stringify({ level: 'info', who: 'worker', msg: 'воркер запущен', queue: QUEUE_NAME }));

  let stopping = false;
  let busy = 0;
  let consumerDone: (() => void) | null = null;
  const donePromise = new Promise<void>((resolve) => { consumerDone = resolve; });

  process.on('SIGTERM', () => { stopping = true; });
  process.on('SIGINT', () => { stopping = true; });

  // Остановка: доиграть текущее сообщение и закрыть потребителя (F5: событие не потеряно).
  const stopWatch = setInterval(() => {
    if (stopping && busy === 0 && consumerDone) {
      clearInterval(stopWatch);
      consumerDone();
    }
  }, 100);

  let backoffMs = 500;
  // eslint-disable-next-line no-constant-condition
  while (!stopping) {
    try {
      const ch = await connectAmqp(config);
      backoffMs = 500;
      await ch.assertQueue(QUEUE_NAME, { durable: true });
      ch.prefetch(1); // одно сообщение за раз: graceful shutdown доигрывает текущее
      await ch.consume(QUEUE_NAME, async (msg) => {
        if (!msg) return;
        busy += 1;
        try {
          const body = JSON.parse(msg.content.toString('utf8')) as QueueMessage;
          const mapped = eventToTelemetry(body.eventType, body.payload ?? {});
          if (mapped) {
            // Санитизация и проверка источника — тем же доменным агрегатом (S33–S35).
            const validated = stream.append(
              { source: mapped.source, level: mapped.level, code: mapped.code, value: mapped.value, note: mapped.note },
              NODE_IDS,
            );
            await insertRow({ ...mapped, source: validated.source, level: validated.level, code: validated.code, value: validated.value, note: validated.note });
          }
          ch.ack(msg);
        } catch (e) {
          // Ошибку фиксируем; сообщение не возвращаем в очередь бесконечно (иначе зацикл).
          console.error(JSON.stringify({ level: 'error', who: 'worker', msg: 'обработка не удалась', err: e instanceof Error ? e.message : String(e) }));
          try { ch.nack(msg, false, false); } catch { /* канал уже мёртв */ }
        } finally {
          busy -= 1;
        }
      });
      console.log(JSON.stringify({ level: 'info', who: 'worker', msg: 'потребитель активен' }));
      // Ждём сигнала остановки ИЛИ потери соединения: при потере (брокер лежал —
      // F10) выходим наверх и переподключаемся, не дожидаясь перезапуска приложения.
      // События в durable-очереди при этом не теряются.
      const watch: { off: (() => void) | null } = { off: null };
      const lostPromise = new Promise<void>((resolve) => { watch.off = onConnectionLost(resolve); });
      await Promise.race([donePromise, lostPromise]);
      watch.off?.();
      if (stopping) break; // штатная остановка — выходим из цикла
      // Соединение умерло: закрываем мёртвый канал и повторяем попытку (backoff ниже).
      try { await ch.cancel(QUEUE_NAME); } catch { /* канал уже мёртв */ }
      try { await closeAmqp(); } catch { /* соединение уже разорвано */ }
    } catch (e) {
      if (stopping) break;
      console.error(JSON.stringify({ level: 'warn', who: 'worker', msg: 'брокер недоступен, повтор', err: e instanceof Error ? e.message : String(e), retryInMs: backoffMs }));
      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 10_000);
    }
  }

  clearInterval(stopWatch);
  await closeAmqp();
  await closePool();
  console.log(JSON.stringify({ level: 'info', who: 'worker', msg: 'воркер остановлен' }));
  process.exit(0);
}

main().catch((e) => {
  console.error(JSON.stringify({ level: 'error', who: 'worker', msg: 'фатальная ошибка', err: e instanceof Error ? e.message : String(e) }));
  process.exit(1);
});