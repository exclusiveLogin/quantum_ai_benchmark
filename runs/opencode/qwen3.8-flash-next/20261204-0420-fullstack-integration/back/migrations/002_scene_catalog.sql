-- Каталог сцены (spec-fullstack B): узлы, пресеты, топологии, акценты живут в БД.
-- Правка строки здесь обязана быть видна во фронтенде после перезагрузки — сидируем из
-- канонических JSON демо-прогона (back/seed/*.json), чтобы источник был один.

CREATE TABLE IF NOT EXISTS accents (
  id      TEXT PRIMARY KEY,
  ord     INT  NOT NULL UNIQUE,
  label   TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 64),
  hex     TEXT NOT NULL CHECK (hex ~ '^#[0-9a-fA-F]{6}$')
);

CREATE TABLE IF NOT EXISTS topologies (
  id      TEXT PRIMARY KEY,
  ord     INT  NOT NULL UNIQUE,
  label   TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 64),
  descr   TEXT NOT NULL CHECK (length(descr) BETWEEN 1 AND 200),
  family  TEXT NOT NULL CHECK (family IN ('ring','helix','grid','sphere')),
  params  JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS nodes (
  id       TEXT PRIMARY KEY,
  ord      INT  NOT NULL UNIQUE CHECK (ord BETWEEN 0 AND 7),
  name     TEXT NOT NULL CHECK (length(name) = 2 AND name ~ '^N[1-8]$'),
  channel  TEXT NOT NULL CHECK (channel IN ('alpha','beta')),
  voltage  NUMERIC(4,2) NOT NULL CHECK (voltage BETWEEN 0.50 AND 3.00),
  load     INT NOT NULL CHECK (load BETWEEN 10 AND 98),
  hue      INT NOT NULL CHECK (hue BETWEEN 0 AND 360)
);

CREATE TABLE IF NOT EXISTS presets (
  id           TEXT PRIMARY KEY,
  ord          INT  NOT NULL UNIQUE,
  label        TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 64),
  accent_id    TEXT NOT NULL REFERENCES accents(id),
  topology_id  TEXT NOT NULL REFERENCES topologies(id),
  topology_alt TEXT REFERENCES topologies(id),
  speed        NUMERIC(3,2) NOT NULL CHECK (speed BETWEEN 0.25 AND 2.00),
  link_density NUMERIC(3,2) NOT NULL CHECK (link_density BETWEEN 0.10 AND 1.00),
  pulse_hz     NUMERIC(4,2) NOT NULL CHECK (pulse_hz BETWEEN 0.20 AND 4.00),
  log_mood     TEXT NOT NULL CHECK (log_mood IN ('info','warn','error')),
  selects      JSONB NOT NULL DEFAULT '[]'::jsonb
);
