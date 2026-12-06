-- Журнал команд сцены: пишет только воркер-потребитель очереди (app в таблицу не пишет).
-- event_id уникален — повторная доставка того же сообщения не создаёт вторую запись.

CREATE TABLE IF NOT EXISTS scene_events (
  seq          bigserial PRIMARY KEY,
  event_id     uuid NOT NULL UNIQUE,
  type         text NOT NULL CHECK (type IN ('preset','topology','density','node','zone')),
  user_id      uuid NULL,
  payload      jsonb NOT NULL,
  occurred_at  timestamptz NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS scene_events_seq_desc ON scene_events (seq DESC);
