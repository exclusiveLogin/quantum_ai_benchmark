/**
 * Конфигурация из окружения (S8/S30: секреты только из env, в репозитории их нет).
 * Значения по умолчанию — только для инфраструктурных dev-заглушек (doc/dev-credentials.md);
 * секрет подписи JWT обязателен и без значения приложение не стартует.
 */

export interface SeedAccount {
  email: string;
  password: string;
  role: 'user' | 'admin';
}

export interface Config {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  amqpUrl: string;
  jwtSecret: string;
  /** Access-токен живёт 15 минут (API.md, S3). */
  accessTtlSec: number;
  /** Refresh живёт 30 дней с ротацией (API.md). */
  refreshTtlDays: number;
  corsOrigins: string[];
  buildVersion: string;
  seed: SeedAccount[];
  /** Таймаут команды Redis, мс — «зависший» Redis не должен вешать запрос (F6). */
  redisTimeoutMs: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`config: не задана переменная окружения ${name} (секреты и доступы — только из env)`);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.trim() !== '' ? value : fallback;
}

/** Чтение и проверка конфига. Вызывается один раз при старте. */
export function loadConfig(): Config {
  const origins = optional('CORS_ORIGINS', 'http://localhost:8080')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  return {
    port: Number(optional('PORT', '3000')),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
    amqpUrl: required('AMQP_URL'),
    jwtSecret: required('JWT_SECRET'),
    accessTtlSec: 15 * 60,
    refreshTtlDays: 30,
    corsOrigins: origins,
    buildVersion: optional('BUILD_VERSION', '0.0.0-dev'),
    seed: ([
      {
        email: optional('SEED_OBSERVER_EMAIL', 'observer@qnc.local'),
        password: optional('SEED_OBSERVER_PASSWORD', ''),
        role: 'admin',
      },
      {
        email: optional('SEED_SECOND_EMAIL', 'second@qnc.local'),
        password: optional('SEED_SECOND_PASSWORD', ''),
        role: 'user',
      },
    ] as SeedAccount[]).filter((a) => a.password.length > 0),
    redisTimeoutMs: Number(optional('REDIS_TIMEOUT_MS', '2000')),
  };
}