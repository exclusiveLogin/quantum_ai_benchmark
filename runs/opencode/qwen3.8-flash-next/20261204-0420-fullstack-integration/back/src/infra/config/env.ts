// Конфиг из окружения (S8, S30): секреты только отсюда; при старте — проверка наличия и длины.
// Значения секретов никогда не пишутся в логи.

export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  queueUrl: string; // собранный amqp:// из QUEUE_* (или AMQP_URL); пустая строка — очередь выключена (503 на команды)
  jwtSecret: string;
  accessTtlSec: number; // TTL access-токена; по умолчанию 900 (API.md), сужается для тестов
  // два демо-аккаунта с ролью user (spec-fullstack/ACCEPTANCE.md «Стандартные креды»);
  // значения — из doc/dev-credentials.md, это не секреты
  seedObserverEmail: string;
  seedObserverPassword: string;
  seedSecondEmail: string;
  seedSecondPassword: string;
  corsOrigins: readonly string[];
}

function required(name: string, min = 1): string {
  const v = process.env[name];
  if (!v || v.trim().length < min) {
    // сообщение без значения переменной (S8)
    throw new Error(`ENV: отсутствует или слишком короткая переменная ${name}`);
  }
  return v;
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ENV: PORT некорректен');
  return {
    port,
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
    // очередь (doc/dev-credentials.md): QUEUE_HOST/PORT/USER/PASSWORD -> amqp://; AMQP_URL перекрывает целиком
    queueUrl: (() => {
      const direct = process.env.AMQP_URL?.trim();
      if (direct) return direct;
      const host = process.env.QUEUE_HOST?.trim();
      if (!host) return '';
      const user = encodeURIComponent(process.env.QUEUE_USER?.trim() || 'qnc');
      const pass = encodeURIComponent(process.env.QUEUE_PASSWORD?.trim() || 'qnc_dev');
      const port = process.env.QUEUE_PORT?.trim() || '5672';
      return `amqp://${user}:${pass}@${host}:${port}`;
    })(),
    // секрет подписи — минимум 32 символа (S8)
    jwtSecret: required('JWT_SECRET', 32),
    accessTtlSec: (() => {
      const v = Number(process.env.ACCESS_TOKEN_TTL_SEC ?? '900');
      if (!Number.isInteger(v) || v < 5 || v > 3600) throw new Error('ENV: ACCESS_TOKEN_TTL_SEC вне 5..3600');
      return v;
    })(),
    seedObserverEmail: process.env.SEED_OBSERVER_EMAIL ?? 'observer@qnc.local',
    seedObserverPassword: required('SEED_OBSERVER_PASSWORD', 12),
    seedSecondEmail: process.env.SEED_SECOND_EMAIL ?? 'second@qnc.local',
    seedSecondPassword: required('SEED_SECOND_PASSWORD', 12),
    corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}
