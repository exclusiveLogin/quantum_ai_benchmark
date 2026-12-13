// schema.mjs — локальная копия формы артефактов каскада.
//
// Почему копия, а не импорт из стенда: прогон обязан проверять себя без стенда (spec/PROMPT.md,
// раздел «Проверки»). Форма повторяет schema/verify.mjs: VerifyArtifact и VerifySummary с теми же
// полями и статусами, чтобы артефакты читались дашбордом и аудитором без переделки.

import { z } from 'zod';

export const VERIFY_SCHEMA_VERSION = '1';

export const StepStatus = z.enum(['ok', 'problem', 'skip']);

export const VerifyStep = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: StepStatus,
  how: z.string().default(''),
  facts: z.array(z.string()).default([]),
  problems: z.array(z.string()).default([]),
  skip: z.string().nullable().default(null),
});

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
