-- 001: схема. Правила значений (частицы 60..400 шаг 10, темп, плотность, частота) ЖИВУТ В ДОМЕНЕ,
-- поэтому CHECK-ограничений на них здесь нет намеренно: прямая правка в таблице видна при
-- загрузке агрегата и отклоняется им — это доказывает, что правило не в БД (D2).

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'admin')),
  token_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cores (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  particle_count integer NOT NULL,
  speed double precision NOT NULL,
  link_density double precision NOT NULL,
  pulse_hz double precision NOT NULL,
  accent_id text NOT NULL,
  topology_id text NOT NULL,
  active_preset_id text,
  selection jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cores_owner_idx ON cores (owner_id, created_at, id);

-- журнал телеметрии: история ограничена доменом (<=240), здесь только хранение и выборка
CREATE TABLE IF NOT EXISTS telemetry_lines (
  id bigserial PRIMARY KEY,
  core_id text NOT NULL REFERENCES cores(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  level text NOT NULL,
  source text NOT NULL,
  code text NOT NULL,
  value_number double precision NOT NULL,
  value_unit text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS telemetry_core_idx ON telemetry_lines (core_id, id);

-- ключи идемпотентности: уникальность (пользователь, маршрут, ключ), живут >=24 часа
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status integer NOT NULL DEFAULT 0,
  body_json text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, route, key)
);

-- справочники домена: заполняются сидом из domain/catalog.ts (единственный источник чисел)
CREATE TABLE IF NOT EXISTS nodes (
  id text PRIMARY KEY,
  ord integer NOT NULL,
  name text NOT NULL,
  channel text NOT NULL,
  voltage double precision NOT NULL,
  load double precision NOT NULL,
  hue integer NOT NULL
);

CREATE TABLE IF NOT EXISTS presets (
  id text PRIMARY KEY,
  ord integer NOT NULL,
  label text NOT NULL,
  accent_id text NOT NULL,
  topology_id text NOT NULL,
  speed double precision NOT NULL,
  link_density double precision NOT NULL,
  pulse_hz double precision NOT NULL,
  log_mood text NOT NULL,
  topology_alt text,
  selects jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS topologies (
  id text PRIMARY KEY,
  ord integer NOT NULL,
  label text NOT NULL,
  descr text NOT NULL,
  family text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS accents (
  id text PRIMARY KEY,
  ord integer NOT NULL,
  label text NOT NULL,
  hex text NOT NULL DEFAULT ''
);
