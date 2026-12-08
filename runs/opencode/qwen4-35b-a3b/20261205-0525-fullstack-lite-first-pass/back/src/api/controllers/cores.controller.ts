/**
 * Ядра и команды записи (API.md): создание, чтение проекции, команды с Idempotency-Key
 * и If-Match, выбор узлов, телеметрия. Владение проверяется: чужое ядро — 404 (S18).
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DomainError } from '../../domain/errors';
import { MessageBus } from '../../application/bus';
import { wiring } from '../../wiring';
import { JwtAuthGuard } from '../guards';
import { RateLimitGuard } from '../rate-limit.guard';
import {
  vBody,
  vIdempotencyKey,
  vIfMatch,
  vString,
  vUuid,
} from '../validators';
import type { AuthUser } from '../guards';
import type { CommandContext, CommandResult } from '../../application/commands';

interface ReqWithUser extends Request {
  user?: AuthUser;
}

function userOf(req: ReqWithUser): AuthUser {
  if (!req.user) throw new DomainError('UNAUTHENTICATED', 'нужен access-токен');
  return req.user;
}

@Controller('api/v1/cores')
@UseGuards(JwtAuthGuard, RateLimitGuard)
export class CoresController {
  private get bus(): MessageBus {
    return wiring().bus;
  }

  /** POST /cores — 201 создать ядро; тело { name }. */
  @Post()
  async create(
    @Req() req: ReqWithUser,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = userOf(req);
    const b = vBody(body);
    const name = vString(b.name, 'name', { min: 1, max: 120 });
    const ctx: CommandContext = {
      userId: user.sub,
      ifMatch: null,
      idempotencyKey: vIdempotencyKey(idemKey),
      route: 'POST /cores',
    };
    const result = await this.bus.execute<CommandResult>({
      kind: 'CreateCore',
      name,
      ctx,
    } as never);
    res.status(result.status);
    return result.body;
  }

  /** GET /cores — 200 список СВОИХ ядер. */
  @Get()
  async list(@Req() req: ReqWithUser) {
    const user = userOf(req);
    return this.bus.ask({ kind: 'ListMyCores', userId: user.sub });
  }

  /** GET /cores/:id — 200 проекция состояния; чужое — 404. */
  @Get(':id')
  async getOne(@Req() req: ReqWithUser, @Param('id') id: string) {
    const user = userOf(req);
    vUuid(id, 'id');
    return this.bus.ask({ kind: 'GetCoreProjection', coreId: id, userId: user.sub });
  }

  /** POST /cores/:id/preset — применить пресет; выбор узлов НЕ меняется. */
  @Post(':id/preset')
  @HttpCode(200)
  async applyPreset(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    const user = userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    return this.command(req, id, 'ApplyPreset', {
      presetId: vString(b.presetId, 'presetId', { max: 64 }),
      idemKey,
      ifMatch,
    });
  }

  /** PUT /cores/:id/topology — одна из 14. */
  @Put(':id/topology')
  async setTopology(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    return this.command(req, id, 'SetTopology', {
      topologyId: vString(b.topologyId, 'topologyId', { max: 64 }),
      idemKey,
      ifMatch,
    });
  }

  /** PUT /cores/:id/accent — один из 7; auto — за пресетом. */
  @Put(':id/accent')
  async setAccent(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    return this.command(req, id, 'SetAccent', {
      accentId: vString(b.accentId, 'accentId', { max: 64 }),
      idemKey,
      ifMatch,
    });
  }

  /** PUT /cores/:id/particles — 60…400, шаг 10 (правило — в домене). */
  @Put(':id/particles')
  async setParticles(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    return this.command(req, id, 'SetParticleCount', {
      particleCount: b.particleCount,
      idemKey,
      ifMatch,
    });
  }

  /** PUT /cores/:id/sliders — диапазоны из DOMAIN.md. */
  @Put(':id/sliders')
  async setSliders(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    const sliders: { speed?: unknown; linkDensity?: unknown; pulseHz?: unknown } = {};
    if (b.speed !== undefined) sliders.speed = b.speed;
    if (b.linkDensity !== undefined) sliders.linkDensity = b.linkDensity;
    if (b.pulseHz !== undefined) sliders.pulseHz = b.pulseHz;
    return this.command(req, id, 'SetSliders', { sliders, idemKey, ifMatch });
  }

  /** POST /cores/:id/selection — добавить узел; повтор идемпотентен. */
  @Post(':id/selection')
  @HttpCode(200)
  async selectNode(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    return this.command(req, id, 'SelectNode', {
      nodeId: vString(b.nodeId, 'nodeId', { max: 16 }),
      idemKey,
      ifMatch,
    });
  }

  /** DELETE /cores/:id/selection/:nodeId — снять узел. */
  @Delete(':id/selection/:nodeId')
  async deselectNode(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Param('nodeId') nodeId: string,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    return this.command(req, id, 'DeselectNode', { nodeId, idemKey, ifMatch });
  }

  /** DELETE /cores/:id/selection — снять все. */
  @Delete(':id/selection')
  async clearSelection(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Headers('idempotency-key') idemKey: string,
    @Headers('if-match') ifMatch: string,
  ) {
    userOf(req);
    vUuid(id, 'id');
    return this.command(req, id, 'ClearSelection', { idemKey, ifMatch });
  }

  /** POST /cores/:id/telemetry — добавить строку; история ≤ 240 (S33–S35). */
  @Post(':id/telemetry')
  @HttpCode(200)
  async appendTelemetry(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idemKey: string,
  ) {
    const user = userOf(req);
    vUuid(id, 'id');
    const b = vBody(body);
    const result = await this.bus.execute<CommandResult>({
      kind: 'AppendTelemetry',
      coreId: id,
      input: {
        source: b.source,
        level: b.level,
        code: b.code,
        value: b.value,
        note: b.note,
      },
      ctx: {
        userId: user.sub,
        ifMatch: null,
        idempotencyKey: vIdempotencyKey(idemKey),
        route: `POST /cores/${id}/telemetry`,
      },
    } as never);
    return { ok: true, version: result.body.version };
  }

  /** GET /cores/:id/telemetry — проекция лога, курсорная пагинация. */
  @Get(':id/telemetry')
  async telemetryPage(
    @Req() req: ReqWithUser,
    @Param('id') id: string,
    @Query('since') since?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    const user = userOf(req);
    vUuid(id, 'id');
    let limitNum: unknown;
    if (limit !== undefined && limit !== '') {
      limitNum = Number(limit);
      if (!Number.isInteger(limitNum)) {
        throw new DomainError('VALIDATION_FAILED', 'limit — целое число', [{ field: 'limit', rule: '1..100' }]);
      }
    }
    return this.bus.ask({
      kind: 'TelemetryPage',
      coreId: id,
      userId: user.sub,
      since,
      limit: limitNum,
      cursor: cursor === '' ? undefined : cursor,
    });
  }

  /** Общая обвязка команды: контекст + вызов шины + статус. */
  private async command(
    req: ReqWithUser,
    coreId: string,
    kind: string,
    args: { idemKey: string; ifMatch: string; [k: string]: unknown },
  ) {
    const user = userOf(req);
    const { idemKey, ifMatch, ...rest } = args;
    const result = await this.bus.execute<CommandResult>({
      kind,
      coreId,
      ...rest,
      ctx: {
        userId: user.sub,
        ifMatch: vIfMatch(ifMatch),
        idempotencyKey: vIdempotencyKey(idemKey),
        route: `${kind} ${coreId}`,
      },
    } as never);
    return result.body;
  }
}