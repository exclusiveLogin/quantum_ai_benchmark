/**
 * Схемы артефактов проверок: машинный каскад (`verify_*`), аудитор, судья и ранкинг.
 *
 * Правило стенда: у каждого артефакта есть схема, и она одна для того, кто пишет, и для того, кто читает.
 * Артефакт, не прошедший схему, в дашборд не попадает — «почти правильный» JSON не считается проверкой.
 *
 * Разделение слоёв (см. `doc/verify.md`):
 *   verify  — только факты: есть/нет/совпадает/не читается, без оценок;
 *   аудитор — суждения в роли со стороны исполнителя, доказательство обязательно;
 *   судья   — уровни по пунктам глобального DoD, из них балл; глобально собирает ранкинг.
 */
import { z } from 'zod';

export const VERIFY_SCHEMA_VERSION = '1';

/** Статус шага: проверено / провал / пропуск с причиной. «Пропуск» честнее зелёной галочки. */
export const StepStatus = z.enum(['ok', 'problem', 'skip']);

/** Один шаг каскада: что проверялось, чем, что нашли. */
export const VerifyStep = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: StepStatus,
  how: z.string().default(''),                    // команда/файл, которым проверяли
  facts: z.array(z.string()).default([]),         // что установлено (без оценок)
  problems: z.array(z.string()).default([]),      // что не сошлось
  skip: z.string().nullable().default(null),      // причина пропуска, если status = skip
});

/** Форма одного артефакта шага: `runs/<...>/.verify/verify_<шаг>.json`. */
export const VerifyArtifact = z.object({
  schemaVersion: z.string().min(1),
  run: z.string().min(1),                         // путь папки прогона от корня стенда
  step: z.string().min(1),
  checkedAt: z.string().min(1),
  status: StepStatus,
  how: z.string().default(''),
  facts: z.array(z.string()).default([]),
  problems: z.array(z.string()).default([]),
  skip: z.string().nullable().default(null),
});

/** Сводка по прогону: `verify_summary.json` — то, что читают дашборд, аудитор и судья. */
export const VerifySummary = z.object({
  schemaVersion: z.string().min(1),
  run: z.string().min(1),
  checkedAt: z.string().min(1),
  cascade: z.string().min(1),                     // версия каскада
  status: StepStatus,
  steps: z.array(VerifyStep).default([]),
  counts: z.object({
    ok: z.number().int().min(0),
    problem: z.number().int().min(0),
    skip: z.number().int().min(0),
  }),
  problems: z.array(z.string()).default([]),
});

/** Корневой агрегат: `reports/verify.json` — уровень стенда плюс по строке на прогон. */
export const VerifyStand = z.object({
  schemaVersion: z.string().min(1),
  generated: z.string().min(1),
  cascade: z.string().min(1),
  stand: z.object({
    status: StepStatus,
    steps: z.array(VerifyStep).default([]),
    problems: z.array(z.string()).default([]),
  }),
  runs: z.array(z.object({
    id: z.string().min(1),
    run: z.string().min(1),
    status: StepStatus,
    counts: z.object({
      ok: z.number().int().min(0),
      problem: z.number().int().min(0),
      skip: z.number().int().min(0),
    }),
    problems: z.array(z.string()).default([]),
    artifacts: z.array(z.string()).default([]),   // какие файлы каскада лежат в .verify
  })).default([]),
  counts: z.object({
    runs: z.number().int().min(0),
    ok: z.number().int().min(0),
    problem: z.number().int().min(0),
    skip: z.number().int().min(0),
    compliant: z.number().int().min(0).default(0),   // прогонов без проблем: отвечают требованиям
  }),
});

/** Слой в карточке: как прошла проверка этого вида. */
export const LayerStatus = z.enum(['ok', 'problem', 'skip', 'not_run']);

/** Вердикт аудитора: критик со стороны исполнителя. Глобальный DoD ему недоступен. */
export const AuditorVerdict = z.object({
  schemaVersion: z.string().min(1),
  run: z.string().min(1),
  role: z.string().min(1),                        // в какой роли смотрел
  model: z.string().nullable().default(null),     // чем смотрел (модель/агент)
  checkedAt: z.string().min(1),
  scope: z.array(z.string()).default([]),         // что именно смотрел
  findings: z.array(z.object({
    item: z.string().min(1),
    verdict: z.enum(['ok', 'gap', 'doubt']),
    evidence: z.string().min(1),                  // без доказательства находка не находка
    note: z.string().default(''),
  })).default([]),
  summary: z.string().default(''),
  verdict: z.enum(['PASS', 'FAIL', 'WARN']),
});

/** Ранкинг: карточки бенчей, собранные судьёй из локальных проходов. */
export const Ranking = z.object({
  schemaVersion: z.string().min(1),
  generated: z.string().min(1),
  cards: z.array(z.object({
    run: z.string().min(1),
    model: z.string().min(1),
    test: z.string().min(1),
    date: z.string().min(1),
    score: z.number().nullable().default(null),
    coverage: z.number().nullable().default(null),
    accepted: z.boolean().nullable().default(null),
    gates: z.array(z.string()).default([]),
    points: z.object({
      total: z.number().int().min(0),
      judged: z.number().int().min(0),
    }).nullable().default(null),
    layers: z.object({
      verify: LayerStatus,
      auditor: LayerStatus,
      judge: LayerStatus,
    }),
  })).default([]),
});

/** Проверка артефакта схемой. Возвращает { ok, issues, data } — как в остальных схемах стенда. */
export function checkVerify(schema, raw, label = 'артефакт') {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, issues: [], data: parsed.data };
  const issues = parsed.error.issues.map((i) => `${label}: ${i.path.join('.') || '(корень)'} — ${i.message}`);
  return { ok: false, issues, data: null };
}
