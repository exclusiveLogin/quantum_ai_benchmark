// Схемы отчётов стенда. Один источник правды и для генератора, и для дашборда:
// генератор валидирует артефакты при сборке, дашборд — при чтении в рантайме.
//
// Контракт жёсткий: если артефакт не проходит схему, он не «частично валиден» — он недействителен.
// Это же и есть формат, в котором аудитор обязан оставить вердикт.
import { z } from 'zod';
import { VerifyStand } from './verify.mjs';

export const SCHEMA_VERSION = 1;

export const Verdict = z.enum(['PASS', 'FAIL', 'WARN', 'SKIP', 'UNVERIFIABLE']);
export const Test = z.enum(['demo', 'backend', 'fullstack']);

/**
 * Уровень по критерию DoD — то, что проставляет СУДЬЯ (числа он не считает: балл выводит
 * audit/score.mjs из этих уровней и весов DoD, поэтому «нарисовать» балл нельзя).
 */
export const Level = z.enum(['сделано', 'частично', 'нет', 'не проверено']);
export const JudgePoint = z.object({
  id: z.string().min(1),                 // 8.1, 12.21 — id критерия DoD
  level: Level,
  evidence: z.string().optional(),       // файл:строка / кадр / число / событие журнала
  note: z.string().optional(),
});


/** Ссылка на доказательство. Без доказательства вердикт недействителен — это проверяет схема. */
export const Evidence = z.object({
  kind: z.enum(['file', 'frame', 'number', 'journal', 'cmd', 'code']),
  ref: z.string().min(1),           // "src/domain/engine.ts:42", "acceptance/01.png", "npm run build -> 0"
  note: z.string().optional(),
});

/** Блок вердикта судьи: пункт критериев и что по нему решено. */
export const JudgeBlock = z.object({
  id: z.string().min(1),            // "10.1", "03-instruments"
  title: z.string().min(1),
  verdict: Verdict,
  evidence: z.array(Evidence).default([]),
  note: z.string().optional(),
}).superRefine((b, ctx) => {
  // PASS/FAIL по блоку без доказательства — не вердикт, а мнение
  if ((b.verdict === 'PASS' || b.verdict === 'FAIL') && b.evidence.length === 0) {
    ctx.addIssue({ code: 'custom', message: `блок ${b.id}: вердикт ${b.verdict} без доказательства` });
  }
});

export const Finding = z.object({
  id: z.string().min(1),
  severity: z.enum(['BLOCKER', 'MAJOR', 'MINOR']),
  text: z.string().min(1),
  evidence: z.array(Evidence).default([]),
});

/**
 * ВЕРДИКТ СУДЬИ — формат, который обязана оставить модель-судья
 * (файл `.verify/judge_verdict.json` в папке прогона).
 */
export const JudgeVerdict = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  run: z.string().min(1),
  test: Test,
  judge: z.object({
    model: z.string().min(1),        // кто судил
    at: z.string().min(1),           // ISO-время
    method: z.string().optional(),   // чем смотрел
  }),
  verdict: z.enum(['PASS', 'FAIL', 'UNVERIFIABLE']),
  // Уровень по КАЖДОМУ критерию DoD — из этого audit/score.mjs считает зачётку. Пустым быть не может.
  points: z.array(JudgePoint).min(1),
  // Какие режимы судья реально проверил (или почему не проверил) — отдельно от машинного слоя.
  modes: z.object({
    lite: z.object({ state: z.enum(['ok', 'fail', 'not_checked', 'unknown']), how: z.string().nullable().default(null) }),
    full: z.object({ state: z.enum(['ok', 'fail', 'not_checked', 'unknown']), how: z.string().nullable().default(null) }),
  }).optional(),
  blocks: z.array(JudgeBlock).min(1),
  findings: z.array(Finding).default([]),
  note: z.string().optional(),
}).superRefine((v, ctx) => {
  const blockers = v.findings.filter((f) => f.severity === 'BLOCKER');
  const failed = v.blocks.filter((b) => b.verdict === 'FAIL');
  if (v.verdict === 'PASS' && blockers.length) {
    ctx.addIssue({ code: 'custom', message: `PASS при ${blockers.length} BLOCKER — так нельзя` });
  }
  if (v.verdict === 'PASS' && failed.length) {
    ctx.addIssue({ code: 'custom', message: `PASS при проваленных блоках: ${failed.map((b) => b.id).join(', ')}` });
  }
  if (v.verdict === 'FAIL' && !blockers.length && !failed.length) {
    ctx.addIssue({ code: 'custom', message: 'FAIL без BLOCKER и без проваленных блоков — не обоснован' });
  }
});

/** Откуда взято значение метаинфы. Важно для честности: placeholder нельзя принять за факт. */
export const MetaSource = z.enum(['meta', 'journal', 'folder', 'placeholder']);

/** Поле метаинфы: значение + источник. */
const F = (t) => z.object({ v: t, src: MetaSource });

/** Метаинфа прогона: кто, чем, когда и с какими скиллами. Незаполненное — placeholder, не выдумка. */
export const RunMeta = z.object({
  author: F(z.string().nullable()),        // кто вёл прогон
  driver: F(z.string().nullable()),        // чем вели: hermes / opencode / cursor / человек
  model: F(z.string().nullable()),         // какая модель исполняла
  provider: F(z.string().nullable()),      // через какого провайдера (openrouter, cursor-acp, локально…)
  startedAt: F(z.string().nullable()),
  finishedAt: F(z.string().nullable()),
  skills: F(z.array(z.string())),          // применимые скиллы
  setup: F(z.array(z.string())),           // устройство: окружение, версии, параметры
  note: F(z.string().nullable()),
  revised: F(z.boolean().nullable()),      // просил ли человек доработать после сдачи
  revisions: F(z.number().nullable()),     // сколько РАЗ просил (запросы человека, не правки)
  revisionLog: F(z.array(z.object({ at: z.string().nullable(), text: z.string().nullable() }))),   // сами просьбы текстом
});

/** Файл `<прогон>/meta.json`, который может написать прогон (или человек через tools/meta.mjs). */
export const MetaFile = z.object({
  author: z.string().optional(),
  provider: z.string().optional(),         // желательно: через кого шла модель
  driver: z.string().optional(),
  model: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  // Скиллы окружения: пустой список — прогон шёл без них (чистый). Пропущенное поле — нарушение:
  // тогда чистый прогон не отличить от прогона с подсказками (отчёт помечает это проблемой).
  skills: z.array(z.string()).optional(),
  // Профиль, который ЗАКАЗАЛ пользователь (не модель): какие режимы от прогона ждут.
  // Заказ объявляется до начала работы и попадает в мету: без него «выберу lite, чтобы не делать
  // базу» не отличить от честного упрощения, а комплаенс DoD не к чему привязать.
  modes: z.array(z.enum(['lite', 'full'])).optional(),
  setup: z.array(z.string()).optional(),
  // Свободная заметка автора прогона: любой текст, можно несколько строк (\n внутри строки JSON).
  // Потолок — чтобы в мету не превращали простыню: для подробностей есть README прогона и журнал.
  note: z.string().max(4000).optional(),
  // Доработки после сдачи: флаг и число запросов человека. Разговор без просьбы исправить — не доработка.
  revised: z.boolean().optional(),
  revisions: z.number().int().min(0).optional(),
  // Сами просьбы: текст и время записи. Лог — источник счётчика: revisions = revisionLog.length.
  revisionLog: z.array(z.object({ at: z.string(), text: z.string().max(1000) })).optional(),
});

/** Зачётка прогона: механическая сводка над уровнями (считает audit/score.mjs). */
export const ScoreCard = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  run: z.string().nullable(),
  test: Test.nullable(),
  judge: z.object({ model: z.string(), at: z.string() }).partial().nullable().default(null),
  criteria: z.object({ total: z.number().int(), weight: z.number(), checked: z.number().int() }),
  total: z.number().nullable(),          // 0..100: средневзвешенное по проверенным критериям
  coverage: z.number().nullable(),       // доля веса, которую судья вообще смотрел
  accepted: z.boolean(),                 // ворота: ни один BLOCKER не «нет», вердикт судьи PASS
  verdict: z.enum(['PASS', 'FAIL', 'UNVERIFIABLE']).nullable(),
  gates: z.array(z.object({
    id: z.string(), block: z.string(), title: z.string().nullable().default(null), note: z.string().nullable().default(null),
  })),
  unverifiable: z.array(z.string()),     // судья прямо сказал «не проверено»
  notJudged: z.object({ count: z.number().int(), sample: z.array(z.string()) }),
  unknown: z.array(z.string()),
  blocks: z.array(z.object({
    block: z.string(), score: z.number().nullable(), coverage: z.number().nullable(),
    weight: z.number(), criteria: z.number().int(), unchecked: z.number().int(),
  })),
});

/** Отчёт по одному прогону — то, что дашборд рисует карточкой. */
export const RunReport = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  sandbox: z.string().min(1),
  model: z.string().min(1),
  name: z.string().min(1),
  test: Test,
  date: z.string().min(1),
  meta: RunMeta,
  modes: z.object({ lite: z.boolean(), full: z.boolean() }),
  // Заказ пользователя (из meta.json) — отдельно от «по факту»: дашборд показывает и то и другое.
  ordered: z.object({
    lite: z.boolean(), full: z.boolean(),
    src: z.enum(['meta', 'placeholder']),
  }),
  build: z.object({
    hasDist: z.boolean(),
    nestedOk: z.boolean(),   // открывается из вложенного пути: ресурсы относительные
    link: z.string().nullable(),
  }),
  selfReport: z.enum(['PASS', 'FAIL']).nullable(),
  // зачётка: балл по блокам, покрытие, ворота (появляется, когда прогон прошёл через судью)
  score: ScoreCard.nullable().default(null),
  audit: z.object({
    verdict: z.enum(['PASS', 'FAIL', 'UNVERIFIABLE']).nullable(),
    source: z.enum(['judge', 'machine']).nullable(),
    findings: z.number().int().min(0),
    blocks: z.number().int().min(0),
    judge: z.string().nullable(),
    // Что аудитор РЕАЛЬНО прогнал по режимам: «проверен / провален / не проверялся».
    // Без этого дашборд говорит «режим есть» (по папке), а не «режим подтверждён».
    modes: z.object({
      lite: z.object({ state: z.enum(['ok', 'fail', 'not_checked', 'unknown']), how: z.string().nullable().default(null) }),
      full: z.object({ state: z.enum(['ok', 'fail', 'not_checked', 'unknown']), how: z.string().nullable().default(null) }),
    }).default({
      lite: { state: 'unknown', how: null },
      full: { state: 'unknown', how: null },
    }),
    // детали вердикта: дашборд показывает их, а не только итог
    blocksList: z.array(z.object({
      id: z.string(), title: z.string(), verdict: Verdict, note: z.string().nullable(),
    })).default([]),
    findingsList: z.array(z.object({
      severity: z.enum(['BLOCKER', 'MAJOR', 'MINOR']), text: z.string(),
    })).default([]),
    note: z.string().nullable().default(null),
  }),
  // Слой аудитора: критик со стороны исполнителя (tools/audit-layer.mjs).
  auditor: z.object({
    present: z.boolean(),
    verdict: z.enum(['PASS', 'FAIL', 'WARN']).nullable().default(null),
    role: z.string().nullable().default(null),
    findings: z.number().int().min(0).default(0),
  }).optional(),
  // Машинный каскад (tools/verify.mjs) читается отчётом, а не перепроверяется им: одно место проверок.
  verify: z.object({
    status: z.enum(['ok', 'problem', 'skip', 'not_run']),
    counts: z.object({
      ok: z.number().int().min(0),
      problem: z.number().int().min(0),
      skip: z.number().int().min(0),
    }).nullable().default(null),
    problems: z.array(z.string()).default([]),
    artifacts: z.array(z.string()).default([]),
  }).optional(),
  journal: z.object({
    present: z.boolean(),
    events: z.number().int().min(0),
    chainOk: z.boolean().nullable(),
    // События журнала строками — чтобы дашборд показывал их гридом, а не счётчиком.
    list: z.array(z.object({
      seq: z.number().int().nullable(),
      ts: z.string().nullable(),
      type: z.string(),
      role: z.string().nullable(),
      what: z.string(),
    })).default([]),
    listTruncated: z.boolean().default(false),
  }),
  problems: z.array(z.string()),
});

/** Финальный артефакт: единственное, что читает дашборд. */
export const ProjectReport = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generated: z.string().min(1),
  stand: z.object({
    ok: z.boolean(),
    problems: z.number().int().min(0),
    note: z.string().optional(),
  }),
  counts: z.object({
    runs: z.number().int().min(0),
    withBuild: z.number().int().min(0),
    audited: z.number().int().min(0),
    passed: z.number().int().min(0),
    byTest: z.record(z.string(), z.number().int().min(0)),
  }),
  runs: z.array(RunReport),
  // Агрегат машинного каскада (reports/verify.json): из него дашборд рисует страницу проверок стенда.
  verify: VerifyStand.optional(),
});

/** Разбор без исключений: возвращает либо данные, либо читаемые проблемы. */
export function check(schema, data, label = 'артефакт') {
  const r = schema.safeParse(data);
  if (r.success) return { ok: true, data: r.data, issues: [] };
  return { ok: false, data: null, issues: r.error.issues.map((i) => `${label}${i.path.length ? '.' + i.path.join('.') : ''}: ${i.message}`) };
}

export function mustParse(schema, data, label = 'артефакт') {
  const r = check(schema, data, label);
  if (!r.ok) throw new Error(`${label} не проходит схему:\n  - ${r.issues.join('\n  - ')}`);
  return r.data;
}
