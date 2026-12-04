// GET /api/v1/metrics — снимок ресурсов процесса для панели фронта (spec-fullstack D).

import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AuthGuard, ReadLimitGuard } from '../http/guards';
import { MetricsService } from './metrics.service';

@Controller('api/v1')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get('metrics')
  @UseGuards(AuthGuard, ReadLimitGuard)
  async snapshot(@Res() res: Response): Promise<void> {
    res.json(await this.metrics.snapshot());
  }
}
