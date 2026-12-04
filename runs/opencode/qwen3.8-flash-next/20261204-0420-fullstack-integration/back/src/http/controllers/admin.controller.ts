// Админ-контур (API.md «Администратор»): только роль admin; смена роли — отдельная команда.

import { Controller, Get, Param, Patch, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { CoreQueries, readLimit } from '../../application/core-queries';
import { AdminCommands } from '../../application/admin-commands';
import { ForbiddenError } from '../../application/errors';
import { AuthGuard, CommandLimitGuard, ReadLimitGuard } from '../guards';
import { commandBody, strField } from '../dto';

@Controller('api/v1/admin')
export class AdminController {
  constructor(
    private readonly queries: CoreQueries,
    private readonly commands: AdminCommands,
  ) {}

  @Get('users')
  @UseGuards(AuthGuard, ReadLimitGuard) // роль проверяется на каждой операции (S22)
  async users(@Req() req: Request, @Res() res: Response,
              @Query('limit') limitRaw?: string, @Query('cursor') cursor?: string): Promise<void> {
    this.assertAdmin(req);
    const page = await this.queries.usersPage(readLimit(limitRaw), cursor);
    res.json(page);
  }

  @Patch('users/:id/role')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async changeRole(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    this.assertAdmin(req);
    const b = commandBody(req);
    const role = strField(b, 'role', { max: 16 })!; // значение валидирует домен (Role)
    res.json(await this.commands.changeUserRole(req.auth!.sub, id, role));
  }

  private assertAdmin(req: Request): void {
    if (req.auth?.role !== 'admin') throw new ForbiddenError('/admin доступен только роли admin'); // S22 — каждый эндпоинт проверяет сам
  }
}
