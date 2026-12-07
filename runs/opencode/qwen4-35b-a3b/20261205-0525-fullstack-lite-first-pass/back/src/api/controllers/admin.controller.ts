/**
 * Администратор (API.md): список пользователей с курсорной пагинацией, смена роли.
 * Доступ — только роль admin (S19/S20): из-под user — 403 FORBIDDEN.
 */
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { DomainError } from '../../domain/errors';
import { Role } from '../../domain/value-objects';
import { JwtAuthGuard, AdminGuard } from '../guards';
import { RateLimitGuard } from '../rate-limit.guard';
import { vBody, vString, vUuid } from '../validators';
import { decodeCursor, encodeCursor } from '../cursor';
import { wiring } from '../../wiring';
import { query } from '../../infrastructure/pg';
import type { AuthUser } from '../guards';

interface ReqWithUser extends Request {
  user?: AuthUser;
}

@Controller('api/v1/admin')
@UseGuards(JwtAuthGuard, AdminGuard, RateLimitGuard)
export class AdminController {
  private get cursorSecret(): string {
    return wiring().cursorSecret;
  }

  /** GET /admin/users?cursor=&limit= — список пользователей, limit по умолчанию 20, максимум 100. */
  @Get('users')
  async listUsers(@Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    let lim = 20;
    if (limit !== undefined && limit !== '') {
      lim = Number(limit);
      if (!Number.isInteger(lim) || lim < 1 || lim > 100) {
        throw new DomainError('VALIDATION_FAILED', 'limit — целое 1..100', [{ field: 'limit', rule: '1..100' }]);
      }
    }
    // Курсор подписан: чужая или подделанная строка — 400, а не произвольная точка отсчёта (C5).
    let after: { createdAt: string; id: string } | null = null;
    if (cursor !== undefined && cursor !== '') {
      if (typeof cursor !== 'string') throw new DomainError('VALIDATION_FAILED', 'курсор — строка', [{ field: 'cursor', rule: 'строка' }]);
      const parsed = decodeCursor(cursor, this.cursorSecret);
      if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') {
        throw new DomainError('VALIDATION_FAILED', 'курсор повреждён', [{ field: 'cursor', rule: 'содержимое курсора' }]);
      }
      after = { createdAt: parsed.createdAt, id: parsed.id };
    }
    const params: unknown[] = [lim + 1];
    let where = '';
    if (after) {
      where = 'WHERE (created_at, id) > ($2::timestamptz, $3::uuid)';
      params.push(after.createdAt, after.id);
    }
    const recs = await query<Record<string, unknown>>(
      `SELECT id, email, role, created_at FROM users ${where} ORDER BY created_at, id LIMIT $1`,
      params,
    );
    const hasMore = recs.length > lim;
    const items = recs.slice(0, lim).map((r) => ({
      id: String(r.id),
      email: String(r.email),
      role: String(r.role),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
    const last = items[items.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({ createdAt: last.createdAt, id: last.id }, this.cursorSecret)
      : null;
    return { items, nextCursor };
  }

  /** PATCH /admin/users/:id/role — смена роли; отдельная команда (S19). */
  @Patch('users/:id/role')
  async changeRole(@Req() req: ReqWithUser, @Param('id') id: string, @Body() body: unknown) {
    vUuid(id, 'id');
    const b = vBody(body);
    const role = Role.of(vString(b.role, 'role', { max: 16 })).value;
    const res = await query(
      'UPDATE users SET role = $1 WHERE id = $2 RETURNING id, email, role',
      [role, id],
    );
    if (res.length === 0) throw new DomainError('NOT_FOUND', 'пользователь не найден');
    return { id: String(res[0].id), email: String(res[0].email), role: String(res[0].role) };
  }
}