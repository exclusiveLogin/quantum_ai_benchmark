// Аутентификация (API.md «Аутентификация»). Роль в теле регистрации не читается (S20):
// DTO берёт только email/пароль. Неверный вход отвечает одинаково для обоих случаев.

import { Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthService, PrincipalView, TokenPair } from '../../application/auth-service';
import { AuthGuard, LoginLimitGuard, ReadLimitGuard } from '../guards';
import { commandBody } from '../dto';

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(201)
  register(@Req() req: Request): Promise<PrincipalView> {
    const b = commandBody(req); // скан $-операторов; role/ownerId/version не читаются (S21)
    return this.auth.register(b.email, b.password);
  }

  @Post('login')
  @UseGuards(LoginLimitGuard) // 10 попыток в минуту на IP+email (S29)
  @HttpCode(200)
  login(@Req() req: Request): Promise<TokenPair> {
    const b = commandBody(req);
    return this.auth.login(b.email, b.password);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Req() req: Request): Promise<TokenPair> {
    const b = commandBody(req);
    return this.auth.refresh(b.refreshToken);
  }

  /** Выход: отзывает refresh и банит выданный access до конца его жизни (S6). */
  @Post('logout')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async logout(@Req() req: Request): Promise<void> {
    const b = commandBody(req);
    const auth = req.auth!;
    await this.auth.logout(b.refreshToken, {
      jti: auth.jti,
      ttlSec: Math.max(1, auth.exp - Math.floor(Date.now() / 1000)),
    });
  }

  @Get('me')
  @UseGuards(AuthGuard, ReadLimitGuard)
  me(@Req() req: Request): Promise<PrincipalView> {
    return this.auth.principal(req.auth!.sub);
  }
}
