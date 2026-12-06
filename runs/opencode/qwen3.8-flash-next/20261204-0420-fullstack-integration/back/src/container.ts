// Контейнер зависимостей: инфраструктура → адаптеры → приложения. Миграции и seed выполняются
// до открытия порта (ACCEPTANCE «подготовка»: seed наполняет домен при старте, идемпотентно).

import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { AppConfig } from './infra/config/env';
import { Database } from './infra/db/database';
import { runMigrations } from './infra/db/migrator';
import { PgCoreRepository } from './infra/db/adapters/pg-core.repository';
import { PgTelemetryRepository } from './infra/db/adapters/pg-telemetry.repository';
import { PgUserRepository } from './infra/db/adapters/pg-user.repository';
import { PgIdempotencyStore } from './infra/db/adapters/pg-idempotency.store';
import { RateLimiter } from './infra/redis/rate-limiter';
import { RefreshStore } from './infra/redis/refresh-store';
import { AmqpQueue, DisabledQueue, QueuePort } from './infra/queue/amqp';
import { JwtService } from './infra/security/jwt.service';
import { BcryptHasher } from './infra/security/bcrypt-hasher';
import { CursorCodec } from './infra/security/cursor-codec';
import { EventBus, registerTelemetryProjections } from './application/event-bus';
import { CoreCommands } from './application/core-commands';
import { CoreQueries } from './application/core-queries';
import { AdminCommands } from './application/admin-commands';
import { AuthService } from './application/auth-service';
import { NODES, PRESETS, TOPOLOGIES, ACCENTS } from './domain/catalog';
import { log } from './observability';

export interface Container {
  config: AppConfig;
  db: Database;
  redis: Redis;
  jwt: JwtService;
  limiter: RateLimiter;
  coreCommands: CoreCommands;
  coreQueries: CoreQueries;
  adminCommands: AdminCommands;
  authService: AuthService;
  queue: QueuePort;
}

async function waitForDb(db: Database): Promise<void> {
  for (let attempt = 1; attempt <= 30; attempt++) {
    if (await db.ping()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('БД не отвечает');
}

/** Seed справочников из доменного каталога — единственный источник чисел (8/4/14/7). */
async function seedCatalog(db: Database): Promise<void> {
  for (const n of NODES) {
    await db.query(
      'INSERT INTO nodes (id, ord, name, channel, voltage, load, hue) VALUES ($1,$2,$3,$4,$5,$6,$7)' +
      ' ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, channel=EXCLUDED.channel,' +
      ' voltage=EXCLUDED.voltage, load=EXCLUDED.load, hue=EXCLUDED.hue',
      [n.id, n.index, n.name, n.channel, n.voltage, n.load, n.hue]);
  }
  for (const p of PRESETS) {
    await db.query(
      'INSERT INTO presets (id, ord, label, accent_id, topology_id, speed, link_density, pulse_hz, log_mood, topology_alt, selects)' +
      " VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label," +
      ' accent_id=EXCLUDED.accent_id, topology_id=EXCLUDED.topology_id, speed=EXCLUDED.speed,' +
      " link_density=EXCLUDED.link_density, pulse_hz=EXCLUDED.pulse_hz, log_mood=EXCLUDED.log_mood," +
      ' topology_alt=EXCLUDED.topology_alt, selects=EXCLUDED.selects',
      [p.id, PRESETS.indexOf(p), p.label, p.accentId, p.topologyId, p.speed, p.linkDensity, p.pulseHz, p.logMood,
        p.topologyAlt ?? null, JSON.stringify([...p.selects])]);
  }
  for (const t of TOPOLOGIES) {
    await db.query(
      'INSERT INTO topologies (id, ord, label, descr, family, params) VALUES ($1,$2,$3,$4,$5,$6::jsonb)' +
      ' ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, descr=EXCLUDED.descr, family=EXCLUDED.family,' +
      ' params=EXCLUDED.params',
      [t.id, TOPOLOGIES.indexOf(t), t.label, t.desc, t.family, JSON.stringify(t.params)]);
  }
  for (const a of ACCENTS) {
    await db.query(
      'INSERT INTO accents (id, ord, label, hex) VALUES ($1,$2,$3,$4)' +
      " ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, hex=EXCLUDED.hex",
      [a.id, ACCENTS.indexOf(a), a.label, a.hex]);
  }
}

/** Пользователи из env: вставка только если нет — повторный старт не трогает состояние (A4).
 * Два демо-аккаунта с ролью user (spec-fullstack/ACCEPTANCE.md «Стандартные креды»). */
async function seedUsers(db: Database, config: AppConfig, hasher: BcryptHasher): Promise<void> {
  for (const [email, password] of [
    [config.seedObserverEmail, config.seedObserverPassword],
    [config.seedSecondEmail, config.seedSecondPassword],
  ] as const) {
    const exists = await db.query('SELECT 1 FROM users WHERE email = $1', [email.toLowerCase()]);
    if (exists.rowCount) continue;
    await db.query(
      'INSERT INTO users (id, email, password_hash, role, token_version) VALUES ($1,$2,$3,$4,1)',
      [randomUUID(), email.toLowerCase(), await hasher.hash(password), 'user']);
    log.info('seed: пользователь создан', { email, role: 'user' }); // пароль не логируется (S26)
  }
}

export async function buildContainer(config: AppConfig): Promise<Container> {
  const db = new Database(config.databaseUrl);
  await waitForDb(db);

  await runMigrations(db, `${__dirname}/../migrations`); // dist/../migrations — как в образе
  const hasher = new BcryptHasher();
  await seedCatalog(db);
  await seedUsers(db, config, hasher);

  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: false });

  const jwt = new JwtService(config.jwtSecret, config.accessTtlSec);
  const cursor = new CursorCodec((d) => jwt.hmac(d));
  const refresh = new RefreshStore(redis);
  const limiter = new RateLimiter(redis);

  const coreRepo = new PgCoreRepository(db);
  const telemetryRepo = new PgTelemetryRepository(db);
  const userRepo = new PgUserRepository(db);
  const idempotency = new PgIdempotencyStore(db);

  const bus = new EventBus();
  registerTelemetryProjections(bus, telemetryRepo); // наблюдаемый след событий (D6)

  // Очередь сцен-команд: без QUEUE_HOST/AMQP_URL — DisabledQueue (503 на команды, не тихая потеря)
  const queue: QueuePort = config.queueUrl ? new AmqpQueue(config.queueUrl) : new DisabledQueue();

  const container: Container = {
    config, db, redis, jwt, limiter, queue,
    coreCommands: new CoreCommands(db, coreRepo, telemetryRepo, idempotency, bus),
    coreQueries: new CoreQueries(db, telemetryRepo, cursor),
    adminCommands: new AdminCommands(userRepo, bus),
    authService: new AuthService(userRepo, jwt, refresh, hasher, bus),
  };
  return container;
}
