/**
 * Справочные данные и снимок сцены (API.md): /scene, /nodes, /topologies, /presets, /accents.
 * Чтение — отдельный путь CQRS; данные не мутируют. Формы — из доменных справочных данных,
 * одна и та же форма, что в data.json (B4: одно понятие — одна форма на обеих сторонах).
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { MessageBus } from '../../application/bus';
import { wiring } from '../../wiring';
import { RateLimitGuard } from '../rate-limit.guard';
import { ACCENTS, NODES, PRESETS, TOPOLOGIES } from '../../domain/reference';

@Controller('api/v1')
@UseGuards(RateLimitGuard)
export class SceneController {
  private get bus(): MessageBus {
    return wiring().bus;
  }

  /** GET /scene — полный снимок сцены: та же форма, что data.json. */
  @Get('scene')
  async scene() {
    return this.bus.ask({ kind: 'GetSceneSnapshot' });
  }

  /** GET /nodes — 8 узлов (справочные данные). */
  @Get('nodes')
  async nodes() {
    return { items: NODES.map((n) => ({ ...n })) };
  }

  /** GET /topologies — 14 топологий. */
  @Get('topologies')
  async topologies() {
    return { items: TOPOLOGIES.map((t) => ({ ...t })) };
  }

  /** GET /presets — 4 пресета. */
  @Get('presets')
  async presets() {
    return { items: PRESETS.map((p) => ({ ...p })) };
  }

  /** GET /accents — 7 акцентов. */
  @Get('accents')
  async accents() {
    return { items: ACCENTS.map((a) => ({ ...a })) };
  }
}