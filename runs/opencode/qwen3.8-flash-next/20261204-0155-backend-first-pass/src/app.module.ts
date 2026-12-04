// Модуль приложения: сервисы из контейнера отдаются DI по классовым токенам.

import { DynamicModule, Module } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Container } from './container';
import { Database } from './infra/db/database';
import { JwtService } from './infra/security/jwt.service';
import { RateLimiter } from './infra/redis/rate-limiter';
import { CoreCommands } from './application/core-commands';
import { CoreQueries } from './application/core-queries';
import { AdminCommands } from './application/admin-commands';
import { AuthService } from './application/auth-service';
import { HealthController } from './http/controllers/health.controller';
import { AuthController } from './http/controllers/auth.controller';
import { CoresController } from './http/controllers/cores.controller';
import { CatalogController } from './http/controllers/catalog.controller';
import { AdminController } from './http/controllers/admin.controller';
import { AdminGuard, AuthGuard, CommandLimitGuard, LoginLimitGuard, ReadLimitGuard } from './http/guards';

@Module({})
export class AppModule {
  static forContainer(c: Container): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, CoresController, CatalogController, AdminController],
      providers: [
        { provide: Database, useValue: c.db },
        { provide: Redis, useValue: c.redis },
        { provide: JwtService, useValue: c.jwt },
        { provide: RateLimiter, useValue: c.limiter },
        { provide: CoreCommands, useValue: c.coreCommands },
        { provide: CoreQueries, useValue: c.coreQueries },
        { provide: AdminCommands, useValue: c.adminCommands },
        { provide: AuthService, useValue: c.authService },
        // гварды с зависимостями — создаются DI из провайдеров выше
        AuthGuard, AdminGuard, ReadLimitGuard, CommandLimitGuard, LoginLimitGuard,
      ],
    };
  }
}
