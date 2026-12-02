/**
 * Слой приложения.
 *
 * Связывает предметные описания домена с раскладкой зон: выдаёт представлению
 * готовые слоты (зона + её область в сетке) и статичные списки для панелей.
 */

import {
  CORE_METRICS,
  STAGE_STEPS,
  ZONES,
  type CoreMetric,
  type StageStep,
  type ZoneId,
} from '../domain';

export interface ZoneSlot {
  readonly id: ZoneId;
  /** Имя области CSS Grid, в которую встаёт зона. */
  readonly area: string;
  readonly title: string;
  readonly hint: string;
}

export function getZoneSlot(id: ZoneId): ZoneSlot {
  const descriptor = ZONES[id];
  return {
    id: descriptor.id,
    area: descriptor.id,
    title: descriptor.title,
    hint: descriptor.hint,
  };
}

export interface StageSummary {
  readonly code: string;
  readonly title: string;
  readonly total: number;
}

export const STAGE_SUMMARY: StageSummary = {
  code: STAGE_STEPS[0].code,
  title: STAGE_STEPS[0].title,
  total: STAGE_STEPS.length,
};

/** Строки инспектора: статичная витрина до появления данных стадии 1. */
export function listInspectorRows(): readonly CoreMetric[] {
  return CORE_METRICS;
}

/** Карта этапов для дока. */
export function listDockSteps(): readonly StageStep[] {
  return STAGE_STEPS;
}
