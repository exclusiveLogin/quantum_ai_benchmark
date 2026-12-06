// Стык фронта и сервиса (spec-fullstack B): сцена целиком одним запросом.
// Узлы/пресеты/топологии/акценты — из посеянных таблиц; конфигурация ядра/каналов/лога — доменные
// константы. Формы ответов совпадают с типами фронта (B4: одно понятие — одна форма).
//
// spec-lite: GET /scene — ПУБЛИЧНЫЙ read-only (гость видит сцену; лимит по IP остаётся).
// POST /scene/commands — только авторизованный: контракт → очередь RabbitMQ → 202; пишет воркер.

import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { CoreQueries } from '../../application/core-queries';
import { SCENE_CHANNELS, SCENE_CORE, SCENE_LOGS } from '../../domain/scene-config';
import { buildCommandMessage } from '../../domain/command';
import { QUEUE_PORT, QueuePort } from '../../infra/queue/amqp';
import { AuthGuard, CommandLimitGuard, ReadLimitGuard } from '../guards';

interface NodeRow { id: string; ord: number; name: string; channel: string; voltage: number; load: number; hue: number }
interface PresetRow {
  id: string; ord: number; label: string; accent_id: string; topology_id: string;
  speed: number; link_density: number; pulse_hz: number; log_mood: string;
  topology_alt: string | null; selects: unknown;
}
interface TopologyRow { id: string; ord: number; label: string; descr: string; family: string; params: Record<string, unknown> }
interface AccentRow { id: string; ord: number; label: string; hex: string }

@Controller('api/v1')
export class SceneController {
  constructor(
    private readonly queries: CoreQueries,
    @Inject(QUEUE_PORT) private readonly queue: QueuePort,
  ) {}

  // Публичный read-only (spec-lite): гость видит ту же сцену; лимит частоты — по IP (anon).
  @Get('scene')
  @UseGuards(ReadLimitGuard)
  async scene(@Res() res: Response): Promise<void> {
    const [nodes, presets, topologies, accents] = await Promise.all([
      this.queries.catalog<NodeRow>('nodes'),
      this.queries.catalog<PresetRow>('presets'),
      this.queries.catalog<TopologyRow>('topologies'),
      this.queries.catalog<AccentRow>('accents'),
    ]);

    const hexById = new Map(accents.map((a) => [a.id, a.hex]));

    res.json({
      core: SCENE_CORE,
      channels: SCENE_CHANNELS,
      logs: SCENE_LOGS,
      nodes: nodes.map((r) => ({
        index: r.ord, id: r.id, name: r.name, channel: r.channel,
        voltage: Number(r.voltage), load: Number(r.load), hue: Number(r.hue),
      })),
      presets: presets.map((r) => ({
        id: r.id, label: r.label,
        accent: hexById.get(r.accent_id) ?? '#00f0ff',
        topology: r.topology_id,
        ...(r.topology_alt ? { topologyAlt: r.topology_alt } : {}),
        speed: Number(r.speed), linkDensity: Number(r.link_density), pulseHz: Number(r.pulse_hz),
        logMood: r.log_mood,
        selects: Array.isArray(r.selects) ? r.selects : [],
      })),
      topologies: {
        base: 'sphere',
        items: topologies.map((r) => ({
          id: r.id, label: r.label, desc: r.descr, family: r.family, ...(r.params ?? {}),
        })),
      },
      accents: accents.map((r) => ({ id: r.id, label: r.label, hex: r.hex })),
    });
  }

  /**
   * Команда сцены (spec-lite): авторизованный → контракт → очередь → 202.
   * Ничего не пишет в БД сама — единственный писатель scene_events воркер.
   */
  @Post('scene/commands')
  @HttpCode(202) // контракт: принято в очередь, пишет воркер (не Nest-дефолт 201)
  @UseGuards(AuthGuard, CommandLimitGuard)
  async command(@Req() req: Request, @Body() body: unknown): Promise<{ eventId: string; accepted: true }> {
    const msg = buildCommandMessage(body, req.auth?.sub ?? null); // контракт до очереди; ошибки мапит фильтр
    await this.queue.enqueue(msg);
    return { eventId: msg.eventId, accepted: true };
  }
}
