/**
 * Сборка зависимостей: один раз при старте (main.ts), дальше — только чтение.
 * Контроллеры и guard'ы берут сервисы отсюда: Nest-внедрение по типам-интерфейсам
 * в рантайме не разрешается (типы стираются), а явный модуль связки читается однозначно.
 */
import type { Config } from './config';
import type { MessageBus } from './application/bus';
import type { AuthService } from './application/auth-service';
import type { JwtTokenSigner } from './infrastructure/jwt';
import type { RedisRateLimiter } from './infrastructure/redis';
import type { InMemoryCache } from './infrastructure/cache';
import type { PgSessionRepository } from './infrastructure/repos.pg';

export interface AppDeps {
  config: Config;
  bus: MessageBus;
  auth: AuthService;
  signer: JwtTokenSigner;
  limiter: RedisRateLimiter;
  cache: InMemoryCache;
  sessions: PgSessionRepository;
  /** Секрет подписи курсоров пагинации (S17). */
  cursorSecret: string;
}

let deps: AppDeps | null = null;

export function initWiring(d: AppDeps): void {
  deps = d;
}

export function wiring(): AppDeps {
  if (!deps) throw new Error('wiring не инициализирован — приложение не запущено');
  return deps;
}