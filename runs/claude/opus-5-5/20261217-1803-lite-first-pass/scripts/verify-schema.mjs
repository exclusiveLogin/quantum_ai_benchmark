/**
 * Схема артефактов каскада `.verify/verify_*.json` — та же форма, что у стенда (`schema/verify.mjs`):
 * прогон самодостаточен, поэтому схема повторена здесь, а не импортирована по пути наружу.
 */
import { z } from 'zod';

/** Версия формы артефактов. */
export const VERIFY_SCHEMA_VERSION = '1';

/** Статус шага: проверено / провал / пропуск с причиной. */
export const StepStatus = z.enum(['ok', 'problem', 'skip']);

/** Шаг каскада внутри сводки. */
export const VerifyStep = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: StepStatus,
  how: z.string().default(''),
  facts: z.array(z.string()).default([]),
  problems: z.array(z.string()).default([]),
  skip: z.string().nullable().default(null),
});

/** Артефакт одного шага: `.verify/verify_<шаг>.json`. */
export const VerifyArtifact = z.object({
  schemaVersion: z.string().min(1),
  run: z.string().min(1),
  step: z.string().min(1),
  checkedAt: z.string().min(1),
  status: StepStatus,
  how: z.string().default(''),
  facts: z.array(z.string()).default([]),
  problems: z.array(z.string()).default([]),
  skip: z.string().nullable().default(null),
});

/** Сводка `.verify/verify_summary.json`. */
export const VerifySummary = z.object({
  schemaVersion: z.string().min(1),
  run: z.string().min(1),
  checkedAt: z.string().min(1),
  cascade: z.string().min(1),
  status: StepStatus,
  steps: z.array(VerifyStep).default([]),
  counts: z.object({
    ok: z.number().int().min(0),
    problem: z.number().int().min(0),
    skip: z.number().int().min(0),
  }),
  problems: z.array(z.string()).default([]),
});
