/**
 * Аутентификация (API.md): регистрация, вход, обновление пары, выход, /auth/me.
 * Ошибки — в едином формате (фильтр); пароли и токены не логируются (S26).
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from '../../application/auth-service';
import { wiring } from '../../wiring';
import { JwtAuthGuard } from '../guards';
import { RateLimitGuard } from '../rate-limit.guard';
import { vBody, vEmail, vString } from '../validators';
import type { AuthUser } from '../guards';

interface ReqWithUser extends Request {
  user?: AuthUser;
}

@Controller('api/v1/auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  private get auth(): AuthService {
    return wiring().auth;
  }

  /** POST /auth/register — 201 { id, email, role }. Роль из тела игнорируется (S20). */
  @Post('register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const b = vBody(body);
    const email = vEmail(b.email);
    const password = vString(b.password, 'password', { min: 1, max: 256 });
    const user = await this.auth.register(email, password);
    res.status(201);
    return user;
  }

  /** POST /auth/login — 200 { user, accessToken, expiresIn, refreshToken }. */
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown) {
    const b = vBody(body);
    const email = vEmail(b.email);
    const password = vString(b.password, 'password', { min: 1, max: 256 });
    const result = await this.auth.login(email, password);
    return { user: result.user, ...result.tokens };
  }

  /** POST /auth/refresh — новая пара; старый refresh отозван (ротация, S5). */
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() body: unknown) {
    const b = vBody(body);
    const refreshToken = vString(b.refreshToken, 'refreshToken', { min: 1, max: 512 });
    const result = await this.auth.refresh(refreshToken);
    return { user: result.user, ...result.tokens };
  }

  /** POST /auth/logout — 204; refresh отозван (S6). */
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<void> {
    let refreshToken = '';
    try {
      const b = vBody(body);
      refreshToken = vString(b.refreshToken, 'refreshToken', { min: 1, max: 512 });
    } catch {
      // выход идемпотентен: даже с битым телом сессия закрывается тем, что есть
    }
    await this.auth.logout(refreshToken);
    res.status(204);
  }

  /** GET /auth/me — 200 { id, email, role }; нужен access-токен. */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: ReqWithUser) {
    const user = req.user;
    if (!user) throw new Error('guard не установил пользователя');
    return { id: user.sub, email: user.email, role: user.role };
  }
}