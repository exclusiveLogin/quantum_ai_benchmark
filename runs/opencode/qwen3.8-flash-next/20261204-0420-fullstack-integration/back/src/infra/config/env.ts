// Конфиг из окружения (S8, S30): секреты только отсюда; при старте — проверка наличия и длины.
// Значения секретов никогда не пишутся в логи.

export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  accessTtlSec: number; // TTL access-токена; по умолчанию 900 (API.md), сужается для тестов
  seedAdminEmail: string;
  seedAdminPassword: string;
  seedUserEmail: string;
  seedUserPassword: string;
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
    // секрет подписи — минимум 32 символа (S8)
    jwtSecret: required('JWT_SECRET', 32),
    accessTtlSec: (() => {
      const v = Number(process.env.ACCESS_TOKEN_TTL_SEC ?? '900');
      if (!Number.isInteger(v) || v < 5 || v > 3600) throw new Error('ENV: ACCESS_TOKEN_TTL_SEC вне 5..3600');
      return v;
    })(),
    seedAdminEmail: process.env.SEED_ADMIN_EMAIL ?? 'admin@qnc.local',
    seedAdminPassword: required('SEED_ADMIN_PASSWORD', 12),
    seedUserEmail: process.env.SEED_USER_EMAIL ?? 'user@qnc.local',
    seedUserPassword: required('SEED_USER_PASSWORD', 12),
    corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}
