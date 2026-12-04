// Справочные данные (API.md «Запросы»): 8 узлов, 14 топологий, 4 пресета, 7 акцентов.
// Читаются из посеянных таблиц; доступ — аутентифицированному пользователю.

import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CoreQueries } from '../../application/core-queries';
import { AuthGuard, ReadLimitGuard } from '../guards';

interface NodeRow { id: string; ord: number; name: string; channel: string; voltage: number; load: number; hue: number }
interface PresetRow { id: string; ord: number; label: string; accent_id: string; topology_id: string; speed: number; link_density: number; pulse_hz: number; log_mood: string }
interface TopologyRow { id: string; ord: number; label: string; descr: string; family: string }
interface AccentRow { id: string; ord: number; label: string; hex: string }

@Controller('api/v1')
export class CatalogController {
  constructor(private readonly queries: CoreQueries) {}

  @Get('nodes')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async nodes(@Res() res: Response): Promise<void> {
    const rows = await this.queries.catalog<NodeRow>('nodes');
    res.json({ items: rows.map((r) => ({ id: r.id, name: r.name, channel: r.channel, voltage: Number(r.voltage), load: Number(r.load), hue: Number(r.hue) })) });
  }

  @Get('topologies')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async topologies(@Res() res: Response): Promise<void> {
    const rows = await this.queries.catalog<TopologyRow>('topologies');
    res.json({ items: rows.map((r) => ({ id: r.id, label: r.label, desc: r.descr, family: r.family })) });
  }

  @Get('presets')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async presets(@Res() res: Response): Promise<void> {
    const rows = await this.queries.catalog<PresetRow>('presets');
    res.json({ items: rows.map((r) => ({ id: r.id, label: r.label, accentId: r.accent_id, topologyId: r.topology_id, speed: Number(r.speed), linkDensity: Number(r.link_density), pulseHz: Number(r.pulse_hz), logMood: r.log_mood })) });
  }

  @Get('accents')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async accents(@Res() res: Response): Promise<void> {
    const rows = await this.queries.catalog<AccentRow>('accents');
    res.json({ items: rows.map((r) => ({ id: r.id, label: r.label, hex: r.hex })) });
  }
}
