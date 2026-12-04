// Ядра и команды (API.md). Каждый эндпоинт сам проверяет владельца/роль (S22): AuthGuard +
// владение внутри команд/запросов. Команды — только через CoreCommands (CQRS-путь записи).

import { Controller, Delete, Get, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { CoreCommands, CommandMeta } from '../../application/core-commands';
import { CoreQueries, readLimit } from '../../application/core-queries';
import { etagOf } from '../../application/projection';
import { AuthGuard, CommandLimitGuard, ReadLimitGuard } from '../guards';
import { commandBody, numField, parseIfMatch, requireIdempotencyKey, requestHashOf, strField } from '../dto';

@Controller('api/v1/cores')
export class CoresController {
  constructor(
    private readonly commands: CoreCommands,
    private readonly queries: CoreQueries,
  ) {}

  // ---------- чтение ----------

  @Get()
  @UseGuards(AuthGuard, ReadLimitGuard)
  async list(@Req() req: Request, @Res() res: Response,
             @Query('limit') limitRaw?: string, @Query('cursor') cursor?: string): Promise<void> {
    const page = await this.queries.listCores(req.auth!.sub, readLimit(limitRaw), cursor);
    res.json(page);
  }

  @Get(':id')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async getOne(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const projection = await this.queries.getCore(id, req.auth!.sub);
    res.setHeader('ETag', etagOf(projection.version));
    res.json(projection);
  }

  @Get(':id/telemetry')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async telemetry(@Req() req: Request, @Res() res: Response, @Param('id') id: string,
                  @Query('since') since?: string, @Query('limit') limitRaw?: string,
                  @Query('cursor') cursor?: string): Promise<void> {
    const page = await this.queries.telemetryPage(id, req.auth!.sub, readLimit(limitRaw), { sinceRaw: since, cursorRaw: cursor });
    res.json(page);
  }

  // ---------- команды (запись) ----------

  @Post()
  @UseGuards(AuthGuard, CommandLimitGuard)
  async create(@Req() req: Request, @Res() res: Response): Promise<void> {
    const b = commandBody(req);
    const name = strField(b, 'name', { max: 120 })!; // имя валидирует и домен (Core.create)
    const r = await this.commands.createCore(this.meta(req, 'POST /cores'), { name });
    this.respond(res, r);
  }

  @Post(':id/preset')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async applyPreset(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    const presetId = strField(b, 'presetId', { max: 64 })!;
    this.respond(res, await this.commands.applyPreset(id, this.meta(req, 'POST /cores/:id/preset'), { presetId }));
  }

  @Put(':id/topology')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async setTopology(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    const topologyId = strField(b, 'topologyId', { max: 64 })!;
    this.respond(res, await this.commands.setTopology(id, this.meta(req, 'PUT /cores/:id/topology'), { topologyId }));
  }

  @Put(':id/accent')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async setAccent(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    const accentId = strField(b, 'accentId', { max: 32 })!;
    this.respond(res, await this.commands.setAccent(id, this.meta(req, 'PUT /cores/:id/accent'), { accentId }));
  }

  @Put(':id/particles')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async setParticles(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    // диапазон и шаг проверяет домен (ParticleCount); граница отсекает нечисловой вход
    const particleCount = numField(b, 'particleCount', 0, Number.MAX_SAFE_INTEGER);
    this.respond(res, await this.commands.setParticles(id, this.meta(req, 'PUT /cores/:id/particles'), { particleCount }));
  }

  @Put(':id/sliders')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async setSliders(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    const dto: Record<string, unknown> = {};
    for (const field of ['speed', 'linkDensity', 'pulseHz'] as const) {
      if (b[field] !== undefined) dto[field] = b[field]; // диапазоны — домен (Speed/LinkDensity/PulseHz)
    }
    this.respond(res, await this.commands.setSliders(id, this.meta(req, 'PUT /cores/:id/sliders'), dto));
  }

  @Post(':id/selection')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async selectNode(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    const nodeId = strField(b, 'nodeId', { max: 16 })!;
    this.respond(res, await this.commands.selectNode(id, this.meta(req, 'POST /cores/:id/selection'), { nodeId }));
  }

  @Delete(':id/selection/:nodeId')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async deselectNode(@Req() req: Request, @Res() res: Response,
                     @Param('id') id: string, @Param('nodeId') nodeId: string): Promise<void> {
    this.respond(res, await this.commands.deselectNode(id, this.meta(req, 'DELETE /cores/:id/selection/:nodeId'), nodeId));
  }

  @Delete(':id/selection')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async clearSelection(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    this.respond(res, await this.commands.clearSelection(id, this.meta(req, 'DELETE /cores/:id/selection')));
  }

  @Post(':id/telemetry')
  @UseGuards(AuthGuard, CommandLimitGuard)
  async appendTelemetry(@Req() req: Request, @Res() res: Response, @Param('id') id: string): Promise<void> {
    const b = commandBody(req);
    this.respond(res, await this.commands.appendTelemetry(id, this.meta(req, 'POST /cores/:id/telemetry'), {
      source: b.source, level: b.level, code: b.code, value: b.value,
    }));
  }

  // ---------- служебное ----------

  private meta(req: Request, route: string): CommandMeta {
    return {
      actorId: req.auth!.sub,
      route,
      idempotencyKey: requireIdempotencyKey(req), // обязателен для команд (API.md)
      requestHash: requestHashOf(req),
      ifMatch: parseIfMatch(req),
    };
  }

  private respond(res: Response, r: { status: number; body: unknown }): void {
    const body = r.body as { version?: number };
    if (typeof body.version === 'number') res.setHeader('ETag', etagOf(body.version));
    res.status(r.status).json(r.body);
  }
}
