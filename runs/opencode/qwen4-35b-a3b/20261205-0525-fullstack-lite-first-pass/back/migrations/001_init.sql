-- 001: начальная схема. Идемпотентна: повторный накат не падает и не дублирует данные (F2).
-- Доменные правила здесь НЕ закодированы (ни CHECK на particle_count и т.п.):
-- инварианты живут в агрегатах (DOMAIN.md), а правка значения напрямую в БД обязана
-- обнаруживаться доменом при загрузке агрегата (проба D2).

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_family_idx ON sessions (family_id);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS cores (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  particle_count integer NOT NULL,
  speed numeric NOT NULL,
  link_density numeric NOT NULL,
  pulse_hz numeric NOT NULL,
  accent_id text NOT NULL,
  topology_id text NOT NULL,
  active_preset_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cores_owner_idx ON cores (owner_id);

CREATE TABLE IF NOT EXISTS core_selection (
  core_id uuid NOT NULL REFERENCES cores(id) ON DELETE CASCADE,
  node_id text NOT NULL,
  PRIMARY KEY (core_id, node_id)
);

CREATE TABLE IF NOT EXISTS telemetry (
  id bigserial PRIMARY KEY,
  core_id uuid NOT NULL REFERENCES cores(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  source text NOT NULL,
  level text NOT NULL,
  code text NOT NULL,
  value numeric NOT NULL,
  note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS telemetry_core_ts_idx ON telemetry (core_id, ts, id);

-- Идемпотентность команд: ключ уникален в пределах пользователя и маршрута, живёт 24 ч.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id uuid NOT NULL,
  route text NOT NULL,
  key text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, route, key)
);

-- Исходящая таблица событий (F10: брокер может лежать — событие не теряется).
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

-- Справочные данные домена (seed из domain/reference.ts).
CREATE TABLE IF NOT EXISTS nodes (
  id text PRIMARY KEY,
  name text NOT NULL,
  channel text NOT NULL,
  voltage numeric NOT NULL,
  load numeric NOT NULL,
  sort_order integer NOT NULL
);

CREATE TABLE IF NOT EXISTS presets (
  id text PRIMARY KEY,
  label text NOT NULL,
  accent text NOT NULL,
  topology text NOT NULL,
  topology_alt text,
  speed numeric NOT NULL,
  link_density numeric NOT NULL,
  pulse_hz numeric NOT NULL,
  log_mood text NOT NULL,
  sort_order integer NOT NULL
);

CREATE TABLE IF NOT EXISTS topologies (
  id text PRIMARY KEY,
  label text NOT NULL,
  family text NOT NULL,
  tilt_x numeric NOT NULL,
  tilt_y numeric NOT NULL,
  sort_order integer NOT NULL
);

CREATE TABLE IF NOT EXISTS accents (
  id text PRIMARY KEY,
  label text NOT NULL,
  hex text NOT NULL,
  sort_order integer NOT NULL
);